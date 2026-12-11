import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildVoteGroupSummary,
  classifyInitiativeStatus,
  classifyInitiativeType,
  classifyParliamentPolicyArea,
  classifyVoteKind,
  computeHybridParliamentScore,
  extractCongressOpendataLinks,
  inferRelationFromPartyPosition,
  parseCongressInitiativesJson,
  parseCongressVoteJson,
  parseCongressVoteXml,
  parseSenateInitiativeDetailXml,
  parseSenateInitiativesListXml,
  parseSenateVoteXml,
  resolvePartySlugFromGroup,
} from './parliament-core.js';

test('resolvePartySlugFromGroup mapea grupos oficiales de Congreso y Senado', () => {
  assert.equal(resolvePartySlugFromGroup('congreso', 'GP'), 'pp');
  assert.equal(resolvePartySlugFromGroup('congreso', 'GS'), 'psoe');
  assert.equal(resolvePartySlugFromGroup('congreso', 'GVOX'), 'vox');
  assert.equal(resolvePartySlugFromGroup('congreso', 'GSUMAR'), 'frente-amplio');
  assert.equal(resolvePartySlugFromGroup('congreso', 'GR'), 'erc');
  assert.equal(resolvePartySlugFromGroup('congreso', 'GJxCAT'), 'junts');
  assert.equal(resolvePartySlugFromGroup('congreso', 'GEH Bildu'), 'eh-bildu');
  assert.equal(resolvePartySlugFromGroup('congreso', 'GV (EAJ-PNV)'), 'pnv');
  assert.equal(resolvePartySlugFromGroup('congreso', 'GMx'), null);
  assert.equal(resolvePartySlugFromGroup('senado', 'GPP'), 'pp');
  assert.equal(resolvePartySlugFromGroup('senado', 'GPS'), 'psoe');
  assert.equal(resolvePartySlugFromGroup('senado', 'GPERB'), 'erc');
  assert.equal(
    resolvePartySlugFromGroup('congreso', 'Grupo Parlamentario Popular en el Congreso'),
    'pp',
  );
});

test('parseCongressInitiativesJson parsea expedientes, tipo, estado, área y referencia BOE', () => {
  const sample = [
    {
      NUMEXPEDIENTE: '121/000014',
      TIPO: 'Proyecto de Ley',
      OBJETO: 'Proyecto de Ley por el derecho a la vivienda y regulación de alquileres.',
      AUTOR: 'Gobierno',
      FECHAPRESENTACION: '12/03/2026',
      SITUACIONACTUAL: 'Concluido',
      RESULTADOTRAMITACION: 'Aprobado con modificaciones. Publicado en BOE-A-2026-14201.',
      TRAMITACIONSEGUIDA: 'Calificación Mesa; Pleno toma en consideración; Aprobación definitiva',
    },
    {
      NUMEXPEDIENTE: '122/000045',
      TIPO: 'Proposición de Ley de Grupos Parlamentarios del Congreso',
      OBJETO: 'Proposición de Ley de reforma del IRPF y bajada de impuestos a autónomos.',
      AUTOR: 'Grupo Parlamentario Popular en el Congreso',
      FECHAPRESENTACION: '04/05/2026',
      SITUACIONACTUAL: 'En tramitación en Comisión de Hacienda',
    },
  ];

  const items = parseCongressInitiativesJson(sample, 'XV', 'https://www.congreso.es/test.json');
  assert.equal(items.length, 2);

  assert.equal(items[0].expediente, '121/000014');
  assert.equal(items[0].initiativeType, 'proyecto_ley');
  assert.equal(items[0].status, 'aprobada');
  assert.equal(items[0].policyArea, 'vivienda');
  assert.equal(items[0].boeReference, 'BOE-A-2026-14201');
  assert.equal(items[0].tramitacionSteps.length, 3);

  assert.equal(items[1].expediente, '122/000045');
  assert.equal(items[1].initiativeType, 'proposicion_ley');
  assert.equal(items[1].status, 'en_tramitacion');
  assert.equal(items[1].policyArea, 'economia_fiscalidad');
  assert.equal(items[1].authorPartySlug, 'pp');
  assert.equal(items[1].authorGroupCode, 'GP');
});

