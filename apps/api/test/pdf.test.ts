import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { parsePdf } from "../src/ingest/pdf.js";
import { parseDocument } from "../src/ingest/parse.js";
import { ParseError, tableToMarkdown, type Block } from "../src/ingest/types.js";
import { makePdf, type TableSpec } from "./fixtures/make-pdf.js";

const cols: TableSpec["cols"] = [
  { x: 72, width: 150, align: "left" },
  { x: 240, width: 90, align: "right" },
  { x: 350, width: 90, align: "right" },
  { x: 460, width: 80, align: "left" },
];

const tables = (blocks: Block[]) => blocks.filter((b): b is Extract<Block, { kind: "table" }> => b.kind === "table");
const texts = (blocks: Block[]) => blocks.filter((b) => b.kind !== "table").map((b) => (b as { text: string }).text);

describe("parsePdf", () => {
  it("rebuilds tables row by row, keeping empty cells in their column", async () => {
    const bytes = await makePdf([
      {
        heading: "Quarterly Results",
        table: {
          header: ["Region", "FY2023", "FY2024", "Owner"],
          rows: [
            ["North America", "4,500,000", "5,120,000", "J. Smith"],
            ["Europe", "2,310,000", "", "A. Rossi"],
          ],
          cols,
        },
      },
    ]);
    const doc = await parsePdf(bytes);
    const [table] = tables(doc.blocks);
    expect(table?.rows).toEqual([
      ["Region", "FY2023", "FY2024", "Owner"],
      ["North America", "4,500,000", "5,120,000", "J. Smith"],
      ["Europe", "2,310,000", "", "A. Rossi"],
    ]);
    expect(table?.page).toBe(1);
  });

  it("detects headings by font size and keeps page numbers", async () => {
    const doc = await parsePdf(
      await makePdf([
        { heading: "Introduction", paragraphs: ["This agreement sets out how the service is provided and what each party is responsible for."] },
        { heading: "Terms", paragraphs: ["Payment is due within thirty days of the invoice date, and late payments accrue interest."] },
      ]),
    );
    expect(doc.blocks.filter((b) => b.kind === "heading").map((b) => [b.page, (b as { text: string }).text])).toEqual([
      [1, "Introduction"],
      [2, "Terms"],
    ]);
    expect(doc.pageCount).toBe(2);
  });

  it("joins wrapped lines into one paragraph", async () => {
    const long = "The tenant shall pay rent monthly in advance. ".repeat(8).trim();
    const doc = await parsePdf(await makePdf([{ paragraphs: [long] }]));
    expect(texts(doc.blocks)).toContain(long);
  });

  it("strips a running footer that repeats on most pages", async () => {
    const pages = Array.from({ length: 4 }, (_, i) => ({
      paragraphs: [`Body text of page ${i + 1}. It has a few sentences so the page looks like a real page of prose.`, "A second paragraph."],
    }));
    const doc = await parsePdf(await makePdf(pages, "Acme Corp — Confidential"));
    const all = texts(doc.blocks).join("\n");
    expect(all).not.toContain("Confidential");
    expect(all).toContain("Body text of page 3.");
  });

  it("never strips body text that happens to repeat at the top of each page", async () => {
    // Regression: "Body text of page N." matched the digits-ignored repeat rule and was deleted.
    const pages = Array.from({ length: 4 }, (_, i) => ({ heading: `Schedule ${i + 1}`, paragraphs: ["Payment terms apply."] }));
    const doc = await parsePdf(await makePdf(pages));
    const headings = doc.blocks.filter((b) => b.kind === "heading").map((b) => (b as { text: string }).text);
    expect(headings).toEqual(["Schedule 1", "Schedule 2", "Schedule 3", "Schedule 4"]);
  });

  it("keeps a page's only line even if it repeats", async () => {
    const pages = Array.from({ length: 4 }, (_, i) => ({ paragraphs: [`Body text of page ${i + 1}.`] }));
    const doc = await parsePdf(await makePdf(pages));
    expect(texts(doc.blocks).join("\n")).toContain("Body text of page 3.");
  });

  it("reports pages with no text and rejects a PDF with no text at all", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    const blank = await pdf.save();
    await expect(parseDocument("pdf", Buffer.from(blank))).rejects.toBeInstanceOf(ParseError);

    const mixed = await PDFDocument.create();
    const font = await mixed.embedFont(StandardFonts.Helvetica);
    mixed.addPage().drawText("Only page one has text.", { x: 72, y: 700, size: 12, font });
    mixed.addPage();
    const doc = await parsePdf(await mixed.save());
    expect(doc.pagesWithoutText).toEqual([2]);
  });

  it("treats two columns of prose as text, not a table", async () => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const page = pdf.addPage([612, 792]);
    const left = ["The left column discusses the history of the", "agreement and how both parties came to sign", "it after a long period of negotiation."];
    const right = ["The right column explains the obligations that", "each party accepted, including payment terms", "and the conditions for early termination."];
    left.forEach((l, i) => page.drawText(l, { x: 50, y: 700 - i * 14, size: 10, font }));
    right.forEach((l, i) => page.drawText(l, { x: 320, y: 700 - i * 14, size: 10, font }));
    const doc = await parsePdf(await pdf.save());
    expect(tables(doc.blocks)).toHaveLength(0);
    expect(texts(doc.blocks)).toEqual([left.join(" "), right.join(" ")]);
  });

  it("rejects bytes that are not a PDF", async () => {
    await expect(parsePdf(new TextEncoder().encode("%PDF-1.7 garbage"))).rejects.toBeInstanceOf(ParseError);
  });
});

describe("tableToMarkdown", () => {
  it("escapes pipes inside cells", () => {
    expect(tableToMarkdown([["a|b", "c"], ["1", "2"]])).toBe("| a\\|b | c |\n| --- | --- |\n| 1 | 2 |");
  });
});
