import crypto from 'node:crypto';
import type {
  CaseEventAdditionalSource,
  CaseEventEntryKind,
  CaseEventVerificationTier,
  CaseStatus,
  OfficialAnchor,
} from '@rastropublico/db';

export interface IntakeCaseEventInput {
  caseSlug?: string;
  caseTitle?: string;
  caseSummary?: string;
  policyArea?: string;
  caseStatus?: CaseStatus;
  nextMilestoneAt?: string | null;
  nextMilestoneLabel?: string | null;
  entryKind: CaseEventEntryKind;
  verificationTier: CaseEventVerificationTier;
  eventDate: string;
  title: string;
  summary: string;
  canonicalUrl: string;
  sourceSlug?: string;
  sourceName?: string;
  author?: string | null;
  additionalSources: CaseEventAdditionalSource[];
  boeIds: string[];
  expedientes: string[];
  organizations: Array<{
    name: string;
    taxId?: string | null;
    orgType?: string;
    role?: string;
    isStateOwned?: boolean;
    isIbex35?: boolean;
    bmeTicker?: string | null;
  }>;
  partySlugs: string[];
  autoPublish: boolean;
}

const VALID_ENTRY_KINDS = new Set<CaseEventEntryKind>(['official_record', 'press_report']);
const VALID_VERIFICATION_TIERS = new Set<CaseEventVerificationTier>([
  'primary_official',
  'corroborated_official',
  'press_only',
  'classified_no_public_record',
]);
const VALID_CASE_STATUSES = new Set<CaseStatus>(['monitoring', 'active', 'resolved', 'archived']);

export function slugifyCaseText(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96);
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function extractBoeIdsFromText(text: string): string[] {
  const matches = text.match(/\bBOE-[AB]-\d{4}-\d{1,6}\b/gi) ?? [];
  return [...new Set(matches.map((m) => m.toUpperCase()))];
}

export function extractExpedientesFromText(text: string): string[] {
  const matches = text.match(/\b20\d{2}\/[A-Z0-9]{4,16}\/[A-Z0-9-]{4,20}\b/g) ?? [];
  return [...new Set(matches)];
}

