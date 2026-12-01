import { db, governmentTerms, manifestoDocuments, parties, pool, sources } from './index.js';

const OFFICIAL_SOURCES = [
  {
    slug: 'boe',
    name: 'Boletín Oficial del Estado (AEBOE)',
    sourceType: 'official_primary',
    baseUrl: 'https://www.boe.es/datosabiertos/',
    description: 'API oficial de sumarios diarios, legislación consolidada, nombramientos y estructura ministerial.',
  },
  {
    slug: 'congreso',
    name: 'Congreso de los Diputados — Datos Abiertos',
    sourceType: 'official_primary',
    baseUrl: 'https://www.congreso.es/es/cem/opendata',
    description: 'Iniciativas parlamentarias, enmiendas, votaciones nominales del Pleno y diarios de sesiones.',
  },
  {
    slug: 'senado',
    name: 'Senado de España',
    sourceType: 'official_primary',
    baseUrl: 'https://www.senado.es',
    description: 'Tramitación legislativa, vetos, enmiendas y repositorio de programas electorales.',
  },
  {
    slug: 'placsp',
    name: 'Plataforma de Contratación del Sector Público (PLACSP)',
    sourceType: 'official_primary',
    baseUrl: 'https://contrataciondelestado.es',
    description: 'Feeds ATOM/CODICE de licitaciones, adjudicaciones, modificados, prórrogas y contratos menores.',
  },
  {
    slug: 'bdns',
    name: 'Base de Datos Nacional de Subvenciones (SNPSAP / IGAE)',
    sourceType: 'official_primary',
    baseUrl: 'https://www.infosubvenciones.es',
    description: 'API REST oficial de convocatorias y concesiones de subvenciones y ayudas públicas.',
  },
  {
    slug: 'igae-invente',
    name: 'IGAE — INVENTE y Ejecución Presupuestaria',
    sourceType: 'official_primary',
    baseUrl: 'https://www.igae.pap.hacienda.gob.es',
    description: 'Inventario de entidades del sector público, ejecución mensual del presupuesto y déficit SEC 2010.',
  },
  {
    slug: 'aeat',
    name: 'Agencia Tributaria (AEAT)',
    sourceType: 'official_primary',
    baseUrl: 'https://sede.agenciatributaria.gob.es',
    description: 'Informes mensuales de recaudación tributaria por figura fiscal.',
  },
  {
    slug: 'bde',
    name: 'Banco de España',
    sourceType: 'official_primary',
    baseUrl: 'https://www.bde.es',
    description: 'Series oficiales de deuda pública (PDE) e indicadores financieros.',
  },
  {
    slug: 'airef',
    name: 'Autoridad Independiente de Responsabilidad Fiscal (AIReF)',
    sourceType: 'institutional_audit',
    baseUrl: 'https://www.airef.es',
    description: 'Informes independientes de sostenibilidad fiscal, gasto público y cumplimiento de reglas europeas.',
  },
  {
    slug: 'sepi',
    name: 'SEPI y Participaciones Estatales',
    sourceType: 'official_primary',
    baseUrl: 'https://www.sepi.es',
    description: 'Empresas participadas por el Estado, operaciones societarias y nombramientos en empresas públicas.',
  },
  {
    slug: 'cnmv',
    name: 'Comisión Nacional del Mercado de Valores (CNMV)',
    sourceType: 'official_primary',
    baseUrl: 'https://www.cnmv.es',
    description: 'Información privilegiada, participaciones significativas e informes de gobierno corporativo del IBEX 35.',
  },
  {
    slug: 'tribunal-cuentas',
    name: 'Tribunal de Cuentas',
    sourceType: 'institutional_audit',
    baseUrl: 'https://www.tcu.es',
    description: 'Informes de fiscalización de partidos políticos, fundaciones y contratación del sector público.',
  },
  {
    slug: 'tribunal-constitucional',
    name: 'Tribunal Constitucional',
    sourceType: 'official_primary',
    baseUrl: 'https://www.tribunalconstitucional.es',
    description: 'Recursos de inconstitucionalidad y conflictos positivos de competencias Estado ↔ CCAA.',
  },
  {
    slug: 'oci',
    name: 'Oficina de Conflictos de Intereses',
    sourceType: 'official_primary',
    baseUrl: 'https://transparencia.gob.es',
    description: 'Resoluciones de compatibilidad y autorizaciones de actividad privada de ex altos cargos.',
  },
  {
    slug: 'cis',
    name: 'Centro de Investigaciones Sociológicas (CIS)',
    sourceType: 'official_primary',
    baseUrl: 'https://www.cis.es',
    description: 'Barómetros oficiales e indicadores de opinión sobre modelo territorial y coyuntura.',
  },
] as const;

