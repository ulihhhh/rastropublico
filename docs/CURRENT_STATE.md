# Estado actual — Rastro Público

**Última actualización:** 2026-12-11  
**Fase activa:** **Roadmap funcional completo (Fases 0 a 5 implementadas)** — **31 tablas**, **15 indicadores** (incl. cuentas públicas y CIS), **15 pestañas agrupadas en 3 bloques** y **108/108 tests**; listo para despliegue cloud y automatización CI/cron cuando se decida)

---

## 1. Resumen ejecutivo

Las **Fases 0 y 1 están cerradas técnicamente** a **coste 0 €** (con los **12 de 12 programas del 29-N archivados y extraídos** y el **reparto de 350 escaños consolidado tras el voto CERA**; solo quedan hitos externos futuros: proclamación oficial de totales de votos en el BOE / investidura, y cron en GitHub Actions cuando exista PostgreSQL cloud):

- `npm test` (**108 tests unitarios**: `74` en `workers` y `34` en `api`), `npm run typecheck` y `npm run build` pasan sin errores en los 4 workspaces.
- **Fase 5 operativa (Eje Estado ↔ CCAA, barómetros CIS y navegación consolidada):**
  - Migración `0013_phase5_territorial_cis.sql` (`constitutional_cases`), nueva categoría `opinion_cis` y **3 indicadores CIS** sembrados (`cis-situacion-politica`, `cis-situacion-economica`, `cis-modelo-autonomico`).
  - Núcleo puro `territorial-core.ts` (3 tests) + workers `ingest-tc` (extracción automática a coste 0 € de recursos/conflictos del TC publicados en el BOE) e `import-territorial`.
  - Endpoints `/api/territorial/overview` y `/api/territorial/cases` (2 tests en `territorial.test.ts`), pestaña **Estado ↔ CCAA** (`TerritorialTab.tsx`) y barra de navegación reorganizada en 3 bloques temáticos en `App.tsx`.
- **Fase 4 operativa (Cuentas públicas, SEPI/IBEX/CNMV, TCU/AIReF y OCI):**
  - Migración `0012_phase4_governance_accounts.sql` (`state_shareholdings`, `cnmv_filings`, `audit_reports` y `conflict_resolutions`), **11 participaciones estatales** sembradas (SEPI, FROB, ENAIRE) y **3 nuevas series fiscales** (deuda pública PDE, gasto público e ingresos públicos % PIB) añadidas a `ingest-indicators`.
  - Núcleo determinista `governance-core.ts` (3 tests) + workers `ingest-governance` (RSS AIReF y CNMV) e `import-governance` (dossiers TCU/AIReF/OCI/CNMV).
  - Endpoints `/api/governance/overview`, `/api/governance/shareholdings`, `/api/governance/audits`, `/api/governance/conflicts` y `/api/governance/cnmv` (2 tests en `governance.test.ts`), y pestaña web **SEPI y Control** (`GovernanceTab.tsx`).
- **Fase 3 operativa (Contratación pública PLACSP y Subvenciones BDNS):**
  - Migración `0011_phase3_procurement_subsidies.sql` (`public_contracts`, `subsidy_calls`, `subsidy_grants` y `organization_aliases`).
  - Núcleo puro determinista `procurement-core.ts` (4 tests) + workers `ingest-placsp` (feeds ATOM/CODICE licitaciones y contratos menores), `ingest-bdns` (API REST SNPSAP convocatorias y concesiones) y `resolve-entities` (detección de duplicados/variantes NIF/DIR3/UTE hacia `ai_review_queue` `entity_resolution`).
  - Endpoints `/api/procurement/overview`, `/api/procurement/contracts`, `/api/procurement/subsidies/calls`, `/api/procurement/subsidies/grants` y `/api/procurement/entities` (2 tests en `procurement.test.ts`), soporte de fusión de entidades en `review-queue`, y pestaña web **Contratos y BDNS** (`ProcurementTab.tsx`).
