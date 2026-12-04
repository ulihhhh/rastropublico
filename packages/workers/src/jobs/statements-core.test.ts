import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSourceHostIndex,
  classifyStatementCandidate,
  discoverFeedsInHtml,
  googleNewsFeedUrl,
  isSameEventCluster,
  mergeAdditionalSources,
  normalizeForMatch,
  parseFeed,
  parseTimedTranscript,
  resolveSourceByUrl,
  sourceTrustRank,
  tierForSourceType,
  verifyQuoteInTranscript,
  withTimestampUrl,
} from './statements-core.js';

const VTT = `WEBVTT

00:00:01.000 --> 00:00:04.000
Buenos días a todos.

00:00:04.000 --> 00:00:09.500
<c>Queremos un Gobierno estable</c> y

00:00:04.000 --> 00:00:09.500
<c>Queremos un Gobierno estable</c> y

00:01:10.250 --> 00:01:14.000
vamos a gobernar para todos los españoles.
`;

test('normalizeForMatch ignora tildes, comillas, mayúsculas y puntuación', () => {
  assert.equal(normalizeForMatch('«¡Misión cumplida!»'), 'mision cumplida');
  assert.equal(normalizeForMatch('  Gobierno,   ESTABLE. '), 'gobierno estable');
});

test('parseTimedTranscript lee VTT, limpia etiquetas y elimina repeticiones consecutivas', () => {
  const segs = parseTimedTranscript(VTT);
  assert.equal(segs.length, 3);
  assert.deepEqual(segs[1], { startSec: 4, text: 'Queremos un Gobierno estable y' });
  assert.equal(segs[2].startSec, 70);
});

test('parseTimedTranscript devuelve un único segmento sin tiempos para texto plano', () => {
  const segs = parseTimedTranscript('Texto íntegro de la comparecencia.');
  assert.deepEqual(segs, [{ startSec: null, text: 'Texto íntegro de la comparecencia.' }]);
  assert.deepEqual(parseTimedTranscript('   '), []);
});

test('verifyQuoteInTranscript marca verified y devuelve el segundo del segmento', () => {
  const segs = parseTimedTranscript(VTT);
  const res = verifyQuoteInTranscript('Gobernar para todos los españoles', segs);
  assert.equal(res.status, 'verified');
  assert.equal(res.timestampSec, 70);
});

test('verifyQuoteInTranscript detecta partial y unverified', () => {
  const segs = [
    {
      startSec: null,
      text: 'No vamos a aceptar ninguna línea roja que impida formar un gobierno estable en enero',
    },
  ];
  const partial = verifyQuoteInTranscript(
    'ninguna línea roja que impida formar un gobierno estable',
    [{ startSec: null, text: 'ninguna linea roja que, eh, impida formar un gobierno estable' }],
  );
  assert.equal(partial.status, 'partial');
  assert.equal(partial.similarity, 0.875);

  const bad = verifyQuoteInTranscript('subiremos los impuestos a todas las rentas altas', segs);
  assert.equal(bad.status, 'unverified');
  assert.equal(verifyQuoteInTranscript('corto', segs).status, 'unverified');
});

test('parseFeed lee RSS 2.0 con CDATA, fuente de Google News y fechas', () => {
  const xml = `<?xml version="1.0"?><rss><channel>
  <item>
    <title><![CDATA[Feijóo, en rueda de prensa: "gobernar para todos" - El País]]></title>
    <link>https://news.google.com/rss/articles/abc123</link>
    <pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate>
    <description>&lt;a href="x"&gt;Feijóo&lt;/a&gt; comparece &amp;amp; valora</description>
    <source url="https://elpais.com">El País</source>
  </item></channel></rss>`;
  const [item] = parseFeed(xml);
  assert.equal(item.title, 'Feijóo, en rueda de prensa: "gobernar para todos" - El País');
  assert.equal(item.publisherUrl, 'https://elpais.com');
  assert.equal(item.publisherName, 'El País');
  assert.equal(item.publishedAt?.toISOString(), '2026-12-01T10:00:00.000Z');
  assert.match(item.summary, /Feijóo comparece & valora/);
});

