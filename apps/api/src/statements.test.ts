import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { validateReviewDecisionBody } from './app.js';
import { validateStatementDecisionBody, validateStatementIntakeBody } from './statements.js';

describe('validateStatementIntakeBody', () => {
  const base = {
    speaker: 'Ester Muñoz',
    title: 'Entrevista en Antena 3',
    summary: 'Prioriza el acuerdo programático antes que los ministerios.',
  };

  it('acepta una declaración mínima y aplica valores por defecto seguros', () => {
    const res = validateStatementIntakeBody(base);
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.value.statementKind, 'press_conference');
      assert.equal(res.value.policyArea, 'otros');
      assert.equal(res.value.autoPublish, false);
      assert.equal(res.value.canonicalUrl, undefined);
    }
  });

  it('rechaza campos inválidos', () => {
    assert.equal(validateStatementIntakeBody(null).ok, false);
    assert.equal(validateStatementIntakeBody({ ...base, speaker: 'x' }).ok, false);
    assert.equal(validateStatementIntakeBody({ ...base, title: 'abc' }).ok, false);
    assert.equal(validateStatementIntakeBody({ ...base, summary: 'corto' }).ok, false);
    assert.equal(validateStatementIntakeBody({ ...base, statementKind: 'tuit' }).ok, false);
    assert.equal(validateStatementIntakeBody({ ...base, eventDate: 'ayer' }).ok, false);
    assert.equal(validateStatementIntakeBody({ ...base, canonicalUrl: 'ftp://x' }).ok, false);
    assert.equal(validateStatementIntakeBody({ ...base, mediaTimestampSec: -5 }).ok, false);
  });

  it('normaliza fecha, URL y marca de tiempo', () => {
    const res = validateStatementIntakeBody({
      ...base,
      eventDate: '2026-12-04',
      canonicalUrl: 'https://www.lamoncloa.gob.es/x',
      mediaTimestampSec: '70',
      verbatimQuote: '  gobernar para todos  ',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.value.eventDate, '2026-12-04T00:00:00.000Z');
      assert.equal(res.value.mediaTimestampSec, 70);
      assert.equal(res.value.verbatimQuote, 'gobernar para todos');
    }
  });
});

describe('validateStatementDecisionBody', () => {
  it('acepta approve/reject con URL y verificación manual opcionales', () => {
    const res = validateStatementDecisionBody({
      action: 'approve',
      quoteVerificationStatus: 'verified',
      canonicalUrl: 'https://www.pp.es/nota',
    });
    assert.equal(res.ok, true);
    assert.equal(validateStatementDecisionBody({ action: 'reject' }).ok, true);
  });

  it('rechaza acciones, estados y URLs inválidos (no se puede marcar no_quote/pending a mano)', () => {
    assert.equal(validateStatementDecisionBody({ action: 'edit' }).ok, false);
    assert.equal(validateStatementDecisionBody({ action: 'approve', quoteVerificationStatus: 'pending' }).ok, false);
    assert.equal(validateStatementDecisionBody({ action: 'approve', canonicalUrl: 'no-url' }).ok, false);
  });
});

describe('validateReviewDecisionBody con relaciones de declaraciones', () => {
  it('acepta tipos de relación discursiva en editedPayload y rechaza desconocidos', () => {
    const ok = validateReviewDecisionBody({
      action: 'edit',
      editedPayload: { relationType: 'softens' },
    });
    assert.equal(ok.ok, true);
    if (ok.ok) assert.equal(ok.value.editedPayload?.relationType, 'softens');

    const legacy = validateReviewDecisionBody({ action: 'edit', editedPayload: { relationType: 'enacts' } });
    assert.equal(legacy.ok, true);

    assert.equal(
      validateReviewDecisionBody({ action: 'edit', editedPayload: { relationType: 'inventada' } }).ok,
      false,
    );
  });
});