test('parseCongressVoteJson calcula totales, mayoría por grupo y expedienteRef', () => {
  const sampleVote = {
    informacion: {
      sesion: 42,
      numeroVotacion: 3,
      fecha: '19/06/2026',
      titulo: 'Convalidación o derogación de Reales Decretos-leyes',
      textoExpediente: 'Real Decreto-ley 4/2026 de medidas urgentes de energía y vivienda (130/000012).',
    },
    totales: {
      asentimiento: 'No',
      presentes: 5,
      afavor: 3,
      enContra: 2,
      abstenciones: 0,
      noVotan: 0,
    },
    votaciones: [
      { asiento: '1101', diputado: 'Pérez, Ana', grupo: 'GS', voto: 'Sí' },
      { asiento: '1102', diputado: 'Ruiz, Luis', grupo: 'GS', voto: 'Sí' },
      { asiento: '-1', diputado: 'Vidal, Clara', grupo: 'GR', voto: 'Sí' },
      { asiento: '2101', diputado: 'Gómez, Juan', grupo: 'GP', voto: 'No' },
      { asiento: '3101', diputado: 'Sanz, Eva', grupo: 'GVOX', voto: 'No' },
    ],
  };

  const vote = parseCongressVoteJson(sampleVote, 'XV', 'https://www.congreso.es/votacion.json');
  assert.ok(vote);
  assert.equal(vote.passed, true);
  assert.equal(vote.yesCount, 3);
  assert.equal(vote.noCount, 2);
  assert.equal(vote.voteKind, 'convalidacion_rdl');
  assert.equal(vote.expedienteRef, '130/000012');
  assert.equal(vote.records.length, 5);

  const gs = vote.groupSummary.find((g) => g.groupCode === 'GS');
  const gp = vote.groupSummary.find((g) => g.groupCode === 'GP');
  assert.equal(gs?.majorityVote, 'yes');
  assert.equal(gs?.partySlug, 'psoe');
  assert.equal(gp?.majorityVote, 'no');
  assert.equal(gp?.partySlug, 'pp');
});

