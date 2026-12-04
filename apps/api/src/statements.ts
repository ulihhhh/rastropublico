import type {
  StatementKind,
  StatementQuoteStatus,
  StatementVerificationTier,
} from '@rastropublico/db';

// Validación de entrada de la Fase 1.6 (comparecencias y declaraciones públicas).

export const STATEMENT_KINDS = new Set<StatementKind>([
  'press_conference',
  'interview',
  'official_note',
  'parliamentary_press',
  'speech',
]);

export const STATEMENT_TIERS = new Set<StatementVerificationTier>([
  'institutional_transcript',
  'party_primary_record',
  'press_agency_quote',
  'media_report',
]);

export const STATEMENT_RELATION_TYPES = new Set([
  'reaffirms',
  'softens',
  'contradicts_rhetoric',
  'clarifies',
  'contextual',
]);

const MANUAL_QUOTE_STATUSES = new Set<StatementQuoteStatus>(['verified', 'partial', 'unverified']);

export interface StatementIntakeInput {
  speaker: string;
  speakerRole?: string;
  partySlug?: string;
  statementKind: StatementKind;
  eventDate: string;
  title: string;
  summary: string;
  verbatimQuote?: string;
  policyArea: string;
  canonicalUrl?: string;
  mediaUrl?: string;
  mediaTimestampSec?: number;
  sourceSlug?: string;
  autoPublish: boolean;
}

export interface StatementDecisionInput {
  action: 'approve' | 'reject';
  quoteVerificationStatus?: StatementQuoteStatus;
  canonicalUrl?: string;
  mediaUrl?: string;
}

function isHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function optionalString(raw: unknown, max: number): string | undefined {
  return typeof raw === 'string' && raw.trim() ? raw.trim().slice(0, max) : undefined;
}

export function validateStatementIntakeBody(
  body: unknown,
): { ok: true; value: StatementIntakeInput } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') return { ok: false, error: 'El cuerpo debe ser un objeto JSON' };
  const raw = body as Record<string, unknown>;

  const speaker = optionalString(raw.speaker, 160) ?? '';
  if (speaker.length < 2) return { ok: false, error: 'speaker debe tener entre 2 y 160 caracteres' };

  const title = optionalString(raw.title, 360) ?? '';
  if (title.length < 4) return { ok: false, error: 'title debe tener entre 4 y 360 caracteres' };

  const summary = optionalString(raw.summary, 1500) ?? '';
  if (summary.length < 10) return { ok: false, error: 'summary debe tener entre 10 y 1500 caracteres' };

  const kindRaw = typeof raw.statementKind === 'string' ? raw.statementKind : 'press_conference';
  if (!STATEMENT_KINDS.has(kindRaw as StatementKind)) {
    return { ok: false, error: 'statementKind no válido' };
  }

  const eventDateRaw = optionalString(raw.eventDate, 40) ?? new Date().toISOString();
  if (Number.isNaN(new Date(eventDateRaw).getTime())) {
    return { ok: false, error: 'eventDate no es una fecha ISO válida' };
  }

  const canonicalUrl = optionalString(raw.canonicalUrl, 2000);
  if (canonicalUrl && !isHttpUrl(canonicalUrl)) {
    return { ok: false, error: 'canonicalUrl debe ser una URL http(s) válida' };
  }
  const mediaUrl = optionalString(raw.mediaUrl, 2000);
  if (mediaUrl && !isHttpUrl(mediaUrl)) {
    return { ok: false, error: 'mediaUrl debe ser una URL http(s) válida' };
  }

  let mediaTimestampSec: number | undefined;
  if (raw.mediaTimestampSec !== undefined && raw.mediaTimestampSec !== null && raw.mediaTimestampSec !== '') {
    const n = Number(raw.mediaTimestampSec);
    if (!Number.isInteger(n) || n < 0 || n > 86400) {
      return { ok: false, error: 'mediaTimestampSec debe ser un entero entre 0 y 86400' };
    }
    mediaTimestampSec = n;
  }

  return {
    ok: true,
    value: {
      speaker,
      speakerRole: optionalString(raw.speakerRole, 200),
      partySlug: optionalString(raw.partySlug, 80),
      statementKind: kindRaw as StatementKind,
      eventDate: new Date(eventDateRaw).toISOString(),
      title,
      summary,
      verbatimQuote: optionalString(raw.verbatimQuote, 600),
      policyArea: optionalString(raw.policyArea, 60) ?? 'otros',
      canonicalUrl,
      mediaUrl,
      mediaTimestampSec,
      sourceSlug: optionalString(raw.sourceSlug, 80),
      autoPublish: raw.autoPublish === true,
    },
  };
}

export function validateStatementDecisionBody(
  body: unknown,
): { ok: true; value: StatementDecisionInput } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') return { ok: false, error: 'El cuerpo debe ser un objeto JSON' };
  const raw = body as Record<string, unknown>;
  if (raw.action !== 'approve' && raw.action !== 'reject') {
    return { ok: false, error: 'action debe ser "approve" o "reject"' };
  }

  let quoteVerificationStatus: StatementQuoteStatus | undefined;
  if (raw.quoteVerificationStatus !== undefined) {
    if (!MANUAL_QUOTE_STATUSES.has(raw.quoteVerificationStatus as StatementQuoteStatus)) {
      return { ok: false, error: 'quoteVerificationStatus debe ser verified, partial o unverified' };
    }
    quoteVerificationStatus = raw.quoteVerificationStatus as StatementQuoteStatus;
  }

  const canonicalUrl = optionalString(raw.canonicalUrl, 2000);
  if (canonicalUrl && !isHttpUrl(canonicalUrl)) {
    return { ok: false, error: 'canonicalUrl debe ser una URL http(s) válida' };
  }
  const mediaUrl = optionalString(raw.mediaUrl, 2000);
  if (mediaUrl && !isHttpUrl(mediaUrl)) {
    return { ok: false, error: 'mediaUrl debe ser una URL http(s) válida' };
  }

  return { ok: true, value: { action: raw.action, quoteVerificationStatus, canonicalUrl, mediaUrl } };
}
