/**
 * Gemini API provider for VITA knowledge-base embeddings (gemini-embedding-2,
 * 1536 dimensions) and grounded answer drafting (gemini-helium via the
 * Interactions API with store: false).
 *
 * Security boundaries:
 * - Reads GEMINI_API_KEY, GEMINI_BASE_URL, and VITA_ASSISTANT_GEMINI_MODEL only
 *   from server environment variables.
 * - Never sends prompts or embeddings when GEMINI_API_KEY is unset.
 * - Sets store: false on interactions so user questions are never retained.
 * - Embeds gemini-embedding-2 chunks individually with bounded concurrency,
 *   because passing multiple inputs in one call aggregates them into a single
 *   multimodal vector.
 */

import { GoogleGenAI } from '@google/genai';
import { createLogger } from '../../platform/logger.service';

const log = createLogger('geminiKnowledgeProvider');

export const KNOWLEDGE_EMBEDDING_MODEL = 'gemini-embedding-2' as const;
export const KNOWLEDGE_EMBEDDING_DIMENSIONS = 1536 as const;
export const DEFAULT_GENERATION_MODEL = 'gemini-helium' as const;
export const GEMINI_EMBED_MAX_CONCURRENCY = 5;

const ALLOWED_GENERATION_MODELS = new Set<string>([
  'gemini-helium',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-3.5-flash-lite',
]);

const LEGACY_MODEL_PATTERN = /^gemini-(?:1\.5|2\.0|2\.5)-|^gemini-4-argon$/i;

export interface EmbeddingDocumentInput {
  title: string;
  content: string;
}

export interface GroundedDraftRequest {
  system: string;
  user: string;
}

export interface GeminiClientLike {
  models: {
    embedContent(params: {
      model: string;
      contents: string;
      config: { outputDimensionality: number };
    }): Promise<{ embeddings?: Array<{ values?: unknown }> }>;
  };
  interactions: {
    create(params: {
      model: string;
      system_instruction: string;
      input: string;
      store: boolean;
      generation_config: {
        temperature: number;
        max_output_tokens: number;
      };
    }): Promise<{ output_text?: string | null }>;
  };
}

export interface GeminiKnowledgeProvider {
  readonly embeddingModel: typeof KNOWLEDGE_EMBEDDING_MODEL;
  readonly dimensions: typeof KNOWLEDGE_EMBEDDING_DIMENSIONS;
  readonly generationModel: string;
  embedQuery(query: string): Promise<number[]>;
  embedDocuments(items: readonly EmbeddingDocumentInput[]): Promise<number[][]>;
  generateGroundedDraft(request: GroundedDraftRequest): Promise<string>;
}

export function resolveGenerationModel(rawModel?: string): string {
  const candidate = rawModel?.trim();
  if (!candidate) return DEFAULT_GENERATION_MODEL;
  if (ALLOWED_GENERATION_MODELS.has(candidate)) return candidate;
  if (LEGACY_MODEL_PATTERN.test(candidate)) {
    log.warn('Substituting legacy Gemini model with gemini-helium', {
      requestedModel: candidate,
      substitutedModel: DEFAULT_GENERATION_MODEL,
    });
    return DEFAULT_GENERATION_MODEL;
  }
  log.warn('Unknown VITA_ASSISTANT_GEMINI_MODEL; using gemini-helium', {
    requestedModel: candidate,
    substitutedModel: DEFAULT_GENERATION_MODEL,
  });
  return DEFAULT_GENERATION_MODEL;
}

export function formatEmbeddingQuery(query: string): string {
  const trimmed = query.trim();
  return trimmed.startsWith('task:')
    ? trimmed
    : `task: question answering | query: ${trimmed}`;
}

export function formatEmbeddingDocument(title: string, text: string): string {
  const safeTitle = title.trim() || 'VITA tax guidance';
  const safeText = text.trim();
  return safeText.startsWith('title:')
    ? safeText
    : `title: ${safeTitle} | text: ${safeText}`;
}

