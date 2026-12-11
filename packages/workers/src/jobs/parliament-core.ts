import { createHash } from 'node:crypto';
import type {
  InitiativeAmendmentMeta,
  InitiativeStatus,
  InitiativeTramitacionStep,
  InitiativeType,
  ParliamentChamber,
  ParliamentLinkRelationType,
  ParliamentVoteKind,
  SenateOutcome,
  VoteCastValue,
  VoteGroupSummaryEntry,
} from '@rastropublico/db';

// Núcleo puro y determinista para Fase 2 (Congreso de los Diputados y Senado).
// Sin I/O ni BD: parsea formatos oficiales Open Data (JSON y XML), normaliza
// grupos parlamentarios a partidos, clasifica áreas/estados y puntúa cruces
// con compromisos electorales del 29-N.

export interface ParsedInitiative {
  chamber: ParliamentChamber;
  legislature: string;
  expediente: string;
  initiativeType: InitiativeType;
  rawType: string | null;
  title: string;
  summary: string | null;
  policyArea: string;
  authorRaw: string | null;
  authorGroupCode: string | null;
  authorPartySlug: string | null;
  status: InitiativeStatus;
  rawStatus: string | null;
  presentedAt: Date | null;
  qualifiedAt: Date | null;
  closedAt: Date | null;
  senateOutcome: SenateOutcome | null;
  amendmentsCount: number;
  amendmentsMeta: InitiativeAmendmentMeta[];
  tramitacionSteps: InitiativeTramitacionStep[];
  relatedCongresoExpediente: string | null;
  boeReference: string | null;
  sourceUrl: string;
  rawUrl: string | null;
  rawSha256: string | null;
  rawMetadata: Record<string, unknown>;
}

export interface ParsedVoteRecord {
  legislatorName: string;
  seat: string | null;
  groupCode: string;
  partySlug: string | null;
  voteCast: VoteCastValue;
  rawVote: string;
}

export interface ParsedVote {
  chamber: ParliamentChamber;
  legislature: string;
  voteExternalId: string;
  sessionNumber: number | null;
  voteNumber: number | null;
  voteDate: Date;
  title: string;
  subject: string | null;
  voteKind: ParliamentVoteKind;
  expedienteRef: string | null;
  policyArea: string;
  presentCount: number;
  yesCount: number;
  noCount: number;
  abstainCount: number;
  noVoteCount: number;
  passed: boolean;
  groupSummary: VoteGroupSummaryEntry[];
  records: ParsedVoteRecord[];
  sourceUrl: string;
  rawSha256: string | null;
  rawMetadata: Record<string, unknown>;
}

export interface SenateListItem {
  expediente: string;
  tipoEx: string;
  numEx: string;
  title: string;
  rawType: string | null;
  authorRaw: string | null;
  presentedAt: Date | null;
  rawStatus: string | null;
  detailXmlUrl: string;
  sourceUrl: string;
}

export function sha256Text(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s/.-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .trim();
}

export function stripTags(raw: string): string {
  const unwrapped = raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  return decodeXmlEntities(unwrapped.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function getXmlTagText(xml: string, tag: string): string | null {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i');
  const m = re.exec(xml);
  if (!m) return null;
  const cleaned = stripTags(m[1]);
  return cleaned.length > 0 ? cleaned : null;
}

function getAllXmlBlocks(xml: string, tag: string): string[] {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'gi');
  const results: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    results.push(m[1]);
  }
  return results;
}

