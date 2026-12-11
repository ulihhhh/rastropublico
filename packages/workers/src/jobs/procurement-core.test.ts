import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeOrgNameSimilarity,
  computeProcurementIndicators,
  isUteName,
  normalizeOrganizationName,
  normalizeSpanishTaxId,
  parseBdnsCallsJson,
  parseBdnsGrantsJson,
  parsePlacspAtomFeed,
} from './procurement-core.js';

test('normalizeSpanishTaxId, isUteName y normalizeOrganizationName normalizan entidades españolas', () => {
  assert.equal(normalizeSpanishTaxId('ES-B87858502'), 'B87858502');
  assert.equal(normalizeSpanishTaxId('A-28015865'), 'A28015865');
  assert.equal(normalizeSpanishTaxId('invalid'), null);

  assert.equal(isUteName('UTE INDRA - TELEFÓNICA DEFENSA'), true);
  assert.equal(isUteName('Indra Sistemas, S.A.'), false);

  assert.equal(
    normalizeOrganizationName('Telefónica de España, S.A.U.'),
    normalizeOrganizationName('TELEFONICA DE ESPANA SA'),
  );
  assert.ok(
    computeOrgNameSimilarity('Indra Sistemas S.A.', 'INDRA SISTEMAS, S.A.U.') === 1,
  );
  assert.ok(
    computeOrgNameSimilarity('Acciona Construcción S.A.', 'Acciona Construccion Infraestructuras') >= 0.65,
  );
});

test('parsePlacspAtomFeed parsea feed ATOM/CODICE con adjudicatario, DIR3, NIF, modificado y sobrecoste', () => {
  const atomXml = `<?xml version="1.0" encoding="UTF-8"?>
  <feed xmlns="http://www.w3.org/2005/Atom"
        xmlns:cac-place-ext="urn:dgpe:names:draft:codice-place-ext:schema:xsd:CommonAggregateComponents-2"
        xmlns:cbc-place-ext="urn:dgpe:names:draft:codice-place-ext:schema:xsd:CommonBasicComponents-2"
        xmlns:cac="urn:dgpe:names:draft:codice:schema:xsd:CommonAggregateComponents-2"
        xmlns:cbc="urn:dgpe:names:draft:codice:schema:xsd:CommonBasicComponents-2">
    <link rel="next" href="https://contrataciondelsectorpublico.gob.es/sindicacion/sindicacion_643/page2.atom"/>
    <entry>
      <id>https://contrataciondelestado.es/sindicacion/licitaciones/90001</id>
      <title>Suministro de plataforma de inteligencia para el Ministerio de Defensa</title>
      <updated>2026-12-08T10:00:00Z</updated>
      <link href="https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&amp;idEvl=90001"/>
      <cac-place-ext:ContractFolderStatus>
        <cbc:ContractFolderID>2026/SP02002000/00000123</cbc:ContractFolderID>
        <cbc-place-ext:ContractFolderStatusCode>RES</cbc-place-ext:ContractFolderStatusCode>
        <cac:LocatedContractingParty>
          <cac:Party>
            <cac:PartyIdentification><cbc:ID schemeName="DIR3">E00003301</cbc:ID></cac:PartyIdentification>
            <cac:PartyIdentification><cbc:ID schemeName="NIF">S2830001A</cbc:ID></cac:PartyIdentification>
            <cac:PartyName><cbc:Name>Ministerio de Defensa</cbc:Name></cac:PartyName>
          </cac:Party>
        </cac:LocatedContractingParty>
        <cac:ProcurementProject>
          <cbc:Name>Plataforma analítica de ciberseguridad y defensa</cbc:Name>
          <cbc:TypeCode>2</cbc:TypeCode>
          <cac:BudgetAmount>
            <cbc:TaxExclusiveAmount>1000000.00</cbc:TaxExclusiveAmount>
          </cac:BudgetAmount>
          <cac:RequiredCommodityClassification>
            <cbc:ItemClassificationCode>72200000</cbc:ItemClassificationCode>
          </cac:RequiredCommodityClassification>
        </cac:ProcurementProject>
        <cac:TenderingProcess>
          <cbc:ProcedureCode>4</cbc:ProcedureCode>
        </cac:TenderingProcess>
        <cac:TenderResult>
          <cbc:AwardDate>2026-12-05</cbc:AwardDate>
          <cbc:ReceivedTenderQuantity>1</cbc:ReceivedTenderQuantity>
          <cac:WinningParty>
            <cac:PartyIdentification><cbc:ID schemeName="NIF">B87858502</cbc:ID></cac:PartyIdentification>
            <cac:PartyName><cbc:Name>PALANTIR TECHNOLOGIES SPAIN SL</cbc:Name></cac:PartyName>
          </cac:WinningParty>
          <cac:AwardedTenderedProject>
            <cac:LegalMonetaryTotal>
              <cbc:TaxExclusiveAmount>1000000.00</cbc:TaxExclusiveAmount>
            </cac:LegalMonetaryTotal>
          </cac:AwardedTenderedProject>
        </cac:TenderResult>
        <cac-place-ext:ContractModification>
          <cbc:IssueDate>2026-12-09</cbc:IssueDate>
          <cbc:FinalTaxExclusiveAmount>1180000.00</cbc:FinalTaxExclusiveAmount>
          <cbc:Note>Ampliación de licencias operativas</cbc:Note>
        </cac-place-ext:ContractModification>
      </cac-place-ext:ContractFolderStatus>
    </entry>
  </feed>`;

  const parsed = parsePlacspAtomFeed(atomXml, 'licitacion');
  assert.equal(
    parsed.nextFeedUrl,
    'https://contrataciondelsectorpublico.gob.es/sindicacion/sindicacion_643/page2.atom',
  );
  assert.equal(parsed.entries.length, 1);

  const c = parsed.entries[0];
  assert.equal(c.expediente, '2026/SP02002000/00000123');
  assert.equal(c.statusCode, 'RES');
  assert.equal(c.contractType, 'servicios');
  assert.equal(c.procedureType, 'negociado_sin_publicidad');
  assert.equal(c.contractingBodyDir3, 'E00003301');
  assert.equal(c.contractingBodyTaxId, 'S2830001A');
  assert.equal(c.awardeeTaxId, 'B87858502');
  assert.equal(c.offersReceived, 1);
  assert.equal(c.modificationsCount, 1);
  assert.equal(c.finalAmountEur, 1180000);
  assert.equal(c.overrunPct, 18);
});

