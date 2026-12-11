# Plan de proyecto — Rastro Público

## 1. Visión y principios

**Rastro Público** es un observatorio cívico y base de conocimiento abierta sobre la actividad política, legislativa, presupuestaria y económica del sector público en España, tomando como línea base la legislatura iniciada tras las elecciones generales del **29-N de 2026**.

Principios no negociables del diseño:

1. **Trazabilidad primaria obligatoria:** todo dato publicado (norma, votación, contrato, subvención, indicador o compromiso) debe enlazar a una fuente oficial primaria o a un órgano fiscalizador registrado en `sources`.
2. **Archivo inmutable de documentos:** los programas electorales, pactos de investidura y acuerdos de coalición se conservan en su formato original con huella criptográfica `SHA-256` (`docs/programas/<fecha>/manifest.json`).
3. **Curación asistida por IA (*human-in-the-loop*):** la IA extrae, clasifica y sugiere vínculos con citas literales y nivel de confianza, pero **ninguna propuesta pasa a estado `published` sin revisión humana** a través de `ai_review_queue`.
4. **Independencia de proveedor de IA y coste 0 € por defecto:** la capa de extracción y análisis (`packages/workers/src/ai/`) soporta Ollama en local, endpoints OpenAI-compatible (incluido LM Studio headless `:1234/v1` o el proxy `spy.py` `:11435` de `~/Projects/llm`) y Gemini mediante variables de entorno, sin *lock-in*. Toda operación de pago o límite de tier gratuito se avisa antes de activarse.

---

## 2. Arquitectura objetivo

Monorepo TypeScript con npm workspaces:

- **`packages/db` (`@rastropublico/db`):** PostgreSQL 18 + `pgvector` (vectores de 768 dimensiones) + `unaccent` + `pg_trgm`, gestionado con Drizzle ORM.
- **`packages/workers` (`@rastropublico/workers`):** jobs CLI de descarga, archivado, extracción estructurada con Zod, embeddings y cruce semántico; cada ejecución queda auditada en `ingestion_runs`.
- **`apps/api` (`@rastropublico/api`):** API HTTP con Hono, ejecutable en Node local y desplegable en Netlify Functions v2.
- **`apps/web` (`@rastropublico/web`):** aplicación React + Vite + TypeScript con vistas públicas de consulta y bandeja interna de curación.

---

## 3. Hoja de ruta por fases

### Fase 0 — Cimientos y línea base electoral (29-N 2026) *(cierre técnico y voto CERA completados — 12/12 programas; pendiente solo investidura/pactos)*

Objetivo: disponer de la infraestructura base, el archivo verificado de programas electorales y el primer flujo completo de extracción y curación humana.

- [x] Estructura de monorepo, configuración TypeScript y despliegue base en Netlify.
- [x] Esquema inicial en PostgreSQL + Drizzle (`sources`, `parties`, `manifesto_documents`, `manifesto_commitments`, `organizations`, `legal_acts`, `ai_review_queue`, `ingestion_runs`).
- [x] Seed inicial con 15 fuentes oficiales, 13 formaciones (**350/350 escaños** provisionales del 29-N) y 12 fichas programáticas.
- [x] Worker `archive-manifestos` con descarga verificada, autodetección de enlaces PDF con filtros anti-falsos positivos, conteo de páginas (`unpdf`), `SHA-256` y `manifest.json` (6 programas archivados: PP, PSOE, Vox, Frente Amplio, Junts y Coalición Canaria).
- [x] Capa de IA agnóstica (`ollama`, `openai-compatible`, `gemini`) con salida estructurada y embeddings (compatible con modelos *thinking* como `qwen3.5`).
- [x] Worker `extract-manifesto` (`manifesto_extraction`): extracción página a página con `unpdf`, validación Zod, deduplicación, embeddings opcionales `pgvector`, inserción en `manifesto_commitments` (`draft_ai`) y volcado a `ai_review_queue`.
- [x] Endpoints autenticados de curación (`POST /api/admin/review-queue/:id/decision` con `ADMIN_API_TOKEN` opcional) + consulta filtrable de compromisos (`GET /api/commitments`).
- [x] Frontend React con 5 pestañas (*Resumen 29-N*, *Programas*, *Compromisos*, *Fuentes oficiales*, *Curación IA* interactiva con edición en línea, aprobación y rechazo).
- [x] Suite inicial de tests unitarios (`npm test` con `node:test` en `api` y `workers`).
- [x] Completar los 6 PDFs restantes (`erc`, `eh-bildu`, `adelante-andalucia`, `pnv`, `compromis`, `bng`): **12/12 programas archivados con `SHA-256` (1.109 págs.) y extraídos (5.758 compromisos totales, 99,24 % verificados literalmente en PDF; 100 % aprobados/publicados e indexados en `pgvector`)**.
- [x] Consolidar el reparto de escaños tras el recuento del voto CERA (4–5 dic 2026: PSOE `116 → 117`, BNG `3 → 2` por A Coruña; `election_data_status = 'definitivo'` en `seed.ts` y UI).
- [ ] Actualizar totales exactos de votos tras la proclamación oficial de la JEC en el BOE, actualizar `roleStatus` tras la investidura y archivar pactos de investidura/coalición.