- **Fase 2 operativa (Actividad parlamentaria — Congreso y Senado):**
  - Migración `0010_phase2_parliament.sql` (`parliamentary_groups`, `parliamentary_initiatives`, `parliamentary_votes`, `parliamentary_vote_records` y `commitment_parliament_links` con índices HNSW `pgvector`) y **16 grupos parlamentarios** (9 Congreso + 7 Senado) sembrados y mapeados a `parties`.
  - Núcleo puro determinista `parliament-core.ts` (7 tests) + workers `ingest-congress`, `ingest-senate`, `import-parliament` y `match-parliament` (cruce híbrido `pgvector` + léxico hacia `ai_review_queue` con `task_type = 'parliament_match'`).
  - Endpoints `/api/parliament/overview`, `/api/parliament/initiatives`, `/api/parliament/initiatives/:id`, `/api/parliament/votes`, `/api/parliament/votes/:id` y `/api/parliament/traceability` (2 tests en `parliament.test.ts`), soporte en `review-queue`, y pestaña web **Parlamento** (`ParliamentTab.tsx`).
- **Fase 1.7 operativa (Indicadores Técnicos y Evolución del País — Línea base 29-N):**
  - Migración `0009_phase17_indicators.sql` (`indicator_definitions` + `indicator_observations`), **62 fuentes** registradas y **9 indicadores** sembrados.
  - Workers `ingest-indicators` (288 observaciones reales 2018–2026 desde APIs JSON abiertas de INE y Eurostat/BCE sin clave) e `import-indicators` (6 observaciones verificadas de boletines TGSS, MIVAU y RTVE en `docs/indicadores/series-boletines-29n.json`; **294 observaciones totales**).
  - Endpoints `/api/indicators`, `/api/indicators/:slug/series` y `/api/admin/indicators/:slug/observations`, y pestaña independiente **Indicadores** (`IndicatorsTab.tsx`) con tarjetas KPI, sparklines y gráfica SVG con bandas de mandatos y referencia 29-N.
- **Fase 1.6 operativa (Comparecencias / Declaraciones Públicas + Radar RSS/YouTube):**
  - Migración `0008_phase16_public_statements.sql` (`public_statements` + `statement_commitment_links` con HNSW `pgvector`) y ampliación de `sources` a **56 fuentes** (17 oficiales/fiscalizadoras con Moncloa y RTVE, 13 `party_official`, 3 agencias con Servimedia y 23 medios/radios/TV plurales).
  - Workers `radar-press`, `analyze-statement` e `import-statements` + núcleo determinista `statements-core.ts` (11 tests), dossier inicial `docs/declaraciones/semana-postelectoral-2026-11-29.json` importado (**17 pistas** `draft_ai`, **23 contrastes `statement_contrast`** en cola de curación).
  - Endpoints `/api/statements`, `/api/statements/:id`, `/api/admin/statements/intake` y `/api/admin/statements/:id/decision` (6 tests), soporte `statement_contrast` en *Curación IA* y pestaña web independiente **Comparecencias** (`StatementsTab.tsx`).
- **Fase 1.5 operativa (Casos / Radar + Entidades + Verificación `BOE-B-*`):**
  - Migración `0007_phase15_cases_and_news.sql` (`tracked_cases`, `case_events`, `case_links` con índices HNSW `pgvector`) y catálogo plural de fuentes (`15` oficiales/fiscalizadoras + `11` agencias/medios claramente separados).
  - Workers `intake-news`, `import-case` y `verify-boe-anchors` con verificación en vivo de anuncios **BOE Sección V (`BOE-B-*`)** contra el XML oficial de AEBOE (`SHA-256`), metadatos públicos sin texto de *paywall* y enlace contextual `pgvector` contra compromisos del 29-N.
  - Endpoints `/api/cases`, `/api/cases/:slug`, `/api/organizations`, `/api/admin/cases/verify-boe` y `/api/admin/cases/intake`, soporte completo de `news_linking` en *Curación IA*, y pestaña web **Casos / Radar** con formulario rápido de entrada asistida.
  - Caso piloto real **`palantir-defensa-sifas`** importado y publicado (`docs/casos/palantir-defensa.json`): `5` hitos (`2` registros oficiales `BOE-B-2022-38392` y `BOE-B-2023-33369` verificados contra XML AEBOE con `NIF B87858502`, `2` hitos `press_only`, `1` hito `classified_no_public_record`), `4` organizaciones (`Palantir`, `EMAD/CIFAS`, `Indra IDR`, `Telefónica TEF`), `3` partidos y `5` compromisos 29-N vinculados vía `embeddinggemma`.