export function parseSpanishDate(raw: unknown): Date | null {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) return raw;
  if (typeof raw !== 'string') return null;
  const clean = raw.trim();
  if (!clean) return null;

  // dd/mm/yyyy o dd-mm-yyyy
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/.exec(clean);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
    }
  }

  // yyyy-mm-dd
  const ymd = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(clean);
  if (ymd) {
    const year = Number(ymd[1]);
    const month = Number(ymd[2]);
    const day = Number(ymd[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
    }
  }

  // dd-MMM-yyyy en español (p. ej. Senado: 18-ENE-2024)
  const esMonths: Record<string, number> = {
    ENE: 0,
    FEB: 1,
    MAR: 2,
    ABR: 3,
    MAY: 4,
    JUN: 5,
    JUL: 6,
    AGO: 7,
    SEP: 8,
    SET: 8,
    OCT: 9,
    NOV: 10,
    DIC: 11,
  };
  const dEsMy = /^(\d{1,2})[-/\s]([A-ZÁÉÍÓÚ]{3})[-/\s](\d{4})/i.exec(clean);
  if (dEsMy) {
    const day = Number(dEsMy[1]);
    const mon = esMonths[dEsMy[2].toUpperCase()];
    const year = Number(dEsMy[3]);
    if (mon !== undefined && day >= 1 && day <= 31) {
      return new Date(Date.UTC(year, mon, day, 12, 0, 0));
    }
  }

  const parsed = new Date(clean);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function legislatureToNumber(legislature: string): number {
  const clean = legislature.trim().toUpperCase();
  if (/^\d+$/.test(clean)) return Number(clean);
  const map: Record<string, number> = {
    X: 10,
    XI: 11,
    XII: 12,
    XIII: 13,
    XIV: 14,
    XV: 15,
    XVI: 16,
    XVII: 17,
  };
  return map[clean] ?? 15;
}

export function normalizeGroupCode(rawGroup: string): string {
  const clean = rawGroup.trim().replace(/\s+/g, ' ');
  if (!clean) return 'OTRO';
  return clean;
}

export function resolvePartySlugFromGroup(
  chamber: ParliamentChamber,
  groupCodeOrName: string | null | undefined,
): string | null {
  if (!groupCodeOrName) return null;
  const norm = normalizeText(groupCodeOrName);
  if (!norm) return null;

  // Coincidencias exactas por código oficial de grupo (Congreso y Senado)
  const upper = groupCodeOrName.trim().toUpperCase();
  if (upper === 'GP' || upper === 'GPP') return 'pp';
  if (upper === 'GS' || upper === 'GPS') return 'psoe';
  if (upper === 'GVOX') return 'vox';
  if (upper === 'GSUMAR' || upper === 'GFA' || upper === 'GPIC') return 'frente-amplio';
  if (upper === 'GR' || upper === 'GER' || upper === 'GPERB') return 'erc';
  if (upper === 'GJXCAT' || upper === 'GPPLU') return 'junts';
  if (upper === 'GEH BILDU' || upper === 'GEHBILDU') return 'eh-bildu';
  if (upper === 'GV (EAJ-PNV)' || upper === 'GV' || upper === 'GPV') return 'pnv';
  if (upper === 'GMX' || upper === 'GPMX') return null; // Grupo Mixto: multi-partido

  // Coincidencias por nombre completo del grupo o autor
  if (norm.includes('popular')) return 'pp';
  if (norm.includes('socialista')) return 'psoe';
  if (norm.includes('vox')) return 'vox';
  if (norm.includes('sumar') || norm.includes('frente amplio')) return 'frente-amplio';
  if (norm.includes('esquerra') || norm.includes('republicano')) return 'erc';
  if (norm.includes('junts')) return 'junts';
  if (norm.includes('bildu')) return 'eh-bildu';
  if (norm.includes('vasco') || norm.includes('pnv') || norm.includes('eaj')) return 'pnv';
  if (norm.includes('compromis')) return 'compromis';
  if (norm.includes('bng') || norm.includes('nacionalista galego')) return 'bng';
  if (norm.includes('coalicion canaria')) return 'coalicion-canaria';
  if (norm.includes('adelante andalucia')) return 'adelante-andalucia';
  if (norm.includes('union del pueblo navarro') || norm === 'upn') return 'upn-pp';
  if (chamber === 'senado' && norm.includes('izquierda confederal')) return 'compromis';
  return null;
}

export function extractGroupCodeFromAuthor(
  chamber: ParliamentChamber,
  authorRaw: string | null | undefined,
): string | null {
  if (!authorRaw) return null;
  const norm = normalizeText(authorRaw);
  if (norm === 'gobierno' || norm.startsWith('gobierno ')) return 'GOBIERNO';
  const party = resolvePartySlugFromGroup(chamber, authorRaw);
  if (chamber === 'congreso') {
    const map: Record<string, string> = {
      pp: 'GP',
      psoe: 'GS',
      vox: 'GVOX',
      'frente-amplio': 'GSUMAR',
      erc: 'GR',
      junts: 'GJxCAT',
      'eh-bildu': 'GEH Bildu',
      pnv: 'GV (EAJ-PNV)',
    };
    if (party && map[party]) return map[party];
    if (norm.includes('mixto')) return 'GMx';
  } else {
    const map: Record<string, string> = {
      pp: 'GPP',
      psoe: 'GPS',
      erc: 'GPERB',
      junts: 'GPPLU',
      pnv: 'GPV',
      compromis: 'GPIC',
    };
    if (party && map[party]) return map[party];
    if (norm.includes('mixto')) return 'GPMX';
  }
  return null;
}

export function classifyInitiativeType(
  rawType: string | null | undefined,
  expediente: string,
): InitiativeType {
  const prefix = expediente.split('/')[0]?.trim() ?? '';
  const norm = normalizeText(rawType ?? '');

  if (prefix === '121' || prefix === '621' || norm.includes('proyecto de ley')) {
    return 'proyecto_ley';
  }
  if (
    prefix === '122' ||
    prefix === '124' ||
    prefix === '125' ||
    prefix === '622' ||
    prefix === '623' ||
    prefix === '624' ||
    norm.includes('proposicion de ley')
  ) {
    return 'proposicion_ley';
  }
  if (prefix === '130' || norm.includes('real decreto-ley') || norm.includes('real decreto ley')) {
    return 'real_decreto_ley';
  }
  if (prefix === '161' || prefix === '162' || norm.includes('proposicion no de ley')) {
    return 'proposicion_no_de_ley';
  }
  if (prefix === '661' || prefix === '662' || prefix === '671' || norm.includes('mocion')) {
    return 'mocion';
  }
  if (prefix === '127' || norm.includes('estatuto de autonomia')) {
    return 'reforma_estatuto';
  }
  if (prefix === '120' || prefix === '600' || norm.includes('reforma constitucional')) {
    return 'reforma_constitucional';
  }
  return 'other';
}

export function classifyInitiativeStatus(
  rawStatus: string | null | undefined,
  rawResult?: string | null,
): InitiativeStatus {
  const combined = normalizeText(`${rawStatus ?? ''} ${rawResult ?? ''}`);
  if (!combined) return 'en_tramitacion';
  if (combined.includes('veto') && combined.includes('senado')) return 'vetada_senado';
  if (
    combined.includes('aprobad') ||
    combined.includes('convalid') ||
    combined.includes('sancion') ||
    combined.includes('publicad') ||
    combined.includes('boe')
  ) {
    return 'aprobada';
  }
  if (combined.includes('rechazad') || combined.includes('derogad') || combined.includes('no aprob')) {
    return 'rechazada';
  }
  if (combined.includes('retirad')) return 'retirada';
  if (combined.includes('caducad') || combined.includes('decaid')) return 'caducada';
  if (
    combined.includes('tramit') ||
    combined.includes('comision') ||
    combined.includes('pleno') ||
    combined.includes('ponencia') ||
    combined.includes('enmiend') ||
    combined.includes('pendiente') ||
    combined.includes('calificad')
  ) {
    return 'en_tramitacion';
  }
  return 'otra';
}

export function classifyVoteKind(
  title: string,
  subject?: string | null,
): ParliamentVoteKind {
  const norm = normalizeText(`${title} ${subject ?? ''}`);
  if (norm.includes('investidura')) return 'investidura';
  if (norm.includes('convalidacion') || norm.includes('derogacion') || norm.includes('real decreto-ley')) {
    return 'convalidacion_rdl';
  }
  if (norm.includes('veto') && norm.includes('senado')) return 'veto_senado';
  if (norm.includes('enmienda a la totalidad') || norm.includes('enmiendas a la totalidad')) {
    return 'enmienda_totalidad';
  }
  if (norm.includes('toma en consideracion')) return 'toma_en_consideracion';
  if (norm.includes('enmienda')) return 'enmienda_parcial';
  if (norm.includes('proposicion no de ley') || norm.includes('mocion')) return 'pnl_mocion';
  if (
    norm.includes('votacion de conjunto') ||
    norm.includes('dictamen') ||
    norm.includes('proyecto de ley') ||
    norm.includes('proposicion de ley')
  ) {
    return 'final_passage';
  }
  return 'other';
}

export function extractExpedienteRef(text: string | null | undefined): string | null {
  if (!text) return null;
  const m = /\b((?:120|121|122|124|125|127|130|161|162|173|600|621|622|623|624|661|662|671)\/\d{4,6})\b/.exec(
    text,
  );
  return m ? m[1] : null;
}

export function extractBoeReference(text: string | null | undefined): string | null {
  if (!text) return null;
  const m = /\b(BOE-A-\d{4}-\d+)\b/i.exec(text);
  return m ? m[1].toUpperCase() : null;
}

const POLICY_AREA_RULES: Array<{ area: string; keywords: string[] }> = [
  { area: 'vivienda', keywords: ['vivienda', 'alquiler', 'arrendamiento', 'desahucio', 'suelo', 'hipoteca', 'ocupacion'] },
  { area: 'economia_fiscalidad', keywords: ['impuesto', 'irpf', 'iva', 'tributar', 'fiscal', 'hacienda', 'presupuestos generales', 'sociedades', 'patrimonio', 'economia', 'pyme', 'comercio', 'banca', 'credito', 'competencia', 'turismo', 'inflacion'] },
  { area: 'empleo_pensiones', keywords: ['empleo', 'trabajo', 'laboral', 'salario minimo', 'smi', 'pension', 'seguridad social', 'autonomo', 'jornada laboral', 'conciliacion'] },
  { area: 'sanidad', keywords: ['sanidad', 'salud', 'hospital', 'medicamento', 'farmacia', 'atencion primaria', 'sistema nacional de salud', 'salud mental'] },
  { area: 'educacion_ciencia', keywords: ['educacion', 'universidad', 'escolar', 'docente', 'formacion profesional', 'beca', 'ciencia', 'investigacion'] },
  { area: 'energia_clima', keywords: ['energia', 'electric', 'renovable', 'climatic', 'medio ambiente', 'agua', 'hidric', 'nuclear', 'emisiones', 'transicion ecologica'] },
  { area: 'justicia_regeneracion', keywords: ['justicia', 'codigo penal', 'judicial', 'cgpj', 'tribunal', 'amnistia', 'corrupcion', 'delito', 'fiscalia', 'enjuiciamiento'] },
  { area: 'seguridad_defensa', keywords: ['defensa', 'fuerzas armadas', 'militar', 'seguridad ciudadana', 'policia', 'guardia civil', 'otan'] },
  { area: 'infraestructuras_transporte', keywords: ['transporte', 'ferroviari', 'tren', 'cercanias', 'carretera', 'movilidad', 'aeropuerto', 'infraestructura', 'puerto'] },
  { area: 'agricultura_rural', keywords: ['agricultura', 'ganader', 'pesca', 'rural', 'alimentari', 'pac', 'regadio'] },
  { area: 'igualdad_derechos', keywords: ['igualdad', 'violencia de genero', 'violencia sexual', 'lgtbi', 'dependencia', 'discapacidad', 'derechos sociales', 'familia'] },
  { area: 'interior_migracion', keywords: ['inmigracion', 'extranjeria', 'asilo', 'frontera', 'migraci', 'nacionalidad'] },
  { area: 'territorio_ccaa', keywords: ['autonomic', 'financiacion autonomica', 'estatuto de autonomia', 'competencias', 'diputacion', 'entidades locales', 'municipal'] },
  { area: 'digitalizacion_industria', keywords: ['inteligencia artificial', 'digital', 'ciberseguridad', 'telecomunicaciones', 'datos personales', 'audiovisual', 'industria'] },
  { area: 'administracion_publica', keywords: ['constitucion', 'reglamento del congreso', 'reglamento del senado', 'electoral', 'transparencia', 'administracion publica', 'funcion publica'] },
];

export function classifyParliamentPolicyArea(text: string): string {
  const norm = normalizeText(text);
  const padded = ` ${norm} `;
  let bestArea = 'otros';
  let bestScore = 0;

  for (const rule of POLICY_AREA_RULES) {
    let score = 0;
    for (const kw of rule.keywords) {
      // Coincidencia al inicio de palabra para evitar falsos positivos (p. ej. "eficiencia" != "ciencia")
      if (padded.includes(` ${kw}`)) {
        score += kw.includes(' ') ? 2 : 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestArea = rule.area;
    }
  }
  return bestArea;
}

export function normalizeVoteCast(rawVote: string): VoteCastValue {
  const norm = normalizeText(rawVote);
  if (norm === 'si' || norm === 'a favor' || norm === 'afavor' || norm === 'yes') return 'yes';
  if (norm === 'no' || norm === 'en contra' || norm === 'encontra') return 'no';
  if (norm.startsWith('absten')) return 'abstain';
  return 'no_vote';
}

export function buildVoteGroupSummary(
  chamber: ParliamentChamber,
  records: ParsedVoteRecord[],
): VoteGroupSummaryEntry[] {
  const byGroup = new Map<
    string,
    { yes: number; no: number; abstain: number; noVote: number; partySlug: string | null }
  >();

  for (const r of records) {
    const code = normalizeGroupCode(r.groupCode);
    const entry = byGroup.get(code) ?? {
      yes: 0,
      no: 0,
      abstain: 0,
      noVote: 0,
      partySlug: r.partySlug ?? resolvePartySlugFromGroup(chamber, code),
    };
    if (r.voteCast === 'yes') entry.yes += 1;
    else if (r.voteCast === 'no') entry.no += 1;
    else if (r.voteCast === 'abstain') entry.abstain += 1;
    else entry.noVote += 1;
    byGroup.set(code, entry);
  }

  const summary: VoteGroupSummaryEntry[] = [];
  for (const [groupCode, counts] of byGroup.entries()) {
    const activeVotes = counts.yes + counts.no + counts.abstain;
    let majorityVote: VoteGroupSummaryEntry['majorityVote'] = 'absent';
    if (activeVotes > 0) {
      if (counts.yes > activeVotes * 0.6) majorityVote = 'yes';
      else if (counts.no > activeVotes * 0.6) majorityVote = 'no';
      else if (counts.abstain > activeVotes * 0.6) majorityVote = 'abstain';
      else majorityVote = 'split';
    }
    summary.push({
      groupCode,
      partySlug: counts.partySlug,
      yes: counts.yes,
      no: counts.no,
      abstain: counts.abstain,
      noVote: counts.noVote,
      majorityVote,
    });
  }

  return summary.sort(
    (a, b) =>
      b.yes + b.no + b.abstain + b.noVote - (a.yes + a.no + a.abstain + a.noVote) ||
      a.groupCode.localeCompare(b.groupCode),
  );
}

// --- Parsers oficiales del Congreso de los Diputados ---

function pickString(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const k of keys) {
    const val = obj[k];
    if (typeof val === 'string' && val.trim().length > 0) return val.trim();
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  }
  return null;
}

export function parseCongressInitiativesJson(
  rawJson: unknown,
  legislature: string,
  rawUrl: string | null = null,
): ParsedInitiative[] {
  const rows: Record<string, unknown>[] = Array.isArray(rawJson)
    ? (rawJson as Record<string, unknown>[])
    : rawJson && typeof rawJson === 'object'
      ? (Object.values(rawJson as Record<string, unknown>).find((v) => Array.isArray(v)) as
          | Record<string, unknown>[]
          | undefined) ?? []
      : [];

  const legNum = legislatureToNumber(legislature);
  const parsed: ParsedInitiative[] = [];

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const expediente = pickString(row, [
      'NUMEXPEDIENTE',
      'numExpediente',
      'expediente',
      'EXPEDIENTE',
    ]);
    const title = pickString(row, ['OBJETO', 'objeto', 'TITULO', 'titulo', 'title']);
    if (!expediente || !title) continue;

    const rawType = pickString(row, ['TIPO', 'tipo', 'TIPOTRAMITACION', 'rawType']);
    const authorRaw = pickString(row, ['AUTOR', 'autor', 'authorRaw']);
    const rawStatus = pickString(row, ['SITUACIONACTUAL', 'situacionActual', 'estado', 'status']);
    const rawResult = pickString(row, ['RESULTADOTRAMITACION', 'resultadoTramitacion']);
    const presentedAt = parseSpanishDate(
      pickString(row, ['FECHAPRESENTACION', 'fechaPresentacion', 'presentedAt']),
    );
    const qualifiedAt = parseSpanishDate(
      pickString(row, ['FECHACALIFICACION', 'fechaCalificacion', 'qualifiedAt']),
    );
    const closedAt = parseSpanishDate(
      pickString(row, ['FECHACIERRE', 'fechaCierre', 'closedAt']),
    );
    const tramText = pickString(row, ['TRAMITACIONSEGUIDA', 'tramitacionSeguida']);
    const bocgText = pickString(row, ['ENLACESBOCG', 'enlacesBocg']);
    const boeRef = extractBoeReference(`${rawResult ?? ''} ${tramText ?? ''} ${bocgText ?? ''}`);

    const tramitacionSteps: InitiativeTramitacionStep[] = tramText
      ? tramText
          .split(/\r?\n|;/)
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 30)
          .map((description) => ({ description }))
      : [];

    const sourceUrl =
      pickString(row, ['sourceUrl', 'URL', 'url']) ??
      `https://www.congreso.es/es/busqueda-de-iniciativas?p_p_id=iniciativas&p_p_lifecycle=0&_iniciativas_mode=mostrarDetalle&_iniciativas_legislatura=${encodeURIComponent(legislature)}&_iniciativas_id=${encodeURIComponent(expediente)}`;

    parsed.push({
      chamber: 'congreso',
      legislature,
      expediente,
      initiativeType: classifyInitiativeType(rawType, expediente),
      rawType,
      title,
      summary: rawResult ?? (tramitacionSteps[0]?.description ?? null),
      policyArea: classifyParliamentPolicyArea(`${title} ${rawType ?? ''}`),
      authorRaw,
      authorGroupCode: extractGroupCodeFromAuthor('congreso', authorRaw),
      authorPartySlug: resolvePartySlugFromGroup('congreso', authorRaw),
      status: classifyInitiativeStatus(rawStatus, rawResult),
      rawStatus: rawStatus ?? rawResult,
      presentedAt,
      qualifiedAt,
      closedAt,
      senateOutcome: null,
      amendmentsCount: 0,
      amendmentsMeta: [],
      tramitacionSteps,
      relatedCongresoExpediente: null,
      boeReference: boeRef,
      sourceUrl,
      rawUrl,
      rawSha256: sha256Text(JSON.stringify(row)),
      rawMetadata: { legislatureNumber: legNum, rawResult, bocgText },
    });
  }

  return parsed;
}