export function validateCaseIntakeBody(
  body: unknown,
): { ok: true; value: IntakeCaseEventInput } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'El cuerpo debe ser un objeto JSON' };
  }
  const raw = body as Record<string, unknown>;

  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  if (title.length < 4 || title.length > 360) {
    return { ok: false, error: 'title debe tener entre 4 y 360 caracteres' };
  }

  const summary = typeof raw.summary === 'string' ? raw.summary.trim() : '';
  if (summary.length < 10 || summary.length > 2000) {
    return { ok: false, error: 'summary debe tener entre 10 y 2000 caracteres' };
  }

  const canonicalUrl = typeof raw.canonicalUrl === 'string' ? raw.canonicalUrl.trim() : '';
  if (!isValidHttpUrl(canonicalUrl)) {
    return { ok: false, error: 'canonicalUrl debe ser una URL http(s) válida' };
  }

  const entryKind =
    typeof raw.entryKind === 'string' && VALID_ENTRY_KINDS.has(raw.entryKind as CaseEventEntryKind)
      ? (raw.entryKind as CaseEventEntryKind)
      : 'press_report';

  const defaultTier: CaseEventVerificationTier =
    entryKind === 'official_record' ? 'primary_official' : 'press_only';
  const verificationTier =
    typeof raw.verificationTier === 'string' &&
    VALID_VERIFICATION_TIERS.has(raw.verificationTier as CaseEventVerificationTier)
      ? (raw.verificationTier as CaseEventVerificationTier)
      : defaultTier;

  const eventDateRaw =
    typeof raw.eventDate === 'string' && raw.eventDate.trim()
      ? raw.eventDate.trim()
      : new Date().toISOString();
  const parsedDate = new Date(eventDateRaw);
  if (Number.isNaN(parsedDate.getTime())) {
    return { ok: false, error: 'eventDate no es una fecha ISO válida' };
  }

  const caseSlug =
    typeof raw.caseSlug === 'string' && raw.caseSlug.trim() ? raw.caseSlug.trim() : undefined;
  const caseTitle =
    typeof raw.caseTitle === 'string' && raw.caseTitle.trim()
      ? raw.caseTitle.trim().slice(0, 240)
      : undefined;
  const caseSummary =
    typeof raw.caseSummary === 'string' && raw.caseSummary.trim()
      ? raw.caseSummary.trim().slice(0, 2000)
      : undefined;

  if (!caseSlug && !caseTitle) {
    return {
      ok: false,
      error: 'Debes indicar caseSlug (caso existente) o caseTitle (para crear un caso nuevo)',
    };
  }

  const caseStatus =
    typeof raw.caseStatus === 'string' && VALID_CASE_STATUSES.has(raw.caseStatus as CaseStatus)
      ? (raw.caseStatus as CaseStatus)
      : 'monitoring';

  let nextMilestoneAt: string | null = null;
  if (typeof raw.nextMilestoneAt === 'string' && raw.nextMilestoneAt.trim()) {
    const d = new Date(raw.nextMilestoneAt.trim());
    if (Number.isNaN(d.getTime())) {
      return { ok: false, error: 'nextMilestoneAt no es una fecha válida' };
    }
    nextMilestoneAt = d.toISOString();
  }

  const boeIdsInput = Array.isArray(raw.boeIds)
    ? raw.boeIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    : [];
  const boeIds = [
    ...new Set([
      ...boeIdsInput.map((x) => x.trim().toUpperCase()),
      ...extractBoeIdsFromText(`${canonicalUrl} ${title} ${summary}`),
    ]),
  ].filter((id) => /^BOE-[AB]-\d{4}-\d{1,6}$/.test(id));

  const expedientesInput = Array.isArray(raw.expedientes)
    ? raw.expedientes.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    : [];
  const expedientes = [
    ...new Set([
      ...expedientesInput.map((x) => x.trim()),
      ...extractExpedientesFromText(`${title} ${summary}`),
    ]),
  ];

  const additionalSources: CaseEventAdditionalSource[] = [];
  if (Array.isArray(raw.additionalSources)) {
    for (const item of raw.additionalSources) {
      if (!item || typeof item !== 'object') continue;
      const s = item as Record<string, unknown>;
      const name = typeof s.name === 'string' ? s.name.trim() : '';
      const url = typeof s.url === 'string' ? s.url.trim() : '';
      if (name && isValidHttpUrl(url)) {
        additionalSources.push({
          name: name.slice(0, 120),
          sourceSlug: typeof s.sourceSlug === 'string' ? s.sourceSlug.trim() : null,
          url,
          publishedAt: typeof s.publishedAt === 'string' ? s.publishedAt.trim() : null,
          angle: typeof s.angle === 'string' ? s.angle.trim().slice(0, 240) : null,
        });
      }
    }
  }

  const organizations: IntakeCaseEventInput['organizations'] = [];
  if (Array.isArray(raw.organizations)) {
    for (const item of raw.organizations) {
      if (!item || typeof item !== 'object') continue;
      const o = item as Record<string, unknown>;
      const name = typeof o.name === 'string' ? o.name.trim() : '';
      if (!name) continue;
      organizations.push({
        name: name.slice(0, 180),
        taxId: typeof o.taxId === 'string' && o.taxId.trim() ? o.taxId.trim().toUpperCase() : null,
        orgType: typeof o.orgType === 'string' && o.orgType.trim() ? o.orgType.trim() : 'company',
        role: typeof o.role === 'string' && o.role.trim() ? o.role.trim() : 'mentioned',
        isStateOwned: o.isStateOwned === true,
        isIbex35: o.isIbex35 === true,
        bmeTicker:
          typeof o.bmeTicker === 'string' && o.bmeTicker.trim()
            ? o.bmeTicker.trim().toUpperCase()
            : null,
      });
    }
  }

  const partySlugs = Array.isArray(raw.partySlugs)
    ? [
        ...new Set(
          raw.partySlugs
            .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
            .map((x) => x.trim().toLowerCase()),
        ),
      ]
    : [];

  return {
    ok: true,
    value: {
      caseSlug,
      caseTitle,
      caseSummary,
      policyArea:
        typeof raw.policyArea === 'string' && raw.policyArea.trim()
          ? raw.policyArea.trim()
          : 'otros',
      caseStatus,
      nextMilestoneAt,
      nextMilestoneLabel:
        typeof raw.nextMilestoneLabel === 'string' && raw.nextMilestoneLabel.trim()
          ? raw.nextMilestoneLabel.trim().slice(0, 200)
          : null,
      entryKind,
      verificationTier,
      eventDate: parsedDate.toISOString(),
      title,
      summary,
      canonicalUrl,
      sourceSlug:
        typeof raw.sourceSlug === 'string' && raw.sourceSlug.trim()
          ? raw.sourceSlug.trim()
          : undefined,
      sourceName:
        typeof raw.sourceName === 'string' && raw.sourceName.trim()
          ? raw.sourceName.trim().slice(0, 140)
          : undefined,
      author:
        typeof raw.author === 'string' && raw.author.trim() ? raw.author.trim().slice(0, 140) : null,
      additionalSources,
      boeIds,
      expedientes,
      organizations,
      partySlugs,
      autoPublish: raw.autoPublish === true,
    },
  };
}

function decodeBasicEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&euro;/g, '€')
    .replace(/&#(\d+);/g, (_, d: string) => {
      const n = Number.parseInt(d, 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : '';
    })
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function readTag(xml: string, tag: string): string | null {
  const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i');
  const m = xml.match(re);
  if (!m?.[1]) return null;
  const cleaned = decodeBasicEntities(m[1]);
  return cleaned || null;
}

