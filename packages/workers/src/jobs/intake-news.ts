import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  aiReviewQueue,
  caseEvents,
  caseLinks,
  db,
  ingestionRuns,
  legalActs,
  manifestoCommitments,
  organizations,
  parties,
  sources,
  trackedCases,
  type CaseEventAdditionalSource,
  type CaseEventEntryKind,
  type CaseEventVerificationTier,
  type CaseStatus,
  type OfficialAnchor,
} from '@rastropublico/db';
import { and, desc, eq, isNotNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { createAIProvider, type AIProviderKind } from '../ai/index.js';
import { classifyBoePolicyArea } from './ingest-boe.js';
import { BOE_XML_CACHE_DIR, cleanXmlText } from './verify-boe-quotes.js';

export interface ParsedBoeSectionB {
  boeId: string;
  title: string | null;
  department: string | null;
  publishedAt: string | null; // YYYY-MM-DD
  epigraph: string | null;
  modality: string | null;
  contractType: string | null;
  procedure: string | null;
  expediente: string | null;
  amountEur: number | null;
  amountText: string | null;
  contractorName: string | null;
  contractorTaxId: string | null;
  awardDate: string | null;
  xmlSha256: string;
  sourceUrl: string;
  xmlUrl: string;
}

export interface PublicHtmlMetadata {
  title: string | null;
  description: string | null;
  publishedAt: string | null;
  author: string | null;
  canonicalUrl: string;
  siteName: string | null;
}

export interface IntakeNewsOptions {
  url: string;
  title?: string;
  summary?: string;
  eventDate?: string;
  caseSlug?: string;
  caseTitle?: string;
  caseSummary?: string;
  policyArea?: string;
  caseStatus?: CaseStatus;
  nextMilestoneAt?: string;
  nextMilestoneLabel?: string;
  entryKind?: CaseEventEntryKind;
  verificationTier?: CaseEventVerificationTier;
  sourceSlugOrName?: string;
  author?: string;
  boeIds?: string[];
  expedientes?: string[];
  orgSpecs?: string[];
  partySlugs?: string[];
  useLlm?: boolean;
  provider?: AIProviderKind;
  model?: string;
  embeddingModel?: string;
  baseUrl?: string;
  think?: boolean;
  skipEmbeddings?: boolean;
  skipFetchMeta?: boolean;
  skipAeboeVerify?: boolean;
  autoPublish?: boolean;
  minSimilarity?: number;
  maxSuggestedCommitments?: number;
}

export interface ImportCaseOptions {
  filePath: string;
  skipAeboeVerify?: boolean;
  skipEmbeddings?: boolean;
  publish?: boolean;
  provider?: AIProviderKind;
  embeddingModel?: string;
  baseUrl?: string;
  minSimilarity?: number;
}

export interface VerifyAnchorsOptions {
  caseSlug?: string;
  refreshXml?: boolean;
}

const KNOWN_SOURCE_DOMAINS: Array<[RegExp, { slug: string; name: string; isOfficial: boolean }]> = [
  [/(^|\.)boe\.es$/i, { slug: 'boe', name: 'Boletín Oficial del Estado (AEBOE)', isOfficial: true }],
  [/(^|\.)contrataciondelestado\.es$/i, { slug: 'placsp', name: 'Plataforma de Contratación del Sector Público (PLACSP)', isOfficial: true }],
  [/(^|\.)congreso\.es$/i, { slug: 'congreso', name: 'Congreso de los Diputados — Datos Abiertos', isOfficial: true }],
  [/(^|\.)senado\.es$/i, { slug: 'senado', name: 'Senado de España', isOfficial: true }],
  [/(^|\.)infosubvenciones\.es$/i, { slug: 'bdns', name: 'Base de Datos Nacional de Subvenciones (SNPSAP / IGAE)', isOfficial: true }],
  [/(^|\.)elconfidencial\.com$/i, { slug: 'el-confidencial', name: 'El Confidencial', isOfficial: false }],
  [/(^|\.)elpais\.com$/i, { slug: 'elpais', name: 'El País', isOfficial: false }],
  [/(^|\.)elmundo\.es$/i, { slug: 'elmundo', name: 'El Mundo', isOfficial: false }],
  [/(^|\.)eldiario\.es$/i, { slug: 'eldiario', name: 'elDiario.es', isOfficial: false }],
  [/(^|\.)elsaltodiario\.com$/i, { slug: 'el-salto', name: 'El Salto', isOfficial: false }],
  [/(^|\.)civio\.es$/i, { slug: 'civio', name: 'Fundación Civio', isOfficial: false }],
  [/(^|\.)newtral\.es$/i, { slug: 'newtral', name: 'Newtral', isOfficial: false }],
  [/(^|\.)xataka\.com$/i, { slug: 'xataka', name: 'Xataka', isOfficial: false }],
  [/(^|\.)infobae\.com$/i, { slug: 'infobae', name: 'Infobae España', isOfficial: false }],
  [/(^|\.)efe\.com$/i, { slug: 'efe', name: 'Agencia EFE', isOfficial: false }],
  [/(^|\.)europapress\.es$/i, { slug: 'europa-press', name: 'Europa Press', isOfficial: false }],
];

const LLM_INTAKE_SCHEMA = z.object({
  summary: z.string().min(10).max(600),
  policyArea: z.string().min(2).max(60),
  suggestedEntities: z
    .array(
      z.object({
        name: z.string().min(2).max(160),
        taxId: z.string().nullable().optional(),
        orgType: z
          .enum([
            'company',
            'public_body',
            'public_company',
            'party',
            'foundation',
            'union',
            'employer_org',
            'ngo',
            'ute',
          ])
          .optional(),
        role: z
          .enum(['contractor', 'contracting_body', 'alternative_provider', 'regulator', 'mentioned'])
          .optional(),
      }),
    )
    .max(8)
    .default([]),
  suggestedPartySlugs: z.array(z.string()).max(6).default([]),
  isVerifiableFact: z.boolean().default(true),
});

export function slugifyText(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96);
}

export function inferSourceFromUrl(
  rawUrl: string,
): { slug: string | null; name: string; isOfficial: boolean } {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    for (const [pattern, match] of KNOWN_SOURCE_DOMAINS) {
      if (pattern.test(host)) {
        return match;
      }
    }
    return { slug: null, name: host, isOfficial: false };
  } catch {
    return { slug: null, name: 'Fuente externa', isOfficial: false };
  }
}

export function extractBoeReferences(text: string): string[] {
  const matches = text.match(/\bBOE-[AB]-\d{4}-\d{1,6}\b/gi) ?? [];
  return [...new Set(matches.map((m) => m.toUpperCase()))];
}

export function extractContractExpedientes(text: string): string[] {
  const matches =
    text.match(/\b20\d{2}\/[A-Z0-9]{4,16}\/[A-Z0-9-]{4,20}\b/g) ?? [];
  return [...new Set(matches)];
}

