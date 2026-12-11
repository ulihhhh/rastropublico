import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyAuditScope,
  classifyConflictDecision,
  detectIrregularitiesFlag,
  detectRevolvingDoor,
  parseAuditReportsRssXml,
  parseCnmvRssXml,
  parseOciResolutionsJson,
} from './governance-core.js';

test('parseCnmvRssXml extrae emisor, tipo de comunicación y fecha', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0"><channel>
    <item>
      <title><![CDATA[TELEFONICA, S.A. - Información privilegiada - Acuerdo estratégico de red]]></title>
      <link>https://www.cnmv.es/portal/otra-informacion-relevante/resultado-oir.aspx?nreg=31245</link>
      <description><![CDATA[Comunicación de información privilegiada remitida a la CNMV.]]></description>
      <pubDate>Tue, 08 Dec 2026 09:30:00 GMT</pubDate>
    </item>
  </channel></rss>`;

  const items = parseCnmvRssXml(xml);
  assert.equal(items.length, 1);
  assert.equal(items[0].issuerName, 'TELEFONICA, S.A.');
  assert.equal(items[0].filingKind, 'inside_info');
  assert.ok(items[0].externalId.startsWith('cnmv:'));
});

test('parseAuditReportsRssXml clasifica ámbito TCU/AIReF y detecta alertas de irregularidades', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0"><channel>
    <item>
      <title><![CDATA[Informe nº 1582 de fiscalización de la contratación pública del ejercicio 2025]]></title>
      <link>https://www.tcu.es/informes/1582</link>
      <description><![CDATA[Se detectan deficiencias graves y fraccionamiento en contratos menores.]]></description>
      <pubDate>Thu, 03 Dec 2026 11:00:00 GMT</pubDate>
    </item>
  </channel></rss>`;

  const reports = parseAuditReportsRssXml(xml, 'tribunal_cuentas');
  assert.equal(reports.length, 1);
  assert.equal(reports[0].reportNumber, '1582');
  assert.equal(reports[0].scope, 'contratacion');
  assert.equal(reports[0].fiscalYear, 2025);
  assert.equal(reports[0].irregularitiesFlagged, true);

  assert.equal(classifyAuditScope('Fiscalización de contabilidad electoral de partidos'), 'partidos');
  assert.equal(classifyAuditScope('Informe AIReF de regla de gasto y sostenibilidad'), 'sostenibilidad_fiscal');
  assert.equal(detectIrregularitiesFlag('Sin incidencias reseñables'), false);
});

test('parseOciResolutionsJson detecta puertas giratorias y calcula coolingOffDays', () => {
  const res = parseOciResolutionsJson([
    {
      officialName: 'García López, Elena',
      previousRole: 'Secretaria de Estado de Energía',
      previousDepartment: 'Ministerio para la Transición Ecológica',
      targetEntityName: 'Iberdrola Renovables S.A.',
      targetActivity: 'Asesoramiento estratégico regulatorio',
      decisionType: 'Autorizada con condiciones',
      ceaseDate: '2026-01-15',
      resolutionDate: '2026-10-15',
    },
    {
      officialName: 'Martín Ruiz, Carlos',
      previousRole: 'Director General de Universidades',
      targetEntityName: 'Universidad Complutense de Madrid',
      decisionType: 'Compatible',
      ceaseDate: '2026-03-01',
      resolutionDate: '2026-06-01',
    },
  ]);

  assert.equal(res.length, 2);
  assert.equal(res[0].decisionType, 'authorized_with_conditions');
  assert.equal(res[0].isRevolvingDoor, true);
  assert.ok((res[0].coolingOffDays ?? 0) > 250 && (res[0].coolingOffDays ?? 0) < 300);

  assert.equal(res[1].decisionType, 'compatible');
  assert.equal(res[1].isRevolvingDoor, false);
  assert.equal(classifyConflictDecision('Denegada por conflicto directo'), 'denied');
  assert.equal(
    detectRevolvingDoor({
      previousRole: 'Ministro de Industria',
      targetEntityName: 'Empresa Privada S.A.',
      decisionType: 'denied',
      coolingOffDays: 120,
    }),
    false,
  );
});