function parseAmountEur(raw: string | null): number | null {
  if (!raw) return null;
  const m = raw.match(/(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)/);
  if (!m?.[1]) return null;
  const token = m[1];
  const normalized =
    token.includes('.') && token.includes(',')
      ? token.replace(/\./g, '').replace(',', '.')
      : token.includes(',') && /,\d{1,2}$/.test(token)
        ? token.replace(',', '.')
        : /^\d{1,3}(\.\d{3})+$/.test(token)
          ? token.replace(/\./g, '')
          : token;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

export function parseAeboeAnchorXml(boeId: string, xml: string): OfficialAnchor {
  const normalizedId = boeId.trim().toUpperCase();
  const kind: OfficialAnchor['kind'] = normalizedId.startsWith('BOE-B-') ? 'boe_b' : 'boe_a';
  const xmlSha256 = crypto.createHash('sha256').update(xml, 'utf8').digest('hex');

  const title = readTag(xml, 'titulo');
  const department = readTag(xml, 'departamento');
  const pubRaw = readTag(xml, 'fecha_publicacion');
  const digits = pubRaw?.replace(/\D/g, '') ?? '';
  const publishedAt =
    digits.length === 8 ? `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}` : null;

  const textoMatch = xml.match(/<texto\b[^>]*>([\s\S]*?)<\/texto>/i);
  const plainText = decodeBasicEntities(textoMatch?.[1] ?? xml);

  const procedure =
    readTag(xml, 'procedimiento') ??
    plainText.match(/Procedimiento:\s*([^.;]+?)(?:\s+\d+\.|$)/i)?.[1]?.trim() ??
    null;

  const amountStr =
    plainText.match(/Valor de la oferta seleccionada:\s*([0-9.,]+\s*(?:euros?|€))/i)?.[1] ??
    plainText.match(/Importe de adjudicaci[óo]n:\s*([0-9.,]+\s*(?:euros?|€))/i)?.[1] ??
    plainText.match(/Presupuesto base de licitaci[óo]n[^:]*:\s*([0-9.,]+\s*(?:euros?|€))/i)?.[1] ??
    readTag(xml, 'importe');

  const expediente =
    `${plainText} ${title ?? ''}`.match(/Expediente:\s*([^\s.;<]+)/i)?.[1]?.trim() ??
    extractExpedientesFromText(`${plainText} ${title ?? ''}`)[0] ??
    null;

  const adjudicatariosSection =
    plainText.match(/12\.\s*Adjudicatarios?:\s*([\s\S]*?)(?:\b13\.\s*Valor|\b14\.|\b15\.|\b16\.|$)/i)?.[1] ??
    plainText;

  const rawContractor =
    adjudicatariosSection
      .match(/12\.\d+\)\s*Nombre:\s*([^;]+?)(?:\s+12\.\d+\)|$)/i)?.[1]
      ?.trim() ??
    adjudicatariosSection
      .match(/Nombre:\s*([^;]+?)(?:\s+(?:12\.\d+\)|NIF|CIF|Pa[íi]s|13\.)|$)/i)?.[1]
      ?.trim() ??
    null;
  const contractorName = rawContractor
    ? rawContractor.replace(/\.+$/, (dots) =>
        /(?:S\.L|S\.A)$/i.test(rawContractor.replace(/\.+$/, '')) ? '.' : dots.length > 1 ? '.' : '',
      )
    : null;

  const contractorTaxId =
    adjudicatariosSection
      .match(/(?:12\.\d+\)\s*)?(?:NIF|CIF|N[úu]mero de identificaci[óo]n fiscal):\s*([A-Z]\d{7}[A-Z0-9]|\d{8}[A-Z])/i)?.[1]
      ?.toUpperCase() ?? null;

  return {
    kind,
    externalId: normalizedId,
    url: `https://www.boe.es/diario_boe/txt.php?id=${normalizedId}`,
    title,
    publishedAt,
    department,
    amountEur: parseAmountEur(amountStr),
    procedure,
    contractorName,
    contractorTaxId,
    xmlSha256,
    verifiedAt: new Date().toISOString(),
    verificationStatus: 'verified_aeboe',
    note: expediente ? `Expediente ${expediente}` : null,
  };
}

export async function verifyBoeIdWithAeboe(boeId: string): Promise<OfficialAnchor> {
  const normalizedId = boeId.trim().toUpperCase();
  const kind: OfficialAnchor['kind'] = normalizedId.startsWith('BOE-B-') ? 'boe_b' : 'boe_a';
  const fallback: OfficialAnchor = {
    kind,
    externalId: normalizedId,
    url: `https://www.boe.es/diario_boe/txt.php?id=${normalizedId}`,
    verificationStatus: 'linked_external',
  };

  if (!/^BOE-[AB]-\d{4}-\d{1,6}$/.test(normalizedId)) return fallback;

  try {
    const res = await fetch(
      `https://www.boe.es/diario_boe/xml.php?id=${encodeURIComponent(normalizedId)}`,
      {
        headers: {
          Accept: 'application/xml, text/xml;q=0.9, */*;q=0.8',
          'User-Agent': 'RastroPublico/0.1 (+https://github.com/ulihhhh/rastropublico)',
        },
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!res.ok) return fallback;
    const xml = await res.text();
    if (!xml.includes('<documento') && !xml.includes('<metadatos')) return fallback;
    return parseAeboeAnchorXml(normalizedId, xml);
  } catch {
    return fallback;
  }
}
