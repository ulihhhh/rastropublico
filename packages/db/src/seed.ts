import {
  db,
  governmentTerms,
  indicatorDefinitions,
  manifestoDocuments,
  organizations,
  parliamentaryGroups,
  parties,
  pool,
  sources,
  stateShareholdings,
} from './index.js';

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
  // Agencias y medios de contexto informativo (siempre separados visual y semánticamente de las fuentes oficiales primarias)
  {
    slug: 'efe',
    name: 'Agencia EFE',
    sourceType: 'press_agency',
    baseUrl: 'https://efe.com',
    description: 'Agencia pública de noticias — cobertura contextual y teletipos de actualidad institucional.',
  },
  {
    slug: 'europa-press',
    name: 'Europa Press',
    sourceType: 'press_agency',
    baseUrl: 'https://www.europapress.es',
    description: 'Agencia privada de noticias — cobertura parlamentaria, económica e institucional.',
  },
  {
    slug: 'el-confidencial',
    name: 'El Confidencial',
    sourceType: 'media',
    baseUrl: 'https://www.elconfidencial.com',
    description: 'Medio digital español — información política, económica, empresarial y de defensa (solo metadatos y enlace).',
  },
  {
    slug: 'elpais',
    name: 'El País',
    sourceType: 'media',
    baseUrl: 'https://elpais.com',
    description: 'Diario generalista español — contexto informativo (solo metadatos y enlace).',
  },
  {
    slug: 'elmundo',
    name: 'El Mundo',
    sourceType: 'media',
    baseUrl: 'https://www.elmundo.es',
    description: 'Diario generalista español — contexto informativo (solo metadatos y enlace).',
  },
  {
    slug: 'eldiario',
    name: 'elDiario.es',
    sourceType: 'media',
    baseUrl: 'https://www.eldiario.es',
    description: 'Medio digital español — actualidad política, institucional y transparencia (solo metadatos y enlace).',
  },
  {
    slug: 'el-salto',
    name: 'El Salto',
    sourceType: 'media',
    baseUrl: 'https://www.elsaltodiario.com',
    description: 'Medio independiente español — periodismo de investigación y derechos sociales (solo metadatos y enlace).',
  },
  {
    slug: 'civio',
    name: 'Fundación Civio',
    sourceType: 'media',
    baseUrl: 'https://civio.es',
    description: 'Organización periodística de datos centrada en BOE, contratación pública y transparencia.',
  },
  {
    slug: 'newtral',
    name: 'Newtral',
    sourceType: 'media',
    baseUrl: 'https://www.newtral.es',
    description: 'Medio de verificación de datos y análisis de contratación y actividad pública.',
  },
  {
    slug: 'xataka',
    name: 'Xataka',
    sourceType: 'media',
    baseUrl: 'https://www.xataka.com',
    description: 'Medio especializado en tecnología, industria digital y soberanía tecnológica.',
  },
  {
    slug: 'infobae',
    name: 'Infobae España',
    sourceType: 'media',
    baseUrl: 'https://www.infobae.com/espana/',
    description: 'Medio digital de actualidad política y parlamentaria en España.',
  },
  // --- Fase 1.6 · Bloque 1: instituciones con comparecencias (official_primary) ---
  {
    slug: 'moncloa',
    name: 'La Moncloa — Sala de prensa y Consejo de Ministros',
    sourceType: 'official_primary',
    baseUrl: 'https://www.lamoncloa.gob.es',
    description:
      'Referencias, resúmenes y transcripciones de ruedas de prensa del Consejo de Ministros y comparecencias del Presidente y del Gobierno (RSS oficial por secciones).',
  },
  {
    slug: 'rtve',
    name: 'RTVE Noticias / Canal 24 Horas',
    sourceType: 'official_primary',
    baseUrl: 'https://www.rtve.es',
    description:
      'Servicio público audiovisual: señal íntegra de ruedas de prensa, entrevistas y comparecencias, con RSS por secciones y sin muro de pago.',
  },
  // --- Fase 1.6 · Bloque 2: salas de prensa y canales oficiales de partidos (party_official) ---
  {
    slug: 'party-pp',
    name: 'PP — Sala de prensa y canal oficial',
    sourceType: 'party_official',
    baseUrl: 'https://www.pp.es',
    description: 'Notas, discursos y vídeos oficiales del Partido Popular (web y canal de YouTube).',
  },
  {
    slug: 'party-psoe',
    name: 'PSOE — Sala de prensa y canal oficial',
    sourceType: 'party_official',
    baseUrl: 'https://www.psoe.es',
    description: 'Notas, comparecencias de la Ejecutiva y vídeos oficiales del PSOE (web, YouTube y PSOEplay).',
  },
  {
    slug: 'party-vox',
    name: 'Vox — Sala de prensa y canal oficial',
    sourceType: 'party_official',
    baseUrl: 'https://www.voxespana.es',
    description: 'Notas, ruedas de prensa tras el Comité de Acción Política y vídeos oficiales de Vox.',
  },
  {
    slug: 'party-frente-amplio',
    name: 'Frente Amplio — Sala de prensa y canal oficial',
    sourceType: 'party_official',
    baseUrl: 'https://frenteamplio.info',
    description: 'Comunicados y comparecencias oficiales de la coalición Frente Amplio.',
  },
  {
    slug: 'party-erc',
    name: 'ERC — Actualitat',
    sourceType: 'party_official',
    baseUrl: 'https://www.esquerra.cat',
    description: 'Sala de prensa de Esquerra Republicana de Catalunya (https://www.esquerra.cat/ca/noticies).',
  },
  {
    slug: 'party-eh-bildu',
    name: 'EH Bildu — Prentsa oharrak',
    sourceType: 'party_official',
    baseUrl: 'https://ehbildu.eus',
    description: 'Notas de prensa y mediateka de EH Bildu (https://ehbildu.eus/et/mediateka/prentsa-oharrak).',
  },
  {
    slug: 'party-junts',
    name: 'Junts per Catalunya — Actualitat',
    sourceType: 'party_official',
    baseUrl: 'https://junts.cat',
    description: 'Actualidad y ruedas de prensa retransmitidas por Junts per Catalunya.',
  },
  {
    slug: 'party-pnv',
    name: 'EAJ-PNV — Noticias',
    sourceType: 'party_official',
    baseUrl: 'https://www.eaj-pnv.eus',
    description: 'Noticias y comparecencias oficiales del PNV (https://www.eaj-pnv.eus/es/noticias).',
  },
  {
    slug: 'party-bng',
    name: 'BNG — Novas',
    sourceType: 'party_official',
    baseUrl: 'https://www.bng.gal',
    description: 'Novas e comparecencias oficiais do Bloque Nacionalista Galego (https://www.bng.gal/novas).',
  },
  {
    slug: 'party-compromis',
    name: 'Compromís — Notícies',
    sourceType: 'party_official',
    baseUrl: 'https://compromis.net',
    description: 'Notícies i rodes de premsa de Compromís (https://compromis.net/noticies/).',
  },
  {
    slug: 'party-adelante-andalucia',
    name: 'Adelante Andalucía — Actualidad',
    sourceType: 'party_official',
    baseUrl: 'https://adelanteandalucia.org',
    description: 'Actualidad y comparecencias de Adelante Andalucía (https://adelanteandalucia.org/actualidad/).',
  },
  {
    slug: 'party-cc',
    name: 'Coalición Canaria — Sala de prensa',
    sourceType: 'party_official',
    baseUrl: 'https://coalicioncanaria.org',
    description: 'Notas y comparecencias oficiales de Coalición Canaria.',
  },
  {
    slug: 'party-upn',
    name: 'UPN — Sala de prensa',
    sourceType: 'party_official',
    baseUrl: 'https://upn.org',
    description: 'Notas y comparecencias oficiales de Unión del Pueblo Navarro.',
  },
  // --- Fase 1.6 · Bloque 3: agencias ---
  {
    slug: 'servimedia',
    name: 'Servimedia',
    sourceType: 'press_agency',
    baseUrl: 'https://www.servimedia.es',
    description: 'Agencia de noticias que recoge cortes literales de entrevistas y comparecencias (solo metadatos y enlace).',
  },
  // --- Fase 1.6 · Bloque 4: radios, televisiones y prensa complementaria (media) ---
  {
    slug: 'cadena-ser',
    name: 'Cadena SER',
    sourceType: 'media',
    baseUrl: 'https://cadenaser.com',
    description: 'Radio generalista — entrevistas políticas (solo metadatos y enlace).',
  },
  {
    slug: 'onda-cero',
    name: 'Onda Cero',
    sourceType: 'media',
    baseUrl: 'https://www.ondacero.es',
    description: 'Radio generalista — entrevistas políticas (solo metadatos y enlace).',
  },
  {
    slug: 'cope',
    name: 'COPE',
    sourceType: 'media',
    baseUrl: 'https://www.cope.es',
    description: 'Radio generalista — entrevistas políticas (solo metadatos y enlace).',
  },
  {
    slug: 'antena3',
    name: 'Antena 3 Noticias',
    sourceType: 'media',
    baseUrl: 'https://www.antena3.com',
    description: 'Televisión generalista — entrevistas y desayunos informativos (solo metadatos y enlace).',
  },
  {
    slug: 'lasexta',
    name: 'laSexta',
    sourceType: 'media',
    baseUrl: 'https://www.lasexta.com',
    description: 'Televisión generalista — entrevistas y tertulias políticas (solo metadatos y enlace).',
  },
  {
    slug: 'eitb',
    name: 'EITB',
    sourceType: 'media',
    baseUrl: 'https://www.eitb.eus',
    description: 'Radiotelevisión pública vasca — cobertura territorial (solo metadatos y enlace).',
  },
  {
    slug: '3cat',
    name: 'TV3 / 3Cat',
    sourceType: 'media',
    baseUrl: 'https://www.3cat.cat',
    description: 'Radiotelevisión pública catalana — cobertura territorial (solo metadatos y enlace).',
  },
  {
    slug: 'canal-sur',
    name: 'Canal Sur',
    sourceType: 'media',
    baseUrl: 'https://www.canalsur.es',
    description: 'Radiotelevisión pública andaluza — cobertura territorial (solo metadatos y enlace).',
  },
  {
    slug: 'rtvc',
    name: 'RTVC (Televisión Canaria)',
    sourceType: 'media',
    baseUrl: 'https://www.rtvc.es',
    description: 'Radiotelevisión pública canaria — cobertura territorial (solo metadatos y enlace).',
  },
  {
    slug: 'la-vanguardia',
    name: 'La Vanguardia',
    sourceType: 'media',
    baseUrl: 'https://www.lavanguardia.com',
    description: 'Diario generalista — contraste cruzado (solo metadatos y enlace).',
  },
  {
    slug: 'abc',
    name: 'ABC',
    sourceType: 'media',
    baseUrl: 'https://www.abc.es',
    description: 'Diario generalista — contraste cruzado (solo metadatos y enlace).',
  },
  {
    slug: 'el-espanol',
    name: 'El Español',
    sourceType: 'media',
    baseUrl: 'https://www.elespanol.com',
    description: 'Diario digital — contraste cruzado (solo metadatos y enlace).',
  },
  {
    slug: '20minutos',
    name: '20minutos',
    sourceType: 'media',
    baseUrl: 'https://www.20minutos.es',
    description: 'Diario digital — contraste cruzado (solo metadatos y enlace).',
  },
  {
    slug: 'publico',
    name: 'Público',
    sourceType: 'media',
    baseUrl: 'https://www.publico.es',
    description: 'Diario digital — contraste cruzado (solo metadatos y enlace).',
  },
  // --- Fase 1.7: fuentes estadísticas y métricas técnicas del país ---
  {
    slug: 'ine',
    name: 'Instituto Nacional de Estadística (INE)',
    sourceType: 'official_primary',
    baseUrl: 'https://www.ine.es',
    description:
      'API JSON oficial Tempus3 (servicios.ine.es/wstempus): EPA (tasa de paro), Contabilidad Nacional Trimestral (PIB), IPC e Índice de Precios de Vivienda (IPV).',
  },
  {
    slug: 'seguridad-social',
    name: 'Seguridad Social — TGSS (Ministerio de Inclusión)',
    sourceType: 'official_primary',
    baseUrl: 'https://www.seg-social.es',
    description:
      'Estadísticas oficiales mensuales de afiliación media de cotizantes a la Seguridad Social.',
  },
  {
    slug: 'mivau',
    name: 'Ministerio de Vivienda y Agenda Urbana (MIVAU)',
    sourceType: 'official_primary',
    baseUrl: 'https://www.mivau.gob.es',
    description:
      'Observatorio de Vivienda y Suelo: Estadística trimestral del Valor Tasado de la Vivienda Libre (€/m²).',
  },
  {
    slug: 'eurostat',
    name: 'Eurostat (Oficina Estadística de la UE)',
    sourceType: 'official_primary',
    baseUrl: 'https://ec.europa.eu/eurostat',
    description:
      'API JSON oficial de series armonizadas SEC 2010: presión fiscal (% PIB, gov_10a_taxag) y déficit público (% PIB, gov_10dd_edpt1).',
  },
  {
    slug: 'bce',
    name: 'Banco Central Europeo (BCE — Data Portal)',
    sourceType: 'official_primary',
    baseUrl: 'https://data.ecb.europa.eu',
    description:
      'API oficial de rendimientos de deuda soberana a 10 años (IRS España vs Alemania) para el cálculo de la prima de riesgo.',
  },
  {
    slug: 'rtve-audiencias',
    name: 'RTVE Prensa / Kantar-Barlovento / CNMC (Audiencias TV)',
    sourceType: 'institutional_audit',
    baseUrl: 'https://www.rtve.es/rtve/',
    description:
      'Métrica mensual de cuota de pantalla de RTVE (La 1 / Grupo RTVE) publicada en notas oficiales de RTVE Prensa e informes públicos Kantar/Barlovento y Panel CNMC.',
  },
] as const;

