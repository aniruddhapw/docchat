import { extractTextItems, getDocumentProxy } from "unpdf";
import { ParseError, type Block, type ParsedDocument } from "./types.js";

/**
 * PDF parsing that keeps table structure.
 *
 * Plain PDF-to-text flattens tables into a stream of numbers with no row or column
 * meaning. Instead we use the position of every text item to rebuild lines, split
 * lines into cells at wide horizontal gaps, and turn runs of multi-cell lines into
 * tables whose cells are aligned to columns.
 */

interface Item {
  str: string;
  x: number;
  y: number;
  width: number;
  fontSize: number;
}

interface Cell {
  text: string;
  x0: number;
  x1: number;
}

interface Line {
  cells: Cell[];
  y: number;
  fontSize: number;
}

/** Gap (as a multiple of font size) that separates two table cells on one line. */
const CELL_GAP = 1.2;
/** Gap that still counts as a space between words. */
const WORD_GAP = 0.1;

export async function parsePdf(bytes: Uint8Array): Promise<ParsedDocument> {
  let pdf;
  try {
    pdf = await getDocumentProxy(bytes);
  } catch (err) {
    const name = (err as { name?: string })?.name;
    if (name === "PasswordException") throw new ParseError("This PDF is password-protected. Remove the password and upload it again.");
    throw new ParseError("This file could not be read as a PDF. It may be damaged.");
  }

  const { totalPages, items } = await extractTextItems(pdf);
  const pages: Line[][] = items.map((pageItems) => buildLines(pageItems));
  const pagesWithoutText: number[] = [];
  pages.forEach((lines, i) => {
    const chars = lines.reduce((n, l) => n + l.cells.reduce((m, c) => m + c.text.length, 0), 0);
    if (chars < 10) pagesWithoutText.push(i + 1);
  });

  removeRepeatedHeadersAndFooters(pages);
  const bodyFontSize = bodyFontSizeOf(pages.flat());

  const blocks: Block[] = [];
  pages.forEach((lines, i) => blocks.push(...linesToBlocks(lines, i + 1, bodyFontSize)));

  return { pageCount: totalPages, blocks, pagesWithoutText };
}

/** Group text items into lines (top to bottom), and each line into cells. */
export function buildLines(raw: Item[]): Line[] {
  const items = raw.filter((i) => i.str.trim() !== "" && i.fontSize > 0);
  items.sort((a, b) => b.y - a.y || a.x - b.x);

  const rows: Item[][] = [];
  for (const it of items) {
    const row = rows[rows.length - 1];
    const tolerance = Math.max(2, it.fontSize * 0.4);
    if (row && Math.abs(row[0]!.y - it.y) <= tolerance) row.push(it);
    else rows.push([it]);
  }

  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    const fontSize = median(row.map((r) => r.fontSize));
    const cells: Cell[] = [];
    for (const it of row) {
      const cell = cells[cells.length - 1];
      const gap = cell ? it.x - cell.x1 : Infinity;
      if (!cell || gap > fontSize * CELL_GAP) {
        cells.push({ text: it.str.trim(), x0: it.x, x1: it.x + it.width });
      } else {
        const sep = gap > fontSize * WORD_GAP && !cell.text.endsWith(" ") && !it.str.startsWith(" ") ? " " : "";
        cell.text = (cell.text + sep + it.str).replace(/\s+/g, " ").trim();
        cell.x1 = Math.max(cell.x1, it.x + it.width);
      }
    }
    return { cells: cells.filter((c) => c.text !== ""), y: row[0]!.y, fontSize };
  }).filter((l) => l.cells.length > 0);
}

/**
 * Running headers/footers ("Confidential", "Page 3 of 40") repeat on every page and
 * pollute every chunk. Removing real text is far worse than leaving some noise, so
 * this is deliberately conservative. A line is stripped only if:
 *  - it is the topmost or bottommost line of its page,
 *  - it is set apart from the body by a clear gap,
 *  - the same text (digits ignored) sits at the same height on at least 60% of pages,
 *  - and the page keeps some other text.
 */
