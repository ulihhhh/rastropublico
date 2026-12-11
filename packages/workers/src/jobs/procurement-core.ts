import { createHash } from 'node:crypto';
import type {
  ContractFeedKind,
  ContractModificationMeta,
  ContractProcedureType,
  ContractStatusCode,
  ContractType,
} from '@rastropublico/db';
import {
  classifyParliamentPolicyArea,
  decodeXmlEntities,
  normalizeText,
  parseSpanishDate,
  stripTags,
} from './parliament-core.js';

// Núcleo puro y determinista para Fase 3 (PLACSP ATOM/CODICE, BDNS SNPSAP REST,
// resolución de entidades NIF/CIF/DIR3/UTE e indicadores objetivos de contratación).

export const PLACSP_LICITACIONES_ATOM_URL =
  'https://contrataciondelsectorpublico.gob.es/sindicacion/sindicacion_643/licitacionesPerfilesContratanteCompleto3.atom';
export const PLACSP_MENORES_ATOM_URL =
  'https://contrataciondelsectorpublico.gob.es/sindicacion/sindicacion_1143/contratosMenoresPerfilesContratantes.atom';
export const BDNS_API_BASE_URL = 'https://www.pap.hacienda.gob.es/bdnstrans/api';

export interface ParsedContract {
  externalId: string;
  expediente: string;
  feedKind: ContractFeedKind;
  statusCode: ContractStatusCode;
  title: string;
  contractType: ContractType;
  procedureType: ContractProcedureType;
  cpvCode: string | null;
  policyArea: string;
  contractingBodyName: string;
  contractingBodyTaxId: string | null;
  contractingBodyDir3: string | null;
  awardeeName: string | null;
  awardeeTaxId: string | null;
  isUte: boolean;
  budgetAmountEur: number | null;
  awardAmountEur: number | null;
  finalAmountEur: number | null;
  overrunPct: number | null;
  offersReceived: number | null;
  modificationsCount: number;
  extensionsCount: number;
  modificationsMeta: ContractModificationMeta[];
  publishedAt: Date | null;
  awardedAt: Date | null;
  updatedAtSource: Date | null;
  sourceUrl: string;
  rawSha256: string;
  rawMetadata: Record<string, unknown>;
}

export interface ParsedSubsidyCall {
  bdnsCode: string;
  title: string;
  grantingBodyName: string;
  grantingLevel: 'estatal' | 'autonomica' | 'local' | 'otra';
  policyArea: string;
  purpose: string | null;
  beneficiaryType: string | null;
  region: string | null;
  isMrr: boolean;
  budgetAmountEur: number | null;
  publishedAt: Date | null;
  sourceUrl: string;
  rawSha256: string;
  rawMetadata: Record<string, unknown>;
}

export interface ParsedSubsidyGrant {
  externalId: string;
  bdnsCode: string;
  callTitle: string | null;
  grantingBodyName: string | null;
  beneficiaryName: string;
  beneficiaryTaxId: string | null;
  instrument: string | null;
  amountEur: number;
  equivalentAidEur: number | null;
  grantedAt: Date | null;
  policyArea: string;
  sourceUrl: string;
  rawSha256: string;
  rawMetadata: Record<string, unknown>;
}

function sha256(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

// --- Normalización de NIF/CIF, DIR3, UTEs y razones sociales ---

export function normalizeSpanishTaxId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const clean = raw
    .toUpperCase()
    .replace(/^ES[-.\s]?/, '')
    .replace(/[^A-Z0-9]/g, '')
    .trim();
  if (clean.length < 8 || clean.length > 10) return null;
  // CIF (letra + 7 dígitos + control), NIF (8 dígitos + letra), NIE (X/Y/Z + 7 dígitos + letra)
  if (
    /^[ABCDEFGHJKLMNPQRSUVW]\d{7}[0-9A-J]$/.test(clean) ||
    /^\d{8}[A-Z]$/.test(clean) ||
    /^[XYZ]\d{7}[A-Z]$/.test(clean)
  ) {
    return clean;
  }
  return null;
}

