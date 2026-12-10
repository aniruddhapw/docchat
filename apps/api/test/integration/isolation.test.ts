import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { shownToModel } from "./mocks.js";
import { app, ask, count, newUser, upload, uploadReady, type Agent } from "./helpers.js";

/**
 * Rule 1: one user can never see, change or search another user's data.
 * Alice owns a document and a conversation; Bob tries every route with her ids.
 */
const SECRET = "PELICAN-42";

let alice: Agent, bob: Agent;
let aliceDoc: string, aliceConv: string;

beforeAll(async () => {
  ({ agent: alice } = await newUser("alice"));
  ({ agent: bob } = await newUser("bob"));
  aliceDoc = (await uploadReady(alice, "Launch-Plan.txt", `The launch code is ${SECRET}. Launch is on 3 March.`)).id;
  aliceConv = (await ask(alice, { question: "What is the launch code?" })).conversationId!;
  await uploadReady(bob, "Bob-Notes.txt", "Bob's notes: the launch of the cafe menu is in spring.");
});

describe("documents", () => {
  it("are not listed for other users", async () => {
    const res = await bob.get("/api/documents");
    expect(res.status).toBe(200);
    expect(res.body.documents.map((d: { id: string }) => d.id)).not.toContain(aliceDoc);
    expect(JSON.stringify(res.body)).not.toContain("Launch-Plan");
  });

  it.each([
    ["GET", (id: string) => `/api/documents/${id}`],
    ["GET", (id: string) => `/api/documents/${id}/file`],
    ["POST", (id: string) => `/api/documents/${id}/restore`],
    ["DELETE", (id: string) => `/api/documents/${id}`],
  ])("%s %s returns 404 for another user's document", async (method, path) => {
    const res = await bob[method.toLowerCase() as "get" | "post" | "delete"](path(aliceDoc));
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain(SECRET);
  });

  it("can't receive a new version from another user", async () => {
    const res = await bob.post(`/api/documents/${aliceDoc}/versions`).attach("file", Buffer.from("overwritten"), "x.txt");
    expect(res.status).toBe(404);
  });

  it("are untouched after the attempts above", async () => {
    const res = await alice.get(`/api/documents/${aliceDoc}`);
    expect(res.status).toBe(200);
    expect(res.body.document.currentVersion.number).toBe(1);
    const file = await alice.get(`/api/documents/${aliceDoc}/file`).buffer(true);
    expect(file.body.toString()).toContain(SECRET);
  });

  it("with the same name as another user's become a separate document, not a new version", async () => {
    const res = await upload(bob, "Launch-Plan.txt", "Bob's own launch plan.");
    expect(res.status).toBe(201);
    expect(res.body.outcome).toBe("created");
    expect(res.body.document.id).not.toBe(aliceDoc);
  });
});

describe("conversations", () => {
  it("are not listed for other users", async () => {
    const res = await bob.get("/api/conversations");
    expect(res.body.conversations.map((c: { id: string }) => c.id)).not.toContain(aliceConv);
  });

  it("can't be read, deleted or continued by another user", async () => {
    expect((await bob.get(`/api/conversations/${aliceConv}`)).status).toBe(404);
    expect((await bob.delete(`/api/conversations/${aliceConv}`)).status).toBe(404);
    const res = await ask(bob, { question: "What did I ask before?", conversationId: aliceConv });
    expect(res.status).toBe(404);
    expect((await alice.get(`/api/conversations/${aliceConv}`)).body.messages).toHaveLength(2);
  });
});

describe("search", () => {
  it("never shows another user's passages to the model", async () => {
    shownToModel.length = 0;
    const res = await ask(bob, { question: `What is the launch code ${SECRET}?` });
    expect(res.message?.content).not.toContain(SECRET);
    const shown = shownToModel.flat();
    expect(shown.length).toBeGreaterThan(0); // Bob's own document was searched...
    expect(shown.every((p) => p.documentId !== aliceDoc)).toBe(true); // ...but never Alice's
  });

  it("ignores another user's document ids in the search scope", async () => {
    shownToModel.length = 0;
    const res = await ask(bob, { question: "What is the launch code?", documentIds: [aliceDoc] });
    expect(res.status).toBe(200);
    expect(res.message?.status).toBe("not_found");
    expect(res.message?.content).not.toContain(SECRET);
    expect(shownToModel).toHaveLength(0);
  });

  it("still finds the owner's own passages (the test isn't passing vacuously)", async () => {
    const res = await ask(alice, { question: "What is the launch code?" });
    expect(res.message?.content).toContain(SECRET);
    expect(res.message?.citations[0]?.documentId).toBe(aliceDoc);
  });
});

describe("deleting another user's document", () => {
  it("leaves the owner's chunks, versions and answers in place", async () => {
    await bob.delete(`/api/documents/${aliceDoc}`);
    expect(await count("chunks WHERE document_id = $1", [aliceDoc])).toBeGreaterThan(0);
    expect(await count("document_versions WHERE document_id = $1", [aliceDoc])).toBe(1);
    expect(await count("messages WHERE conversation_id = $1 AND status = 'redacted'", [aliceConv])).toBe(0);
  });
});

describe("signed-out requests", () => {
  it.each([
    ["get", "/api/auth/me"],
    ["get", "/api/documents"],
    ["post", "/api/documents"],
    ["get", "/api/conversations"],
    ["post", "/api/chat"],
  ] as const)("%s %s returns 401", async (method, path) => {
    expect((await request(app)[method](path)).status).toBe(401);
  });

  it("can't use another user's ids either", async () => {
    expect((await request(app).get(`/api/documents/${aliceDoc}/file`)).status).toBe(401);
    expect((await request(app).get(`/api/conversations/${aliceConv}`)).status).toBe(401);
  });

  it("are rejected with a forged or expired session cookie", async () => {
    expect((await request(app).get("/api/documents").set("Cookie", "sid=forged-token")).status).toBe(401);
  });
});
