import fs from 'node:fs/promises';
import path from 'node:path';
import { googleNewsFeedUrl } from './statements-core.js';

// Catálogo del radar de prensa (Fase 1.6). Regla de oro: NO se inventan URLs de feeds.
//  - `STATIC_FEEDS`: solo URLs documentadas por la propia fuente (La Moncloa publica RSS por `tipo`).
//    El radar comprueba en vivo cada una y avisa si dejan de responder.
//  - `DISCOVERY_PAGES`: páginas oficiales donde `radar-press --discover` busca `rel="alternate"` RSS
//    y canales de YouTube; el resultado se guarda en data/cache/radar/feeds.discovered.json.
//  - `GOOGLE_NEWS_QUERIES`: barrido retrospectivo/descubrimiento por ventana temporal.

export interface PressFeedDef {
  id: string;
  label: string;
  kind: 'rss' | 'youtube' | 'google_news';
  url: string;
  sourceSlug?: string;
  partySlug?: string;
}

export const RADAR_CACHE_DIR = path.resolve(import.meta.dirname, '../../../../data/cache/radar');
export const DISCOVERED_FEEDS_PATH = path.join(RADAR_CACHE_DIR, 'feeds.discovered.json');

export const STATIC_FEEDS: PressFeedDef[] = [
  {
    id: 'moncloa-noticias',
    label: 'La Moncloa — Noticias destacadas (comparecencias y ruedas de prensa)',
    kind: 'rss',
    url: 'https://www.lamoncloa.gob.es/paginas/rss.aspx?tipo=1',
    sourceSlug: 'moncloa',
  },
  {
    id: 'moncloa-resumenes-cm',
    label: 'La Moncloa — Resúmenes del Consejo de Ministros',
    kind: 'rss',
    url: 'https://www.lamoncloa.gob.es/Paginas/rss.aspx?tipo=15',
    sourceSlug: 'moncloa',
  },
];

export const DISCOVERY_PAGES: Array<{ sourceSlug: string; partySlug?: string; url: string }> = [
  { sourceSlug: 'moncloa', url: 'https://www.lamoncloa.gob.es/servicios/suscripciones/paginas/index.aspx' },
  { sourceSlug: 'rtve', url: 'https://www.rtve.es/noticias/' },
  { sourceSlug: 'servimedia', url: 'https://www.servimedia.es' },
  { sourceSlug: 'party-pp', partySlug: 'pp', url: 'https://www.pp.es' },
  { sourceSlug: 'party-psoe', partySlug: 'psoe', url: 'https://www.psoe.es' },
  { sourceSlug: 'party-vox', partySlug: 'vox', url: 'https://www.voxespana.es' },
  { sourceSlug: 'party-frente-amplio', partySlug: 'frente-amplio', url: 'https://frenteamplio.info' },
  { sourceSlug: 'party-erc', partySlug: 'erc', url: 'https://www.esquerra.cat/ca/noticies' },
  { sourceSlug: 'party-eh-bildu', partySlug: 'eh-bildu', url: 'https://ehbildu.eus/et/mediateka/prentsa-oharrak' },
  { sourceSlug: 'party-junts', partySlug: 'junts', url: 'https://junts.cat/' },
  { sourceSlug: 'party-pnv', partySlug: 'pnv', url: 'https://www.eaj-pnv.eus/es/noticias' },
  { sourceSlug: 'party-bng', partySlug: 'bng', url: 'https://www.bng.gal/novas' },
  { sourceSlug: 'party-compromis', partySlug: 'compromis', url: 'https://compromis.net/noticies/' },
  { sourceSlug: 'party-adelante-andalucia', partySlug: 'adelante-andalucia', url: 'https://adelanteandalucia.org/actualidad/' },
  { sourceSlug: 'party-cc', partySlug: 'cc', url: 'https://coalicioncanaria.org' },
  { sourceSlug: 'party-upn', partySlug: 'upn', url: 'https://upn.org' },
];

export const GOOGLE_NEWS_QUERIES: Array<{ id: string; query: string; partySlug?: string }> = [
  { id: 'gn-pp-vox-negociacion', query: 'rueda de prensa negociación PP Vox investidura' },
  { id: 'gn-feijoo', query: 'Feijóo comparecencia rueda de prensa', partySlug: 'pp' },
  { id: 'gn-tellado-munoz', query: 'Tellado OR "Ester Muñoz" entrevista', partySlug: 'pp' },
  { id: 'gn-abascal', query: 'Abascal rueda de prensa', partySlug: 'vox' },
  { id: 'gn-garriga', query: 'Garriga Vox negociación programa', partySlug: 'vox' },
  { id: 'gn-psoe-gestora', query: 'Armengol gestora PSOE comparecencia', partySlug: 'psoe' },
  { id: 'gn-gobierno-funciones', query: 'Consejo de Ministros rueda de prensa Gobierno en funciones' },
  { id: 'gn-otegi-gernika', query: 'Otegi Gernika rueda de prensa', partySlug: 'eh-bildu' },
  { id: 'gn-rufian', query: 'Rufián declaraciones ERC', partySlug: 'erc' },
  { id: 'gn-colau', query: 'Colau Frente Amplio declaraciones', partySlug: 'frente-amplio' },
  { id: 'gn-junts-pnv', query: 'Nogueras Junts OR "Aitor Esteban" PNV declaraciones' },
];

export function googleNewsFeeds(days: number): PressFeedDef[] {
  return GOOGLE_NEWS_QUERIES.map((q) => ({
    id: q.id,
    label: `Google News — ${q.query}`,
    kind: 'google_news' as const,
    url: googleNewsFeedUrl(q.query, days),
    partySlug: q.partySlug,
  }));
}

export interface DiscoveredFeed {
  id: string;
  label: string;
  kind: 'rss' | 'youtube';
  url: string;
  sourceSlug: string;
  partySlug?: string;
  discoveredAt: string;
  discoveredFrom: string;
}

export async function loadDiscoveredFeeds(): Promise<DiscoveredFeed[]> {
  try {
    return JSON.parse(await fs.readFile(DISCOVERED_FEEDS_PATH, 'utf8')) as DiscoveredFeed[];
  } catch {
    return [];
  }
}

export async function saveDiscoveredFeeds(feeds: DiscoveredFeed[]): Promise<void> {
  await fs.mkdir(RADAR_CACHE_DIR, { recursive: true });
  await fs.writeFile(DISCOVERED_FEEDS_PATH, JSON.stringify(feeds, null, 2), 'utf8');
}
