import { describe, expect, it } from "vitest";
import { Document, Packer, Paragraph, HeadingLevel, Table, TableRow, TableCell } from "docx";
import { parseDocx } from "../src/ingest/docx.js";
import { detectType, parseDocument } from "../src/ingest/parse.js";
import { parseText } from "../src/ingest/text.js";
import { ParseError } from "../src/ingest/types.js";

describe("detectType", () => {
  it("trusts file contents over the extension", () => {
    expect(detectType("report.pdf", Buffer.from("%PDF-1.7\n"))).toBe("pdf");
    expect(detectType("renamed.txt", Buffer.from("%PDF-1.7\n"))).toBe("pdf");
    expect(detectType("fake.pdf", Buffer.from("MZ\x90\x00"))).toBeNull();
    expect(detectType("notes.docx", Buffer.from("plain text"))).toBeNull();
    expect(detectType("program.exe", Buffer.from("hello"))).toBeNull();
    expect(detectType("Notes.MD", Buffer.from("# hi"))).toBe("md");
  });
});

describe("parseText", () => {
  it("keeps markdown headings and pipe tables", () => {
    const md = "# Policy\nIntro line one\nline two\n\n| Plan | Price |\n|---|---|\n| Basic | $10 |\n\n## Refunds\nWithin 30 days.";
    const doc = parseText(Buffer.from(md), true);
    expect(doc.blocks).toEqual([
      { kind: "heading", text: "Policy", page: null },
      { kind: "paragraph", text: "Intro line one line two", page: null },
      { kind: "table", rows: [["Plan", "Price"], ["Basic", "$10"]], page: null },
      { kind: "heading", text: "Refunds", page: null },
      { kind: "paragraph", text: "Within 30 days.", page: null },
    ]);
  });

  it("does not treat # as a heading in plain text", () => {
    expect(parseText(Buffer.from("# not a heading"), false).blocks[0]?.kind).toBe("paragraph");
  });

  it("rejects binary content", async () => {
    await expect(parseDocument("txt", Buffer.from([0xff, 0xfe, 0x00, 0x41]))).rejects.toBeInstanceOf(ParseError);
  });
});

describe("parseDocx", () => {
  it("extracts headings, paragraphs and tables", async () => {
    const cell = (t: string) => new TableCell({ children: [new Paragraph(t)] });
    const doc = new Document({
      sections: [
        {
          children: [
            new Paragraph({ text: "Employee Handbook", heading: HeadingLevel.HEADING_1 }),
            new Paragraph("Annual leave is 25 days."),
            new Table({
              rows: [new TableRow({ children: [cell("Grade"), cell("Days")] }), new TableRow({ children: [cell("Senior"), cell("30")] })],
            }),
          ],
        },
      ],
    });
    const parsed = await parseDocx(await Packer.toBuffer(doc));
    expect(parsed.blocks).toEqual([
      { kind: "heading", text: "Employee Handbook", page: null },
      { kind: "paragraph", text: "Annual leave is 25 days.", page: null },
      { kind: "table", rows: [["Grade", "Days"], ["Senior", "30"]], page: null },
    ]);
  });

  it("rejects a file that is not a Word document", async () => {
    await expect(parseDocx(Buffer.from("PK\x03\x04 not really a zip"))).rejects.toBeInstanceOf(ParseError);
  });
});