### Fase 1 — Legislación (BOE) y seguimiento de promesas *(cierre técnico completado; pendiente solo cron en GitHub Actions cuando exista BD cloud)*

Objetivo: conectar el día a día legislativo con los compromisos archivados en Fase 0.

- [x] Worker `ingest-boe` (coste 0 €) contra la API oficial de Datos Abiertos de AEBOE hacia `legal_acts` (secciones I y III, extracción de rango normativo, clasificación temática determinista y filtro de disposiciones sustantivas).
- [x] Tabla `commitment_legal_matches` y worker `match-boe` (coste 0 €, motor léxico TF-IDF por dominio + alineación de área) que envía candidatos a `ai_review_queue` (`commitment_match`).
- [x] Tabla `government_terms` y reglas de Gobierno activo / ventanas temporales (`governance.ts`): `match-boe` solo propone cruces ejecutivos para partidos en el Gobierno en ejercicio en la fecha del BOE (salvo bandera explícita) y la pestaña **BOE** permite filtrar por mandato y rango de fechas.
- [x] Endpoints `/api/boe`, `/api/matches` y `/api/governments`, actualización transaccional de `fulfillment_status` al aprobar cruces en `/api/admin/review-queue/:id/decision`, pestaña **BOE** en el frontend y soporte de `commitment_match` en *Curación IA*.
- [x] **Verificador de citas del BOE sobre XML oficial + fallback agnóstico a LLM:**
  - Descarga y caché bajo demanda del XML oficial (`xmlUrl`) en `data/cache/boe/` con `SHA-256` guardado en `legal_acts` (`xml_sha256`, `xml_fetched_at`) y parser estructural de `<texto>` (`parseBoeXmlSections`, excluyendo `<analisis>`/`<referencias>`).
  - **Nivel 1 (determinista, coste 0 €):** localización del artículo/párrafo literal más relevante del XML frente al compromiso y verificación palabra por palabra (`verified` / `partial` / `unverified` / `not_applicable`) en `verify-boe-quotes`.
  - **Nivel 2 (fallback LLM agnóstico solo si no hay match determinista claro):** `packages/workers/src/ai/provider.ts` con `think`, `temperature` y `presencePenalty` configurables (compatible con Ollama, LM Studio `:1234/v1`, `spy.py` `:11435` y Gemini) y verificación literal obligatoria post-LLM contra el XML oficial.
  - **Baseline de referencia y benchmark local (`docs/boe/baseline-v1.json`, `docs/boe/BENCHMARKS.md`):** 23 cruces reales evaluados con Antigravity (**5/5 citas aprobadas del PSOE verificadas literalmente `sim=1`** y **18 descartes tipificados**) y job reproducible `benchmark-boe` ejecutado contra `gemma4:12b`, `qwen3.5:9b` y `granite4.2:8b` (Ronda 1 v1 + Ronda 2 v2 con normalización Zod y prompt jurídico v2). Ganador empírico para producción: **`gemma4:12b` (`--no-think`, `t=0.1`)** con **100 % citas XML verificadas**, **5/6 TP E2E** y **F1=0,889 (0 FP)** en el tramo real de Gobierno activo.
