import crypto from 'node:crypto';
import type {
  CaseEventAdditionalSource,
  StatementKind,
  StatementQuoteStatus,
  StatementUrlStatus,
  StatementVerificationTier,
} from '@rastropublico/db';

// Núcleo determinista y sin red de la Fase 1.6 (coste 0 €, sin LLM). Todo lo que decide
// si una cita es literal o a quién se atribuye una declaración vive aquí y está testeado.

// ---------------------------------------------------------------------------
// Normalización y verificación literal de citas contra una transcripción
// ---------------------------------------------------------------------------

export function normalizeForMatch(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[«»“”"'‘’`´]/g, ' ')
    .replace(/[^a-z0-9ñ]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export interface TranscriptSegment {
  startSec: number | null;
  text: string;
}

export interface QuoteVerification {
  status: Exclude<StatementQuoteStatus, 'pending' | 'no_quote'>;
  similarity: number;
  timestampSec: number | null;
}

function bigrams(tokens: string[]): Set<string> {
  const set = new Set<string>();
  for (let i = 0; i < tokens.length - 1; i += 1) set.add(`${tokens[i]} ${tokens[i + 1]}`);
  return set;
}

/**
 * Verifica una cita palabra por palabra contra la transcripción (insensible a mayúsculas,
 * tildes, comillas y puntuación). `verified` exige coincidencia literal contigua; `partial`
 * exige >= 85 % de bigramas de la cita presentes (p. ej. cortes con muletillas intercaladas).
 * Devuelve el segundo de inicio del segmento donde aparece cuando la transcripción es temporizada.
 */
export function verifyQuoteInTranscript(
  quote: string,
  segments: TranscriptSegment[],
): QuoteVerification {
  const nq = normalizeForMatch(quote);
  if (nq.length < 8) return { status: 'unverified', similarity: 0, timestampSec: null };

  let joined = '';
  const starts: Array<{ offset: number; startSec: number | null }> = [];
  for (const seg of segments) {
    const norm = normalizeForMatch(seg.text);
    if (!norm) continue;
    starts.push({ offset: joined.length, startSec: seg.startSec });
    joined += `${norm} `;
  }

  const idx = joined.indexOf(nq);
  if (idx >= 0) {
    let startSec: number | null = null;
    for (const s of starts) {
      if (s.offset <= idx) startSec = s.startSec;
      else break;
    }
    return { status: 'verified', similarity: 1, timestampSec: startSec };
  }

  const qTokens = nq.split(' ');
  const qBigrams = bigrams(qTokens);
  if (qBigrams.size === 0) return { status: 'unverified', similarity: 0, timestampSec: null };
  const tBigrams = bigrams(joined.trim().split(' '));
  let hit = 0;
  for (const b of qBigrams) if (tBigrams.has(b)) hit += 1;
  const similarity = hit / qBigrams.size;
  return {
    status: similarity >= 0.85 ? 'partial' : 'unverified',
    similarity: Number(similarity.toFixed(3)),
    timestampSec: null,
  };
}

export function sha256Hex(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

// ---------------------------------------------------------------------------
// Transcripciones: VTT / SRT / texto plano / HTML
// ---------------------------------------------------------------------------

const TIME_RE = /(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})/;

function toSeconds(match: RegExpMatchArray): number {
  const h = match[1] ? Number(match[1]) : 0;
  return h * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4]) / 1000;
}

export function parseTimedTranscript(raw: string): TranscriptSegment[] {
  const text = raw.replace(/\r/g, '');
  if (!/-->/.test(text)) {
    const plain = text.trim();
    return plain ? [{ startSec: null, text: plain }] : [];
  }

  const segments: TranscriptSegment[] = [];
  let lastText = '';
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split('\n').map((l) => l.trim());
    const timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx < 0) continue;
    const m = lines[timeIdx].match(TIME_RE);
    if (!m) continue;
    const body = lines
      .slice(timeIdx + 1)
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!body || body === lastText) continue; // los subtítulos automáticos de YouTube repiten líneas
    lastText = body;
    segments.push({ startSec: Math.floor(toSeconds(m)), text: body });
  }
  return segments;
}