export function parseCongressVoteJson(
  rawJson: unknown,
  legislature: string,
  sourceUrl: string,
): ParsedVote | null {
  if (!rawJson || typeof rawJson !== 'object') return null;
  const root = rawJson as Record<string, unknown>;
  const info = (root.informacion ?? root.INFORMACION ?? {}) as Record<string, unknown>;
  const totals = (root.totales ?? root.TOTALES ?? {}) as Record<string, unknown>;
  const rawVotes = (root.votaciones ?? root.VOTACIONES ?? []) as Array<Record<string, unknown>>;

  const sessionNumber = Number(info.sesion ?? info.SESION ?? 0) || null;
  const voteNumber = Number(info.numeroVotacion ?? info.NUMEROVOTACION ?? 0) || null;
  const voteDate = parseSpanishDate(info.fecha ?? info.FECHA) ?? new Date();
  const title =
    pickString(info, ['titulo', 'TITULO', 'textoExpediente', 'TEXTOEXPEDIENTE']) ??
    'Votación del Pleno del Congreso';
  const subject = pickString(info, [
    'textoExpediente',
    'TEXTOEXPEDIENTE',
    'tituloSubGrupo',
    'TITULOSUBGRUPO',
  ]);

  const records: ParsedVoteRecord[] = [];
  for (const v of rawVotes) {
    if (!v || typeof v !== 'object') continue;
    const legislatorName = pickString(v, ['diputado', 'DIPUTADO', 'legislatorName']);
    if (!legislatorName) continue;
    const rawVote = pickString(v, ['voto', 'VOTO', 'rawVote']) ?? 'No vota';
    const groupCode = normalizeGroupCode(pickString(v, ['grupo', 'GRUPO', 'groupCode']) ?? 'OTRO');
    const seat = pickString(v, ['asiento', 'ASIENTO', 'seat']);
    records.push({
      legislatorName,
      seat,
      groupCode,
      partySlug: resolvePartySlugFromGroup('congreso', groupCode),
      voteCast: normalizeVoteCast(rawVote),
      rawVote,
    });
  }

  const yesCount =
    Number(totals.afavor ?? totals.aFavor ?? totals.AFAVOR) ||
    records.filter((r) => r.voteCast === 'yes').length;
  const noCount =
    Number(totals.enContra ?? totals.encontra ?? totals.ENCONTRA) ||
    records.filter((r) => r.voteCast === 'no').length;
  const abstainCount =
    Number(totals.abstenciones ?? totals.ABSTENCIONES) ||
    records.filter((r) => r.voteCast === 'abstain').length;
  const noVoteCount =
    Number(totals.noVotan ?? totals.novotan ?? totals.NOVOTAN) ||
    records.filter((r) => r.voteCast === 'no_vote').length;
  const presentCount =
    Number(totals.presentes ?? totals.PRESENTES) || yesCount + noCount + abstainCount;

  const asentimiento = String(totals.asentimiento ?? totals.ASENTIMIENTO ?? '').toLowerCase() === 'sí';
  const passed = asentimiento || yesCount > noCount;

  const dateSlug = voteDate.toISOString().slice(0, 10);
  const voteExternalId = `congreso:${legislature}:S${String(sessionNumber ?? 0).padStart(3, '0')}:V${String(voteNumber ?? 0).padStart(3, '0')}:${dateSlug}`;
  const expedienteRef = extractExpedienteRef(`${title} ${subject ?? ''}`);

  return {
    chamber: 'congreso',
    legislature,
    voteExternalId,
    sessionNumber,
    voteNumber,
    voteDate,
    title,
    subject,
    voteKind: classifyVoteKind(title, subject),
    expedienteRef,
    policyArea: classifyParliamentPolicyArea(`${title} ${subject ?? ''}`),
    presentCount,
    yesCount,
    noCount,
    abstainCount,
    noVoteCount,
    passed,
    groupSummary: buildVoteGroupSummary('congreso', records),
    records,
    sourceUrl,
    rawSha256: sha256Text(JSON.stringify(rawJson)),
    rawMetadata: { asentimiento },
  };
}