// Escrutinio provisional del 29-N de 2026 (pendiente de escrutinio general y voto CERA).
// Fuente de referencia: recuento provisional 29-N (elDiario.es / EpData / Ministerio del Interior).
const PARTIES_29N = [
  {
    slug: 'pp',
    shortName: 'PP',
    fullName: 'Partido Popular',
    colorHex: '#1D84CE',
    scope: 'statewide',
    territory: 'España',
    seatsCongress29n: 132,
    votes29n: 9203551,
    voteSharePct29n: '32.53',
    websiteUrl: 'https://www.pp.es',
    electionDataNotes: 'Escrutinio provisional 29-N (más 2 escaños de la alianza UPN-PP en Navarra). Pendiente voto CERA.',
  },
  {
    slug: 'psoe',
    shortName: 'PSOE',
    fullName: 'Partido Socialista Obrero Español',
    colorHex: '#EF1C27',
    scope: 'statewide',
    territory: 'España',
    seatsCongress29n: 116,
    votes29n: 8168941,
    voteSharePct29n: '28.87',
    websiteUrl: 'https://www.psoe.es',
    electionDataNotes: 'Escrutinio provisional 29-N. Pendiente voto CERA y escrutinio general.',
  },
  {
    slug: 'vox',
    shortName: 'Vox',
    fullName: 'Vox',
    colorHex: '#63BE21',
    scope: 'statewide',
    territory: 'España',
    seatsCongress29n: 52,
    votes29n: 4555225,
    voteSharePct29n: '16.10',
    websiteUrl: 'https://www.voxespana.es',
    electionDataNotes: 'Escrutinio provisional 29-N. Pendiente voto CERA y escrutinio general.',
  },
  {
    slug: 'erc',
    shortName: 'ERC',
    fullName: 'Esquerra Republicana de Catalunya',
    colorHex: '#FFB232',
    scope: 'regional',
    territory: 'Cataluña',
    seatsCongress29n: 11,
    votes29n: 849520,
    voteSharePct29n: '3.00',
    websiteUrl: 'https://www.esquerra.cat',
    electionDataNotes: 'Escrutinio provisional 29-N. Pendiente voto CERA.',
  },
  {
    slug: 'frente-amplio',
    shortName: 'Frente Amplio',
    fullName: 'Frente Amplio (Sumar / IU / Más Madrid / Comuns)',
    colorHex: '#E51C55',
    scope: 'statewide',
    territory: 'España',
    seatsCongress29n: 10,
    votes29n: 1434767,
    voteSharePct29n: '5.07',
    websiteUrl: 'https://frenteamplio.info',
    electionDataNotes: 'Escrutinio provisional 29-N. Pendiente voto CERA.',
  },
  {
    slug: 'eh-bildu',
    shortName: 'EH Bildu',
    fullName: 'Euskal Herria Bildu',
    colorHex: '#00AC8C',
    scope: 'regional',
    territory: 'País Vasco / Navarra',
    seatsCongress29n: 7,
    votes29n: 514281,
    voteSharePct29n: '1.81',
    websiteUrl: 'https://ehbildu.eus',
    electionDataNotes: 'Escrutinio provisional 29-N. Pendiente voto CERA.',
  },
  {
    slug: 'junts',
    shortName: 'Junts',
    fullName: 'Junts per Catalunya',
    colorHex: '#00C3B2',
    scope: 'regional',
    territory: 'Cataluña',
    seatsCongress29n: 5,
    votes29n: 428895,
    voteSharePct29n: '1.51',
    websiteUrl: 'https://junts.cat',
    electionDataNotes: 'Escrutinio provisional 29-N. Pendiente voto CERA.',
  },
  {
    slug: 'adelante-andalucia',
    shortName: 'Adelante Andalucía',
    fullName: 'Adelante Andalucía',
    colorHex: '#32A852',
    scope: 'regional',
    territory: 'Andalucía',
    seatsCongress29n: 4,
    votes29n: 541427,
    voteSharePct29n: '1.91',
    websiteUrl: 'https://adelanteandalucia.org',
    electionDataNotes: 'Escrutinio provisional 29-N. Pendiente voto CERA.',
  },
  {
    slug: 'pnv',
    shortName: 'PNV',
    fullName: 'Euzko Alderdi Jeltzalea - Partido Nacionalista Vasco',
    colorHex: '#2A843B',
    scope: 'regional',
    territory: 'País Vasco',
    seatsCongress29n: 3,
    votes29n: 257067,
    voteSharePct29n: '0.90',
    websiteUrl: 'https://www.eaj-pnv.eus',
    electionDataNotes: 'Escrutinio provisional 29-N. Pendiente voto CERA.',
  },
  {
    slug: 'compromis',
    shortName: 'Compromís',
    fullName: 'Compromís - Front Valencià',
    colorHex: '#EC691E',
    scope: 'regional',
    territory: 'Comunitat Valenciana',
    seatsCongress29n: 3,
    votes29n: 395727,
    voteSharePct29n: '1.39',
    websiteUrl: 'https://compromis.net',
    electionDataNotes: 'Escrutinio provisional 29-N. Pendiente voto CERA.',
  },
  {
    slug: 'bng',
    shortName: 'BNG',
    fullName: 'Bloque Nacionalista Galego',
    colorHex: '#76B3DD',
    scope: 'regional',
    territory: 'Galicia',
    seatsCongress29n: 3,
    votes29n: 287072,
    voteSharePct29n: '1.01',
    websiteUrl: 'https://bng.gal',
    electionDataNotes: 'Escrutinio provisional 29-N. Pendiente voto CERA.',
  },
  {
    slug: 'cc',
    shortName: 'CC',
    fullName: 'Coalición Canaria',
    colorHex: '#FFD700',
    scope: 'regional',
    territory: 'Canarias',
    seatsCongress29n: 2,
    votes29n: 129066,
    voteSharePct29n: '0.45',
    websiteUrl: 'https://coalicioncanaria.org',
    electionDataNotes: 'Escrutinio provisional 29-N. Pendiente voto CERA.',
  },
  {
    slug: 'upn',
    shortName: 'UPN-PP',
    fullName: 'Unión del Pueblo Navarro (coalición UPN-PP en Navarra)',
    colorHex: '#0056A3',
    scope: 'regional',
    territory: 'Navarra',
    seatsCongress29n: 2,
    votes29n: 118540,
    voteSharePct29n: '0.41',
    websiteUrl: 'https://upn.org',
    electionDataNotes: 'Escaños obtenidos en coalición UPN-PP en Navarra (escrutinio provisional 29-N).',
  },
] as const;