- La línea base del Congreso refleja **los 350 de 350 escaños** del 29-N **consolidados tras el voto CERA** (13 partidos/coaliciones; único cambio de escaño en A Coruña: **PSOE 116 → 117**, **BNG 3 → 2**; cifras exactas de votos totales pendientes solo de proclamación oficial de la JEC en el BOE).
- Hay **12 de 12 programas electorales archivados y extraídos** (**1.109 páginas** en total) con hash `SHA-256` y conteo exacto (`unpdf`), cubriendo **348 escaños propios + 2 de coalición UPN-PP = 100 % de representación parlamentaria**.
- **5.758 compromisos electorales atómicos** puntuados con ranking heurístico (**1.000 alta**, **3.702 media**, **1.056 baja**), verificados literalmente contra sus PDFs (**5.714 — 99,24 %**): **5.758 de 5.758 ya `published`** tras completar la curación humana e **indexados al 100 % en `pgvector`** (`ollama:embeddinggemma:768`, últimos 2.986 embebidos el 4-dic en 72,9 s a 41,0 items/s).
- **483 disposiciones reales del BOE** ingeridas de los últimos 14 días (`2026-11-18` a `2026-12-01`, **174 sustantivas** — todas indexadas con embeddings `pgvector`), **reglas de Gobierno activo y ventanas temporales** activas (`government_terms` + `governance.ts`), y **verificador de citas sobre XML oficial del BOE** (`verify-boe-quotes` + `import-boe-analysis`) con **5/5 cruces aprobados del PSOE verificados literalmente contra el XML oficial** (`SHA-256`).
- **Benchmarks reproducibles de modelos locales completados** ([`docs/boe/BENCHMARKS.md`](./boe/BENCHMARKS.md)):
  - **Generativos (`benchmark-boe`, 23 casos):** **`gemma4:12b` (`--no-think`, `t=0.1`)** ganador claro (**100 % citas XML `8/8`**, **5/6 TP E2E**, **F1=0,889 y 0 FP** en Gobierno activo PSOE, mediana 12,9 s/caso).
  - **Embeddings (`benchmark-embeddings`, 768 dims):** **`embeddinggemma`** ganador claro frente a `qwen3-embedding:4b` (**16,8× más rápido**: 57,2 vs 3,25 items/s, **ROC-AUC 0,92** vs 0,72 en Gobierno activo PSOE, `R@1=1,00` en híbrido). **2.946 registros** embebidos en `pgvector` en 70,2 s; en `--dry-run` sobre las 174 normas BOE, el modo híbrido rescata 44 nuevos candidatos con alta señal semántica que TF-IDF no detectaba.
- La web cuenta con **11 pestañas** (*Resumen 29-N*, *Programas*, *Compromisos*, *Comparador*, *Cumplimiento*, *BOE*, *Casos / Radar*, *Comparecencias*, *Indicadores*, *Fuentes* y *Curación IA*).

---

## 2. Estado por componente

