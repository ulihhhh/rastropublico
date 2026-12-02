import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  aiReviewQueue,
  commitmentLegalMatches,
  db,
  ingestionRuns,
  legalActs,
  manifestoCommitments,
  parties,
} from '@rastropublico/db';
import { and, asc, eq, inArray, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { createAIProvider, type AIProviderKind } from '../ai/index.js';
import { buildIdfMap, tokenizeLegalText } from './match-boe.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');
export const BOE_XML_CACHE_DIR = path.join(REPO_ROOT, 'data/cache/boe');

export type BoeQuoteVerificationStatus = 'verified' | 'partial' | 'unverified' | 'not_applicable';

export interface BoeXmlSection {
  index: number;
  heading: string;
  tagClass: string;
  text: string;
  normalizedText: string;
}

export interface BoeQuoteVerificationResult {
  status: 'verified' | 'partial' | 'unverified';
  matchedSection: string | null;
  similarity: number;
  note?: string;
}

export interface DeterministicSectionScore {
  section: BoeXmlSection;
  score: number;
  matchedTerms: string[];
  extractedQuote: string;
}

export interface DeterministicBoeMatchResult {
  clear: boolean;
  boeArticle: string | null;
  boeQuote: string | null;
  score: number;
  matchedTerms: string[];
  topSections: DeterministicSectionScore[];
}

const SKIPPED_PARAGRAPH_CLASSES = new Set([
  'firma_rey',
  'firma_ministro',
  'publicado',
  'pie_tabla',
]);

const HEADING_CLASSES = new Set([
  'articulo',
  'capitulo',
  'capitulo_num',
  'capitulo_tit',
  'seccion',
  'titulo',
  'titulo_num',
  'titulo_tit',
  'libro',
  'anexo',
  'anexo_num',
  'anexo_tit',
  'centro_negrita',
  'centro_redonda',
  'centro_cursiva',
]);

const STRUCTURAL_HEADING_RE =
  /^(?:PRE[ÁA]MBULO|EXPOSICI[ÓO]N DE MOTIVOS|T[ÍI]TULO\s+[IVX0-9]+|CAP[ÍI]TULO\s+[IVX0-9]+|SECCI[ÓO]N\s+[\dªºIVX]+|ANEXO(?:\s+[IVX0-9]+)?|DISPOSICI[ÓO]N(?:ES)?\s+(?:ADICIONAL|TRANSITORIA|DEROGATORIA|FINAL))/i;

const INLINE_CLAUSE_RE =
  /^(Artículo\s+(?:único|\d+(?:\s*(?:bis|ter|quáter|quinquies))?)\.?|Disposición\s+(?:adicional|transitoria|derogatoria|final)\s+[a-záéíóúñ0-9]+\.?|(?:Primero|Segundo|Tercero|Cuarto|Quinto|Sexto|Séptimo|Octavo|Noveno|Décimo|Undécimo|Duodécimo|Único)\.)/i;

const NAMED_XML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  laquo: '«',
  raquo: '»',
  ordf: 'ª',
  ordm: 'º',
  euro: '€',
};

export function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&([a-zA-Z]+);/g, (full, name: string) => NAMED_XML_ENTITIES[name] ?? full);
}

