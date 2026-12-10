import { tableToMarkdown, type Block } from "./types.js";

export interface Chunk {
  index: number;
  content: string;
  pageStart: number | null;
  pageEnd: number | null;
  /** Nearest heading above the chunk, used for citations and embedding context. */
  section: string | null;
}

/** Roughly 400–600 tokens: small enough to cite precisely, big enough to carry context. */
export const TARGET_CHARS = 1800;
export const MAX_CHARS = 2600;
const OVERLAP_MAX_CHARS = 500;

interface Unit {
  text: string;
  page: number | null;
  /** Paragraph units may be repeated at the start of the next chunk as overlap. */
  overlappable: boolean;
  heading?: string;
}

/**
 * Pack blocks into chunks that stay within one section where possible.
 * Tables are split by rows, and every piece repeats the header row so a
 * chunk holding "Europe | 2,310,000" still says which column is FY2023.
 */
export function chunkBlocks(blocks: Block[]): Chunk[] {
  const chunks: Chunk[] = [];
  let current: Unit[] = [];
  // Short trailing paragraph of the previous chunk, repeated at the start of the next
  // one (within the same section) so an idea split across chunks keeps its lead-in.
  let carry: Unit | null = null;
  let section: string | null = null;
  let chunkSection: string | null = null;

  const size = () => current.reduce((n, u) => n + u.text.length + 2, 0);
  const hasBody = () => current.some((u) => !u.heading);

  const flush = () => {
    if (!hasBody()) return; // a lone heading waits for the content under it
    const pages = current.map((u) => u.page).filter((p): p is number => p !== null);
    chunks.push({
      index: chunks.length,
      content: current.map((u) => u.text).join("\n\n"),
      pageStart: pages.length ? Math.min(...pages) : null,
      pageEnd: pages.length ? Math.max(...pages) : null,
      section: chunkSection,
    });
    const last = current[current.length - 1];
    carry = last && last.overlappable && last.text.length <= OVERLAP_MAX_CHARS ? last : null;
    current = [];
  };

  const add = (unit: Unit) => {
    if (current.length === 0) {
      chunkSection = section;
      if (carry && !unit.heading) current.push(carry);
    }
    carry = null;
    current.push(unit);
  };

  for (const unit of toUnits(blocks)) {
    if (unit.heading) {
      // Prefer to start a new chunk at a heading once the current one has some substance.
      if (size() > TARGET_CHARS * 0.4) flush();
      section = unit.heading;
      if (!hasBody()) chunkSection = section;
      add(unit);
      continue;
    }
    if (hasBody() && size() + unit.text.length > TARGET_CHARS) flush();
    add(unit);
  }
  flush();
  return chunks;
}

function toUnits(blocks: Block[]): Unit[] {
  const units: Unit[] = [];
  for (const b of blocks) {
    if (b.kind === "heading") {
      units.push({ text: `## ${b.text}`, page: b.page, overlappable: false, heading: b.text });
    } else if (b.kind === "paragraph") {
      for (const piece of splitLongText(b.text)) units.push({ text: piece, page: b.page, overlappable: true });
    } else {
      for (const piece of splitTable(b.rows)) units.push({ text: piece, page: b.page, overlappable: false });
    }
  }
  return units;
}

function splitTable(rows: string[][]): string[] {
  const full = tableToMarkdown(rows);
  if (full.length <= TARGET_CHARS || rows.length <= 2) return [full];
  const [header, ...body] = rows;
  const pieces: string[] = [];
  let group: string[][] = [];
  for (const row of body) {
    const candidate = tableToMarkdown([header!, ...group, row]);
    if (group.length > 0 && candidate.length > TARGET_CHARS) {
      pieces.push(tableToMarkdown([header!, ...group]));
      group = [];
    }
    group.push(row);
  }
  if (group.length) pieces.push(tableToMarkdown([header!, ...group]));
  return pieces;
}

/** Split an over-long paragraph on sentence boundaries (or hard-wrap if it has none). */
export function splitLongText(text: string): string[] {
  if (text.length <= MAX_CHARS) return [text];
  const sentences = text.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [text];
  const out: string[] = [];
  let cur = "";
  for (const s of sentences) {
    if (cur && cur.length + s.length > TARGET_CHARS) {
      out.push(cur.trim());
      cur = "";
    }
    if (s.length > MAX_CHARS) {
      for (let i = 0; i < s.length; i += TARGET_CHARS) out.push(s.slice(i, i + TARGET_CHARS).trim());
    } else cur += s;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Text sent to the embedding model: the chunk plus where it sits, which improves recall. */
export function embeddingInput(title: string, chunk: Chunk): string {
  const where = [`Document: ${title}`, chunk.section ? `Section: ${chunk.section}` : null].filter(Boolean).join("\n");
  return `${where}\n\n${chunk.content}`;
}
