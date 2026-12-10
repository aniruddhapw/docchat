import type { Citation } from "shared";
import type { Passage } from "./retrieve.js";

export interface VerifiedAnswer {
  content: string;
  citations: Citation[];
  warnings: string[];
}

/**
 * Deterministic checks on a generated answer before it is saved:
 *  1. Citation markers must point at passages the model was actually given;
 *     anything else is removed.
 *  2. An answer with no citations is flagged: it could not be checked.
 *  3. Every figure in the answer must appear in the passages it cites (or the
 *     question). Figures that don't are listed, so the user can check them:
 *     this catches invented numbers and makes calculated ones visible.
 */
export function verifyAnswer(text: string, passages: Passage[], question: string, notFound: boolean): VerifiedAnswer {
  // "[1, 3]" and "[1,3]" -> "[1][3]"
  let content = text.replace(/\[(\d+(?:\s*,\s*\d+)+)\]/g, (_, list: string) =>
    list.split(",").map((n) => `[${n.trim()}]`).join(""),
  );
  content = content.replace(/\s?\[(\d+)\]/g, (match, n: string) => {
    const i = Number(n);
    return i >= 1 && i <= passages.length ? match : "";
  });

  const used: number[] = [];
  for (const m of content.matchAll(/\[(\d+)\]/g)) {
    const n = Number(m[1]);
    if (!used.includes(n)) used.push(n);
  }

  const citations: Citation[] = used.map((n) => {
    const p = passages[n - 1]!;
    return {
      n,
      documentId: p.documentId,
      documentTitle: p.documentTitle,
      versionId: p.versionId,
      versionNumber: p.versionNumber,
      pageStart: p.pageStart,
      pageEnd: p.pageEnd,
      section: p.section,
      quote: p.content,
    };
  });

  const warnings: string[] = [];
  if (!notFound && content.trim() !== "" && used.length === 0) {
    warnings.push("This answer doesn't cite any of your documents, so it couldn't be checked. Treat it with caution.");
  }

  if (!notFound) {
    const sources = used.length > 0 ? used.map((n) => passages[n - 1]!) : passages;
    const known = new Set<string>([
      ...numbersIn(question),
      ...sources.flatMap((p) => [
        ...numbersIn(p.content),
        ...numbersIn(p.documentTitle),
        ...numbersIn(p.section ?? ""),
        ...[p.pageStart, p.pageEnd].filter((x): x is number => x !== null).map(String),
      ]),
    ]);
    const unsupported = [...new Set(figuresIn(content).filter((f) => !known.has(f.normalized)).map((f) => f.raw))];
    if (unsupported.length > 0) {
      warnings.push(
        `These figures don't appear in the cited sources: ${unsupported.join(", ")}. They may be calculated or mistaken, so check them against the sources.`,
      );
    }
  }

  return { content: content.trim(), citations, warnings };
}

interface Figure {
  raw: string;
  normalized: string;
}

const NUMBER_RE = /(?<![\w.])[$€£¥]?\d[\d,]*(?:\.\d+)?%?/g;

/** Numbers worth checking: anything with 2+ digits (single digits are mostly list items). */
export function figuresIn(text: string): Figure[] {
  const withoutMarkers = text.replace(/\[\d+\]/g, " ");
  const out: Figure[] = [];
  for (const m of withoutMarkers.matchAll(NUMBER_RE)) {
    const raw = m[0].replace(/[,.]+$/, "");
    const normalized = normalizeNumber(raw);
    if (normalized !== null && raw.replace(/\D/g, "").length >= 2) out.push({ raw, normalized });
  }
  return out;
}

function numbersIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(NUMBER_RE)) {
    const n = normalizeNumber(m[0].replace(/[,.]+$/, ""));
    if (n !== null) out.push(n);
  }
  return out;
}

/** "$4,500,000.00" -> "4500000", "07" -> "7", "12.5%" -> "12.5" */
export function normalizeNumber(raw: string): string | null {
  const digits = raw.replace(/[^\d.]/g, "");
  if (!/\d/.test(digits)) return null;
  const n = Number(digits);
  return Number.isFinite(n) ? String(n) : null;
}

/**
 * Documents an answer depends on, used to redact the answer if one is deleted.
 *
 * Cited documents always count. An uncited document counts if the answer shows signs
 * of its content: its name ("the vendor agreement"), a 3+ digit figure from its passages,
 * or a run of five words copied from them. That catches uncited restatement without wiping
 * every answer that merely had the document among its search results.
 */
export function answerSourceDocuments(answer: string, passages: Passage[], citations: Citation[]): string[] {
  const out = new Set(citations.map((c) => c.documentId));
  const text = normalizeWords(answer);
  // File names ("Pricing-Sheet-2025.md") and years are shared by unrelated documents,
  // so neither counts as evidence that the answer used a document's content.
  let answerWithoutTitles = answer;
  for (const p of passages) answerWithoutTitles = answerWithoutTitles.split(p.documentTitle).join(" ");
  const answerFigures = new Set(
    figuresIn(answerWithoutTitles)
      .map((f) => f.normalized)
      .filter((n) => n.replace(/\D/g, "").length >= 3 && !isYear(n)),
  );
  const answerShingles = shingles(text, 5);

  for (const p of passages) {
    if (out.has(p.documentId)) continue;
    const name = normalizeWords(p.documentTitle.replace(/\.[a-z0-9]+$/i, ""));
    const mentionsName = name.length >= 4 && ` ${text} `.includes(` ${name} `);
    const sharesFigure = numbersIn(p.content).some((n) => answerFigures.has(n));
    const sharesWords = [...shingles(normalizeWords(p.content), 5)].some((s) => answerShingles.has(s));
    if (mentionsName || sharesFigure || sharesWords) out.add(p.documentId);
  }
  return [...out];
}

/** "2025" -> true. Years appear in many documents, so they don't tie an answer to one. */
function isYear(n: string): boolean {
  return /^(19|20)\d\d$/.test(n);
}

function normalizeWords(s: string): string {
  return s
    .toLowerCase()
    .replace(/\[\d+\]/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function shingles(words: string, n: number): Set<string> {
  const w = words.split(" ").filter(Boolean);
  const out = new Set<string>();
  for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(" "));
  return out;
}