// Escrutinio del 29-N de 2026 consolidado tras el recuento del voto CERA (4–5 dic 2026).
// Cambio confirmado por CERA: A Coruña pasa de BNG a PSOE (PSOE 116 → 117, BNG 3 → 2).
// Nota: las cifras exactas de votos/porcentaje corresponden al escrutinio provisional del 29-N
// hasta la publicación de los totales consolidados por la JEC en el BOE.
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
    electionDataStatus: 'definitivo',
    electionDataNotes:
      'Escaños consolidados tras voto CERA (132 propios + 2 de la coalición UPN-PP en Navarra = 134). Votos provisionales 29-N pendientes de proclamación oficial en el BOE.',
  },
  {
    slug: 'psoe',
    shortName: 'PSOE',
    fullName: 'Partido Socialista Obrero Español',
    colorHex: '#EF1C27',
    scope: 'statewide',
    territory: 'España',
    seatsCongress29n: 117,
    votes29n: 8168941,
    voteSharePct29n: '28.87',
    websiteUrl: 'https://www.psoe.es',
    electionDataStatus: 'definitivo',
    electionDataNotes:
      'Escaños consolidados tras voto CERA: +1 escaño respecto al 29-N (116 → 117) al arrebatar al BNG el último diputado por A Coruña (4.635 votos CERA frente a 1.580). Votos totales pendientes de proclamación oficial en el BOE.',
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
    electionDataStatus: 'definitivo',
    electionDataNotes:
      'Escaños consolidados tras voto CERA (sin cambios respecto al 29-N). Votos totales pendientes de proclamación oficial en el BOE.',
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
    electionDataStatus: 'definitivo',
    electionDataNotes:
      'Escaños consolidados tras voto CERA (sin cambios respecto al 29-N). Votos totales pendientes de proclamación oficial en el BOE.',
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
    electionDataStatus: 'definitivo',
    electionDataNotes:
      'Escaños consolidados tras voto CERA (sin cambios respecto al 29-N). Votos totales pendientes de proclamación oficial en el BOE.',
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
    electionDataStatus: 'definitivo',
    electionDataNotes:
      'Escaños consolidados tras voto CERA (sin cambios respecto al 29-N). Votos totales pendientes de proclamación oficial en el BOE.',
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
    electionDataStatus: 'definitivo',
    electionDataNotes:
      'Escaños consolidados tras voto CERA (sin cambios respecto al 29-N). Votos totales pendientes de proclamación oficial en el BOE.',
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
    electionDataStatus: 'definitivo',
    electionDataNotes:
      'Escaños consolidados tras voto CERA (sin cambios respecto al 29-N). Votos totales pendientes de proclamación oficial en el BOE.',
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
    electionDataStatus: 'definitivo',
    electionDataNotes:
      'Escaños consolidados tras voto CERA (sin cambios respecto al 29-N). Votos totales pendientes de proclamación oficial en el BOE.',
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
    electionDataStatus: 'definitivo',
    electionDataNotes:
      'Escaños consolidados tras voto CERA (sin cambios respecto al 29-N). Votos totales pendientes de proclamación oficial en el BOE.',
  },
  {
    slug: 'bng',
    shortName: 'BNG',
    fullName: 'Bloque Nacionalista Galego',
    colorHex: '#76B3DD',
    scope: 'regional',
    territory: 'Galicia',
    seatsCongress29n: 2,
    votes29n: 287072,
    voteSharePct29n: '1.01',
    websiteUrl: 'https://bng.gal',
    electionDataStatus: 'definitivo',
    electionDataNotes:
      'Escaños consolidados tras voto CERA: −1 escaño respecto al 29-N (3 → 2) al ceder al PSOE el último diputado por A Coruña. Votos totales pendientes de proclamación oficial en el BOE.',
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
    electionDataStatus: 'definitivo',
    electionDataNotes:
      'Escaños consolidados tras voto CERA (sin cambios respecto al 29-N). Votos totales pendientes de proclamación oficial en el BOE.',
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
    electionDataStatus: 'definitivo',
    electionDataNotes:
      'Escaños obtenidos en coalición UPN-PP en Navarra consolidados tras voto CERA (sin cambios respecto al 29-N). Votos totales pendientes de proclamación oficial en el BOE.',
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

const INDICATOR_DEFINITIONS_SEED = [
  {
    slug: 'tasa-paro-epa',
    name: 'Tasa de paro (EPA)',
    shortName: 'Tasa de paro',
    category: 'empleo',
    unit: '%',
    frequency: 'quarterly',
    polarity: 'lower_better',
    sourceSlug: 'ine',
    sourceSeriesCode: 'EPA453100',
    methodologyNote:
      'Porcentaje de población parada sobre la población activa (Encuesta de Población Activa del INE, serie nacional ambos sexos, 16 y más años).',
    isIndustryMetric: false,
    displayOrder: 10,
  },
  {
    slug: 'cotizantes-ss',
    name: 'Cotizantes a la Seguridad Social (afiliación media)',
    shortName: 'Cotizantes SS',
    category: 'empleo',
    unit: 'millones',
    frequency: 'monthly',
    polarity: 'higher_better',
    sourceSlug: 'seguridad-social',
    sourceSeriesCode: 'TGSS_AFILIACION_MEDIA',
    methodologyNote:
      'Número medio mensual de afiliados en alta laboral en el conjunto del sistema de la Seguridad Social (millones de personas, serie original TGSS).',
    isIndustryMetric: false,
    displayOrder: 20,
  },
  {
    slug: 'pib-interanual',
    name: 'Crecimiento del PIB interanual (volumen)',
    shortName: 'PIB interanual',
    category: 'macro',
    unit: '%',
    frequency: 'quarterly',
    polarity: 'higher_better',
    sourceSlug: 'ine',
    sourceSeriesCode: 'namq_10_gdp:CLV_PCH_SM:SCA:B1GQ:ES',
    methodologyNote:
      'Tasa de variación interanual del Producto Interior Bruto a precios de mercado en volumen encadenado, datos corregidos de efectos estacionales y de calendario (INE CNTR).',
    isIndustryMetric: false,
    displayOrder: 30,
  },
  {
    slug: 'ipc-general',
    name: 'IPC — Inflación interanual (índice general)',
    shortName: 'IPC interanual',
    category: 'precios_vivienda',
    unit: '%',
    frequency: 'monthly',
    polarity: 'lower_better',
    sourceSlug: 'ine',
    sourceSeriesCode: 'IPC251856',
    methodologyNote:
      'Variación anual del Índice de Precios de Consumo general en España (INE, API Tempus3).',
    isIndustryMetric: false,
    displayOrder: 40,
  },
  {
    slug: 'deficit-publico',
    name: 'Déficit / Superávit público (% PIB, SEC 2010)',
    shortName: 'Déficit público',
    category: 'fiscal',
    unit: '% PIB',
    frequency: 'annual',
    polarity: 'higher_better',
    sourceSlug: 'eurostat',
    sourceSeriesCode: 'gov_10dd_edpt1:B9:S13:PC_GDP:ES',
    methodologyNote:
      'Capacidad (+) o necesidad (-) de financiación del conjunto de las Administraciones Públicas (S.13) en porcentaje del PIB según metodología SEC 2010 (Eurostat / IGAE).',
    isIndustryMetric: false,
    displayOrder: 50,
  },
  {
    slug: 'presion-fiscal',
    name: 'Presión fiscal (% PIB, impuestos y cotizaciones)',
    shortName: 'Presión fiscal',
    category: 'fiscal',
    unit: '% PIB',
    frequency: 'annual',
    polarity: 'neutral',
    sourceSlug: 'eurostat',
    sourceSeriesCode: 'gov_10a_taxag:D2_D5_D91_D61_M_D995:S13:PC_GDP:ES',
    methodologyNote:
      'Total de ingresos por impuestos y cotizaciones sociales efectivas en porcentaje del PIB (Eurostat gov_10a_taxag / IGAE).',
    isIndustryMetric: false,
    displayOrder: 60,
  },
  {
    slug: 'prima-riesgo',
    name: 'Prima de riesgo (diferencial bono España 10a vs Alemania 10a)',
    shortName: 'Prima de riesgo',
    category: 'macro',
    unit: 'pb',
    frequency: 'monthly',
    polarity: 'lower_better',
    sourceSlug: 'bce',
    sourceSeriesCode: 'irt_lt_mcby_m:ES-DE',
    methodologyNote:
      'Diferencial en puntos básicos (100 pb = 1 punto porcentual) entre el rendimiento medio mensual del bono soberano español a 10 años y el Bund alemán a 10 años (BCE Data Portal / Banco de España).',
    isIndustryMetric: false,
    displayOrder: 70,
  },
  {
    slug: 'precio-vivienda-m2',
    name: 'Precio medio del m² de vivienda libre (valor tasado)',
    shortName: 'Vivienda (€/m²)',
    category: 'precios_vivienda',
    unit: '€/m²',
    frequency: 'quarterly',
    polarity: 'lower_better',
    sourceSlug: 'mivau',
    sourceSeriesCode: 'MIVAU_VALOR_TASADO_LIBRE_ES',
    methodologyNote:
      'Valor tasado medio trimestral del metro cuadrado de vivienda libre en España (Ministerio de Vivienda y Agenda Urbana — Observatorio de Vivienda y Suelo / datos.gob.es).',
    isIndustryMetric: false,
    displayOrder: 80,
  },
  {
    slug: 'audiencia-rtve',
    name: 'Audiencia media de RTVE (cuota mensual La 1)',
    shortName: 'Audiencia RTVE',
    category: 'medios_publicos',
    unit: '% share',
    frequency: 'monthly',
    polarity: 'neutral',
    sourceSlug: 'rtve-audiencias',
    sourceSeriesCode: 'RTVE_LA1_SHARE_MENSUAL',
    methodologyNote:
      'Métrica de audiencia televisiva (no estadística oficial INE/IGAE): cuota media mensual de pantalla de La 1 según notas oficiales de RTVE Prensa e informes públicos Kantar Media / Barlovento Comunicación.',
    isIndustryMetric: true,
    displayOrder: 90,
  },
  // Fase 4: Cuentas públicas detalladas (IGAE / BdE / Eurostat)
  {
    slug: 'deuda-publica-pde',
    name: 'Deuda pública PDE (% PIB)',
    shortName: 'Deuda pública',
    category: 'fiscal',
    unit: '% PIB',
    frequency: 'annual',
    polarity: 'lower_better',
    sourceSlug: 'bde',
    sourceSeriesCode: 'gov_10dd_edpt1:GD:S13:PC_GDP:ES',
    methodologyNote:
      'Deuda bruta consolidada de las Administraciones Públicas según el Protocolo de Déficit Excesivo (PDE / SEC 2010), publicada por Banco de España y Eurostat.',
    isIndustryMetric: false,
    displayOrder: 52,
  },
  {
    slug: 'gasto-publico-pib',
    name: 'Gasto público total AA.PP. (% PIB)',
    shortName: 'Gasto público',
    category: 'fiscal',
    unit: '% PIB',
    frequency: 'annual',
    polarity: 'neutral',
    sourceSlug: 'igae-invente',
    sourceSeriesCode: 'gov_10a_main:TE:S13:PC_GDP:ES',
    methodologyNote:
      'Gasto total consolidado del sector Administraciones Públicas (S.13) en porcentaje del PIB según contabilidad nacional SEC 2010 (IGAE / Eurostat).',
    isIndustryMetric: false,
    displayOrder: 54,
  },
  {
    slug: 'ingresos-publicos-pib',
    name: 'Ingresos públicos totales AA.PP. (% PIB)',
    shortName: 'Ingresos públicos',
    category: 'fiscal',
    unit: '% PIB',
    frequency: 'annual',
    polarity: 'neutral',
    sourceSlug: 'igae-invente',
    sourceSeriesCode: 'gov_10a_main:TR:S13:PC_GDP:ES',
    methodologyNote:
      'Ingresos totales consolidados del sector Administraciones Públicas (S.13) en porcentaje del PIB según contabilidad nacional SEC 2010 (IGAE / Eurostat).',
    isIndustryMetric: false,
    displayOrder: 56,
  },
  // Fase 5: Series de opinión y coyuntura del CIS
  {
    slug: 'cis-situacion-politica',
    name: 'CIS — Valoración buena/muy buena de la situación política',
    shortName: 'CIS Situación política',
    category: 'opinion_cis',
    unit: '% encuestados',
    frequency: 'monthly',
    polarity: 'higher_better',
    sourceSlug: 'cis',
    sourceSeriesCode: 'CIS_BAROMETRO_SIT_POLITICA',
    methodologyNote:
      'Porcentaje de personas encuestadas que califican la situación política general de España como buena o muy buena en el Barómetro mensual del CIS.',
    isIndustryMetric: false,
    displayOrder: 110,
  },
  {
    slug: 'cis-situacion-economica',
    name: 'CIS — Valoración buena/muy buena de la situación económica',
    shortName: 'CIS Situación económica',
    category: 'opinion_cis',
    unit: '% encuestados',
    frequency: 'monthly',
    polarity: 'higher_better',
    sourceSlug: 'cis',
    sourceSeriesCode: 'CIS_BAROMETRO_SIT_ECONOMICA',
    methodologyNote:
      'Porcentaje de personas encuestadas que califican la situación económica general de España como buena o muy buena en el Barómetro mensual del CIS.',
    isIndustryMetric: false,
    displayOrder: 112,
  },
  {
    slug: 'cis-modelo-autonomico',
    name: 'CIS — Preferencia por mantener el Estado de las Autonomías actual',
    shortName: 'CIS Estado Autonomías',
    category: 'opinion_cis',
    unit: '% encuestados',
    frequency: 'quarterly',
    polarity: 'neutral',
    sourceSlug: 'cis',
    sourceSeriesCode: 'CIS_MODELO_TERRITORIAL_ACTUAL',
    methodologyNote:
      'Porcentaje de ciudadanía favorable a un Estado con comunidades autónomas como en la actualidad (Barómetros del Centro de Investigaciones Sociológicas).',
    isIndustryMetric: false,
    displayOrder: 114,
  },
] as const;

async function main() {
  console.log('Sembrando fuentes oficiales...');
  const sourceIdBySlug = new Map<string, number>();
  for (const src of OFFICIAL_SOURCES) {
    const [row] = await db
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
      })
      .returning({ id: sources.id, slug: sources.slug });
    sourceIdBySlug.set(row.slug, row.id);
  }

  console.log('Sembrando partidos (escrutinio 29-N 2026 con voto CERA)...');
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
          electionDataStatus: party.electionDataStatus,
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

  console.log('Sembrando definiciones de indicadores del país (Fase 1.7)...');
  for (const ind of INDICATOR_DEFINITIONS_SEED) {
    const sourceId = sourceIdBySlug.get(ind.sourceSlug) ?? null;
    await db
      .insert(indicatorDefinitions)
      .values({
        slug: ind.slug,
        name: ind.name,
        shortName: ind.shortName,
        category: ind.category,
        unit: ind.unit,
        frequency: ind.frequency,
        polarity: ind.polarity,
        sourceId,
        sourceSeriesCode: ind.sourceSeriesCode,
        methodologyNote: ind.methodologyNote,
        isIndustryMetric: ind.isIndustryMetric,
        displayOrder: ind.displayOrder,
      })
      .onConflictDoUpdate({
        target: indicatorDefinitions.slug,
        set: {
          name: ind.name,
          shortName: ind.shortName,
          category: ind.category,
          unit: ind.unit,
          frequency: ind.frequency,
          polarity: ind.polarity,
          sourceId,
          sourceSeriesCode: ind.sourceSeriesCode,
          methodologyNote: ind.methodologyNote,
          isIndustryMetric: ind.isIndustryMetric,
          displayOrder: ind.displayOrder,
          updatedAt: new Date(),
        },
      });
  }

  console.log('Sembrando grupos parlamentarios (Congreso y Senado — XV Legislatura)...');
  const PARLIAMENTARY_GROUPS_SEED = [
    // Congreso de los Diputados — XV Legislatura
    {
      chamber: 'congreso',
      legislature: 'XV',
      code: 'GP',
      name: 'Grupo Parlamentario Popular en el Congreso',
      shortName: 'Popular',
      partySlug: 'pp',
      memberPartySlugs: ['pp'],
      seatCount: 137,
    },
    {
      chamber: 'congreso',
      legislature: 'XV',
      code: 'GS',
      name: 'Grupo Parlamentario Socialista',
      shortName: 'Socialista',
      partySlug: 'psoe',
      memberPartySlugs: ['psoe'],
      seatCount: 121,
    },
    {
      chamber: 'congreso',
      legislature: 'XV',
      code: 'GVOX',
      name: 'Grupo Parlamentario VOX',
      shortName: 'VOX',
      partySlug: 'vox',
      memberPartySlugs: ['vox'],
      seatCount: 33,
    },
    {
      chamber: 'congreso',
      legislature: 'XV',
      code: 'GSUMAR',
      name: 'Grupo Parlamentario Plurinacional SUMAR',
      shortName: 'Sumar',
      partySlug: 'frente-amplio',
      memberPartySlugs: ['frente-amplio', 'compromis'],
      seatCount: 27,
    },
    {
      chamber: 'congreso',
      legislature: 'XV',
      code: 'GR',
      name: 'Grupo Parlamentario Republicano',
      shortName: 'Republicano (ERC)',
      partySlug: 'erc',
      memberPartySlugs: ['erc'],
      seatCount: 7,
    },
    {
      chamber: 'congreso',
      legislature: 'XV',
      code: 'GJxCAT',
      name: 'Grupo Parlamentario Junts per Catalunya',
      shortName: 'Junts',
      partySlug: 'junts',
      memberPartySlugs: ['junts'],
      seatCount: 7,
    },
    {
      chamber: 'congreso',
      legislature: 'XV',
      code: 'GEH Bildu',
      name: 'Grupo Parlamentario Euskal Herria Bildu',
      shortName: 'EH Bildu',
      partySlug: 'eh-bildu',
      memberPartySlugs: ['eh-bildu'],
      seatCount: 6,
    },
    {
      chamber: 'congreso',
      legislature: 'XV',
      code: 'GV (EAJ-PNV)',
      name: 'Grupo Parlamentario Vasco (EAJ-PNV)',
      shortName: 'Vasco (PNV)',
      partySlug: 'pnv',
      memberPartySlugs: ['pnv'],
      seatCount: 5,
    },
    {
      chamber: 'congreso',
      legislature: 'XV',
      code: 'GMx',
      name: 'Grupo Parlamentario Mixto',
      shortName: 'Mixto',
      partySlug: null,
      memberPartySlugs: ['bng', 'coalicion-canaria', 'upn-pp'],
      seatCount: 7,
    },
    // Senado — XV Legislatura
    {
      chamber: 'senado',
      legislature: 'XV',
      code: 'GPP',
      name: 'Grupo Parlamentario Popular en el Senado',
      shortName: 'Popular (Senado)',
      partySlug: 'pp',
      memberPartySlugs: ['pp'],
      seatCount: 144,
    },
    {
      chamber: 'senado',
      legislature: 'XV',
      code: 'GPS',
      name: 'Grupo Parlamentario Socialista',
      shortName: 'Socialista (Senado)',
      partySlug: 'psoe',
      memberPartySlugs: ['psoe'],
      seatCount: 89,
    },
    {
      chamber: 'senado',
      legislature: 'XV',
      code: 'GPERB',
      name: 'Grupo Parlamentario Izquierdas por la Independencia (Esquerra Republicana-Euskal Herria Bildu)',
      shortName: 'ERC-EH Bildu (Senado)',
      partySlug: 'erc',
      memberPartySlugs: ['erc', 'eh-bildu'],
      seatCount: 9,
    },
    {
      chamber: 'senado',
      legislature: 'XV',
      code: 'GPPLU',
      name: 'Grupo Parlamentario Plural en el Senado',
      shortName: 'Plural (Senado)',
      partySlug: 'junts',
      memberPartySlugs: ['junts', 'coalicion-canaria', 'bng'],
      seatCount: 6,
    },
    {
      chamber: 'senado',
      legislature: 'XV',
      code: 'GPV',
      name: 'Grupo Parlamentario Vasco en el Senado (EAJ-PNV)',
      shortName: 'Vasco (Senado)',
      partySlug: 'pnv',
      memberPartySlugs: ['pnv'],
      seatCount: 5,
    },
    {
      chamber: 'senado',
      legislature: 'XV',
      code: 'GPIC',
      name: 'Grupo Parlamentario Izquierda Confederal',
      shortName: 'Izquierda Confederal',
      partySlug: 'compromis',
      memberPartySlugs: ['compromis', 'frente-amplio'],
      seatCount: 6,
    },
    {
      chamber: 'senado',
      legislature: 'XV',
      code: 'GPMX',
      name: 'Grupo Parlamentario Mixto',
      shortName: 'Mixto (Senado)',
      partySlug: null,
      memberPartySlugs: ['vox', 'upn-pp'],
      seatCount: 6,
    },
  ];

  for (const grp of PARLIAMENTARY_GROUPS_SEED) {
    const partyId = grp.partySlug ? (partyIdBySlug.get(grp.partySlug) ?? null) : null;
    await db
      .insert(parliamentaryGroups)
      .values({
        chamber: grp.chamber,
        legislature: grp.legislature,
        code: grp.code,
        name: grp.name,
        shortName: grp.shortName,
        partyId,
        memberPartySlugs: grp.memberPartySlugs,
        seatCount: grp.seatCount,
      })
      .onConflictDoUpdate({
        target: [
          parliamentaryGroups.chamber,
          parliamentaryGroups.legislature,
          parliamentaryGroups.code,
        ],
        set: {
          name: grp.name,
          shortName: grp.shortName,
          partyId,
          memberPartySlugs: grp.memberPartySlugs,
          seatCount: grp.seatCount,
          updatedAt: new Date(),
        },
      });
  }

  console.log('Sembrando mapa de participaciones estatales (SEPI / FROB / ENAIRE / IBEX 35 — Fase 4)...');
  const STRATEGIC_COMPANIES_SEED = [
    {
      slug: 'telefonica-sa',
      name: 'Telefónica, S.A.',
      taxId: 'A28015865',
      bmeTicker: 'TEF',
      orgType: 'company',
      isIbex35: true,
      isStateOwned: false,
      holderName: 'SEPI',
      holderSlug: 'sepi',
      ownershipPct: '10.000',
      sector: 'Telecomunicaciones y defensa',
      isMajorityControl: false,
      sourceUrl: 'https://www.sepi.es/es/participadas',
      notes: 'Participación estratégica adquirida por SEPI en 2024.',
    },
    {
      slug: 'indra-sistemas-sa',
      name: 'Indra Sistemas, S.A.',
      taxId: 'A28599033',
      bmeTicker: 'IDR',
      orgType: 'company',
      isIbex35: true,
      isStateOwned: false,
      holderName: 'SEPI',
      holderSlug: 'sepi',
      ownershipPct: '27.990',
      sector: 'Defensa, aeroespacial y tecnología',
      isMajorityControl: false,
      sourceUrl: 'https://www.sepi.es/es/participadas',
      notes: 'Primer accionista institucional vía SEPI.',
    },
    {
      slug: 'redeia-corporacion-sa',
      name: 'Redeia Corporación, S.A. (Red Eléctrica)',
      taxId: 'A78003662',
      bmeTicker: 'RED',
      orgType: 'company',
      isIbex35: true,
      isStateOwned: false,
      holderName: 'SEPI',
      holderSlug: 'sepi',
      ownershipPct: '20.000',
      sector: 'Infraestructuras eléctricas y telecomunicaciones',
      isMajorityControl: false,
      sourceUrl: 'https://www.sepi.es/es/participadas',
      notes: 'Operador del sistema eléctrico español.',
    },
    {
      slug: 'enagas-sa',
      name: 'Enagás, S.A.',
      taxId: 'A28294726',
      bmeTicker: 'ENG',
      orgType: 'company',
      isIbex35: true,
      isStateOwned: false,
      holderName: 'SEPI',
      holderSlug: 'sepi',
      ownershipPct: '5.000',
      sector: 'Infraestructuras energéticas y gas',
      isMajorityControl: false,
      sourceUrl: 'https://www.sepi.es/es/participadas',
      notes: 'Gestor técnico del sistema gasista.',
    },
    {
      slug: 'aena-sme-sa',
      name: 'Aena S.M.E., S.A.',
      taxId: 'A86212420',
      bmeTicker: 'AENA',
      orgType: 'public_company',
      isIbex35: true,
      isStateOwned: true,
      holderName: 'ENAIRE (Ministerio de Transportes)',
      holderSlug: 'enaire',
      ownershipPct: '51.000',
      sector: 'Infraestructuras aeroportuarias',
      isMajorityControl: true,
      sourceUrl: 'https://www.aena.es',
      notes: 'Sociedad mercantil estatal cotizada en el IBEX 35.',
    },
    {
      slug: 'caixabank-sa',
      name: 'CaixaBank, S.A.',
      taxId: 'A08663619',
      bmeTicker: 'CABK',
      orgType: 'company',
      isIbex35: true,
      isStateOwned: false,
      holderName: 'FROB',
      holderSlug: 'frob',
      ownershipPct: '17.300',
      sector: 'Banca y servicios financieros',
      isMajorityControl: false,
      sourceUrl: 'https://www.frob.es',
      notes: 'Participación heredada de la fusión con Bankia vía BFA-FROB.',
    },
    {
      slug: 'navantia-sa-sme',
      name: 'Navantia, S.A., S.M.E.',
      taxId: 'A84076397',
      bmeTicker: null,
      orgType: 'public_company',
      isIbex35: false,
      isStateOwned: true,
      holderName: 'SEPI',
      holderSlug: 'sepi',
      ownershipPct: '100.000',
      sector: 'Construcción naval militar y renovables marinas',
      isMajorityControl: true,
      sourceUrl: 'https://www.sepi.es/es/participadas',
      notes: '100 % capital público bajo SEPI.',
    },
    {
      slug: 'correos-sme-sa',
      name: 'Sociedad Estatal Correos y Telégrafos, S.A., S.M.E.',
      taxId: 'A83052407',
      bmeTicker: null,
      orgType: 'public_company',
      isIbex35: false,
      isStateOwned: true,
      holderName: 'SEPI',
      holderSlug: 'sepi',
      ownershipPct: '100.000',
      sector: 'Servicio postal universal y logística',
      isMajorityControl: true,
      sourceUrl: 'https://www.sepi.es/es/participadas',
      notes: '100 % capital público bajo SEPI.',
    },
    {
      slug: 'tragsa-sme-sa',
      name: 'Empresa de Transformación Agraria, S.A., S.M.E., M.P. (TRAGSA)',
      taxId: 'A28476208',
      bmeTicker: null,
      orgType: 'public_company',
      isIbex35: false,
      isStateOwned: true,
      holderName: 'SEPI',
      holderSlug: 'sepi',
      ownershipPct: '51.000',
      sector: 'Medio propio de obra pública, desarrollo rural y emergencias',
      isMajorityControl: true,
      sourceUrl: 'https://www.sepi.es/es/participadas',
      notes: 'Medio propio instrumental de las AA.PP. (resto FEGA y CC.AA.).',
    },
    {
      slug: 'ebro-foods-sa',
      name: 'Ebro Foods, S.A.',
      taxId: 'A47412333',
      bmeTicker: 'EBRO',
      orgType: 'company',
      isIbex35: false,
      isStateOwned: false,
      holderName: 'SEPI',
      holderSlug: 'sepi',
      ownershipPct: '10.360',
      sector: 'Alimentación',
      isMajorityControl: false,
      sourceUrl: 'https://www.sepi.es/es/participadas',
      notes: 'Participación minoritaria histórica de SEPI.',
    },
    {
      slug: 'airbus-se',
      name: 'Airbus SE',
      taxId: null,
      bmeTicker: 'AIR',
      orgType: 'company',
      isIbex35: false,
      isStateOwned: false,
      holderName: 'SEPI',
      holderSlug: 'sepi',
      ownershipPct: '4.120',
      sector: 'Aeroespacial y defensa europea',
      isMajorityControl: false,
      sourceUrl: 'https://www.sepi.es/es/participadas',
      notes: 'Participación estatal española en el consorcio europeo Airbus.',
    },
  ];

  const sepiSourceId = sourceIdBySlug.get('sepi') ?? null;
  const asOfDate = new Date('2026-12-01T00:00:00Z');
  for (const co of STRATEGIC_COMPANIES_SEED) {
    const [orgRow] = await db
      .insert(organizations)
      .values({
        slug: co.slug,
        name: co.name,
        taxId: co.taxId,
        bmeTicker: co.bmeTicker,
        orgType: co.orgType,
        countryCode: 'ES',
        isIbex35: co.isIbex35,
        isStateOwned: co.isStateOwned,
      })
      .onConflictDoUpdate({
        target: organizations.slug,
        set: {
          name: co.name,
          taxId: co.taxId,
          bmeTicker: co.bmeTicker,
          orgType: co.orgType,
          isIbex35: co.isIbex35,
          isStateOwned: co.isStateOwned,
          updatedAt: new Date(),
        },
      })
      .returning({ id: organizations.id });

    if (orgRow) {
      await db
        .insert(stateShareholdings)
        .values({
          organizationId: orgRow.id,
          holderName: co.holderName,
          holderSlug: co.holderSlug,
          ownershipPct: co.ownershipPct,
          sector: co.sector,
          isMajorityControl: co.isMajorityControl,
          isStrategic: true,
          asOfDate,
          sourceId: sepiSourceId,
          sourceUrl: co.sourceUrl,
          notes: co.notes,
        })
        .onConflictDoUpdate({
          target: [stateShareholdings.organizationId, stateShareholdings.holderSlug],
          set: {
            holderName: co.holderName,
            ownershipPct: co.ownershipPct,
            sector: co.sector,
            isMajorityControl: co.isMajorityControl,
            asOfDate,
            sourceUrl: co.sourceUrl,
            notes: co.notes,
            updatedAt: new Date(),
          },
        });
    }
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
