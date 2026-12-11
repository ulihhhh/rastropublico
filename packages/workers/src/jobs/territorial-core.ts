import { createHash } from 'node:crypto';
import type { ConstitutionalCaseKind, ConstitutionalCaseStatus } from '@rastropublico/db';
import {
  classifyParliamentPolicyArea,
  normalizeText,
  parseSpanishDate,
} from './parliament-core.js';

// Núcleo puro y determinista para Fase 5:
// Extracción de recursos y conflictos Estado ↔ CCAA del Tribunal Constitucional
// desde disposiciones oficiales del BOE y dossiers JSON verificados.

export interface ParsedConstitutionalCase {
  externalId: string;
  caseNumber: string | null;
  caseKind: ConstitutionalCaseKind;
  title: string;
  appellant: string;
  respondent: string | null;
  autonomousCommunity: string | null;
  challengedNorm: string | null;
  legalActId: number | null;
  policyArea: string;
  status: ConstitutionalCaseStatus;
  suspensionApplied: boolean;
  filedAt: Date;
  resolvedAt: Date | null;
  decisionSummary: string | null;
  sourceUrl: string;
  rawSha256: string;
}

const CCAA_PATTERNS: Array<{ name: string; keywords: string[] }> = [
  { name: 'Cataluña', keywords: ['cataluna', 'catalunya', 'generalitat de catalunya', 'parlament de catalunya'] },
  { name: 'Andalucía', keywords: ['andalucia', 'junta de andalucia', 'parlamento de andalucia'] },
  { name: 'Comunidad de Madrid', keywords: ['comunidad de madrid', 'asamblea de madrid', 'madrid'] },
  { name: 'Comunitat Valenciana', keywords: ['comunitat valenciana', 'comunidad valenciana', 'generalitat valenciana', 'corts valencianes'] },
  { name: 'País Vasco', keywords: ['pais vasco', 'euskadi', 'gobierno vasco', 'parlamento vasco'] },
  { name: 'Galicia', keywords: ['galicia', 'xunta de galicia', 'parlamento de galicia'] },
  { name: 'Castilla y León', keywords: ['castilla y leon', 'junta de castilla y leon'] },
  { name: 'Castilla-La Mancha', keywords: ['castilla-la mancha', 'castilla la mancha'] },
  { name: 'Canarias', keywords: ['canarias', 'gobierno de canarias'] },
  { name: 'Aragón', keywords: ['aragon', 'gobierno de aragon', 'cortes de aragon'] },
  { name: 'Región de Murcia', keywords: ['region de murcia', 'murcia'] },
  { name: 'Illes Balears', keywords: ['illes balears', 'islas baleares', 'baleares'] },
  { name: 'Extremadura', keywords: ['extremadura', 'junta de extremadura'] },
  { name: 'Principado de Asturias', keywords: ['asturias', 'principado de asturias'] },
  { name: 'Comunidad Foral de Navarra', keywords: ['navarra', 'comunidad foral de navarra', 'gobierno de navarra'] },
  { name: 'Cantabria', keywords: ['cantabria', 'gobierno de cantabria'] },
  { name: 'La Rioja', keywords: ['la rioja', 'gobierno de la rioja'] },
  { name: 'Ceuta', keywords: ['ciudad de ceuta', 'ceuta'] },
  { name: 'Melilla', keywords: ['ciudad de melilla', 'melilla'] },
];

export function detectAutonomousCommunity(text: string): string | null {
  const norm = normalizeText(text);
  for (const ccaa of CCAA_PATTERNS) {
    for (const kw of ccaa.keywords) {
      if (norm.includes(kw)) return ccaa.name;
    }
  }
  return null;
}

export function classifyConstitutionalCaseKind(text: string): ConstitutionalCaseKind {
  const norm = normalizeText(text);
  if (norm.includes('conflicto positivo de competencia') || norm.includes('conflicto de competencia')) {
    return 'conflicto_competencias';
  }
  if (norm.includes('cuestion de inconstitucionalidad') || norm.includes('cuestion interna')) {
    return 'cuestion_inconstitucionalidad';
  }
  if (norm.includes('impugnacion de disposiciones') || norm.includes('art. 161.2') || norm.includes('articulo 161.2')) {
    return 'impugnacion_art_161_2';
  }
  if (norm.includes('recurso de inconstitucionalidad')) {
    return 'recurso_inconstitucionalidad';
  }
  return 'other';
}

export function classifyConstitutionalStatus(
  text: string,
  suspensionApplied: boolean,
): ConstitutionalCaseStatus {
  const norm = normalizeText(text);
  if (norm.includes('extincion') || norm.includes('desistimiento')) return 'extinguido';
  if (norm.includes('sentencia')) {
    if (norm.includes('estimar parcialmente') || norm.includes('parcialmente')) return 'resuelto_parcial';
    if (norm.includes('desestimar')) return 'resuelto_desestimado';
    if (norm.includes('estimar') || norm.includes('inconstitucional y nulo')) return 'resuelto_estimado';
  }
  if (suspensionApplied) return 'suspendido';
  if (norm.includes('admitir a tramite') || norm.includes('recurso') || norm.includes('conflicto')) {
    return 'admitido';
  }
  return 'other';
}

export function extractConstitutionalCaseNumber(text: string): string | null {
  const m = /\bn\.?[º°]?\s*(\d{3,5}[-/]\d{4})\b/i.exec(text) ?? /\b(\d{3,5}-\d{4})\b/.exec(text);
  return m ? m[1].replace('/', '-') : null;
}

