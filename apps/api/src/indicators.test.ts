import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  parseIndicatorPeriodKey,
  previousYearKey,
  summarizeIndicatorSeries,
  validateObservationUpsertBody,
} from './indicators.js';

describe('validateObservationUpsertBody', () => {
  it('acepta formatos válidos de periodo y normaliza el valor numérico', () => {
    const res = validateObservationUpsertBody({
      periodKey: '2026-11',
      value: '12.7',
      sourceUrl: 'https://www.rtve.es/rtve/',
      notes: 'Cuota mensual La 1',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.value.periodKey, '2026-11');
      assert.equal(res.value.value, 12.7);
      assert.equal(res.value.periodStart.toISOString(), '2026-11-01T00:00:00.000Z');
    }
  });

  it('rechaza periodos, valores o URLs inválidos', () => {
    assert.equal(validateObservationUpsertBody(null).ok, false);
    assert.equal(validateObservationUpsertBody({ periodKey: '2026-Q5', value: 1 }).ok, false);
    assert.equal(validateObservationUpsertBody({ periodKey: '2026-11', value: 'abc' }).ok, false);
    assert.equal(
      validateObservationUpsertBody({ periodKey: '2026-11', value: 10, sourceUrl: 'ftp://x' }).ok,
      false,
    );
  });
});

describe('summarizeIndicatorSeries', () => {
  it('calcula latest, baseline 29-N y delta desde el 29-N correctamente', () => {
    assert.equal(previousYearKey('2026-Q3'), '2025-Q3');
    const b1 = parseIndicatorPeriodKey('2026-10')!;
    const b2 = parseIndicatorPeriodKey('2026-11')!;
    const b3 = parseIndicatorPeriodKey('2027-01')!;
    const summary = summarizeIndicatorSeries([
      { periodKey: '2026-10', ...b1, value: 2.8, yoyChange: -0.2, isProvisional: false, sourceUrl: null, notes: null },
      { periodKey: '2026-11', ...b2, value: 3.0, yoyChange: 0.1, isProvisional: false, sourceUrl: null, notes: null },
      { periodKey: '2027-01', ...b3, value: 2.6, yoyChange: -0.4, isProvisional: false, sourceUrl: null, notes: null },
    ]);
    assert.equal(summary.latest?.periodKey, '2027-01');
    assert.equal(summary.baseline29n?.periodKey, '2026-11');
    assert.equal(summary.deltaFromBaseline, -0.4);
    assert.equal(summary.sparkline.length, 3);
  });
});
