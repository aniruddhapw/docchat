import mammoth from "mammoth";
import { parseFragment } from "parse5";
import type { DefaultTreeAdapterMap } from "parse5";
import { ParseError, type Block, type ParsedDocument } from "./types.js";

type Node = DefaultTreeAdapterMap["childNode"];
type Element = DefaultTreeAdapterMap["element"];

/** DOCX → HTML via mammoth, then walk the HTML keeping headings, paragraphs and tables. */
export async function parseDocx(bytes: Buffer): Promise<ParsedDocument> {
  let html: string;
  try {
    ({ value: html } = await mammoth.convertToHtml({ buffer: bytes }));
  } catch {
    throw new ParseError("This file could not be read as a Word document. It may be damaged.");
  }
  const blocks: Block[] = [];
  walk(parseFragment(html).childNodes, blocks);
  return { pageCount: null, blocks, pagesWithoutText: [] };
}

function walk(nodes: Node[], blocks: Block[]): void {
  for (const node of nodes) {
    if (!isElement(node)) continue;
    const tag = node.tagName;
    if (/^h[1-6]$/.test(tag)) {
      const text = textOf(node);
      if (text) blocks.push({ kind: "heading", text, page: null });
    } else if (tag === "p" || tag === "li") {
      const text = textOf(node);
      if (text) blocks.push({ kind: "paragraph", text: tag === "li" ? `• ${text}` : text, page: null });
    } else if (tag === "table") {
      const rows = rowsOf(node);
      if (rows.length) blocks.push({ kind: "table", rows, page: null });
    } else {
      walk(node.childNodes, blocks);
    }
  }
}

function rowsOf(table: Element): string[][] {
  const rows: string[][] = [];
  const visit = (nodes: Node[]) => {
    for (const n of nodes) {
      if (!isElement(n)) continue;
      if (n.tagName === "tr") {
        const cells = n.childNodes.filter(isElement).filter((c) => c.tagName === "td" || c.tagName === "th");
        rows.push(cells.map(textOf));
      } else if (n.tagName !== "table") {
        visit(n.childNodes); // thead/tbody; nested tables are flattened into cell text
      }
    }
  };
  visit(table.childNodes);
  return rows.filter((r) => r.some((c) => c !== ""));
}

function textOf(node: Node): string {
  if (node.nodeName === "#text") return (node as DefaultTreeAdapterMap["textNode"]).value;
  if (!isElement(node)) return "";
  const parts = node.childNodes.map(textOf);
  const sep = ["p", "li", "tr", "br"].includes(node.tagName) ? " " : "";
  return parts.join(sep).replace(/\s+/g, " ").trim();
}

function isElement(n: Node): n is Element {
  return "tagName" in n;
}
