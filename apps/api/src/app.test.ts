import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { validateReviewDecisionBody, verifyAdminToken } from './app.js';

describe('verifyAdminToken', () => {
  it('permite acceso cuando ADMIN_API_TOKEN no está configurado', () => {
    assert.equal(verifyAdminToken(undefined, undefined, undefined), true);
    assert.equal(verifyAdminToken('', undefined, undefined), true);
  });

  it('valida Bearer token y x-admin-token de forma estricta', () => {
    assert.equal(verifyAdminToken('secreto-123', 'Bearer secreto-123', undefined), true);
    assert.equal(verifyAdminToken('secreto-123', undefined, 'secreto-123'), true);
    assert.equal(verifyAdminToken('secreto-123', 'Bearer otro', undefined), false);
    assert.equal(verifyAdminToken('secreto-123', undefined, undefined), false);
  });
});

describe('validateReviewDecisionBody', () => {
  it('acepta approve y reject con notas opcionales', () => {
    const res1 = validateReviewDecisionBody({ action: 'approve', reviewerNotes: 'Verificado p.12' });
    assert.equal(res1.ok, true);
    if (res1.ok) {
      assert.equal(res1.value.action, 'approve');
      assert.equal(res1.value.reviewerNotes, 'Verificado p.12');
    }

    const res2 = validateReviewDecisionBody({ action: 'reject' });
    assert.equal(res2.ok, true);
  });

  it('exige campos editados cuando action es edit', () => {
    const emptyEdit = validateReviewDecisionBody({ action: 'edit' });
    assert.equal(emptyEdit.ok, false);

    const validEdit = validateReviewDecisionBody({
      action: 'edit',
      editedPayload: {
        policyArea: 'vivienda',
        summary: 'Crear parque público de 100.000 viviendas en alquiler asequible.',
        pageNumber: 42,
      },
    });
    assert.equal(validEdit.ok, true);
    if (validEdit.ok) {
      assert.equal(validEdit.value.editedPayload?.policyArea, 'vivienda');
      assert.equal(validEdit.value.editedPayload?.pageNumber, 42);
    }
  });

  it('rechaza acciones desconocidas o cuerpos inválidos', () => {
    assert.equal(validateReviewDecisionBody(null).ok, false);
    assert.equal(validateReviewDecisionBody({ action: 'publish' }).ok, false);
  });
});