export function isUteName(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const norm = normalizeText(raw);
  return (
    /\bute\b/.test(norm) ||
    norm.includes('u.t.e') ||
    norm.includes('union temporal de empresas') ||
    norm.includes('union temporal')
  );
}

const LEGAL_SUFFIX_RE =
  /\b(s\.?a\.?u\.?|s\.?l\.?u\.?|s\.?l\.?p\.?|s\.?l\.?l\.?|s\.?a\.?|s\.?l\.?|s\.?c\.?|s\.?coop\.?|u\.?t\.?e\.?|sociedad anonima|sociedad limitada|unipersonal|espanola|espana)\b/gi;

export function normalizeOrganizationName(raw: string): string {
  const base = raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(LEGAL_SUFFIX_RE, ' ')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return base || normalizeText(raw);
}

export function slugifyOrganization(name: string, taxId?: string | null): string {
  const base = normalizeOrganizationName(name)
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .slice(0, 56)
    .replace(/^-+|-+$/g, '');
  const suffix = taxId ? `-${taxId.toLowerCase()}` : '';
  return `${base || 'entidad'}${suffix}`;
}

export function computeOrgNameSimilarity(nameA: string, nameB: string): number {
  const normA = normalizeOrganizationName(nameA);
  const normB = normalizeOrganizationName(nameB);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  const tokensA = new Set(normA.split(' ').filter((t) => t.length >= 2));
  const tokensB = new Set(normB.split(' ').filter((t) => t.length >= 2));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let shared = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) shared += 1;
  }
  const dice = (2 * shared) / (tokensA.size + tokensB.size);
  return Number(dice.toFixed(3));
}

// --- Helpers XML (namespaces CODICE / ATOM) ---

function getTagBlock(xml: string, localTag: string): string | null {
  const re = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${localTag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[a-zA-Z0-9_-]+:)?${localTag}>`, 'i');
  const m = re.exec(xml);
  return m ? m[1] : null;
}

function getAllTagBlocks(xml: string, localTag: string): string[] {
  const re = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${localTag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[a-zA-Z0-9_-]+:)?${localTag}>`, 'gi');
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    out.push(m[1]);
  }
  return out;
}

function getTagText(xml: string, localTag: string): string | null {
  const block = getTagBlock(xml, localTag);
  if (block === null) return null;
  const cleaned = stripTags(block);
  return cleaned.length > 0 ? cleaned : null;
}

function parseNumericAmount(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Number(raw.toFixed(2));
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().replace(/[€\s]/g, '');
  if (!clean) return null;
  // Formato español (1.234,56) vs ISO (1234.56)
  const normalized =
    clean.includes(',') && clean.includes('.')
      ? clean.replace(/\./g, '').replace(',', '.')
      : clean.includes(',') && !clean.includes('.')
        ? clean.replace(',', '.')
        : clean;
  const num = Number(normalized);
  return Number.isFinite(num) ? Number(num.toFixed(2)) : null;
}

function mapCodiceContractType(code: string | null): ContractType {
  switch (code?.trim()) {
    case '1':
      return 'suministros';
    case '2':
      return 'servicios';
    case '3':
      return 'obras';
    case '21':
    case '22':
    case '31':
    case '32':
      return 'concesion';
    case '50':
      return 'privado';
    default:
      return 'other';
  }
}

function mapCodiceProcedureType(code: string | null, feedKind: ContractFeedKind): ContractProcedureType {
  if (feedKind === 'contrato_menor') return 'contrato_menor';
  switch (code?.trim()) {
    case '1':
    case '9':
    case '100':
      return 'abierto';
    case '2':
      return 'restringido';
    case '3':
      return 'negociado_con_publicidad';
    case '4':
      return 'negociado_sin_publicidad';
    case '6':
      return 'contrato_menor';
    case '7':
      return 'acuerdo_marco';
    case '8':
      return 'emergencia';
    default:
      return 'other';
  }
}

