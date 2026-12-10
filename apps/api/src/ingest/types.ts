/** A structural unit extracted from a document, in reading order. */
export type Block =
  | { kind: "heading"; text: string; page: number | null }
  | { kind: "paragraph"; text: string; page: number | null }
  | { kind: "table"; rows: string[][]; page: number | null };

export interface ParsedDocument {
  /** Null for formats without fixed pages (DOCX, TXT, MD). */
  pageCount: number | null;
  blocks: Block[];
  /** 1-based pages where no text could be extracted (likely scanned images). */
  pagesWithoutText: number[];
}

/** A problem with the user's file. Its message is safe to show to the user. */
export class ParseError extends Error {}

export type SupportedType = "pdf" | "docx" | "txt" | "md";

export const MIME_TYPES: Record<SupportedType, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
  md: "text/markdown",
};

/** Render table rows as a markdown table (first row treated as the header). */
export function tableToMarkdown(rows: string[][]): string {
  if (rows.length === 0) return "";
  const width = Math.max(...rows.map((r) => r.length));
  const fmt = (r: string[]) =>
    "| " + Array.from({ length: width }, (_, i) => (r[i] ?? "").replace(/\|/g, "\\|").trim()).join(" | ") + " |";
  const [header, ...body] = rows;
  return [fmt(header!), "| " + Array(width).fill("---").join(" | ") + " |", ...body.map(fmt)].join("\n");
}
