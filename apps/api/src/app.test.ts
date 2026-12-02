import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildFulfillmentStatusCounts,
  parseComparePartiesParam,
  validateApproveByFilterBody,
  validateBulkDecisionBody,
  validateReviewDecisionBody,
  verifyAdminToken,
} from './app.js';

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
    assert.equal(
      validateReviewDecisionBody({ action: 'edit', editedPayload: { importanceLevel: 'urgent' } })
        .ok,
      false,
    );
  });

  it('acepta edición manual de importanceLevel y relevanceScore', () => {
    const res = validateReviewDecisionBody({
      action: 'edit',
      editedPayload: { importanceLevel: 'high', relevanceScore: 88 },
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.value.editedPayload?.importanceLevel, 'high');
      assert.equal(res.value.editedPayload?.relevanceScore, 88);
    }
  });
});

describe('validateBulkDecisionBody', () => {
  it('valida lotes de aprobación/rechazo y deduplica IDs', () => {
    const res = validateBulkDecisionBody({
      action: 'approve',
      ids: [10, 12, 10],
      reviewerNotes: 'Lote revisado',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.deepEqual(res.value.ids, [10, 12]);
      assert.equal(res.value.action, 'approve');
    }
  });

  it('rechaza lotes vacíos, acciones no permitidas o IDs inválidos', () => {
    assert.equal(validateBulkDecisionBody({ action: 'edit', ids: [1] }).ok, false);
    assert.equal(validateBulkDecisionBody({ action: 'approve', ids: [] }).ok, false);
    assert.equal(validateBulkDecisionBody({ action: 'reject', ids: [-1] }).ok, false);
  });
});

describe('validateApproveByFilterBody', () => {
  it('exige quoteStatus="verified" para aprobar masivamente por filtro', () => {
    assert.equal(validateApproveByFilterBody({ party: 'pp' }).ok, false);
    assert.equal(validateApproveByFilterBody({ quoteStatus: 'partial' }).ok, false);
  });

  it('acepta filtros válidos cuando quoteStatus es verified', () => {
    const res = validateApproveByFilterBody({
      quoteStatus: 'verified',
      party: 'pp',
      minConfidence: 0.9,
      importance: 'high',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.value.quoteStatus, 'verified');
      assert.equal(res.value.party, 'pp');
      assert.equal(res.value.minConfidence, 0.9);
    }
  });
});

describe('parseComparePartiesParam', () => {
  const available = ['pp', 'psoe', 'vox', 'frente-amplio', 'junts', 'cc'];

  it('selecciona los 3 primeros partidos por defecto cuando no hay parámetro o todos son inválidos', () => {
    assert.deepEqual(parseComparePartiesParam(undefined, available), ['pp', 'psoe', 'vox']);
    assert.deepEqual(parseComparePartiesParam('desconocido,otro', available), ['pp', 'psoe', 'vox']);
  });

  it('filtra slugs válidos, deduplica y respeta el máximo de columnas', () => {
    assert.deepEqual(
      parseComparePartiesParam('PSOE, junts, psoe, cc, vox, pp', available, 4),
      ['psoe', 'junts', 'cc', 'vox'],
    );
  });
});

describe('buildFulfillmentStatusCounts', () => {
  it('agrega estados de cumplimiento y calcula porcentaje de avance correctamente', () => {
    const res = buildFulfillmentStatusCounts([
      { fulfillmentStatus: 'enacted', count: 2 },
      { fulfillmentStatus: 'in_progress', count: 3 },
      { fulfillmentStatus: 'partial', count: 1 },
      { fulfillmentStatus: 'pending', count: 14 },
      { fulfillmentStatus: 'contradicted', count: 0 },
    ]);
    assert.equal(res.total, 20);
    assert.equal(res.activeCount, 6);
    assert.equal(res.progressRatePct, 30);
    assert.equal(res.pending, 14);
  });

  it('maneja listas vacías sin división por cero', () => {
    const res = buildFulfillmentStatusCounts([]);
    assert.equal(res.total, 0);
    assert.equal(res.progressRatePct, 0);
  });
});
