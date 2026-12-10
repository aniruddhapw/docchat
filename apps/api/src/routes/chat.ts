import { Router, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { askSchema, type ChatEvent, type ChatMessage, type Citation, type ConversationSummary } from "shared";
import { currentUser, requireUser } from "../auth/session.js";
import { config } from "../config.js";
import { pool, withTransaction } from "../db/pool.js";
import { HttpError } from "../lib/errors.js";
import { standaloneQuestion, streamAnswer, type HistoryTurn } from "../rag/answer.js";
import { retrieve } from "../rag/retrieve.js";
import { answerSourceDocuments, verifyAnswer } from "../rag/verify.js";

export const chatRouter = Router();
chatRouter.use(requireUser);

const chatLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  keyGenerator: (req) => currentUser(req).id,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "You're asking questions very quickly. Wait a moment and try again." },
});

const HISTORY_TURNS = 6;

interface MessageRow {
  id: string;
  role: "user" | "assistant";
  content: string;
  status: ChatMessage["status"];
  citations: Citation[];
  warnings: string[];
  created_at: Date;
}

const toMessage = (r: MessageRow): ChatMessage => ({
  id: r.id,
  role: r.role,
  content: r.content,
  status: r.status,
  citations: r.citations,
  warnings: r.warnings,
  createdAt: r.created_at.toISOString(),
});

function conversationId(req: Request): string {
  const parsed = z.object({ id: z.uuid() }).safeParse(req.params);
  if (!parsed.success) throw new HttpError(404, "Conversation not found");
  return parsed.data.id;
}

// ---------- conversations ----------

chatRouter.get("/conversations", async (req, res) => {
  const { rows } = await pool.query<{ id: string; title: string; updated_at: Date }>(
    "SELECT id, title, updated_at FROM conversations WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 200",
    [currentUser(req).id],
  );
  const conversations: ConversationSummary[] = rows.map((r) => ({ id: r.id, title: r.title, updatedAt: r.updated_at.toISOString() }));
  res.json({ conversations });
});

chatRouter.get("/conversations/:id", async (req, res) => {
  const user = currentUser(req);
  const id = conversationId(req);
  const { rows: conv } = await pool.query<{ id: string; title: string; updated_at: Date }>(
    "SELECT id, title, updated_at FROM conversations WHERE id = $1 AND user_id = $2",
    [id, user.id],
  );
  if (!conv[0]) throw new HttpError(404, "Conversation not found");
  const { rows } = await pool.query<MessageRow>(
    `SELECT id, role, content, status, citations, warnings, created_at
       FROM messages WHERE conversation_id = $1 AND user_id = $2 ORDER BY created_at, role`,
    [id, user.id],
  );

  // Mark citations whose document has since been replaced by a newer version.
  const { rows: current } = await pool.query<{ id: string; current_version_id: string | null }>(
    "SELECT id, current_version_id FROM documents WHERE user_id = $1",
    [user.id],
  );
  const currentVersion = new Map(current.map((d) => [d.id, d.current_version_id]));
  const messages = rows.map(toMessage).map((m) => ({
    ...m,
    citations: m.citations.map((c) => ({ ...c, outdated: currentVersion.get(c.documentId) !== c.versionId })),
  }));

  const conversation: ConversationSummary = { id: conv[0].id, title: conv[0].title, updatedAt: conv[0].updated_at.toISOString() };
  res.json({ conversation, messages });
});

chatRouter.delete("/conversations/:id", async (req, res) => {
  const { rowCount } = await pool.query("DELETE FROM conversations WHERE id = $1 AND user_id = $2", [conversationId(req), currentUser(req).id]);
  if (!rowCount) throw new HttpError(404, "Conversation not found");
  res.status(204).end();
});

// ---------- ask ----------

function openStream(res: Response) {
  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();
  return (event: ChatEvent) => {
    if (!res.writableEnded) res.write(`data: ${JSON.stringify(event)}\n\n`);
  };
}