export function removeRepeatedHeadersAndFooters(pages: Line[][]): void {
  if (pages.length < 3) return;
  const key = (l: Line) => `${Math.round(l.y / 4)}|${lineText(l).toLowerCase().replace(/\d+/g, "#")}`;

  const candidates = (lines: Line[]): Line[] => {
    if (lines.length < 2) return [];
    const out: Line[] = [];
    const [top, second] = [lines[0]!, lines[1]!];
    const [bottom, aboveBottom] = [lines[lines.length - 1]!, lines[lines.length - 2]!];
    if (top.y - second.y >= top.fontSize * 2.5) out.push(top);
    if (aboveBottom.y - bottom.y >= bottom.fontSize * 2.5 && bottom !== top) out.push(bottom);
    return out;
  };

  const counts = new Map<string, number>();
  for (const lines of pages) {
    for (const k of new Set(candidates(lines).map(key))) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const threshold = Math.ceil(pages.length * 0.6);
  pages.forEach((lines, i) => {
    const strip = new Set(candidates(lines).filter((l) => (counts.get(key(l)) ?? 0) >= threshold));
    if (strip.size > 0 && strip.size < lines.length) pages[i] = lines.filter((l) => !strip.has(l));
  });
}

function linesToBlocks(lines: Line[], page: number, bodyFontSize: number): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let prev: Line | undefined;

  const flushPara = () => {
    if (para.length) blocks.push({ kind: "paragraph", text: joinParagraph(para), page });
    para = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;

    // A run of 2+ consecutive multi-cell lines is a table or a multi-column layout.
    if (line.cells.length >= 2) {
      let j = i;
      while (j + 1 < lines.length && lines[j + 1]!.cells.length >= 2) j++;
      const run = lines.slice(i, j + 1);
      if (run.length >= 2) {
        flushPara();
        blocks.push(...runToBlocks(run, page));
        i = j;
        prev = lines[j];
        continue;
      }
    }

    const text = lineText(line);
    const isHeading = line.fontSize >= bodyFontSize * 1.25 && text.length <= 120;
    const bigGap = prev ? prev.y - line.y > Math.max(prev.fontSize, line.fontSize) * 1.8 : false;
    const fontChange = prev ? Math.abs(prev.fontSize - line.fontSize) > bodyFontSize * 0.15 : false;

    if (isHeading) {
      flushPara();
      blocks.push({ kind: "heading", text, page });
    } else {
      if (bigGap || fontChange) flushPara();
      para.push(text);
    }
    prev = line;
  }
  flushPara();
  return blocks;
}

/** Decide whether a run of multi-cell lines is a data table or columns of prose. */
function runToBlocks(run: Line[], page: number): Block[] {
  const cells = run.flatMap((l) => l.cells);
  const medianLen = median(cells.map((c) => c.text.length));
  const numeric = cells.filter((c) => /\d/.test(c.text)).length / cells.length;
  const isTable = medianLen <= 40 || numeric >= 0.3;

  if (isTable) return [{ kind: "table", rows: alignColumns(run), page }];

  // Multi-column prose: read each column top to bottom, left column first.
  const columns = alignColumns(run);
  const width = Math.max(...columns.map((r) => r.length));
  const blocks: Block[] = [];
  for (let c = 0; c < width; c++) {
    const text = joinParagraph(columns.map((r) => r[c] ?? "").filter(Boolean));
    if (text) blocks.push({ kind: "paragraph", text, page });
  }
  return blocks;
}

/**
 * Assign each cell to a column so empty cells don't shift values left.
 * Columns are seeded from the row with the most cells and widened as cells join.
 */
export function alignColumns(run: Line[]): string[][] {
  const seed = run.reduce((a, b) => (b.cells.length > a.cells.length ? b : a));
  const cols = seed.cells.map((c) => ({ x0: c.x0, x1: c.x1 }));

  return run.map((line) => {
    const out: string[] = Array(cols.length).fill("");
    for (const cell of line.cells) {
      let best = 0;
      let bestScore = -Infinity;
      cols.forEach((col, idx) => {
        const overlap = Math.min(cell.x1, col.x1) - Math.max(cell.x0, col.x0);
        // Prefer overlap; otherwise fall back to the nearest column centre.
        const centreDist = Math.abs((cell.x0 + cell.x1) / 2 - (col.x0 + col.x1) / 2);
        const score = overlap > 0 ? overlap : -centreDist;
        if (score > bestScore) {
          bestScore = score;
          best = idx;
        }
      });
      out[best] = out[best] ? `${out[best]} ${cell.text}` : cell.text;
      const col = cols[best]!;
      col.x0 = Math.min(col.x0, cell.x0);
      col.x1 = Math.max(col.x1, cell.x1);
    }
    return out;
  });
}

function lineText(line: Line): string {
  return line.cells.map((c) => c.text).join(" | ");
}

/** Join wrapped lines, repairing words hyphenated across a line break. */
function joinParagraph(lines: string[]): string {
  return lines.reduce((acc, line) => {
    if (!acc) return line;
    if (/[a-z]-$/.test(acc) && /^[a-z]/.test(line)) return acc.slice(0, -1) + line;
    return `${acc} ${line}`;
  }, "");
}

/**
 * The body font is the size that sets the most characters. (A per-line median is
 * skewed when short pages make headings a large share of the lines.)
 */
function bodyFontSizeOf(lines: Line[]): number {
  const chars = new Map<number, number>();
  for (const l of lines) {
    const size = Math.round(l.fontSize * 2) / 2;
    const n = l.cells.reduce((m, c) => m + c.text.length, 0);
    chars.set(size, (chars.get(size) ?? 0) + n);
  }
  let best = 10;
  let bestCount = -1;
  for (const [size, n] of chars) if (n > bestCount) [best, bestCount] = [size, n];
  return best;
}

function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}
