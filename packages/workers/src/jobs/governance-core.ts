import { createHash } from 'node:crypto';
import type { AuditOrganism, AuditScope, ConflictDecisionType } from '@rastropublico/db';
import { normalizeText, parseSpanishDate, stripTags } from './parliament-core.js';

// Núcleo puro y determinista para Fase 4:
// CNMV (hechos relevantes), Tribunal de Cuentas / AIReF (fiscalización) y OCI (conflictos de intereses).

export interface ParsedCnmvFiling {
  externalId: string;
  issuerName: string;
  bmeTicker: string | null;
  filingKind: 'inside_info' | 'other_relevant_info' | 'significant_holding' | 'corporate_governance';
  title: string;
  summary: string | null;
  publishedAt: Date;
  sourceUrl: string;
  rawSha256: string;
}

export interface ParsedAuditReport {
  externalId: string;
  organism: AuditOrganism;
  reportNumber: string | null;
  scope: AuditScope;
  title: string;
  auditedEntityName: string | null;
  auditedPartySlug: string | null;
  fiscalYear: number | null;
  publishedAt: Date;
  summary: string | null;
  keyFindings: string[];
  irregularitiesFlagged: boolean;
  sourceUrl: string;
  rawSha256: string;
}

export interface ParsedConflictResolution {
  externalId: string;
  officialName: string;
  previousRole: string;
  previousDepartment: string | null;
  targetEntityName: string;
  targetActivity: string | null;
  decisionType: ConflictDecisionType;
  resolutionDate: Date;
  coolingOffDays: number | null;
  isRevolvingDoor: boolean;
  conditionsNote: string | null;
  sourceUrl: string;
  rawSha256: string;
}

function sha256(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

export function classifyAuditScope(text: string): AuditScope {
  const norm = normalizeText(text);
  if (norm.includes('partido') || norm.includes('electoral') || norm.includes('contabilidad electoral')) {
    return 'partidos';
  }
  if (norm.includes('fundacion') || norm.includes('asociacion vinculada')) {
    return 'fundaciones';
  }
  if (norm.includes('contratacion') || norm.includes('contrato') || norm.includes('licitacion')) {
    return 'contratacion';
  }
  if (
    norm.includes('sostenibilidad') ||
    norm.includes('regla de gasto') ||
    norm.includes('presupuest') ||
    norm.includes('deficit') ||
    norm.includes('deuda') ||
    norm.includes('airef')
  ) {
    return 'sostenibilidad_fiscal';
  }
  if (norm.includes('sector publico') || norm.includes('ministerio') || norm.includes('ayuntamiento') || norm.includes('entidad')) {
    return 'sector_publico';
  }
  return 'other';
}

export function detectIrregularitiesFlag(text: string): boolean {
  const norm = normalizeText(text);
  return (
    norm.includes('irregularidad') ||
    norm.includes('incumplimiento') ||
    norm.includes('sancion') ||
    norm.includes('sobrecoste') ||
    norm.includes('fraccionamiento') ||
    norm.includes('deficiencias graves') ||
    norm.includes('reparo')
  );
}

export function classifyConflictDecision(raw: string): ConflictDecisionType {
  const norm = normalizeText(raw);
  if (norm.includes('deneg') || norm.includes('desestim')) return 'denied';
  if (norm.includes('incompatib')) return 'incompatible';
  if (norm.includes('condicion') || norm.includes('limitacion') || norm.includes('parcial')) {
    return 'authorized_with_conditions';
  }
  if (norm.includes('autoriz') || norm.includes('favorable') || norm.includes('estim')) {
    return 'authorized';
  }
  if (norm.includes('compatib')) return 'compatible';
  return 'other';
}

const SENIOR_ROLE_RE =
  /\b(ministro|ministra|secretario de estado|secretaria de estado|subsecretario|subsecretaria|director general|directora general|presidente|presidenta|vicepresidente|vicepresidenta|consejero|consejera)\b/i;

export function detectRevolvingDoor(params: {
  previousRole: string;
  targetEntityName: string;
  decisionType: ConflictDecisionType;
  coolingOffDays: number | null;
}): boolean {
  if (params.decisionType === 'denied' || params.decisionType === 'incompatible') return false;
  const isSenior = SENIOR_ROLE_RE.test(params.previousRole);
  const targetNorm = normalizeText(params.targetEntityName);
  const isPrivateTarget =
    targetNorm.length > 2 &&
    !targetNorm.includes('universidad') &&
    !targetNorm.includes('consejo de estado') &&
    !targetNorm.includes('administracion publica') &&
    !targetNorm.includes('docencia');

  if (!isSenior || !isPrivateTarget) return false;
  // Ventana legal de incompatibilidad en España (Ley 3/2015): 2 años (730 días)
  if (params.coolingOffDays !== null && params.coolingOffDays <= 730) return true;
  return params.decisionType === 'authorized' || params.decisionType === 'authorized_with_conditions';
}

function getRssTag(block: string, tag: string): string | null {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i');
  const m = re.exec(block);
  if (!m) return null;
  const clean = stripTags(m[1]);
  return clean || null;
}

export function parseCnmvRssXml(xml: string): ParsedCnmvFiling[] {
  const items: ParsedCnmvFiling[] = [];
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(xml)) !== null) {
    const block = m[1];
    const title = getRssTag(block, 'title');
    const link = getRssTag(block, 'link');
    if (!title || !link) continue;
    const desc = getRssTag(block, 'description');
    const pubDate = parseSpanishDate(getRssTag(block, 'pubDate')) ?? new Date();
    const guid = getRssTag(block, 'guid') ?? link;

    // Formato típico CNMV: "TELEFONICA, S.A. - Información privilegiada - ..."
    const parts = title.split(/\s+[-–—:]\s+/);
    const issuerName = parts[0]?.trim() || title.slice(0, 80);
    const normTitle = normalizeText(title);
    const filingKind = normTitle.includes('privilegiada')
      ? 'inside_info'
      : normTitle.includes('participacion') || normTitle.includes('accionista')
        ? 'significant_holding'
        : normTitle.includes('gobierno corporativo') || normTitle.includes('remuneracion')
          ? 'corporate_governance'
          : 'other_relevant_info';

    items.push({
      externalId: `cnmv:${sha256(guid).slice(0, 20)}`,
      issuerName,
      bmeTicker: null,
      filingKind,
      title,
      summary: desc,
      publishedAt: pubDate,
      sourceUrl: link,
      rawSha256: sha256(block),
    });
  }
  return items;
}