test('parseFeed lee Atom de YouTube', () => {
  const xml = `<feed><entry>
    <title>Rueda de prensa de Santiago Abascal</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=XYZ"/>
    <published>2026-11-30T18:00:00+00:00</published>
    <author><name>VOX España</name></author>
  </entry></feed>`;
  const [item] = parseFeed(xml);
  assert.equal(item.link, 'https://www.youtube.com/watch?v=XYZ');
  assert.equal(item.author, 'VOX España');
  assert.equal(item.publishedAt?.toISOString(), '2026-11-30T18:00:00.000Z');
});

test('discoverFeedsInHtml encuentra RSS alternate y canales de YouTube', () => {
  const html = `<head><link rel="alternate" type="application/rss+xml" title="Noticias" href="/rss/noticias.xml"></head>
  <a href="https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv">YouTube</a>`;
  const feeds = discoverFeedsInHtml(html, 'https://www.partido.es/prensa');
  assert.equal(feeds.length, 2);
  assert.equal(feeds[0].url, 'https://www.partido.es/rss/noticias.xml');
  assert.equal(feeds[0].label, 'Noticias');
  assert.equal(
    feeds[1].url,
    'https://www.youtube.com/feeds/videos.xml?channel_id=UCabcdefghijklmnopqrstuv',
  );
});

test('classifyStatementCandidate atribuye portavoz, partido y tipo de acto', () => {
  const res = classifyStatementCandidate({
    title: 'Abascal, en rueda de prensa tras el Comité de Acción Política',
    summary: 'El líder de Vox fija el método primero programa, después cargos',
  });
  assert.equal(res.isCandidate, true);
  assert.equal(res.speaker, 'Santiago Abascal');
  assert.equal(res.partySlug, 'vox');
  assert.equal(res.statementKind, 'press_conference');

  const interview = classifyStatementCandidate({ title: 'Entrevista a Ester Muñoz en Antena 3' });
  assert.equal(interview.statementKind, 'interview');
  assert.equal(interview.partySlug, 'pp');

  const noise = classifyStatementCandidate({ title: 'El Atlético gana en el último minuto' });
  assert.equal(noise.isCandidate, false);

  const noKeyword = classifyStatementCandidate({ title: 'Feijóo visita una fábrica en Zaragoza' });
  assert.equal(noKeyword.isCandidate, false);
});

test('resolveSourceByUrl resuelve dominios y subdominios y tierForSourceType separa niveles', () => {
  const index = buildSourceHostIndex([
    { id: 1, slug: 'moncloa', name: 'La Moncloa', sourceType: 'official_primary', baseUrl: 'https://www.lamoncloa.gob.es' },
    { id: 2, slug: 'elpais', name: 'El País', sourceType: 'media', baseUrl: 'https://elpais.com' },
  ]);
  assert.equal(resolveSourceByUrl(index, 'https://www.lamoncloa.gob.es/x')?.slug, 'moncloa');
  assert.equal(resolveSourceByUrl(index, 'https://feeds.elpais.com/a')?.slug, 'elpais');
  assert.equal(resolveSourceByUrl(index, 'https://otro.example/a'), null);

  assert.equal(tierForSourceType('official_primary'), 'institutional_transcript');
  assert.equal(tierForSourceType('party_official'), 'party_primary_record');
  assert.equal(tierForSourceType('press_agency'), 'press_agency_quote');
  assert.equal(tierForSourceType('media'), 'media_report');
});

test('googleNewsFeedUrl acota la ventana y withTimestampUrl solo toca YouTube', () => {
  assert.match(googleNewsFeedUrl('Feijóo rueda de prensa', 7), /when%3A7d/);
  assert.match(googleNewsFeedUrl('x', 999), /when%3A30d/);
  assert.equal(
    withTimestampUrl('https://www.youtube.com/watch?v=XYZ', 70),
    'https://www.youtube.com/watch?v=XYZ&t=70s',
  );
  assert.equal(withTimestampUrl('https://www.rtve.es/play/1', 70), 'https://www.rtve.es/play/1');
});

test('classifyStatementCandidate elige el orador que aparece primero en el titular', () => {
  const abascalFirst = classifyStatementCandidate({
    title: 'Abascal se emplaza a hablar con Feijóo y evita desvelar sus exigencias para la investidura',
  });
  assert.equal(abascalFirst.speaker, 'Santiago Abascal');
  assert.equal(abascalFirst.partySlug, 'vox');

  const rufianFirst = classifyStatementCandidate({
    title: 'Rufián acusa a Puigdemont de faltar al respeto al PSOE al plantear que se abstenga con Feijóo',
  });
  assert.equal(rufianFirst.speaker, 'Gabriel Rufián');
  assert.equal(rufianFirst.partySlug, 'erc');

  const leadingParty = classifyStatementCandidate({
    title: 'Vox prevé cerrar en diciembre las negociaciones con el PP para formar gobierno',
  });
  assert.equal(leadingParty.speaker, null);
  assert.equal(leadingParty.partySlug, 'vox');
});

