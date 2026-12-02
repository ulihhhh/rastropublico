# Estado actual — Rastro Público

**Última actualización:** 2026-12-02  
**Fase activa:** Fase 1 cerrada técnicamente (BOE, `pgvector`, benchmarks LLM/embeddings, Comparador y panel de Cumplimiento operativos a coste 0 €; lista para Fase 2)

---

## 1. Resumen ejecutivo

Las **Fases 0 y 1 están cerradas técnicamente** a **coste 0 €** (con los **12 de 12 programas del 29-N archivados y extraídos**; solo quedan hitos externos futuros: escrutinio definitivo CERA a partir del 4-dic / investidura, y cron en GitHub Actions cuando exista PostgreSQL cloud):

- `npm test` (**45 tests unitarios**: `31` en `workers` y `14` en `api`), `npm run typecheck` y `npm run build` pasan sin errores en los 4 workspaces.
- La línea base del Congreso refleja **los 350 de 350 escaños** provisionales del 29-N (13 partidos/coaliciones; voto CERA pendiente de escrutinio general desde el 4-dic).
- Hay **12 de 12 programas electorales archivados y extraídos** (**1.109 páginas** en total) con hash `SHA-256` y conteo exacto (`unpdf`), cubriendo **348 escaños propios + 2 de coalición UPN-PP = 100 % de representación parlamentaria**.
- **5.758 compromisos electorales atómicos** puntuados con ranking heurístico (**1.000 alta**, **3.702 media**, **1.056 baja**), verificados literalmente contra sus PDFs (**5.714 — 99,24 %**): **2.772 ya `published`** (indexados al 100 % en `pgvector` `ollama:embeddinggemma:768`) y **2.986 nuevos en `ai_review_queue` (`draft_ai`, 2.956 `verified`)** listos para aprobación humana en *Curación IA*.
- **483 disposiciones reales del BOE** ingeridas de los últimos 14 días (`2026-11-18` a `2026-12-01`, **174 sustantivas** — todas indexadas con embeddings `pgvector`), **reglas de Gobierno activo y ventanas temporales** activas (`government_terms` + `governance.ts`), y **verificador de citas sobre XML oficial del BOE** (`verify-boe-quotes` + `import-boe-analysis`) con **5/5 cruces aprobados del PSOE verificados literalmente contra el XML oficial** (`SHA-256`).
- **Benchmarks reproducibles de modelos locales completados** ([`docs/boe/BENCHMARKS.md`](./boe/BENCHMARKS.md)):
  - **Generativos (`benchmark-boe`, 23 casos):** **`gemma4:12b` (`--no-think`, `t=0.1`)** ganador claro (**100 % citas XML `8/8`**, **5/6 TP E2E**, **F1=0,889 y 0 FP** en Gobierno activo PSOE, mediana 12,9 s/caso).
  - **Embeddings (`benchmark-embeddings`, 768 dims):** **`embeddinggemma`** ganador claro frente a `qwen3-embedding:4b` (**16,8× más rápido**: 57,2 vs 3,25 items/s, **ROC-AUC 0,92** vs 0,72 en Gobierno activo PSOE, `R@1=1,00` en híbrido). **2.946 registros** embebidos en `pgvector` en 70,2 s; en `--dry-run` sobre las 174 normas BOE, el modo híbrido rescata 44 nuevos candidatos con alta señal semántica que TF-IDF no detectaba.
- La web cuenta con **8 pestañas** (*Resumen 29-N*, *Programas*, *Compromisos*, *Comparador*, *Cumplimiento*, *BOE*, *Fuentes oficiales* y *Curación IA*): incluye comparador lado a lado entre hasta 4 partidos con matriz por áreas y búsqueda de propuestas afines vía `pgvector` HNSW (catalán ↔ español), y panel agregado de cumplimiento por partido y mandato de Gobierno con evidencia XML verificada.

---

## 2. Estado por componente

