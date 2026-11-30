# Estado actual — Rastro Público

**Última actualización:** 2026-11-30  
**Fase activa:** Fase 0 (Cimientos y línea base electoral 29-N 2026)

---

## 1. Resumen ejecutivo

La infraestructura base del monorepo está operativa y `npm run typecheck` pasa sin errores en los cuatro workspaces (`@rastropublico/db`, `@rastropublico/workers`, `@rastropublico/api`, `@rastropublico/web`).

El esquema inicial de PostgreSQL + `pgvector`, la semilla de fuentes oficiales y partidos del 29-N, el archivador de PDFs con `SHA-256`, la capa de IA agnóstica, la API de lectura y la primera versión del panel web están implementados. Todavía no se han extraído compromisos con IA ni existen endpoints de escritura para aprobar propuestas en la cola de curación.

---

## 2. Estado por componente

| Componente | Estado | Qué está hecho | Pendiente inmediato |
| :--- | :--- | :--- | :--- |
| **`packages/db`** | Operativo | 8 tablas en Drizzle (`schema.ts`) con soporte `pgvector` (768 dims). `seed.ts` idempotente con 15 fuentes, 9 formaciones y 8 fichas de programas. | Actualizar datos definitivos tras voto CERA/investidura; migraciones formales cuando el esquema se estabilice. |
| **`packages/workers`** | Parcial (Fase 0) | CLI (`cli.ts`), job `archive-manifestos` ejecutado con éxito y auditoría en `ingestion_runs`. Capa IA agnóstica lista (`ollama`, `openai-compatible`, `gemini`). | Añadir job `extract-manifesto` (lectura de PDFs + extracción estructurada + embeddings) y conectar los proveedores de IA. |
| **`apps/api`** | Operativo (solo lectura) | Hono ejecutable en Node local (`:3001`) y Netlify Functions v2. Endpoints `GET`: `/api/health`, `/api/overview`, `/api/parties`, `/api/manifestos`, `/api/sources`, `/api/admin/review-queue`. | Añadir autenticación y endpoints de escritura para aprobar, editar y rechazar elementos de `ai_review_queue`. |
| **`apps/web`** | Operativo (solo lectura) | React 19 + Vite con 4 KPIs y 4 pestañas (*Resumen 29-N*, *Programas*, *Fuentes oficiales*, *Curación IA*). Proxy `/api` configurado en dev. | Controles interactivos de curación, vista de compromisos extraídos y filtros/búsqueda. |
| **Despliegue / CI** | Base lista | `netlify.toml` configurado para publicar `apps/web/dist` y enrutar `/api/*` a Functions. | Añadir CI (typecheck/build/tests) y configurar base de datos gestionada para producción. |

---

## 3. Archivo de programas electorales (`docs/programas/2026-11-29/`)

Última actualización del manifiesto (`manifest.json`): `2026-11-30T15:27:39Z`.

| Partido | Estado | Tamaño | SHA-256 (prefijo) | Observaciones |
| :--- | :--- | ---: | :--- | :--- |
| **PP** | `archived` | 11,71 MB (12.279.932 B) | `cea8f2a05227…` | PDF oficial descargado y verificado. |
| **PSOE** | `archived` | 11,43 MB (11.983.706 B) | `e9c834133953…` | PDF oficial descargado y verificado. |
| **Vox** | `archived` | 13,86 MB (14.536.418 B) | `065abf6720be…` | PDF oficial descargado y verificado. |
| **ERC** | `needs_manual_pdf` | — | — | Falta URL directa o descarga manual del PDF. |
| **Frente Amplio** | `needs_manual_pdf` | — | — | Falta URL directa o descarga manual del PDF (151 págs.). |
| **EH Bildu** | `needs_manual_pdf` | — | — | Falta URL directa o descarga manual del PDF. |
| **Junts** | `needs_manual_pdf` | — | — | Falta URL directa o descarga manual del PDF. |
| **PNV** | `needs_manual_pdf` | — | — | Falta URL directa o descarga manual del PDF. |

**Cobertura actual:** 3 de 8 programas archivados (0 compromisos extraídos todavía).

---

## 4. Datos sembrados en base de datos

- **Fuentes oficiales y fiscalizadoras:** 15 (`boe`, `congreso`, `senado`, `placsp`, `bdns`, `igae-invente`, `aeat`, `bde`, `airef`, `sepi`, `cnmv`, `tribunal-cuentas`, `tribunal-constitucional`, `oci`, `cis`).
- **Partidos (escrutinio provisional 29-N):** 9 registros que suman **338 de 350 escaños** del Congreso (PP 132, PSOE 116, Vox 52, ERC 11, Frente Amplio 10, EH Bildu 7, Junts 5, PNV 3, UPN-PP 2). Pendientes de voto CERA, escrutinio general y resto de escaños.
- **Compromisos (`manifesto_commitments`):** 0.
- **Normas del BOE (`legal_acts`):** 0.
- **Cola de revisión IA (`ai_review_queue`):** 0.

---

## 5. Verificaciones ejecutadas

- `npm run typecheck`: **OK** en los 4 workspaces (`db`, `workers`, `api`, `web`).
- Compilación previa (`dist/`): generada en los 4 workspaces.
- Tests automatizados: **no implementados todavía**.

---

## 6. Próximos pasos inmediatos

1. Conseguir e indexar los 5 PDFs faltantes en `docs/programas/2026-11-29/` y volver a ejecutar `npm run worker -- archive-manifestos`.
2. Implementar el worker `extract-manifesto` usando `packages/workers/src/ai/provider.ts` para poblar `manifesto_commitments` y `ai_review_queue` con los programas ya archivados (PP, PSOE, Vox).
3. Habilitar acciones de revisión (aprobar / editar / rechazar) con protección de acceso en `/api/admin/review-queue` y en la pestaña *Curación IA*.
4. Añadir los primeros tests unitarios y configuración básica de CI.
