# Benchmarks de modelos locales sobre el baseline BOE (`baseline-v1.json`)

**Fecha:** 2026-12-02  
**Hardware:** Apple M3 Pro · 18 GB memoria unificada (`OLLAMA_MAX_LOADED_MODELS=1`, ejecución secuencial estricta sin solapamiento).  
**Dataset de referencia:** [`docs/boe/baseline-v1.json`](./baseline-v1.json) — **23 cruces reales BOE ↔ compromisos electorales** (noviembre–diciembre 2026) con XML oficial AEBOE cacheado en `data/cache/boe/` (`SHA-256`).  
**Herramienta reproducible:** `npm run worker -- benchmark-boe` (solo lectura sobre PostgreSQL; no modifica `commitment_legal_matches` ni `ai_review_queue`).

---

## 1. Metodología y métricas

El dataset de 23 casos contiene:
- **Verdad sustantiva sin filtro de Gobierno** (`expectedSubstantiveMatchWithoutGovernanceFilter`): **6 positivos** (`#2, #3, #4, #9, #14, #18`) y **17 negativos** (leyes autonómicas/forales, falsos positivos léxicos, actos de alcance puntual y normas no atribuibles). Esta es la tarea exacta que recibe el LLM en `analyzeMatchWithLlm`.
- **Tramo real de producción (Gobierno activo, `n = 10`, PSOE en la XV Legislatura saliente)**: los 10 casos que superan el filtro determinista de `governance.ts` antes de llegar al Nivel 2 (**5 aprobados** `#2, #3, #4, #14, #18` y **5 rechazados** `#1, #11, #12, #13, #19`).
- **Fidelidad literal XML (`verified`)**: cada `boeQuote` devuelta por un modelo con `isValidMatch=true` se comprueba palabra por palabra contra el XML oficial mediante `verifyBoeQuoteAgainstXml` (`verified` = coincidencia literal `sim=1`, `partial` = paráfrasis `≥0,80`, `unverified` = cita inexistente o confundida).
- **TP verificado E2E**: positivos verdaderos cuya cita literal además supera `status="verified"` contra el XML oficial (la métrica decisiva para Rastro Público).

---

## 2. Línea base determinista (Nivel 1 — `xml-tfidf-v1`, coste 0 €)

Informe: [`benchmarks/2026-12-02-deterministic-l1.json`](./benchmarks/2026-12-02-deterministic-l1.json)

- **Casos resueltos como claros:** `3 / 23` (`20 / 23` pasan a Nivel 2).
- **Resultado:** `TP = 2` (`#4`, `#14`), `FP = 1` (`#1`, Ley Foral 16/2026 de Navarra — falso positivo competencial autonómico), `TN = 16`, `FN = 4` → **P = 0,667**, **R = 0,333**, **F1 = 0,444**.
- **Conclusión:** Nivel 1 es conservador y rápido (`0 ms` LLM), pero conviene añadir en una iteración futura un filtro determinista de jurisdicción autonómica/foral antes de dar por bueno un match estatal en Nivel 1.

---

## 3. Ronda 1 (esquema/prompt v1 — hallazgo de producción)

La primera ronda en `--no-think` (`temperature=0.1`) sobre el esquema Zod v1 destapó un problema real en `packages/workers/src/jobs/verify-boe-quotes.ts`:

| Modelo (v1, `--no-think`) | Errores Zod | TP / FP / TN / FN | F1 (válidos) | Citas XML `verified` | Latencia total (mediana) | Informe JSON |
| :--- | ---: | :--- | ---: | ---: | :--- | :--- |
| **`gemma4:12b`** | 1 / 23 | `6 / 6 / 10 / 0` | 0,667 | **12/12 (100 %)** | 285,0 s (12,6 s) | [`2026-12-02-gemma4-12b-nothink.json`](./benchmarks/2026-12-02-gemma4-12b-nothink.json) |
| **`qwen3.5:9b`** | **15 / 23** | `3 / 3 / 2 / 0` | 0,667 | **6/6 (100 %)** | 261,6 s (11,2 s) | [`2026-12-02-qwen35-9b-nothink.json`](./benchmarks/2026-12-02-qwen35-9b-nothink.json) |
| **`granite4.2:8b`** | **20 / 23** | `1 / 2 / 0 / 0` | 0,500 | 3/3 (100 %) | 486,7 s (20,9 s) | [`2026-12-02-granite42-8b-nothink.json`](./benchmarks/2026-12-02-granite42-8b-nothink.json) |

