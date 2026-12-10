import { ParseError, type Block, type ParsedDocument } from "./types.js";

/** Plain text and Markdown: paragraphs split on blank lines; markdown headings and pipe tables kept. */
export function parseText(bytes: Buffer, markdown: boolean): ParsedDocument {
  const text = decodeUtf8(bytes);
  const blocks: Block[] = [];
  for (const raw of text.replace(/\r\n?/g, "\n").split(/\n\s*\n/)) {
    const chunk = raw.trim();
    if (!chunk) continue;
    const lines = chunk.split("\n");

    if (markdown && lines.every((l) => l.trim().startsWith("|"))) {
      const rows = lines
        .filter((l) => !/^\s*\|[\s:|-]+\|\s*$/.test(l)) // drop the |---| separator
        .map((l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
      blocks.push({ kind: "table", rows, page: null });
      continue;
    }

    // Markdown headings can sit directly above a paragraph with no blank line.
    let para: string[] = [];
    for (const line of lines) {
      const heading = markdown ? /^#{1,6}\s+(.*)$/.exec(line.trim()) : null;
      if (heading) {
        if (para.length) blocks.push({ kind: "paragraph", text: para.join(" "), page: null });
        para = [];
        blocks.push({ kind: "heading", text: heading[1]!.trim(), page: null });
      } else {
        para.push(line.trim());
      }
    }
    if (para.length) blocks.push({ kind: "paragraph", text: para.join(" "), page: null });
  }
  return { pageCount: null, blocks, pagesWithoutText: [] };
}

function decodeUtf8(bytes: Buffer): string {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (text.includes("\u0000")) throw new Error("binary");
    return text.replace(/^﻿/, "");
  } catch {
    throw new ParseError("This file isn't valid UTF-8 text.");
  }
}