export function validateEmbeddingVector(
  vector: unknown,
  label = 'embedding',
  expectedDimensions: number = KNOWLEDGE_EMBEDDING_DIMENSIONS,
): number[] {
  if (!Array.isArray(vector) || vector.length !== expectedDimensions) {
    throw new Error(
      `${label} returned an invalid embedding length (expected ${expectedDimensions}, got ${
        Array.isArray(vector) ? vector.length : typeof vector
      }).`,
    );
  }
  const validated = new Array<number>(expectedDimensions);
  for (let i = 0; i < expectedDimensions; i += 1) {
    const value = Number(vector[i]);
    if (!Number.isFinite(value)) {
      throw new Error(`${label} returned a non-finite value at index ${i}.`);
    }
    validated[i] = value;
  }
  return validated;
}

export function formatPgVector(
  vector: number[],
  expectedDimensions: number = KNOWLEDGE_EMBEDDING_DIMENSIONS,
): string {
  const checked = validateEmbeddingVector(vector, 'pgvector', expectedDimensions);
  return `[${checked.join(',')}]`;
}

function normalizeGeminiBaseUrl(raw?: string): string | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  const parsed = new URL(value);
  const local =
    parsed.hostname === 'localhost' ||
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === '::1';
  if (
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && local))
  ) {
    throw new Error(
      'GEMINI_BASE_URL must use HTTPS (or HTTP on localhost for testing).',
    );
  }
  return parsed.href.replace(/\/+$/, '');
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  const runners = Array.from({ length: workerCount }, async () => {
    while (true) {
      const current = nextIndex;
      nextIndex += 1;
      if (current >= items.length) return;
      results[current] = await worker(items[current]!, current);
    }
  });
  await Promise.all(runners);
  return results;
}

export function createGeminiKnowledgeProvider(options?: {
  apiKey?: string;
  baseUrl?: string;
  generationModel?: string;
  client?: GeminiClientLike;
}): GeminiKnowledgeProvider | null {
  const apiKey = (options?.apiKey ?? process.env.GEMINI_API_KEY)?.trim();
  if (!options?.client && !apiKey) return null;

  const baseUrl = normalizeGeminiBaseUrl(
    options?.baseUrl ?? process.env.GEMINI_BASE_URL,
  );
  const generationModel = resolveGenerationModel(
    options?.generationModel ?? process.env.VITA_ASSISTANT_GEMINI_MODEL,
  );

  const client: GeminiClientLike =
    options?.client ??
    (new GoogleGenAI({
      apiKey,
      ...(baseUrl ? { httpOptions: { baseUrl } } : {}),
    }) as unknown as GeminiClientLike);

  async function embedSingle(contents: string, label: string): Promise<number[]> {
    const response = await client.models.embedContent({
      model: KNOWLEDGE_EMBEDDING_MODEL,
      contents,
      config: { outputDimensionality: KNOWLEDGE_EMBEDDING_DIMENSIONS },
    });
    const values = response.embeddings?.[0]?.values;
    return validateEmbeddingVector(
      values,
      label,
      KNOWLEDGE_EMBEDDING_DIMENSIONS,
    );
  }

  return {
    embeddingModel: KNOWLEDGE_EMBEDDING_MODEL,
    dimensions: KNOWLEDGE_EMBEDDING_DIMENSIONS,
    generationModel,
    async embedQuery(query: string): Promise<number[]> {
      return embedSingle(
        formatEmbeddingQuery(query),
        `${KNOWLEDGE_EMBEDDING_MODEL} query`,
      );
    },
    async embedDocuments(
      items: readonly EmbeddingDocumentInput[],
    ): Promise<number[][]> {
      if (items.length === 0) return [];
      return mapWithConcurrency(
        items,
        GEMINI_EMBED_MAX_CONCURRENCY,
        (item, index) =>
          embedSingle(
            formatEmbeddingDocument(item.title, item.content),
            `${KNOWLEDGE_EMBEDDING_MODEL} document[${index}]`,
          ),
      );
    },
    async generateGroundedDraft(request: GroundedDraftRequest): Promise<string> {
      const interaction = await client.interactions.create({
        model: generationModel,
        system_instruction: request.system,
        input: request.user,
        store: false,
        generation_config: {
          temperature: 0,
          max_output_tokens: 2048,
        },
      });
      return typeof interaction.output_text === 'string'
        ? interaction.output_text
        : '';
    },
  };
}

export function isGeminiKnowledgeConfigured(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return Boolean(env.GEMINI_API_KEY?.trim());
}
