import { db, ingestionRuns, legalActs } from '@rastropublico/db';
import { eq } from 'drizzle-orm';

export interface ParsedBoeAct {
  boeId: string;
  title: string;
  department: string | null;
  rank: string;
  sectionCode: string;
  sectionName: string;
  epigraph: string | null;
  policyArea: string;
  publishedAt: Date;
  sourceUrl: string;
  pdfUrl: string | null;
  xmlUrl: string | null;
  isRelevant: boolean;
  rawMetadata: Record<string, unknown>;
}

export interface IngestBoeOptions {
  date?: string;
  from?: string;
  to?: string;
  days?: number;
  sections?: string[];
}

function asArray<T>(val: T | T[] | null | undefined): T[] {
  if (val === null || val === undefined) return [];
  return Array.isArray(val) ? val : [val];
}

function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');
}

export function extractLegalRank(title: string): string {
  const trimmed = title.trim();
  const patterns: Array<[RegExp, string]> = [
    [/^Ley\s+Orgánica\b/i, 'Ley Orgánica'],
    [/^Real\s+Decreto-ley\b/i, 'Real Decreto-ley'],
    [/^Real\s+Decreto\s+Legislativo\b/i, 'Real Decreto Legislativo'],
    [/^Ley\b/i, 'Ley'],
    [/^Real\s+Decreto\b/i, 'Real Decreto'],
    [/^Orden\b/i, 'Orden'],
    [/^Resolución\b/i, 'Resolución'],
    [/^Acuerdo\b/i, 'Acuerdo'],
    [/^Sentencia\b/i, 'Sentencia'],
    [/^Auto\b/i, 'Auto'],
    [/^Circular\b/i, 'Circular'],
    [/^Instrucción\b/i, 'Instrucción'],
    [/^Corrección\s+de\s+errores\b/i, 'Corrección de errores'],
    [/^(?:Convenio|Tratado|Protocolo|Enmienda|Instrumento)\b/i, 'Tratado / Convenio'],
  ];
  for (const [regex, label] of patterns) {
    if (regex.test(trimmed)) return label;
  }
  return 'Disposición';
}

