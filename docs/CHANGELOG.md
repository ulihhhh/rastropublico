# Changelog

Todos los cambios relevantes de **Rastro Público** se documentan en este archivo.

El formato está basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y el proyecto sigue [Versionado Semántico](https://semver.org/lang/es/).

## [Unreleased]

### Planificado
- Descarga e indexación de los 5 programas electorales pendientes del 29-N (ERC, Frente Amplio, EH Bildu, Junts, PNV).
- Worker de extracción de compromisos atómicos con citas literales y embeddings `pgvector` (`extract-manifesto`).
- Acciones autenticadas de curación (aprobar, editar, rechazar) en `/api/admin/review-queue` y en la interfaz web.
- Ingesta diaria de disposiciones del BOE (Fase 1).

## [0.1.0] - 2026-11-30

### Añadido
- **Monorepo TypeScript** con npm workspaces (`packages/db`, `packages/workers`, `apps/api`, `apps/web`), scripts globales de `build`, `typecheck` y `db:*`, y configuración de despliegue para Netlify (`netlify.toml`).
- **Esquema PostgreSQL 18 + Drizzle + `pgvector`** (`packages/db/src/schema.ts`) con 8 tablas: `sources`, `parties`, `manifesto_documents`, `manifesto_commitments`, `organizations`, `legal_acts`, `ai_review_queue` e `ingestion_runs`.
- **Semilla inicial del 29-N 2026** (`packages/db/src/seed.ts`) con 15 fuentes oficiales y fiscalizadoras, 9 partidos/coaliciones con escrutinio provisional del Congreso y 8 fichas de programas electorales.
- **Worker de archivado programático** (`packages/workers/src/jobs/archive-manifestos.ts`) con descarga verificada de PDFs, cálculo de huella `SHA-256`, generación de `docs/programas/2026-11-29/manifest.json` y registro en `ingestion_runs`.
- **Archivo inicial de programas del 29-N** (`docs/programas/2026-11-29/`): PDFs originales verificados de PP, PSOE y Vox.
- **Capa de IA agnóstica** (`packages/workers/src/ai/`) compatible con `ollama`, `openai-compatible` y `gemini`, con salida estructurada validada con Zod y embeddings de 768 dimensiones.
- **API HTTP con Hono** (`apps/api`) ejecutable en Node local y como Netlify Function v2, con endpoints de consulta `/api/health`, `/api/overview`, `/api/parties`, `/api/manifestos`, `/api/sources` y `/api/admin/review-queue`.
- **Frontend React 19 + Vite** (`apps/web`) con indicadores generales y 4 pestañas (*Resumen 29-N*, *Programas*, *Fuentes oficiales*, *Curación IA*).
- **Documentación del proyecto:** `README.md`, `docs/PLAN.md`, `docs/CURRENT_STATE.md` y `docs/CHANGELOG.md`.