export function parseAuditReportsRssXml(
  xml: string,
  organism: AuditOrganism,
): ParsedAuditReport[] {
  const reports: ParsedAuditReport[] = [];
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(xml)) !== null) {
    const block = m[1];
    const title = getRssTag(block, 'title');
    const link = getRssTag(block, 'link');
    if (!title || !link) continue;
    const desc = getRssTag(block, 'description');
    const pubDate = parseSpanishDate(getRssTag(block, 'pubDate')) ?? new Date();
    const guid = getRssTag(block, 'guid') ?? link;

    const reportNumMatch = /\b(?:n[º°.]?\s*|informe\s+)(\d{3,5})\b/i.exec(title);
    const yearMatch = /\b(20\d{2})\b/.exec(title);
    const combined = `${title} ${desc ?? ''}`;

    reports.push({
      externalId: `${organism}:${sha256(guid).slice(0, 20)}`,
      organism,
      reportNumber: reportNumMatch ? reportNumMatch[1] : null,
      scope: classifyAuditScope(combined),
      title,
      auditedEntityName: null,
      auditedPartySlug: null,
      fiscalYear: yearMatch ? Number(yearMatch[1]) : null,
      publishedAt: pubDate,
      summary: desc,
      keyFindings: [],
      irregularitiesFlagged: detectIrregularitiesFlag(combined),
      sourceUrl: link,
      rawSha256: sha256(block),
    });
  }
  return reports;
}

export function parseOciResolutionsJson(rawJson: unknown): ParsedConflictResolution[] {
  const rows: Record<string, unknown>[] = Array.isArray(rawJson)
    ? (rawJson as Record<string, unknown>[])
    : rawJson && typeof rawJson === 'object' && Array.isArray((rawJson as Record<string, unknown>).resolutions)
      ? ((rawJson as Record<string, unknown>).resolutions as Record<string, unknown>[])
      : [];

  const out: ParsedConflictResolution[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const officialName = String(row.officialName ?? row.nombre ?? '').trim();
    const previousRole = String(row.previousRole ?? row.cargo ?? '').trim();
    const targetEntityName = String(row.targetEntityName ?? row.empresa ?? row.entidadDestino ?? '').trim();
    if (!officialName || !previousRole || !targetEntityName) continue;

    const decisionType = classifyConflictDecision(
      String(row.decisionType ?? row.resolucion ?? row.sentido ?? 'authorized'),
    );
    const resolutionDate =
      parseSpanishDate(row.resolutionDate ?? row.fechaResolucion) ?? new Date();
    const ceaseDate = parseSpanishDate(row.ceaseDate ?? row.fechaCese);
    const coolingOffDays =
      typeof row.coolingOffDays === 'number'
        ? Math.max(0, Math.trunc(row.coolingOffDays))
        : ceaseDate
          ? Math.max(
              0,
              Math.round((resolutionDate.getTime() - ceaseDate.getTime()) / (1000 * 60 * 60 * 24)),
            )
          : null;

    const isRevolvingDoor =
      typeof row.isRevolvingDoor === 'boolean'
        ? row.isRevolvingDoor
        : detectRevolvingDoor({ previousRole, targetEntityName, decisionType, coolingOffDays });

    const sourceUrl = String(
      row.sourceUrl ?? 'https://transparencia.gob.es/transparencia/transparencia_Home/index/PublicidadActiva/OrganizacionYEmpleo/AltosCargos/ActividadesPrivadas.html',
    ).trim();

    out.push({
      externalId:
        typeof row.externalId === 'string' && row.externalId.trim()
          ? row.externalId.trim()
          : `oci:${sha256(`${officialName}|${previousRole}|${targetEntityName}|${resolutionDate.toISOString().slice(0, 10)}`).slice(0, 20)}`,
      officialName,
      previousRole,
      previousDepartment: row.previousDepartment ? String(row.previousDepartment).trim() : null,
      targetEntityName,
      targetActivity: row.targetActivity ? String(row.targetActivity).trim() : null,
      decisionType,
      resolutionDate,
      coolingOffDays,
      isRevolvingDoor,
      conditionsNote: row.conditionsNote ? String(row.conditionsNote).trim() : null,
      sourceUrl,
      rawSha256: sha256(JSON.stringify(row)),
    });
  }
  return out;
}
