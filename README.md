# Rastro Público

Observatorio cívico y base de conocimiento en TypeScript sobre programas electorales, legislación (BOE), casos en seguimiento, comparecencias públicas, indicadores socioeconómicos del país, actividad parlamentaria (Congreso/Senado), contratación pública (PLACSP), subvenciones (BDNS), cuentas públicas, empresas (SEPI/IBEX 35) y eje Estado ↔ CCAA en España.

## Stack

- **Frontend:** Vite + React + TypeScript (`apps/web`)
- **API:** Hono (`apps/api`, ejecutable en Node local o Netlify Functions)
- **Base de datos:** PostgreSQL 18 + `pgvector` + `unaccent` + `pg_trgm` con Drizzle ORM (`packages/db`)
- **Extractores y capa IA agnóstica:** Node + TypeScript (`packages/workers`) — compatible con Ollama local, OpenAI-compatible o Gemini vía `.env`
- **Archivo programático:** `docs/programas/2026-11-29/` (PDFs originales + `manifest.json` con hashes `SHA-256`)

## Arranque en local (macOS con Homebrew)

1. Asegúrate de tener PostgreSQL 18 en marcha:
   ```bash
   brew services start postgresql@18
   ```
2. Instala dependencias:
   ```bash
   npm install
   ```
3. Empuja el esquema y carga la semilla inicial del 29-N:
   ```bash
   npm run db:push
   npm run db:seed
   ```
4. Archiva/indexa los PDFs de programas electorales del 29-N:
   ```bash
   npm run worker -- archive-manifestos
   ```
5. Arranca la API y la web juntos (o en dos terminales):
   ```bash
   npm run dev       # API http://localhost:3001 + Web http://localhost:5173
   # O por separado:
   npm run dev:api   # http://localhost:3001
   npm run dev:web   # http://localhost:5173
   ```

## Comandos útiles