test('parseCongressVoteXml parsea formato XML oficial de votaciones del Congreso', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <resultado>
    <informacion>
      <sesion>18</sesion>
      <numeroVotacion>7</numeroVotacion>
      <fecha>10/04/2026</fecha>
      <titulo>Votación de conjunto del Proyecto de Ley de eficiencia de la Justicia (121/000009)</titulo>
    </informacion>
    <totales>
      <asentimiento>No</asentimiento>
      <presentes>3</presentes>
      <afavor>2</afavor>
      <enContra>1</enContra>
      <abstenciones>0</abstenciones>
      <noVotan>0</noVotan>
    </totales>
    <votaciones>
      <votacion><asiento>101</asiento><diputado>A, Uno</diputado><grupo>GS</grupo><voto>Sí</voto></votacion>
      <votacion><asiento>102</asiento><diputado>B, Dos</diputado><grupo>GSUMAR</grupo><voto>Sí</voto></votacion>
      <votacion><asiento>201</asiento><diputado>C, Tres</diputado><grupo>GP</grupo><voto>No</voto></votacion>
    </votaciones>
  </resultado>`;

  const vote = parseCongressVoteXml(xml, 'XV', 'https://www.congreso.es/v18_7.xml');
  assert.ok(vote);
  assert.equal(vote.sessionNumber, 18);
  assert.equal(vote.voteNumber, 7);
  assert.equal(vote.policyArea, 'justicia_regeneracion');
  assert.equal(vote.voteKind, 'final_passage');
  assert.equal(vote.expedienteRef, '121/000009');
  assert.equal(vote.passed, true);
  assert.equal(vote.records.length, 3);
});

test('parseSenateInitiativesListXml y parseSenateInitiativeDetailXml detectan veto, enmiendas y vínculo con Congreso', () => {
  const listXml = `
    <listaIniciativas>
      <iniciativa>
        <tipoExpediente>621</tipoExpediente>
        <numExpediente>000011</numExpediente>
        <titulo>Proyecto de Ley de movilidad sostenible y ferrocarriles</titulo>
        <descTipoExpediente>Proyecto de Ley</descTipoExpediente>
        <autor>Gobierno</autor>
        <fechaPresentacion>15/07/2026</fechaPresentacion>
        <situacion>Aprobado veto en el Pleno</situacion>
      </iniciativa>
    </listaIniciativas>
  `;
  const list = parseSenateInitiativesListXml(listXml, 'XV');
  assert.equal(list.length, 1);
  assert.equal(list[0].expediente, '621/000011');
  assert.ok(list[0].detailXmlUrl.includes('tipoFich=3'));

  const detailXml = `
    <expedienteSenado>
      <datosCabecera>
        <tipoExpediente>621</tipoExpediente>
        <numExpediente>000011</numExpediente>
        <titulo>Proyecto de Ley de movilidad sostenible y ferrocarriles</titulo>
        <descTipoExpediente>Proyecto de Ley</descTipoExpediente>
        <autor>Gobierno</autor>
        <procedencia>Congreso de los Diputados (121/000011)</procedencia>
        <fechaPresentacion>15/07/2026</fechaPresentacion>
        <situacion>Veto aprobado por mayoría absoluta</situacion>
      </datosCabecera>
      <tramitaciones>
        <tramitacion>
          <tramFecha>15/07/2026</tramFecha>
          <tramDescripcion>Entrada desde el Congreso (121/000011)</tramDescripcion>
        </tramitacion>
        <tramitacion>
          <tramFecha>02/09/2026</tramFecha>
          <tramDescripcion>Aprobado veto interpuesto por GPP en el Pleno del Senado</tramDescripcion>
        </tramitacion>
      </tramitaciones>
      <enmiendas>
        <enmienda>
          <numero>1</numero>
          <autor>Grupo Parlamentario Popular en el Senado</autor>
          <descripcion>Propuesta de veto a la totalidad</descripcion>
          <resultado>Aprobada</resultado>
        </enmienda>
      </enmiendas>
      <votaciones>
        <votacion>
          <votURL>/legis15/votaciones/ses_22_01.xml</votURL>
        </votacion>
      </votaciones>
    </expedienteSenado>
  `;

  const parsed = parseSenateInitiativeDetailXml(detailXml, 'XV', list[0].sourceUrl, list[0].detailXmlUrl);
  assert.ok(parsed);
  assert.equal(parsed.initiative.chamber, 'senado');
  assert.equal(parsed.initiative.senateOutcome, 'vetoed');
  assert.equal(parsed.initiative.status, 'vetada_senado');
  assert.equal(parsed.initiative.relatedCongresoExpediente, '121/000011');
  assert.equal(parsed.initiative.amendmentsCount, 1);
  assert.equal(parsed.initiative.policyArea, 'infraestructuras_transporte');
  assert.equal(parsed.voteUrls[0], 'https://www.senado.es/legis15/votaciones/ses_22_01.xml');
});

test('parseSenateVoteXml parsea votaciones nominales del Senado', () => {
  const xml = `
    <votacion>
      <sesion>22</sesion>
      <numVotacion>1</numVotacion>
      <fecha>02/09/2026</fecha>
      <votTitSeccion>Veto del Senado al Proyecto de Ley de movilidad sostenible (621/000011)</votTitSeccion>
      <votos>
        <voto><senador>López, Marta</senador><grupo>GPP</grupo><sentido>Sí</sentido></voto>
        <voto><senador>Díaz, Pedro</senador><grupo>GPP</grupo><sentido>Sí</sentido></voto>
        <voto><senador>Gil, Sara</senador><grupo>GPS</grupo><sentido>No</sentido></voto>
      </votos>
    </votacion>
  `;
  const vote = parseSenateVoteXml(xml, 'XV', 'https://www.senado.es/legis15/votaciones/ses_22_01.xml');
  assert.ok(vote);
  assert.equal(vote.chamber, 'senado');
  assert.equal(vote.voteKind, 'veto_senado');
  assert.equal(vote.yesCount, 2);
  assert.equal(vote.noCount, 1);
  assert.equal(vote.passed, true);
  assert.equal(vote.groupSummary.find((g) => g.groupCode === 'GPP')?.partySlug, 'pp');
});

test('extractCongressOpendataLinks, clasificadores y motor híbrido de cruce', () => {
  const html = `
    <a href="/webpublica/opendata/iniciativas/proyectos_ley.json">JSON</a>
    <a href="https://www.congreso.es/webpublica/opendata/votaciones/v1.xml">XML</a>
  `;
  const links = extractCongressOpendataLinks(html, 'https://www.congreso.es/es/opendata/iniciativas');
  assert.equal(links.length, 2);
  assert.equal(links[0], 'https://www.congreso.es/webpublica/opendata/iniciativas/proyectos_ley.json');

  assert.equal(classifyInitiativeType(null, '130/000001'), 'real_decreto_ley');
  assert.equal(classifyInitiativeStatus('Aprobado definitivamente'), 'aprobada');
  assert.equal(classifyVoteKind('Toma en consideración de la Proposición de Ley'), 'toma_en_consideracion');
  assert.equal(classifyParliamentPolicyArea('Mejora de la atención primaria y hospitales públicos'), 'sanidad');
  assert.equal(inferRelationFromPartyPosition('yes'), 'votes_in_favor');
  assert.equal(inferRelationFromPartyPosition('no'), 'votes_against');
  assert.equal(inferRelationFromPartyPosition('author'), 'proposes');

  const hybrid = computeHybridParliamentScore({
    itemText: 'Proyecto de Ley de regulación de alquileres y vivienda asequible en zonas tensionadas',
    itemArea: 'vivienda',
    commitmentText: 'Limitar el precio del alquiler en zonas tensionadas e impulsar vivienda pública asequible',
    commitmentArea: 'vivienda',
    cosineSim: 0.78,
  });
  assert.equal(hybrid.matchSource, 'hybrid');
  assert.equal(hybrid.areaMatch, true);
  assert.ok(hybrid.score >= 0.65);

  const summary = buildVoteGroupSummary('congreso', [
    { legislatorName: 'A', seat: '1', groupCode: 'GMx', partySlug: null, voteCast: 'yes', rawVote: 'Sí' },
    { legislatorName: 'B', seat: '2', groupCode: 'GMx', partySlug: null, voteCast: 'no', rawVote: 'No' },
  ]);
  assert.equal(summary[0].majorityVote, 'split');
});