const MANIFESTOS_29N = [
  {
    partySlug: 'pp',
    title: 'La Reconstrucción Nacional — Programa Electoral 29-N 2026',
    officialUrl: 'https://www.pp.es/storage/2026/11/LA-RECONSTRUCCION-NACIONAL.pdf',
    fallbackPageUrl: 'https://www.pp.es',
    notes: 'Programa de ~80+ páginas en 4 bloques (Reparar el Estado, Regenerar la democracia, Reunir a la nación, Recuperar la ambición).',
  },
  {
    partySlug: 'psoe',
    title: 'La fuerza de seguir avanzando — Programa Electoral 29-N 2026',
    officialUrl: 'https://www.psoe.es/media-content/2026/11/PROGRAMAPSOE29N26.pdf',
    fallbackPageUrl: 'https://www.psoe.es',
    notes: 'Documento PDF oficial de 114 páginas con 500 compromisos.',
  },
  {
    partySlug: 'vox',
    title: 'Es sentido común — Programa Electoral 29-N 2026',
    officialUrl: 'https://www.voxespana.es/wp-content/uploads/2026/11/Programa-completo-A5-1.pdf',
    fallbackPageUrl: 'https://www.voxespana.es/programa-electoral-de-vox',
    notes: 'Documento PDF oficial con 115 propuestas en 13 bloques temáticos.',
  },
  {
    partySlug: 'erc',
    title: 'Pel país. Per la gent. Pel futur — Programa Electoral 29-N 2026',
    officialUrl: null,
    fallbackPageUrl: 'https://www.esquerra.cat',
    notes: 'Programa electoral de ERC (~48 páginas) para las elecciones generales del 29-N.',
  },
  {
    partySlug: 'frente-amplio',
    title: 'Un programa como una casa — Programa Electoral 29-N 2026',
    officialUrl: 'https://frenteamplio.info/pdf/ProgramaFrenteAmplio.pdf',
    fallbackPageUrl: 'https://frenteamplio.info',
    notes: 'Documento PDF oficial de 151 páginas de la coalición Frente Amplio.',
  },
  {
    partySlug: 'eh-bildu',
    title: 'Posible Egin. Garantía y derechos — Programa Electoral 29-N 2026',
    officialUrl: null,
    fallbackPageUrl: 'https://posibleegin.ehbildu.eus',
    notes: 'Programa electoral de EH Bildu (~30 páginas) para las elecciones generales del 29-N.',
  },
  {
    partySlug: 'junts',
    title: 'Catalunya al centre — Programa Electoral 29-N 2026',
    officialUrl: 'https://www.tualcentre.cat/app/uploads/2026/11/PROGRAMA-ELECTORAL.pdf',
    fallbackPageUrl: 'https://tualcentre.cat',
    notes: 'Programa electoral de Junts per Catalunya (90 páginas) para las elecciones generales del 29-N.',
  },
  {
    partySlug: 'adelante-andalucia',
    title: 'Programa Electoral 29-N 2026 — Adelante Andalucía',
    officialUrl: null,
    fallbackPageUrl: 'https://adelanteandalucia.org',
    notes: 'Programa completo y síntesis de medidas de Adelante Andalucía para el 29-N.',
  },
  {
    partySlug: 'pnv',
    title: 'Euskadi zaindu. Defendemos Euskadi — Programa Electoral 29-N 2026',
    officialUrl: null,
    fallbackPageUrl: 'https://www.eaj-pnv.eus',
    notes: 'Programa electoral de EAJ-PNV (~43 páginas) para las elecciones generales del 29-N.',
  },
  {
    partySlug: 'compromis',
    title: 'Programa Electoral 29-N 2026 — Compromís - Front Valencià',
    officialUrl: null,
    fallbackPageUrl: 'https://compromis.net',
    notes: 'Programa electoral de Compromís - Front Valencià para el 29-N.',
  },
  {
    partySlug: 'bng',
    title: 'Programa Electoral 29-N 2026 — Bloque Nacionalista Galego',
    officialUrl: null,
    fallbackPageUrl: 'https://bng.gal',
    notes: 'Programa electoral del BNG para el 29-N.',
  },
  {
    partySlug: 'cc',
    title: 'Programa Electoral 29-N 2026 — Coalición Canaria',
    officialUrl: 'https://coalicioncanaria.org/wp-content/uploads/2026/11/CCA-26-Programa_Electoral-29NOV.pdf',
    fallbackPageUrl: 'https://coalicioncanaria.org',
    notes: 'Programa electoral de Coalición Canaria (23 páginas) para el 29-N.',
  },
] as const;

