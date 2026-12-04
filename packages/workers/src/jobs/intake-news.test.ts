import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractBoeReferences,
  extractContractExpedientes,
  extractPublicHtmlMeta,
  inferSourceFromUrl,
  parseBoeSectionBXml,
  parseSpanishEuroAmount,
  slugifyText,
} from './intake-news.js';

test('extractBoeReferences detects BOE-A and BOE-B ids deduplicated', () => {
  const text =
    'Contrato formalizado en BOE-B-2023-33369 tras la prueba BOE-B-2022-38392 y boe-b-2023-33369; ver también BOE-A-2026-12345.';
  assert.deepEqual(extractBoeReferences(text), [
    'BOE-B-2023-33369',
    'BOE-B-2022-38392',
    'BOE-A-2026-12345',
  ]);
});

test('extractContractExpedientes detects Spanish public procurement expediente codes', () => {
  const text =
    'Expedientes 2022/SP02002001/002246E y 2023/SP02002001/00001311E adjudicados por el EMAD.';
  assert.deepEqual(extractContractExpedientes(text), [
    '2022/SP02002001/002246E',
    '2023/SP02002001/00001311E',
  ]);
});

test('parseSpanishEuroAmount handles Spanish thousands and decimal formats', () => {
  assert.equal(parseSpanishEuroAmount('16.540.000,00 euros'), 16540000);
  assert.equal(parseSpanishEuroAmount('256.200,00 €'), 256200);
  assert.equal(parseSpanishEuroAmount('20.013.400 €'), 20013400);
  assert.equal(parseSpanishEuroAmount('sin importe'), null);
});

test('parseBoeSectionBXml extracts structured contract metadata from AEBOE Section V XML', () => {
  const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
  <documento fecha_actualizacion="20231113075601">
    <metadatos>
      <identificador>BOE-B-2023-33369</identificador>
      <titulo>Anuncio de formalización de contratos de: Jefatura de Asuntos Económicos del Estado Mayor de la Defensa. Objeto: Contratación de una solución de fusión y análisis de inteligencia en el ámbito del Sistema de Inteligencia de las Fuerzas Armadas (SIFAS). Expediente: 2023/SP02002001/00001311E.</titulo>
      <departamento>Ministerio de Defensa</departamento>
      <fecha_publicacion>20231113</fecha_publicacion>
      <epigrafe>Anuncios de licitaciones públicas y adjudicaciones</epigrafe>
      <modalidad>Formalización contrato</modalidad>
      <tipo>Servicios</tipo>
      <procedimiento>Negociado sin publicidad</procedimiento>
      <importe>16.540.000,00 euros</importe>
    </metadatos>
    <texto>
      <dl>
        <dt>1. Poder adjudicador:</dt>
        <dd>1.1) Nombre: Jefatura de Asuntos Económicos del Estado Mayor de la Defensa.</dd>
        <dd>1.2) Número de identificación fiscal: S2830083H.</dd>
        <dt>7. Tipo de procedimiento de adjudicación:</dt>
        <dd>Negociado sin publicidad.</dd>
        <dt>10. Fecha de adjudicación:</dt>
        <dd>10 de octubre de 2023.</dd>
        <dt>12. Adjudicatarios:</dt>
        <dd>12.1) Nombre: Palantir Technologies Spain, S.L.</dd>
        <dd>12.2) Número de identificación fiscal: B87858502.</dd>
        <dt>13. Valor de las ofertas:</dt>
        <dd>13.1) Valor de la oferta seleccionada: 16.540.000,00 euros.</dd>
      </dl>
    </texto>
  </documento>`;

  const parsed = parseBoeSectionBXml('boe-b-2023-33369', sampleXml);
  assert.equal(parsed.boeId, 'BOE-B-2023-33369');
  assert.equal(parsed.department, 'Ministerio de Defensa');
  assert.equal(parsed.publishedAt, '2023-11-13');
  assert.equal(parsed.expediente, '2023/SP02002001/00001311E');
  assert.equal(parsed.procedure, 'Negociado sin publicidad');
  assert.equal(parsed.amountEur, 16540000);
  assert.equal(parsed.contractorName, 'Palantir Technologies Spain, S.L.');
  assert.equal(parsed.contractorTaxId, 'B87858502');
  assert.equal(parsed.awardDate, '10 de octubre de 2023');
  assert.equal(parsed.xmlSha256.length, 64);
});

test('extractPublicHtmlMeta reads only head metadata and never article body', () => {
  const html = `<html>
    <head>
      <meta property="og:title" content="El Ejército renueva el contrato de Palantir" />
      <meta property="og:description" content="Prórroga in extremis por tres años." />
      <meta property="article:published_time" content="2026-12-02T07:00:00Z" />
      <meta name="author" content="Agustín Marco" />
      <link rel="canonical" href="https://www.elconfidencial.com/ejemplo" />
    </head>
    <body><article>Texto completo protegido por paywall</article></body>
  </html>`;

  const meta = extractPublicHtmlMeta(html, 'https://www.elconfidencial.com/original');
  assert.equal(meta.title, 'El Ejército renueva el contrato de Palantir');
  assert.equal(meta.description, 'Prórroga in extremis por tres años.');
  assert.equal(meta.publishedAt, '2026-12-02T07:00:00Z');
  assert.equal(meta.author, 'Agustín Marco');
  assert.equal(meta.canonicalUrl, 'https://www.elconfidencial.com/ejemplo');
});

test('inferSourceFromUrl maps official and plural media domains cleanly', () => {
  assert.deepEqual(inferSourceFromUrl('https://www.boe.es/diario_boe/txt.php?id=BOE-B-2023-33369'), {
    slug: 'boe',
    name: 'Boletín Oficial del Estado (AEBOE)',
    isOfficial: true,
  });
  assert.deepEqual(inferSourceFromUrl('https://www.elconfidencial.com/espana/2026-12-02/test'), {
    slug: 'el-confidencial',
    name: 'El Confidencial',
    isOfficial: false,
  });
  assert.equal(slugifyText('Contrato Palantir — Defensa (SIFAS)'), 'contrato-palantir-defensa-sifas');
});