export function classifyBoePolicyArea(
  department: string | null,
  epigraph: string | null,
  title: string,
): string {
  const text = normalizeForMatch(`${epigraph ?? ''} ${title}`);
  const dep = normalizeForMatch(department ?? '');

  // Primero señales específicas en título/epígrafe
  const keywordRules: Array<[RegExp, string]> = [
    [/\b(vivienda|alquiler|arrendamiento|urbanismo|suelo residencial|desahucio|rehabilitacion residencial)\b/, 'vivienda'],
    [/\b(irpf|iva|impuesto|tributari|hacienda|presupuestos generales|deuda publica|catastro|aduanas|aeat|fiscalidad|sucesiones)\b/, 'economia_fiscalidad'],
    [/\b(pension|seguridad social|salario minimo|smi|desempleo|contrato de trabajo|convenio colectivo|jornada laboral|empleo|sepe|autonomos)\b/, 'empleo_pensiones'],
    [/\b(sanidad|sanitari|hospital|medicamento|farmaci|salud mental|sistema nacional de salud|atencion primaria|vacun)\b/, 'sanidad'],
    [/\b(educacion|universidad|formacion profesional|becas|investigacion|ciencia|innovacion|cultura|deporte|plan de estudios|curriculo)\b/, 'educacion_ciencia'],
    [/\b(energia|electric|renovable|nuclear|hidrocarburo|cambio climatico|medio ambiente|agua|hidrografic|costas|residuos|emisiones|biodiversidad)\b/, 'energia_clima'],
    [/\b(codigo penal|juzgado|tribunal|cgpj|fiscalia|judicial|justicia|anticorrupcion|ley electoral|constitucional|indulto)\b/, 'justicia_regeneracion'],
    [/\b(financiacion autonomica|comunidad autonoma|estatuto de autonomia|traspaso|competencias|ceuta|melilla|canarias|insularidad|concierto economico|comision bilateral)\b/, 'territorio_ccaa'],
    [/\b(fuerzas armadas|defensa|ejercito|policia nacional|guardia civil|seguridad ciudadana|emergencias|proteccion civil)\b/, 'seguridad_defensa'],
    [/\b(extranjeria|inmigracion|frontera|asilo|refugiado|nacionalidad|pasaporte)\b/, 'interior_migracion'],
    [/\b(union europea|asuntos exteriores|cooperacion internacional|embajada|tratado|acuerdo internacional|naciones unidas|comercio exterior)\b/, 'politica_exterior_ue'],
    [/\b(igualdad|violencia de genero|conciliacion|familia|infancia|dependencia|discapacidad|lgtbi|derechos sociales|mayores|inclusion)\b/, 'igualdad_derechos'],
    [/\b(ferroviari|cercanias|renfe|adif|carretera|autovia|puerto|aeropuerto|aena|aviacion|transporte|movilidad|trafico|dgt)\b/, 'infraestructuras_transporte'],
    [/\b(agricultura|ganaderia|pesca|pac|agrari|rural|despoblacion|regadio|forestal|alimentaci)\b/, 'agricultura_rural'],
    [/\b(industria|inteligencia artificial|telecomunicacion|ciberseguridad|digitalizacion|turismo|comercio|pyme|empresa|cnmv|banca|mercado de valores)\b/, 'digitalizacion_industria'],
    [/\b(funcion publica|administracion electronica|procedimiento administrativo|junta de contratacion|mesa de contratacion|contratacion del sector publico|organo administrativo|transparencia|subvencion|estructura organica|sede electronica)\b/, 'administracion_publica'],
  ];

  for (const [regex, area] of keywordRules) {
    if (regex.test(text)) return area;
  }

  // Respaldo por ministerio/órgano emisor
  const deptRules: Array<[RegExp, string]> = [
    [/vivienda|agenda urbana/, 'vivienda'],
    [/hacienda|economia|comercio y empresa/, 'economia_fiscalidad'],
    [/trabajo|inclusion|seguridad social/, 'empleo_pensiones'],
    [/sanidad/, 'sanidad'],
    [/educacion|ciencia|universidades|cultura|deporte/, 'educacion_ciencia'],
    [/transicion ecologica|reto demografico/, 'energia_clima'],
    [/justicia|tribunal constitucional|tribunal supremo|consejo general del poder judicial/, 'justicia_regeneracion'],
    [/politica territorial/, 'territorio_ccaa'],
    [/defensa/, 'seguridad_defensa'],
    [/interior/, 'interior_migracion'],
    [/asuntos exteriores/, 'politica_exterior_ue'],
    [/igualdad|derechos sociales|juventud|infancia/, 'igualdad_derechos'],
    [/transportes|movilidad/, 'infraestructuras_transporte'],
    [/agricultura|pesca|alimentacion/, 'agricultura_rural'],
    [/industria|turismo|transformacion digital/, 'digitalizacion_industria'],
    [/presidencia|funcion publica|cortes generales/, 'administracion_publica'],
  ];

  for (const [regex, area] of deptRules) {
    if (regex.test(dep)) return area;
  }

  return 'otros';
}

const SECTION3_NOISE_PATTERNS = [
  /\bplan de estudios\b/,
  /\btitulos? universitari/,
  /\bextravio\b/,
  /\bconvenio.*universidad\b/,
  /\bconvenio.*ayuntamiento\b/,
  /\bconvenio.*asociacion\b/,
  /\bconvenio.*fundacion\b/,
  /\bpremio nacional\b/,
  /\bcondecoracion\b/,
  /\bmedalla\b/,
  /\bhomologacion\b/,
  /\bcalendario laboral\b/,
  /\bcarta de servicios\b/,
  /\bcambio de denominacion\b/,
  /\bmesas? de contratacion\b/,
  /\bjuntas? de contratacion\b/,
];

export function isSubstantiveBoeAct(sectionCode: string, rank: string, title: string): boolean {
  const norm = normalizeForMatch(title);
  if (sectionCode === '1') {
    if (rank === 'Corrección de errores') return false;
    if (/\bmesas? de contratacion\b|\bjuntas? de contratacion\b/.test(norm)) return false;
    return true;
  }
  if (sectionCode === '3') {
    if (SECTION3_NOISE_PATTERNS.some((re) => re.test(norm))) return false;
    return (
      rank === 'Acuerdo' ||
      rank === 'Orden' ||
      rank === 'Real Decreto' ||
      /\b(plan estatal|estrategia nacional|subvencion|ayudas|programa|presupuesto|financiacion|tarifa|precio|revalorizacion|salario|ley|reforma)\b/.test(
        norm,
      )
    );
  }
  return false;
}

function parseYyyymmddToDate(yyyymmdd: string): Date {
  const y = Number(yyyymmdd.slice(0, 4));
  const m = Number(yyyymmdd.slice(4, 6));
  const d = Number(yyyymmdd.slice(6, 8));
  return new Date(Date.UTC(y, m - 1, d, 8, 0, 0));
}

