import { vi } from "vitest";
import type { Passage } from "../../src/rag/retrieve.js";

/**
 * Replace every OpenAI call so the tests are free, fast and deterministic.
 * Everything else (routes, SQL, retrieval, worker, verification) is the real code.
 */

/** Bag-of-words vector: texts sharing words get similar vectors, like a real embedding. */
function fakeEmbedding(text: string): number[] {
  const v = new Array<number>(1536).fill(0);
  for (const word of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    let h = 0;
    for (const ch of word) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    v[h % 1536]! += 1;
  }
  const norm = Math.hypot(...v) || 1;
  return v.map((x) => x / norm);
}

vi.mock("../../src/lib/openai.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/openai.js")>()),
  embed: async (texts: string[]) => texts.map(fakeEmbedding),
}));

vi.mock("../../src/ingest/summarize.js", () => ({
  summarizeDocument: async () => ({ summary: "Test summary.", suggestedQuestions: ["What does it say?"] }),
}));

/** Every set of passages the (fake) model was shown, so tests can inspect them. */
export const shownToModel: Passage[][] = [];

vi.mock("../../src/rag/answer.js", () => ({
  standaloneQuestion: async (question: string) => question,
  streamAnswer: async (_q: string, _s: string, passages: Passage[], onDelta: (t: string) => void) => {
    shownToModel.push(passages);
    // Quote the top passage and cite it, like a well-behaved model.
    const text = `${passages[0]!.content.slice(0, 200)} [1]`;
    onDelta(text);
    return { text, notFound: false };
  },
}));
