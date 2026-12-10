import OpenAI from "openai";
import { config } from "../config.js";

export const openai = new OpenAI({ apiKey: config.OPENAI_API_KEY, maxRetries: 4, timeout: 60_000 });

export const EMBEDDING_DIMS = 1536;
const EMBED_BATCH = 96;

/** Embed texts in batches, preserving order. */
export async function embed(texts: string[]): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += EMBED_BATCH) {
    const batch = texts.slice(i, i + EMBED_BATCH);
    const res = await openai.embeddings.create({ model: config.OPENAI_EMBEDDING_MODEL, input: batch });
    const sorted = [...res.data].sort((a, b) => a.index - b.index);
    for (const d of sorted) {
      if (d.embedding.length !== EMBEDDING_DIMS) {
        throw new Error(`Embedding model returned ${d.embedding.length} dims; expected ${EMBEDDING_DIMS}`);
      }
      out.push(d.embedding);
    }
  }
  return out;
}

/** pgvector literal for a parameterised query. */
export function toVectorLiteral(v: number[]): string {
  return `[${v.join(",")}]`;
}