export function parseCongressVoteXml(
  xml: string,
  legislature: string,
  sourceUrl: string,
): ParsedVote | null {
  const infoBlock = getAllXmlBlocks(xml, 'informacion')[0] ?? xml;
  const totalsBlock = getAllXmlBlocks(xml, 'totales')[0] ?? xml;
  const voteBlocks = getAllXmlBlocks(xml, 'votacion');

  const sessionNumber = Number(getXmlTagText(infoBlock, 'sesion') ?? 0) || null;
  const voteNumber = Number(getXmlTagText(infoBlock, 'numeroVotacion') ?? 0) || null;
  const voteDate = parseSpanishDate(getXmlTagText(infoBlock, 'fecha')) ?? new Date();
  const title =
    getXmlTagText(infoBlock, 'titulo') ??
    getXmlTagText(infoBlock, 'textoExpediente') ??
    'Votación del Pleno del Congreso';
  const subject =
    getXmlTagText(infoBlock, 'textoExpediente') ?? getXmlTagText(infoBlock, 'tituloSubGrupo');

  if (!sessionNumber && !voteNumber && voteBlocks.length === 0) return null;

  const records: ParsedVoteRecord[] = [];
  for (const block of voteBlocks) {
    const legislatorName = getXmlTagText(block, 'diputado');
    if (!legislatorName) continue;
    const rawVote = getXmlTagText(block, 'voto') ?? 'No vota';
    const groupCode = normalizeGroupCode(getXmlTagText(block, 'grupo') ?? 'OTRO');
    const seat = getXmlTagText(block, 'asiento');
    records.push({
      legislatorName,
      seat,
      groupCode,
      partySlug: resolvePartySlugFromGroup('congreso', groupCode),
      voteCast: normalizeVoteCast(rawVote),
      rawVote,
    });
  }

  const yesCount =
    Number(getXmlTagText(totalsBlock, 'afavor') ?? 0) ||
    records.filter((r) => r.voteCast === 'yes').length;
  const noCount =
    Number(getXmlTagText(totalsBlock, 'enContra') ?? 0) ||
    records.filter((r) => r.voteCast === 'no').length;
  const abstainCount =
    Number(getXmlTagText(totalsBlock, 'abstenciones') ?? 0) ||
    records.filter((r) => r.voteCast === 'abstain').length;
  const noVoteCount =
    Number(getXmlTagText(totalsBlock, 'noVotan') ?? 0) ||
    records.filter((r) => r.voteCast === 'no_vote').length;
  const presentCount =
    Number(getXmlTagText(totalsBlock, 'presentes') ?? 0) || yesCount + noCount + abstainCount;
  const asentimiento = (getXmlTagText(totalsBlock, 'asentimiento') ?? '').toLowerCase() === 'sí';

  const dateSlug = voteDate.toISOString().slice(0, 10);
  const voteExternalId = `congreso:${legislature}:S${String(sessionNumber ?? 0).padStart(3, '0')}:V${String(voteNumber ?? 0).padStart(3, '0')}:${dateSlug}`;

  return {
    chamber: 'congreso',
    legislature,
    voteExternalId,
    sessionNumber,
    voteNumber,
    voteDate,
    title,
    subject,
    voteKind: classifyVoteKind(title, subject),
    expedienteRef: extractExpedienteRef(`${title} ${subject ?? ''}`),
    policyArea: classifyParliamentPolicyArea(`${title} ${subject ?? ''}`),
    presentCount,
    yesCount,
    noCount,
    abstainCount,
    noVoteCount,
    passed: asentimiento || yesCount > noCount,
    groupSummary: buildVoteGroupSummary('congreso', records),
    records,
    sourceUrl,
    rawSha256: sha256Text(xml),
    rawMetadata: { asentimiento, format: 'xml' },
  };
}

