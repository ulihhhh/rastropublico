import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BoeLlmAnalysisSchema,
  decodeXmlEntities,
  findBestBoeQuoteDeterministically,
  normalizeBoeText,
  parseBoeXmlSections,
  verifyBoeQuoteAgainstXml,
} from './verify-boe-quotes.js';

const SAMPLE_BOE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<documento fecha_actualizacion="20261124071546">
  <metadatos>
    <identificador>BOE-A-2026-24263</identificador>
    <titulo>Real Decreto 901/2026, por el que se desarrolla la Ley 7/2021 de cambio climático.</titulo>
  </metadatos>
  <analisis>
    <referencias>
      <anteriores>
        <anterior referencia="BOE-A-2021-8447" orden="3060">
          <palabra codigo="440">DE CONFORMIDAD con</palabra>
          <texto>la Ley 7/2021, de 20 de mayo</texto>
        </anterior>
      </anteriores>
    </referencias>
  </analisis>
  <texto>
    <p class="centro_redonda">I</p>
    <p class="parrafo">La Ley&#160;7/2021, de 20 de mayo, de cambio climático y transición energética establece el marco jurídico para la descarbonización de la economía española y la resiliencia climática de los municipios.</p>
    <p class="articulo">Artículo 1. Objeto y finalidad.</p>
    <p class="parrafo">Este real decreto regula el régimen de concesión directa de subvenciones destinadas a financiar planes municipales de adaptación al cambio climático, refugios climáticos urbanos y renaturalización de espacios públicos.</p>
    <p class="articulo">Artículo 2. Beneficiarios y cuantía.</p>
    <p class="parrafo">Podrán ser beneficiarios los ayuntamientos y diputaciones provinciales que aprueben un plan local de adaptación al cambio climático &amp; mitigación energética antes del 31 de diciembre de 2027.</p>
    <p class="parrafo_2">La financiación cubrirá hasta el 80 % del coste elegible para infraestructura verde y sombreado escolar.</p>
    <p class="articulo">Disposición final primera. Entrada en vigor.</p>
    <p class="parrafo">El presente real decreto entrará en vigor el día siguiente al de su publicación en el «Boletín Oficial del Estado».</p>
    <p class="firma_rey">FELIPE R.</p>
  </texto>