- [x] Enriquecer el cruce semántico BOE ↔ `manifesto_commitments` con embeddings `pgvector` a 768 dims (`0006_embeddings_pgvector.sql`, `embedBatch` + `dimensions: 768`, worker por lotes `embed-records`, benchmark `embeddinggemma` vs `qwen3-embedding:4b` y motor híbrido calibrado en `match-boe` con `--mode=hybrid|lexical|semantic` y `--dry-run`).
- [x] Vistas públicas ampliadas en API y Web: endpoints `/api/compare`, `/api/commitments/:id/similar` (`pgvector` HNSW) y `/api/fulfillment`, más pestañas **Comparador** (lado a lado hasta 4 partidos + matriz por áreas + propuestas afines semánticas) y **Cumplimiento** (panel agregado por partido, área y mandato con evidencia BOE verificada).
- [ ] Automatización gratuita del cron diario `ingest-boe` + `embed-records` + `match-boe` en GitHub Actions cuando exista PostgreSQL en producción.

### Fase 1.5 — Casos en seguimiento, entidades y entrada manual asistida *(implementada)*

Objetivo: cubrir decisiones políticas y zonas opacas (contratos clasificados, directrices internas, cobertura periodística plural) separando estrictamente evidencia oficial primaria y contexto de prensa, y estrenando `organizations` con anclas oficiales verificables para Fases 2 y 3.

- [x] Esquema y migración `0007_phase15_cases_and_news.sql`: `tracked_cases`, `case_events` (con `entry_kind`, `verification_tier`, `additional_sources` y `official_anchors` tipados) y `case_links`, con índices HNSW `pgvector` (768 dims).
- [x] Catálogo plural de agencias y medios en `sources` (`press_agency` / `media`), separado visual y semánticamente de las fuentes oficiales primarias.
- [x] Workers CLI (`intake-news`, `import-case`, `verify-boe-anchors`): verificación en vivo de anuncios BOE Sección V (`BOE-B-*`) contra XML oficial AEBOE (`SHA-256`), metadatos públicos sin copiar texto de *paywall*, enriquecimiento opcional `gemma4:12b` y cruce contextual `pgvector` (`embeddinggemma`) contra compromisos del 29-N.
- [x] Endpoints API (`/api/cases`, `/api/cases/:slug`, `/api/organizations`, `/api/admin/cases/verify-boe`, `/api/admin/cases/intake`) + soporte de `news_linking` en `ai_review_queue` sin alterar nunca `fulfillment_status`.
- [x] Pestaña web **Casos / Radar** con cronología mixta, formulario rápido de entrada manual asistida + botón *Verificar en AEBOE*, y caso piloto real **Palantir – Defensa (`palantir-defensa-sifas`)** con `BOE-B-2022-38392` y `BOE-B-2023-33369` verificados contra XML oficial.

### Fase 1.6 — Comparecencias, Declaraciones Públicas y Radar de Prensa *(operativa)*

Objetivo: monitorizar ruedas de prensa, comparecencias institucionales y entrevistas políticas desde la semana postelectoral del 29-N (gobierno saliente, bloque de investidura/coalición y oposición), verificar citas literales sobre fuente primaria y contrastarlas semánticamente con los programas electorales **sin alterar nunca `fulfillment_status`**.

- [x] **Ampliación del catálogo plural de fuentes (`sources` en `seed.ts`) en 4 bloques (56 fuentes totales):** La Moncloa + RTVE (`official_primary`), los 13 canales/salas de prensa de partidos (`party_official`), Servimedia (`press_agency`) y bloque plural de radios/TV/diarios de entrevistas (`media`).
- [x] **Modelo de datos dedicado (migración `0008_phase16_public_statements.sql`):** tablas `public_statements` (con `statement_kind`, `verification_tier`, `quote_verification_status`, `url_status`, `media_url`, `media_timestamp_sec`, `transcript_sha256` e índice HNSW `pgvector` 768 dims) y `statement_commitment_links` (`reaffirms | softens | contradicts_rhetoric | clarifies | contextual`), sin alterar jamás `manifesto_commitments.fulfillment_status` y pasando por `ai_review_queue` (`statement_contrast`).
- [x] **Workers CLI a coste 0 €:** núcleo determinista testeado (`statements-core.ts`, 11 tests), `radar-press` (RSS Moncloa + autodescubrimiento `--discover` de RSS/YouTube + Google News por ventana `--days`), `analyze-statement` (transcripción VTT/SRT/HTML/YouTube con `SHA-256`, verificación literal determinista y contraste semántico `pgvector` + `--use-llm` opcional) e `import-statements` (dossier inicial de 17 pistas post-29N en `docs/declaraciones/semana-postelectoral-2026-11-29.json` con 23 contrastes propuestos en cola).
- [x] **API y pestaña dedicada en la web:** endpoints `/api/statements`, `/api/statements/:id`, `/api/admin/statements/intake` y `/api/admin/statements/:id/decision` (6 tests), soporte completo de `statement_contrast` en *Curación IA*, y nueva pestaña independiente **Comparecencias** (`StatementsTab.tsx`).