export function cleanXmlText(raw: string): string {
  return decodeXmlEntities(raw)
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[\u00A0\u2007\u202F]/g, ' ')
    .replace(/\u00AD/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeBoeText(raw: string): string {
  return cleanXmlText(raw)
    .replace(/([a-zA-ZÀ-ÿ])-\s+([a-zA-ZÀ-ÿ])/g, '$1$2')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseBoeXmlSections(xml: string): BoeXmlSection[] {
  // AEBOE XML also uses <texto> inside <analisis><referencias><anterior>, so strip header blocks first
  const withoutMetadata = xml
    .replace(/<metadatos\b[^>]*>[\s\S]*?<\/metadatos>/gi, '')
    .replace(/<metadata-eli\b[^>]*>[\s\S]*?<\/metadata-eli>/gi, '')
    .replace(/<analisis\b[^>]*>[\s\S]*?<\/analisis>/gi, '');

  const textoMatch = withoutMetadata.match(/<texto\b[^>]*>([\s\S]*?)<\/texto>/i);
  const body = textoMatch ? textoMatch[1] : withoutMetadata;

  const blockRe = /<(p|h[1-6]|li)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  const sections: BoeXmlSection[] = [];
  let currentHeading = 'Preámbulo';
  let idx = 0;

  let match: RegExpExecArray | null;
  while ((match = blockRe.exec(body)) !== null) {
    const tag = match[1].toLowerCase();
    const attrs = match[2] ?? '';
    const inner = match[3] ?? '';
    const classMatch = attrs.match(/\bclass\s*=\s*["']([^"']+)["']/i);
    const tagClass = (classMatch?.[1] ?? '').trim().toLowerCase();

    if (SKIPPED_PARAGRAPH_CLASSES.has(tagClass)) continue;

    const text = cleanXmlText(inner);
    if (!text) continue;

    const isHeadingTag = tag.startsWith('h');
    if (tagClass === 'articulo') {
      currentHeading = text.length > 140 ? `${text.slice(0, 137)}...` : text;
    } else if (isHeadingTag || HEADING_CLASSES.has(tagClass)) {
      if (STRUCTURAL_HEADING_RE.test(text)) {
        currentHeading = text.length > 140 ? `${text.slice(0, 137)}...` : text;
      } else if (/^[IVX]{1,6}$/.test(text) && currentHeading.startsWith('Preámbulo')) {
        currentHeading = `Preámbulo (${text})`;
      } else if (tagClass.startsWith('capitulo') || tagClass.startsWith('anexo')) {
        currentHeading = text.length > 140 ? `${text.slice(0, 137)}...` : text;
      }
    } else {
      const inlineClause = text.match(INLINE_CLAUSE_RE);
      if (inlineClause?.[1]) {
        currentHeading = inlineClause[1].replace(/\.$/, '').trim();
      }
    }

    const normalizedText = normalizeBoeText(text);
    if (normalizedText.length < 3) continue;

    sections.push({
      index: idx,
      heading: currentHeading,
      tagClass: tagClass || tag,
      text,
      normalizedText,
    });
    idx += 1;
  }

  return sections;
}

function splitEllipsisSegments(rawQuote: string): string[] {
  return rawQuote
    .split(/(?:\.{3}|…|\[\s*(?:\.{3}|…)\s*\])/)
    .map((seg) => normalizeBoeText(seg))
    .filter((seg) => seg.length >= 16);
}

function matchesSegmentsInOrder(haystack: string, segments: string[]): boolean {
  if (segments.length === 0) return false;
  let pos = 0;
  for (const seg of segments) {
    const idx = haystack.indexOf(seg, pos);
    if (idx === -1) return false;
    pos = idx + seg.length;
  }
  return true;
}

function tokenSimilarityAgainstText(normQuote: string, normSection: string): number {
  const quoteTokens = normQuote.split(' ').filter((t) => t.length >= 3);
  if (quoteTokens.length === 0) return 0;

  const sectionWords = normSection.split(' ').filter((t) => t.length >= 3);
  const sectionSet = new Set(sectionWords);
  let wordHits = 0;
  for (const t of quoteTokens) {
    if (sectionSet.has(t)) wordHits += 1;
  }
  const wordRecall = wordHits / quoteTokens.length;

  if (quoteTokens.length < 4) return wordRecall;

  const sectionBigrams = new Set<string>();
  for (let i = 0; i < sectionWords.length - 1; i += 1) {
    sectionBigrams.add(`${sectionWords[i]} ${sectionWords[i + 1]}`);
  }
  let bigramHits = 0;
  const totalBigrams = quoteTokens.length - 1;
  for (let i = 0; i < totalBigrams; i += 1) {
    if (sectionBigrams.has(`${quoteTokens[i]} ${quoteTokens[i + 1]}`)) {
      bigramHits += 1;
    }
  }
  const bigramRecall = bigramHits / totalBigrams;

  return Math.min(1, wordRecall * 0.45 + bigramRecall * 0.55);
}

export function verifyBoeQuoteAgainstXml(
  rawQuote: string,
  sections: BoeXmlSection[],
): BoeQuoteVerificationResult {
  const normQuote = normalizeBoeText(rawQuote);
  if (normQuote.length < 15 || sections.length === 0) {
    return {
      status: 'unverified',
      matchedSection: null,
      similarity: 0,
      note: 'Cita demasiado corta o XML del BOE vacío',
    };
  }

  const segments = splitEllipsisSegments(rawQuote);
  const checkLiteral = (haystack: string): boolean => {
    if (haystack.includes(normQuote)) return true;
    if (segments.length >= 1 && matchesSegmentsInOrder(haystack, segments)) return true;
    return false;
  };

  // 1. Exact literal match within a single paragraph
  for (const section of sections) {
    if (checkLiteral(section.normalizedText)) {
      return {
        status: 'verified',
        matchedSection: section.heading,
        similarity: 1,
      };
    }
  }

  // 2. Literal match spanning two consecutive paragraphs
  for (let i = 0; i < sections.length - 1; i += 1) {
    const combined = `${sections[i].normalizedText} ${sections[i + 1].normalizedText}`;
    if (checkLiteral(combined)) {
      return {
        status: 'verified',
        matchedSection: sections[i].heading,
        similarity: 1,
        note: 'Cita literal verificada entre párrafos consecutivos del XML',
      };
    }
  }

  // 3. Literal match spanning a wider block (e.g. list items inside an article)
  const fullNormalized = sections.map((s) => s.normalizedText).join(' ');
  if (checkLiteral(fullNormalized)) {
    const startIdx = fullNormalized.indexOf(segments[0] ?? normQuote);
    let cursor = 0;
    let matchedHeading = sections[0]?.heading ?? null;
    for (const s of sections) {
      const end = cursor + s.normalizedText.length;
      if (startIdx >= cursor && startIdx <= end) {
        matchedHeading = s.heading;
        break;
      }
      cursor = end + 1;
    }
    return {
      status: 'verified',
      matchedSection: matchedHeading,
      similarity: 1,
      note: 'Cita literal distribuida en varios apartados del XML',
    };
  }

  // 4. Similarity fallback against single and adjacent paragraphs
  let bestSim = 0;
  let bestHeading: string | null = null;

  for (let i = 0; i < sections.length; i += 1) {
    const sim = tokenSimilarityAgainstText(normQuote, sections[i].normalizedText);
    if (sim > bestSim) {
      bestSim = sim;
      bestHeading = sections[i].heading;
    }
    if (i + 1 < sections.length) {
      const pairSim = tokenSimilarityAgainstText(
        normQuote,
        `${sections[i].normalizedText} ${sections[i + 1].normalizedText}`,
      );
      if (pairSim > bestSim) {
        bestSim = pairSim;
        bestHeading = sections[i].heading;
      }
    }
  }

  const roundedSim = Math.round(bestSim * 1000) / 1000;
  if (roundedSim >= 0.8) {
    return {
      status: 'partial',
      matchedSection: bestHeading,
      similarity: roundedSim,
      note: `Coincidencia parcial (${Math.round(roundedSim * 100)} %) en ${bestHeading ?? 'XML'}`,
    };
  }

  return {
    status: 'unverified',
    matchedSection: bestHeading,
    similarity: roundedSim,
    note:
      roundedSim > 0
        ? `Similitud insuficiente (${Math.round(roundedSim * 100)} % en ${bestHeading ?? 'XML'})`
        : 'Cita no localizada en el XML oficial del BOE',
  };
}

function extractBestVerbatimExcerpt(
  paragraph: string,
  matchedTerms: Set<string>,
  maxChars = 480,
): string {
  if (paragraph.length <= maxChars) return paragraph;

  // Split into contiguous sentences while preserving exact substrings of `paragraph`
  const sentenceRe = /[^.!?]+(?:[.!?]+|$)/g;
  const spans: Array<{ start: number; end: number; text: string; hits: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = sentenceRe.exec(paragraph)) !== null) {
    const text = m[0].trim();
    if (!text) continue;
    const tokens = new Set(tokenizeLegalText(text));
    let hits = 0;
    for (const term of matchedTerms) {
      if (tokens.has(term)) hits += 1;
    }
    spans.push({ start: m.index, end: m.index + m[0].length, text, hits });
  }

  if (spans.length === 0) return paragraph.slice(0, maxChars).trim();

  let bestStart = 0;
  let bestEnd = 0;
  let bestScore = -1;

  for (let i = 0; i < spans.length; i += 1) {
    let accHits = 0;
    for (let j = i; j < spans.length; j += 1) {
      const candidateLen = spans[j].end - spans[i].start;
      if (candidateLen > maxChars && j > i) break;
      accHits += spans[j].hits;
      const density = accHits + (candidateLen >= 100 ? 0.25 : 0);
      if (density > bestScore) {
        bestScore = density;
        bestStart = i;
        bestEnd = j;
      }
      if (candidateLen >= maxChars) break;
    }
  }

  const snippet = paragraph.slice(spans[bestStart].start, spans[bestEnd].end).trim();
  if (snippet.length <= maxChars + 80) return snippet;
  return snippet.slice(0, maxChars).replace(/\s+\S*$/, '').trim();
}

function isOperativeHeading(heading: string): boolean {
  return /^(?:Art[íi]culo|Disposici[óo]n|Anexo|Primero|Segundo|Tercero|Cuarto|Quinto|Sexto|S[ée]ptimo|Octavo|Noveno|D[ée]cimo|Und[ée]cimo|Duod[ée]cimo|[ÚU]nico)/i.test(
    heading,
  );
}

export function findBestBoeQuoteDeterministically(
  commitment: { summary: string; verbatimQuote: string; policyArea?: string },
  sections: BoeXmlSection[],
): DeterministicBoeMatchResult {
  const commitmentTokens = Array.from(
    new Set(tokenizeLegalText(`${commitment.summary} ${commitment.verbatimQuote}`)),
  );
  if (commitmentTokens.length === 0 || sections.length === 0) {
    return {
      clear: false,
      boeArticle: null,
      boeQuote: null,
      score: 0,
      matchedTerms: [],
      topSections: [],
    };
  }

  const candidateSections = sections.filter(
    (s) => s.text.length >= 55 && !HEADING_CLASSES.has(s.tagClass),
  );
  const pool = candidateSections.length > 0 ? candidateSections : sections;

  const sectionTokenLists = pool.map((s) => tokenizeLegalText(s.text));
  const idf = buildIdfMap([...sectionTokenLists, commitmentTokens]);

  let commitmentWeightSum = 0;
  let commitmentNormSq = 0;
  for (const t of commitmentTokens) {
    const w = idf.get(t) ?? 2;
    commitmentWeightSum += w;
    commitmentNormSq += w * w;
  }
  const commitmentNorm = Math.sqrt(commitmentNormSq);

  const scored: DeterministicSectionScore[] = [];

  for (let i = 0; i < pool.length; i += 1) {
    const section = pool[i];
    const secTokenSet = new Set(sectionTokenLists[i]);
    if (secTokenSet.size < 4) continue;

    let secNormSq = 0;
    for (const t of secTokenSet) {
      const w = idf.get(t) ?? 2;
      secNormSq += w * w;
    }
    const secNorm = Math.sqrt(secNormSq);
    if (secNorm === 0) continue;

    let matchedWeight = 0;
    let dot = 0;
    const matchedTerms: string[] = [];

    for (const t of commitmentTokens) {
      if (secTokenSet.has(t)) {
        const w = idf.get(t) ?? 2;
        matchedWeight += w;
        dot += w * w;
        matchedTerms.push(t);
      }
    }

    if (matchedTerms.length === 0) continue;

    matchedTerms.sort((a, b) => (idf.get(b) ?? 0) - (idf.get(a) ?? 0));

    const weightedRecall = commitmentWeightSum > 0 ? matchedWeight / commitmentWeightSum : 0;
    const cosine = dot / (commitmentNorm * secNorm);
    const operativeBonus = isOperativeHeading(section.heading) ? 0.06 : 0;
    const rawScore = Math.min(0.99, weightedRecall * 0.55 + cosine * 0.45 + operativeBonus);
    const score = Math.round(rawScore * 1000) / 1000;

    const extractedQuote = extractBestVerbatimExcerpt(section.text, new Set(matchedTerms));

    scored.push({
      section,
      score,
      matchedTerms: matchedTerms.slice(0, 8),
      extractedQuote,
    });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.matchedTerms.length - a.matchedTerms.length;
  });

  const topSections = scored.slice(0, 6);
  const best = topSections[0];

  if (!best) {
    return {
      clear: false,
      boeArticle: null,
      boeQuote: null,
      score: 0,
      matchedTerms: [],
      topSections: [],
    };
  }

  // Conservative clarity gate: avoid claiming clear deterministic match on weak/generic overlap
  const meetsThreshold =
    (best.matchedTerms.length >= 4 && best.score >= 0.30) ||
    (best.matchedTerms.length >= 3 && best.score >= 0.38);

  if (meetsThreshold) {
    const check = verifyBoeQuoteAgainstXml(best.extractedQuote, sections);
    if (check.status === 'verified') {
      return {
        clear: true,
        boeArticle: best.section.heading,
        boeQuote: best.extractedQuote,
        score: best.score,
        matchedTerms: best.matchedTerms,
        topSections,
      };
    }
  }

  return {
    clear: false,
    boeArticle: null,
    boeQuote: null,
    score: best.score,
    matchedTerms: best.matchedTerms,
    topSections,
  };
}

