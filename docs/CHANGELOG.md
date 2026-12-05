# Changelog

Todos los cambios relevantes de **Rastro Público** se documentan en este archivo.

El formato está basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y el proyecto sigue [Versionado Semántico](https://semver.org/lang/es/).

## [Unreleased]

### Añadido
- **Consolidación del recuento del voto CERA 29-N (2026-12-05):**
  - Actualizado `packages/db/src/seed.ts` y PostgreSQL (`npm run db:seed`) con el reparto de escaños tras el escrutinio del voto CERA: **PSOE pasa de 116 a 117 escaños (+1 en A Coruña)** y **BNG pasa de 3 a 2 escaños (−1)**, manteniendo el resto de formaciones sin cambios (**350/350 escaños**, `election_data_status = 'definitivo'`).
  - Actualizada la pestaña **Resumen 29-N** y el KPI del Congreso en `apps/web/src/App.tsx` para reflejar dinámicamente el estado `Definitivo (CERA)` con badge verde y notas explicativas al pasar el cursor.
- **Fase 1.7 — Indicadores Técnicos y Evolución del País (2026-12-04):**
  - Esquema y migración `packages/db/migrations/0009_phase17_indicators.sql` (`indicator_definitions`, `indicator_observations`), ampliación de `seed.ts` a **62 fuentes** y **9 indicadores** (tasa de paro EPA, cotizantes SS, PIB interanual volumen, IPC, déficit público, presión fiscal, prima de riesgo ES–DE, €/m² vivienda libre y audiencia mensual La 1 RTVE).
  - Workers `ingest-indicators` (288 observaciones reales 2018–2026 desde APIs JSON abiertas de INE Tempus3 y Eurostat/BCE sin clave), `import-indicators` (`docs/indicadores/series-boletines-29n.json`, 6 observaciones verificadas TGSS/MIVAU/RTVE) y `indicators-core.ts` (5 tests).
  - API (`/api/indicators`, `/api/indicators/:slug/series`, `/api/admin/indicators/:slug/observations`, 3 tests en `indicators.test.ts`) y nueva pestaña independiente **Indicadores** (`apps/web/src/IndicatorsTab.tsx`) con tarjetas KPI, sparklines y gráfica SVG con bandas por mandato (`government_terms`) y línea de referencia 29-N (**11 pestañas**, **83/83 tests pasando**).
- **Deduplicación inteligente por prioridad de fuente en Fase 1.6 (`dedup-statements`):**
  - Corregida la atribución de orador en `classifyStatementCandidate` (prioriza el sujeto que aparece primero en el titular), añadida agrupación automática en `additional_sources` en `radar-press` y nuevo worker `dedup-statements` (`institutional_transcript > party_primary_record > press_agency_quote > media_report`, preservando contrastes aprobados; 4 tests adicionales).
- **Fase 1.6 — Comparecencias, Declaraciones Públicas y Radar de Prensa (2026-12-04):**
  - Esquema y migración `packages/db/migrations/0008_phase16_public_statements.sql`: nuevas tablas `public_statements` (con `statement_kind`, `verification_tier`, `quote_verification_status`, `url_status`, `media_url`, `media_timestamp_sec`, `transcript_sha256` e índice HNSW `pgvector` 768 dims) y `statement_commitment_links` (`reaffirms | softens | contradicts_rhetoric | clarifies | contextual`), sin alterar jamás `manifesto_commitments.fulfillment_status`.
  - Catálogo plural ampliado en `packages/db/src/seed.ts` a **56 fuentes** (Moncloa, RTVE, los 13 `party_official`, Servimedia y bloque plural de radios/TV/diarios de entrevistas).
  - Workers CLI: `statements-core.ts` (11 tests unitarios), `radar-press` (RSS Moncloa + autodescubrimiento `--discover` + Google News), `analyze-statement` (transcripción VTT/SRT/HTML/YouTube con `SHA-256`, verificación literal determinista y contraste semántico `pgvector` + `--use-llm` opcional) e `import-statements` (dossier inicial `docs/declaraciones/semana-postelectoral-2026-11-29.json` con 17 pistas y 23 contrastes `statement_contrast` en cola de curación).
  - API (`/api/statements`, `/api/statements/:id`, `/api/admin/statements/intake`, `/api/admin/statements/:id/decision`, 6 tests en `statements.test.ts` + soporte `statement_contrast` en `review-queue`) y nueva pestaña independiente **Comparecencias** (`apps/web/src/StatementsTab.tsx`, 10 pestañas totales, **71/71 tests pasando**).
- **Curación completa e indexación 100 % en `pgvector` de los 5.758 compromisos del 29-N (2026-12-04):**
  - Aprobación humana completada de los 2.986 compromisos restantes (ERC, EH Bildu, Adelante Andalucía, BNG, PNV y Compromís) e indexación completa con `embed-records` (`ollama:embeddinggemma:768`, 72,9 s a 41,0 items/s; **5.758/5.758 compromisos `published`** embebidos).
  - Hoja de ruta ampliada en `docs/PLAN.md` y `docs/CURRENT_STATE.md` con **Fase 1.6 (Comparecencias, Declaraciones Públicas y Radar de Prensa)** —pestaña independiente y catálogo ampliado de fuentes en 4 bloques— y **Fase 1.7 (Indicadores Técnicos y Evolución del País)** —motor reutilizable de series temporales para 9 indicadores clave con línea base del 29-N.
- **Fase 1.5 — Casos en seguimiento, entidades y verificación `BOE-B-*`:**
  - Migración `0007_phase15_cases_and_news.sql` (`tracked_cases`, `case_events`, `case_links` con índices HNSW `pgvector`), catálogo inicial de agencias y medios en `sources`, workers `intake-news`, `import-case` y `verify-boe-anchors`, API `/api/cases*`, pestaña **Casos / Radar** y caso piloto real `palantir-defensa-sifas` (54 tests pasando).
- **Cierre completo de programas electorales del 29-N (12/12 archivados y extraídos):**
  - Archivados con `SHA-256` y conteo de páginas (`archive-manifestos`) los 6 PDFs restantes: **ERC** (48 págs., 233 compromisos), **EH Bildu** (30 págs., 193), **Adelante Andalucía** (307 págs., 1.435), **PNV** (43 págs., 222), **Compromís** (57 págs., 500) y **BNG** (91 págs., 403), alcanzando **12/12 programas (1.109 páginas, cobertura efectiva de 350/350 escaños)**.
  - Dataset completo actualizado en `docs/programas/2026-11-29/commitments-29n-draft.json` e importado con `import-commitments` + `verify-quotes --fix-pages`: **2.986 nuevos compromisos** en `ai_review_queue` (**2.956/2.986 — 99,00 % verificados literalmente contra sus PDFs**; global 12 partidos: **5.758 compromisos, 5.714 verificados — 99,24 %**).
- **Cierre técnico de Fase 1 — Comparador entre partidos (con vecinos `pgvector`) y panel de cumplimiento por legislatura:**
  - Nuevos endpoints públicos en `apps/api/src/app.ts` (+4 tests unitarios en `apps/api/src/app.test.ts`; total: **45 tests pasando**):
    - `GET /api/compare`: comparación lado a lado de hasta 4 partidos por área temática, acción, relevancia y búsqueda, con matriz agregada de peso por las 17 áreas.
    - `GET /api/commitments/:id/similar`: búsqueda en milisegundos de propuestas afines en otros partidos (incluido puente catalán ↔ español) usando el índice HNSW de `pgvector` (`<=>`).
    - `GET /api/fulfillment`: panel agregado por partido, estado de cumplimiento, área y mandato de Gobierno (`government_terms`) junto a la evidencia BOE verificada en XML.
  - Nuevas pestañas **Comparador** (`apps/web/src/CompareTab.tsx`) y **Cumplimiento** (`apps/web/src/FulfillmentTab.tsx`) integradas en `apps/web/src/App.tsx` (8 pestañas totales).
- **Embeddings locales `pgvector` (768 dims) y motor híbrido en `match-boe`:**
  - Esquema y migración `packages/db/migrations/0006_embeddings_pgvector.sql`: añadidas `embedding` (`vector(768)`) a `legal_acts`, `embedding_model` a `manifesto_commitments` y `legal_acts` (para impedir mezclas de espacios vectoriales distintos) e índices HNSW `vector_cosine_ops`.
  - Capa IA (`packages/workers/src/ai/provider.ts`, `types.ts`): nuevo `embedBatch`, soporte explícito de `dimensions: 768` (compatible con modelos Matryoshka como `qwen3-embedding:4b` y nativos como `embeddinggemma`), truncado/normalización L2 segura (`normalizeEmbeddingVector`) y configuración `AI_EMBEDDING_MODEL="embeddinggemma"` / `AI_EMBEDDING_DIMENSIONS="768"` en `.env.example`.
  - Nuevos workers `embed-records` (lotes secuenciales con `--unload` respetando `OLLAMA_MAX_LOADED_MODELS=1`; 2.946 registros poblados en 70,2 s a 42 items/s) y `benchmark-embeddings` (separación en `baseline-v1.json` + retrieval en 486 compromisos PSOE).
  - Motor híbrido TF-IDF + `pgvector` en `match-boe` (`--mode=hybrid|lexical|semantic`, `--dry-run`) calibrado empíricamente con `embeddinggemma` (`ROC-AUC 0,92` en Gobierno activo PSOE, `R@1=1,00` en las 5 normas aprobadas y 44 nuevos candidatos rescatados en `--dry-run` sobre 174 normas BOE).
  - 5 nuevos tests unitarios en `packages/workers/src/jobs/embed-records.test.ts` (total: **41 tests pasando**) y comparativa completa añadida a `docs/boe/BENCHMARKS.md` + `docs/boe/benchmarks/`.
- **Benchmark reproducible de modelos locales BOE (`benchmark-boe`) y endurecimiento v2 de `verify-boe-quotes`:**
  - Nuevo worker de solo lectura `benchmark-boe` (`packages/workers/src/jobs/benchmark-boe.ts`, CLI + 2 tests unitarios en `benchmark-boe.test.ts`): evalúa cualquier proveedor/modelo local contra `docs/boe/baseline-v1.json` midiendo matriz de confusión sustantiva (23 casos), tramo real de Gobierno activo (`governance.ts`, `n=10`), fidelidad literal de citas contra el XML oficial AEBOE (`verified`/`partial`/`unverified`), cobertura E2E y latencia en frío/caliente.
  - Endurecimiento v2 de `BoeLlmAnalysisSchema` y prompt jurídico en `packages/workers/src/jobs/verify-boe-quotes.ts` (+1 test unitario en `boe-xml.test.ts`; total: **36 tests pasando**): normalización/truncado seguro de `rationale`, `boeArticle`, `boeQuote` y `confidence` (eliminando los `15/23` y `20/23` rechazos Zod detectados en Ronda 1) más reglas explícitas de jurisdicción autonómica/órganos independientes y alcance material.
  - Informe completo en `docs/boe/BENCHMARKS.md` con los 8 JSON reproducibles en `docs/boe/benchmarks/` (Nivel 1 determinista, `gemma4:12b --no-think`/`--think`, `qwen3.5:9b` y `granite4.2:8b`) y actualización de `.env.example` recomendando `gemma4:12b` (`AI_THINK="false"`, `AI_TEMPERATURE="0.1"`).
- **Verificador de citas del BOE sobre XML oficial + fallback agnóstico a LLM + baseline Antigravity:**
  - Esquema y migración `packages/db/migrations/0005_boe_xml_and_quote_verification.sql`: añadidas `xml_sha256` y `xml_fetched_at` a `legal_acts`, y `boe_article`, `boe_quote`, `boe_quote_status`, `boe_quote_meta`, `analysis_provider`, `analysis_model` a `commitment_legal_matches`.
  - Capa IA mejorada (`packages/workers/src/ai/provider.ts`, `types.ts`, `.env.example`): soporte configurable de `AI_THINK`, `AI_TEMPERATURE` y `AI_PRESENCE_PENALTY` tanto en Ollama como en proveedores `openai-compatible` (listo para LM Studio `:1234/v1`, `spy.py` `:11435` y Gemini).
  - Workers `verify-boe-quotes` e `import-boe-analysis` (`packages/workers/src/jobs/verify-boe-quotes.ts`): descarga/caché de XML oficial en `data/cache/boe/` con `SHA-256`, parser de secciones AEBOE (excluyendo `<analisis>`/`<referencias>`), Nivel 1 determinista a coste 0 €, Nivel 2 LLM agnóstico con verificación literal obligatoria contra el XML y exportación/importación de casos ambiguos.
  - Dataset baseline `docs/boe/baseline-v1.json` (23 cruces reales evaluados con Antigravity: **5/5 citas aprobadas del PSOE verificadas literalmente `sim=1`** en el XML oficial y 18 descartes tipificados por categoría, listo como benchmark en español para `~/Projects/llm`).
  - API (`/api/overview`, `/api/boe`, `/api/matches`, `/api/admin/review-queue`) y Web (*BOE* y *Curación IA*): insignia `✓ Cita en BOE`, cita literal del articulado, enlace al XML oficial y proveedor/modelo de análisis.
  - 6 nuevos tests unitarios en `packages/workers/src/jobs/boe-xml.test.ts` (total: 33 tests pasando).
- **Reglas de Gobierno activo y ventanas temporales (`government_terms`):**
  - Nueva tabla `government_terms` (migración `packages/db/migrations/0004_government_terms.sql`), semilla del tramo `xv-legislatura-saliente` y módulo compartido `packages/db/src/governance.ts` (`resolveGovernmentTermForDate`, `isPartyEligibleForBoeMatch`).
  - `match-boe` filtra automáticamente por los partidos en el Gobierno activo en la fecha de publicación del BOE (añadidas opciones `--term`, `--from`, `--to`, `--include-opposition`, `--include-parliamentary-opposition`).
  - Nuevo endpoint `GET /api/governments`, filtro `?term=` y fechas `from`/`to` en `GET /api/boe` y en la pestaña **BOE** con insignia de mandato.
- **Fase 1 — Ingesta del BOE y cruce con compromisos (coste 0 €):**
  - Esquema y migración `packages/db/migrations/0003_phase1_boe_and_matches.sql`: ampliada `legal_acts` (`section_code`, `section_name`, `epigraph`, `policy_area`, `pdf_url`, `xml_url`, `is_relevant`) y creada la tabla `commitment_legal_matches`.
  - Worker `ingest-boe` (`packages/workers/src/jobs/ingest-boe.ts`): consulta la API oficial de Datos Abiertos de AEBOE (`sumario/YYYYMMDD`), extrae rango normativo, clasifica en las 17 áreas temáticas y filtra ruido de sección III (483 normas reales ingeridas de los últimos 14 días, 174 sustantivas).
  - Worker `match-boe` (`packages/workers/src/jobs/match-boe.ts`): motor léxico TF-IDF por dominio + alineación de área a coste 0 € que propone candidatos `commitment_match` en `ai_review_queue` (23 candidatos iniciales sobre las 174 normas sustantivas).
  - API (`/api/boe`, `/api/matches`, actualización de `fulfillment_status` al aprobar cruces en `decision`) y nueva pestaña **BOE** + soporte de `commitment_match` en *Curación IA* en `apps/web`.
  - 4 nuevos tests unitarios en `packages/workers/src/jobs/boe.test.ts` (total: 26 tests pasando).
- **Verificador determinista de citas contra PDF (`verify-quotes`):**
  - Nuevas columnas `quote_verification_status` (`verified`, `page_mismatch`, `partial`, `unverified`, `pending`) y `quote_verification_meta` en `manifesto_commitments` (migración `packages/db/migrations/0002_add_quote_verification.sql`).
  - Worker `packages/workers/src/jobs/verify-quotes.ts` (deshace guiones de salto de línea de PDF, verifica coincidencia literal por página/cruce de página/resto del PDF y similitud de bigramas, con `--fix-pages`): **2.758/2.772 citas verificadas literalmente (99,49 %)** y solo 14 marcadas como `unverified`.
  - Nuevo endpoint `POST /api/admin/review-queue/approve-by-filter` (exige `quoteStatus="verified"` como salvaguarda), filtro e insignias de verificación de cita en *Compromisos* y *Curación IA*, selector de tamaño de página (`25/50/100`) y botón «Aprobar todo el filtro (N)» con confirmación explícita.
  - 5 nuevos tests unitarios (total: 22 tests pasando).
- **Ranking híbrido de relevancia e importancia (`@rastropublico/db` + workers):**
  - Nuevas columnas `relevance_score` (0–100), `importance_level` (`high` / `medium` / `low`) y `relevance_meta` (`reasons`, `source: heuristic | ai | manual`) en `manifesto_commitments` (migración `packages/db/migrations/0001_add_commitment_relevance.sql`).
  - Motor determinista explicable `scoreCommitmentRelevance` en `packages/db/src/relevance.ts` + job `score-commitments` (534 Alta, 1.678 Media, 560 Baja sobre los 2.772 compromisos).
- **Curación IA avanzada y compromisos con relevancia (`@rastropublico/api` + `@rastropublico/web`):**
  - Filtros combinables en `/api/admin/review-queue` y `/api/commitments` (partido, área, acción, relevancia, confianza y búsqueda libre), ordenación (mayor/menor relevancia, menor/mayor confianza, página del programa, recientes) y paginación con `total`.
  - Nuevo endpoint transaccional `POST /api/admin/review-queue/bulk-decision` y selección múltiple en la interfaz para aprobar o rechazar en lote.
  - Edición manual de `importanceLevel` en la tarjeta de revisión (con marca `manual`), atajos de teclado (`J/K`, `A`, `E`, `R`, `X`) e insignias de relevancia con señales explicables también visibles en la pestaña *Compromisos*.
  - 5 nuevos tests unitarios (total: 17 tests pasando).
- **Primera extracción completa de referencia (2.772 compromisos del 29-N)** sobre los 6 programas archivados (PP: 344, PSOE: 486, Vox: 153, Frente Amplio: 965, Junts: 713, Coalición Canaria: 111) respaldada en `docs/programas/2026-11-29/commitments-29n-draft.json` e importada a PostgreSQL (`manifesto_commitments` + `ai_review_queue`).
- **Taxonomía afinada (17 áreas):** añadida `administracion_publica` en `extract-manifesto.ts` y `apps/web/src/App.tsx`, junto con definiciones explícitas por área en el prompt de extracción.
- **Worker `import-commitments`** (`packages/workers/src/jobs/import-commitments.ts`): importación validada con Zod, deduplicación, reemplazo opcional de borradores (`--replace-drafts`) y registro en `ingestion_runs`.
- **Arranque unificado local (`npm run dev`):** añadido `scripts/dev.mjs` para lanzar API (`:3001`) y Web (`:5173`) conjuntamente desde una sola terminal.
- **Línea base completa de 350 escaños (29-N 2026)** en `packages/db/src/seed.ts`: añadidos Adelante Andalucía (4), Compromís - Front Valencià (3), BNG (3) y Coalición Canaria (2), más votos y porcentaje de UPN-PP y 12 fichas de programas electorales.
- **Archivo programático ampliado (6/12 archivados):** descargados y verificados con `SHA-256` y conteo exacto de páginas los PDFs oficiales de Frente Amplio (158 págs.), Junts (90 págs.) y Coalición Canaria (23 págs.), además de añadir conteo de páginas a PP (82), PSOE (114) y Vox (66).
- **Autodetección segura de enlaces PDF y conteo de páginas** (`unpdf`) en `archive-manifestos.ts`, con exclusión de avisos legales/RGPD y convocatorias anteriores.
- **Worker `extract-manifesto`** (`packages/workers/src/jobs/extract-manifesto.ts`): lectura página a página con `unpdf`, troceado configurable (`--party`, `--from-page`, `--limit-pages`, `--model`, `--provider`, `--skip-embeddings`, `--dry-run`), extracción estructurada validada con Zod, deduplicación, embeddings `pgvector` opcionales e inserción transaccional en `manifesto_commitments` (`draft_ai`) y `ai_review_queue` (`pending`).
- **Soporte para modelos *thinking* en Ollama** (p. ej. `qwen3.5:9b`) y parser JSON más robusto en `packages/workers/src/ai/provider.ts`.
- **API de compromisos y curación humana** (`apps/api/src/app.ts`):
  - `GET /api/commitments` con filtros por partido, área temática, estado de revisión y búsqueda libre.
  - `POST /api/admin/review-queue/:id/decision` (`approve`, `edit`, `reject`) con transacción hacia `manifesto_commitments` y autenticación opcional mediante `ADMIN_API_TOKEN` (comparación en tiempo constante).
- **Interfaz interactiva en `apps/web`**:
  - Nueva pestaña **Compromisos** con buscador y filtros combinables.
  - Pestaña **Curación IA** interactiva con edición en línea de área, tipo de acción, página, resumen y cita literal, notas de revisión, botones de aprobar/editar/rechazar y campo opcional de token admin.
  - Columna de páginas en la pestaña **Programas**.
- **Suite inicial de tests unitarios** (`npm test` con `node:test`): 12 tests cubriendo validación de decisiones, autenticación admin, detección de enlaces PDF, troceado de páginas, deduplicación y validación de esquemas.

### Planificado (Fase 2 y operación)
- **Fase 2:** Ingesta de actividad parlamentaria (Congreso y Senado: iniciativas, enmiendas y votaciones nominales tras la constitución de las Cortes del 23-dic).
- Actualización de totales exactos de votos tras la proclamación oficial de la JEC en el BOE, `roleStatus` tras la investidura y archivo de pactos de investidura/coalición.
- Automatización gratuita en GitHub Actions (CI + cron diario `ingest-boe` + `radar-press` + `ingest-indicators` + `embed-records` + `match-boe` + `verify-boe-quotes` Nivel 1) cuando exista PostgreSQL cloud.

## [0.1.0] - 2026-11-30

### Añadido
- **Fase 1.7 — Indicadores Técnicos y Evolución del País (2026-12-04):**
  - Esquema y migración `packages/db/migrations/0009_phase17_indicators.sql` (`indicator_definitions`, `indicator_observations`), ampliación de `seed.ts` a **62 fuentes** y **9 indicadores** (tasa de paro EPA, cotizantes SS, PIB interanual volumen, IPC, déficit público, presión fiscal, prima de riesgo ES–DE, €/m² vivienda libre y audiencia mensual La 1 RTVE).
  - Workers `ingest-indicators` (288 observaciones reales 2018–2026 desde APIs JSON abiertas de INE Tempus3 y Eurostat/BCE sin clave), `import-indicators` (`docs/indicadores/series-boletines-29n.json`, 6 observaciones verificadas TGSS/MIVAU/RTVE) y `indicators-core.ts` (5 tests).
  - API (`/api/indicators`, `/api/indicators/:slug/series`, `/api/admin/indicators/:slug/observations`, 3 tests en `indicators.test.ts`) y nueva pestaña independiente **Indicadores** (`apps/web/src/IndicatorsTab.tsx`) con tarjetas KPI, sparklines y gráfica SVG con bandas por mandato (`government_terms`) y línea de referencia 29-N (**11 pestañas**, **83/83 tests pasando**).
- **Deduplicación inteligente por prioridad de fuente en Fase 1.6 (`dedup-statements`):**
  - Corregida la atribución de orador en `classifyStatementCandidate` (prioriza el sujeto que aparece primero en el titular), añadida agrupación automática en `additional_sources` en `radar-press` y nuevo worker `dedup-statements` (`institutional_transcript > party_primary_record > press_agency_quote > media_report`, preservando contrastes aprobados; 4 tests adicionales).
- **Fase 1.6 — Comparecencias, Declaraciones Públicas y Radar de Prensa (2026-12-04):**
  - Esquema y migración `packages/db/migrations/0008_phase16_public_statements.sql`: nuevas tablas `public_statements` (con `statement_kind`, `verification_tier`, `quote_verification_status`, `url_status`, `media_url`, `media_timestamp_sec`, `transcript_sha256` e índice HNSW `pgvector` 768 dims) y `statement_commitment_links` (`reaffirms | softens | contradicts_rhetoric | clarifies | contextual`), sin alterar jamás `manifesto_commitments.fulfillment_status`.
  - Catálogo plural ampliado en `packages/db/src/seed.ts` a **56 fuentes** (Moncloa, RTVE, los 13 `party_official`, Servimedia y bloque plural de radios/TV/diarios de entrevistas).
  - Workers CLI: `statements-core.ts` (11 tests unitarios), `radar-press` (RSS Moncloa + autodescubrimiento `--discover` + Google News), `analyze-statement` (transcripción VTT/SRT/HTML/YouTube con `SHA-256`, verificación literal determinista y contraste semántico `pgvector` + `--use-llm` opcional) e `import-statements` (dossier inicial `docs/declaraciones/semana-postelectoral-2026-11-29.json` con 17 pistas y 23 contrastes `statement_contrast` en cola de curación).
  - API (`/api/statements`, `/api/statements/:id`, `/api/admin/statements/intake`, `/api/admin/statements/:id/decision`, 6 tests en `statements.test.ts` + soporte `statement_contrast` en `review-queue`) y nueva pestaña independiente **Comparecencias** (`apps/web/src/StatementsTab.tsx`, 10 pestañas totales, **71/71 tests pasando**).
- **Curación completa e indexación 100 % en `pgvector` de los 5.758 compromisos del 29-N (2026-12-04):**
  - Aprobación humana completada de los 2.986 compromisos restantes (ERC, EH Bildu, Adelante Andalucía, BNG, PNV y Compromís) e indexación completa con `embed-records` (`ollama:embeddinggemma:768`, 72,9 s a 41,0 items/s; **5.758/5.758 compromisos `published`** embebidos).
  - Hoja de ruta ampliada en `docs/PLAN.md` y `docs/CURRENT_STATE.md` con **Fase 1.6 (Comparecencias, Declaraciones Públicas y Radar de Prensa)** —pestaña independiente y catálogo ampliado de fuentes en 4 bloques— y **Fase 1.7 (Indicadores Técnicos y Evolución del País)** —motor reutilizable de series temporales para 9 indicadores clave con línea base del 29-N.
- **Fase 1.5 — Casos en seguimiento, entidades y verificación `BOE-B-*`:**
  - Migración `0007_phase15_cases_and_news.sql` (`tracked_cases`, `case_events`, `case_links` con índices HNSW `pgvector`), catálogo inicial de agencias y medios en `sources`, workers `intake-news`, `import-case` y `verify-boe-anchors`, API `/api/cases*`, pestaña **Casos / Radar** y caso piloto real `palantir-defensa-sifas` (54 tests pasando).
- **Monorepo TypeScript** con npm workspaces (`packages/db`, `packages/workers`, `apps/api`, `apps/web`), scripts globales de `build`, `typecheck` y `db:*`, y configuración de despliegue para Netlify (`netlify.toml`).
- **Esquema PostgreSQL 18 + Drizzle + `pgvector`** (`packages/db/src/schema.ts`) con 8 tablas: `sources`, `parties`, `manifesto_documents`, `manifesto_commitments`, `organizations`, `legal_acts`, `ai_review_queue` e `ingestion_runs`.
- **Semilla inicial del 29-N 2026** (`packages/db/src/seed.ts`) con 15 fuentes oficiales y fiscalizadoras, 9 partidos/coaliciones con escrutinio provisional del Congreso y 8 fichas de programas electorales.
- **Worker de archivado programático** (`packages/workers/src/jobs/archive-manifestos.ts`) con descarga verificada de PDFs, cálculo de huella `SHA-256`, generación de `docs/programas/2026-11-29/manifest.json` y registro en `ingestion_runs`.
- **Archivo inicial de programas del 29-N** (`docs/programas/2026-11-29/`): PDFs originales verificados de PP, PSOE y Vox.
- **Capa de IA agnóstica** (`packages/workers/src/ai/`) compatible con `ollama`, `openai-compatible` y `gemini`, con salida estructurada validada con Zod y embeddings de 768 dimensiones.
- **API HTTP con Hono** (`apps/api`) ejecutable en Node local y como Netlify Function v2, con endpoints de consulta `/api/health`, `/api/overview`, `/api/parties`, `/api/manifestos`, `/api/sources` y `/api/admin/review-queue`.
- **Frontend React 19 + Vite** (`apps/web`) con indicadores generales y 4 pestañas (*Resumen 29-N*, *Programas*, *Fuentes oficiales*, *Curación IA*).
- **Documentación del proyecto:** `README.md`, `docs/PLAN.md`, `docs/CURRENT_STATE.md` y `docs/CHANGELOG.md`.