function extractXmlTag(xml: string, tagName: string): string | null {
  const re = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)</${tagName}>`, 'i');
  const m = xml.match(re);
  if (!m) return null;
  const cleaned = cleanXmlText(m[1]).trim();
  return cleaned || null;
}

export function parseSpanishEuroAmount(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/euros?/gi, '')
    .replace(/€/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  // Match Spanish format like 16.540.000,00 or 256.200,00 or 16540000.00
  const m = cleaned.match(/(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)/);
  if (!m) return null;
  const token = m[1];
  let normalized: string;
  if (token.includes('.') && token.includes(',')) {
    normalized = token.replace(/\./g, '').replace(',', '.');
  } else if (token.includes(',') && /,\d{1,2}$/.test(token)) {
    normalized = token.replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(token)) {
    normalized = token.replace(/\./g, '');
  } else {
    normalized = token;
  }
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

function parseYyyymmddIso(raw: string | null): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 8) {
    return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
  }
  return null;
}

export function parseBoeSectionBXml(boeId: string, xml: string): ParsedBoeSectionB {
  const normalizedId = boeId.toUpperCase();
  const xmlSha256 = crypto.createHash('sha256').update(xml, 'utf8').digest('hex');

  const title = extractXmlTag(xml, 'titulo');
  const department = extractXmlTag(xml, 'departamento');
  const publishedAt = parseYyyymmddIso(extractXmlTag(xml, 'fecha_publicacion'));
  const epigraph = extractXmlTag(xml, 'epigrafe');
  const modality = extractXmlTag(xml, 'modalidad');
  const contractType = extractXmlTag(xml, 'tipo');
  const procedureFromMeta = extractXmlTag(xml, 'procedimiento');
  const amountFromMeta = extractXmlTag(xml, 'importe');

  // Parse <dt>/<dd> structured blocks inside <texto>
  const textoMatch = xml.match(/<texto\b[^>]*>([\s\S]*?)<\/texto>/i);
  const textoBody = textoMatch ? textoMatch[1] : xml;
  const plainTexto = cleanXmlText(textoBody);

  let expediente: string | null = null;
  const searchSourceForExp = `${plainTexto} ${title ?? ''}`;
  const expPatterns = [
    /N[úu]mero de expediente:\s*([^\s.;<]+)/i,
    /Expediente:\s*([^\s.;<]+)/i,
  ];
  for (const re of expPatterns) {
    const m = searchSourceForExp.match(re);
    if (m?.[1]) {
      expediente = m[1].trim();
      break;
    }
  }
  if (!expediente) {
    const detected = extractContractExpedientes(searchSourceForExp);
    expediente = detected[0] ?? null;
  }

  let procedure = procedureFromMeta;
  if (!procedure) {
    const procMatch = plainTexto.match(/Procedimiento:\s*([^.;]+?)(?:\s+\d+\.|$)/i);
    if (procMatch?.[1]) procedure = procMatch[1].trim();
  }

  let amountText: string | null = amountFromMeta;
  const amountPatterns = [
    /Valor de la oferta seleccionada:\s*([0-9.,]+\s*(?:euros?|€))/i,
    /Importe de adjudicaci[óo]n:\s*([0-9.,]+\s*(?:euros?|€))/i,
    /Presupuesto base de licitaci[óo]n[^:]*:\s*([0-9.,]+\s*(?:euros?|€))/i,
    /Valor estimado[^:]*:\s*([0-9.,]+\s*(?:euros?|€))/i,
  ];
  for (const re of amountPatterns) {
    const m = plainTexto.match(re);
    if (m?.[1]) {
      amountText = m[1].trim();
      break;
    }
  }
  const amountEur = parseSpanishEuroAmount(amountText);

  // Scope contractor extraction strictly to section 12 ("12. Adjudicatarios") so section 1.2 (contracting body NIF) is never picked up
  const adjudicatariosSection =
    plainTexto.match(/12\.\s*Adjudicatarios?:\s*([\s\S]*?)(?:\b13\.\s*Valor|\b14\.|\b15\.|\b16\.|$)/i)?.[1] ??
    plainTexto;

  let contractorName: string | null = null;
  const contractorPatterns = [
    /12\.\d+\)\s*Nombre:\s*([^.;]+?(?:\s+S\.?L\.?|\s+S\.?A\.?|\s+U\.?T\.?E\.?)?)(?:\s+12\.\d+\)|\.|$)/i,
    /Nombre:\s*([A-ZÁÉÍÓÚÑ0-9][^;]{2,120}?)(?:\s+12\.\d+\)|\.\s+12\.|$)/i,
  ];
  for (const re of contractorPatterns) {
    const m = adjudicatariosSection.match(re);
    if (m?.[1]) {
      const candidate = m[1].trim().replace(/\.+$/, (dots) => (/(?:S\.L|S\.A)$/i.test(m[1].trim().replace(/\.+$/, '')) ? '.' : dots.length > 1 ? '.' : ''));
      if (!/Jefatura|Ministerio|Estado Mayor/i.test(candidate)) {
        contractorName = candidate;
        break;
      }
    }
  }

  let contractorTaxId: string | null = null;
  const taxMatch = adjudicatariosSection.match(
    /(?:12\.\d+\)\s*)?(?:NIF|CIF|N[úu]mero de identificaci[óo]n fiscal):\s*([A-Z]\d{7}[A-Z0-9]|\d{8}[A-Z])/i,
  );
  if (taxMatch?.[1]) {
    contractorTaxId = taxMatch[1].toUpperCase();
  }

  let awardDate: string | null = null;
  const awardDateMatch = plainTexto.match(
    /Fecha de adjudicaci[óo]n:\s*(\d{1,2}\s+de\s+[a-záéíóú]+\s+de\s+\d{4}|\d{2}\/\d{2}\/\d{4})/i,
  );
  if (awardDateMatch?.[1]) {
    awardDate = awardDateMatch[1].trim();
  }

  return {
    boeId: normalizedId,
    title,
    department,
    publishedAt,
    epigraph,
    modality,
    contractType,
    procedure,
    expediente,
    amountEur,
    amountText,
    contractorName,
    contractorTaxId,
    awardDate,
    xmlSha256,
    sourceUrl: `https://www.boe.es/diario_boe/txt.php?id=${normalizedId}`,
    xmlUrl: `https://www.boe.es/diario_boe/xml.php?id=${normalizedId}`,
  };
}

