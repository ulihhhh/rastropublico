# Estado actual — Rastro Público

**Última actualización:** 2026-12-02  
**Fase activa:** Fase 1 en marcha (BOE, verificador XML v2, benchmarks LLM + embeddings `pgvector` y `match-boe` híbrido operativos a coste 0 €)

---

## 1. Resumen ejecutivo

La **Fase 0** está cerrada (2.772/2.772 compromisos publicados) y el núcleo de **Fase 1 (BOE + cruce híbrido TF-IDF/`pgvector` + verificación literal en XML oficial + benchmarks locales)** ya está operativo de extremo a extremo a **coste 0 €**:

- `npm test` (**41 tests unitarios** en `api` y `workers`), `npm run typecheck` y `npm run build` pasan sin errores en los 4 workspaces.
- La línea base del Congreso refleja **los 350 de 350 escaños** provisionales del 29-N (13 partidos/coaliciones).
- Hay **6 de 12 programas electorales archivados y extraídos** con hash `SHA-256` y conteo de páginas exacto (`unpdf`), cubriendo **317 de los 350 escaños**.
- **2.772 compromisos electorales atómicos** puntuados con ranking heurístico (**534 alta**, **1.678 media**, **560 baja**), verificados literalmente contra sus PDFs (**2.758 — 99,49 %**), **100 % publicados** (`2.772 published`) y **100 % indexados con embeddings `pgvector`** (`ollama:embeddinggemma:768`).
- **483 disposiciones reales del BOE** ingeridas de los últimos 14 días (`2026-11-18` a `2026-12-01`, **174 sustantivas** — todas indexadas con embeddings `pgvector`), **reglas de Gobierno activo y ventanas temporales** activas (`government_terms` + `governance.ts`), y **verificador de citas sobre XML oficial del BOE** (`verify-boe-quotes` + `import-boe-analysis`) con **5/5 cruces aprobados del PSOE verificados literalmente contra el XML oficial** (`SHA-256`).
- **Benchmarks reproducibles de modelos locales completados** ([`docs/boe/BENCHMARKS.md`](./boe/BENCHMARKS.md)):
  - **Generativos (`benchmark-boe`, 23 casos):** **`gemma4:12b` (`--no-think`, `t=0.1`)** ganador claro (**100 % citas XML `8/8`**, **5/6 TP E2E**, **F1=0,889 y 0 FP** en Gobierno activo PSOE, mediana 12,9 s/caso).
  - **Embeddings (`benchmark-embeddings`, 768 dims):** **`embeddinggemma`** ganador claro frente a `qwen3-embedding:4b` (**16,8× más rápido**: 57,2 vs 3,25 items/s, **ROC-AUC 0,92** vs 0,72 en Gobierno activo PSOE, `R@1=1,00` en híbrido). **2.946 registros** embebidos en `pgvector` en 70,2 s; en `--dry-run` sobre las 174 normas BOE, el modo híbrido rescata 44 nuevos candidatos con alta señal semántica que TF-IDF no detectaba.
- La web cuenta con **6 pestañas** (*Resumen 29-N*, *Programas*, *Compromisos*, *BOE*, *Fuentes oficiales* y *Curación IA*) mostrando ya el artículo, la cita literal verificada del BOE (`✓ Cita en BOE`), el enlace al XML oficial y el proveedor/modelo de análisis.

---

## 2. Estado por componente

| Componente | Estado | Qué está hecho | Pendiente |
| :--- | :--- | :--- | :--- |
| **`packages/db`** | Operativo | 10 tablas en Drizzle (`schema.ts`, incluidas `government_terms` y `commitment_legal_matches` con verificación XML BOE), `pgvector` (768 dims + `embedding_model` e índices HNSW en `manifesto_commitments` y `legal_acts`), `relevance.ts`, `governance.ts` y migraciones SQL (`0001`–`0006`). `seed.ts` con 15 fuentes, 13 partidos (350 escaños), 12 fichas programáticas y 1 mandato de Gobierno. | Actualizar resultados definitivos tras CERA, `roleStatus` tras investidura y pactos de gobierno. |
| **`packages/workers`** | Operativo (Fase 0 + Fase 1) | 12 jobs CLI: `archive-manifestos`, `extract-manifesto`, `import-commitments`, `score-commitments`, `verify-quotes`, `ingest-boe`, `match-boe` (híbrido TF-IDF + `pgvector` calibrado, `--mode=hybrid|lexical|semantic`, `--dry-run`), `embed-records` (lotes `768` dims + `--unload`), `verify-boe-quotes` (Nivel 1 XML + Nivel 2 LLM v2), `import-boe-analysis`, `benchmark-boe` y `benchmark-embeddings`. 31 tests unitarios. | *(Opcional)* Filtro determinista de jurisdicción autonómica/foral en Nivel 1 de `verify-boe-quotes`. |
| **`apps/api`** | Operativo | Hono + adaptador Netlify Functions v2. Endpoints: `/api/health`, `/api/overview`, `/api/governments`, `/api/parties`, `/api/manifestos`, `/api/commitments`, `/api/boe` (incluye citas BOE verificadas y `xmlSha256`), `/api/matches`, `/api/sources`, `/api/admin/review-queue`, `decision`, `bulk-decision` y `approve-by-filter`. 10 tests unitarios. | Endpoints de comparador entre partidos y métricas de cumplimiento por partido. |
| **`apps/web`** | Operativo | React 19 + Vite con 5 KPIs y 6 pestañas: *Resumen 29-N*, *Programas*, *Compromisos*, *BOE* (filtros por mandato/fechas, enlaces HTML/PDF/XML, insignias `✓ Cita en BOE` y citas literales del articulado), *Fuentes oficiales* y *Curación IA*. | Comparador entre partidos y vista agregada de cumplimiento por legislatura. |
| **Despliegue / CI** | Base lista | `netlify.toml` configurado y repositorio público en GitHub (`ulihhhh/rastropublico`). | Workflow gratuito de GitHub Actions (CI + cron diario `ingest-boe` + `match-boe` + `verify-boe-quotes` cuando haya BD cloud). |