</documento>`;

test('decodeXmlEntities decodes named and numeric XML entities', () => {
  assert.equal(decodeXmlEntities('Ley&#160;7/2021 &amp; «BOE» &#x20AC;'), 'Ley\u00A07/2021 & «BOE» €');
});

test('parseBoeXmlSections extracts headings, strips signatures and normalizes NBSP', () => {
  const sections = parseBoeXmlSections(SAMPLE_BOE_XML);
  assert.ok(sections.length >= 6);
  assert.equal(sections.some((s) => s.text.includes('FELIPE R.')), false);

  const preamble = sections.find((s) => s.text.includes('Ley 7/2021'));
  assert.ok(preamble);
  assert.equal(preamble.heading, 'Preámbulo (I)');

  const art1 = sections.find((s) => s.text.includes('refugios climáticos urbanos'));
  assert.ok(art1);
  assert.equal(art1.heading, 'Artículo 1. Objeto y finalidad.');

  const art2Second = sections.find((s) => s.text.includes('sombreado escolar'));
  assert.ok(art2Second);
  assert.equal(art2Second.heading, 'Artículo 2. Beneficiarios y cuantía.');
});

test('verifyBoeQuoteAgainstXml verifies exact, entity-normalized, ellipsis and cross-paragraph quotes', () => {
  const sections = parseBoeXmlSections(SAMPLE_BOE_XML);

  const exact = verifyBoeQuoteAgainstXml(
    'financiar planes municipales de adaptación al cambio climático, refugios climáticos urbanos',
    sections,
  );
  assert.equal(exact.status, 'verified');
  assert.equal(exact.matchedSection, 'Artículo 1. Objeto y finalidad.');
  assert.equal(exact.similarity, 1);

  const withEntities = verifyBoeQuoteAgainstXml(
    'La Ley 7/2021, de 20 de mayo, de cambio climático y transición energética establece el marco jurídico',
    sections,
  );
  assert.equal(withEntities.status, 'verified');
  assert.equal(withEntities.matchedSection, 'Preámbulo (I)');

  const ellipsis = verifyBoeQuoteAgainstXml(
    'Podrán ser beneficiarios los ayuntamientos y diputaciones provinciales ... antes del 31 de diciembre de 2027.',
    sections,
  );
  assert.equal(ellipsis.status, 'verified');
  assert.equal(ellipsis.matchedSection, 'Artículo 2. Beneficiarios y cuantía.');

  const crossParagraph = verifyBoeQuoteAgainstXml(
    'antes del 31 de diciembre de 2027. La financiación cubrirá hasta el 80 % del coste elegible',
    sections,
  );
  assert.equal(crossParagraph.status, 'verified');
  assert.equal(crossParagraph.matchedSection, 'Artículo 2. Beneficiarios y cuantía.');
});

test('verifyBoeQuoteAgainstXml rejects hallucinated quotes and flags close paraphrases as partial', () => {
  const sections = parseBoeXmlSections(SAMPLE_BOE_XML);

  const hallucinated = verifyBoeQuoteAgainstXml(
    'Se suprime el impuesto de sucesiones y donaciones en todo el territorio nacional a partir de 2027.',
    sections,
  );
  assert.equal(hallucinated.status, 'unverified');
  assert.ok(hallucinated.similarity < 0.5);

  const paraphrase = verifyBoeQuoteAgainstXml(
    'Este real decreto regula la concesión directa de subvenciones para financiar planes municipales de adaptación al cambio climático, refugios climáticos urbanos y renaturalización de espacios públicos.',
    sections,
  );
  assert.equal(paraphrase.status, 'partial');
  assert.ok(paraphrase.similarity >= 0.8);
});

test('findBestBoeQuoteDeterministically finds clear verbatim operative article and abstains on unrelated commitments', () => {
  const sections = parseBoeXmlSections(SAMPLE_BOE_XML);

  const clear = findBestBoeQuoteDeterministically(
    {
      summary: 'Financiar planes municipales de adaptación al cambio climático y refugios climáticos urbanos',
      verbatimQuote:
        'Impulsaremos subvenciones para planes municipales de adaptación al cambio climático, refugios climáticos urbanos y renaturalización de espacios públicos.',
      policyArea: 'energia_clima',
    },
    sections,
  );
  assert.equal(clear.clear, true);
  assert.equal(clear.boeArticle, 'Artículo 1. Objeto y finalidad.');
  assert.ok(clear.boeQuote && clear.boeQuote.includes('refugios climáticos urbanos'));
  assert.equal(verifyBoeQuoteAgainstXml(clear.boeQuote ?? '', sections).status, 'verified');

  const unrelated = findBestBoeQuoteDeterministically(
    {
      summary: 'Reformar el impuesto sobre el patrimonio y reducir el IRPF a las rentas medias',
      verbatimQuote: 'Aprobaremos una rebaja del IRPF y deflactaremos la tarifa autonómica.',
      policyArea: 'economia_fiscalidad',
    },
    sections,
  );
  assert.equal(unrelated.clear, false);
  assert.equal(unrelated.boeQuote, null);
});

test('normalizeBoeText strips diacritics, hyphenation and non-breaking spaces', () => {
  assert.equal(normalizeBoeText('transi-\nción\u00A0energética'), 'transicion energetica');
});

test('BoeLlmAnalysisSchema truncates verbose rationale/article and normalizes missing or percentage confidence', () => {
  const parsed = BoeLlmAnalysisSchema.parse({
    isValidMatch: false,
    relationType: 'unknown_value',
    boeArticle: 'A'.repeat(220),
    boeQuote: '   ',
    rationale: 'Explicación larga '.repeat(60),
  });

  assert.equal(parsed.isValidMatch, false);
  assert.equal(parsed.relationType, 'related');
  assert.ok(parsed.boeArticle && parsed.boeArticle.length <= 160 && parsed.boeArticle.endsWith('...'));
  assert.equal(parsed.boeQuote, null);
  assert.ok(parsed.rationale.length <= 600 && parsed.rationale.endsWith('...'));
  assert.equal(parsed.confidence, 0.5);

  const pct = BoeLlmAnalysisSchema.parse({
    isValidMatch: true,
    relationType: 'advances',
    boeArticle: 'Artículo 1',
    boeQuote: 'Texto exacto del artículo.',
    rationale: 'Coincide parcialmente con el compromiso.',
    confidence: 87,
  });
  assert.equal(pct.confidence, 0.87);
});
