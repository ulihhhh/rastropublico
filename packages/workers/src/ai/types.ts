import type { ZodType, ZodTypeDef } from 'zod';

export type AIProviderKind = 'ollama' | 'openai-compatible' | 'gemini';

export interface AIConfig {
  provider: AIProviderKind;
  baseUrl: string;
  model: string;
  embeddingModel: string;
  embeddingDimensions?: number;
  apiKey?: string;
  think?: boolean;
  temperature?: number;
  presencePenalty?: number;
}

export interface AIProvider {
  readonly kind: AIProviderKind;
  readonly model: string;
  readonly embeddingModel: string;
  readonly embeddingDimensions: number;
  generateStructured<T>(input: {
    system: string;
    prompt: string;
    schema: ZodType<T, ZodTypeDef, unknown>;
  }): Promise<T>;
  embed(text: string): Promise<number[]>;
  embedBatch(texts: string[]): Promise<number[][]>;
}
