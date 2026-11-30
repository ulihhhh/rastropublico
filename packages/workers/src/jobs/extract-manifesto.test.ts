import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { scoreCommitmentRelevance } from '@rastropublico/db';
import { extractBestPdfUrlFromHtml } from './archive-manifestos.js';
import {
  chunkManifestoPages,
  ExtractedBatchSchema,
  normalizeForDedup,
} from './extract-manifesto.js';
import { normalizePdfText, verifyQuoteInPdfPages } from './verify-quotes.js';

describe('extractBestPdfUrlFromHtml', () => {
  it('prioriza enlaces al programa electoral completo sobre avisos legales', () => {
    const html = `
      <a href="/legal/privacidad.pdf">Privacidad</a>
      <a href="/docs/resumen-2026.pdf">Resumen</a>
      <a href="/pdf/programa-electoral-completo-29n-2026.pdf">Programa completo</a>
    `;
    const best = extractBestPdfUrlFromHtml(html, 'https://partido.example/campana');
    assert.equal(best, 'https://partido.example/pdf/programa-electoral-completo-29n-2026.pdf');
  });

  it('descarta avisos RGPD y documentos de convocatorias anteriores (p. ej. 2024)', () => {
    const html = `
      <a href="/dokumentuak/tratamendu-jardueren-erregistroa.pdf">RGPD</a>
      <a href="/files/2024/07/09/EFA-Election-Manifesto-2024_EN.pdf">EFA 2024</a>
    `;
    assert.equal(extractBestPdfUrlFromHtml(html, 'https://partido.example'), null);
  });

  it('devuelve null si no hay enlaces PDF válidos', () => {
    assert.equal(extractBestPdfUrlFromHtml('<a href="/about">Info</a>', 'https://partido.example'), null);
  });
});

describe('chunkManifestoPages', () => {
  it('filtra páginas vacías/cortas y agrupa respetando límites y números de página', () => {
    const pages = [
      'Portada',
      'A'.repeat(220),
      'B'.repeat(220),
      'C'.repeat(220),
    ];
    const chunks = chunkManifestoPages(pages, { pagesPerChunk: 2, minPageChars: 140 });
    assert.equal(chunks.length, 2);
    assert.equal(chunks[0].startPage, 2);
    assert.equal(chunks[0].endPage, 3);
    assert.match(chunks[0].text, /\[PÁGINA 2\]/);
    assert.match(chunks[0].text, /\[PÁGINA 3\]/);
    assert.equal(chunks[1].startPage, 4);
    assert.equal(chunks[1].endPage, 4);
  });

  it('respeta fromPage y limitPages', () => {
    const pages = Array.from({ length: 10 }, (_, i) => `Contenido página ${i + 1} `.repeat(20));
    const chunks = chunkManifestoPages(pages, { fromPage: 4, limitPages: 3, pagesPerChunk: 2 });
    assert.equal(chunks.length, 2);
    assert.equal(chunks[0].startPage, 4);
    assert.equal(chunks[0].endPage, 5);
    assert.equal(chunks[1].startPage, 6);
    assert.equal(chunks[1].endPage, 6);
  });
});

describe('ExtractedBatchSchema & normalizeForDedup', () => {
  it('normaliza acentos y puntuación para deduplicar compromisos', () => {
    assert.equal(
      normalizeForDedup('¡Reducción del IRPF, en un 10%!'),
      normalizeForDedup('reduccion del irpf en un 10'),
    );
  });

  it('aplica fallbacks seguros a áreas o acciones no reconocidas', () => {
    const parsed = ExtractedBatchSchema.parse({
      commitments: [
        {
          policyArea: 'area_inventada',
          actionType: 'accion_rara',
          summary: 'Aprobar una nueva ley de vivienda pública asequible.',
          verbatimQuote: 'Aprobaremos una nueva ley estatal de vivienda pública asequible.',
          pageNumber: '17',
          confidence: '0.88',
        },
      ],
    });
    assert.equal(parsed.commitments.length, 1);
    assert.equal(parsed.commitments[0].policyArea, 'otros');
    assert.equal(parsed.commitments[0].actionType, 'other');
    assert.equal(parsed.commitments[0].pageNumber, 17);
    assert.equal(parsed.commitments[0].confidence, 0.88);
  });
});

describe('scoreCommitmentRelevance', () => {
  it('clasifica como alta relevancia una medida legal/fiscal cuantificable con plazo', () => {
    const scored = scoreCommitmentRelevance({
      actionType: 'tax_change',
      summary: 'Aprobar una rebaja del IRPF del 10% en el primer año de legislatura.',
      verbatimQuote: 'Aprobaremos en el primer año una rebaja del 10% en el IRPF para rentas medias.',
      confidence: 0.94,
    });
    assert.equal(scored.importanceLevel, 'high');
    assert.ok(scored.relevanceScore >= 80);
    assert.ok(scored.relevanceMeta.reasons.length >= 3);
    assert.equal(scored.relevanceMeta.source, 'heuristic');
  });

  it('clasifica como baja relevancia una formulación vaga sin cifras ni norma', () => {
    const scored = scoreCommitmentRelevance({
      actionType: 'other',
      summary: 'Fomentar el diálogo y la colaboración con los sectores implicados.',
      verbatimQuote: 'Fomentaremos el diálogo abierto con todos los agentes.',
      confidence: 0.72,
    });
    assert.equal(scored.importanceLevel, 'low');
    assert.ok(scored.relevanceScore < 45);
  });
});

describe('verifyQuoteInPdfPages', () => {
  const pages = [
    normalizePdfText('Índice general del programa electoral 2026.'),
    normalizePdfText(
      'Derogaremos la Ley 18/2013 que reconoce y protege la tauromaquia como pa- trimonio cultural.',
    ),
    normalizePdfText(
      'Reduir del 10 % al 5 % l’IVA de l’habitatge habitual d’obra nova i d’autopromoció.',
    ),
  ];

  it('verifica citas literales deshaciendo particiones con guión de PDF', () => {
    const res = verifyQuoteInPdfPages(
      'Derogaremos la Ley 18/2013 que reconoce y protege la tauromaquia como patrimonio cultural.',
      2,
      pages,
    );
    assert.equal(res.status, 'verified');
    assert.equal(res.matchedPage, 2);
    assert.equal(res.similarity, 1);
  });

  it('detecta citas literales que aparecen en otra página (page_mismatch)', () => {
    const res = verifyQuoteInPdfPages(
      'Reduir del 10 % al 5 % l’IVA de l’habitatge habitual d’obra nova',
      2,
      pages,
    );
    assert.equal(res.status, 'page_mismatch');
    assert.equal(res.matchedPage, 3);
  });

  it('marca como unverified una cita inexistente en el PDF', () => {
    const res = verifyQuoteInPdfPages(
      'Construiremos una estación espacial orbital antes de 2028.',
      2,
      pages,
    );
    assert.equal(res.status, 'unverified');
    assert.ok(res.similarity < 0.8);
  });
});