export async function fetchAndVerifyBoeSectionB(
  boeId: string,
  options: { refreshXml?: boolean } = {},
): Promise<ParsedBoeSectionB | null> {
  const normalizedId = boeId.trim().toUpperCase();
  if (!/^BOE-[AB]-\d{4}-\d{1,6}$/.test(normalizedId)) return null;

  await fs.mkdir(BOE_XML_CACHE_DIR, { recursive: true });
  const cachePath = path.join(BOE_XML_CACHE_DIR, `${normalizedId}.xml`);
  let xml: string | null = null;

  if (!options.refreshXml) {
    try {
      xml = await fs.readFile(cachePath, 'utf8');
    } catch {
      xml = null;
    }
  }

  if (!xml) {
    const xmlUrl = `https://www.boe.es/diario_boe/xml.php?id=${encodeURIComponent(normalizedId)}`;
    const res = await fetch(xmlUrl, {
      headers: {
        Accept: 'application/xml, text/xml;q=0.9, */*;q=0.8',
        'User-Agent': 'RastroPublico/0.1 (+https://github.com/ulihhhh/rastropublico)',
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      return null;
    }
    const body = await res.text();
    if (!body.includes('<documento') && !body.includes('<metadatos')) {
      return null;
    }
    xml = body;
    await fs.writeFile(cachePath, xml, 'utf8');
  }

  return parseBoeSectionBXml(normalizedId, xml);
}

function readHtmlMetaTag(html: string, attrName: 'property' | 'name', attrValue: string): string | null {
  const escaped = attrValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re1 = new RegExp(
    `<meta\\b[^>]*\\b${attrName}=["']${escaped}["'][^>]*\\bcontent=["']([^"']+)["'][^>]*>`,
    'i',
  );
  const re2 = new RegExp(
    `<meta\\b[^>]*\\bcontent=["']([^"']+)["'][^>]*\\b${attrName}=["']${escaped}["'][^>]*>`,
    'i',
  );
  const match = html.match(re1) ?? html.match(re2);
  if (!match?.[1]) return null;
  return cleanXmlText(match[1]).trim() || null;
}

export function extractPublicHtmlMeta(html: string, fallbackUrl: string): PublicHtmlMetadata {
  // Only read <head> metadata — never extract or retain paywalled body content
  const headMatch = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i);
  const head = headMatch ? headMatch[1] : html.slice(0, 16000);

  const ogTitle = readHtmlMetaTag(head, 'property', 'og:title');
  const twitterTitle = readHtmlMetaTag(head, 'name', 'twitter:title');
  const htmlTitleMatch = head.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const htmlTitle = htmlTitleMatch?.[1] ? cleanXmlText(htmlTitleMatch[1]).trim() : null;

  const ogDesc = readHtmlMetaTag(head, 'property', 'og:description');
  const metaDesc = readHtmlMetaTag(head, 'name', 'description');

  const publishedAt =
    readHtmlMetaTag(head, 'property', 'article:published_time') ??
    readHtmlMetaTag(head, 'name', 'date') ??
    readHtmlMetaTag(head, 'name', 'DC.date.issued') ??
    null;

  const author =
    readHtmlMetaTag(head, 'name', 'author') ??
    readHtmlMetaTag(head, 'property', 'article:author') ??
    null;

  const siteName = readHtmlMetaTag(head, 'property', 'og:site_name');

  const canonicalMatch = head.match(
    /<link\b[^>]*\brel=["']canonical["'][^>]*\bhref=["']([^"']+)["'][^>]*>/i,
  );
  const canonicalUrl = canonicalMatch?.[1]?.trim() || fallbackUrl;

  return {
    title: ogTitle ?? twitterTitle ?? htmlTitle,
    description: ogDesc ?? metaDesc,
    publishedAt,
    author,
    canonicalUrl,
    siteName,
  };
}

export async function fetchPublicMetadata(url: string): Promise<PublicHtmlMetadata | null> {
  try {
    const res = await fetch(url, {
      headers: {
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        'User-Agent': 'RastroPublico/0.1 (metadata-only civic tracker)',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const html = await res.text();
    return extractPublicHtmlMeta(html, url);
  } catch {
    return null;
  }
}

export async function upsertOrganizationRecord(input: {
  name: string;
  taxId?: string | null;
  orgType?: string;
  countryCode?: string;
  isIbex35?: boolean;
  isStateOwned?: boolean;
  bmeTicker?: string | null;
  dir3Code?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<{ id: number; slug: string; name: string }> {
  const cleanName = input.name.trim();
  const cleanTaxId = input.taxId?.trim().toUpperCase() || null;

  if (cleanTaxId) {
    const [existingByTax] = await db
      .select({ id: organizations.id, slug: organizations.slug, name: organizations.name })
      .from(organizations)
      .where(eq(organizations.taxId, cleanTaxId))
      .limit(1);
    if (existingByTax) return existingByTax;
  }

  const slug = slugifyText(cleanName) || `org-${Date.now()}`;
  const [existingBySlug] = await db
    .select({ id: organizations.id, slug: organizations.slug, name: organizations.name })
    .from(organizations)
    .where(eq(organizations.slug, slug))
    .limit(1);

  if (existingBySlug) {
    if (cleanTaxId || input.isStateOwned || input.isIbex35 || input.bmeTicker) {
      await db
        .update(organizations)
        .set({
          ...(cleanTaxId ? { taxId: cleanTaxId } : {}),
          ...(input.isStateOwned !== undefined ? { isStateOwned: input.isStateOwned } : {}),
          ...(input.isIbex35 !== undefined ? { isIbex35: input.isIbex35 } : {}),
          ...(input.bmeTicker ? { bmeTicker: input.bmeTicker } : {}),
          updatedAt: new Date(),
        })
        .where(eq(organizations.id, existingBySlug.id));
    }
    return existingBySlug;
  }

  const [created] = await db
    .insert(organizations)
    .values({
      slug,
      name: cleanName,
      taxId: cleanTaxId,
      orgType: input.orgType ?? 'company',
      countryCode: input.countryCode ?? 'ES',
      isIbex35: input.isIbex35 ?? false,
      isStateOwned: input.isStateOwned ?? false,
      bmeTicker: input.bmeTicker ?? null,
      dir3Code: input.dir3Code ?? null,
      metadata: input.metadata ?? {},
    })
    .returning({ id: organizations.id, slug: organizations.slug, name: organizations.name });

  return created;
}

async function resolveSourceRow(
  url: string,
  sourceSlugOrName?: string,
): Promise<{ sourceId: number | null; sourceName: string; isOfficial: boolean }> {
  const inferred = inferSourceFromUrl(url);
  const candidateSlug = sourceSlugOrName ? slugifyText(sourceSlugOrName) : inferred.slug;

  if (candidateSlug) {
    const [row] = await db
      .select({
        id: sources.id,
        name: sources.name,
        sourceType: sources.sourceType,
      })
      .from(sources)
      .where(eq(sources.slug, candidateSlug))
      .limit(1);
    if (row) {
      return {
        sourceId: row.id,
        sourceName: row.name,
        isOfficial: row.sourceType === 'official_primary' || row.sourceType === 'institutional_audit',
      };
    }
  }

  return {
    sourceId: null,
    sourceName: sourceSlugOrName?.trim() || inferred.name,
    isOfficial: inferred.isOfficial,
  };
}

async function findSemanticCommitmentLinks(
  embedding: number[],
  options: { minSimilarity?: number; limit?: number } = {},
): Promise<
  Array<{
    commitmentId: number;
    code: string;
    partySlug: string;
    summary: string;
    similarity: number;
  }>
> {
  const minSim = options.minSimilarity ?? 0.45;
  const limit = options.limit ?? 6;
  const vecLiteral = `[${embedding.map((v) => v.toFixed(6)).join(',')}]`;

  const rows = await db
    .select({
      commitmentId: manifestoCommitments.id,
      code: manifestoCommitments.code,
      partySlug: parties.slug,
      summary: manifestoCommitments.summary,
      distance: sql<number>`${manifestoCommitments.embedding} <=> ${vecLiteral}::vector`,
    })
    .from(manifestoCommitments)
    .innerJoin(parties, eq(manifestoCommitments.partyId, parties.id))
    .where(
      and(
        eq(manifestoCommitments.reviewStatus, 'published'),
        isNotNull(manifestoCommitments.embedding),
      ),
    )
    .orderBy(sql`${manifestoCommitments.embedding} <=> ${vecLiteral}::vector ASC`)
    .limit(limit * 2);

  return rows
    .map((r) => ({
      commitmentId: r.commitmentId,
      code: r.code,
      partySlug: r.partySlug,
      summary: r.summary,
      similarity: Math.max(0, Math.min(1, 1 - Number(r.distance))),
    }))
    .filter((r) => r.similarity >= minSim)
    .slice(0, limit);
}

async function ensureCaseLink(input: {
  caseId: number;
  eventId?: number | null;
  targetType: 'organization' | 'party' | 'commitment' | 'legal_act';
  organizationId?: number | null;
  partyId?: number | null;
  commitmentId?: number | null;
  legalActId?: number | null;
  role: string;
  rationale?: string | null;
  score?: number | null;
  reviewStatus: 'draft_ai' | 'published' | 'rejected';
}): Promise<boolean> {
  const conditions = [
    eq(caseLinks.caseId, input.caseId),
    eq(caseLinks.targetType, input.targetType),
  ];
  if (input.organizationId) conditions.push(eq(caseLinks.organizationId, input.organizationId));
  if (input.partyId) conditions.push(eq(caseLinks.partyId, input.partyId));
  if (input.commitmentId) conditions.push(eq(caseLinks.commitmentId, input.commitmentId));
  if (input.legalActId) conditions.push(eq(caseLinks.legalActId, input.legalActId));

  const [existing] = await db
    .select({ id: caseLinks.id })
    .from(caseLinks)
    .where(and(...conditions))
    .limit(1);

  if (existing) return false;

  await db.insert(caseLinks).values({
    caseId: input.caseId,
    eventId: input.eventId ?? null,
    targetType: input.targetType,
    organizationId: input.organizationId ?? null,
    partyId: input.partyId ?? null,
    commitmentId: input.commitmentId ?? null,
    legalActId: input.legalActId ?? null,
    role: input.role,
    rationale: input.rationale ?? null,
    score: input.score !== null && input.score !== undefined ? input.score.toFixed(3) : null,
    reviewStatus: input.reviewStatus,
  });
  return true;
}

function parseOrgSpec(raw: string): { name: string; taxId?: string; orgType?: string } {
  const [namePart, taxPart, typePart] = raw.split(':').map((s) => s.trim());
  return {
    name: namePart,
    taxId: taxPart || undefined,
    orgType: typePart || undefined,
  };
}

export async function runIntakeNews(options: IntakeNewsOptions): Promise<{
  caseId: number;
  caseSlug: string;
  eventId: number;
  verifiedAnchors: number;
  linkedCommitments: number;
  queueId: number | null;
}> {
  const [run] = await db
    .insert(ingestionRuns)
    .values({
      jobName: 'intake-news',
      sourceSlug: options.sourceSlugOrName ?? inferSourceFromUrl(options.url).slug,
      status: 'running',
    })
    .returning({ id: ingestionRuns.id });

  try {
    // 1. Optional public metadata fetch (never scrapes paywall body)
    const meta =
      !options.skipFetchMeta && (!options.title || !options.summary || !options.eventDate)
        ? await fetchPublicMetadata(options.url)
        : null;

    const canonicalUrl = meta?.canonicalUrl || options.url.trim();
    const sourceInfo = await resolveSourceRow(canonicalUrl, options.sourceSlugOrName);

    let title = options.title?.trim() || meta?.title?.trim() || '';
    let summary = options.summary?.trim() || meta?.description?.trim() || '';
    const author = options.author?.trim() || meta?.author?.trim() || null;

    // 2. Detect & verify BOE-B / BOE-A official anchors against AEBOE XML
    const combinedText = `${canonicalUrl} ${title} ${summary} ${(options.boeIds ?? []).join(' ')}`;
    const detectedBoeIds = [...new Set([...(options.boeIds ?? []), ...extractBoeReferences(combinedText)])];
    const detectedExpedientes = [
      ...new Set([...(options.expedientes ?? []), ...extractContractExpedientes(combinedText)]),
    ];

    const anchors: OfficialAnchor[] = [];
    const discoveredOrgs: Array<{ name: string; taxId?: string | null; orgType?: string; role: string }> =
      (options.orgSpecs ?? []).map((spec) => ({
        ...parseOrgSpec(spec),
        role: 'mentioned',
      }));

    let verifiedAnchors = 0;
    let boeEventDate: string | null = null;
    let boeDepartment: string | null = null;

    for (const boeId of detectedBoeIds) {
      const kind: OfficialAnchor['kind'] = boeId.startsWith('BOE-B-') ? 'boe_b' : 'boe_a';
      const parsed = !options.skipAeboeVerify ? await fetchAndVerifyBoeSectionB(boeId) : null;
      if (parsed) {
        verifiedAnchors += 1;
        if (!boeEventDate && parsed.publishedAt) boeEventDate = parsed.publishedAt;
        if (!boeDepartment && parsed.department) boeDepartment = parsed.department;
        if (!title && parsed.title) title = parsed.title;
        if (!summary && parsed.title) {
          summary = [
            parsed.title,
            parsed.expediente ? `Expediente ${parsed.expediente}.` : null,
            parsed.amountText ? `Importe: ${parsed.amountText}.` : null,
            parsed.procedure ? `Procedimiento: ${parsed.procedure}.` : null,
          ]
            .filter(Boolean)
            .join(' ');
        }
        if (parsed.contractorName) {
          discoveredOrgs.push({
            name: parsed.contractorName,
            taxId: parsed.contractorTaxId,
            orgType: 'company',
            role: 'contractor',
          });
        }
        if (parsed.department) {
          discoveredOrgs.push({
            name: parsed.department,
            orgType: 'public_body',
            role: 'contracting_body',
          });
        }
        anchors.push({
          kind,
          externalId: parsed.boeId,
          url: parsed.sourceUrl,
          title: parsed.title,
          publishedAt: parsed.publishedAt,
          department: parsed.department,
          amountEur: parsed.amountEur,
          procedure: parsed.procedure,
          contractorName: parsed.contractorName,
          contractorTaxId: parsed.contractorTaxId,
          xmlSha256: parsed.xmlSha256,
          verifiedAt: new Date().toISOString(),
          verificationStatus: 'verified_aeboe',
          note: parsed.expediente ? `Expediente ${parsed.expediente}` : null,
        });
        if (parsed.expediente && !detectedExpedientes.includes(parsed.expediente)) {
          detectedExpedientes.push(parsed.expediente);
        }
      } else {
        anchors.push({
          kind,
          externalId: boeId,
          url: `https://www.boe.es/diario_boe/txt.php?id=${boeId}`,
          verificationStatus: 'linked_external',
        });
      }
    }

    for (const exp of detectedExpedientes) {
      anchors.push({
        kind: 'placsp',
        externalId: exp,
        url: 'https://contrataciondelestado.es',
        verificationStatus: 'linked_external',
        note: 'Referencia de expediente pendiente de reconciliación automática en Fase 3 (PLACSP)',
      });
    }

    if (!title) {
      throw new Error(
        'No se pudo obtener el titular desde la URL (posible paywall o bloqueo). Pasa --title="..." explícitamente.',
      );
    }
    if (!summary) {
      summary = title;
    }

    // 3. Optional local LLM enrichment (gemma4:12b --no-think)
    let policyArea =
      options.policyArea?.trim() || classifyBoePolicyArea(boeDepartment, null, `${title} ${summary}`);
    const suggestedPartySlugs = new Set<string>(options.partySlugs ?? []);
    let aiProviderLabel = 'manual';
    let aiModelLabel = 'intake-news-v1';

    if (options.useLlm) {
      const provider = createAIProvider({
        provider: options.provider,
        model: options.model,
        embeddingModel: options.embeddingModel,
        baseUrl: options.baseUrl,
        think: options.think ?? false,
      });
      aiProviderLabel = provider.kind;
      aiModelLabel = provider.model;
      try {
        const llmResult = await provider.generateStructured({
          system:
            'Eres un analista documental neutral para Rastro Público (España). Resume hechos verificables en español neutro en 1-2 frases sin copiar texto protegido, clasifica el área temática y extrae empresas/organismos mencionados.',
          prompt: `Titular: ${title}\nResumen/nota inicial: ${summary}\nFuente: ${sourceInfo.sourceName}\nURL: ${canonicalUrl}\nÁreas válidas: economia_fiscalidad, administracion_publica, vivienda, empleo_pensiones, sanidad, educacion_ciencia, energia_clima, justicia_regeneracion, territorio_ccaa, seguridad_defensa, interior_migracion, politica_exterior_ue, igualdad_derechos, infraestructuras_transporte, agricultura_rural, digitalizacion_industria, otros.\nPartidos válidos: pp, psoe, vox, erc, frente-amplio, eh-bildu, junts, adelante-andalucia, pnv, compromis, bng, cc, upn.`,
          schema: LLM_INTAKE_SCHEMA,
        });
        if (!options.summary && llmResult.summary) summary = llmResult.summary;
        if (!options.policyArea && llmResult.policyArea) policyArea = llmResult.policyArea;
        for (const ent of llmResult.suggestedEntities) {
          discoveredOrgs.push({
            name: ent.name,
            taxId: ent.taxId ?? null,
            orgType: ent.orgType ?? 'company',
            role: ent.role ?? 'mentioned',
          });
        }
        for (const slug of llmResult.suggestedPartySlugs) {
          suggestedPartySlugs.add(slug.toLowerCase());
        }
      } catch (err) {
        console.warn('Aviso: fallo en enriquecimiento LLM, continuando en modo determinista:', err);
      }
    }

    // 4. Compute pgvector embedding (coste 0 € con embeddinggemma)
    let embedding: number[] | null = null;
    let embeddingModel: string | null = null;
    if (!options.skipEmbeddings) {
      try {
        const embedProvider = createAIProvider({
          provider: options.provider,
          embeddingModel: options.embeddingModel ?? 'embeddinggemma',
          baseUrl: options.baseUrl,
        });
        embedding = await embedProvider.embed(`${title}\n${summary}`);
        embeddingModel = `${embedProvider.kind}:${embedProvider.embeddingModel}:${embedProvider.embeddingDimensions}`;
      } catch (err) {
        console.warn('Aviso: no se pudo generar embedding local, continuando sin vector:', err);
      }
    }

    // 5. Resolve or create parent tracked_case
    const caseSlug = options.caseSlug?.trim() || slugifyText(options.caseTitle || title);
    const reviewStatus: 'draft_ai' | 'published' = options.autoPublish ? 'published' : 'draft_ai';

    let [caseRow] = await db
      .select()
      .from(trackedCases)
      .where(eq(trackedCases.slug, caseSlug))
      .limit(1);

    if (!caseRow) {
      [caseRow] = await db
        .insert(trackedCases)
        .values({
          slug: caseSlug,
          title: options.caseTitle?.trim() || title,
          summary: options.caseSummary?.trim() || summary,
          policyArea,
          status: options.caseStatus ?? 'monitoring',
          reviewStatus,
          nextMilestoneAt: options.nextMilestoneAt ? new Date(options.nextMilestoneAt) : null,
          nextMilestoneLabel: options.nextMilestoneLabel?.trim() || null,
          embedding,
          embeddingModel,
          metadata: { tags: [policyArea] },
        })
        .returning();
    } else if (embedding && !caseRow.embedding) {
      await db
        .update(trackedCases)
        .set({ embedding, embeddingModel, updatedAt: new Date() })
        .where(eq(trackedCases.id, caseRow.id));
    }

    // 6. Determine entryKind & verificationTier strictly separating primary vs press
    const entryKind: CaseEventEntryKind =
      options.entryKind ?? (sourceInfo.isOfficial ? 'official_record' : 'press_report');
    const verificationTier: CaseEventVerificationTier =
      options.verificationTier ??
      (entryKind === 'official_record'
        ? 'primary_official'
        : verifiedAnchors > 0
          ? 'corroborated_official'
          : 'press_only');

    const eventDateRaw = options.eventDate || boeEventDate || meta?.publishedAt || new Date().toISOString();
    const parsedEventDate = new Date(eventDateRaw);
    const eventDate = Number.isNaN(parsedEventDate.getTime()) ? new Date() : parsedEventDate;

    // Link legal_act if a BOE-A already exists in legal_acts
    let linkedLegalActId: number | null = null;
    for (const boeId of detectedBoeIds) {
      const [act] = await db
        .select({ id: legalActs.id })
        .from(legalActs)
        .where(eq(legalActs.boeId, boeId))
        .limit(1);
      if (act) {
        linkedLegalActId = act.id;
        break;
      }
    }

    const [eventRow] = await db
      .insert(caseEvents)
      .values({
        caseId: caseRow.id,
        entryKind,
        verificationTier,
        eventDate,
        title,
        summary,
        sourceId: sourceInfo.sourceId,
        sourceName: sourceInfo.sourceName,
        canonicalUrl,
        author,
        additionalSources: [],
        officialAnchors: anchors,
        legalActId: linkedLegalActId,
        reviewStatus,
        intakeOrigin: 'cli',
        embedding,
        embeddingModel,
      })
      .returning();

    // 7. Upsert organizations & link to case
    for (const org of discoveredOrgs) {
      if (!org.name) continue;
      const orgRow = await upsertOrganizationRecord({
        name: org.name,
        taxId: org.taxId,
        orgType: org.orgType,
      });
      await ensureCaseLink({
        caseId: caseRow.id,
        eventId: eventRow.id,
        targetType: 'organization',
        organizationId: orgRow.id,
        role: org.role,
        rationale: `Entidad vinculada en "${title}"`,
        reviewStatus,
      });
    }

    // Link mentioned parties
    for (const partySlug of suggestedPartySlugs) {
      const [partyRow] = await db
        .select({ id: parties.id })
        .from(parties)
        .where(eq(parties.slug, partySlug))
        .limit(1);
      if (partyRow) {
        await ensureCaseLink({
          caseId: caseRow.id,
          eventId: eventRow.id,
          targetType: 'party',
          partyId: partyRow.id,
          role: 'mentioned',
          rationale: `Formación mencionada en "${title}"`,
          reviewStatus,
        });
      }
    }

    // 8. Semantic cross-linking against 29-N published commitments (contextual only!)
    let linkedCommitments = 0;
    const commitmentSuggestions: Array<{
      commitmentId: number;
      code: string;
      partySlug: string;
      summary: string;
      similarity: number;
    }> = [];

    if (embedding) {
      const matches = await findSemanticCommitmentLinks(embedding, {
        minSimilarity: options.minSimilarity ?? 0.38,
        limit: options.maxSuggestedCommitments ?? 5,
      });
      for (const m of matches) {
        commitmentSuggestions.push(m);
        const created = await ensureCaseLink({
          caseId: caseRow.id,
          eventId: eventRow.id,
          targetType: 'commitment',
          commitmentId: m.commitmentId,
          role: 'related',
          rationale: `Vínculo contextual por similitud semántica (${(m.similarity * 100).toFixed(1)} %). No altera fulfillment_status automáticamente.`,
          score: m.similarity,
          reviewStatus: 'draft_ai',
        });
        if (created) linkedCommitments += 1;
      }
    }

    // 9. Queue in ai_review_queue (human-in-the-loop) unless autoPublish
    let queueId: number | null = null;
    if (!options.autoPublish) {
      const [queueRow] = await db
        .insert(aiReviewQueue)
        .values({
          taskType: 'news_linking',
          targetTable: 'case_events',
          targetId: eventRow.id,
          proposedPayload: {
            caseId: caseRow.id,
            caseSlug: caseRow.slug,
            caseTitle: caseRow.title,
            policyArea,
            entryKind,
            verificationTier,
            eventDate: eventDate.toISOString(),
            title,
            summary,
            sourceName: sourceInfo.sourceName,
            canonicalUrl,
            author,
            officialAnchors: anchors,
            suggestedCommitments: commitmentSuggestions,
          },
          evidenceCitations: [
            {
              source: sourceInfo.sourceName,
              url: canonicalUrl,
              verificationTier,
            },
            ...anchors.map((a) => ({
              source: a.kind.toUpperCase(),
              externalId: a.externalId,
              url: a.url,
              verificationStatus: a.verificationStatus,
              xmlSha256: a.xmlSha256,
            })),
          ],
          provider: aiProviderLabel,
          model: aiModelLabel,
          confidence: verifiedAnchors > 0 ? '0.920' : '0.750',
          status: 'pending',
        })
        .returning({ id: aiReviewQueue.id });
      queueId = queueRow.id;
    }

    await db
      .update(ingestionRuns)
      .set({
        status: 'succeeded',
        itemsProcessed: 1,
        itemsCreated: 1,
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, run.id));

    console.log(
      `Intake completado: caso="${caseRow.slug}" (id=${caseRow.id}), hito id=${eventRow.id}, anclas BOE verificadas=${verifiedAnchors}, compromisos contextuales=${linkedCommitments}, cola=${queueId ?? 'publicado'}.`,
    );

    return {
      caseId: caseRow.id,
      caseSlug: caseRow.slug,
      eventId: eventRow.id,
      verifiedAnchors,
      linkedCommitments,
      queueId,
    };
  } catch (err) {
    await db
      .update(ingestionRuns)
      .set({
        status: 'failed',
        errorMessage: err instanceof Error ? err.message : String(err),
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, run.id));
    throw err;
  }
}

const IMPORT_CASE_SCHEMA = z.object({
  case: z.object({
    slug: z.string().min(2),
    title: z.string().min(4),
    summary: z.string().min(10),
    policyArea: z.string().min(2),
    status: z.enum(['monitoring', 'active', 'resolved', 'archived']).default('monitoring'),
    nextMilestoneAt: z.string().nullable().optional(),
    nextMilestoneLabel: z.string().nullable().optional(),
    tags: z.array(z.string()).default([]),
    notes: z.string().optional(),
  }),
  organizations: z
    .array(
      z.object({
        name: z.string().min(2),
        taxId: z.string().nullable().optional(),
        orgType: z.string().default('company'),
        countryCode: z.string().default('ES'),
        isIbex35: z.boolean().default(false),
        isStateOwned: z.boolean().default(false),
        bmeTicker: z.string().nullable().optional(),
        dir3Code: z.string().nullable().optional(),
        role: z.string().default('related'),
        rationale: z.string().optional(),
        metadata: z.record(z.unknown()).optional(),
      }),
    )
    .default([]),
  parties: z
    .array(
      z.object({
        slug: z.string().min(2),
        role: z.string().default('mentioned'),
        rationale: z.string().optional(),
      }),
    )
    .default([]),
  events: z
    .array(
      z.object({
        entryKind: z.enum(['official_record', 'press_report']),
        verificationTier: z.enum([
          'primary_official',
          'corroborated_official',
          'press_only',
          'classified_no_public_record',
        ]),
        eventDate: z.string().min(8),
        title: z.string().min(4),
        summary: z.string().min(10),
        sourceSlug: z.string().optional(),
        sourceName: z.string().optional(),
        canonicalUrl: z.string().url(),
        author: z.string().nullable().optional(),
        additionalSources: z
          .array(
            z.object({
              name: z.string(),
              sourceSlug: z.string().nullable().optional(),
              url: z.string().url(),
              publishedAt: z.string().nullable().optional(),
              angle: z.string().nullable().optional(),
            }),
          )
          .default([]),
        officialAnchors: z
          .array(
            z.object({
              kind: z.enum([
                'boe_a',
                'boe_b',
                'placsp',
                'congreso',
                'senado',
                'bdns',
                'other_official',
              ]),
              externalId: z.string(),
              url: z.string().nullable().optional(),
              title: z.string().nullable().optional(),
              publishedAt: z.string().nullable().optional(),
              department: z.string().nullable().optional(),
              amountEur: z.number().nullable().optional(),
              procedure: z.string().nullable().optional(),
              contractorName: z.string().nullable().optional(),
              contractorTaxId: z.string().nullable().optional(),
              note: z.string().nullable().optional(),
            }),
          )
          .default([]),
      }),
    )
    .min(1),
});

export async function runImportCase(options: ImportCaseOptions): Promise<{
  caseId: number;
  eventsCreated: number;
  eventsUpdated: number;
  verifiedAnchors: number;
  linkedCommitments: number;
}> {
  const repoRoot = path.resolve(import.meta.dirname, '../../../..');
  const absPath = path.isAbsolute(options.filePath)
    ? options.filePath
    : path.resolve(repoRoot, options.filePath);
  const raw = JSON.parse(await fs.readFile(absPath, 'utf8'));
  const data = IMPORT_CASE_SCHEMA.parse(raw);

  const [run] = await db
    .insert(ingestionRuns)
    .values({
      jobName: 'import-case',
      sourceSlug: data.case.slug,
      status: 'running',
    })
    .returning({ id: ingestionRuns.id });

  try {
    const reviewStatus: 'draft_ai' | 'published' = options.publish ? 'published' : 'draft_ai';

    let embedProvider: ReturnType<typeof createAIProvider> | null = null;
    if (!options.skipEmbeddings) {
      try {
        embedProvider = createAIProvider({
          provider: options.provider,
          embeddingModel: options.embeddingModel ?? 'embeddinggemma',
          baseUrl: options.baseUrl,
        });
      } catch {
        embedProvider = null;
      }
    }

    let caseEmbedding: number[] | null = null;
    let caseEmbeddingModel: string | null = null;
    if (embedProvider) {
      try {
        caseEmbedding = await embedProvider.embed(`${data.case.title}\n${data.case.summary}`);
        caseEmbeddingModel = `${embedProvider.kind}:${embedProvider.embeddingModel}:${embedProvider.embeddingDimensions}`;
      } catch (err) {
        console.warn('Aviso: no se pudo generar embedding del caso:', err);
      }
    }

    const [caseRow] = await db
      .insert(trackedCases)
      .values({
        slug: data.case.slug,
        title: data.case.title,
        summary: data.case.summary,
        policyArea: data.case.policyArea,
        status: data.case.status,
        reviewStatus,
        nextMilestoneAt: data.case.nextMilestoneAt ? new Date(data.case.nextMilestoneAt) : null,
        nextMilestoneLabel: data.case.nextMilestoneLabel ?? null,
        embedding: caseEmbedding,
        embeddingModel: caseEmbeddingModel,
        metadata: { tags: data.case.tags, notes: data.case.notes },
      })
      .onConflictDoUpdate({
        target: trackedCases.slug,
        set: {
          title: data.case.title,
          summary: data.case.summary,
          policyArea: data.case.policyArea,
          status: data.case.status,
          reviewStatus,
          nextMilestoneAt: data.case.nextMilestoneAt ? new Date(data.case.nextMilestoneAt) : null,
          nextMilestoneLabel: data.case.nextMilestoneLabel ?? null,
          ...(caseEmbedding ? { embedding: caseEmbedding, embeddingModel: caseEmbeddingModel } : {}),
          metadata: { tags: data.case.tags, notes: data.case.notes },
          updatedAt: new Date(),
        },
      })
      .returning();

    for (const org of data.organizations) {
      const orgRow = await upsertOrganizationRecord(org);
      await ensureCaseLink({
        caseId: caseRow.id,
        targetType: 'organization',
        organizationId: orgRow.id,
        role: org.role,
        rationale: org.rationale ?? null,
        reviewStatus,
      });
    }

    for (const p of data.parties) {
      const [partyRow] = await db
        .select({ id: parties.id })
        .from(parties)
        .where(eq(parties.slug, p.slug))
        .limit(1);
      if (partyRow) {
        await ensureCaseLink({
          caseId: caseRow.id,
          targetType: 'party',
          partyId: partyRow.id,
          role: p.role,
          rationale: p.rationale ?? null,
          reviewStatus,
        });
      }
    }

    let eventsCreated = 0;
    let eventsUpdated = 0;
    let verifiedAnchors = 0;

    for (const ev of data.events) {
      const sourceInfo = await resolveSourceRow(ev.canonicalUrl, ev.sourceSlug ?? ev.sourceName);
      const anchors: OfficialAnchor[] = [];

      for (const a of ev.officialAnchors) {
        if (!options.skipAeboeVerify && (a.kind === 'boe_b' || a.kind === 'boe_a')) {
          const parsed = await fetchAndVerifyBoeSectionB(a.externalId);
          if (parsed) {
            verifiedAnchors += 1;
            anchors.push({
              kind: a.kind,
              externalId: parsed.boeId,
              url: parsed.sourceUrl,
              title: parsed.title ?? a.title ?? null,
              publishedAt: parsed.publishedAt ?? a.publishedAt ?? null,
              department: parsed.department ?? a.department ?? null,
              amountEur: parsed.amountEur ?? a.amountEur ?? null,
              procedure: parsed.procedure ?? a.procedure ?? null,
              contractorName: parsed.contractorName ?? a.contractorName ?? null,
              contractorTaxId: parsed.contractorTaxId ?? a.contractorTaxId ?? null,
              xmlSha256: parsed.xmlSha256,
              verifiedAt: new Date().toISOString(),
              verificationStatus: 'verified_aeboe',
              note: a.note ?? (parsed.expediente ? `Expediente ${parsed.expediente}` : null),
            });
            continue;
          }
        }
        anchors.push({
          ...a,
          verificationStatus: 'linked_external',
        });
      }

      let evEmbedding: number[] | null = null;
      let evEmbeddingModel: string | null = null;
      if (embedProvider) {
        try {
          evEmbedding = await embedProvider.embed(`${ev.title}\n${ev.summary}`);
          evEmbeddingModel = `${embedProvider.kind}:${embedProvider.embeddingModel}:${embedProvider.embeddingDimensions}`;
        } catch {
          evEmbedding = null;
        }
      }

      const [existingEvent] = await db
        .select({ id: caseEvents.id })
        .from(caseEvents)
        .where(
          and(
            eq(caseEvents.caseId, caseRow.id),
            eq(caseEvents.canonicalUrl, ev.canonicalUrl),
            eq(caseEvents.title, ev.title),
          ),
        )
        .limit(1);

      const additionalSources: CaseEventAdditionalSource[] = ev.additionalSources.map((s) => ({
        name: s.name,
        sourceSlug: s.sourceSlug ?? null,
        url: s.url,
        publishedAt: s.publishedAt ?? null,
        angle: s.angle ?? null,
      }));

      let eventId: number;
      if (existingEvent) {
        await db
          .update(caseEvents)
          .set({
            entryKind: ev.entryKind,
            verificationTier: ev.verificationTier,
            eventDate: new Date(ev.eventDate),
            summary: ev.summary,
            sourceId: sourceInfo.sourceId,
            sourceName: ev.sourceName ?? sourceInfo.sourceName,
            author: ev.author ?? null,
            additionalSources,
            officialAnchors: anchors,
            reviewStatus,
            ...(evEmbedding ? { embedding: evEmbedding, embeddingModel: evEmbeddingModel } : {}),
            updatedAt: new Date(),
          })
          .where(eq(caseEvents.id, existingEvent.id));
        eventId = existingEvent.id;
        eventsUpdated += 1;
      } else {
        const [inserted] = await db
          .insert(caseEvents)
          .values({
            caseId: caseRow.id,
            entryKind: ev.entryKind,
            verificationTier: ev.verificationTier,
            eventDate: new Date(ev.eventDate),
            title: ev.title,
            summary: ev.summary,
            sourceId: sourceInfo.sourceId,
            sourceName: ev.sourceName ?? sourceInfo.sourceName,
            canonicalUrl: ev.canonicalUrl,
            author: ev.author ?? null,
            additionalSources,
            officialAnchors: anchors,
            reviewStatus,
            intakeOrigin: 'cli',
            embedding: evEmbedding,
            embeddingModel: evEmbeddingModel,
          })
          .returning({ id: caseEvents.id });
        eventId = inserted.id;
        eventsCreated += 1;

        if (!options.publish) {
          await db.insert(aiReviewQueue).values({
            taskType: 'news_linking',
            targetTable: 'case_events',
            targetId: eventId,
            proposedPayload: {
              caseId: caseRow.id,
              caseSlug: caseRow.slug,
              caseTitle: caseRow.title,
              policyArea: data.case.policyArea,
              entryKind: ev.entryKind,
              verificationTier: ev.verificationTier,
              eventDate: ev.eventDate,
              title: ev.title,
              summary: ev.summary,
              sourceName: ev.sourceName ?? sourceInfo.sourceName,
              canonicalUrl: ev.canonicalUrl,
              officialAnchors: anchors,
            },
            evidenceCitations: [
              { source: ev.sourceName ?? sourceInfo.sourceName, url: ev.canonicalUrl },
              ...anchors.map((a) => ({
                source: a.kind.toUpperCase(),
                externalId: a.externalId,
                url: a.url,
                verificationStatus: a.verificationStatus,
                xmlSha256: a.xmlSha256,
              })),
            ],
            provider: 'import-case',
            model: 'curated-dossier-v1',
            confidence: ev.entryKind === 'official_record' ? '0.980' : '0.850',
            status: 'pending',
          });
        }
      }
    }

    let linkedCommitments = 0;
    if (caseEmbedding) {
      const suggestions = await findSemanticCommitmentLinks(caseEmbedding, {
        minSimilarity: options.minSimilarity ?? 0.38,
        limit: 5,
      });
      for (const s of suggestions) {
        const added = await ensureCaseLink({
          caseId: caseRow.id,
          targetType: 'commitment',
          commitmentId: s.commitmentId,
          role: 'related',
          rationale: `Compromiso 29-N relacionado semánticamente (${(s.similarity * 100).toFixed(1)} % vía embeddinggemma). Solo contexto; no modifica fulfillment_status.`,
          score: s.similarity,
          reviewStatus,
        });
        if (added) linkedCommitments += 1;
      }
    }

    await db
      .update(ingestionRuns)
      .set({
        status: 'succeeded',
        itemsProcessed: data.events.length,
        itemsCreated: eventsCreated,
        itemsUpdated: eventsUpdated,
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, run.id));

    console.log(
      `Caso "${caseRow.slug}" (id=${caseRow.id}): ${eventsCreated} hitos creados, ${eventsUpdated} actualizados, ${verifiedAnchors} anclas BOE verificadas contra AEBOE XML, ${linkedCommitments} compromisos 29-N vinculados.`,
    );

    return {
      caseId: caseRow.id,
      eventsCreated,
      eventsUpdated,
      verifiedAnchors,
      linkedCommitments,
    };
  } catch (err) {
    await db
      .update(ingestionRuns)
      .set({
        status: 'failed',
        errorMessage: err instanceof Error ? err.message : String(err),
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, run.id));
    throw err;
  }
}

export async function runVerifyBoeAnchors(options: VerifyAnchorsOptions = {}): Promise<{
  eventsChecked: number;
  anchorsVerified: number;
}> {
  const [run] = await db
    .insert(ingestionRuns)
    .values({
      jobName: 'verify-boe-anchors',
      sourceSlug: options.caseSlug ?? 'boe',
      status: 'running',
    })
    .returning({ id: ingestionRuns.id });

  try {
    let targetCaseId: number | null = null;
    if (options.caseSlug) {
      const [c] = await db
        .select({ id: trackedCases.id })
        .from(trackedCases)
        .where(eq(trackedCases.slug, options.caseSlug))
        .limit(1);
      if (!c) throw new Error(`Caso no encontrado: ${options.caseSlug}`);
      targetCaseId = c.id;
    }

    const events = await db
      .select()
      .from(caseEvents)
      .where(targetCaseId ? eq(caseEvents.caseId, targetCaseId) : undefined)
      .orderBy(desc(caseEvents.eventDate));

    let anchorsVerified = 0;
    let eventsUpdated = 0;

    for (const ev of events) {
      const currentAnchors = ev.officialAnchors ?? [];
      if (currentAnchors.length === 0) continue;

      let changed = false;
      const nextAnchors: OfficialAnchor[] = [];

      for (const anchor of currentAnchors) {
        if (anchor.kind === 'boe_b' || anchor.kind === 'boe_a') {
          const parsed = await fetchAndVerifyBoeSectionB(anchor.externalId, {
            refreshXml: options.refreshXml,
          });
          if (parsed) {
            anchorsVerified += 1;
            changed = true;
            nextAnchors.push({
              ...anchor,
              externalId: parsed.boeId,
              url: parsed.sourceUrl,
              title: parsed.title ?? anchor.title ?? null,
              publishedAt: parsed.publishedAt ?? anchor.publishedAt ?? null,
              department: parsed.department ?? anchor.department ?? null,
              amountEur: parsed.amountEur ?? anchor.amountEur ?? null,
              procedure: parsed.procedure ?? anchor.procedure ?? null,
              contractorName: parsed.contractorName ?? anchor.contractorName ?? null,
              contractorTaxId: parsed.contractorTaxId ?? anchor.contractorTaxId ?? null,
              xmlSha256: parsed.xmlSha256,
              verifiedAt: new Date().toISOString(),
              verificationStatus: 'verified_aeboe',
            });
            continue;
          }
        }
        nextAnchors.push(anchor);
      }

      if (changed) {
        await db
          .update(caseEvents)
          .set({ officialAnchors: nextAnchors, updatedAt: new Date() })
          .where(eq(caseEvents.id, ev.id));
        eventsUpdated += 1;
      }
    }

    await db
      .update(ingestionRuns)
      .set({
        status: 'succeeded',
        itemsProcessed: events.length,
        itemsUpdated: eventsUpdated,
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, run.id));

    console.log(
      `Verificación de anclas BOE completada: ${events.length} hitos revisados, ${anchorsVerified} anclas verificadas contra XML AEBOE.`,
    );

    return { eventsChecked: events.length, anchorsVerified };
  } catch (err) {
    await db
      .update(ingestionRuns)
      .set({
        status: 'failed',
        errorMessage: err instanceof Error ? err.message : String(err),
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, run.id));
    throw err;
  }
}
