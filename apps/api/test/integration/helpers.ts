import request from "supertest";
import type { ChatEvent, ChatMessage, DocumentInfo } from "shared";
import { createApp } from "../../src/app.js";
import { pool } from "../../src/db/pool.js";

export const app = createApp();
let counter = 0;

/** A signed-in client for a brand-new user. Each user gets its own IP, as the auth limiter is per IP. */
export async function newUser(name: string) {
  const n = ++counter;
  const email = `${name}-${n}-${Date.now()}@example.test`;
  const ip = `10.0.${Math.floor(n / 250)}.${n % 250}`;
  const agent = request.agent(app).set("X-Forwarded-For", ip);
  const res = await agent.post("/api/auth/signup").send({ email, password: "correct-horse-battery" });
  if (res.status !== 201) throw new Error(`signup failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { agent, id: res.body.user.id as string, email };
}

export type Agent = Awaited<ReturnType<typeof newUser>>["agent"];

export async function upload(agent: Agent, filename: string, text: string) {
  return agent.post("/api/documents").attach("file", Buffer.from(text), { filename, contentType: "text/plain" });
}

/** Upload a text document and wait until it is searchable. */
export async function uploadReady(agent: Agent, filename: string, text: string): Promise<DocumentInfo> {
  const res = await upload(agent, filename, text);
  if (res.status !== 201) throw new Error(`upload failed: ${res.status} ${JSON.stringify(res.body)}`);
  return waitReady(agent, res.body.document.id);
}

export async function waitReady(agent: Agent, id: string): Promise<DocumentInfo> {
  for (let i = 0; i < 100; i++) {
    const res = await agent.get(`/api/documents/${id}`);
    const status = res.body.document?.currentVersion?.status;
    if (status === "ready") return res.body.document;
    if (status === "failed") throw new Error(`processing failed: ${res.body.document.currentVersion.error}`);
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("document did not become ready");
}

/** Ask a question and collect the streamed events. */
export async function ask(agent: Agent, body: { question: string; conversationId?: string; documentIds?: string[] }) {
  const res = await agent.post("/api/chat").send(body).buffer(true).parse((r, cb) => {
    let data = "";
    r.on("data", (c: Buffer) => (data += c.toString()));
    r.on("end", () => cb(null, data));
  });
  if (res.status !== 200) return { status: res.status, error: JSON.parse(res.body as string).error as string };
  const events = (res.body as string)
    .split("\n\n")
    .filter((f) => f.startsWith("data: "))
    .map((f) => JSON.parse(f.slice(6)) as ChatEvent);
  const conv = events.find((e) => e.type === "conversation");
  const done = events.find((e) => e.type === "done");
  return {
    status: res.status,
    conversationId: conv?.type === "conversation" ? conv.conversationId : undefined,
    message: done?.type === "done" ? (done.message as ChatMessage) : undefined,
  };
}

export async function count(sql: string, params: unknown[]): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${sql}`, params);
  return rows[0]!.n;
}