| Componente | Estado | Qué está hecho | Pendiente |
| :--- | :--- | :--- | :--- |
| **`packages/db`** | Operativo | 10 tablas en Drizzle (`schema.ts`, incluidas `government_terms` y `commitment_legal_matches` con verificación XML BOE), `pgvector` (768 dims + `embedding_model` e índices HNSW en `manifesto_commitments` y `legal_acts`), `relevance.ts`, `governance.ts` y migraciones SQL (`0001`–`0006`). `seed.ts` con 15 fuentes, 13 partidos (350 escaños), 12 fichas programáticas y 1 mandato de Gobierno. | Actualizar resultados definitivos tras CERA, `roleStatus` tras investidura y pactos de gobierno. |
| **`packages/workers`** | Operativo (Fase 0 + Fase 1) | 12 jobs CLI: `archive-manifestos`, `extract-manifesto`, `import-commitments`, `score-commitments`, `verify-quotes`, `ingest-boe`, `match-boe` (híbrido TF-IDF + `pgvector` calibrado, `--mode=hybrid|lexical|semantic`, `--dry-run`), `embed-records` (lotes `768` dims + `--unload`), `verify-boe-quotes` (Nivel 1 XML + Nivel 2 LLM v2), `import-boe-analysis`, `benchmark-boe` y `benchmark-embeddings`. 31 tests unitarios. | *(Opcional)* Filtro determinista de jurisdicción autonómica/foral en Nivel 1 de `verify-boe-quotes`. |
| **`apps/api`** | Operativo (Fase 0 + Fase 1) | Hono + adaptador Netlify Functions v2. Endpoints: `/api/health`, `/api/overview`, `/api/governments`, `/api/parties`, `/api/manifestos`, `/api/commitments`, `/api/commitments/:id/similar` (`pgvector` HNSW), `/api/compare`, `/api/fulfillment`, `/api/boe`, `/api/matches`, `/api/sources`, `/api/admin/review-queue`, `decision`, `bulk-decision` y `approve-by-filter`. 14 tests unitarios. | Endpoints parlamentarios (Congreso y Senado — Fase 2). |
| **`apps/web`** | Operativo (Fase 0 + Fase 1) | React 19 + Vite con 5 KPIs y **8 pestañas**: *Resumen 29-N*, *Programas*, *Compromisos*, *Comparador* (lado a lado hasta 4 partidos, matriz por áreas y vecinos semánticos `pgvector`), *Cumplimiento* (panel agregado por partido, área y mandato con evidencia BOE verificada), *BOE*, *Fuentes oficiales* y *Curación IA*. | Vistas parlamentarias de votaciones e iniciativas (Fase 2). |
| **Despliegue / CI** | Base lista | `netlify.toml` configurado y repositorio público en GitHub (`ulihhhh/rastropublico`). | Workflow gratuito de GitHub Actions (CI + cron diario `ingest-boe` + `match-boe` + `verify-boe-quotes` cuando haya BD cloud). |

---

## 3. Archivo de programas y compromisos extraídos (`docs/programas/2026-11-29/`)

Última actualización de `manifest.json`: `2026-12-02`. Dataset de referencia completo (12/12 partidos): `docs/programas/2026-11-29/commitments-29n-draft.json`.

| Partido | Estado | Págs. | Compromisos | Verif. PDF | SHA-256 (prefijo) | Observaciones |
| :--- | :--- | ---: | ---: | ---: | :--- | :--- |
| **PP** | `extracted` | 82 | 344 | 340 | `cea8f2a05227…` | En git. Publicados (344). |
| **PSOE** | `extracted` | 114 | 486 | 483 | `e9c834133953…` | En git. Publicados (486). |
| **Vox** | `extracted` | 66 | 153 | 153 | `065abf6720be…` | En git. Publicados (153). |
| **ERC** | `extracted` | 48 | 233 | 233 | `f0b6d8e0bf7f…` | En git. Resúmenes ES + citas en catalán (`100 %` PDF). En cola de curación. |
| **Frente Amplio** | `extracted` | 158 | 965 | 961 | `f0534f92cd10…` | En git. Publicados (965). |
| **EH Bildu** | `extracted` | 30 | 193 | 193 | `ceb655c9c8eb…` | En git (`100 %` PDF). En cola de curación. |
| **Junts** | `extracted` | 90 | 713 | 711 | `2f9649ca2ac8…` | En git. Resúmenes ES + citas en catalán. Publicados (713). |
| **Adelante Andalucía** | `extracted` | 307 | 1.435 | 1.406 | `cf888cbade7a…` | En git (2,5 MB, 3 bloques). En cola de curación. |
| **BNG** | `extracted` | 91 | 403 | 403 | `1ab47bae90bd…` | En git. Resúmenes ES + citas en gallego (`100 %` PDF). En cola de curación. |
| **PNV** | `extracted` | 43 | 222 | 222 | `5af7a5b6f67c…` | En git (`100 %` PDF). En cola de curación. |
| **Compromís** | `extracted` | 57 | 500 | 499 | `b62b06d43821…` | En git. Resúmenes ES + citas en valenciano (`99,8 %` PDF). En cola de curación. |
| **Coalición Canaria** | `extracted` | 23 | 111 | 110 | `3c40c0a6e38d…` | PDF (66 MB) excluido de git; hash en `manifest.json`. Publicados (111). |

