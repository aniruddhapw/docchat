import { describe, expect, it } from "vitest";
import { chunkBlocks, embeddingInput, MAX_CHARS, splitLongText, TARGET_CHARS } from "../src/ingest/chunk.js";
import type { Block } from "../src/ingest/types.js";

const para = (text: string, page: number | null = 1): Block => ({ kind: "paragraph", text, page });
const heading = (text: string, page: number | null = 1): Block => ({ kind: "heading", text, page });
const sentence = (n: number) => `Sentence number ${n} talks about clause ${n} of the agreement in some detail.`;

describe("chunkBlocks", () => {
  it("never drops text: every paragraph appears in some chunk", () => {
    // Regression: a short paragraph directly above a heading used to be discarded.
    const blocks: Block[] = [
      heading("Intro"),
      para("Short paragraph right before the next heading."),
      heading("Payment"),
      para("Rent is due on the first of each month."),
      heading("Termination"),
      ...Array.from({ length: 30 }, (_, i) => para(sentence(i), 2)),
    ];
    const all = chunkBlocks(blocks).map((c) => c.content).join("\n");
    for (const b of blocks) if (b.kind === "paragraph") expect(all).toContain(b.text);
  });

  it("keeps chunks under the size limit and records page ranges", () => {
    const blocks = Array.from({ length: 80 }, (_, i) => para(sentence(i), Math.floor(i / 10) + 1));
    const chunks = chunkBlocks(blocks);
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) {
      expect(c.content.length).toBeLessThanOrEqual(TARGET_CHARS + 600);
      expect(c.pageStart).not.toBeNull();
      expect(c.pageEnd!).toBeGreaterThanOrEqual(c.pageStart!);
    }
    expect(chunks.map((c) => c.index)).toEqual(chunks.map((_, i) => i));
  });

  it("labels chunks with the section they start in", () => {
    const blocks: Block[] = [
      heading("Payment"),
      ...Array.from({ length: 40 }, (_, i) => para(sentence(i))),
      heading("Termination"),
      ...Array.from({ length: 40 }, (_, i) => para(sentence(100 + i))),
    ];
    const chunks = chunkBlocks(blocks);
    expect(chunks[0]!.section).toBe("Payment");
    const term = chunks.find((c) => c.content.includes("## Termination"));
    expect(term?.section).toBe("Termination");
    expect(chunks.at(-1)!.section).toBe("Termination");
  });

  it("does not carry overlap from one section into the next", () => {
    const blocks: Block[] = [
      heading("A"),
      ...Array.from({ length: 30 }, (_, i) => para(sentence(i))),
      para("Closing line of section A."),
      heading("B"),
      ...Array.from({ length: 30 }, (_, i) => para(sentence(200 + i))),
    ];
    const chunks = chunkBlocks(blocks);
    const bChunks = chunks.filter((c) => c.section === "B");
    expect(bChunks.length).toBeGreaterThan(0);
    for (const c of bChunks) expect(c.content).not.toContain("Closing line of section A.");
  });

  it("splits big tables by rows and repeats the header in every piece", () => {
    const rows = [["Item", "Amount"], ...Array.from({ length: 200 }, (_, i) => [`Line item ${i}`, `${i * 100}.00`])];
    const chunks = chunkBlocks([{ kind: "table", rows, page: 4 }]);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.content.startsWith("| Item | Amount |")).toBe(true);
    const all = chunks.map((c) => c.content).join("\n");
    expect(all).toContain("| Line item 199 | 19900.00 |");
  });
});

describe("splitLongText", () => {
  it("splits on sentence boundaries and never exceeds the max", () => {
    const text = Array.from({ length: 100 }, (_, i) => sentence(i)).join(" ");
    const pieces = splitLongText(text);
    expect(pieces.length).toBeGreaterThan(1);
    for (const p of pieces) expect(p.length).toBeLessThanOrEqual(MAX_CHARS);
    expect(pieces.join(" ").replace(/\s+/g, " ")).toBe(text);
  });

  it("hard-wraps text with no sentence breaks", () => {
    const pieces = splitLongText("x".repeat(MAX_CHARS * 3));
    for (const p of pieces) expect(p.length).toBeLessThanOrEqual(MAX_CHARS);
  });
});

describe("embeddingInput", () => {
  it("prefixes document title and section", () => {
    const input = embeddingInput("Lease.pdf", { index: 0, content: "Body", pageStart: 1, pageEnd: 1, section: "Rent" });
    expect(input).toBe("Document: Lease.pdf\nSection: Rent\n\nBody");
  });
});
