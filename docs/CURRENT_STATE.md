# Estado actual — Rastro Público

**Última actualización:** 2026-11-30  
**Fase activa:** Fase 0 completada a nivel técnico (listo para entrar en Fase 1 — BOE)

---

## 1. Resumen ejecutivo

Toda la arquitectura y los flujos de **Fase 0** están implementados y verificados de extremo a extremo:

- `npm test` (12 tests unitarios en `api` y `workers`), `npm run typecheck` y `npm run build` pasan sin errores en los 4 workspaces.
- La línea base del Congreso refleja **los 350 de 350 escaños** provisionales del 29-N (13 partidos/coaliciones).
- Hay **6 de 12 programas electorales archivados** con hash `SHA-256` y conteo de páginas exacto (`unpdf`).
- El worker `extract-manifesto` ya se ha validado contra Ollama local (`qwen3.5:9b`) extrayendo los primeros **33 compromisos reales** del programa del PP (páginas 15–16) en `manifesto_commitments` (`draft_ai`) y `ai_review_queue` (`pending`).
- La API y el frontend permiten consultar/filtrar compromisos y aprobar, editar en línea o rechazar propuestas en la bandeja *Curación IA* con protección opcional mediante `ADMIN_API_TOKEN`.

---

## 2. Estado por componente

| Componente | Estado | Qué está hecho | Pendiente |
| :--- | :--- | :--- | :--- |
| **`packages/db`** | Operativo | 8 tablas en Drizzle (`schema.ts`) con `pgvector` (768 dims). `seed.ts` idempotente con 15 fuentes, 13 partidos (350 escaños) y 12 fichas programáticas. | Actualizar resultados definitivos tras CERA, `roleStatus` tras investidura y pactos de gobierno. |
| **`packages/workers`** | Operativo (Fase 0) | Jobs `archive-manifestos` (autodetección filtrada + `SHA-256` + conteo de páginas) y `extract-manifesto` (troceado por páginas con `unpdf`, extracción estructurada con Zod, deduplicación, embeddings opcionales y registro en `ai_review_queue` + `ingestion_runs`). 7 tests unitarios. | Lanzar extracción completa sobre los 6 PDFs archivados y descargar `nomic-embed-text` en Ollama si se desean embeddings locales. |
| **`apps/api`** | Operativo | Hono + adaptador Netlify Functions v2. Endpoints: `/api/health`, `/api/overview`, `/api/parties`, `/api/manifestos`, `/api/commitments` (con filtros y búsqueda), `/api/sources`, `/api/admin/review-queue` y `POST /api/admin/review-queue/:id/decision` (transaccional + `ADMIN_API_TOKEN` con comparación en tiempo constante). 5 tests unitarios. | Endpoints de Fase 1 (`legal_acts` / BOE y cruces con compromisos). |
| **`apps/web`** | Operativo | React 19 + Vite con 4 KPIs y 5 pestañas: *Resumen 29-N*, *Programas* (con págs.), *Compromisos* (buscador + filtros), *Fuentes oficiales* y *Curación IA* interactiva (editar, aprobar/publicar, rechazar y token de admin). | Vistas públicas de Fase 1 (BOE, comparador entre partidos, cumplimiento). |
| **Despliegue / CI** | Base lista | `netlify.toml` configurado y repositorio público en GitHub (`ulihhhh/rastropublico`). | Añadir workflow de GitHub Actions (test/typecheck/build) y PostgreSQL gestionado para producción. |

---

## 3. Archivo de programas electorales (`docs/programas/2026-11-29/`)

Última actualización de `manifest.json`: `2026-11-30T15:51:34Z`.

| Partido | Estado | Págs. | Tamaño | SHA-256 (prefijo) | Observaciones |
| :--- | :--- | ---: | ---: | :--- | :--- |
| **PP** | `archived` | 82 | 11,71 MB | `cea8f2a05227…` | En git. 33 compromisos extraídos de págs. 15–16 (muestra validada). |
| **PSOE** | `archived` | 114 | 11,43 MB | `e9c834133953…` | En git. Listo para extracción. |
| **Vox** | `archived` | 66 | 13,86 MB | `065abf6720be…` | En git. Listo para extracción. |
| **Frente Amplio** | `archived` | 158 | 1,12 MB | `f0534f92cd10…` | En git (`frenteamplio.info/pdf/ProgramaFrenteAmplio.pdf`). |
| **Junts** | `archived` | 90 | 1,28 MB | `2f9649ca2ac8…` | En git (`tualcentre.cat/app/uploads/2026/11/PROGRAMA-ELECTORAL.pdf`). |
| **Coalición Canaria** | `archived` | 23 | 66,01 MB | `3c40c0a6e38d…` | Excluido de git por tamaño (>50 MB); hash en `manifest.json` y descargable vía `archive-manifestos`. |
| **ERC** | `needs_manual_pdf` | — | — | — | Requiere PDF manual o URL directa. |
| **EH Bildu** | `needs_manual_pdf` | — | — | — | Requiere PDF manual o URL directa (`posibleegin.ehbildu.eus`). |
| **Adelante Andalucía** | `needs_manual_pdf` | — | — | — | Requiere PDF manual o URL directa (`adelanteandalucia.org`). |
| **PNV** | `needs_manual_pdf` | — | — | — | Requiere PDF manual o URL directa (`eaj-pnv.eus`). |
| **Compromís** | `needs_manual_pdf` | — | — | — | Requiere PDF manual o URL directa (`compromis.net`). |
| **BNG** | `needs_manual_pdf` | — | — | — | Requiere PDF manual o URL directa (`bng.gal`). |

**Cobertura actual:** 6 de 12 programas archivados (los 5 mayores grupos estatales/catalanes + Coalición Canaria, cubriendo **317 de los 350 escaños** del Congreso).

---

## 4. Datos en PostgreSQL local

- **Fuentes oficiales y fiscalizadoras:** 15.
- **Partidos (escrutinio provisional 29-N):** 13 formaciones = **350 / 350 escaños**.
- **Compromisos (`manifesto_commitments`):** 33 (`draft_ai`, 0 `published` todavía).
- **Cola de revisión IA (`ai_review_queue`):** 33 pendientes (`manifesto_extraction`).
- **Normas del BOE (`legal_acts`):** 0 (Fase 1).

---

## 5. Verificaciones ejecutadas

- `npm test`: **12/12 OK** (`@rastropublico/workers`: 7, `@rastropublico/api`: 5).
- `npm run typecheck`: **OK** en los 4 workspaces.
- `npm run build`: **OK** en los 4 workspaces (bundle web generado en `apps/web/dist`).
- Verificación real contra PostgreSQL 18 + Ollama (`qwen3.5:9b`): `db:seed`, `archive-manifestos`, `extract-manifesto` (PP págs. 15–16) y endpoints HTTP de `apps/api/dist/app.js` verificados.

---

## 6. Siguiente hito (Fase 1)

1. Revisar en la pestaña *Curación IA* las propuestas extraídas y lanzar `extract-manifesto` sobre bloques más amplios (con `ollama pull nomic-embed-text` si se quiere activar búsqueda vectorial `pgvector`).
2. Comenzar **Fase 1**: worker de ingesta diaria del BOE (`legal_acts`) y cruce semántico contra `manifesto_commitments`.