export function inferAppellant(text: string, ccaa: string | null): string {
  const norm = normalizeText(text);
  if (norm.includes('presidente del gobierno') || norm.includes('gobierno de la nacion')) {
    return 'Gobierno de España';
  }
  if (norm.includes('diputados') || norm.includes('senadores') || norm.includes('grupo parlamentario')) {
    return 'Grupo Parlamentario / Diputados o Senadores';
  }
  if (norm.includes('defensor del pueblo')) return 'Defensor del Pueblo';
  if (norm.includes('juzgado') || norm.includes('tribunal superior') || norm.includes('audiencia')) {
    return 'Órgano judicial (cuestión de inconstitucionalidad)';
  }
  if (ccaa && (norm.includes('consejo de gobierno') || norm.includes('generalitat') || norm.includes('xunta') || norm.includes('gobierno de') || norm.includes('parlamento'))) {
    return `Instituciones de ${ccaa}`;
  }
  return 'Promotor institucional';
}

export function isTribunalConstitucionalBoeAct(act: {
  department?: string | null;
  title: string;
}): boolean {
  const deptNorm = normalizeText(act.department ?? '');
  const titleNorm = normalizeText(act.title);
  if (deptNorm.includes('tribunal constitucional')) return true;
  return (
    titleNorm.includes('recurso de inconstitucionalidad') ||
    titleNorm.includes('conflicto positivo de competencia') ||
    titleNorm.includes('cuestion de inconstitucionalidad')
  );
}

export function parseConstitutionalCaseFromBoeAct(act: {
  id: number;
  boeId: string;
  title: string;
  department?: string | null;
  summary?: string | null;
  publishedAt: Date;
  sourceUrl: string;
}): ParsedConstitutionalCase | null {
  if (!isTribunalConstitucionalBoeAct(act)) return null;

  const combined = `${act.title} ${act.summary ?? ''}`;
  const norm = normalizeText(combined);
  const caseKind = classifyConstitutionalCaseKind(combined);
  const caseNumber = extractConstitutionalCaseNumber(combined);
  const autonomousCommunity = detectAutonomousCommunity(combined);
  const suspensionApplied =
    norm.includes('161.2') || norm.includes('suspension de la vigencia') || norm.includes('suspender la vigencia');
  const status = classifyConstitutionalStatus(combined, suspensionApplied);
  const appellant = inferAppellant(combined, autonomousCommunity);
  const respondent =
    appellant === 'Gobierno de España' && autonomousCommunity
      ? autonomousCommunity
      : appellant.startsWith('Instituciones de')
        ? 'Estado (Cortes Generales / Gobierno)'
        : null;

  const policyArea = classifyParliamentPolicyArea(combined);

  return {
    externalId: `tc:boe:${act.boeId}`,
    caseNumber,
    caseKind,
    title: act.title,
    appellant,
    respondent,
    autonomousCommunity,
    challengedNorm: act.title.slice(0, 260),
    legalActId: act.id,
    policyArea: policyArea === 'otros' ? 'territorio_ccaa' : policyArea,
    status,
    suspensionApplied,
    filedAt: act.publishedAt,
    resolvedAt: status.startsWith('resuelto_') ? act.publishedAt : null,
    decisionSummary: act.summary ?? null,
    sourceUrl: act.sourceUrl,
    rawSha256: createHash('sha256').update(`${act.boeId}|${act.title}`).digest('hex'),
  };
}

export function parseConstitutionalCasesJson(rawJson: unknown): ParsedConstitutionalCase[] {
  const rows: Record<string, unknown>[] = Array.isArray(rawJson)
    ? (rawJson as Record<string, unknown>[])
    : rawJson && typeof rawJson === 'object' && Array.isArray((rawJson as Record<string, unknown>).cases)
      ? ((rawJson as Record<string, unknown>).cases as Record<string, unknown>[])
      : [];

  const out: ParsedConstitutionalCase[] = [];
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue;
    const title = String(r.title ?? '').trim();
    if (!title) continue;
    const combined = `${title} ${String(r.challengedNorm ?? '')} ${String(r.decisionSummary ?? '')}`;
    const ccaa = r.autonomousCommunity
      ? String(r.autonomousCommunity).trim()
      : detectAutonomousCommunity(combined);
    const suspensionApplied = r.suspensionApplied === true || normalizeText(combined).includes('161.2');
    const caseNumber = r.caseNumber ? String(r.caseNumber).trim() : extractConstitutionalCaseNumber(combined);

    out.push({
      externalId:
        typeof r.externalId === 'string' && r.externalId.trim()
          ? r.externalId.trim()
          : `tc:${caseNumber ?? createHash('sha256').update(title).digest('hex').slice(0, 16)}`,
      caseNumber,
      caseKind: (r.caseKind as ConstitutionalCaseKind) ?? classifyConstitutionalCaseKind(combined),
      title,
      appellant: String(r.appellant ?? inferAppellant(combined, ccaa)),
      respondent: r.respondent ? String(r.respondent).trim() : null,
      autonomousCommunity: ccaa,
      challengedNorm: r.challengedNorm ? String(r.challengedNorm).trim() : null,
      legalActId: null,
      policyArea: String(r.policyArea ?? classifyParliamentPolicyArea(combined)),
      status: (r.status as ConstitutionalCaseStatus) ?? classifyConstitutionalStatus(combined, suspensionApplied),
      suspensionApplied,
      filedAt: parseSpanishDate(r.filedAt) ?? new Date(),
      resolvedAt: parseSpanishDate(r.resolvedAt),
      decisionSummary: r.decisionSummary ? String(r.decisionSummary).trim() : null,
      sourceUrl: String(r.sourceUrl ?? 'https://www.tribunalconstitucional.es'),
      rawSha256: createHash('sha256').update(JSON.stringify(r)).digest('hex'),
    });
  }
  return out;
}