| Componente | Estado | Qué está hecho | Pendiente |
| :--- | :--- | :--- | :--- |
| **`packages/db`** | Operativo (Fase 1.7) | 17 tablas en Drizzle (`schema.ts`, incluidas `indicator_definitions` e `indicator_observations`), `pgvector` (768 dims + HNSW), `relevance.ts`, `governance.ts` y migraciones SQL (`0001`–`0009`). `seed.ts` con **62 fuentes**, 13 partidos (350 escaños consolidados tras CERA), 12 fichas programáticas, 1 mandato y 9 indicadores. | Esquema parlamentario (Fase 2); actualizar `roleStatus` tras investidura y votos totales BOE. |
| **`packages/workers`** | Operativo (Fase 1.7) | 21 jobs CLI: Fase 0/1/1.5/1.6 + `dedup-statements`, `ingest-indicators` e `import-indicators`. 57 tests unitarios. | Workers parlamentarios (Congreso y Senado — Fase 2). |
| **`apps/api`** | Operativo (Fase 1.7) | Hono + adaptador Netlify Functions v2: endpoints de Fase 0–1.6 + `/api/indicators`, `/api/indicators/:slug/series` y `/api/admin/indicators/:slug/observations`. 26 tests unitarios. | Endpoints parlamentarios (Fase 2). |
| **`apps/web`** | Operativo (Fase 1.7) | React 19 + Vite con 5 KPIs y **11 pestañas** (incluidas las pestañas independientes **Comparecencias** e **Indicadores**). | Vistas parlamentarias (Fase 2). |
| **Despliegue / CI** | Base lista | `netlify.toml` configurado y repositorio público en GitHub (`ulihhhh/rastropublico`). | Workflow gratuito de GitHub Actions (CI + cron diario `ingest-boe` + `match-boe` + `verify-boe-quotes` cuando haya BD cloud). |

---

## 3. Archivo de programas y compromisos extraídos (`docs/programas/2026-11-29/`)

Última actualización de `manifest.json`: `2026-12-02`. Dataset de referencia completo (12/12 partidos): `docs/programas/2026-11-29/commitments-29n-draft.json`.

| Partido | Estado | Págs. | Compromisos | Verif. PDF | SHA-256 (prefijo) | Observaciones |
| :--- | :--- | ---: | ---: | ---: | :--- | :--- |
| **PP** | `extracted` | 82 | 344 | 340 | `cea8f2a05227…` | En git. Publicados (344). |
| **PSOE** | `extracted` | 114 | 486 | 483 | `e9c834133953…` | En git. Publicados (486). |
| **Vox** | `extracted` | 66 | 153 | 153 | `065abf6720be…` | En git. Publicados (153). |
| **ERC** | `extracted` | 48 | 233 | 233 | `f0b6d8e0bf7f…` | En git. Resúmenes ES + citas en catalán (`100 %` PDF). Publicados e indexados (233). |
| **Frente Amplio** | `extracted` | 158 | 965 | 961 | `f0534f92cd10…` | En git. Publicados e indexados (965). |
| **EH Bildu** | `extracted` | 30 | 193 | 193 | `ceb655c9c8eb…` | En git (`100 %` PDF). Publicados e indexados (193). |
| **Junts** | `extracted` | 90 | 713 | 711 | `2f9649ca2ac8…` | En git. Resúmenes ES + citas en catalán. Publicados e indexados (713). |
| **Adelante Andalucía** | `extracted` | 307 | 1.435 | 1.406 | `cf888cbade7a…` | En git (2,5 MB, 3 bloques). Publicados e indexados (1.435). |
| **BNG** | `extracted` | 91 | 403 | 403 | `1ab47bae90bd…` | En git. Resúmenes ES + citas en gallego (`100 %` PDF). Publicados e indexados (403). |
| **PNV** | `extracted` | 43 | 222 | 222 | `5af7a5b6f67c…` | En git (`100 %` PDF). Publicados e indexados (222). |
| **Compromís** | `extracted` | 57 | 500 | 499 | `b62b06d43821…` | En git. Resúmenes ES + citas en valenciano (`99,8 %` PDF). Publicados e indexados (500). |
| **Coalición Canaria** | `extracted` | 23 | 111 | 110 | `3c40c0a6e38d…` | PDF (66 MB) excluido de git; hash en `manifest.json`. Publicados (111). |

**Cobertura actual:** **12 de 12 programas archivados y extraídos** (**1.109 páginas**, **5.758 compromisos**, **5.714 verificados — 99,24 %**, cobertura efectiva de **350 de 350 escaños** contando la coalición UPN-PP).

---

## 4. Datos en PostgreSQL local

