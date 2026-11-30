# Estado actual — Rastro Público

**Última actualización:** 2026-11-30  
**Fase activa:** Fase 0 completada (con primera extracción completa de referencia de los 6 programas archivados)

---

## 1. Resumen ejecutivo

Toda la arquitectura y los flujos de **Fase 0** están implementados, verificados y poblados con una primera base completa de referencia:

- `npm test` (22 tests unitarios en `api` y `workers`), `npm run typecheck` y `npm run build` pasan sin errores en los 4 workspaces.
- La línea base del Congreso refleja **los 350 de 350 escaños** provisionales del 29-N (13 partidos/coaliciones).
- Hay **6 de 12 programas electorales archivados y extraídos** con hash `SHA-256` y conteo de páginas exacto (`unpdf`), cubriendo **317 de los 350 escaños**.
- **2.772 compromisos electorales atómicos** extraídos con Antigravity (workflow paralelo de 65 bloques) usando la taxonomía afinada de **17 áreas** (incluida `administracion_publica`), puntuados con el **ranking heurístico explicable** (**534 relevancia alta**, **1.678 media**, **560 baja**) y **verificados literalmente contra los 6 PDFs originales** con `verify-quotes` (**2.758 citas verificadas — 99,49 %**; solo **14 `unverified`** para revisión manual), respaldados en `docs/programas/2026-11-29/commitments-29n-draft.json`.
- La API y el frontend ofrecen **curación avanzada**: filtros por partido, área, acción, relevancia, verificación de cita, confianza y búsqueda; ordenación y paginación (`25/50/100`); edición manual del nivel de relevancia; aprobación/rechazo en lote (`bulk-decision`), aprobación por filtro sobre citas verificadas (`approve-by-filter`) y atajos de teclado (`J/K`, `A`, `E`, `R`, `X`).

---

## 2. Estado por componente

| Componente | Estado | Qué está hecho | Pendiente |
| :--- | :--- | :--- | :--- |
| **`packages/db`** | Operativo | 8 tablas en Drizzle (`schema.ts`) con `pgvector` (768 dims). `seed.ts` idempotente con 15 fuentes, 13 partidos (350 escaños) y 12 fichas programáticas. | Actualizar resultados definitivos tras CERA, `roleStatus` tras investidura y pactos de gobierno. |
| **`packages/workers`** | Operativo (Fase 0) | Jobs `archive-manifestos` (autodetección filtrada + `SHA-256` + conteo de páginas), `extract-manifesto` (IA configurable con taxonomía de 17 áreas) e `import-commitments` (importación validada con Zod, deduplicación y reemplazo seguro de borradores). 7 tests unitarios. | Generar embeddings `pgvector` (768 dims) para habilitar búsqueda semántica y añadir workers de Fase 1 (BOE). |
| **`apps/api`** | Operativo | Hono + adaptador Netlify Functions v2. Endpoints: `/api/health`, `/api/overview`, `/api/parties`, `/api/manifestos`, `/api/commitments` (con filtros y búsqueda), `/api/sources`, `/api/admin/review-queue` y `POST /api/admin/review-queue/:id/decision` (transaccional + `ADMIN_API_TOKEN`). 5 tests unitarios. | Endpoints de Fase 1 (`legal_acts` / BOE y cruces con compromisos). |
| **`apps/web`** | Operativo | React 19 + Vite con 4 KPIs y 5 pestañas: *Resumen 29-N*, *Programas* (con págs.), *Compromisos* (buscador + filtros en 17 áreas), *Fuentes oficiales* y *Curación IA* interactiva. Arranque unificado con `npm run dev` (`scripts/dev.mjs`). | Vistas públicas de Fase 1 (BOE, comparador entre partidos, cumplimiento). |
| **Despliegue / CI** | Base lista | `netlify.toml` configurado y repositorio público en GitHub (`ulihhhh/rastropublico`). | Añadir workflow de GitHub Actions (test/typecheck/build) y PostgreSQL gestionado para producción. |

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
- **Compromisos (`manifesto_commitments`):** 2.772 (`draft_ai`, 0 `published` todavía).
- **Cola de revisión IA (`ai_review_queue`):** 2.772 pendientes (`manifesto_extraction`, `antigravity/antigravity-flash-workflow`).
- **Normas del BOE (`legal_acts`):** 0 (Fase 1).

---

## 5. Verificaciones ejecutadas

- `npm test`: **22/22 OK** (`@rastropublico/workers`: 12, `@rastropublico/api`: 10).
- `npm run typecheck`: **OK** en los 4 workspaces.
- `npm run build`: **OK** en los 4 workspaces.
- Migraciones `0001_add_commitment_relevance.sql` y `0002_add_quote_verification.sql`, `score-commitments` (534 Alta, 1.678 Media, 560 Baja) y `verify-quotes --fix-pages` (**2.758/2.772 verificadas literalmente — 99,49 %**, 14 `unverified`) ejecutados sobre PostgreSQL 18.

---

## 6. Siguiente hito (Fase 1)

1. Generar embeddings (`pgvector`) sobre los 2.772 compromisos para activar búsqueda semántica y cruce automático.
2. Comenzar **Fase 1**: worker de ingesta diaria del BOE (`legal_acts`) y cruce semántico contra `manifesto_commitments`.
3. Añadir soporte de origen de compromisos más allá de `manifesto_documents` cuando llegue el acuerdo de investidura y compromisos del mandato.