### Fase 1.7 — Indicadores Técnicos y Evolución del País *(operativa)*

Objetivo: construir el motor reutilizable de series temporales oficiales y congelar la **foto de salida socioeconómica de España al inicio de la XVI Legislatura (29-N 2026)** para seguir su evolución a lo largo de los distintos mandatos de Gobierno (`government_terms`).

- [x] **Catálogo de fuentes estadísticas en `sources` (62 fuentes totales):** añadidos **INE** (`ine`), **Seguridad Social / TGSS** (`seguridad-social`), **MIVAU** (`mivau`), **Eurostat** (`eurostat`), **BCE** (`bce`) y **RTVE Prensa / Kantar-Barlovento / CNMC** (`rtve-audiencias`, claramente diferenciada con `isIndustryMetric = true`).
- [x] **Modelo de series temporales (migración `0009_phase17_indicators.sql`):** tablas `indicator_definitions` y `indicator_observations` con variación interanual automática (`yoy_change`), cruce temporal con `government_terms` y línea base del 29-N (`2026-11-29`).
- [x] **Workers `ingest-indicators` e `import-indicators` (coste 0 €):** núcleo determinista testeado (`indicators-core.ts`, 5 tests), ingesta automática desde APIs JSON abiertas sin clave (**288 observaciones reales 2018–2026**: INE EPA `EPA453100`, INE IPC `IPC251856`, Eurostat/INE PIB volumen `namq_10_gdp`, Eurostat/IGAE déficit `gov_10dd_edpt1`, Eurostat/IGAE presión fiscal `gov_10a_taxag`, Eurostat/BCE prima de riesgo ES–DE `irt_lt_mcby_m`) más importación verificada de boletines (`docs/indicadores/series-boletines-29n.json`: TGSS afiliación media, MIVAU €/m² y audiencia mensual La 1 RTVE; **294 observaciones totales**).
- [x] **API y pestaña dedicada en la web:** endpoints `/api/indicators`, `/api/indicators/:slug/series` y `/api/admin/indicators/:slug/observations` (3 tests en `indicators.test.ts`), y nueva pestaña independiente **Indicadores** (`IndicatorsTab.tsx`) con tarjetas KPI, sparklines SVG, gráfica interactiva con bandas de mandatos (`government_terms`) y línea del 29-N, más formulario de alta/actualización manual.

### Fase 2 — Actividad parlamentaria (Congreso y Senado) *(implementada — lista para ingesta histórica XV y arranque XVI Legislatura)*

Objetivo: contrastar lo prometido con lo impulsado y votado en las Cortes Generales.

- [x] Ingesta de iniciativas legislativas, enmiendas y votaciones nominales del Pleno (Datos Abiertos del Congreso: `ingest-congress` con parsers JSON/XML deterministas y `import-parliament`).
- [x] Ingesta de tramitación, enmiendas y vetos en el Senado (Datos Abiertos XML del Senado: `ingest-senate` con detección de veto, enmiendas y vínculo al expediente del Congreso).
- [x] Modelo de datos para grupos parlamentarios, iniciativas, votaciones nominales individuales y vínculo con `manifesto_commitments` y `legal_acts` (`0010_phase2_parliament.sql`: `parliamentary_groups`, `parliamentary_initiatives`, `parliamentary_votes`, `parliamentary_vote_records`, `commitment_parliament_links` con HNSW `pgvector` y `match-parliament` en `ai_review_queue`).
- [x] Vistas de trazabilidad del voto por partido y por compromiso (endpoints `/api/parliament/*` y pestaña **Parlamento** con subvistas *Iniciativas*, *Votaciones*, *Trazabilidad voto ↔ programa* y *Grupos y cohesión*).