export function safeBoeFilename(boeId: string): string {
  const sanitized = boeId.replace(/[^A-Za-z0-9_-]/g, '');
  if (!sanitized) throw new Error(`Identificador BOE inválido: ${boeId}`);
  return `${sanitized}.xml`;
}

export async function fetchOrReadBoeXml(
  act: { id: number; boeId: string; xmlUrl: string | null; xmlSha256: string | null },
  options: { refreshXml?: boolean } = {},
): Promise<{ xml: string; sha256: string; cachePath: string; fromCache: boolean }> {
  await fs.mkdir(BOE_XML_CACHE_DIR, { recursive: true });
  const cachePath = path.join(BOE_XML_CACHE_DIR, safeBoeFilename(act.boeId));

  let xml: string | null = null;
  let fromCache = false;

  if (!options.refreshXml) {
    try {
      xml = await fs.readFile(cachePath, 'utf8');
      fromCache = true;
    } catch {
      xml = null;
    }
  }

  if (xml === null) {
    const url = act.xmlUrl ?? `https://www.boe.es/diario_boe/xml.php?id=${encodeURIComponent(act.boeId)}`;
    const res = await fetch(url, {
      headers: {
        Accept: 'application/xml, text/xml;q=0.9, */*;q=0.1',
        'User-Agent': 'RastroPublico/0.1 (+https://github.com/ulihhhh/rastropublico)',
      },
    });
    if (!res.ok) {
      throw new Error(`No se pudo descargar XML oficial de ${act.boeId} (${res.status} ${res.statusText})`);
    }
    xml = await res.text();
    await fs.writeFile(cachePath, xml, 'utf8');
  }

  const sha256 = crypto.createHash('sha256').update(xml, 'utf8').digest('hex');

  if (!fromCache || act.xmlSha256 !== sha256) {
    await db
      .update(legalActs)
      .set({
        xmlSha256: sha256,
        xmlFetchedAt: new Date(),
      })
      .where(eq(legalActs.id, act.id));
  }

  return { xml, sha256, cachePath, fromCache };
}