/** Ask a question. Streams ChatEvents as server-sent events. */
chatRouter.post("/chat", chatLimiter, async (req, res) => {
  const user = currentUser(req);
  const input = askSchema.parse(req.body);

  // Create or load the conversation and store the question before streaming starts,
  // so validation and ownership errors still come back as normal JSON errors.
  const { convId, userMessage, history } = await withTransaction(async (client) => {
    const { rows: today } = await client.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM messages WHERE user_id = $1 AND role = 'user' AND created_at > now() - interval '1 day'",
      [user.id],
    );
    if (today[0]!.n >= config.MAX_QUESTIONS_PER_DAY) {
      throw new HttpError(429, `You've reached the limit of ${config.MAX_QUESTIONS_PER_DAY} questions a day. Try again tomorrow.`);
    }
    let convId = input.conversationId;
    if (convId) {
      const { rowCount } = await client.query("SELECT 1 FROM conversations WHERE id = $1 AND user_id = $2 FOR UPDATE", [convId, user.id]);
      if (!rowCount) throw new HttpError(404, "Conversation not found");
    } else {
      const title = input.question.length > 80 ? `${input.question.slice(0, 77)}…` : input.question;
      const { rows } = await client.query<{ id: string }>("INSERT INTO conversations (user_id, title) VALUES ($1, $2) RETURNING id", [user.id, title]);
      convId = rows[0]!.id;
    }
    const { rows: hist } = await client.query<{ role: "user" | "assistant"; content: string }>(
      `SELECT role, content FROM (
         SELECT role, content, created_at FROM messages
          WHERE conversation_id = $1 AND user_id = $3 AND (status IS NULL OR status IN ('answered', 'not_found'))
          ORDER BY created_at DESC LIMIT $2) t
        ORDER BY created_at`,
      [convId, HISTORY_TURNS, user.id],
    );
    const { rows } = await client.query<MessageRow>(
      `INSERT INTO messages (conversation_id, user_id, role, content) VALUES ($1, $2, 'user', $3)
       RETURNING id, role, content, status, citations, warnings, created_at`,
      [convId, user.id, input.question],
    );
    await client.query("UPDATE conversations SET updated_at = now() WHERE id = $1", [convId]);
    return { convId, userMessage: toMessage(rows[0]!), history: hist as HistoryTurn[] };
  });

  const send = openStream(res);
  const abort = new AbortController();
  res.on("close", () => {
    if (!res.writableFinished) abort.abort();
  });
  send({ type: "conversation", conversationId: convId, userMessage });

  try {
    send({ type: "status", stage: "searching" });
    const standalone = await standaloneQuestion(input.question, history, abort.signal);
    const { passages, documentsSearched, pendingTitles } = await retrieve(user.id, standalone, { documentIds: input.documentIds });

    let content: string;
    let status: "answered" | "not_found";
    let citations: Citation[] = [];
    let warnings: string[] = [];

    if (documentsSearched === 0) {
      status = "not_found";
      content =
        pendingTitles.length > 0
          ? "Your documents are still being processed. Ask again in a moment."
          : input.documentIds?.length
            ? "None of the selected documents are ready to search yet."
            : "You don't have any processed documents yet. Upload a document and wait for it to finish processing, then ask again.";
      send({ type: "delta", text: content });
    } else if (passages.length === 0) {
      status = "not_found";
      content = "I couldn't find anything in your documents related to this question.";
      send({ type: "delta", text: content });
    } else {
      send({ type: "status", stage: "answering" });
      const answer = await streamAnswer(input.question, standalone, passages, (text) => send({ type: "delta", text }), abort.signal);
      const verified = verifyAnswer(answer.text, passages, input.question, answer.notFound);
      status = answer.notFound ? "not_found" : "answered";
      content = verified.content || "I couldn't find this in your documents.";
      citations = verified.citations;
      warnings = verified.warnings;
    }
    if (pendingTitles.length > 0 && documentsSearched > 0) {
      // Don't let "not found" read as "not in my documents" when some weren't searched.
      warnings.push(`Still processing, so not searched: ${pendingTitles.join(", ")}. Ask again once ${pendingTitles.length === 1 ? "it's" : "they're"} ready.`);
    }

    const message = await withTransaction(async (client) => {
      const { rows } = await client.query<MessageRow>(
        `INSERT INTO messages (conversation_id, user_id, role, content, status, citations, warnings)
         VALUES ($1, $2, 'assistant', $3, $4, $5, $6)
         RETURNING id, role, content, status, citations, warnings, created_at`,
        [convId, user.id, content, status, JSON.stringify(citations), JSON.stringify(warnings)],
      );
      const saved = rows[0]!;
      // Documents this answer depends on; deleting any of them redacts it.
      const docIds = answerSourceDocuments(content, passages, citations);
      if (docIds.length > 0) {
        await client.query(
          "INSERT INTO message_sources (message_id, document_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING",
          [saved.id, docIds],
        );
      }
      return toMessage(saved);
    });
    send({ type: "done", message });
  } catch (err) {
    if (abort.signal.aborted) return; // client went away; nothing to send
    console.error("chat failed:", err);
    const errorText = "Something went wrong while answering. Please try again.";
    await pool
      .query("INSERT INTO messages (conversation_id, user_id, role, content, status) VALUES ($1, $2, 'assistant', $3, 'error')", [convId, user.id, errorText])
      .catch(() => {});
    send({ type: "error", error: errorText });
  } finally {
    res.end();
  }
});