### Fase 3 — Contratación pública y subvenciones (PLACSP y BDNS) *(implementada)*

Objetivo: seguir el destino del dinero público y vincular adjudicatarios y beneficiarios con entidades reales.

- [x] Ingesta de feeds ATOM/CODICE de PLACSP (licitaciones, adjudicaciones, modificados, prórrogas y contratos menores: `ingest-placsp` + parser determinista `parsePlacspAtomFeed` en `procurement-core.ts`).
- [x] Ingesta de convocatorias y concesiones desde la API REST de la BDNS (SNPSAP / IGAE: `ingest-bdns` + parsers `parseBdnsCallsJson` / `parseBdnsGrantsJson`).
- [x] Resolución y normalización de entidades sobre `organizations` (NIF/CIF, DIR3, UTEs y variantes de razón social) con tabla `organization_aliases`, worker `resolve-entities` y revisión humana (`entity_resolution`) en `ai_review_queue`.
- [x] Indicadores objetivos de contratación (índice HHI de concentración de adjudicatarios, sobrecostes/modificados, licitador único y recurrencia ≥ 3 de contratos menores por órgano/adjudicatario) expuestos en `/api/procurement/*` y la pestaña web **Contratos y BDNS**.

### Fase 4 — Cuentas públicas, empresas estratégicas y conflictos de interés *(implementada)*

Objetivo: ofrecer contexto fiscal detallado, societario y de gobernanza ampliando el motor de series temporales (`indicator_definitions` / `indicator_observations`) estrenado en la Fase 1.7.

- [x] Series detalladas de deuda pública PDE, gasto público total e ingresos públicos totales (% PIB, BdE / IGAE / Eurostat `gov_10dd_edpt1` y `gov_10a_main`) integradas automáticamente en `ingest-indicators` y la pestaña **Indicadores**.
- [x] Mapa de participaciones estatales y grandes cotizadas (`state_shareholdings` + `cnmv_filings`): 11 participaciones estratégicas sembradas (SEPI, FROB, ENAIRE sobre Telefónica, Indra, Redeia, Enagás, Aena, CaixaBank, Navantia, Correos, TRAGSA, Ebro Foods y Airbus) + ingesta RSS CNMV.
- [x] Informes de fiscalización del Tribunal de Cuentas y evaluaciones de la AIReF (`audit_reports` + parser RSS/JSON `governance-core.ts` con clasificación por ámbito y detección de alertas/reparos).
- [x] Resoluciones de la Oficina de Conflictos de Intereses (`conflict_resolutions` con cálculo de `cooling_off_days` y detección automática de puertas giratorias) y pestaña web **SEPI y Control** (`GovernanceTab.tsx`).

### Fase 5 — Eje Estado ↔ CCAA y consolidación informativa *(implementada — roadmap funcional completo)*

Objetivo: completar la foto territorial e integrar contexto demoscópico y consolidación transversal de vistas (casos, comparecencias e indicadores).

- [x] Recursos de inconstitucionalidad y conflictos positivos de competencias ante el Tribunal Constitucional (`0013_phase5_territorial_cis.sql`: tabla `constitutional_cases`, parser BOE→TC `territorial-core.ts`, workers `ingest-tc` e `import-territorial` con detección automática de CC.AA. y suspensión art. 161.2 CE).
- [x] Series de opinión y coyuntura del CIS sobre el motor de series temporales de Fase 1.7 (nueva categoría `opinion_cis` y 3 indicadores sembrados: situación política, situación económica y preferencia por el Estado de las Autonomías).
- [x] Consolidación de arquitectura de navegación en `App.tsx` (15 pestañas agrupadas en 3 bloques temáticos: *Programa 29-N*, *Instituciones y Dinero Público* y *Radar y Curación*) y nueva pestaña **Estado ↔ CCAA** (`TerritorialTab.tsx`).

---

## 4. Calidad, seguridad y operación

- **Testing:** incorporar tests unitarios y de integración para parsers de PDF/BOE, endpoints de la API y lógica de curación.
- **Seguridad en curación:** proteger las rutas `/api/admin/*` antes de desplegar un entorno público con escritura habilitada.
- **Automatización:** programar las ingestas periódicas (BOE, Congreso, PLACSP, BDNS) con registro sistemático en `ingestion_runs` y alertas ante fallos.