function mapCodiceStatus(code: string | null): ContractStatusCode {
  const upper = (code ?? '').trim().toUpperCase();
  if (upper === 'PRE' || upper === 'PUB' || upper === 'EV' || upper === 'ADJ' || upper === 'RES' || upper === 'ANUL') {
    return upper;
  }
  return 'OTHER';
}

function extractPartyIdByScheme(partyXml: string, schemePattern: RegExp): string | null {
  const re = /<(?:[a-zA-Z0-9_-]+:)?ID\b([^>]*)>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?ID>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(partyXml)) !== null) {
    const attrs = m[1] ?? '';
    const value = stripTags(m[2] ?? '');
    if (!value) continue;
    if (schemePattern.test(attrs)) return value;
  }
  return null;
}

// --- 1. Parser PLACSP ATOM/CODICE ---

export function parsePlacspAtomFeed(
  xml: string,
  feedKind: ContractFeedKind = 'licitacion',
): { entries: ParsedContract[]; nextFeedUrl: string | null } {
  const nextLinkMatch =
    /<link\b[^>]*rel=["']next["'][^>]*href=["']([^"']+)["'][^>]*\/?>/i.exec(xml) ??
    /<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']next["'][^>]*\/?>/i.exec(xml);
  const nextFeedUrl = nextLinkMatch ? decodeXmlEntities(nextLinkMatch[1]) : null;

  const entryBlocks = getAllTagBlocks(xml, 'entry');
  const entries: ParsedContract[] = [];

  for (const entryXml of entryBlocks) {
    const entryId = getTagText(entryXml, 'id');
    const updatedAtSource = parseSpanishDate(getTagText(entryXml, 'updated'));
    const linkMatch = /<link\b[^>]*href=["']([^"']+)["'][^>]*\/?>/i.exec(entryXml);
    const sourceUrl = linkMatch
      ? decodeXmlEntities(linkMatch[1])
      : feedKind === 'contrato_menor'
        ? PLACSP_MENORES_ATOM_URL
        : PLACSP_LICITACIONES_ATOM_URL;

    const folderBlock = getTagBlock(entryXml, 'ContractFolderStatus') ?? entryXml;
    const expediente = getTagText(folderBlock, 'ContractFolderID') ?? entryId ?? '';
    const statusCode = mapCodiceStatus(getTagText(folderBlock, 'ContractFolderStatusCode'));

    const projectBlock = getTagBlock(folderBlock, 'ProcurementProject') ?? folderBlock;
    const title =
      getTagText(projectBlock, 'Name') ??
      getTagText(entryXml, 'title') ??
      `Expediente ${expediente}`;
    if (!expediente || !title) continue;

    const contractType = mapCodiceContractType(getTagText(projectBlock, 'TypeCode'));
    const cpvCode = getTagText(projectBlock, 'ItemClassificationCode');

    const budgetBlock = getTagBlock(projectBlock, 'BudgetAmount') ?? projectBlock;
    const budgetAmountEur =
      parseNumericAmount(getTagText(budgetBlock, 'TaxExclusiveAmount')) ??
      parseNumericAmount(getTagText(budgetBlock, 'TotalAmount')) ??
      parseNumericAmount(getTagText(budgetBlock, 'EstimatedOverallContractAmount'));

    const contractingBlock =
      getTagBlock(folderBlock, 'LocatedContractingParty') ??
      getTagBlock(folderBlock, 'ContractingParty') ??
      '';
    const contractingBodyName =
      getTagText(contractingBlock, 'Name') ?? 'Órgano de contratación no especificado';
    const contractingBodyDir3 = extractPartyIdByScheme(contractingBlock, /DIR3/i);
    const contractingBodyTaxId = normalizeSpanishTaxId(
      extractPartyIdByScheme(contractingBlock, /NIF|CIF/i) ??
        getTagText(contractingBlock, 'ID'),
    );

    const tenderingBlock = getTagBlock(folderBlock, 'TenderingProcess') ?? '';
    const procedureType = mapCodiceProcedureType(
      getTagText(tenderingBlock, 'ProcedureCode'),
      feedKind,
    );

    const tenderResultBlock = getTagBlock(folderBlock, 'TenderResult') ?? '';
    const winningPartyBlock = getTagBlock(tenderResultBlock, 'WinningParty') ?? '';
    const awardeeName = getTagText(winningPartyBlock, 'Name');
    const awardeeTaxId = normalizeSpanishTaxId(
      extractPartyIdByScheme(winningPartyBlock, /NIF|CIF|ID/i) ??
        getTagText(winningPartyBlock, 'ID'),
    );
    const awardedProjectBlock = getTagBlock(tenderResultBlock, 'AwardedTenderedProject') ?? tenderResultBlock;
    const awardAmountEur =
      parseNumericAmount(getTagText(awardedProjectBlock, 'TaxExclusiveAmount')) ??
      parseNumericAmount(getTagText(awardedProjectBlock, 'PayableAmount'));
    const offersRaw = getTagText(tenderResultBlock, 'ReceivedTenderQuantity');
    const offersReceived = offersRaw && /^\d+$/.test(offersRaw) ? Number(offersRaw) : null;
    const awardedAt = parseSpanishDate(getTagText(tenderResultBlock, 'AwardDate'));

    // Modificados (sobrecostes) y prórrogas
    const modBlocks = getAllTagBlocks(folderBlock, 'ContractModification');
    const modificationsMeta: ContractModificationMeta[] = [];
    let finalAmountEur: number | null = null;
    for (const mb of modBlocks) {
      const modAmount = parseNumericAmount(
        getTagText(mb, 'FinalTaxExclusiveAmount') ?? getTagText(mb, 'TaxExclusiveAmount'),
      );
      if (modAmount !== null) finalAmountEur = modAmount;
      modificationsMeta.push({
        date: getTagText(mb, 'IssueDate') ?? undefined,
        amountDeltaEur: parseNumericAmount(getTagText(mb, 'AmountDelta')),
        reason: getTagText(mb, 'Note') ?? getTagText(mb, 'Description') ?? undefined,
      });
    }
    const extBlocks = getAllTagBlocks(folderBlock, 'ContractExtension');

    let overrunPct: number | null = null;
    if (awardAmountEur && awardAmountEur > 0 && finalAmountEur && finalAmountEur > awardAmountEur) {
      overrunPct = Number((((finalAmountEur - awardAmountEur) / awardAmountEur) * 100).toFixed(2));
    } else if (budgetAmountEur && budgetAmountEur > 0 && awardAmountEur && awardAmountEur > budgetAmountEur) {
      overrunPct = Number((((awardAmountEur - budgetAmountEur) / budgetAmountEur) * 100).toFixed(2));
    }

    const publishedAt =
      parseSpanishDate(getTagText(folderBlock, 'IssueDate')) ?? updatedAtSource;

    const externalId = entryId ?? `placsp:${feedKind}:${expediente}`;

    entries.push({
      externalId,
      expediente,
      feedKind,
      statusCode,
      title,
      contractType,
      procedureType,
      cpvCode,
      policyArea: classifyParliamentPolicyArea(`${title} ${contractingBodyName}`),
      contractingBodyName,
      contractingBodyTaxId,
      contractingBodyDir3,
      awardeeName,
      awardeeTaxId,
      isUte: isUteName(awardeeName),
      budgetAmountEur,
      awardAmountEur,
      finalAmountEur,
      overrunPct,
      offersReceived,
      modificationsCount: modificationsMeta.length,
      extensionsCount: extBlocks.length,
      modificationsMeta,
      publishedAt,
      awardedAt,
      updatedAtSource,
      sourceUrl,
      rawSha256: sha256(entryXml),
      rawMetadata: { cpvCode, statusCode },
    });
  }

  return { entries, nextFeedUrl };
}

// --- 2. Parsers BDNS / SNPSAP REST JSON ---

function pickStr(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  }
  return null;
}