function normalizeNullableText(raw: unknown, maxLen: number): string | null {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (!text) return null;
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 3).trimEnd()}...`;
}

function normalizeConfidence(raw: unknown): number {
  if (raw === null || raw === undefined || raw === '') return 0.5;
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return 0.5;
  if (n > 1 && n <= 100) return Math.round((n / 100) * 1000) / 1000;
  return Math.min(1, Math.max(0, n));
}

export const BoeLlmAnalysisSchema = z.object({
  isValidMatch: z.boolean(),
  relationType: z
    .enum(['enacts', 'advances', 'partial', 'contradicts', 'related'])
    .catch('related'),
  boeArticle: z.preprocess((v) => normalizeNullableText(v, 160), z.string().max(160).nullable()),
  boeQuote: z.preprocess((v) => normalizeNullableText(v, 1200), z.string().max(1200).nullable()),
  rationale: z.preprocess(
    (v) => normalizeNullableText(v, 600) ?? '',
    z.string().min(5).max(600),
  ),
  confidence: z.preprocess(normalizeConfidence, z.number().min(0).max(1)),
});

export type BoeLlmAnalysis = z.infer<typeof BoeLlmAnalysisSchema>;

export function buildContextExcerpts(sections: BoeXmlSection[], topSections: DeterministicSectionScore[]) {
  const seen = new Set<number>();
  const excerpts: Array<{ index: number; heading: string; text: string; deterministicScore?: number }> = [];

  // Include first 2 substantive paragraphs (preamble / object) so the model understands what the act is about
  let preambleCount = 0;
  for (const s of sections) {
    if (preambleCount >= 2) break;
    if (s.text.length < 60 || HEADING_CLASSES.has(s.tagClass)) continue;
    seen.add(s.index);
    excerpts.push({ index: s.index, heading: s.heading, text: s.text.slice(0, 900) });
    preambleCount += 1;
  }

  for (const ts of topSections) {
    if (seen.has(ts.section.index)) continue;
    seen.add(ts.section.index);
    excerpts.push({
      index: ts.section.index,
      heading: ts.section.heading,
      text: ts.section.text.slice(0, 1000),
      deterministicScore: ts.score,
    });
  }

  // Fallback if deterministic overlap found nothing: send first operative articles
  if (excerpts.length < 4) {
    for (const s of sections) {
      if (excerpts.length >= 6) break;
      if (seen.has(s.index) || s.text.length < 60 || HEADING_CLASSES.has(s.tagClass)) continue;
      seen.add(s.index);
      excerpts.push({ index: s.index, heading: s.heading, text: s.text.slice(0, 900) });
    }
  }

  return excerpts;
}

export async function analyzeMatchWithLlm(input: {
  provider: ReturnType<typeof createAIProvider>;
  act: { boeId: string; title: string; department: string | null; rank: string | null; publishedAt: Date };
  commitment: {
    code: string;
    partyShortName: string;
    policyArea: string;
    summary: string;
    verbatimQuote: string;
  };
  excerpts: Array<{ heading: string; text: string }>;
}): Promise<BoeLlmAnalysis> {
  const system = [
    'Eres un analista jurídico-político imparcial que verifica si una norma oficial del Boletín Oficial del Estado (BOE) guarda relación sustantiva real con un compromiso de un programa electoral español.',
    'Reglas estrictas:',
    '1. Responde únicamente con un objeto JSON válido siguiendo el esquema solicitado.',
    '2. Marca isValidMatch=false si la norma del BOE trata de otro tema o solo coincide en palabras genéricas (falso positivo léxico).',
    '3. Distingue jurisdicción y órgano emisor: marca isValidMatch=false si es una ley autonómica o foral (Comunidad Autónoma/Foral) frente a un compromiso estatal, o un acuerdo organizativo interno de un órgano independiente (p. ej. CGPJ o reglamento interno de un consejo consultivo).',
    '4. Sé estricto con el alcance material: marca isValidMatch=false si la norma solo realiza un acto puntual, subvención nominativa singular, convenio administrativo, actualización reglamentaria rutinaria o adopción genérica que no regula expresamente la medida o reforma legal/estructural prometida.',
    '5. Si isValidMatch=true, copia en boeQuote un fragmento 100% LITERAL y EXACTO de los extractos del XML proporcionados (sin parafrasear ni alterar palabras) y pon en boeArticle solo el encabezado corto del extracto (<= 140 caracteres).',
    '6. Si isValidMatch=false, pon boeQuote=null, boeArticle=null, relationType="related" y explica brevemente por qué no aplica en rationale.',
  ].join('\n');

  const excerptBlock = input.excerpts
    .map((e, i) => `[Extracto ${i + 1} — ${e.heading}]\n${e.text}`)
    .join('\n\n');

  const prompt = [
    `COMPROMISO ELECTORAL (${input.commitment.partyShortName} · ${input.commitment.code} · área: ${input.commitment.policyArea}):`,
    `Resumen: ${input.commitment.summary}`,
    `Cita literal del programa: "${input.commitment.verbatimQuote}"`,
    '',
    `NORMA DEL BOE (${input.act.boeId} · ${input.act.rank ?? 'Disposición'} · ${input.act.department ?? 'Sin departamento'} · ${input.act.publishedAt.toISOString().slice(0, 10)}):`,
    `Título: ${input.act.title}`,
    '',
    'EXTRACTOS LITERALES DEL XML OFICIAL DEL BOE:',
    excerptBlock,
    '',
    'Devuelve JSON con TODOS estos campos obligatorios: isValidMatch (boolean), relationType ("enacts"|"advances"|"partial"|"contradicts"|"related"), boeArticle (string corto <=140 chars o null), boeQuote (cita literal exacta o null), rationale (string en español, máximo 2 frases y <=380 caracteres), confidence (número entre 0 y 1).',
  ].join('\n');

  return input.provider.generateStructured({
    system,
    prompt,
    schema: BoeLlmAnalysisSchema,
  });
}

async function syncReviewQueueBoeEvidence(
  matchId: number,
  evidence: {
    boeArticle: string | null;
    boeQuote: string | null;
    boeQuoteStatus: BoeQuoteVerificationStatus;
    analysisProvider: string | null;
    analysisModel: string | null;
    isValidMatch?: boolean;
    llmConfidence?: number;
  },
): Promise<void> {
  const [queueRow] = await db
    .select()
    .from(aiReviewQueue)
    .where(
      and(
        eq(aiReviewQueue.targetTable, 'commitment_legal_matches'),
        eq(aiReviewQueue.targetId, matchId),
      ),
    )
    .limit(1);

  if (!queueRow) return;

  await db
    .update(aiReviewQueue)
    .set({
      proposedPayload: {
        ...(queueRow.proposedPayload ?? {}),
        boeArticle: evidence.boeArticle,
        boeQuote: evidence.boeQuote,
        boeQuoteStatus: evidence.boeQuoteStatus,
        analysisProvider: evidence.analysisProvider,
        analysisModel: evidence.analysisModel,
        ...(evidence.isValidMatch !== undefined ? { isValidMatch: evidence.isValidMatch } : {}),
        ...(evidence.llmConfidence !== undefined ? { llmConfidence: evidence.llmConfidence } : {}),
      },
    })
    .where(eq(aiReviewQueue.id, queueRow.id));
}

export interface VerifyBoeQuotesOptions {
  boeId?: string;
  statuses?: string[];
  allStatuses?: boolean;
  force?: boolean;
  refreshXml?: boolean;
  useLlm?: boolean;
  provider?: AIProviderKind;
  model?: string;
  baseUrl?: string;
  think?: boolean;
  temperature?: number;
  presencePenalty?: number;
  exportAmbiguousPath?: string;
  exportAllPath?: string;
}

export async function runVerifyBoeQuotes(options: VerifyBoeQuotesOptions = {}): Promise<void> {
  const targetStatuses = options.allStatuses
    ? ['approved', 'pending', 'rejected']
    : options.statuses && options.statuses.length > 0
      ? options.statuses
      : ['approved', 'pending'];

  const [run] = await db
    .insert(ingestionRuns)
    .values({
      jobName: 'verify-boe-quotes',
      sourceSlug: options.boeId ?? (options.useLlm ? `xml+${options.provider ?? 'llm'}` : 'xml-deterministic'),
      status: 'running',
    })
    .returning({ id: ingestionRuns.id });

  let processed = 0;
  let updated = 0;
  const counts = {
    deterministicVerified: 0,
    ambiguous: 0,
    llmVerified: 0,
    llmPartial: 0,
    llmUnverified: 0,
    llmNotApplicable: 0,
    errors: 0,
  };

  try {
    const conditions: SQL[] = [];
    if (options.boeId) {
      conditions.push(eq(legalActs.boeId, options.boeId));
    }
    if (targetStatuses.length > 0) {
      conditions.push(inArray(commitmentLegalMatches.reviewStatus, targetStatuses));
    }

    const rows = await db
      .select({
        match: commitmentLegalMatches,
        act: legalActs,
        commitment: manifestoCommitments,
        party: parties,
      })
      .from(commitmentLegalMatches)
      .innerJoin(legalActs, eq(commitmentLegalMatches.legalActId, legalActs.id))
      .innerJoin(manifestoCommitments, eq(commitmentLegalMatches.commitmentId, manifestoCommitments.id))
      .innerJoin(parties, eq(manifestoCommitments.partyId, parties.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(asc(commitmentLegalMatches.id));

    const aiProvider = options.useLlm
      ? createAIProvider({
          provider: options.provider,
          model: options.model,
          baseUrl: options.baseUrl,
          think: options.think,
          temperature: options.temperature,
          presencePenalty: options.presencePenalty,
        })
      : null;

    const xmlCacheInMemory = new Map<
      number,
      { sha256: string; sections: BoeXmlSection[] }
    >();

    const exportedAmbiguous: Array<Record<string, unknown>> = [];
    const exportedAll: Array<Record<string, unknown>> = [];

    console.log(
      `Verificando citas BOE XML para ${rows.length} cruces (estados=${targetStatuses.join(',')}, fallbackLLM=${aiProvider ? `${aiProvider.kind}/${aiProvider.model}` : 'desactivado'})...`,
    );

    for (const row of rows) {
      processed += 1;
      const { match, act, commitment, party } = row;

      let parsedXml = xmlCacheInMemory.get(act.id);
      if (!parsedXml) {
        const fetched = await fetchOrReadBoeXml(
          {
            id: act.id,
            boeId: act.boeId,
            xmlUrl: act.xmlUrl,
            xmlSha256: act.xmlSha256,
          },
          { refreshXml: options.refreshXml },
        );
        parsedXml = {
          sha256: fetched.sha256,
          sections: parseBoeXmlSections(fetched.xml),
        };
        xmlCacheInMemory.set(act.id, parsedXml);
      }

      const checkedAt = new Date().toISOString();
      const det = findBestBoeQuoteDeterministically(
        {
          summary: commitment.summary,
          verbatimQuote: commitment.verbatimQuote,
          policyArea: commitment.policyArea,
        },
        parsedXml.sections,
      );

      const excerpts = buildContextExcerpts(parsedXml.sections, det.topSections);
      const exportRecord = {
        matchId: match.id,
        reviewStatus: match.reviewStatus,
        currentRelationType: match.relationType,
        currentScore: Number(match.score),
        currentRationale: match.rationale,
        act: {
          boeId: act.boeId,
          title: act.title,
          department: act.department,
          rank: act.rank,
          policyArea: act.policyArea,
          publishedAt: act.publishedAt.toISOString(),
          sourceUrl: act.sourceUrl,
          xmlUrl: act.xmlUrl,
          xmlSha256: parsedXml.sha256,
        },
        commitment: {
          id: commitment.id,
          code: commitment.code,
          partySlug: party.slug,
          partyShortName: party.shortName,
          policyArea: commitment.policyArea,
          actionType: commitment.actionType,
          summary: commitment.summary,
          verbatimQuote: commitment.verbatimQuote,
          pageNumber: commitment.pageNumber,
        },
        deterministic: {
          clear: det.clear,
          score: det.score,
          matchedTerms: det.matchedTerms,
          boeArticle: det.boeArticle,
          boeQuote: det.boeQuote,
        },
        xmlExcerpts: excerpts,
      };
      exportedAll.push(exportRecord);

      // Skip overwriting already verified entries unless --force
      if (!options.force && match.boeQuoteStatus === 'verified' && match.boeQuote) {
        continue;
      }

      // Level 1: Clear deterministic match (0 €)
      if (det.clear && det.boeQuote) {
        const meta = {
          matchedSection: det.boeArticle,
          similarity: 1,
          checkedAt,
          xmlSha256: parsedXml.sha256,
          note: `Verificación determinista directa en XML (score=${det.score}, términos=${det.matchedTerms.join(', ')})`,
        };
        await db
          .update(commitmentLegalMatches)
          .set({
            boeArticle: det.boeArticle,
            boeQuote: det.boeQuote,
            boeQuoteStatus: 'verified',
            boeQuoteMeta: meta,
            analysisProvider: 'deterministic',
            analysisModel: 'xml-tfidf-v1',
          })
          .where(eq(commitmentLegalMatches.id, match.id));

        await syncReviewQueueBoeEvidence(match.id, {
          boeArticle: det.boeArticle,
          boeQuote: det.boeQuote,
          boeQuoteStatus: 'verified',
          analysisProvider: 'deterministic',
          analysisModel: 'xml-tfidf-v1',
        });

        counts.deterministicVerified += 1;
        updated += 1;
        console.log(
          `  [L1 ✓] #${match.id} ${party.shortName} ${commitment.code} ↔ ${act.boeId} (${det.boeArticle}, score=${det.score})`,
        );
        continue;
      }

      counts.ambiguous += 1;
      exportedAmbiguous.push(exportRecord);

      // Level 2: Optional agnostic LLM fallback (always verified deterministically against XML)
      if (!aiProvider) {
        console.log(
          `  [L1 ?] #${match.id} ${party.shortName} ${commitment.code} ↔ ${act.boeId} (${match.reviewStatus}, mejor score XML=${det.score}) -> requiere análisis Nivel 2`,
        );
        continue;
      }

      try {
        const analysis = await analyzeMatchWithLlm({
          provider: aiProvider,
          act: {
            boeId: act.boeId,
            title: act.title,
            department: act.department,
            rank: act.rank,
            publishedAt: act.publishedAt,
          },
          commitment: {
            code: commitment.code,
            partyShortName: party.shortName,
            policyArea: commitment.policyArea,
            summary: commitment.summary,
            verbatimQuote: commitment.verbatimQuote,
          },
          excerpts,
        });

        let finalStatus: BoeQuoteVerificationStatus;
        let finalArticle: string | null = analysis.boeArticle;
        let finalQuote: string | null = analysis.boeQuote;
        let matchedSection: string | null = analysis.boeArticle;
        let similarity = 0;
        let note: string | undefined;

        if (!analysis.isValidMatch || !analysis.boeQuote) {
          finalStatus = 'not_applicable';
          finalArticle = null;
          finalQuote = null;
          matchedSection = null;
          note = `Análisis ${aiProvider.kind}/${aiProvider.model}: sin relación sustantiva aplicable (${analysis.rationale})`;
          counts.llmNotApplicable += 1;
        } else {
          const check = verifyBoeQuoteAgainstXml(analysis.boeQuote, parsedXml.sections);
          finalStatus = check.status;
          matchedSection = check.matchedSection ?? analysis.boeArticle;
          finalArticle = check.matchedSection ?? analysis.boeArticle;
          similarity = check.similarity;
          note = check.note ?? `Cita verificada literalmente tras análisis ${aiProvider.kind}/${aiProvider.model}`;
          if (check.status === 'verified') counts.llmVerified += 1;
          else if (check.status === 'partial') counts.llmPartial += 1;
          else counts.llmUnverified += 1;
        }

        await db
          .update(commitmentLegalMatches)
          .set({
            boeArticle: finalArticle,
            boeQuote: finalQuote,
            boeQuoteStatus: finalStatus,
            boeQuoteMeta: {
              matchedSection,
              similarity,
              checkedAt,
              xmlSha256: parsedXml.sha256,
              note,
            },
            analysisProvider: aiProvider.kind,
            analysisModel: aiProvider.model,
            ...(match.reviewStatus === 'pending'
              ? {
                  relationType: analysis.relationType,
                  rationale: analysis.rationale,
                }
              : {}),
          })
          .where(eq(commitmentLegalMatches.id, match.id));

        await syncReviewQueueBoeEvidence(match.id, {
          boeArticle: finalArticle,
          boeQuote: finalQuote,
          boeQuoteStatus: finalStatus,
          analysisProvider: aiProvider.kind,
          analysisModel: aiProvider.model,
          isValidMatch: analysis.isValidMatch,
          llmConfidence: analysis.confidence,
        });

        updated += 1;
        console.log(
          `  [L2 ${finalStatus}] #${match.id} ${party.shortName} ${commitment.code} ↔ ${act.boeId} (valid=${analysis.isValidMatch}, sim=${similarity})`,
        );
      } catch (err) {
        counts.errors += 1;
        console.error(
          `  [L2 ERR] #${match.id} ${act.boeId}:`,
          err instanceof Error ? err.message : String(err),
        );
      }
    }

    if (options.exportAmbiguousPath) {
      const resolved = resolvePath(options.exportAmbiguousPath);
      await fs.mkdir(path.dirname(resolved), { recursive: true });
      await fs.writeFile(
        resolved,
        JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            totalExported: exportedAmbiguous.length,
            items: exportedAmbiguous,
          },
          null,
          2,
        ),
        'utf8',
      );
      console.log(`Exportados ${exportedAmbiguous.length} casos ambiguos a ${resolved}`);
    }

    if (options.exportAllPath) {
      const resolved = resolvePath(options.exportAllPath);
      await fs.mkdir(path.dirname(resolved), { recursive: true });
      await fs.writeFile(
        resolved,
        JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            totalExported: exportedAll.length,
            items: exportedAll,
          },
          null,
          2,
        ),
        'utf8',
      );
      console.log(`Exportados ${exportedAll.length} casos completos a ${resolved}`);
    }

    await db
      .update(ingestionRuns)
      .set({
        status: counts.errors > 0 ? 'partial' : 'succeeded',
        itemsProcessed: processed,
        itemsUpdated: updated,
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, run.id));

    console.log(
      `\nResumen verify-boe-quotes: procesados=${processed}, actualizados=${updated}, L1_verificados=${counts.deterministicVerified}, ambiguos=${counts.ambiguous}, L2_verificados=${counts.llmVerified}, L2_parcial=${counts.llmPartial}, L2_no_verificados=${counts.llmUnverified}, L2_no_aplica=${counts.llmNotApplicable}, errores=${counts.errors}.`,
    );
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