---

## 3. Archivo de programas y compromisos extraídos (`docs/programas/2026-11-29/`)

Última actualización de `manifest.json`: `2026-11-30T15:51:34Z`. Dataset de referencia: `docs/programas/2026-11-29/commitments-29n-draft.json`.

| Partido | Estado | Págs. | Compromisos | SHA-256 (prefijo) | Observaciones |
| :--- | :--- | ---: | ---: | :--- | :--- |
| **PP** | `extracted` | 82 | 344 | `cea8f2a05227…` | En git. Extraído completo (9 bloques). |
| **PSOE** | `extracted` | 114 | 486 | `e9c834133953…` | En git. Extraído completo (13 bloques). |
| **Vox** | `extracted` | 66 | 153 | `065abf6720be…` | En git. Extraído completo (5 bloques). |
| **Frente Amplio** | `extracted` | 158 | 965 | `f0534f92cd10…` | En git. Extraído completo (18 bloques). |
| **Junts** | `extracted` | 90 | 713 | `2f9649ca2ac8…` | En git. Resúmenes en español + citas literales en catalán (16 bloques). |
| **Coalición Canaria** | `extracted` | 23 | 111 | `3c40c0a6e38d…` | PDF (66 MB) excluido de git; hash en `manifest.json`. Extraído completo (4 bloques). |
| **ERC** | `needs_manual_pdf` | — | 0 | — | Requiere PDF manual o URL directa. |
| **EH Bildu** | `needs_manual_pdf` | — | 0 | — | Requiere PDF manual o URL directa (`posibleegin.ehbildu.eus`). |
| **Adelante Andalucía** | `needs_manual_pdf` | — | 0 | — | Requiere PDF manual o URL directa (`adelanteandalucia.org`). |
| **PNV** | `needs_manual_pdf` | — | 0 | — | Requiere PDF manual o URL directa (`eaj-pnv.eus`). |
| **Compromís** | `needs_manual_pdf` | — | 0 | — | Requiere PDF manual o URL directa (`compromis.net`). |
| **BNG** | `needs_manual_pdf` | — | 0 | — | Requiere PDF manual o URL directa (`bng.gal`). |

**Cobertura actual:** 6 de 12 programas archivados y extraídos (**2.772 compromisos**, **317 de 350 escaños**).

---

## 4. Datos en PostgreSQL local

- **Fuentes oficiales y fiscalizadoras:** 15.
- **Partidos (escrutinio provisional 29-N):** 13 formaciones = **350 / 350 escaños**.
- **Compromisos (`manifesto_commitments`):** **2.772 `published`** (`0 draft_ai`, `0 rejected`), **2.772/2.772 con embedding `pgvector`** (`ollama:embeddinggemma:768`).
- **Normas del BOE (`legal_acts`):** **483** disposiciones (`2026-11-18` a `2026-12-01`, **174 sustantivas** — **174/174 con embedding `pgvector`**).
- **Mandatos de Gobierno (`government_terms`):** 1 (`xv-legislatura-saliente`, PSOE, vigente hasta la investidura de la XVI Legislatura).
- **Cruces BOE ↔ Compromisos (`commitment_legal_matches`):** **5 aprobados** (PSOE, **5/5 con cita literal verificada en XML del BOE** `sim=1`, 3 compromisos en `in_progress`), **18 rechazados** (`not_applicable` con motivo tipificado), **0 pendientes**.
- **Baseline BOE y benchmarks (`docs/boe/baseline-v1.json`, `docs/boe/BENCHMARKS.md`):** 23 casos reales verificados con Antigravity y XML oficial AEBOE (`SHA-256`), más 10 informes JSON en `docs/boe/benchmarks/` (8 generativos + 2 de embeddings: `embeddinggemma` y `qwen3-embedding:4b`).
- **Cola de revisión IA (`ai_review_queue`):** **0 pendientes** (`2.777 approved`, `18 rejected`).

---

## 5. Verificaciones ejecutadas

- `npm test`: **41/41 OK** (`@rastropublico/workers`: 31, `@rastropublico/api`: 10).
- `npm run typecheck`: **OK** en los 4 workspaces.
- `npm run build`: **OK** en los 4 workspaces.
- Migraciones `0001`–`0006`, `db:seed`, `ingest-boe --days=14`, `embed-records` (2.946 registros en 70,2 s), `match-boe --mode=hybrid --dry-run`, `verify-boe-quotes --all`, `import-boe-analysis --file=docs/boe/baseline-v1.json`, `benchmark-boe` y `benchmark-embeddings` verificados sobre PostgreSQL 18 y Ollama local.

---

## 6. Siguiente hito (Fase 1)

1. Añadir vistas públicas ampliadas en API + Web (**Bloque 3**): comparador lado a lado entre partidos por área temática y panel agregado de cumplimiento por partido/legislatura.
2. *(Opcional)* Encolar y curar los nuevos candidatos híbridos de alta señal (`match-boe --mode=hybrid --min-score=0.50` + `verify-boe-quotes --use-llm --model=gemma4:12b --no-think`) y añadir filtro determinista de leyes autonómicas/forales en Nivel 1.
3. Automatización gratuita en GitHub Actions (CI + cron diario `ingest-boe` + `embed-records` + `match-boe` + `verify-boe-quotes`) cuando exista BD cloud.