export function extractCongressOpendataLinks(html: string, baseUrl: string): string[] {
  const urls = new Set<string>();
  const hrefRe = /href=["']([^"']+\.(?:json|xml))(?:\?[^"']*)?["']/gi;
  let m: RegExpExecArray | null;
  while ((m = hrefRe.exec(html)) !== null) {
    try {
      const resolved = new URL(m[1], baseUrl).toString();
      urls.add(resolved);
    } catch {
      // ignore invalid URLs
    }
  }
  return Array.from(urls);
}

// --- Parsers oficiales del Senado de España (XML Open Data) ---

export function parseSenateInitiativesListXml(
  xml: string,
  legislature: string,
): SenateListItem[] {
  const legNum = legislatureToNumber(legislature);
  const blocks = [
    ...getAllXmlBlocks(xml, 'iniciativa'),
    ...getAllXmlBlocks(xml, 'iniciativaLegislativa'),
    ...getAllXmlBlocks(xml, 'mocion'),
  ];

  const items: SenateListItem[] = [];
  const seen = new Set<string>();

  for (const block of blocks) {
    const tipoEx = getXmlTagText(block, 'tipoExpediente') ?? getXmlTagText(block, 'tipoEx') ?? '';
    const numEx =
      getXmlTagText(block, 'numeroExpediente') ??
      getXmlTagText(block, 'numExpediente') ??
      getXmlTagText(block, 'numEx') ??
      '';
    const directExp = getXmlTagText(block, 'expediente');
    const expediente =
      directExp ?? (tipoEx && numEx ? `${tipoEx}/${numEx.padStart(6, '0')}` : '');
    const title =
      getXmlTagText(block, 'titulo') ??
      getXmlTagText(block, 'objeto') ??
      getXmlTagText(block, 'tituloIniciativa') ??
      '';
    if (!expediente || !title || seen.has(expediente)) continue;
    seen.add(expediente);

    const [effTipo, effNum] = expediente.includes('/')
      ? expediente.split('/')
      : [tipoEx || '621', numEx || '000001'];

    const xmlRel =
      getXmlTagText(block, 'fichUrl') ??
      getXmlTagText(block, 'urlXml') ??
      getXmlTagText(block, 'ficheroXml');
    const detailXmlUrl = xmlRel
      ? new URL(xmlRel, 'https://www.senado.es').toString()
      : `https://www.senado.es/web/ficopendataservlet?legis=${legNum}&tipoFich=3&tipoEx=${encodeURIComponent(effTipo)}&numEx=${encodeURIComponent(effNum)}`;

    const pageRel = getXmlTagText(block, 'urlPagina');
    const sourceUrl = pageRel
      ? new URL(pageRel, 'https://www.senado.es').toString()
      : `https://www.senado.es/web/actividadparlamentaria/iniciativas/detalleiniciativa/index.html?legis=${legNum}&id1=${encodeURIComponent(effTipo)}&id2=${encodeURIComponent(effNum)}`;

    items.push({
      expediente,
      tipoEx: effTipo,
      numEx: effNum,
      title,
      rawType: getXmlTagText(block, 'descTipoExpediente') ?? getXmlTagText(block, 'tipo'),
      authorRaw: getXmlTagText(block, 'autor') ?? getXmlTagText(block, 'autores'),
      presentedAt: parseSpanishDate(
        getXmlTagText(block, 'fechaPresentacion') ?? getXmlTagText(block, 'fechaRegistro'),
      ),
      rawStatus: getXmlTagText(block, 'situacion') ?? getXmlTagText(block, 'estado'),
      detailXmlUrl,
      sourceUrl,
    });
  }

  return items;
}