const ImportBoeAnalysisSchema = z.object({
  provider: z.string().trim().min(1).default('antigravity'),
  model: z.string().trim().min(1).default('antigravity-baseline-v1'),
  items: z.array(
    z.object({
      matchId: z.number().int().positive(),
      isValidMatch: z.boolean().optional(),
      relationType: z.enum(['enacts', 'advances', 'partial', 'contradicts', 'related']).optional(),
      boeArticle: z.string().trim().max(160).nullable().optional(),
      boeQuote: z.string().trim().max(1200).nullable().optional(),
      rationale: z.string().trim().max(600).optional(),
      confidence: z.number().min(0).max(1).optional(),
    }),
  ),
});

function resolvePath(inputPath: string): string {
  if (path.isAbsolute(inputPath)) return inputPath;
  return path.resolve(REPO_ROOT, inputPath);
}

export async function runImportBoeAnalysis(options: {
  filePath: string;
  applyRationale?: boolean;
}): Promise<void> {
  const absPath = resolvePath(options.filePath);
  const raw = await fs.readFile(absPath, 'utf8');
  const parsed = ImportBoeAnalysisSchema.parse(JSON.parse(raw));

  const [run] = await db
    .insert(ingestionRuns)
    .values({
      jobName: 'import-boe-analysis',
      sourceSlug: `${parsed.provider}/${parsed.model}`,
      status: 'running',
    })
    .returning({ id: ingestionRuns.id });

  let processed = 0;
  let updated = 0;
  const totals = { verified: 0, partial: 0, unverified: 0, notApplicable: 0, missing: 0 };

  try {
    const xmlCacheInMemory = new Map<number, { sha256: string; sections: BoeXmlSection[] }>();
    const checkedAt = new Date().toISOString();

    for (const item of parsed.items) {
      processed += 1;

      const [row] = await db
        .select({
          match: commitmentLegalMatches,
          act: legalActs,
        })
        .from(commitmentLegalMatches)
        .innerJoin(legalActs, eq(commitmentLegalMatches.legalActId, legalActs.id))
        .where(eq(commitmentLegalMatches.id, item.matchId))
        .limit(1);

      if (!row) {
        totals.missing += 1;
        console.warn(`  [SKIP] matchId=${item.matchId} no existe en commitment_legal_matches`);
        continue;
      }

      let parsedXml = xmlCacheInMemory.get(row.act.id);
      if (!parsedXml) {
        const fetched = await fetchOrReadBoeXml({
          id: row.act.id,
          boeId: row.act.boeId,
          xmlUrl: row.act.xmlUrl,
          xmlSha256: row.act.xmlSha256,
        });
        parsedXml = {
          sha256: fetched.sha256,
          sections: parseBoeXmlSections(fetched.xml),
        };
        xmlCacheInMemory.set(row.act.id, parsedXml);
      }

      let status: BoeQuoteVerificationStatus;
      let boeArticle: string | null = item.boeArticle ?? null;
      let boeQuote: string | null = item.boeQuote ?? null;
      let matchedSection: string | null = boeArticle;
      let similarity = 0;
      let note: string | undefined;

      if (item.isValidMatch === false || !boeQuote) {
        status = 'not_applicable';
        boeArticle = null;
        boeQuote = null;
        matchedSection = null;
        note = item.rationale
          ? `No aplicable según ${parsed.provider}/${parsed.model}: ${item.rationale}`
          : `Sin cita BOE aplicable (${parsed.provider}/${parsed.model})`;
        totals.notApplicable += 1;
      } else {
        const check = verifyBoeQuoteAgainstXml(boeQuote, parsedXml.sections);
        status = check.status;
        matchedSection = check.matchedSection ?? boeArticle;
        boeArticle = check.matchedSection ?? boeArticle;
        similarity = check.similarity;
        note =
          check.note ??
          `Cita literal verificada contra XML oficial (${parsed.provider}/${parsed.model})`;
        if (check.status === 'verified') totals.verified += 1;
        else if (check.status === 'partial') totals.partial += 1;
        else totals.unverified += 1;
      }

      const shouldUpdateRationale =
        Boolean(item.rationale) &&
        (options.applyRationale || row.match.reviewStatus === 'pending');

      await db
        .update(commitmentLegalMatches)
        .set({
          boeArticle,
          boeQuote,
          boeQuoteStatus: status,
          boeQuoteMeta: {
            matchedSection,
            similarity,
            checkedAt,
            xmlSha256: parsedXml.sha256,
            note,
          },
          analysisProvider: parsed.provider,
          analysisModel: parsed.model,
          ...(shouldUpdateRationale && item.rationale ? { rationale: item.rationale } : {}),
          ...(shouldUpdateRationale && item.relationType ? { relationType: item.relationType } : {}),
        })
        .where(eq(commitmentLegalMatches.id, row.match.id));

      await syncReviewQueueBoeEvidence(row.match.id, {
        boeArticle,
        boeQuote,
        boeQuoteStatus: status,
        analysisProvider: parsed.provider,
        analysisModel: parsed.model,
        isValidMatch: item.isValidMatch,
        llmConfidence: item.confidence,
      });

      updated += 1;
      console.log(
        `  [IMPORT ${status}] #${row.match.id} ${row.act.boeId}${boeArticle ? ` (${boeArticle})` : ''} sim=${similarity}`,
      );
    }

    await db
      .update(ingestionRuns)
      .set({
        status: 'succeeded',
        itemsProcessed: processed,
        itemsUpdated: updated,
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, run.id));

    console.log(
      `\nImportación BOE completada (${parsed.provider}/${parsed.model}): procesados=${processed}, actualizados=${updated}, verified=${totals.verified}, partial=${totals.partial}, unverified=${totals.unverified}, not_applicable=${totals.notApplicable}, missing=${totals.missing}.`,
    );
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
