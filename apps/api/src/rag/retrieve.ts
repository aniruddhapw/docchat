import { pool } from "../db/pool.js";
import { embed, toVectorLiteral } from "../lib/openai.js";

export interface Passage {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  versionId: string;
  versionNumber: number;
  pageStart: number | null;
  pageEnd: number | null;
  section: string | null;
  content: string;
  /** Cosine similarity to the query (null if only keyword search found it). */
  similarity: number | null;
  /** Whether keyword search matched it. */
  keywordMatch: boolean;
}

export interface RetrievalResult {
  passages: Passage[];
  /** How many processed documents were searched. 0 means there was nothing to search. */
  documentsSearched: number;
  /** Documents in scope that couldn't be searched because they are still processing. */
  pendingTitles: string[];
}

const CANDIDATES = 40;
const RRF_K = 60;

/**
 * Hybrid search over the user's own documents, current versions only.
 *
 * - Vector search finds passages that mean the same thing in different words.
 * - Keyword search finds exact figures, codes and names ("FY2024", "Clause 14.2")
 *   that embeddings blur. Terms are ORed, so a natural question still matches.
 * - Reciprocal rank fusion merges the two lists without comparing their raw scores.
 *
 * Every row is filtered by user_id AND joined to documents.current_version_id:
 * other users' chunks and older versions can never be returned.
 */
export async function retrieve(
  userId: string,
  query: string,
  opts: { documentIds?: string[]; limit?: number } = {},
): Promise<RetrievalResult> {
  const limit = opts.limit ?? 8;
  const [queryVector] = await embed([query]);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL hnsw.ef_search = 100");

    const { rows: scope } = await client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM documents d JOIN document_versions v ON v.id = d.current_version_id
        WHERE d.user_id = $1 AND v.status = 'ready' AND ($2::uuid[] IS NULL OR d.id = ANY($2))`,
      [userId, opts.documentIds ?? null],
    );
    const documentsSearched = scope[0]!.n;
    const { rows: pending } = await client.query<{ title: string }>(
      `SELECT d.title FROM documents d JOIN document_versions v ON v.id = d.current_version_id
        WHERE d.user_id = $1 AND v.status IN ('queued', 'processing') AND ($2::uuid[] IS NULL OR d.id = ANY($2))
        ORDER BY d.title`,
      [userId, opts.documentIds ?? null],
    );
    const pendingTitles = pending.map((r) => r.title);
    if (documentsSearched === 0) {
      await client.query("COMMIT");
      return { passages: [], documentsSearched, pendingTitles };
    }

    const { rows } = await client.query<{
      chunk_id: string;
      document_id: string;
      title: string;
      version_id: string;
      version_number: number;
      page_start: number | null;
      page_end: number | null;
      section: string | null;
      content: string;
      similarity: number | null;
      keyword_match: boolean;
    }>(
      `WITH scope AS (
         SELECT d.id AS document_id, d.title, v.id AS version_id, v.version_number
           FROM documents d JOIN document_versions v ON v.id = d.current_version_id
          WHERE d.user_id = $1 AND v.status = 'ready' AND ($4::uuid[] IS NULL OR d.id = ANY($4))
       ),
       vec AS (
         SELECT c.id, 1 - (c.embedding <=> $2::vector) AS similarity,
                row_number() OVER (ORDER BY c.embedding <=> $2::vector) AS rnk
           FROM chunks c JOIN scope s ON s.version_id = c.version_id
          WHERE c.user_id = $1
          ORDER BY c.embedding <=> $2::vector
          LIMIT $5
       ),
       q AS (
         -- NULL (matches nothing) when the question is all stopwords, e.g. "what is it".
         SELECT to_tsquery('simple', nullif(array_to_string(array(
                  SELECT quote_literal(l) FROM unnest(tsvector_to_array(to_tsvector('english', $3))) AS l
                ), ' | '), '')) AS tsq
       ),
       kw AS (
         SELECT c.id, row_number() OVER (ORDER BY ts_rank_cd(c.content_tsv, q.tsq) DESC) AS rnk
           FROM chunks c JOIN scope s ON s.version_id = c.version_id, q
          WHERE c.user_id = $1 AND c.content_tsv @@ q.tsq
          ORDER BY ts_rank_cd(c.content_tsv, q.tsq) DESC
          LIMIT $5
       ),
       fused AS (
         SELECT coalesce(vec.id, kw.id) AS id,
                coalesce(1.0 / ($6 + vec.rnk), 0) + coalesce(1.0 / ($6 + kw.rnk), 0) AS score,
                vec.similarity, kw.id IS NOT NULL AS keyword_match
           FROM vec FULL OUTER JOIN kw ON kw.id = vec.id
       )
       SELECT c.id AS chunk_id, c.document_id, s.title, c.version_id, s.version_number,
              c.page_start, c.page_end, c.section, c.content, f.similarity, f.keyword_match
         FROM fused f
         JOIN chunks c ON c.id = f.id AND c.user_id = $1
         JOIN scope s ON s.version_id = c.version_id
        ORDER BY f.score DESC
        LIMIT $7`,
      [userId, toVectorLiteral(queryVector!), query, opts.documentIds ?? null, CANDIDATES, RRF_K, limit],
    );
    await client.query("COMMIT");

    return {
      documentsSearched,
      pendingTitles,
      passages: rows.map((r) => ({
        chunkId: r.chunk_id,
        documentId: r.document_id,
        documentTitle: r.title,
        versionId: r.version_id,
        versionNumber: r.version_number,
        pageStart: r.page_start,
        pageEnd: r.page_end,
        section: r.section,
        content: r.content,
        similarity: r.similarity === null ? null : Number(r.similarity),
        keywordMatch: r.keyword_match,
      })),
    };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