export function parseSenateInitiativeDetailXml(
  xml: string,
  legislature: string,
  sourceUrl: string,
  rawUrl: string | null = null,
): { initiative: ParsedInitiative; voteUrls: string[] } | null {
  const header = getAllXmlBlocks(xml, 'datosCabecera')[0] ?? xml;
  const tipoEx = getXmlTagText(header, 'tipoExpediente') ?? getXmlTagText(header, 'tipoEx') ?? '';
  const numEx =
    getXmlTagText(header, 'numeroExpediente') ??
    getXmlTagText(header, 'numExpediente') ??
    getXmlTagText(header, 'numEx') ??
    '';
  const expediente =
    getXmlTagText(header, 'expediente') ??
    getXmlTagText(header, 'numero') ??
    (tipoEx && numEx ? `${tipoEx}/${numEx.padStart(6, '0')}` : null);
  const title =
    getXmlTagText(header, 'titulo') ??
    getXmlTagText(header, 'objeto') ??
    getXmlTagText(xml, 'titulo');

  if (!expediente || !title) return null;

  const rawType = getXmlTagText(header, 'descTipoExpediente') ?? getXmlTagText(header, 'tipo');
  const authorRaw =
    getXmlTagText(header, 'autorTratam') ??
    getXmlTagText(header, 'autor') ??
    getXmlTagText(header, 'autores');
  const rawStatus =
    getXmlTagText(header, 'situacion') ??
    getXmlTagText(header, 'estado') ??
    getXmlTagText(header, 'resultado');
  const presentedAt = parseSpanishDate(
    getXmlTagText(header, 'fechaPresentacion') ?? getXmlTagText(header, 'fechaRegistro'),
  );
  const qualifiedAt = parseSpanishDate(getXmlTagText(header, 'fechaCalificacion'));
  const closedAt = parseSpanishDate(getXmlTagText(header, 'fechaCierre'));

  // Tramitaciones
  const tramBlocks = getAllXmlBlocks(xml, 'tramitacion');
  const tramitacionSteps: InitiativeTramitacionStep[] = [];
  for (const tb of tramBlocks) {
    const desc =
      getXmlTagText(tb, 'tramDescripcion') ??
      getXmlTagText(tb, 'descripcion') ??
      stripTags(tb);
    if (!desc) continue;
    tramitacionSteps.push({
      date: getXmlTagText(tb, 'tramFecha') ?? getXmlTagText(tb, 'fecha') ?? undefined,
      phase: getXmlTagText(tb, 'tramFase') ?? getXmlTagText(tb, 'fase') ?? undefined,
      description: desc,
    });
  }

  // Enmiendas y vetos
  const amendmentBlocks = getAllXmlBlocks(xml, 'enmienda');
  const amendmentsMeta: InitiativeAmendmentMeta[] = [];
  for (const ab of amendmentBlocks) {
    const author = getXmlTagText(ab, 'autor') ?? getXmlTagText(ab, 'grupo') ?? undefined;
    const summary =
      getXmlTagText(ab, 'descripcion') ??
      getXmlTagText(ab, 'texto') ??
      getXmlTagText(ab, 'titulo') ??
      undefined;
    amendmentsMeta.push({
      number: getXmlTagText(ab, 'numero') ?? undefined,
      author,
      groupCode: extractGroupCodeFromAuthor('senado', author) ?? undefined,
      summary,
      status: getXmlTagText(ab, 'resultado') ?? getXmlTagText(ab, 'estado') ?? undefined,
    });
  }

  // Detectar resultado en Senado (veto, enmendado, aprobado sin cambios)
  const fullNorm = normalizeText(
    `${rawStatus ?? ''} ${tramitacionSteps.map((t) => t.description).join(' ')}`,
  );
  let senateOutcome: SenateOutcome = 'none';
  if (fullNorm.includes('veto') && (fullNorm.includes('aprob') || fullNorm.includes('interpuesto'))) {
    senateOutcome = 'vetoed';
  } else if (amendmentsMeta.length > 0 || fullNorm.includes('con enmiendas')) {
    senateOutcome = 'amended';
  } else if (fullNorm.includes('sin enmiendas') || fullNorm.includes('aprobado definitivamente')) {
    senateOutcome = 'approved_without_amendments';
  }

  const relatedCongresoExpediente =
    getXmlTagText(header, 'expedienteCongreso') ??
    extractExpedienteRef(
      `${getXmlTagText(header, 'procedencia') ?? ''} ${tramitacionSteps.map((t) => t.description).join(' ')}`,
    );

  const voteUrls: string[] = [];
  for (const vb of getAllXmlBlocks(xml, 'votacion')) {
    const vUrl = getXmlTagText(vb, 'votURL') ?? getXmlTagText(vb, 'urlXml');
    if (vUrl) {
      try {
        voteUrls.push(new URL(vUrl, 'https://www.senado.es').toString());
      } catch {
        // ignore invalid url
      }
    }
  }

  const status =
    senateOutcome === 'vetoed'
      ? 'vetada_senado'
      : classifyInitiativeStatus(rawStatus, tramitacionSteps.at(-1)?.description);

  const initiative: ParsedInitiative = {
    chamber: 'senado',
    legislature,
    expediente,
    initiativeType: classifyInitiativeType(rawType, expediente),
    rawType,
    title,
    summary: tramitacionSteps.at(-1)?.description ?? rawStatus,
    policyArea: classifyParliamentPolicyArea(`${title} ${rawType ?? ''}`),
    authorRaw,
    authorGroupCode: extractGroupCodeFromAuthor('senado', authorRaw),
    authorPartySlug: resolvePartySlugFromGroup('senado', authorRaw),
    status,
    rawStatus,
    presentedAt,
    qualifiedAt,
    closedAt,
    senateOutcome,
    amendmentsCount: amendmentsMeta.length,
    amendmentsMeta,
    tramitacionSteps,
    relatedCongresoExpediente:
      relatedCongresoExpediente && relatedCongresoExpediente !== expediente
        ? relatedCongresoExpediente
        : null,
    boeReference: extractBoeReference(xml),
    sourceUrl,
    rawUrl,
    rawSha256: sha256Text(xml),
    rawMetadata: { voteUrlsCount: voteUrls.length },
  };

  return { initiative, voteUrls };
}

