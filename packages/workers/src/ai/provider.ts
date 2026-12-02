import type { ZodType, ZodTypeDef } from 'zod';
import type { AIConfig, AIProvider, AIProviderKind } from './types.js';

export const DEFAULT_EMBEDDING_DIMENSIONS = 768;

export function normalizeEmbeddingVector(raw: number[], targetDims: number): number[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error('Vector de embedding vacío');
  }
  if (raw.length < targetDims) {
    throw new Error(
      `Dimensión de embedding insuficiente: recibidas ${raw.length}, esperadas ${targetDims}`,
    );
  }
  const sliced = raw.length === targetDims ? raw : raw.slice(0, targetDims);
  let normSq = 0;
  for (let i = 0; i < sliced.length; i += 1) {
    normSq += sliced[i] * sliced[i];
  }
  const norm = Math.sqrt(normSq);
  if (norm === 0) return sliced;
  return sliced.map((v) => v / norm);
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = match ? match[1].trim() : trimmed;
  try {
    JSON.parse(candidate);
    return candidate;
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return candidate.slice(firstBrace, lastBrace + 1);
    }
    return candidate;
  }
}

class OllamaProvider implements AIProvider {
  readonly kind: AIProviderKind = 'ollama';
  readonly model: string;
  readonly embeddingModel: string;
  readonly embeddingDimensions: number;
  private readonly baseUrl: string;
  private readonly think?: boolean;
  private readonly temperature: number;
  private readonly presencePenalty?: number;

  constructor(cfg: AIConfig) {
    this.baseUrl = cfg.baseUrl.replace(/\/$/, '');
    this.model = cfg.model;
    this.embeddingModel = cfg.embeddingModel;
    this.embeddingDimensions = cfg.embeddingDimensions ?? DEFAULT_EMBEDDING_DIMENSIONS;
    this.think = cfg.think;
    this.temperature = cfg.temperature ?? 0.1;
    this.presencePenalty = cfg.presencePenalty;
  }

