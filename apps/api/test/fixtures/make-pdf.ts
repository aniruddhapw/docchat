import { PDFDocument, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";

export interface TableSpec {
  header: string[];
  rows: string[][];
  /** Column x positions; numeric columns are right-aligned at x + width. */
  cols: { x: number; width: number; align: "left" | "right" }[];
}

export interface PageSpec {
  heading?: string;
  paragraphs?: string[];
  table?: TableSpec;
}

/** Build a simple born-digital PDF for tests: headings, wrapped prose, tables, a running footer. */
export async function makePdf(pages: PageSpec[], footer = "Acme Corp — Confidential"): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  pages.forEach((spec, i) => {
    const page = doc.addPage([612, 792]);
    let y = 740;
    if (spec.heading) {
      page.drawText(spec.heading, { x: 72, y, size: 18, font: bold });
      y -= 34;
    }
    for (const p of spec.paragraphs ?? []) {
      for (const line of wrap(p, font, 11, 468)) {
        page.drawText(line, { x: 72, y, size: 11, font });
        y -= 15;
      }
      y -= 10;
    }
    if (spec.table) y = drawTable(page, spec.table, y - 10, font, bold);
    page.drawText(`${footer} — Page ${i + 1} of ${pages.length}`, { x: 72, y: 40, size: 8, font });
  });
  return doc.save();
}

function drawTable(page: PDFPage, t: TableSpec, y: number, font: PDFFont, bold: PDFFont): number {
  const draw = (cells: string[], f: PDFFont) => {
    cells.forEach((text, c) => {
      const col = t.cols[c]!;
      if (!text) return;
      const x = col.align === "right" ? col.x + col.width - f.widthOfTextAtSize(text, 10) : col.x;
      page.drawText(text, { x, y, size: 10, font: f });
    });
    y -= 16;
  };
  draw(t.header, bold);
  t.rows.forEach((r) => draw(r, font));
  return y - 10;
}

function wrap(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) > maxWidth && line) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}