export function parseSenateVoteXml(
  xml: string,
  legislature: string,
  sourceUrl: string,
): ParsedVote | null {
  const title =
    getXmlTagText(xml, 'votTitSeccion') ??
    getXmlTagText(xml, 'titulo') ??
    getXmlTagText(xml, 'asunto') ??
    'Votación del Pleno del Senado';
  const subject = getXmlTagText(xml, 'textoExpediente') ?? getXmlTagText(xml, 'descripcion');
  const sessionNumber = Number(getXmlTagText(xml, 'sesion') ?? getXmlTagText(xml, 'numSesion') ?? 0) || null;
  const voteNumber = Number(getXmlTagText(xml, 'numVotacion') ?? getXmlTagText(xml, 'votCod') ?? 0) || null;
  const voteDate = parseSpanishDate(getXmlTagText(xml, 'fecha') ?? getXmlTagText(xml, 'fechaSesion')) ?? new Date();

  const voteBlocks = [...getAllXmlBlocks(xml, 'voto'), ...getAllXmlBlocks(xml, 'votante')];
  const records: ParsedVoteRecord[] = [];
  for (const vb of voteBlocks) {
    const legislatorName = getXmlTagText(vb, 'senador') ?? getXmlTagText(vb, 'nombre');
    if (!legislatorName) continue;
    const rawVote =
      getXmlTagText(vb, 'sentido') ?? getXmlTagText(vb, 'votoEmitido') ?? getXmlTagText(vb, 'resultado') ?? 'No vota';
    const groupCode = normalizeGroupCode(getXmlTagText(vb, 'grupo') ?? 'GPMX');
    const seat = getXmlTagText(vb, 'asiento') ?? getXmlTagText(vb, 'escano');
    records.push({
      legislatorName,
      seat,
      groupCode,
      partySlug: resolvePartySlugFromGroup('senado', groupCode),
      voteCast: normalizeVoteCast(rawVote),
      rawVote,
    });
  }

  const yesCount =
    Number(getXmlTagText(xml, 'afavor') ?? getXmlTagText(xml, 'votosSi') ?? 0) ||
    records.filter((r) => r.voteCast === 'yes').length;
  const noCount =
    Number(getXmlTagText(xml, 'enContra') ?? getXmlTagText(xml, 'votosNo') ?? 0) ||
    records.filter((r) => r.voteCast === 'no').length;
  const abstainCount =
    Number(getXmlTagText(xml, 'abstenciones') ?? getXmlTagText(xml, 'votosAbstencion') ?? 0) ||
    records.filter((r) => r.voteCast === 'abstain').length;
  const noVoteCount =
    Number(getXmlTagText(xml, 'noVotan') ?? 0) ||
    records.filter((r) => r.voteCast === 'no_vote').length;
  const presentCount =
    Number(getXmlTagText(xml, 'presentes') ?? 0) || yesCount + noCount + abstainCount;

  if (records.length === 0 && yesCount === 0 && noCount === 0 && abstainCount === 0) return null;

  const dateSlug = voteDate.toISOString().slice(0, 10);
  const voteExternalId = `senado:${legislature}:S${String(sessionNumber ?? 0).padStart(3, '0')}:V${String(voteNumber ?? 0).padStart(3, '0')}:${dateSlug}`;

  return {
    chamber: 'senado',
    legislature,
    voteExternalId,
    sessionNumber,
    voteNumber,
    voteDate,
    title,
    subject,
    voteKind: classifyVoteKind(title, subject),
    expedienteRef: extractExpedienteRef(`${title} ${subject ?? ''}`),
    policyArea: classifyParliamentPolicyArea(`${title} ${subject ?? ''}`),
    presentCount,
    yesCount,
    noCount,
    abstainCount,
    noVoteCount,
    passed: yesCount > noCount,
    groupSummary: buildVoteGroupSummary('senado', records),
    records,
    sourceUrl,
    rawSha256: sha256Text(xml),
    rawMetadata: { format: 'xml' },
  };
}