export function formatDateYyyymmdd(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

export function parseBoeSummaryJson(
  payload: unknown,
  options: { sections?: string[] } = {},
): ParsedBoeAct[] {
  const allowedSections = new Set(options.sections ?? ['1', '3']);
  const root = payload as Record<string, unknown> | null;
  const sumario = (root?.data as Record<string, unknown> | undefined)?.sumario as
    | Record<string, unknown>
    | undefined;
  if (!sumario) return [];

  const metadatos = sumario.metadatos as Record<string, unknown> | undefined;
  const fechaStr =
    typeof metadatos?.fecha_publicacion === 'string'
      ? metadatos.fecha_publicacion
      : formatDateYyyymmdd(new Date());
  const publishedAt = parseYyyymmddToDate(fechaStr);

  const acts: ParsedBoeAct[] = [];
  const seenIds = new Set<string>();

  for (const diario of asArray(sumario.diario as Record<string, unknown> | Record<string, unknown>[])) {
    const numeroDiario = typeof diario.numero === 'string' ? diario.numero : null;
    for (const seccion of asArray(
      diario.seccion as Record<string, unknown> | Record<string, unknown>[],
    )) {
      const sectionCode = String(seccion.codigo ?? '').trim();
      const sectionName = String(seccion.nombre ?? '').trim();
      if (!allowedSections.has(sectionCode)) continue;

      for (const dep of asArray(
        seccion.departamento as Record<string, unknown> | Record<string, unknown>[],
      )) {
        const depName = typeof dep.nombre === 'string' ? dep.nombre.trim() : null;
        const depCode = typeof dep.codigo === 'string' ? dep.codigo.trim() : null;

        const epigrafes = [
          ...asArray(dep.epigrafe as Record<string, unknown> | Record<string, unknown>[]),
          ...asArray(
            (dep.texto as Record<string, unknown> | undefined)?.epigrafe as
              | Record<string, unknown>
              | Record<string, unknown>[],
          ),
        ];

        const pushItem = (item: Record<string, unknown>, epigraph: string | null) => {
          const boeId = typeof item.identificador === 'string' ? item.identificador.trim() : '';
          const title = typeof item.titulo === 'string' ? item.titulo.trim() : '';
          if (!boeId || !title || seenIds.has(boeId)) return;
          seenIds.add(boeId);

          const urlHtml =
            typeof item.url_html === 'string'
              ? item.url_html
              : `https://www.boe.es/diario_boe/txt.php?id=${encodeURIComponent(boeId)}`;
          const rawPdf = item.url_pdf;
          const pdfUrl =
            typeof rawPdf === 'string'
              ? rawPdf
              : rawPdf && typeof rawPdf === 'object' && typeof (rawPdf as Record<string, unknown>).texto === 'string'
                ? String((rawPdf as Record<string, unknown>).texto)
                : null;
          const xmlUrl = typeof item.url_xml === 'string' ? item.url_xml : null;

          const rank = extractLegalRank(title);
          const policyArea = classifyBoePolicyArea(depName, epigraph, title);
          const isRelevant = isSubstantiveBoeAct(sectionCode, rank, title);

          acts.push({
            boeId,
            title,
            department: depName,
            rank,
            sectionCode,
            sectionName,
            epigraph,
            policyArea,
            publishedAt,
            sourceUrl: urlHtml,
            pdfUrl,
            xmlUrl,
            isRelevant,
            rawMetadata: {
              boeNumber: numeroDiario,
              departmentCode: depCode,
              control: item.control ?? null,
              fechaPublicacion: fechaStr,
            },
          });
        };

        for (const epi of epigrafes) {
          const epiName = typeof epi.nombre === 'string' ? epi.nombre.trim() : null;
          for (const item of asArray(
            epi.item as Record<string, unknown> | Record<string, unknown>[],
          )) {
            pushItem(item, epiName);
          }
        }

        for (const item of asArray(
          dep.item as Record<string, unknown> | Record<string, unknown>[],
        )) {
          pushItem(item, null);
        }
      }
    }
  }

  return acts;
}

function buildDateList(options: IngestBoeOptions): string[] {
  const toUtcDate = (iso: string): Date => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d));
  };

  if (options.date) {
    return [formatDateYyyymmdd(toUtcDate(options.date))];
  }

  const end = options.to ? toUtcDate(options.to) : new Date();
  const endUtc = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()));

  let startUtc: Date;
  if (options.from) {
    startUtc = toUtcDate(options.from);
  } else {
    const days = Math.max(1, Math.min(60, options.days ?? 1));
    startUtc = new Date(endUtc.getTime() - (days - 1) * 86_400_000);
  }

  const dates: string[] = [];
  for (let ts = startUtc.getTime(); ts <= endUtc.getTime(); ts += 86_400_000) {
    dates.push(formatDateYyyymmdd(new Date(ts)));
  }
  return dates;
}

