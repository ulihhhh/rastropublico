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

### Fase 0 — Cimientos y línea base electoral (29-N 2026) *(cierre técnico completado — 12/12 programas; pendiente solo CERA/investidura)*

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
- [x] Completar los 6 PDFs restantes (`erc`, `eh-bildu`, `adelante-andalucia`, `pnv`, `compromis`, `bng`): **12/12 programas archivados con `SHA-256` (1.109 págs.) y extraídos (5.758 compromisos totales, 99,24 % verificados literalmente en PDF)**.
- [ ] Consolidar el escrutinio definitivo tras el voto CERA (escrutinio general LOREG desde el 4-dic), actualizar `roleStatus` tras la investidura y archivar pactos de investidura/coalición.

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

### Fase 2 — Actividad parlamentaria (Congreso y Senado)

Objetivo: contrastar lo prometido con lo impulsado y votado en las Cortes Generales.

- [ ] Ingesta de iniciativas legislativas, enmiendas y votaciones nominales del Pleno (Datos Abiertos del Congreso).
- [ ] Ingesta de tramitación, enmiendas y vetos en el Senado.
- [ ] Modelo de datos para grupos parlamentarios, votaciones nominales y vínculo con `manifesto_commitments` y `legal_acts`.
- [ ] Vistas de trazabilidad del voto por partido y por compromiso.

### Fase 3 — Contratación pública y subvenciones (PLACSP y BDNS)

Objetivo: seguir el destino del dinero público y vincular adjudicatarios y beneficiarios con entidades reales.

- [ ] Ingesta de feeds ATOM/CODICE de PLACSP (licitaciones, adjudicaciones, modificados, prórrogas y contratos menores).
- [ ] Ingesta de convocatorias y concesiones desde la API REST de la BDNS (SNPSAP / IGAE).
- [ ] Resolución y normalización de entidades sobre `organizations` (NIF/CIF, LEI, DIR3, UTEs) con apoyo de IA (`entity_resolution`) y revisión humana.
- [ ] Indicadores objetivos de contratación (concentración de adjudicatarios, sobrecostes/modificados, recurrencia de contratos menores).

### Fase 4 — Cuentas públicas, empresas estratégicas y conflictos de interés

Objetivo: ofrecer contexto fiscal, societario y de gobernanza.

- [ ] Series oficiales de ejecución presupuestaria, déficit, recaudación y deuda (IGAE/INVENTE, AEAT, Banco de España, AIReF).
- [ ] Mapa de participaciones estatales y grandes cotizadas: SEPI (`isStateOwned`), IBEX 35 (`isIbex35`, `bmeTicker`) y hechos relevantes/participaciones de la CNMV.
- [ ] Informes de fiscalización del Tribunal de Cuentas (partidos, fundaciones y sector público).
- [ ] Resoluciones de la Oficina de Conflictos de Intereses (OCI) sobre compatibilidades y puertas giratorias.

### Fase 5 — Eje Estado ↔ CCAA y contexto informativo

Objetivo: completar la foto territorial e incorporar contexto periodístico claramente separado de las fuentes primarias.

- [ ] Recursos de inconstitucionalidad y conflictos positivos de competencias ante el Tribunal Constitucional.
- [ ] Series de opinión y coyuntura del CIS.
- [ ] Vinculación contextual con agencias y prensa (`news_linking`), siempre diferenciada visualmente de las fuentes oficiales primarias.

---

## 4. Calidad, seguridad y operación

- **Testing:** incorporar tests unitarios y de integración para parsers de PDF/BOE, endpoints de la API y lógica de curación.
- **Seguridad en curación:** proteger las rutas `/api/admin/*` antes de desplegar un entorno público con escritura habilitada.
- **Automatización:** programar las ingestas periódicas (BOE, Congreso, PLACSP, BDNS) con registro sistemático en `ingestion_runs` y alertas ante fallos.