// --- Motor de cruce compromisos del 29-N ↔ actividad parlamentaria ---

const STOPWORDS_ES = new Set([
  'para', 'como', 'sobre', 'entre', 'desde', 'hasta', 'donde', 'cuando', 'contra', 'segun',
  'mediante', 'proyecto', 'proposicion', 'ley', 'real', 'decreto', 'mocion', 'congreso',
  'senado', 'espana', 'espanol', 'espanola', 'gobierno', 'grupo', 'parlamentario', 'pleno',
  'enmienda', 'enmiendas', 'votacion', 'articulo', 'medidas', 'medida', 'reforma', 'sistema',
  'publico', 'publica', 'publicos', 'publicas', 'nacional', 'estatal', 'general', 'todos',
  'todas', 'este', 'esta', 'estos', 'estas', 'unos', 'unas', 'cada', 'otros', 'otras',
]);

export function tokenizeSpanishDomain(text: string): string[] {
  return normalizeText(text)
    .split(/\s+/)
    .filter((tok) => tok.length >= 4 && !STOPWORDS_ES.has(tok) && !/^\d+$/.test(tok));
}

export function lexicalOverlapScore(textA: string, textB: string): {
  score: number;
  sharedTerms: string[];
} {
  const tokensA = new Set(tokenizeSpanishDomain(textA));
  const tokensB = new Set(tokenizeSpanishDomain(textB));
  if (tokensA.size === 0 || tokensB.size === 0) return { score: 0, sharedTerms: [] };

  const shared: string[] = [];
  for (const t of tokensA) {
    if (tokensB.has(t)) shared.push(t);
  }
  if (shared.length === 0) return { score: 0, sharedTerms: [] };

  // Dice-like overlap biased slightly toward smaller query size
  const denom = Math.sqrt(tokensA.size * tokensB.size);
  const raw = shared.length / Math.max(1, denom);
  return {
    score: Math.min(1, Number(raw.toFixed(4))),
    sharedTerms: shared.slice(0, 8),
  };
}

export function inferRelationFromPartyPosition(
  position: 'yes' | 'no' | 'abstain' | 'split' | 'author' | 'veto' | 'amend',
): ParliamentLinkRelationType {
  switch (position) {
    case 'author':
      return 'proposes';
    case 'yes':
      return 'votes_in_favor';
    case 'no':
      return 'votes_against';
    case 'abstain':
      return 'abstains';
    case 'veto':
      return 'vetoes';
    case 'amend':
      return 'amends';
    default:
      return 'related';
  }
}

export function computeHybridParliamentScore(params: {
  itemText: string;
  itemArea: string;
  commitmentText: string;
  commitmentArea: string;
  cosineSim: number | null;
}): {
  score: number;
  matchSource: 'hybrid' | 'lexical' | 'pgvector';
  sharedTerms: string[];
  areaMatch: boolean;
} {
  const lex = lexicalOverlapScore(params.itemText, params.commitmentText);
  const areaMatch =
    params.itemArea !== 'otros' &&
    params.commitmentArea !== 'otros' &&
    params.itemArea === params.commitmentArea;
  const areaBonus = areaMatch ? 0.08 : 0;

  if (params.cosineSim !== null && Number.isFinite(params.cosineSim)) {
    const combined = Math.min(1, 0.65 * Math.max(0, params.cosineSim) + 0.35 * lex.score + areaBonus);
    return {
      score: Number(combined.toFixed(3)),
      matchSource: lex.score > 0 ? 'hybrid' : 'pgvector',
      sharedTerms: lex.sharedTerms,
      areaMatch,
    };
  }

  const lexicalOnly = Math.min(1, lex.score + areaBonus);
  return {
    score: Number(lexicalOnly.toFixed(3)),
    matchSource: 'lexical',
    sharedTerms: lex.sharedTerms,
    areaMatch,
  };
}
