import assert from 'node:assert/strict';
import test from 'node:test';
import { parseProcurementFilters, summarizeProcurementMetrics } from './procurement.js';

test('parseProcurementFilters normaliza filtros booleanos, numéricos y paginación', () => {
  const f = parseProcurementFilters({
    feedKind: 'contrato_menor',
    isUte: 'true',
    onlyModified: 'true',
    minAmount: '50000',
    limit: '500',
    offset: '-2',
  });
  assert.equal(f.feedKind, 'contrato_menor');
  assert.equal(f.isUte, true);
  assert.equal(f.onlyModified, true);
  assert.equal(f.minAmount, 50000);
  assert.equal(f.limit, 100);
  assert.equal(f.offset, 0);
});

test('summarizeProcurementMetrics calcula HHI, sobrecoste, licitador único y alertas de menores', () => {
  const m = summarizeProcurementMetrics([
    {
      feedKind: 'licitacion',
      contractingBodyName: 'Ministerio X',
      awardeeName: 'Empresa 1',
      awardeeTaxId: 'A11111111',
      awardAmountEur: 200000,
      finalAmountEur: 250000,
      overrunPct: 25,
      offersReceived: 1,
      modificationsCount: 1,
    },
    {
      feedKind: 'contrato_menor',
      contractingBodyName: 'Ente Y',
      awardeeName: 'Empresa 2',
      awardeeTaxId: 'B22222222',
      awardAmountEur: 12000,
      finalAmountEur: null,
      overrunPct: null,
      offersReceived: null,
      modificationsCount: 0,
    },
    {
      feedKind: 'contrato_menor',
      contractingBodyName: 'Ente Y',
      awardeeName: 'Empresa 2',
      awardeeTaxId: 'B22222222',
      awardAmountEur: 13000,
      finalAmountEur: null,
      overrunPct: null,
      offersReceived: null,
      modificationsCount: 0,
    },
    {
      feedKind: 'contrato_menor',
      contractingBodyName: 'Ente Y',
      awardeeName: 'Empresa 2',
      awardeeTaxId: 'B22222222',
      awardAmountEur: 14000,
      finalAmountEur: null,
      overrunPct: null,
      offersReceived: null,
      modificationsCount: 0,
    },
  ]);

  assert.equal(m.totalContracts, 4);
  assert.equal(m.totalAwardedEur, 289000);
  assert.equal(m.modifiedContractsCount, 1);
  assert.equal(m.avgOverrunPct, 25);
  assert.equal(m.singleBidderPct, 100);
  assert.equal(m.minorRecurrenceFlags.length, 1);
  assert.equal(m.minorRecurrenceFlags[0].minorContractsCount, 3);
});
