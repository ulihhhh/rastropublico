import assert from 'node:assert/strict';
import test from 'node:test';
import {
  detectAutonomousCommunity,
  parseConstitutionalCaseFromBoeAct,
  parseConstitutionalCasesJson,
} from './territorial-core.js';

test('parseConstitutionalCaseFromBoeAct extrae recurso Estado ↔ CCAA, número, CCAA y art. 161.2 CE', () => {
  const parsed = parseConstitutionalCaseFromBoeAct({
    id: 42,
    boeId: 'BOE-A-2026-21045',
    department: 'Tribunal Constitucional',
    title:
      'Recurso de inconstitucionalidad n.º 5812-2026, contra la Ley de medidas urgentes de vivienda de Cataluña, promovido por el Presidente del Gobierno con invocación del artículo 161.2 de la Constitución.',
    publishedAt: new Date('2026-12-09T08:00:00Z'),
    sourceUrl: 'https://www.boe.es/diario_boe/txt.php?id=BOE-A-2026-21045',
  });

  assert.ok(parsed);
  assert.equal(parsed.externalId, 'tc:boe:BOE-A-2026-21045');
  assert.equal(parsed.caseNumber, '5812-2026');
  assert.equal(parsed.autonomousCommunity, 'Cataluña');
  assert.equal(parsed.appellant, 'Gobierno de España');
  assert.equal(parsed.respondent, 'Cataluña');
  assert.equal(parsed.suspensionApplied, true);
  assert.equal(parsed.status, 'suspendido');
  assert.equal(parsed.policyArea, 'vivienda');
});

test('parseConstitutionalCaseFromBoeAct ignora disposiciones ajenas al Tribunal Constitucional', () => {
  const ignored = parseConstitutionalCaseFromBoeAct({
    id: 99,
    boeId: 'BOE-A-2026-21099',
    department: 'Ministerio de Agricultura',
    title: 'Resolución por la que se convocan ayudas al sector pesquero.',
    publishedAt: new Date('2026-12-09T08:00:00Z'),
    sourceUrl: 'https://www.boe.es/diario_boe/txt.php?id=BOE-A-2026-21099',
  });
  assert.equal(ignored, null);
});

test('detectAutonomousCommunity y parseConstitutionalCasesJson normalizan conflictos competenciales', () => {
  assert.equal(detectAutonomousCommunity('Conflicto promovido por la Xunta de Galicia'), 'Galicia');
  assert.equal(detectAutonomousCommunity('Recurso del Gobierno Vasco sobre educación'), 'País Vasco');

  const cases = parseConstitutionalCasesJson([
    {
      caseNumber: '1204-2026',
      title: 'Conflicto positivo de competencia promovido por la Comunidad de Madrid sobre fiscalidad',
      filedAt: '2026-11-15',
    },
  ]);
  assert.equal(cases.length, 1);
  assert.equal(cases[0].caseKind, 'conflicto_competencias');
  assert.equal(cases[0].autonomousCommunity, 'Comunidad de Madrid');
  assert.equal(cases[0].policyArea, 'economia_fiscalidad');
});