**Cobertura actual:** **12 de 12 programas archivados y extraídos** (**1.109 páginas**, **5.758 compromisos**, **5.714 verificados — 99,24 %**, cobertura efectiva de **350 de 350 escaños** contando la coalición UPN-PP).

---

## 4. Datos en PostgreSQL local

- **Fuentes oficiales y fiscalizadoras:** 15.
- **Partidos (escrutinio provisional 29-N):** 13 formaciones = **350 / 350 escaños** (voto CERA pendiente de escrutinio general desde el 4-dic).
- **Compromisos (`manifesto_commitments`):** **5.758 totales** (**2.772 `published`** con embedding `pgvector` `ollama:embeddinggemma:768` + **2.986 `draft_ai`** de los 6 nuevos programas pendientes de aprobación humana; **5.714/5.758 verificados en PDF — 99,24 %**).
- **Normas del BOE (`legal_acts`):** **483** disposiciones (`2026-11-18` a `2026-12-01`, **174 sustantivas** — **174/174 con embedding `pgvector`**).
- **Mandatos de Gobierno (`government_terms`):** 1 (`xv-legislatura-saliente`, PSOE, vigente hasta la investidura de la XVI Legislatura).
- **Cruces BOE ↔ Compromisos (`commitment_legal_matches`):** **5 aprobados** (PSOE, **5/5 con cita literal verificada en XML del BOE** `sim=1`, 3 compromisos en `in_progress`), **18 rechazados** (`not_applicable` con motivo tipificado), **0 pendientes**.
- **Baseline BOE y benchmarks (`docs/boe/baseline-v1.json`, `docs/boe/BENCHMARKS.md`):** 23 casos reales verificados con Antigravity y XML oficial AEBOE (`SHA-256`), más 10 informes JSON en `docs/boe/benchmarks/` (8 generativos + 2 de embeddings: `embeddinggemma` y `qwen3-embedding:4b`).
- **Cola de revisión IA (`ai_review_queue`):** **2.986 pendientes** (los 6 nuevos programas: **2.956 con `quoteStatus=verified`** listos para aprobar en lote desde *Curación IA*), `2.777 approved`, `18 rejected`.

---

## 5. Verificaciones ejecutadas

- `npm test`: **45/45 OK** (`@rastropublico/workers`: 31, `@rastropublico/api`: 14).
- `npm run typecheck`: **OK** en los 4 workspaces.
- `npm run build`: **OK** en los 4 workspaces.
- Migraciones `0001`–`0006`, `db:seed`, `ingest-boe --days=14`, `embed-records` (2.946 registros en 70,2 s), `match-boe --mode=hybrid --dry-run`, `verify-boe-quotes --all`, `import-boe-analysis --file=docs/boe/baseline-v1.json`, `benchmark-boe`, `benchmark-embeddings` y smoke-test en vivo de `/api/compare`, `/api/commitments/:id/similar` (`pgvector` HNSW) y `/api/fulfillment` verificados sobre PostgreSQL 18 y Ollama local.

---

## 6. Siguiente hito (Fase 2 y operación)

1. **Fase 2 — Actividad parlamentaria (Congreso y Senado):** ingesta de iniciativas legislativas, enmiendas y votaciones nominales del Pleno (Datos Abiertos del Congreso y Senado) vinculadas a `manifesto_commitments` y `legal_acts`.
2. *(Opcional en Fase 1)* Encolar y curar los nuevos candidatos híbridos de alta señal (`match-boe --mode=hybrid --min-score=0.50` + `verify-boe-quotes --use-llm --model=gemma4:12b --no-think`) y añadir filtro determinista de leyes autonómicas/forales en Nivel 1.
3. **Despliegue cloud y automatización:** elegir Neon o Supabase, desplegar en Netlify Legacy y activar el workflow gratuito de GitHub Actions (CI + cron diario `ingest-boe` + `embed-records` + `match-boe` + `verify-boe-quotes` Nivel 1).
