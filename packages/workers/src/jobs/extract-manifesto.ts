import fs from 'node:fs/promises';
import path from 'node:path';
import {
  aiReviewQueue,
  db,
  ingestionRuns,
  manifestoCommitments,
  manifestoDocuments,
  parties,
  scoreCommitmentRelevance,
} from '@rastropublico/db';
import { eq } from 'drizzle-orm';
import { extractText } from 'unpdf';
import { z } from 'zod';
import { createAIProvider, type AIProviderKind } from '../ai/index.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');

export const POLICY_AREAS = [
  'economia_fiscalidad',
  'administracion_publica',
  'vivienda',
  'empleo_pensiones',
  'sanidad',
  'educacion_ciencia',
  'energia_clima',
  'justicia_regeneracion',
  'territorio_ccaa',
  'seguridad_defensa',
  'interior_migracion',
  'politica_exterior_ue',
  'igualdad_derechos',
  'infraestructuras_transporte',
  'agricultura_rural',
  'digitalizacion_industria',
  'otros',
] as const;

export const ACTION_TYPES = [
  'new_law',
  'reform',
  'repeal',
  'tax_change',
  'budget',
  'institutional',
  'territorial',
  'other',
] as const;

export const ExtractedCommitmentSchema = z.object({
  policyArea: z.enum(POLICY_AREAS).catch('otros'),
  actionType: z.enum(ACTION_TYPES).catch('other'),
  summary: z.string().trim().min(12).max(400),
  verbatimQuote: z.string().trim().min(12).max(900),
  pageNumber: z.coerce.number().int().positive(),
  confidence: z.coerce.number().min(0).max(1).default(0.75),
});

export const ExtractedBatchSchema = z.object({
  commitments: z.array(ExtractedCommitmentSchema).default([]),
});

export type ExtractedCommitment = z.infer<typeof ExtractedCommitmentSchema>;

export interface PageChunk {
  startPage: number;
  endPage: number;
  text: string;
}

export interface ExtractManifestoOptions {
  partySlug?: string;
  fromPage?: number;
  limitPages?: number;
  pagesPerChunk?: number;
  maxCharsPerChunk?: number;
  skipEmbeddings?: boolean;
  dryRun?: boolean;
  provider?: AIProviderKind;
  model?: string;
  embeddingModel?: string;
}