**Causa raíz identificada y corregida en `verify-boe-quotes.ts` (v2):**
1. `rationale.max(500)` descartaba respuestas válidas cuando los modelos se extendían ligeramente (el prompt no indicaba límite de longitud).
2. `boeArticle.max(160)` fallaba con encabezados largos del BOE.
3. `confidence` obligatorio fallaba si el modelo omitía el campo (Ollama `format: "json"` garantiza sintaxis JSON, no JSON Schema).

**Corrección aplicada (v2):** truncado y normalización segura en `BoeLlmAnalysisSchema` (`rationale ≤ 600`, `boeArticle ≤ 160`, `boeQuote ≤ 1200`, `confidence` con fallback `0.5` y normalización de porcentajes) + reglas jurídicas generales en el prompt sobre jurisdicción autonómica/órganos independientes y alcance material. Resultado: **0 errores de esquema en los 3 modelos**.

---

## 4. Ronda 2 (esquema robusto + prompt jurídico v2 — comparativa final)

### 4.1. Comparativa completa sobre los 23 casos y tramo real de producción

| Modelo y perfil (v2) | ERR | Acc (23) | P (23) | R (23) | F1 (23) | Citas XML `verified` | TP verif. E2E (23) | Tramo Gobierno activo (`n=10`, PSOE) | Latencia total (mediana / p95 / max) | Informe JSON |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- | :--- | :--- |
| **`gemma4:12b` (`--no-think`, `t=0.1`)** *(Recomendado)* | **0** | **82,6 %** | 0,625 | **0,833** | 0,714 | **8/8 (100 %)** | **5/6 (83,3 %)** | **Acc 90 % · P 100 % · R 80 % · F1 0,889 (`4/5` verif.)** | 293,7 s (12,9 s / 16,7 s / 17,6 s) | [`2026-12-02-v2-gemma4-12b-nothink.json`](./benchmarks/2026-12-02-v2-gemma4-12b-nothink.json) |
| **`gemma4:12b` (`--think`, `t=0.6`)** | **0** | **87,0 %** | **0,800** | 0,667 | **0,727** | 4/5 (80 %, 1 `partial`) | 3/6 (50,0 %) | Acc 80 % · P 100 % · R 60 % · F1 0,750 (`3/5` verif.) | 1.574,4 s (38,3 s / 175,8 s / **484,3 s**) | [`2026-12-02-v2-gemma4-12b-think.json`](./benchmarks/2026-12-02-v2-gemma4-12b-think.json) |
| **`qwen3.5:9b` (`--no-think`, `t=0.1`)** | **0** | **82,6 %** | 0,750 | 0,500 | 0,600 | **4/4 (100 %)** | 3/6 (50,0 %) | Acc 70 % · **P 100 %** · R 40 % · F1 0,571 (`2/5` verif.) | **214,7 s (9,4 s / 12,7 s / 14,8 s)** | [`2026-12-02-v2-qwen35-9b-nothink.json`](./benchmarks/2026-12-02-v2-qwen35-9b-nothink.json) |
| **`granite4.2:8b` (`--no-think`, `t=0.1`)** | **0** | 78,3 % | 0,556 | **0,833** | 0,667 | **4/9 (44 %)** (`5 unverified`) | 2/6 (33,3 %) | Acc 80 % · P 80 % · R 80 % · F1 0,800 (`2/5` verif.) | 347,1 s (15,3 s / 18,0 s / 20,3 s) | [`2026-12-02-v2-granite42-8b-nothink.json`](./benchmarks/2026-12-02-v2-granite42-8b-nothink.json) |
| **`qwen3.5:9b` (`--think`)** *(abortado en 3 casos)* | — | — | — | — | — | — | — | Inviable en batch (falló `#2` y `#3` igual que `--no-think`) | **92–159 s/caso** (>10× más lento; atascado >4 min con `pp=0`) | *(cancelado tras confirmar patrón en ambos perfiles)* |

