import { createHash } from "node:crypto";
import { Router, type Request } from "express";
import multer from "multer";
import rateLimit from "express-rate-limit";
import type { PoolClient } from "pg";
import { z } from "zod";
import type { DocumentInfo, UploadOutcome } from "shared";
import { currentUser, requireUser } from "../auth/session.js";
import { config } from "../config.js";
import { pool, withTransaction } from "../db/pool.js";
import { kick } from "../ingest/worker.js";
import { detectType } from "../ingest/parse.js";
import { MIME_TYPES } from "../ingest/types.js";
import { HttpError } from "../lib/errors.js";

export const documentsRouter = Router();
documentsRouter.use(requireUser);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 1, fields: 5 },
});

const uploadLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 60,
  keyGenerator: (req) => currentUser(req).id,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many uploads. Wait a few minutes and try again." },
});

const idParam = z.object({ id: z.uuid() });
function docId(req: Request): string {
  const parsed = idParam.safeParse(req.params);
  if (!parsed.success) throw new HttpError(404, "Document not found");
  return parsed.data.id;
}

// ---------- queries ----------

const DOCUMENT_SELECT = `
  SELECT d.id, d.title, d.created_at, d.updated_at,
         v.id AS v_id, v.version_number, v.filename, v.status, v.error, v.size_bytes,
         v.page_count, v.chunk_count, v.pages_without_text, v.created_at AS v_created_at,
         v.processed_at, v.summary, v.suggested_questions,
         (SELECT max(p.version_number) FROM document_versions p
           WHERE p.document_id = d.id AND p.id <> v.id AND p.status = 'ready') AS previous_version_number
    FROM documents d
    LEFT JOIN document_versions v ON v.id = d.current_version_id`;

interface DocumentRow {
  id: string;
  title: string;
  created_at: Date;
  updated_at: Date;
  v_id: string | null;
  version_number: number;
  filename: string;
  status: "queued" | "processing" | "ready" | "failed";
  error: string | null;
  size_bytes: number;
  page_count: number | null;
  chunk_count: number | null;
  pages_without_text: number[];
  v_created_at: Date;
  processed_at: Date | null;
  summary: string | null;
  suggested_questions: string[];
  previous_version_number: number | null;
}

function toDocumentInfo(r: DocumentRow): DocumentInfo {
  return {
    id: r.id,
    title: r.title,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
    currentVersion: r.v_id
      ? {
          id: r.v_id,
          number: r.version_number,
          filename: r.filename,
          status: r.status,
          error: r.error,
          sizeBytes: r.size_bytes,
          pageCount: r.page_count,
          chunkCount: r.chunk_count,
          pagesWithoutText: r.pages_without_text,
          createdAt: r.v_created_at.toISOString(),
          processedAt: r.processed_at?.toISOString() ?? null,
        }
      : null,
    // Offer a restore only when the newest upload failed.
    previousVersionNumber: r.status === "failed" ? r.previous_version_number : null,
    summary: r.summary,
    suggestedQuestions: r.suggested_questions,
  };
}

async function getDocument(userId: string, id: string, db: Pick<PoolClient, "query"> = pool): Promise<DocumentInfo> {
  const { rows } = await db.query<DocumentRow>(`${DOCUMENT_SELECT} WHERE d.user_id = $1 AND d.id = $2`, [userId, id]);
  const row = rows[0];
  if (!row) throw new HttpError(404, "Document not found");
  return toDocumentInfo(row);
}

// ---------- upload helpers ----------

interface IncomingFile {
  filename: string;
  bytes: Buffer;
  mimeType: string;
  sha256: string;
}