export function htmlToPlainText(html: string): string {
  return html
    .replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

export function withTimestampUrl(mediaUrl: string, seconds: number | null): string {
  if (seconds === null) return mediaUrl;
  try {
    const u = new URL(mediaUrl);
    if (/youtube\.com|youtu\.be/i.test(u.hostname)) {
      u.searchParams.set('t', `${seconds}s`);
      return u.toString();
    }
  } catch {
    // URL no válida: se deja tal cual
  }
  return mediaUrl;
}

// ---------------------------------------------------------------------------
// Feeds RSS 2.0 / Atom (sin dependencias)
// ---------------------------------------------------------------------------

export interface FeedItem {
  title: string;
  link: string;
  summary: string;
  publishedAt: Date | null;
  author: string | null;
  publisherName: string | null;
  publisherUrl: string | null;
}

function decodeEntities(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');
}

function cleanText(s: string): string {
  return decodeEntities(decodeEntities(s)).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function tag(block: string, name: string): string | null {
  const m = block.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? m[1] : null;
}

export function parseFeed(xml: string): FeedItem[] {
  const items: FeedItem[] = [];
  const blocks = [
    ...xml.matchAll(/<item\b[\s\S]*?<\/item>/gi),
    ...xml.matchAll(/<entry\b[\s\S]*?<\/entry>/gi),
  ].map((m) => m[0]);

  for (const block of blocks) {
    const title = cleanText(tag(block, 'title') ?? '');
    if (!title) continue;

    let link = cleanText(tag(block, 'link') ?? '');
    if (!link) {
      const href = block.match(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*>/i);
      link = href ? decodeEntities(href[1]) : '';
    }
    if (!link) continue;

    const summary = cleanText(
      tag(block, 'description') ??
        tag(block, 'summary') ??
        tag(block, 'media:description') ??
        tag(block, 'content') ??
        '',
    );
    const dateRaw = tag(block, 'pubDate') ?? tag(block, 'published') ?? tag(block, 'updated') ?? tag(block, 'dc:date');
    const parsedDate = dateRaw ? new Date(cleanText(dateRaw)) : null;
    const author = cleanText(tag(block, 'dc:creator') ?? tag(block, 'name') ?? '') || null;
    const sourceTag = block.match(/<source\b[^>]*\burl=["']([^"']+)["'][^>]*>([\s\S]*?)<\/source>/i);

    items.push({
      title,
      link,
      summary,
      publishedAt: parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : null,
      author,
      publisherName: sourceTag ? cleanText(sourceTag[2]) || null : null,
      publisherUrl: sourceTag ? decodeEntities(sourceTag[1]) : null,
    });
  }
  return items;
}

/** Detecta `<link rel="alternate" type="application/rss+xml">` y canales de YouTube en HTML público. */
export function discoverFeedsInHtml(
  html: string,
  baseUrl: string,
): Array<{ kind: 'rss' | 'youtube'; url: string; label: string | null }> {
  const found = new Map<string, { kind: 'rss' | 'youtube'; url: string; label: string | null }>();
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tagText = m[0];
    if (!/rel=["']alternate["']/i.test(tagText)) continue;
    if (!/type=["']application\/(rss|atom)\+xml["']/i.test(tagText)) continue;
    const href = tagText.match(/href=["']([^"']+)["']/i)?.[1];
    if (!href) continue;
    try {
      const url = new URL(decodeEntities(href), baseUrl).toString();
      const label = tagText.match(/title=["']([^"']+)["']/i)?.[1] ?? null;
      found.set(url, { kind: 'rss', url, label: label ? decodeEntities(label) : null });
    } catch {
      // href inválido
    }
  }
  for (const m of html.matchAll(/youtube\.com\/channel\/(UC[0-9A-Za-z_-]{22})/g)) {
    const url = `https://www.youtube.com/feeds/videos.xml?channel_id=${m[1]}`;
    found.set(url, { kind: 'youtube', url, label: null });
  }
  return [...found.values()];
}

// ---------------------------------------------------------------------------
// Clasificación de candidatos (heurística explicable; el humano revisa siempre)
// ---------------------------------------------------------------------------

export interface PoliticalFigure {
  name: string;
  pattern: RegExp;
  partySlug: string;
  role: string;
}

export const POLITICAL_FIGURES: PoliticalFigure[] = [
  { name: 'Alberto Núñez Feijóo', pattern: /feij[oó]o/i, partySlug: 'pp', role: 'Presidente del PP' },
  { name: 'Miguel Tellado', pattern: /tellado/i, partySlug: 'pp', role: 'Secretario general del PP' },
  { name: 'Ester Muñoz', pattern: /ester mu[nñ]oz/i, partySlug: 'pp', role: 'Portavoz del Grupo Popular en el Congreso' },
  { name: 'Cuca Gamarra', pattern: /gamarra/i, partySlug: 'pp', role: 'Dirigente del PP' },
  { name: 'Santiago Abascal', pattern: /abascal/i, partySlug: 'vox', role: 'Presidente de Vox' },
  { name: 'Ignacio Garriga', pattern: /garriga/i, partySlug: 'vox', role: 'Secretario general de Vox' },
  { name: 'Ainhoa García Flórez', pattern: /ainhoa garc[ií]a/i, partySlug: 'vox', role: 'Portavoz de Vox' },
  { name: 'Pedro Sánchez', pattern: /pedro s[aá]nchez/i, partySlug: 'psoe', role: 'Presidente del Gobierno en funciones' },
  { name: 'Francina Armengol', pattern: /armengol/i, partySlug: 'psoe', role: 'Presidenta del Congreso en funciones' },
  { name: 'María Jesús Montero', pattern: /montero/i, partySlug: 'psoe', role: 'Dirigente del PSOE' },
  { name: 'Rebeca Torró', pattern: /torr[oó]\b/i, partySlug: 'psoe', role: 'Secretaria de Organización del PSOE' },
  { name: 'Elma Saiz', pattern: /elma saiz/i, partySlug: 'psoe', role: 'Portavoz del Gobierno en funciones' },
  { name: 'Ada Colau', pattern: /colau/i, partySlug: 'frente-amplio', role: 'Candidata de Frente Amplio' },
  { name: 'Yolanda Díaz', pattern: /yolanda d[ií]az/i, partySlug: 'frente-amplio', role: 'Dirigente de Frente Amplio' },
  { name: 'Gabriel Rufián', pattern: /rufi[aá]n/i, partySlug: 'erc', role: 'Portavoz de ERC' },
  { name: 'Arnaldo Otegi', pattern: /otegi/i, partySlug: 'eh-bildu', role: 'Coordinador general de EH Bildu' },
  { name: 'Míriam Nogueras', pattern: /nogueras/i, partySlug: 'junts', role: 'Portavoz de Junts en el Congreso' },
  { name: 'Aitor Esteban', pattern: /aitor esteban/i, partySlug: 'pnv', role: 'Portavoz del PNV en el Congreso' },
  { name: 'José Ignacio García', pattern: /jos[eé] ignacio garc[ií]a/i, partySlug: 'adelante-andalucia', role: 'Portavoz de Adelante Andalucía' },
];

const PARTY_MENTIONS: Array<{ slug: string; pattern: RegExp }> = [
  { slug: 'pp', pattern: /\bPP\b|partido popular/i },
  { slug: 'vox', pattern: /\bvox\b/i },
  { slug: 'psoe', pattern: /\bpsoe\b|socialistas?\b/i },
  { slug: 'frente-amplio', pattern: /frente amplio/i },
  { slug: 'erc', pattern: /\berc\b|esquerra/i },
  { slug: 'eh-bildu', pattern: /bildu/i },
  { slug: 'junts', pattern: /\bjunts\b/i },
  { slug: 'pnv', pattern: /\bpnv\b/i },
  { slug: 'bng', pattern: /\bbng\b/i },
  { slug: 'compromis', pattern: /compromís|compromis/i },
  { slug: 'adelante-andalucia', pattern: /adelante andaluc[ií]a/i },
  { slug: 'cc', pattern: /coalici[oó]n canaria/i },
  { slug: 'upn', pattern: /\bupn\b/i },
];

const EVENT_KEYWORDS =
  /rueda de prensa|comparecencia|comparece|compareci[oó]|entrevista|declaraciones|declara\b|valoraci[oó]n|discurso|nota de prensa|comunicado|investidura|negociaci[oó]n|coalici[oó]n|l[ií]neas rojas|junta directiva|comit[eé] (federal|de acci[oó]n)/i;

export interface StatementCandidate {
  isCandidate: boolean;
  statementKind: StatementKind;
  speaker: string | null;
  speakerRole: string | null;
  partySlug: string | null;
  partySlugsMentioned: string[];
}

function findFirstFigure(text: string): PoliticalFigure | null {
  let best: { figure: PoliticalFigure; idx: number } | null = null;
  for (const figure of POLITICAL_FIGURES) {
    const m = figure.pattern.exec(text);
    if (m && (best === null || m.index < best.idx)) {
      best = { figure, idx: m.index };
    }
  }
  return best?.figure ?? null;
}

function findLeadingPartySlug(title: string): string | null {
  const trimmed = title.trim();
  for (const p of PARTY_MENTIONS) {
    const m = p.pattern.exec(trimmed);
    if (m && m.index <= 20) return p.slug;
  }
  return null;
}

export function classifyStatementCandidate(input: { title: string; summary?: string }): StatementCandidate {
  const title = input.title ?? '';
  const summary = input.summary ?? '';
  const text = `${title} ${summary}`;
  // Prioriza siempre el orador que aparece primero en el titular; si no hay ninguno, en el resumen.
  const figure = findFirstFigure(title) ?? findFirstFigure(summary);
  const mentioned = PARTY_MENTIONS.filter((p) => p.pattern.test(text)).map((p) => p.slug);
  const keyword = EVENT_KEYWORDS.test(text);

  let statementKind: StatementKind = 'speech';
  if (/entrevista/i.test(text)) statementKind = 'interview';
  else if (/nota de prensa|comunicado/i.test(text)) statementKind = 'official_note';
  else if (/rueda de prensa|compareci/i.test(text)) statementKind = 'press_conference';

  const partySlug =
    figure?.partySlug ??
    (mentioned.length === 1 ? mentioned[0] : findLeadingPartySlug(title));
  return {
    isCandidate: keyword && (figure !== null || mentioned.length > 0),
    statementKind,
    speaker: figure?.name ?? null,
    speakerRole: figure?.role ?? null,
    partySlug,
    partySlugsMentioned: mentioned,
  };
}

// ---------------------------------------------------------------------------
// Prioridad de fuentes y deduplicación agrupando en additional_sources
// ---------------------------------------------------------------------------

const TIER_RANK: Record<string, number> = {
  institutional_transcript: 40,
  party_primary_record: 30,
  press_agency_quote: 20,
  media_report: 10,
};

const URL_STATUS_RANK: Record<string, number> = {
  verified: 3,
  redirect: 1,
  pending_url: 0,
};

/** Puntuación determinista de confianza: institucional > partido > agencia > medio; URL verificada > redirect > pendiente. */
export function sourceTrustRank(
  verificationTier: StatementVerificationTier | string,
  urlStatus: StatementUrlStatus | string,
): number {
  return (TIER_RANK[verificationTier] ?? 0) + (URL_STATUS_RANK[urlStatus] ?? 0);
}

export function stripHeadlinePublisher(title: string): string {
  return title
    .replace(/^(?:directo\s*\|\s*|en directo\s*\|\s*)/i, '')
    .replace(/\s+[-|–—]\s+[^-|–—]{2,45}$/, '')
    .trim();
}

const STOPWORDS_ES = new Set([
  'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'de', 'del', 'al', 'en', 'y', 'o', 'u',
  'a', 'ante', 'bajo', 'con', 'contra', 'desde', 'entre', 'hacia', 'hasta', 'para', 'por', 'segun',
  'sin', 'sobre', 'tras', 'que', 'quien', 'como', 'cuando', 'donde', 'pero', 'mas', 'menos', 'muy',
  'ya', 'no', 'si', 'ni', 'se', 'su', 'sus', 'le', 'les', 'lo', 'me', 'nos', 'este', 'esta', 'esto',
  'estos', 'estas', 'ese', 'esa', 'eso', 'es', 'son', 'fue', 'ser', 'ha', 'han', 'hay', 'va', 'van',
  'para', 'todo', 'toda', 'todos', 'todas', 'tras', 'tambien', 'asi', 'hoy', 'ayer', 'ano', 'anos',
]);

export function extractContentTokens(title: string): Set<string> {
  const norm = normalizeForMatch(stripHeadlinePublisher(title));
  const tokens = new Set<string>();
  for (const tok of norm.split(' ')) {
    if (tok.length < 3 || STOPWORDS_ES.has(tok)) continue;
    tokens.add(tok);
  }
  return tokens;
}

export function normalizeSpeakerKey(speaker: string | null | undefined): string | null {
  if (!speaker) return null;
  const cleaned = normalizeForMatch(speaker)
    .replace(/^direccion de /, '')
    .trim();
  if (!cleaned || cleaned === 'por identificar') return null;
  return cleaned;
}

export interface DedupComparableStatement {
  speaker: string | null;
  partyId: number | null;
  policyArea: string;
  eventDate: Date;
  title: string;
  intakeOrigin?: string | null;
}

/**
 * Decide si dos declaraciones corresponden al mismo acto/noticia para agruparlas en `additional_sources`.
 * Conserva desgloses temáticos intencionales del mismo acto (p. ej. pensiones vs fiscalidad en el mismo discurso).
 */
export function isSameEventCluster(
  a: DedupComparableStatement,
  b: DedupComparableStatement,
): boolean {
  const diffHours = Math.abs(a.eventDate.getTime() - b.eventDate.getTime()) / 3_600_000;
  if (diffHours > 36) return false;

  const spA = normalizeSpeakerKey(a.speaker);
  const spB = normalizeSpeakerKey(b.speaker);
  if (spA && spB && spA !== spB) return false;

  // No fusionar dos entradas de distinto tema cuando ambas provienen del desglose temático del dossier
  if (
    a.intakeOrigin === 'search_sweep' &&
    b.intakeOrigin === 'search_sweep' &&
    a.policyArea !== b.policyArea
  ) {
    return false;
  }

  const tokA = extractContentTokens(a.title);
  const tokB = extractContentTokens(b.title);
  if (tokA.size === 0 || tokB.size === 0) return false;

  let shared = 0;
  for (const t of tokA) if (tokB.has(t)) shared += 1;
  const overlap = shared / Math.min(tokA.size, tokB.size);

  // Anclas de acto único en el mismo día y mismo orador
  const normA = normalizeForMatch(stripHeadlinePublisher(a.title));
  const normB = normalizeForMatch(stripHeadlinePublisher(b.title));
  if (spA && spB && spA === spB) {
    if (normA.includes('consejo de ministros') && normB.includes('consejo de ministros')) {
      return true;
    }
    if (
      (normA.includes('valoracion') || normA.includes('respaldo')) &&
      (normB.includes('valoracion') || normB.includes('respaldo')) &&
      spA.includes('coalicion canaria')
    ) {
      return true;
    }
    if (shared >= 2 && overlap >= 0.4) return true;
    if (shared >= 3 && overlap >= 0.3) return true;
    return false;
  }

  // Uno o ambos sin orador identificado: exigir mismo partido (o ambos null) y solape alto de titular
  if (a.partyId !== null && b.partyId !== null && a.partyId !== b.partyId) return false;
  return shared >= 3 && overlap >= 0.5;
}

/** Fusiona listas de `additional_sources` deduplicando por URL y excluyendo la URL principal activa. */
export function mergeAdditionalSources(
  existing: CaseEventAdditionalSource[],
  incoming: CaseEventAdditionalSource[],
  primaryUrl: string | null,
): CaseEventAdditionalSource[] {
  const seen = new Set<string>();
  if (primaryUrl) seen.add(primaryUrl);
  const merged: CaseEventAdditionalSource[] = [];
  for (const item of [...existing, ...incoming]) {
    if (!item.url || seen.has(item.url)) continue;
    seen.add(item.url);
    merged.push(item);
  }
  return merged;
}

// ---------------------------------------------------------------------------
// Resolución de fuentes por dominio y nivel de verificación
// ---------------------------------------------------------------------------

export interface SourceLite {
  id: number;
  slug: string;
  name: string;
  sourceType: string;
  baseUrl: string;
}

export function buildSourceHostIndex(rows: SourceLite[]): Map<string, SourceLite> {
  const index = new Map<string, SourceLite>();
  for (const row of rows) {
    try {
      index.set(new URL(row.baseUrl).hostname.replace(/^www\./i, '').toLowerCase(), row);
    } catch {
      // baseUrl no parseable
    }
  }
  return index;
}

export function resolveSourceByUrl(index: Map<string, SourceLite>, url: string): SourceLite | null {
  try {
    const host = new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
    if (index.has(host)) return index.get(host)!;
    for (const [known, row] of index) {
      if (host.endsWith(`.${known}`)) return row;
    }
  } catch {
    // url no válida
  }
  return null;
}

export function tierForSourceType(sourceType: string | null | undefined): StatementVerificationTier {
  switch (sourceType) {
    case 'official_primary':
    case 'institutional_audit':
      return 'institutional_transcript';
    case 'party_official':
      return 'party_primary_record';
    case 'press_agency':
      return 'press_agency_quote';
    default:
      return 'media_report';
  }
}

export function isGoogleNewsLink(url: string): boolean {
  try {
    return new URL(url).hostname.endsWith('news.google.com');
  } catch {
    return false;
  }
}

export function googleNewsFeedUrl(query: string, days: number): string {
  const q = encodeURIComponent(`${query} when:${Math.max(1, Math.min(30, Math.round(days)))}d`);
  return `https://news.google.com/rss/search?q=${q}&hl=es&gl=ES&ceid=ES:es`;
}

// ---------------------------------------------------------------------------
// Relación declaración ↔ compromiso (taxonomía discursiva)
// ---------------------------------------------------------------------------

export const STATEMENT_RELATION_TYPES = [
  'reaffirms',
  'softens',
  'contradicts_rhetoric',
  'clarifies',
  'contextual',
] as const;

export function isStatementRelationType(value: string): boolean {
  return (STATEMENT_RELATION_TYPES as readonly string[]).includes(value);
}
