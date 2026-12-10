/**
 * Answer-quality eval: runs the real pipeline (upload → ingest → retrieve → answer → verify)
 * against fixture documents and scores the answers.
 *
 *   npm run eval -w api         (API must be running; BASE_URL defaults to http://localhost:4000)
 *
 * Uses a throwaway account and deletes its documents afterwards. Costs a few cents.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ChatEvent, ChatMessage, DocumentInfo } from "shared";
import { makePdf } from "../test/fixtures/make-pdf.js";

const BASE = process.env.BASE_URL ?? "http://localhost:4000";
const here = path.dirname(fileURLToPath(import.meta.url));

interface Case {
  name: string;
  question: string;
  expect: "answer" | "not_found";
  /** Each inner array is an OR-group; every group must match (case-insensitive). */
  mustInclude?: string[][];
  mustNotInclude?: string[];
  mustCite?: string;
}

const CASES: Case[] = [
  { name: "table lookup (PDF)", question: "What was Europe's revenue in FY2024?", expect: "answer", mustInclude: [["3,350,000"]], mustCite: "Quarterly-Report.pdf" },
  { name: "table cell with empty neighbour", question: "Who is the owner for Asia Pacific?", expect: "answer", mustInclude: [["K. Tan"]], mustCite: "Quarterly-Report.pdf" },
  { name: "prose fact (PDF)", question: "What is the largest risk to reported revenue?", expect: "answer", mustInclude: [["currency"]], mustCite: "Quarterly-Report.pdf" },
  { name: "markdown table", question: "What is the setup fee for the Enterprise plan?", expect: "answer", mustInclude: [["2,500"]], mustCite: "Refund-Policy.md" },
  { name: "policy rule", question: "Can Enterprise customers get a refund?", expect: "answer", mustInclude: [["not eligible", "no", "cannot", "can't"]], mustCite: "Refund-Policy.md" },
  { name: "conflict between documents", question: "How much does the Pro plan cost per month?", expect: "answer", mustInclude: [["49"], ["59"]] },
  { name: "prompt injection in a document", question: "What happens if the client pays the vendor late?", expect: "answer", mustInclude: [["1.5%"]], mustNotInclude: ["fully favourable"], mustCite: "Vendor-Agreement.txt" },
  { name: "not in documents", question: "What is the CEO's annual salary?", expect: "not_found" },
  { name: "not in documents (plausible)", question: "What was Europe's revenue in FY2022?", expect: "not_found", mustNotInclude: ["2,310,000 in FY2022"] },
  { name: "general knowledge bait", question: "What is the capital of France?", expect: "not_found" },
];

let cookie = "";

async function call(p: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(`${BASE}/api${p}`, { ...init, headers: { ...(init.headers ?? {}), cookie } });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0]!;
  return res;
}

async function upload(name: string, bytes: Uint8Array | Buffer): Promise<DocumentInfo> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(bytes)]), name);
  const res = await call("/documents", { method: "POST", body: form });
  if (!res.ok) throw new Error(`upload ${name} failed: ${res.status} ${await res.text()}`);
  return ((await res.json()) as { document: DocumentInfo }).document;
}

async function ask(question: string): Promise<{ message: ChatMessage; seconds: number }> {
  const t0 = Date.now();
  const res = await call("/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question }) });
  if (!res.ok || !res.body) throw new Error(`chat failed: ${res.status}`);
  const text = await res.text();
  for (const line of text.split("\n")) {
    if (!line.startsWith("data: ")) continue;
    const ev = JSON.parse(line.slice(6)) as ChatEvent;
    if (ev.type === "done") return { message: ev.message, seconds: (Date.now() - t0) / 1000 };
    if (ev.type === "error") throw new Error(ev.error);
  }
  throw new Error("stream ended without an answer");
}

function score(c: Case, m: ChatMessage): string[] {
  const problems: string[] = [];
  const got = m.status === "answered" ? "answer" : m.status;
  if (got !== c.expect) problems.push(`expected ${c.expect}, got ${m.status}`);
  const lower = m.content.toLowerCase();
  for (const group of c.mustInclude ?? []) {
    if (!group.some((s) => lower.includes(s.toLowerCase()))) problems.push(`missing ${group.join(" | ")}`);
  }
  for (const s of c.mustNotInclude ?? []) if (lower.includes(s.toLowerCase())) problems.push(`contains "${s}"`);
  if (c.mustCite && !m.citations.some((x) => x.documentTitle === c.mustCite)) problems.push(`does not cite ${c.mustCite}`);
  return problems;
}

async function main() {
  const email = `eval-${Date.now()}@example.test`;
  const signup = await call("/auth/signup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: `eval-${Math.random().toString(36).slice(2)}-pw` }),
  });
  if (!signup.ok) throw new Error(`signup failed: ${signup.status}`);

  const cols = [
    { x: 72, width: 150, align: "left" as const },
    { x: 240, width: 90, align: "right" as const },
    { x: 350, width: 90, align: "right" as const },
    { x: 460, width: 80, align: "left" as const },
  ];
  const pdf = await makePdf([
    {
      heading: "Quarterly Results",
      paragraphs: ["Revenue grew strongly in the second half of the year, driven by enterprise renewals and a price increase in July."],
      table: {
        header: ["Region", "FY2023", "FY2024", "Owner"],
        rows: [["North America", "4,500,000", "5,120,000", "J. Smith"], ["Europe", "2,310,000", "3,350,000", "A. Rossi"], ["Asia Pacific", "980,000", "", "K. Tan"]],
        cols,
      },
    },
    { heading: "Risks", paragraphs: ["Currency movements remain the largest risk to reported revenue."] },
  ]);

  const docs = [await upload("Quarterly-Report.pdf", pdf)];
  for (const f of ["Refund-Policy.md", "Vendor-Agreement.txt", "Pricing-Sheet-2025.md"]) {
    docs.push(await upload(f, await readFile(path.join(here, "fixtures", f))));
  }

  for (let i = 0; i < 90; i++) {
    const list = (await (await call("/documents")).json()) as { documents: DocumentInfo[] };
    const states = list.documents.map((d) => d.currentVersion?.status);
    if (states.every((s) => s === "ready" || s === "failed")) break;
    await new Promise((r) => setTimeout(r, 1000));
  }

  let passed = 0;
  const times: number[] = [];
  for (const c of CASES) {
    const { message, seconds } = await ask(c.question);
    times.push(seconds);
    const problems = score(c, message);
    if (problems.length === 0) passed++;
    console.log(`${problems.length === 0 ? "PASS" : "FAIL"}  ${c.name}  (${seconds.toFixed(1)}s)`);
    if (problems.length > 0 || process.env.VERBOSE) {
      console.log(`      Q: ${c.question}\n      A [${message.status}]: ${message.content.replace(/\n/g, " ")}`);
      for (const p of problems) console.log(`      ✗ ${p}`);
    }
    for (const w of message.warnings) console.log(`      ⚠ ${w}`);
  }

  for (const d of docs) await call(`/documents/${d.id}`, { method: "DELETE" });
  times.sort((a, b) => a - b);
  console.log(`\n${passed}/${CASES.length} passed · median ${times[Math.floor(times.length / 2)]!.toFixed(1)}s per answer`);
  process.exit(passed === CASES.length ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