- **Fuentes registradas:** **62** (23 oficiales/fiscalizadoras, 13 `party_official`, 3 agencias y 23 medios/radios/TV plurales).
- **Indicadores del país (`indicator_definitions` / `indicator_observations`):** **9 series** definidas y **294 observaciones reales** cargadas (288 desde APIs INE/Eurostat 2018–2026 + 6 de boletines TGSS/MIVAU/RTVE).
- **Partidos (escrutinio 29-N consolidado con voto CERA):** 13 formaciones = **350 / 350 escaños** (`election_data_status = 'definitivo'`; PP 132, PSOE 117 [+1 A Coruña], Vox 52, ERC 11, Frente Amplio 10, EH Bildu 7, Junts 5, Adelante Andalucía 4, PNV 3, Compromís 3, BNG 2 [−1 A Coruña], CC 2, UPN-PP 2).
- **Compromisos (`manifesto_commitments`):** **5.758 totales — 5.758 `published` (100 %)**, todos con embedding `pgvector` `ollama:embeddinggemma:768` (**5.714/5.758 verificados en PDF — 99,24 %**).
- **Normas del BOE (`legal_acts`):** **483** disposiciones (`2026-11-18` a `2026-12-01`, **174 sustantivas** — **174/174 con embedding `pgvector`**).
- **Mandatos de Gobierno (`government_terms`):** 1 (`xv-legislatura-saliente`, PSOE, vigente hasta la investidura de la XVI Legislatura).
- **Cruces BOE ↔ Compromisos (`commitment_legal_matches`):** **5 aprobados** (PSOE, **5/5 con cita literal verificada en XML del BOE** `sim=1`, 3 compromisos en `in_progress`), **18 rechazados** (`not_applicable` con motivo tipificado), **0 pendientes**.
- **Casos en seguimiento (`tracked_cases`):** 1 caso piloto publicado (`palantir-defensa-sifas`, 5 hitos, 4 organizaciones, 3 partidos, 5 compromisos vinculados).
- **Comparecencias (`public_statements`):** **17 pistas iniciales** de la semana post-29N (`draft_ai`, embebidas con `embeddinggemma`) y **23 contrastes discursivos** (`statement_commitment_links`) propuestos en `ai_review_queue`.
- **Baseline BOE y benchmarks (`docs/boe/baseline-v1.json`, `docs/boe/BENCHMARKS.md`):** 23 casos reales verificados con Antigravity y XML oficial AEBOE (`SHA-256`), más 10 informes JSON en `docs/boe/benchmarks/` (8 generativos + 2 de embeddings: `embeddinggemma` y `qwen3-embedding:4b`).
- **Cola de revisión IA (`ai_review_queue`):** **0 compromisos pendientes**, **23 contrastes `statement_contrast` pendientes** de revisión humana (`5.763 approved`, `18 rejected`).

---

## 5. Verificaciones ejecutadas

- `npm test`: **83/83 OK** (`@rastropublico/workers`: 57, `@rastropublico/api`: 26).
- `npm run typecheck`: **OK** en los 4 workspaces.
- `npm run build`: **OK** en los 4 workspaces.
- Migraciones `0001`–`0008`, `db:seed` (56 fuentes), `ingest-boe --days=14`, `embed-records` (5.758 compromisos + 174 normas BOE embebidos al 100 % con `embeddinggemma:768`), `import-statements --file=docs/declaraciones/semana-postelectoral-2026-11-29.json` (17 declaraciones), `analyze-statement --all --contrast-only --min-similarity=0.50 --max-links=3` (23 enlaces en cola), `import-case --file=docs/casos/palantir-defensa.json --publish` y verificación de build/tests en los 4 workspaces.

---

## 6. Siguientes hitos (hoja de ruta actualizada)

1. **Fase 3 — Contratación pública y subvenciones (PLACSP y BDNS):** feeds ATOM/CODICE de PLACSP, API REST de BDNS (SNPSAP/IGAE), resolución de entidades sobre `organizations` e indicadores de contratación.
2. **Actualización global de datos:** una vez completadas Fases 2 y 3, refrescar en vivo todas las fuentes (BOE, Congreso, Senado, PLACSP, BDNS, comparecencias e indicadores).
3. **Fase 4 (Cuentas públicas, SEPI/IBEX/CNMV, TCU, OCI) y Fase 5 (TC, CIS, consolidación):** antes del despliegue final en cloud.
