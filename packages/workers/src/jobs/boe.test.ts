import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isPartyEligibleForBoeMatch,
  resolveGovernmentTermForDate,
  type GovernmentTermRecord,
} from '@rastropublico/db';
import {
  classifyBoePolicyArea,
  extractLegalRank,
  isSubstantiveBoeAct,
  parseBoeSummaryJson,
} from './ingest-boe.js';
import { buildIdfMap, findTopMatchesForAct, tokenizeLegalText } from './match-boe.js';

describe('ingest-boe parser y clasificadores', () => {
  it('extrae el rango normativo exacto del título', () => {
    assert.equal(extractLegalRank('Ley Orgánica 5/2026, de reforma del CGPJ.'), 'Ley Orgánica');
    assert.equal(extractLegalRank('Real Decreto-ley 12/2026, de medidas urgentes.'), 'Real Decreto-ley');
    assert.equal(extractLegalRank('Real Decreto 901/2026, por el que se regula...'), 'Real Decreto');
    assert.equal(extractLegalRank('Orden HAC/1100/2026, de 25 de noviembre...'), 'Orden');
  });

  it('parsea tanto departamento objeto único con texto.epigrafe como array con epigrafe directo', () => {
    const sample = {
      status: { code: '200', text: 'ok' },
      data: {
        sumario: {
          metadatos: { fecha_publicacion: '20261201' },
          diario: [
            {
              numero: '298',
              seccion: [
                {
                  codigo: '1',
                  nombre: 'I. Disposiciones generales',
                  departamento: {
                    codigo: '9585',
                    nombre: 'MINISTERIO DE VIVIENDA Y AGENDA URBANA',
                    texto: {
                      epigrafe: {
                        nombre: 'Alquiler',
                        item: {
                          identificador: 'BOE-A-2026-99001',
                          titulo: 'Real Decreto-ley 14/2026, de medidas de alquiler asequible y vivienda pública.',
                          url_html: 'https://www.boe.es/diario_boe/txt.php?id=BOE-A-2026-99001',
                          url_pdf: { texto: 'https://www.boe.es/boe/dias/2026/12/01/pdfs/BOE-A-2026-99001.pdf' },
                        },
                      },
                    },
                  },
                },
                {
                  codigo: '3',
                  nombre: 'III. Otras disposiciones',
                  departamento: [
                    {
                      codigo: '1000',
                      nombre: 'MINISTERIO DE CIENCIA, INNOVACIÓN Y UNIVERSIDADES',
                      epigrafe: [
                        {
                          nombre: 'Planes de estudios',
                          item: [
                            {
                              identificador: 'BOE-A-2026-99002',
                              titulo: 'Resolución por la que se publica el plan de estudios de Graduado en Historia.',
                            },
                          ],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      },
    };

    const acts = parseBoeSummaryJson(sample, { sections: ['1', '3'] });
    assert.equal(acts.length, 2);
    assert.equal(acts[0].boeId, 'BOE-A-2026-99001');
    assert.equal(acts[0].rank, 'Real Decreto-ley');
    assert.equal(acts[0].policyArea, 'vivienda');
    assert.equal(acts[0].isRelevant, true);
    assert.equal(acts[1].boeId, 'BOE-A-2026-99002');
    assert.equal(acts[1].isRelevant, false);
  });

  it('clasifica áreas y filtra ruido de sección 3', () => {
    assert.equal(
      classifyBoePolicyArea('MINISTERIO DE HACIENDA', 'Impuestos', 'Orden sobre retenciones del IRPF'),
      'economia_fiscalidad',
    );
    assert.equal(
      isSubstantiveBoeAct('3', 'Resolución', 'Resolución por la que se publica el convenio con la Universidad de Murcia'),
      false,
    );
  });
});

describe('match-boe motor léxico TF-IDF', () => {
  it('encuentra coincidencias relevantes entre normas del BOE y compromisos del mismo ámbito', () => {
    const rawCommitments = [
      {
        id: 1,
        code: 'PP-29N-0010',
        partySlug: 'pp',
        partyShortName: 'PP',
        policyArea: 'vivienda',
        actionType: 'new_law',
        summary: 'Aprobar medidas urgentes para ampliar el parque de alquiler asequible y vivienda protegida.',
        verbatimQuote: 'Ampliaremos el parque de vivienda protegida en alquiler asequible.',
        pageNumber: 20,
      },
      {
        id: 2,
        code: 'PSOE-29N-0050',
        partySlug: 'psoe',
        partyShortName: 'PSOE',
        policyArea: 'sanidad',
        actionType: 'budget',
        summary: 'Reforzar la atención primaria y reducir listas de espera en hospitales públicos.',
        verbatimQuote: 'Reduciremos las listas de espera en hospitales y atención primaria.',
        pageNumber: 40,
      },
    ];

    const tokenLists = rawCommitments.map((c) => tokenizeLegalText(`${c.summary} ${c.verbatimQuote}`));
    const idf = buildIdfMap(tokenLists);
    const prepared = rawCommitments.map((c, i) => {
      const tokens = new Set(tokenLists[i]);
      let normSq = 0;
      for (const t of tokens) {
        const w = idf.get(t) ?? 2.5;
        normSq += w * w;
      }
      return { ...c, tokens, normWeight: Math.sqrt(normSq) };
    });

    const matches = findTopMatchesForAct(
      {
        id: 99,
        boeId: 'BOE-A-2026-99001',
        title: 'Real Decreto-ley 14/2026, por el que se aprueba el plan de vivienda protegida en alquiler asequible.',
        department: 'MINISTERIO DE VIVIENDA Y AGENDA URBANA',
        rank: 'Real Decreto-ley',
        epigraph: 'Vivienda',
        policyArea: 'vivienda',
        sourceUrl: 'https://www.boe.es/diario_boe/txt.php?id=BOE-A-2026-99001',
        publishedAt: new Date('2026-12-01T08:00:00Z'),
      },
      prepared,
      idf,
      { minScore: 0.3 },
    );

    assert.equal(matches.length, 1);
    assert.equal(matches[0].commitmentId, 1);
    assert.equal(matches[0].relationType, 'enacts');
    assert.ok(matches[0].score >= 0.45);
  });

  it('filtra automáticamente partidos fuera del Gobierno activo en la fecha del BOE', () => {
    const terms: GovernmentTermRecord[] = [
      {
        slug: 'xv-saliente',
        name: 'Gobierno saliente (XV)',
        legislature: 'XV',
        status: 'outgoing',
        startsAt: new Date('2023-11-17T00:00:00Z'),
        endsAt: new Date('2027-01-14T23:59:59Z'),
        governingPartySlugs: ['psoe'],
      },
      {
        slug: 'xvi-29n',
        name: 'Gobierno XVI Legislatura',
        legislature: 'XVI',
        status: 'active',
        startsAt: new Date('2027-01-15T00:00:00Z'),
        endsAt: null,
        governingPartySlugs: ['pp'],
      },
    ];

    const dec2026 = new Date('2026-11-27T08:00:00Z');
    const feb2027 = new Date('2027-02-10T08:00:00Z');

    assert.equal(resolveGovernmentTermForDate(dec2026, terms)?.slug, 'xv-saliente');
    assert.equal(resolveGovernmentTermForDate(feb2027, terms)?.slug, 'xvi-29n');

    // En noviembre 2026 solo PSOE gobierna -> PP no es elegible para Real Decreto
    assert.equal(
      isPartyEligibleForBoeMatch({
        partySlug: 'pp',
        actPublishedAt: dec2026,
        actRank: 'Real Decreto',
        terms,
      }).eligible,
      false,
    );
    assert.equal(
      isPartyEligibleForBoeMatch({
        partySlug: 'psoe',
        actPublishedAt: dec2026,
        actRank: 'Real Decreto',
        terms,
      }).eligible,
      true,
    );

    // Tras investidura en febrero 2027, gobierna PP -> PSOE ya no es elegible para decretos
    assert.equal(
      isPartyEligibleForBoeMatch({
        partySlug: 'pp',
        actPublishedAt: feb2027,
        actRank: 'Real Decreto',
        terms,
      }).eligible,
      true,
    );
    assert.equal(
      isPartyEligibleForBoeMatch({
        partySlug: 'psoe',
        actPublishedAt: feb2027,
        actRank: 'Real Decreto',
        terms,
      }).eligible,
      false,
    );

    // Ley de Cortes con oposición parlamentaria habilitada sí permite evaluación
    assert.equal(
      isPartyEligibleForBoeMatch({
        partySlug: 'psoe',
        actPublishedAt: feb2027,
        actRank: 'Ley',
        terms,
        includeParliamentaryOpposition: true,
      }).eligible,
      true,
    );
  });
});