test('sourceTrustRank prioriza institucional > partido > agencia > medio y URL verificada > pendiente', () => {
  assert.ok(
    sourceTrustRank('institutional_transcript', 'verified') >
      sourceTrustRank('party_primary_record', 'verified'),
  );
  assert.ok(
    sourceTrustRank('party_primary_record', 'verified') >
      sourceTrustRank('press_agency_quote', 'verified'),
  );
  assert.ok(
    sourceTrustRank('press_agency_quote', 'verified') >
      sourceTrustRank('media_report', 'verified'),
  );
  assert.ok(
    sourceTrustRank('media_report', 'verified') > sourceTrustRank('media_report', 'redirect'),
  );
  assert.ok(
    sourceTrustRank('media_report', 'redirect') > sourceTrustRank('media_report', 'pending_url'),
  );
});

test('isSameEventCluster agrupa duplicados del mismo acto y preserva desgloses temáticos distintos', () => {
  const d1 = new Date('2026-12-01T11:30:00Z');
  const d2 = new Date('2026-12-02T10:00:00Z');
  // Mismo Consejo de Ministros (La Moncloa + prensa)
  assert.equal(
    isSameEventCluster(
      { speaker: 'Elma Saiz', partyId: 2, policyArea: 'territorio_ccaa', eventDate: d1, title: 'Rueda de prensa tras el Consejo de Ministros: Elma Saiz' },
      { speaker: 'Elma Saiz', partyId: 2, policyArea: 'otros', eventDate: d1, title: 'Directo | Rueda de prensa de Elma Saiz tras la reunión del Consejo de Ministros - El País' },
    ),
    true,
  );
  // Mismo teletipo de Vox sobre diciembre sin orador
  assert.equal(
    isSameEventCluster(
      { speaker: 'Por identificar', partyId: 3, policyArea: 'otros', eventDate: d2, title: 'Vox prevé finalizar en diciembre las negociaciones con el PP para gobernar - Diario' },
      { speaker: 'Por identificar', partyId: 3, policyArea: 'otros', eventDate: d2, title: 'Vox prevé cerrar en diciembre las negociaciones con el PP para formar gobierno - Noticias' },
    ),
    true,
  );
  // Desglose temático intencional (pensiones vs impuestos en el mismo discurso) NO se fusiona
  assert.equal(
    isSameEventCluster(
      { speaker: 'Alberto Núñez Feijóo', partyId: 1, policyArea: 'empleo_pensiones', eventDate: d1, title: 'Feijóo sitúa el blindaje de las pensiones entre sus prioridades', intakeOrigin: 'search_sweep' },
      { speaker: 'Alberto Núñez Feijóo', partyId: 1, policyArea: 'economia_fiscalidad', eventDate: d1, title: 'Feijóo recuerda las líneas fiscales de su programa: IRPF e IVA', intakeOrigin: 'search_sweep' },
    ),
    false,
  );
  // Oradores distintos NO se fusionan
  assert.equal(
    isSameEventCluster(
      { speaker: 'Alberto Núñez Feijóo', partyId: 1, policyArea: 'otros', eventDate: d2, title: 'Negociación con Vox en diciembre' },
      { speaker: 'Santiago Abascal', partyId: 3, policyArea: 'otros', eventDate: d2, title: 'Negociación con PP en diciembre' },
    ),
    false,
  );
});

test('mergeAdditionalSources deduplica por URL y excluye la URL principal', () => {
  const merged = mergeAdditionalSources(
    [{ name: 'El País', url: 'https://elpais.com/a' }],
    [
      { name: 'La Moncloa', url: 'https://www.lamoncloa.gob.es/cm' },
      { name: 'El País dup', url: 'https://elpais.com/a' },
      { name: 'RTVE', url: 'https://rtve.es/b' },
    ],
    'https://www.lamoncloa.gob.es/cm',
  );
  assert.deepEqual(
    merged.map((m) => m.url),
    ['https://elpais.com/a', 'https://rtve.es/b'],
  );
});