### 4.2. Hallazgos clave por modelo

1. **`gemma4:12b` (`--no-think`, `temperature=0.1`) — Ganador claro para producción:**
   - **100 % de citas literales verificadas en el XML oficial (8/8)** y **5/6 positivos verificados E2E** (la mejor cobertura real de toda la comparativa).
   - **0 falsos positivos en el tramo real de Gobierno activo (PSOE, `n=10`)**: descartó correctamente las 2 leyes autonómicas (`#1` Navarra y `#12` Castilla-La Mancha), el reglamento interno del Consejo Superior de Enseñanzas Artísticas (`#11`), la contribución puntual a ONU Mujeres (`#13`) y la orden genérica sin refugios climáticos (`#19`). Solo dejó escapar `#18` (Orden TED/1240/2026 del PNACC) al aplicarse la regla estricta de alcance.
   - Los únicos 3 falsos positivos globales (`#20`, `#21`, `#22`) correspondían a partidos de la oposición (`party_not_in_government`), que **ya quedan filtrados deterministamente antes del LLM por `governance.ts`**.
   - Latencia muy estable en MLX: **12,9 s de mediana**, máximo **17,6 s**, sin bucles ni picos.

2. **`gemma4:12b` (`--think`, `temperature=0.6`) — No compensa para batch diario:**
   - Logró el mayor acierto global sin filtro de Gobierno (`87,0 %`, solo 1 FP en los 23 casos), pero tardó **5,4× más** (`26,2 min` vs `4,9 min`), sufrió un pico de **484 s (~8 min)** de *overthinking* en el caso `#2` (convirtiendo un positivo real en falso negativo), produjo una cita `partial` en `#9` y empeoró el tramo real de Gobierno activo (`F1 = 0,750`, `3/5` verificados frente a `F1 = 0,889`, `4/5` verificados sin thinking).

3. **`qwen3.5:9b` (`--no-think`, `temperature=0.1`) — Alternativa rápida y ultraconservadora:**
   - El más rápido en MLX (**9,4 s de mediana**, `214,7 s` total), **100 % de citas XML verificadas (4/4)** y **0 FP** en el tramo de Gobierno activo.
   - Sin embargo, resulta demasiado restrictivo en avances parciales (`#2` compostaje, `#3` enseñanzas artísticas, `#18` PNACC), bajando el recall al `50 %` (`40 %` en PSOE).
   - En modo `--think` se probó tanto con perfil código (`t=0.6`, `presence_penalty=0`) como con perfil razonamiento (`t=1.0`, `presence_penalty=1.5`): en ambos casos tardó **75–159 s por caso** (y se atascó >4 min en el `#4` con `pp=0`) y siguió fallando `#2` y `#3`, descartando `--think` para este flujo batch.

4. **`granite4.2:8b` (`--no-think`, `temperature=0.1`) — Descartado para extracción de citas BOE:**
   - Además de ser más lento en `llamacpp` (`15,3 s` mediana), cometió un error sistemático grave: en **5 de sus 9 positivos (`#2, #3, #9, #11, #20`) copió en `boeQuote` la cita literal del programa electoral en vez de citar el texto del XML del BOE** (`44 %` verificadas, solo `2/6` E2E). Este hallazgo valida la necesidad de mantener siempre la barrera determinista `verifyBoeQuoteAgainstXml`.

---

## 5. Configuración recomendada para Rastro Público

Para ejecutar el fallback LLM de verificación BOE en local a coste 0 €:

```bash
AI_PROVIDER="ollama"
AI_BASE_URL="http://localhost:11434"
AI_MODEL="gemma4:12b"
AI_THINK="false"
AI_TEMPERATURE="0.1"
```

Comando de referencia:
```bash
npm run worker -- verify-boe-quotes --use-llm --provider=ollama --model=gemma4:12b --no-think --temperature=0.1
```

Y para re-ejecutar el benchmark tras cualquier cambio de prompt o nuevo modelo:
```bash
npm run worker -- benchmark-boe --provider=ollama --model=gemma4:12b --no-think --temperature=0.1 --unload --out=docs/boe/benchmarks/<nombre>.json
```
