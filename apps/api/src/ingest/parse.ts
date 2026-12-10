import { parseDocx } from "./docx.js";
import { parsePdf } from "./pdf.js";
import { parseText } from "./text.js";
import { ParseError, type ParsedDocument, type SupportedType } from "./types.js";

export const MAX_PAGES = 1000;

/**
 * Work out the file type from its bytes, not just its name, so a renamed file
 * is rejected instead of being fed to the wrong parser.
 */
export function detectType(filename: string, bytes: Buffer): SupportedType | null {
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  if (bytes.subarray(0, 5).toString("latin1") === "%PDF-") return "pdf";
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  if (isZip && ext === "docx") return "docx";
  if (ext === "txt") return "txt";
  if (ext === "md" || ext === "markdown") return "md";
  return null;
}

export async function parseDocument(type: SupportedType, bytes: Buffer): Promise<ParsedDocument> {
  const doc =
    type === "pdf"
      ? await parsePdf(new Uint8Array(bytes))
      : type === "docx"
        ? await parseDocx(bytes)
        : parseText(bytes, type === "md");

  if (doc.pageCount && doc.pageCount > MAX_PAGES) {
    throw new ParseError(`This PDF has ${doc.pageCount} pages; the limit is ${MAX_PAGES}.`);
  }
  if (doc.blocks.length === 0) {
    throw new ParseError(
      type === "pdf"
        ? "No text could be extracted from this PDF. It is probably a scanned image; scanned documents aren't supported yet."
        : "This document appears to be empty.",
    );
  }
  return doc;
}
