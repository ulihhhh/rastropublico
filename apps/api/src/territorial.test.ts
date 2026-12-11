import assert from 'node:assert/strict';
import test from 'node:test';
import { parseTerritorialFilters, summarizeCasesByCcaa } from './territorial.js';

test('parseTerritorialFilters normaliza filtros territoriales y paginación', () => {
  const f = parseTerritorialFilters({
    ccaa: 'Cataluña',
    onlySuspended: 'true',
    limit: '250',
    offset: '-4',
  });
  assert.equal(f.ccaa, 'Cataluña');
  assert.equal(f.onlySuspended, true);
  assert.equal(f.limit, 100);
  assert.equal(f.offset, 0);
});

test('summarizeCasesByCcaa agrega litigiosidad por comunidad autónoma', () => {
  const res = summarizeCasesByCcaa([
    { autonomousCommunity: 'Cataluña', suspensionApplied: true, caseKind: 'recurso_inconstitucionalidad' },
    { autonomousCommunity: 'Cataluña', suspensionApplied: false, caseKind: 'conflicto_competencias' },
    { autonomousCommunity: 'Andalucía', suspensionApplied: false, caseKind: 'recurso_inconstitucionalidad' },
  ]);
  assert.equal(res[0].ccaa, 'Cataluña');
  assert.equal(res[0].total, 2);
  assert.equal(res[0].suspended, 1);
  assert.equal(res[0].conflictos, 1);
});