function inferGrantingLevel(text: string): 'estatal' | 'autonomica' | 'local' | 'otra' {
  const norm = normalizeText(text);
  if (norm.includes('estado') || norm.includes('ministerio') || norm.includes('age')) return 'estatal';
  if (
    norm.includes('comunidad') ||
    norm.includes('generalitat') ||
    norm.includes('xunta') ||
    norm.includes('junta de') ||
    norm.includes('gobierno vasco') ||
    norm.includes('gobierno de')
  ) {
    return 'autonomica';
  }
  if (norm.includes('ayuntamiento') || norm.includes('diputacion') || norm.includes('local') || norm.includes('cabildo')) {
    return 'local';
  }
  return 'otra';
}

export function parseBdnsCallsJson(rawJson: unknown): ParsedSubsidyCall[] {
  const rows: Record<string, unknown>[] = Array.isArray(rawJson)
    ? (rawJson as Record<string, unknown>[])
    : rawJson && typeof rawJson === 'object' && Array.isArray((rawJson as Record<string, unknown>).content)
      ? ((rawJson as Record<string, unknown>).content as Record<string, unknown>[])
      : [];

  const calls: ParsedSubsidyCall[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const bdnsCode = pickStr(row, ['codigoBDNS', 'numeroConvocatoria', 'bdnsCode', 'id']);
    const title = pickStr(row, ['descripcion', 'titulo', 'title']);
    if (!bdnsCode || !title) continue;

    const organo = (row.organo ?? {}) as Record<string, unknown>;
    const grantingParts = [
      pickStr(organo, ['nivel1']),
      pickStr(organo, ['nivel2']),
      pickStr(organo, ['nivel3']),
    ].filter(Boolean);
    const grantingBodyName =
      grantingParts.length > 0
        ? grantingParts.join(' — ')
        : pickStr(row, ['nivel1', 'nivel2', 'organoConvocante', 'grantingBodyName']) ??
          'Administración convocante';

    const purpose = pickStr(row, ['finalidad', 'purpose']);
    const beneficiaryType = pickStr(row, ['tipoBeneficiario', 'beneficiaryType']);
    const region = pickStr(row, ['region', 'comunidadAutonoma']);
    const isMrr = row.mrr === true || String(row.mrr ?? '').toLowerCase() === 'true';
    const budgetAmountEur = parseNumericAmount(
      row.presupuestoTotal ?? row.importe ?? row.budgetAmountEur,
    );
    const publishedAt = parseSpanishDate(
      pickStr(row, ['fechaRecepcion', 'fechaPublicacion', 'publishedAt']),
    );
    const sourceUrl =
      pickStr(row, ['urlBasesReguladoras', 'sourceUrl']) ??
      `https://www.infosubvenciones.es/bdnstrans/GE/es/convocatoria/${encodeURIComponent(bdnsCode)}`;

    calls.push({
      bdnsCode,
      title,
      grantingBodyName,
      grantingLevel: inferGrantingLevel(grantingBodyName),
      policyArea: classifyParliamentPolicyArea(`${title} ${purpose ?? ''} ${grantingBodyName}`),
      purpose,
      beneficiaryType,
      region,
      isMrr,
      budgetAmountEur,
      publishedAt,
      sourceUrl,
      rawSha256: sha256(JSON.stringify(row)),
      rawMetadata: { isMrr, region },
    });
  }
  return calls;
}