- `npm test` — ejecuta la suite de tests unitarios (`api` y `workers`)
- `npm run typecheck` — comprobación de tipos en todo el monorepo
- `npm run build` — compila todos los workspaces
- `npm run db:studio` — abre Drizzle Studio para explorar las tablas
- `npm run worker -- archive-manifestos` — descarga o indexa PDFs en `docs/programas/2026-11-29/`, cuenta páginas y actualiza `manifest.json` + hashes `SHA-256`
- `npm run worker -- extract-manifesto --party=pp --from-page=15 --limit-pages=4 --model=qwen3.5:9b --skip-embeddings` — extrae compromisos atómicos de los PDFs archivados y los envía a `ai_review_queue`
- `npm run worker -- import-commitments --file=docs/programas/2026-11-29/commitments-29n-draft.json --replace-drafts` — importa el dataset de referencia de compromisos validado en PostgreSQL y `ai_review_queue`
- `npm run worker -- score-commitments` — recalcula puntuación y nivel de relevancia heurística
- `npm run worker -- verify-quotes --fix-pages` — verifica citas literales contra los PDFs archivados
- `npm run worker -- ingest-boe --days=7` — ingiere sumarios oficiales del BOE (Secciones I y III) desde la API de Datos Abiertos de AEBOE
- `npm run worker -- embed-records --provider=ollama --model=embeddinggemma --dimensions=768 --unload` — genera embeddings `pgvector` (768 dims) por lotes para compromisos publicados y normas sustantivas del BOE
- `npm run worker -- match-boe --mode=hybrid --min-score=0.45 --dry-run` — cruza normas sustantivas del BOE con compromisos publicados (motor híbrido TF-IDF + `pgvector`, coste 0 €) y propone candidatos en `ai_review_queue`
- `npm run worker -- verify-boe-quotes` — descarga/cachea XML oficial del BOE (`SHA-256`), verifica citas deterministamente (Nivel 1, coste 0 €) y admite fallback LLM agnóstico (`--use-llm --provider=ollama|openai-compatible|gemini --model=gemma4:12b --no-think`)
- `npm run worker -- import-boe-analysis --file=docs/boe/baseline-v1.json` — importa un análisis BOE verificando siempre cada cita literalmente contra el XML oficial
- `npm run worker -- benchmark-boe --provider=ollama --model=gemma4:12b --no-think --unload` — evalúa un modelo local generativo (solo lectura BD) contra los 23 casos de `docs/boe/baseline-v1.json`
- `npm run worker -- benchmark-embeddings --provider=ollama --model=embeddinggemma --dimensions=768 --unload` — compara modelos de embeddings (`embeddinggemma`, `qwen3-embedding:4b`) en separación y retrieval PSOE sin modificar BD
- `npm run worker -- intake-news --url=<url> [--case=<slug>] [--boe=BOE-B-...] [--use-llm]` — entrada manual asistida de hitos oficiales o noticias con verificación AEBOE y enlace semántico `pgvector`
- `npm run worker -- import-case --file=docs/casos/palantir-defensa.json --publish` — importa un dossier de caso en JSON verificando anclas `BOE-B-*` contra AEBOE
- `npm run worker -- verify-boe-anchors [--case=<slug>]` — verifica o refresca anclas `BOE-B-*`/`BOE-A-*` de casos existentes contra el XML oficial de AEBOE
- `npm run worker -- radar-press [--days=7] [--discover] [--dry-run]` — rastrea comparecencias vía RSS (La Moncloa, feeds descubiertos de partidos/YouTube, Google News) y guarda pistas en `draft_ai`
- `npm run worker -- import-statements --file=docs/declaraciones/semana-postelectoral-2026-11-29.json` — importa un dossier JSON de declaraciones con embeddings `pgvector`
- `npm run worker -- analyze-statement --all --contrast-only [--use-llm]` — verifica citas contra transcripción (`--transcript-file`/`--transcript-url`/`--youtube`) y propone contrastes discursivos `pgvector` en `ai_review_queue`
- `npm run worker -- dedup-statements [--dry-run]` — corrige atribución de oradores y agrupa duplicados temáticos en `additional_sources` priorizando fuentes más fiables
- `npm run worker -- ingest-indicators [--since=2018] [--slug=...] [--dry-run]` — ingiere series oficiales gratuitas (INE EPA/IPC, Eurostat/INE PIB, déficit, presión fiscal y prima de riesgo ES–DE)
- `npm run worker -- import-indicators --file=docs/indicadores/series-boletines-29n.json` — importa observaciones verificadas desde JSON (TGSS, MIVAU, audiencias RTVE)
- `npm run worker -- ingest-congress [--legislature=XV] [--limit=50] [--include-votes] [--file=...] [--votes-file=...] [--dry-run]` — ingiere iniciativas y votaciones nominales desde Datos Abiertos del Congreso
- `npm run worker -- ingest-senate [--legislature=XV] [--limit=30] [--include-votes] [--file=...] [--dry-run]` — ingiere iniciativas, tramitación, enmiendas, vetos y votaciones desde Datos Abiertos del Senado
- `npm run worker -- import-parliament --file=<dossier.json> [--dry-run]` — importa un dossier JSON verificado de iniciativas y votaciones nominales
- `npm run worker -- match-parliament [--legislature=XV] [--chamber=congreso|senado] [--min-score=0.32] [--dry-run]` — cruza iniciativas y votaciones parlamentarias con compromisos 29-N y propone candidatos en `ai_review_queue`
- `npm run worker -- ingest-placsp [--feed=all|licitaciones|menores] [--max-pages=2] [--limit=200] [--file=...] [--dry-run]` — ingiere feeds ATOM/CODICE de PLACSP (licitaciones, modificados y contratos menores) normalizando entidades
- `npm run worker -- ingest-bdns [--target=all|calls|grants] [--pages=2] [--page-size=50] [--file=...] [--dry-run]` — ingiere convocatorias y concesiones desde la API REST pública de la BDNS / SNPSAP
- `npm run worker -- resolve-entities [--min-similarity=0.82] [--dry-run]` — detecta duplicados/variantes en `organizations` (NIF/CIF, DIR3, UTEs) y propone alias en `ai_review_queue`
- `npm run worker -- ingest-governance [--dry-run]` — ingiere RSS oficiales de AIReF y CNMV (Fase 4: control fiscal y hechos relevantes)
- `npm run worker -- import-governance --file=<dossier.json> [--dry-run]` — importa dossiers verificados de CNMV, Tribunal de Cuentas / AIReF y resoluciones OCI
- `npm run worker -- ingest-tc [--dry-run]` — extrae automáticamente recursos y conflictos Estado ↔ CCAA del Tribunal Constitucional desde el BOE
- `npm run worker -- import-territorial --file=<dossier.json> [--dry-run]` — importa un dossier JSON verificado de recursos y conflictos ante el Tribunal Constitucional

## Documentación

- [Plan del proyecto (`docs/PLAN.md`)](docs/PLAN.md)
- [Estado actual (`docs/CURRENT_STATE.md`)](docs/CURRENT_STATE.md)
- [Benchmarks de modelos locales BOE (`docs/boe/BENCHMARKS.md`)](docs/boe/BENCHMARKS.md)
- [Historial de cambios (`docs/CHANGELOG.md`)](docs/CHANGELOG.md)