function readUpload(req: Request): IncomingFile {
  const file = req.file;
  if (!file) throw new HttpError(400, "Choose a file to upload");
  // Browsers send UTF-8 filenames, but multer decodes the header as latin1.
  const decoded = Buffer.from(file.originalname, "latin1").toString("utf8");
  const filename = decoded.replace(/^.*[\\/]/, "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 200) || "Untitled";
  const type = detectType(filename, file.buffer);
  if (!type) throw new HttpError(415, "Unsupported file type. Upload a PDF, Word (.docx), .txt or .md file.");
  if (file.size === 0) throw new HttpError(400, "This file is empty");
  return {
    filename,
    bytes: file.buffer,
    mimeType: MIME_TYPES[type],
    sha256: createHash("sha256").update(file.buffer).digest("hex"),
  };
}

/**
 * Add a version to a (locked) document. The new version becomes current immediately,
 * so the previous version stops answering at once, even before the new one is processed.
 */
async function addVersion(client: PoolClient, userId: string, documentId: string, file: IncomingFile): Promise<UploadOutcome> {
  const { rows } = await client.query<{ sha256: string | null; status: string | null; max_version: number | null }>(
    `SELECT cv.sha256, cv.status,
            (SELECT max(version_number) FROM document_versions WHERE document_id = $1 AND user_id = $2) AS max_version
       FROM documents d LEFT JOIN document_versions cv ON cv.id = d.current_version_id
      WHERE d.id = $1 AND d.user_id = $2`,
    [documentId, userId],
  );
  const current = rows[0];
  // Same bytes as the version already in use: nothing to do.
  if (current?.sha256 === file.sha256 && current.status !== "failed") return "unchanged";

  const { rows: used } = await client.query<{ bytes: string }>(
    "SELECT coalesce(sum(size_bytes), 0) AS bytes FROM document_versions WHERE user_id = $1",
    [userId],
  );
  if (Number(used[0]!.bytes) + file.bytes.length > config.MAX_STORAGE_MB_PER_USER * 1024 * 1024) {
    throw new HttpError(403, `You've used your ${config.MAX_STORAGE_MB_PER_USER} MB of storage. Delete some documents to upload more.`);
  }

  const versionNumber = (current?.max_version ?? 0) + 1;
  const { rows: inserted } = await client.query<{ id: string }>(
    `INSERT INTO document_versions (document_id, user_id, version_number, filename, mime_type, size_bytes, sha256, file_bytes)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [documentId, userId, versionNumber, file.filename, file.mimeType, file.bytes.length, file.sha256, file.bytes],
  );
  await client.query("UPDATE documents SET current_version_id = $2, updated_at = now() WHERE id = $1 AND user_id = $3", [
    documentId,
    inserted[0]!.id,
    userId,
  ]);
  // A failed or never-finished version is replaced, not kept: only a ready version is worth restoring.
  await client.query(
    "DELETE FROM document_versions WHERE document_id = $1 AND user_id = $3 AND id <> $2 AND status <> 'ready'",
    [documentId, inserted[0]!.id, userId],
  );
  return versionNumber === 1 ? "created" : "new_version";
}

// ---------- routes ----------

documentsRouter.get("/", async (req, res) => {
  const { rows } = await pool.query<DocumentRow>(
    `${DOCUMENT_SELECT} WHERE d.user_id = $1 ORDER BY d.updated_at DESC`,
    [currentUser(req).id],
  );
  res.json({ documents: rows.map(toDocumentInfo) });
});

/** Upload a file. A file with the same name as an existing document becomes its new version. */
documentsRouter.post("/", uploadLimiter, upload.single("file"), async (req, res) => {
  const user = currentUser(req);
  const file = readUpload(req);

  const result = await withTransaction(async (client) => {
    await client.query("INSERT INTO documents (user_id, title) VALUES ($1, $2) ON CONFLICT DO NOTHING", [user.id, file.filename]);
    const { rows } = await client.query<{ id: string; is_new: boolean }>(
      `SELECT id, current_version_id IS NULL AS is_new FROM documents
        WHERE user_id = $1 AND lower(title) = lower($2) FOR UPDATE`,
      [user.id, file.filename],
    );
    const doc = rows[0]!;
    if (doc.is_new) {
      const { rows: count } = await client.query<{ n: number }>("SELECT count(*)::int AS n FROM documents WHERE user_id = $1", [user.id]);
      if (count[0]!.n > config.MAX_DOCUMENTS_PER_USER) {
        throw new HttpError(403, `You can store up to ${config.MAX_DOCUMENTS_PER_USER} documents. Delete some to upload more.`);
      }
    }
    const outcome = await addVersion(client, user.id, doc.id, file);
    return { outcome, document: await getDocument(user.id, doc.id, client) };
  });

  if (result.outcome !== "unchanged") void kick();
  res.status(result.outcome === "unchanged" ? 200 : 201).json(result);
});

/** Upload a new version of a specific document, whatever the file is called. */
documentsRouter.post("/:id/versions", uploadLimiter, upload.single("file"), async (req, res) => {
  const user = currentUser(req);
  const id = docId(req);
  const file = readUpload(req);
  const result = await withTransaction(async (client) => {
    const { rowCount } = await client.query("SELECT 1 FROM documents WHERE id = $1 AND user_id = $2 FOR UPDATE", [id, user.id]);
    if (!rowCount) throw new HttpError(404, "Document not found");
    const outcome = await addVersion(client, user.id, id, file);
    return { outcome, document: await getDocument(user.id, id, client) };
  });
  if (result.outcome !== "unchanged") void kick();
  res.status(result.outcome === "unchanged" ? 200 : 201).json(result);
});

/** After a failed upload, go back to the last version that processed successfully. */
documentsRouter.post("/:id/restore", async (req, res) => {
  const user = currentUser(req);
  const id = docId(req);
  const document = await withTransaction(async (client) => {
    const { rows } = await client.query<{ prev: string | null; cur_status: string | null }>(
      `SELECT (SELECT p.id FROM document_versions p
                WHERE p.document_id = d.id AND p.status = 'ready' AND p.id <> d.current_version_id
                ORDER BY p.version_number DESC LIMIT 1) AS prev,
              cv.status AS cur_status
         FROM documents d LEFT JOIN document_versions cv ON cv.id = d.current_version_id
        WHERE d.id = $1 AND d.user_id = $2 FOR UPDATE OF d`,
      [id, user.id],
    );
    const row = rows[0];
    if (!row) throw new HttpError(404, "Document not found");
    if (row.cur_status !== "failed" || !row.prev) throw new HttpError(409, "There is no earlier version to restore");
    await client.query("UPDATE documents SET current_version_id = $2, updated_at = now() WHERE id = $1", [id, row.prev]);
    await client.query("DELETE FROM document_versions WHERE document_id = $1 AND id <> $2", [id, row.prev]);
    return getDocument(user.id, id, client);
  });
  res.json({ document });
});

documentsRouter.get("/:id", async (req, res) => {
  res.json({ document: await getDocument(currentUser(req).id, docId(req)) });
});

/** The original file of the current version, so users can check a citation in context. */
documentsRouter.get("/:id/file", async (req, res) => {
  const { rows } = await pool.query<{ filename: string; mime_type: string; file_bytes: Buffer }>(
    `SELECT v.filename, v.mime_type, v.file_bytes
       FROM documents d JOIN document_versions v ON v.id = d.current_version_id
      WHERE d.id = $1 AND d.user_id = $2`,
    [docId(req), currentUser(req).id],
  );
  const file = rows[0];
  if (!file) throw new HttpError(404, "Document not found");
  const inline = file.mime_type === "application/pdf";
  res.setHeader("Content-Type", inline ? "application/pdf" : "application/octet-stream");
  res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
  // User-supplied bytes: never let them run as a page on our origin.
  res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'; object-src 'self'; plugin-types application/pdf");
  res.setHeader("Cache-Control", "private, no-store");
  res.send(file.file_bytes);
});

/**
 * Permanently delete a document: every version's file bytes, chunks and embeddings.
 * Chat answers that quoted it are redacted too, since they contain text taken from it.
 */
documentsRouter.delete("/:id", async (req, res) => {
  const user = currentUser(req);
  const id = docId(req);
  await withTransaction(async (client) => {
    const { rowCount } = await client.query("SELECT 1 FROM documents WHERE id = $1 AND user_id = $2 FOR UPDATE", [id, user.id]);
    if (!rowCount) throw new HttpError(404, "Document not found");
    await client.query(
      `UPDATE messages
          SET content = 'This answer was removed because a document it used was deleted.',
              status = 'redacted', citations = '[]', warnings = '[]'
        WHERE user_id = $2 AND id IN (SELECT message_id FROM message_sources WHERE document_id = $1)`,
      [id, user.id],
    );
    await client.query("DELETE FROM message_sources WHERE document_id = $1", [id]);
    await client.query("DELETE FROM documents WHERE id = $1 AND user_id = $2", [id, user.id]);
  });
  res.status(204).end();
});