export function parseBdnsGrantsJson(rawJson: unknown): ParsedSubsidyGrant[] {
  const rows: Record<string, unknown>[] = Array.isArray(rawJson)
    ? (rawJson as Record<string, unknown>[])
    : rawJson && typeof rawJson === 'object' && Array.isArray((rawJson as Record<string, unknown>).content)
      ? ((rawJson as Record<string, unknown>).content as Record<string, unknown>[])
      : [];

  const grants: ParsedSubsidyGrant[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const bdnsCode = pickStr(row, ['codigoBDNS', 'numeroConvocatoria', 'bdnsCode']) ?? '0';
    const beneficiaryName = pickStr(row, ['beneficiario', 'nombreBeneficiario', 'beneficiaryName']);
    const amountEur = parseNumericAmount(row.importe ?? row.amountEur);
    if (!beneficiaryName || amountEur === null) continue;

    const grantId = pickStr(row, ['id', 'idConcesion', 'externalId']);
    const beneficiaryTaxId = normalizeSpanishTaxId(
      pickStr(row, ['cif', 'nif', 'codigoBeneficiario', 'beneficiaryTaxId']),
    );
    const callTitle = pickStr(row, ['convocatoria', 'descripcion', 'callTitle']);
    const organo = (row.organo ?? {}) as Record<string, unknown>;
    const grantingBodyName =
      [pickStr(organo, ['nivel1']), pickStr(organo, ['nivel2'])].filter(Boolean).join(' — ') ||
      pickStr(row, ['organoConvocante', 'nivel2', 'grantingBodyName']);
    const instrument = pickStr(row, ['instrumento', 'instrument']);
    const equivalentAidEur = parseNumericAmount(row.ayudaEquivalente ?? row.equivalentAidEur);
    const grantedAt = parseSpanishDate(pickStr(row, ['fechaConcesion', 'grantedAt']));

    const externalId =
      grantId
        ? `bdns:grant:${grantId}`
        : `bdns:grant:${bdnsCode}:${sha256(`${beneficiaryName}|${beneficiaryTaxId ?? ''}|${amountEur}|${grantedAt?.toISOString() ?? ''}`).slice(0, 16)}`;

    const sourceUrl =
      pickStr(row, ['urlBasesReguladoras', 'sourceUrl']) ??
      `https://www.infosubvenciones.es/bdnstrans/GE/es/convocatoria/${encodeURIComponent(bdnsCode)}`;

    grants.push({
      externalId,
      bdnsCode,
      callTitle,
      grantingBodyName,
      beneficiaryName,
      beneficiaryTaxId,
      instrument,
      amountEur,
      equivalentAidEur,
      grantedAt,
      policyArea: classifyParliamentPolicyArea(`${callTitle ?? ''} ${grantingBodyName ?? ''}`),
      sourceUrl,
      rawSha256: sha256(JSON.stringify(row)),
      rawMetadata: { instrument },
    });
  }
  return grants;
}