const GOVERNMENT_TERMS = [
  {
    slug: 'xv-legislatura-saliente',
    name: 'Gobierno saliente / en funciones (XV Legislatura)',
    legislature: 'XV',
    status: 'outgoing',
    startsAt: new Date('2023-11-17T00:00:00Z'),
    endsAt: null as Date | null,
    governingPartySlugs: ['psoe'],
    notes:
      'Gobierno en funciones hasta la toma de posesión del nuevo Ejecutivo surgido del 29-N 2026. Al producirse la investidura, fijar ends_at y abrir el tramo xvi-legislatura-29n.',
  },
] as const;

async function main() {
  console.log('Sembrando fuentes oficiales...');
  for (const src of OFFICIAL_SOURCES) {
    await db
      .insert(sources)
      .values(src)
      .onConflictDoUpdate({
        target: sources.slug,
        set: {
          name: src.name,
          sourceType: src.sourceType,
          baseUrl: src.baseUrl,
          description: src.description,
        },
      });
  }

  console.log('Sembrando partidos (escrutinio provisional 29-N 2026)...');
  const partyIdBySlug = new Map<string, number>();
  for (const party of PARTIES_29N) {
    const [row] = await db
      .insert(parties)
      .values(party)
      .onConflictDoUpdate({
        target: parties.slug,
        set: {
          shortName: party.shortName,
          fullName: party.fullName,
          colorHex: party.colorHex,
          scope: party.scope,
          territory: party.territory,
          seatsCongress29n: party.seatsCongress29n,
          votes29n: party.votes29n,
          voteSharePct29n: party.voteSharePct29n,
          websiteUrl: party.websiteUrl,
          electionDataNotes: party.electionDataNotes,
          updatedAt: new Date(),
        },
      })
      .returning({ id: parties.id, slug: parties.slug });
    partyIdBySlug.set(row.slug, row.id);
  }

  console.log('Sembrando fichas iniciales de programas electorales 29-N...');
  for (const doc of MANIFESTOS_29N) {
    const partyId = partyIdBySlug.get(doc.partySlug);
    if (!partyId) continue;
    await db
      .insert(manifestoDocuments)
      .values({
        partyId,
        electionSlug: '2026-11-29-generales',
        documentKind: 'electoral_manifesto',
        title: doc.title,
        officialUrl: doc.officialUrl,
        fallbackPageUrl: doc.fallbackPageUrl,
        notes: doc.notes,
        status: doc.officialUrl ? 'pending_download' : 'needs_manual_pdf',
      })
      .onConflictDoUpdate({
        target: [
          manifestoDocuments.partyId,
          manifestoDocuments.electionSlug,
          manifestoDocuments.documentKind,
        ],
        set: {
          title: doc.title,
          officialUrl: doc.officialUrl,
          fallbackPageUrl: doc.fallbackPageUrl,
          notes: doc.notes,
        },
      });
  }

  console.log('Sembrando mandatos de Gobierno...');
  for (const term of GOVERNMENT_TERMS) {
    await db
      .insert(governmentTerms)
      .values({
        slug: term.slug,
        name: term.name,
        legislature: term.legislature,
        status: term.status,
        startsAt: term.startsAt,
        endsAt: term.endsAt,
        governingPartySlugs: [...term.governingPartySlugs],
        notes: term.notes,
      })
      .onConflictDoUpdate({
        target: governmentTerms.slug,
        set: {
          name: term.name,
          legislature: term.legislature,
          status: term.status,
          startsAt: term.startsAt,
          governingPartySlugs: [...term.governingPartySlugs],
          notes: term.notes,
        },
      });
  }

  console.log('Seed completado correctamente.');
}

main()
  .catch((err) => {
    console.error('Error en seed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
