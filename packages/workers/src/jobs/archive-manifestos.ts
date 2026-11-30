import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { db, ingestionRuns, manifestoDocuments, parties } from '@rastropublico/db';
import { eq } from 'drizzle-orm';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');
const ARCHIVE_DIR = path.join(REPO_ROOT, 'docs', 'programas', '2026-11-29');

interface ArchiveEntry {
  partySlug: string;
  partyName: string;
  title: string;
  officialUrl: string | null;
  fallbackPageUrl: string | null;
  localRelPath: string | null;
  sha256: string | null;
  fileSizeBytes: number | null;
  status: string;
  downloadedAt: string | null;
}

export async function runArchiveManifestos(): Promise<void> {
  await fs.mkdir(ARCHIVE_DIR, { recursive: true });

  const [run] = await db
    .insert(ingestionRuns)
    .values({
      jobName: 'archive-manifestos',
      sourceSlug: 'party-official',
      status: 'running',
    })
    .returning({ id: ingestionRuns.id });

  let processed = 0;
  let updated = 0;
  let errors = 0;
  const manifestEntries: ArchiveEntry[] = [];

  try {
    const rows = await db
      .select({
        doc: manifestoDocuments,
        party: parties,
      })
      .from(manifestoDocuments)
      .innerJoin(parties, eq(manifestoDocuments.partyId, parties.id));

    for (const { doc, party } of rows) {
      processed += 1;
      const targetFilename = `${party.slug}-${doc.documentKind}.pdf`;
      const absPath = path.join(ARCHIVE_DIR, targetFilename);
      const relPath = path.relative(REPO_ROOT, absPath);

      // Si ya existe localmente (descargado antes o colocado a mano), calculamos hash e indexamos
      let existingBuffer: Buffer | null = null;
      try {
        existingBuffer = await fs.readFile(absPath);
      } catch {
        existingBuffer = null;
      }

      let finalBuffer = existingBuffer;
      let status = doc.status;
      let downloadedAt = doc.downloadedAt;
      let notes = doc.notes;

      if (!finalBuffer && doc.officialUrl) {
        console.log(`Descargando ${party.shortName}: ${doc.officialUrl}`);
        try {
          const res = await fetch(doc.officialUrl, {
            redirect: 'follow',
            headers: {
              'User-Agent': 'RastroPublico/0.1 (Observatorio civico; archivo programas 29-N)',
              Accept: 'application/pdf,*/*',
            },
          });

          if (!res.ok) {
            throw new Error(`HTTP ${res.status} ${res.statusText}`);
          }

          const arrBuf = await res.arrayBuffer();
          const buf = Buffer.from(arrBuf);
          const isPdf = buf.subarray(0, 5).toString('ascii') === '%PDF-';

          if (!isPdf) {
            throw new Error(
              `La respuesta no es un PDF válido (Content-Type: ${res.headers.get('content-type') ?? 'desconocido'})`,
            );
          }

          await fs.writeFile(absPath, buf);
          finalBuffer = buf;
          downloadedAt = new Date();
          status = 'archived';
          updated += 1;
          console.log(`  OK -> ${relPath} (${(buf.length / 1024 / 1024).toFixed(2)} MB)`);
        } catch (err) {
          errors += 1;
          const msg = err instanceof Error ? err.message : String(err);
          status = 'needs_manual_pdf';
          notes = `${doc.notes ?? ''} [Descarga automática fallida: ${msg}]`.trim();
          console.warn(`  Aviso (${party.shortName}): ${msg}`);
        }
      } else if (finalBuffer) {
        status = doc.status === 'extracted' ? 'extracted' : 'archived';
        downloadedAt = downloadedAt ?? new Date();
      }

      let sha256: string | null = doc.sha256;
      let fileSizeBytes: number | null = doc.fileSizeBytes;
      let savedRelPath: string | null = doc.localRelPath;

      if (finalBuffer) {
        sha256 = crypto.createHash('sha256').update(finalBuffer).digest('hex');
        fileSizeBytes = finalBuffer.length;
        savedRelPath = relPath;
      }

      await db
        .update(manifestoDocuments)
        .set({
          localRelPath: savedRelPath,
          sha256,
          fileSizeBytes,
          status,
          downloadedAt,
          notes,
        })
        .where(eq(manifestoDocuments.id, doc.id));

      manifestEntries.push({
        partySlug: party.slug,
        partyName: party.shortName,
        title: doc.title,
        officialUrl: doc.officialUrl,
        fallbackPageUrl: doc.fallbackPageUrl,
        localRelPath: savedRelPath,
        sha256,
        fileSizeBytes,
        status,
        downloadedAt: downloadedAt ? downloadedAt.toISOString() : null,
      });
    }

    const manifestPath = path.join(ARCHIVE_DIR, 'manifest.json');
    await fs.writeFile(
      manifestPath,
      JSON.stringify(
        {
          election: '2026-11-29-generales',
          generatedAt: new Date().toISOString(),
          documents: manifestEntries,
        },
        null,
        2,
      ) + '\n',
    );

    await db
      .update(ingestionRuns)
      .set({
        status: errors > 0 ? 'partial' : 'succeeded',
        itemsProcessed: processed,
        itemsUpdated: updated,
        errorMessage: errors > 0 ? `${errors} descargas requieren revisión o PDF manual` : null,
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, run.id));

    console.log(`Manifiesto actualizado en ${path.relative(REPO_ROOT, manifestPath)}`);
  } catch (err) {
    await db
      .update(ingestionRuns)
      .set({
        status: 'failed',
        itemsProcessed: processed,
        itemsUpdated: updated,
        errorMessage: err instanceof Error ? err.message : String(err),
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, run.id));
    throw err;
  }
}