// --- 3. Indicadores objetivos de contratación pública ---

export interface ContractForIndicators {
  feedKind: string;
  contractingBodyName: string;
  awardeeName: string | null;
  awardeeTaxId: string | null;
  awardAmountEur: number | null;
  finalAmountEur: number | null;
  overrunPct: number | null;
  offersReceived: number | null;
  modificationsCount: number;
}

export interface ProcurementIndicatorsSummary {
  totalContracts: number;
  totalAwardedEur: number;
  hhiConcentration: number; // 0..10000 (Herfindahl-Hirschman)
  topAwardees: Array<{
    awardeeKey: string;
    awardeeName: string;
    awardeeTaxId: string | null;
    contractsCount: number;
    totalAmountEur: number;
    sharePct: number;
  }>;
  modifiedContractsCount: number;
  modifiedContractsPct: number;
  avgOverrunPct: number | null;
  singleBidderCount: number;
  singleBidderPct: number | null;
  minorRecurrenceFlags: Array<{
    contractingBodyName: string;
    awardeeName: string;
    awardeeTaxId: string | null;
    minorContractsCount: number;
    totalMinorAmountEur: number;
  }>;
}

export function computeProcurementIndicators(
  contracts: ContractForIndicators[],
): ProcurementIndicatorsSummary {
  const totalContracts = contracts.length;
  let totalAwardedEur = 0;

  const byAwardee = new Map<
    string,
    { name: string; taxId: string | null; count: number; total: number }
  >();
  const minorByPair = new Map<
    string,
    { body: string; awardee: string; taxId: string | null; count: number; total: number }
  >();

  let modifiedContractsCount = 0;
  const overruns: number[] = [];
  let offersKnownCount = 0;
  let singleBidderCount = 0;

  for (const c of contracts) {
    const effAmount = c.finalAmountEur ?? c.awardAmountEur ?? 0;
    if (effAmount > 0) totalAwardedEur += effAmount;

    if (c.awardeeName) {
      const key = c.awardeeTaxId ?? normalizeOrganizationName(c.awardeeName);
      const entry = byAwardee.get(key) ?? {
        name: c.awardeeName,
        taxId: c.awardeeTaxId,
        count: 0,
        total: 0,
      };
      entry.count += 1;
      entry.total += effAmount;
      byAwardee.set(key, entry);

      if (c.feedKind === 'contrato_menor') {
        const pairKey = `${normalizeOrganizationName(c.contractingBodyName)}||${key}`;
        const pair = minorByPair.get(pairKey) ?? {
          body: c.contractingBodyName,
          awardee: c.awardeeName,
          taxId: c.awardeeTaxId,
          count: 0,
          total: 0,
        };
        pair.count += 1;
        pair.total += effAmount;
        minorByPair.set(pairKey, pair);
      }
    }

    if (c.modificationsCount > 0 || (c.overrunPct !== null && c.overrunPct > 0)) {
      modifiedContractsCount += 1;
    }
    if (c.overrunPct !== null && c.overrunPct > 0) {
      overruns.push(c.overrunPct);
    }
    if (c.offersReceived !== null && c.offersReceived > 0) {
      offersKnownCount += 1;
      if (c.offersReceived === 1) singleBidderCount += 1;
    }
  }

  let hhi = 0;
  const topAwardees = Array.from(byAwardee.entries())
    .map(([awardeeKey, v]) => {
      const sharePct = totalAwardedEur > 0 ? (v.total / totalAwardedEur) * 100 : 0;
      hhi += sharePct * sharePct;
      return {
        awardeeKey,
        awardeeName: v.name,
        awardeeTaxId: v.taxId,
        contractsCount: v.count,
        totalAmountEur: Number(v.total.toFixed(2)),
        sharePct: Number(sharePct.toFixed(2)),
      };
    })
    .sort((a, b) => b.totalAmountEur - a.totalAmountEur)
    .slice(0, 10);

  const minorRecurrenceFlags = Array.from(minorByPair.values())
    .filter((p) => p.count >= 3)
    .map((p) => ({
      contractingBodyName: p.body,
      awardeeName: p.awardee,
      awardeeTaxId: p.taxId,
      minorContractsCount: p.count,
      totalMinorAmountEur: Number(p.total.toFixed(2)),
    }))
    .sort((a, b) => b.minorContractsCount - a.minorContractsCount || b.totalMinorAmountEur - a.totalMinorAmountEur)
    .slice(0, 15);

  return {
    totalContracts,
    totalAwardedEur: Number(totalAwardedEur.toFixed(2)),
    hhiConcentration: Number(hhi.toFixed(1)),
    topAwardees,
    modifiedContractsCount,
    modifiedContractsPct:
      totalContracts > 0 ? Number(((modifiedContractsCount / totalContracts) * 100).toFixed(1)) : 0,
    avgOverrunPct:
      overruns.length > 0
        ? Number((overruns.reduce((a, b) => a + b, 0) / overruns.length).toFixed(2))
        : null,
    singleBidderCount,
    singleBidderPct:
      offersKnownCount > 0 ? Number(((singleBidderCount / offersKnownCount) * 100).toFixed(1)) : null,
    minorRecurrenceFlags,
  };
}