  async generateStructured<T>(input: {
    system: string;
    prompt: string;
    schema: ZodType<T, ZodTypeDef, unknown>;
  }): Promise<T> {
    const options: Record<string, number> = { temperature: this.temperature };
    if (this.presencePenalty !== undefined) {
      options.presence_penalty = this.presencePenalty;
    }
    const res = await fetch(`${this.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: this.model,
        stream: false,
        format: 'json',
        ...(this.think !== undefined ? { think: this.think } : {}),
        options,
        messages: [
          { role: 'system', content: input.system },
          { role: 'user', content: input.prompt },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(`Ollama error (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as { message?: { content?: string } };
    const parsed = JSON.parse(stripJsonFences(data.message?.content ?? '{}'));
    return input.schema.parse(parsed);
  }

  async embedBatch(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const res = await fetch(`${this.baseUrl}/api/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: this.embeddingModel,
        input: texts,
        dimensions: this.embeddingDimensions,
      }),
    });
    if (!res.ok) {
      throw new Error(`Ollama embed error (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as { embeddings?: number[][] };
    if (!data.embeddings || data.embeddings.length !== texts.length) {
      throw new Error(
        `Ollama devolvió ${data.embeddings?.length ?? 0} embeddings para ${texts.length} textos`,
      );
    }
    return data.embeddings.map((vec) => normalizeEmbeddingVector(vec, this.embeddingDimensions));
  }

  async embed(text: string): Promise<number[]> {
    const [vec] = await this.embedBatch([text]);
    return vec;
  }
}

class OpenAICompatibleProvider implements AIProvider {
  readonly kind: AIProviderKind = 'openai-compatible';
  readonly model: string;
  readonly embeddingModel: string;
  readonly embeddingDimensions: number;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly think?: boolean;
  private readonly temperature: number;
  private readonly presencePenalty?: number;

  constructor(cfg: AIConfig) {
    this.baseUrl = cfg.baseUrl.replace(/\/$/, '');
    this.model = cfg.model;
    this.embeddingModel = cfg.embeddingModel;
    this.embeddingDimensions = cfg.embeddingDimensions ?? DEFAULT_EMBEDDING_DIMENSIONS;
    this.apiKey = cfg.apiKey ?? '';
    this.think = cfg.think;
    this.temperature = cfg.temperature ?? 0.1;
    this.presencePenalty = cfg.presencePenalty;
  }

  async generateStructured<T>(input: {
    system: string;
    prompt: string;
    schema: ZodType<T, ZodTypeDef, unknown>;
  }): Promise<T> {
    const payload: Record<string, unknown> = {
      model: this.model,
      temperature: this.temperature,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: input.system },
        { role: 'user', content: input.prompt },
      ],
    };
    if (this.presencePenalty !== undefined) {
      payload.presence_penalty = this.presencePenalty;
    }
    if (this.think === false) {
      payload.reasoning_effort = 'none';
    }

    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error(`OpenAI-compatible error (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content ?? '{}';
    return input.schema.parse(JSON.parse(stripJsonFences(content)));
  }

  async embedBatch(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const res = await fetch(`${this.baseUrl}/embeddings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: this.embeddingModel,
        input: texts,
        dimensions: this.embeddingDimensions,
      }),
    });
    if (!res.ok) {
      throw new Error(`OpenAI-compatible embed error (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as {
      data?: Array<{ index?: number; embedding?: number[] }>;
    };
    const items = data.data ?? [];
    if (items.length !== texts.length) {
      throw new Error(
        `Endpoint de embeddings devolvió ${items.length} vectores para ${texts.length} textos`,
      );
    }
    const sorted = [...items].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    return sorted.map((item) => {
      if (!item.embedding) throw new Error('Embedding endpoint returned empty item');
      return normalizeEmbeddingVector(item.embedding, this.embeddingDimensions);
    });
  }

  async embed(text: string): Promise<number[]> {
    const [vec] = await this.embedBatch([text]);
    return vec;
  }
}

class GeminiProvider implements AIProvider {
  readonly kind: AIProviderKind = 'gemini';
  readonly model: string;
  readonly embeddingModel: string;
  readonly embeddingDimensions: number;
  private readonly apiKey: string;
  private readonly temperature: number;

  constructor(cfg: AIConfig) {
    if (!cfg.apiKey) {
      throw new Error('AI_API_KEY es obligatoria para el proveedor gemini');
    }
    this.apiKey = cfg.apiKey;
    this.model = cfg.model;
    this.embeddingModel = cfg.embeddingModel;
    this.embeddingDimensions = cfg.embeddingDimensions ?? DEFAULT_EMBEDDING_DIMENSIONS;
    this.temperature = cfg.temperature ?? 0.1;
  }

  async generateStructured<T>(input: {
    system: string;
    prompt: string;
    schema: ZodType<T, ZodTypeDef, unknown>;
  }): Promise<T> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: input.system }] },
        contents: [{ role: 'user', parts: [{ text: input.prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: this.temperature,
        },
      }),
    });
    if (!res.ok) {
      throw new Error(`Gemini error (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const content = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
    return input.schema.parse(JSON.parse(stripJsonFences(content)));
  }

  async embed(text: string): Promise<number[]> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.embeddingModel)}:embedContent?key=${encodeURIComponent(this.apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: { parts: [{ text }] },
        outputDimensionality: this.embeddingDimensions,
      }),
    });
    if (!res.ok) {
      throw new Error(`Gemini embed error (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as { embedding?: { values?: number[] } };
    if (!data.embedding?.values) {
      throw new Error('Gemini did not return an embedding vector');
    }
    return normalizeEmbeddingVector(data.embedding.values, this.embeddingDimensions);
  }

  async embedBatch(texts: string[]): Promise<number[][]> {
    const out: number[][] = [];
    for (const t of texts) {
      out.push(await this.embed(t));
    }
    return out;
  }
}

function parseOptionalBool(raw: string | undefined): boolean | undefined {
  if (!raw) return undefined;
  const v = raw.trim().toLowerCase();
  if (v === 'true' || v === '1' || v === 'yes') return true;
  if (v === 'false' || v === '0' || v === 'no') return false;
  return undefined;
}

function parseOptionalNum(raw: string | undefined): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

export function createAIProvider(overrides?: Partial<AIConfig>): AIProvider {
  const provider = (overrides?.provider ??
    process.env.AI_PROVIDER ??
    'ollama') as AIProviderKind;

  const cfg: AIConfig = {
    provider,
    baseUrl:
      overrides?.baseUrl ??
      process.env.AI_BASE_URL ??
      (provider === 'ollama' ? 'http://localhost:11434' : 'http://localhost:1234/v1'),
    model:
      overrides?.model ??
      process.env.AI_MODEL ??
      (provider === 'gemini' ? 'gemini-2.5-flash' : 'gemma4:12b'),
    embeddingModel:
      overrides?.embeddingModel ??
      process.env.AI_EMBEDDING_MODEL ??
      (provider === 'gemini' ? 'text-embedding-004' : 'embeddinggemma'),
    embeddingDimensions:
      overrides?.embeddingDimensions ??
      parseOptionalNum(process.env.AI_EMBEDDING_DIMENSIONS) ??
      DEFAULT_EMBEDDING_DIMENSIONS,
    apiKey: overrides?.apiKey ?? process.env.AI_API_KEY,
    think: overrides?.think ?? parseOptionalBool(process.env.AI_THINK),
    temperature: overrides?.temperature ?? parseOptionalNum(process.env.AI_TEMPERATURE),
    presencePenalty:
      overrides?.presencePenalty ?? parseOptionalNum(process.env.AI_PRESENCE_PENALTY),
  };

  if (cfg.provider === 'ollama') return new OllamaProvider(cfg);
  if (cfg.provider === 'gemini') return new GeminiProvider(cfg);
  return new OpenAICompatibleProvider(cfg);
}