export function normalizeForDedup(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function chunkManifestoPages(
  pages: string[],
  opts: {
    fromPage?: number;
    limitPages?: number;
    pagesPerChunk?: number;
    maxCharsPerChunk?: number;
    minPageChars?: number;
  } = {},
): PageChunk[] {
  const fromPage = Math.max(1, opts.fromPage ?? 1);
  const pagesPerChunk = Math.max(1, opts.pagesPerChunk ?? 2);
  const maxCharsPerChunk = Math.max(1500, opts.maxCharsPerChunk ?? 6500);
  const minPageChars = opts.minPageChars ?? 140;

  const endIdx = opts.limitPages
    ? Math.min(pages.length, fromPage - 1 + opts.limitPages)
    : pages.length;

  const chunks: PageChunk[] = [];
  let currentText = '';
  let currentStart = 0;
  let currentEnd = 0;
  let pagesInCurrent = 0;

  for (let idx = fromPage - 1; idx < endIdx; idx += 1) {
    const pageNum = idx + 1;
    const cleaned = (pages[idx] ?? '').replace(/\s+/g, ' ').trim();
    if (cleaned.length < minPageChars) continue;

    const block = `[PÁGINA ${pageNum}]\n${cleaned}`;
    const wouldExceedChars =
      currentText.length > 0 && currentText.length + block.length + 2 > maxCharsPerChunk;
    const wouldExceedPages = pagesInCurrent >= pagesPerChunk;

    if (currentText.length > 0 && (wouldExceedChars || wouldExceedPages)) {
      chunks.push({
        startPage: currentStart,
        endPage: currentEnd,
        text: currentText,
      });
      currentText = '';
      pagesInCurrent = 0;
    }

    if (currentText.length === 0) {
      currentStart = pageNum;
    }
    currentEnd = pageNum;
    currentText = currentText ? `${currentText}\n\n${block}` : block;
    pagesInCurrent += 1;
  }

  if (currentText.length > 0) {
    chunks.push({
      startPage: currentStart,
      endPage: currentEnd,
      text: currentText,
    });
  }

  return chunks;
}

const SYSTEM_PROMPT = `Eres un analista documental neutral para un observatorio cívico de España (Rastro Público).
Extrae únicamente compromisos electorales CONCRETOS Y VERIFICABLES del fragmento del programa electoral.
Reglas estrictas:
- Ignora eslóganes, diagnósticos generales, índices, portadas o críticas a otros partidos sin medida concreta.
- Guía de áreas (policyArea):
  - economia_fiscalidad: impuestos (IRPF, IVA, Sociedades), presupuestos, deuda, gasto, subvenciones económicas, pymes, autónomos
  - administracion_publica: atención ciudadana, cita previa, simplificación burocrática, función pública, evaluación de políticas, transparencia administrativa
  - vivienda: alquiler, compra, parque público, suelo, urbanismo, ocupación
  - empleo_pensiones: salarios, SMI, jornada, contratos, paro, Seguridad Social, pensiones
  - sanidad: hospitales, atención primaria, salud mental, listas de espera, farmacia, profesionales sanitarios
  - educacion_ciencia: colegios, FP, universidad, becas, I+D+i, cultura y deporte
  - energia_clima: renovables, nuclear, factura eléctrica, agua, medio ambiente, transición ecológica
  - justicia_regeneracion: Código Penal, jueces, CGPJ, Fiscalía, corrupción, calidad democrática, ley electoral
  - territorio_ccaa: financiación autonómica, competencias Estado-CCAA, autogobierno, lengua, Ceuta y Melilla, insularidad
  - seguridad_defensa: Fuerzas Armadas, Policía, Guardia Civil, seguridad ciudadana, defensa
  - interior_migracion: fronteras, inmigración, asilo, extranjería
  - politica_exterior_ue: Unión Europea, diplomacia, cooperación, comercio exterior
  - igualdad_derechos: igualdad, violencia de género, conciliación, familia, dependencia, derechos civiles, LGTBI
  - infraestructuras_transporte: trenes, carreteras, puertos, aeropuertos, movilidad, transporte público
  - agricultura_rural: campo, ganadería, pesca, PAC, reto demográfico, despoblación
  - digitalizacion_industria: industria, reindustrialización, IA, telecomunicaciones, ciberseguridad, turismo
  - otros: solo si no encaja en ninguna de las anteriores
- Cada compromiso debe tener:
  - policyArea: exactamente una de [${POLICY_AREAS.join(', ')}]
  - actionType: exactamente uno de [${ACTION_TYPES.join(', ')}]
  - summary: resumen claro, neutro y verificable en español (1 frase, máx. 240 caracteres)
  - verbatimQuote: cita literal EXACTA copiada del texto original (en su idioma original) que respalda el compromiso
  - pageNumber: número entero de página indicado por el marcador [PÁGINA N]
  - confidence: número entre 0 y 1
- Si no hay compromisos concretos en las páginas dadas, devuelve {"commitments": []}.
- Responde ÚNICAMENTE con un objeto JSON válido con la clave "commitments".`;

export async function runExtractManifesto(options: ExtractManifestoOptions = {}): Promise<void> {
  const provider = createAIProvider({
    provider: options.provider,
    model: options.model,
    embeddingModel: options.embeddingModel,
  });

  console.log(
    `Iniciando extract-manifesto (provider=${provider.kind}, model=${provider.model}, dryRun=${Boolean(options.dryRun)}, skipEmbeddings=${Boolean(options.skipEmbeddings)})`,
  );

  const [run] = options.dryRun
    ? [{ id: 0 }]
    : await db
        .insert(ingestionRuns)
        .values({
          jobName: 'extract-manifesto',
          sourceSlug: options.partySlug ?? 'all-archived',
          status: 'running',
        })
        .returning({ id: ingestionRuns.id });

  let chunksProcessed = 0;
  let commitmentsCreated = 0;
  let embeddingsDisabled = Boolean(options.skipEmbeddings);
  let errors = 0;

  try {
    const rows = await db
      .select({
        doc: manifestoDocuments,
        party: parties,
      })
      .from(manifestoDocuments)
      .innerJoin(parties, eq(manifestoDocuments.partyId, parties.id));

    const targetRows = rows.filter(({ doc, party }) => {
      if (options.partySlug && party.slug !== options.partySlug) return false;
      return Boolean(doc.localRelPath) && (doc.status === 'archived' || doc.status === 'extracted');
    });

    if (targetRows.length === 0) {
      throw new Error(
        options.partySlug
          ? `No se encontró ningún programa archivado para "${options.partySlug}"`
          : 'No hay programas archivados disponibles para extraer',
      );
    }

    for (const { doc, party } of targetRows) {
      if (!doc.localRelPath) continue;
      const absPath = path.join(REPO_ROOT, doc.localRelPath);
      const buf = await fs.readFile(absPath);

      console.log(`\nLeyendo PDF de ${party.shortName}: ${doc.localRelPath}`);
      const extracted = await extractText(new Uint8Array(buf), { mergePages: false });
      const pages = Array.isArray(extracted.text) ? extracted.text : [String(extracted.text ?? '')];
      const totalPages = extracted.totalPages || pages.length;

      if (!options.dryRun && doc.pageCount !== totalPages) {
        await db
          .update(manifestoDocuments)
          .set({ pageCount: totalPages })
          .where(eq(manifestoDocuments.id, doc.id));
      }

      const chunks = chunkManifestoPages(pages, {
        fromPage: options.fromPage,
        limitPages: options.limitPages,
        pagesPerChunk: options.pagesPerChunk,
        maxCharsPerChunk: options.maxCharsPerChunk,
      });

      console.log(
        `  Total páginas: ${totalPages} | Bloques a analizar: ${chunks.length} (desde pág. ${options.fromPage ?? 1}${options.limitPages ? `, límite ${options.limitPages} págs.` : ''})`,
      );

      const existingRows = await db
        .select({
          code: manifestoCommitments.code,
          summary: manifestoCommitments.summary,
          verbatimQuote: manifestoCommitments.verbatimQuote,
        })
        .from(manifestoCommitments)
        .where(eq(manifestoCommitments.manifestoId, doc.id));

      const seenKeys = new Set<string>(
        existingRows.flatMap((r) => [
          normalizeForDedup(r.summary),
          normalizeForDedup(r.verbatimQuote),
        ]),
      );
      let nextSeq = existingRows.length + 1;
      const codePrefix = party.slug.toUpperCase().replace(/[^A-Z0-9]/g, '');

      for (const chunk of chunks) {
        chunksProcessed += 1;
        console.log(`  Analizando páginas ${chunk.startPage}–${chunk.endPage}...`);

        let batch: ExtractedCommitment[] = [];
        try {
          const parsed = await provider.generateStructured({
            system: SYSTEM_PROMPT,
            prompt: `Partido: ${party.fullName} (${party.shortName})\nDocumento: ${doc.title}\n\nTexto:\n${chunk.text}`,
            schema: ExtractedBatchSchema,
          });
          batch = parsed.commitments;
        } catch (err) {
          errors += 1;
          console.warn(
            `    Error extrayendo págs. ${chunk.startPage}–${chunk.endPage}: ${err instanceof Error ? err.message : String(err)}`,
          );
          continue;
        }

        for (const item of batch) {
          const summaryKey = normalizeForDedup(item.summary);
          const quoteKey = normalizeForDedup(item.verbatimQuote);
          if (seenKeys.has(summaryKey) || seenKeys.has(quoteKey)) {
            continue;
          }
          seenKeys.add(summaryKey);
          seenKeys.add(quoteKey);

          const safePage =
            item.pageNumber >= chunk.startPage && item.pageNumber <= chunk.endPage
              ? item.pageNumber
              : chunk.startPage;

          const code = `${codePrefix}-29N-${String(nextSeq).padStart(4, '0')}`;
          nextSeq += 1;

          if (options.dryRun) {
            commitmentsCreated += 1;
            console.log(
              `    [DRY-RUN] ${code} (p.${safePage}, ${item.policyArea}/${item.actionType}): ${item.summary}`,
            );
            continue;
          }

          let embedding: number[] | null = null;
          if (!embeddingsDisabled) {
            try {
              const vec = await provider.embed(`${item.summary}\n${item.verbatimQuote}`);
              if (vec.length === 768) {
                embedding = vec;
              } else {
                console.warn(
                  `    Aviso: embedding devolvió ${vec.length} dims (esperadas 768); se omite vector.`,
                );
                embeddingsDisabled = true;
              }
            } catch (err) {
              console.warn(
                `    Aviso: no se pudieron generar embeddings (${err instanceof Error ? err.message : String(err)}). Se continúa sin vectores.`,
              );
              embeddingsDisabled = true;
            }
          }

          const scored = scoreCommitmentRelevance({
            actionType: item.actionType,
            policyArea: item.policyArea,
            summary: item.summary,
            verbatimQuote: item.verbatimQuote,
            confidence: item.confidence,
          });

          await db.transaction(async (tx) => {
            const [inserted] = await tx
              .insert(manifestoCommitments)
              .values({
                manifestoId: doc.id,
                partyId: party.id,
                code,
                policyArea: item.policyArea,
                actionType: item.actionType,
                summary: item.summary,
                verbatimQuote: item.verbatimQuote,
                pageNumber: safePage,
                fulfillmentStatus: 'pending',
                reviewStatus: 'draft_ai',
                relevanceScore: scored.relevanceScore,
                importanceLevel: scored.importanceLevel,
                relevanceMeta: scored.relevanceMeta,
                embedding,
              })
              .returning({ id: manifestoCommitments.id });

            await tx.insert(aiReviewQueue).values({
              taskType: 'manifesto_extraction',
              targetTable: 'manifesto_commitments',
              targetId: inserted.id,
              proposedPayload: {
                code,
                partySlug: party.slug,
                partyShortName: party.shortName,
                manifestoTitle: doc.title,
                policyArea: item.policyArea,
                actionType: item.actionType,
                summary: item.summary,
                verbatimQuote: item.verbatimQuote,
                pageNumber: safePage,
                relevanceScore: scored.relevanceScore,
                importanceLevel: scored.importanceLevel,
                relevanceReasons: scored.relevanceMeta.reasons,
              },
              evidenceCitations: [
                {
                  localRelPath: doc.localRelPath,
                  officialUrl: doc.officialUrl,
                  sha256: doc.sha256,
                  pageNumber: safePage,
                  verbatimQuote: item.verbatimQuote,
                },
              ],
              provider: provider.kind,
              model: provider.model,
              confidence: item.confidence.toFixed(3),
              status: 'pending',
            });
          });

          commitmentsCreated += 1;
          console.log(`    + ${code} (p.${safePage}, ${item.policyArea}): ${item.summary}`);
        }
      }

      const isFullRun = !options.dryRun && !options.limitPages && (options.fromPage ?? 1) === 1;
      if (isFullRun && commitmentsCreated > 0) {
        await db
          .update(manifestoDocuments)
          .set({ status: 'extracted' })
          .where(eq(manifestoDocuments.id, doc.id));
      }
    }

    if (!options.dryRun) {
      await db
        .update(ingestionRuns)
        .set({
          status: errors > 0 ? 'partial' : 'succeeded',
          itemsProcessed: chunksProcessed,
          itemsCreated: commitmentsCreated,
          errorMessage: errors > 0 ? `${errors} bloques fallaron durante la extracción` : null,
          finishedAt: new Date(),
        })
        .where(eq(ingestionRuns.id, run.id));
    }

    console.log(
      `\nExtracción finalizada: ${chunksProcessed} bloques procesados, ${commitmentsCreated} compromisos creados${errors > 0 ? `, ${errors} avisos` : ''}.`,
    );
  } catch (err) {
    if (!options.dryRun && run.id) {
      await db
        .update(ingestionRuns)
        .set({
          status: 'failed',
          itemsProcessed: chunksProcessed,
          itemsCreated: commitmentsCreated,
          errorMessage: err instanceof Error ? err.message : String(err),
          finishedAt: new Date(),
        })
        .where(eq(ingestionRuns.id, run.id));
    }
    throw err;
  }
}
