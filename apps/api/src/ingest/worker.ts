import { pool, withTransaction } from "../db/pool.js";
import { embed, toVectorLiteral } from "../lib/openai.js";
import { chunkBlocks, embeddingInput } from "./chunk.js";
import { parseDocument } from "./parse.js";
import { summarizeDocument } from "./summarize.js";
import { ParseError, type SupportedType } from "./types.js";

/**
 * Background ingestion. The document_versions table is the queue:
 * claim with FOR UPDATE SKIP LOCKED (safe with several API instances),
 * parse → chunk → embed → summarise, then commit everything in one transaction.
 */

const POLL_MS = 2000;
const CONCURRENCY = 2;
const MAX_ATTEMPTS = 3;
const INSERT_BATCH = 200;
/** A job stuck in "processing" this long (e.g. the process crashed) is picked up again. */
const STALE_AFTER = "10 minutes";

interface Job {
  id: string;
  document_id: string;
  user_id: string;
  filename: string;
  mime_type: string;
  file_bytes: Buffer;
  attempts: number;
  title: string;
}

let running = 0;
let timer: NodeJS.Timeout | undefined;
let stopped = false;

export function startWorker(): void {
  stopped = false;
  timer = setInterval(() => void kick(), POLL_MS);
  void kick();
}

export function stopWorker(): void {
  stopped = true;
  if (timer) clearInterval(timer);
}

/** Try to fill free worker slots now (called after an upload, and on a timer). */
export async function kick(): Promise<void> {
  while (!stopped && running < CONCURRENCY) {
    const job = await claimNext();
    if (!job) return;
    running++;
    void processJob(job).finally(() => {
      running--;
      void kick();
    });
  }
}

async function claimNext(): Promise<Job | null> {
  const { rows } = await pool.query<Job>(
    `UPDATE document_versions v
        SET status = 'processing', attempts = v.attempts + 1, locked_at = now()
       FROM documents d
      WHERE v.id = (
              SELECT id FROM document_versions
               WHERE status = 'queued'
                  OR (status = 'processing' AND locked_at < now() - $1::interval)
               ORDER BY created_at
               FOR UPDATE SKIP LOCKED
               LIMIT 1)
        AND d.id = v.document_id
    RETURNING v.id, v.document_id, v.user_id, v.filename, v.mime_type, v.file_bytes, v.attempts, d.title`,
    [STALE_AFTER],
  );
  return rows[0] ?? null;
}

export async function processJob(job: Job): Promise<void> {
  try {
    const type = typeFromMime(job.mime_type);
    const parsed = await parseDocument(type, job.file_bytes);
    const chunks = chunkBlocks(parsed.blocks);
    if (chunks.length === 0) throw new ParseError("No readable text was found in this document.");

    const vectors = await embed(chunks.map((c) => embeddingInput(job.title, c)));
    const overview = await summarizeDocument(job.title, chunks).catch((err) => {
      console.warn(`summary failed for version ${job.id}:`, (err as Error).message);
      return null;
    });

    await withTransaction(async (client) => {
      // Lock the document row: serialises with uploads of newer versions and with deletes.
      const { rows } = await client.query<{ current_version_id: string | null }>(
        `SELECT d.current_version_id FROM documents d
           JOIN document_versions v ON v.document_id = d.id
          WHERE v.id = $1 FOR UPDATE OF d`,
        [job.id],
      );
      const doc = rows[0];
      if (!doc) return; // deleted while we were processing: nothing to write
      if (doc.current_version_id !== job.id) {
        // A newer version was uploaded meanwhile. This one can never be searched, so drop it.
        await client.query("DELETE FROM document_versions WHERE id = $1", [job.id]);
        return;
      }

      for (let start = 0; start < chunks.length; start += INSERT_BATCH) {
        const batch = chunks.slice(start, start + INSERT_BATCH);
        await client.query(
          `INSERT INTO chunks (version_id, document_id, user_id, chunk_index, page_start, page_end, section, content, embedding)
           SELECT $1, $2, $3, t.idx, t.ps, t.pe, t.sec, t.content, t.emb::vector
             FROM unnest($4::int[], $5::int[], $6::int[], $7::text[], $8::text[], $9::text[])
                  AS t(idx, ps, pe, sec, content, emb)`,
          [
            job.id,
            job.document_id,
            job.user_id,
            batch.map((c) => c.index),
            batch.map((c) => c.pageStart),
            batch.map((c) => c.pageEnd),
            batch.map((c) => c.section),
            batch.map((c) => c.content),
            batch.map((c) => toVectorLiteral(vectors[c.index]!)),
          ],
        );
      }
      await client.query(
        `UPDATE document_versions
            SET status = 'ready', error = NULL, locked_at = NULL, processed_at = now(),
                page_count = $2, chunk_count = $3, pages_without_text = $4,
                summary = $5, suggested_questions = $6
          WHERE id = $1`,
        [job.id, parsed.pageCount, chunks.length, parsed.pagesWithoutText, overview?.summary ?? null, overview?.suggestedQuestions ?? []],
      );
      // The new version is live: older versions (file bytes, chunks, embeddings) are removed for good.
      await client.query(
        "DELETE FROM document_versions WHERE document_id = $1 AND id <> $2",
        [job.document_id, job.id],
      );
    });
  } catch (err) {
    await recordFailure(job, err);
  }
}

async function recordFailure(job: Job, err: unknown): Promise<void> {
  const isUserError = err instanceof ParseError;
  const retry = !isUserError && job.attempts < MAX_ATTEMPTS;
  if (!isUserError) console.error(`ingestion failed for version ${job.id} (attempt ${job.attempts}):`, err);
  const message = isUserError
    ? err.message
    : "Processing failed because of a server error. Try uploading the file again.";
  await pool.query(
    `UPDATE document_versions SET status = $2, error = $3, locked_at = NULL WHERE id = $1`,
    [job.id, retry ? "queued" : "failed", retry ? null : message],
  );
}

function typeFromMime(mime: string): SupportedType {
  switch (mime) {
    case "application/pdf":
      return "pdf";
    case "text/markdown":
      return "md";
    case "text/plain":
      return "txt";
    default:
      return "docx";
  }
}
