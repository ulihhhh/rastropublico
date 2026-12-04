import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeYoyChanges,
  parseEurostatRiskPremiumJson,
  parseEurostatSingleSeriesJson,
  parseIneSeriesJson,
  parsePeriodKeyBounds,
  previousYearPeriodKey,
} from './indicators-core.js';

test('parsePeriodKeyBounds convierte año, trimestre, mes y día a rangos UTC', () => {
  const q3 = parsePeriodKeyBounds('2026-Q3');
  assert.ok(q3);
  assert.equal(q3.periodStart.toISOString(), '2026-07-01T00:00:00.000Z');
  assert.equal(q3.periodEnd.toISOString(), '2026-09-30T23:59:59.000Z');

  const nov = parsePeriodKeyBounds('2026-11');
  assert.ok(nov);
  assert.equal(nov.periodStart.toISOString(), '2026-11-01T00:00:00.000Z');
  assert.equal(nov.periodEnd.toISOString(), '2026-11-30T23:59:59.000Z');

  const yr = parsePeriodKeyBounds('2025');
  assert.ok(yr);
  assert.equal(yr.periodStart.toISOString(), '2025-01-01T00:00:00.000Z');

  assert.equal(parsePeriodKeyBounds('2026-13'), null);
  assert.equal(parsePeriodKeyBounds('invalido'), null);
});

test('parseIneSeriesJson soporta periodos mensuales, trimestrales y filtra secretos', () => {
  const sample = {
    COD: 'EPA453100',
    Data: [
      { Anyo: 2026, FK_Periodo: 20, FK_TipoDato: 1, Valor: 9.87, Secreto: false },
      { Anyo: 2026, FK_Periodo: 19, FK_TipoDato: 2, Valor: 10.83, Secreto: false },
      { Anyo: 2026, FK_Periodo: 21, FK_TipoDato: 1, Valor: 9.5, Secreto: true },
    ],
  };
  const rows = parseIneSeriesJson(sample, 'https://servicios.ine.es/test');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].periodKey, '2026-Q1');
  assert.equal(rows[0].value, 10.83);
  assert.equal(rows[0].isProvisional, true);
  assert.equal(rows[1].periodKey, '2026-Q2');
  assert.equal(rows[1].isProvisional, false);
});

test('parseEurostatSingleSeriesJson extrae series anuales y trimestrales ordenadas', () => {
  const sample = {
    value: { '0': -3.2, '1': -2.4 },
    dimension: { time: { category: { index: { '2024': 0, '2025': 1 } } } },
  };
  const rows = parseEurostatSingleSeriesJson(sample, 'https://ec.europa.eu/eurostat/test');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].periodKey, '2024');
  assert.equal(rows[0].value, -3.2);
  assert.equal(rows[1].periodKey, '2025');
  assert.equal(rows[1].value, -2.4);
});

test('parseEurostatRiskPremiumJson calcula diferencial ES - DE en puntos básicos', () => {
  const sample = {
    id: ['freq', 'int_rt', 'geo', 'time'],
    size: [1, 1, 2, 2],
    // geo: DE=0, ES=1; time: 2026-10=0, 2026-11=1
    // flat = geo*2 + time
    value: { '0': 2.5, '1': 2.6, '2': 3.15, '3': 3.22 },
    dimension: {
      geo: { category: { index: { DE: 0, ES: 1 } } },
      time: { category: { index: { '2026-10': 0, '2026-11': 1 } } },
    },
  };
  const rows = parseEurostatRiskPremiumJson(sample, 'https://ec.europa.eu/eurostat/bonds');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].periodKey, '2026-10');
  assert.equal(rows[0].value, 65);
  assert.equal(rows[1].periodKey, '2026-11');
  assert.equal(rows[1].value, 62);
  assert.match(rows[1].notes ?? '', /3\.22 %/);
});

test('computeYoyChanges calcula la diferencia respecto al mismo periodo del año anterior', () => {
  assert.equal(previousYearPeriodKey('2026-Q3'), '2025-Q3');
  assert.equal(previousYearPeriodKey('2026-11'), '2025-11');
  const obs = parseEurostatSingleSeriesJson(
    {
      value: { '0': 37.0, '1': 38.0 },
      dimension: { time: { category: { index: { '2024': 0, '2025': 1 } } } },
    },
    'https://test',
  );
  const withYoy = computeYoyChanges(obs);
  assert.equal(withYoy[0].yoyChange, null);
  assert.equal(withYoy[1].yoyChange, 1);
});
