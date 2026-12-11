import assert from 'node:assert/strict';
import test from 'node:test';
import { parseGovernanceFilters, summarizeShareholdingsByHolder } from './governance.js';

test('parseGovernanceFilters normaliza filtros de Fase 4 y paginación segura', () => {
  const f = parseGovernanceFilters({
    holder: 'sepi',
    ticker: 'tef',
    onlyIbex: 'true',
    onlyRevolvingDoor: 'true',
    limit: '300',
    offset: '-1',
  });
  assert.equal(f.holder, 'sepi');
  assert.equal(f.ticker, 'TEF');
  assert.equal(f.onlyIbex, true);
  assert.equal(f.onlyRevolvingDoor, true);
  assert.equal(f.limit, 100);
  assert.equal(f.offset, 0);
});

test('summarizeShareholdingsByHolder agrega participaciones estatales por organismo titular', () => {
  const summary = summarizeShareholdingsByHolder([
    { holderSlug: 'sepi', holderName: 'SEPI', ownershipPct: 10, isMajorityControl: false, isIbex35: true },
    { holderSlug: 'sepi', holderName: 'SEPI', ownershipPct: 100, isMajorityControl: true, isIbex35: false },
    { holderSlug: 'frob', holderName: 'FROB', ownershipPct: 17.3, isMajorityControl: false, isIbex35: true },
  ]);

  const sepi = summary.find((s) => s.holderSlug === 'sepi');
  assert.ok(sepi);
  assert.equal(sepi.companiesCount, 2);
  assert.equal(sepi.majorityCount, 1);
  assert.equal(sepi.ibexCount, 1);
  assert.equal(sepi.avgOwnershipPct, 55);
});