test('parseBdnsCallsJson y parseBdnsGrantsJson parsean respuestas de la API REST del SNPSAP', () => {
  const callsPayload = {
    content: [
      {
        codigoBDNS: 795432,
        descripcion: 'Ayudas para rehabilitación energética de viviendas (Fondos MRR)',
        organo: { nivel1: 'ESTADO', nivel2: 'MINISTERIO DE VIVIENDA Y AGENDA URBANA' },
        fechaRecepcion: '2026-12-02',
        mrr: true,
        presupuestoTotal: 45000000,
        finalidad: 'Vivienda y eficiencia energética',
      },
    ],
  };

  const calls = parseBdnsCallsJson(callsPayload);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].bdnsCode, '795432');
  assert.equal(calls[0].grantingLevel, 'estatal');
  assert.equal(calls[0].isMrr, true);
  assert.equal(calls[0].policyArea, 'vivienda');
  assert.equal(calls[0].budgetAmountEur, 45000000);

  const grantsPayload = {
    content: [
      {
        id: 998123,
        codigoBDNS: 795432,
        beneficiario: 'SOLAR IBÉRICA, S.L.',
        cif: 'B12345678',
        importe: 250000.5,
        fechaConcesion: '2026-12-06',
        instrumento: 'SUBVENCIÓN Y ENTREGA DINERARIA SIN CONTRAPRESTACIÓN',
        convocatoria: 'Ayudas para rehabilitación energética de viviendas',
      },
    ],
  };

  const grants = parseBdnsGrantsJson(grantsPayload);
  assert.equal(grants.length, 1);
  assert.equal(grants[0].externalId, 'bdns:grant:998123');
  assert.equal(grants[0].beneficiaryTaxId, 'B12345678');
  assert.equal(grants[0].amountEur, 250000.5);
});

test('computeProcurementIndicators calcula concentración HHI, sobrecostes, licitador único y recurrencia de menores', () => {
  const summary = computeProcurementIndicators([
    {
      feedKind: 'licitacion',
      contractingBodyName: 'Ministerio A',
      awardeeName: 'Empresa Alfa S.A.',
      awardeeTaxId: 'A11111111',
      awardAmountEur: 100000,
      finalAmountEur: 120000,
      overrunPct: 20,
      offersReceived: 1,
      modificationsCount: 1,
    },
    {
      feedKind: 'contrato_menor',
      contractingBodyName: 'Ayuntamiento B',
      awardeeName: 'Servicios Beta S.L.',
      awardeeTaxId: 'B22222222',
      awardAmountEur: 14000,
      finalAmountEur: null,
      overrunPct: null,
      offersReceived: null,
      modificationsCount: 0,
    },
    {
      feedKind: 'contrato_menor',
      contractingBodyName: 'Ayuntamiento B',
      awardeeName: 'Servicios Beta S.L.',
      awardeeTaxId: 'B22222222',
      awardAmountEur: 14500,
      finalAmountEur: null,
      overrunPct: null,
      offersReceived: null,
      modificationsCount: 0,
    },
    {
      feedKind: 'contrato_menor',
      contractingBodyName: 'Ayuntamiento B',
      awardeeName: 'Servicios Beta S.L.',
      awardeeTaxId: 'B22222222',
      awardAmountEur: 13500,
      finalAmountEur: null,
      overrunPct: null,
      offersReceived: null,
      modificationsCount: 0,
    },
  ]);

  assert.equal(summary.totalContracts, 4);
  assert.equal(summary.modifiedContractsCount, 1);
  assert.equal(summary.avgOverrunPct, 20);
  assert.equal(summary.singleBidderCount, 1);
  assert.equal(summary.singleBidderPct, 100);
  assert.equal(summary.minorRecurrenceFlags.length, 1);
  assert.equal(summary.minorRecurrenceFlags[0].minorContractsCount, 3);
  assert.equal(summary.minorRecurrenceFlags[0].totalMinorAmountEur, 42000);
  assert.ok(summary.hhiConcentration > 5000);
});