export async function runIngestBoe(options: IngestBoeOptions = {}): Promise<void> {
  const sections = options.sections?.length ? options.sections : ['1', '3'];
  const dates = buildDateList(options);

  const [run] = await db
    .insert(ingestionRuns)
    .values({
      jobName: 'ingest-boe',
      sourceSlug: 'boe',
      status: 'running',
    })
    .returning({ id: ingestionRuns.id });

  let processed = 0;
  let created = 0;
  let updated = 0;
  let fetchErrors = 0;

  try {
    console.log(
      `Ingiriendo BOE (fechas: ${dates[0]}..${dates[dates.length - 1]}, ${dates.length} día(s), secciones: ${sections.join(',')})`,
    );

    for (const yyyymmdd of dates) {
      const url = `https://www.boe.es/datosabiertos/api/boe/sumario/${yyyymmdd}`;
      let res: Response;
      try {
        res = await fetch(url, {
          signal: AbortSignal.timeout(20000),
          headers: {
            Accept: 'application/json',
            'User-Agent': 'RastroPublico/0.1 (Observatorio civico; ingesta BOE)',
          },
        });
      } catch (err) {
        fetchErrors += 1;
        console.warn(`  Error de red en ${yyyymmdd}: ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }

      if (res.status === 404) {
        console.log(`  ${yyyymmdd}: sin publicación (domingo/festivo)`);
        continue;
      }
      if (!res.ok) {
        fetchErrors += 1;
        console.warn(`  ${yyyymmdd}: HTTP ${res.status} ${res.statusText}`);
        continue;
      }

      const json = await res.json();
      const acts = parseBoeSummaryJson(json, { sections });
      let dayCreated = 0;
      let dayRelevant = 0;

      for (const act of acts) {
        processed += 1;
        if (act.isRelevant) dayRelevant += 1;

        const existing = await db
          .select({ id: legalActs.id })
          .from(legalActs)
          .where(eq(legalActs.boeId, act.boeId))
          .limit(1);

        if (existing.length === 0) {
          await db.insert(legalActs).values({
            boeId: act.boeId,
            title: act.title,
            department: act.department,
            rank: act.rank,
            sectionCode: act.sectionCode,
            sectionName: act.sectionName,
            epigraph: act.epigraph,
            policyArea: act.policyArea,
            publishedAt: act.publishedAt,
            sourceUrl: act.sourceUrl,
            pdfUrl: act.pdfUrl,
            xmlUrl: act.xmlUrl,
            isRelevant: act.isRelevant,
            reviewStatus: 'raw',
            rawMetadata: act.rawMetadata,
          });
          created += 1;
          dayCreated += 1;
        } else {
          await db
            .update(legalActs)
            .set({
              title: act.title,
              department: act.department,
              rank: act.rank,
              sectionCode: act.sectionCode,
              sectionName: act.sectionName,
              epigraph: act.epigraph,
              policyArea: act.policyArea,
              sourceUrl: act.sourceUrl,
              pdfUrl: act.pdfUrl,
              xmlUrl: act.xmlUrl,
              isRelevant: act.isRelevant,
              rawMetadata: act.rawMetadata,
            })
            .where(eq(legalActs.boeId, act.boeId));
          updated += 1;
        }
      }

      console.log(
        `  ${yyyymmdd}: ${acts.length} disposiciones (${dayRelevant} relevantes, ${dayCreated} nuevas)`,
      );
    }

    await db
      .update(ingestionRuns)
      .set({
        status: fetchErrors > 0 ? 'partial' : 'succeeded',
        itemsProcessed: processed,
        itemsCreated: created,
        itemsUpdated: updated,
        errorMessage: fetchErrors > 0 ? `${fetchErrors} días con error de consulta al BOE` : null,
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, run.id));

    console.log(
      `\nIngesta BOE completada: ${processed} procesadas, ${created} nuevas, ${updated} actualizadas.`,
    );
  } catch (err) {
    await db
      .update(ingestionRuns)
      .set({
        status: 'failed',
        itemsProcessed: processed,
        itemsCreated: created,
        itemsUpdated: updated,
        errorMessage: err instanceof Error ? err.message : String(err),
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, run.id));
    throw err;
  }
}
