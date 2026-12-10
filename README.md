# DocChat

Upload your documents and ask questions about them in plain language. Every answer cites
the exact passages it came from, and when the answer isn't in your documents, it says so
instead of guessing.

**Live demo:** https://web-production-0f2bc986.up.railway.app (sign up with any email; the
demo has lower storage limits than the defaults below).

- PDF (including long, table-heavy ones), Word (.docx), .txt and .md
- Answers stream in, with numbered citations you can click to see the passage, its page and section
- Upload a file with the same name and it becomes the new version; old versions stop answering at once
- Delete a document and its file, text, embeddings and any answers built on it are gone
- Each document gets a short summary and suggested questions, for files you didn't write yourself

## Run it

**One command (Docker):**

```bash
cp .env.example .env   # then set OPENAI_API_KEY
docker compose up --build
```

Open http://localhost:3000.

**Local development** (Node 22+, Docker for Postgres):

```bash
npm install
cp .env.example .env   # then set OPENAI_API_KEY
npm run dev            # Postgres in Docker, API on :4000, web on :3000
```

**Checks:**

```bash
npm run typecheck && npm run lint -w web
npm test                 # unit + integration tests (integration needs Postgres: npm run db:up)
npm run eval -w api      # answer-quality eval against the running app, real models, a few cents
```

## How it works

```
browser ──► Next.js (apps/web) ──/api/* rewrite──► Express (apps/api) ──► Postgres + pgvector
                                                          │
                                                          └── background worker (same process)
```

The browser only ever talks to the Next.js origin, and `/api/*` is forwarded to Express, so
the session cookie is first-party and there is no CORS to get wrong.

**Ingestion** (`apps/api/src/ingest`). An upload is stored, then a Postgres-backed job queue
(`FOR UPDATE SKIP LOCKED`, retries, stale-job recovery) processes it:

1. **Parse.** The file type comes from the bytes, not the name. PDFs are read as positioned
   text items and rebuilt into lines, then into tables by aligning columns, so a table stays a
   table instead of becoming a stream of numbers. Repeated page headers and footers are
   removed, conservatively. Word files go through mammoth; text and Markdown keep their headings.
2. **Chunk.** Section-aware chunks of about 1,800 characters. A chunk never mixes two sections,
   overlap is carried only within a section, and a split table repeats its header row in every
   piece, so "Q3 revenue" still means something on its own.
3. **Embed** with `text-embedding-3-small`, and summarize with a small model.

**Answering** (`apps/api/src/rag`):

1. **Rewrite** a follow-up ("and Europe?") into a standalone question.
2. **Retrieve.** Hybrid search: vector similarity, plus keyword search for exact figures,
   codes and names that embeddings blur, merged with reciprocal rank fusion. Every query is
   filtered by the user's id and by each document's *current* version.
3. **Answer.** The model sees only numbered passages, wrapped as untrusted data, and is told to
   cite every fact, never use outside knowledge, flag conflicts between documents, and reply
   `NOT_FOUND` when the passages don't contain the answer.
4. **Verify,** in code, not by asking the model again. Citations to passages that weren't shown
   are dropped. An answer with no valid citation is flagged. Any figure in the answer that
   doesn't appear in the cited passages is named in a warning ("these figures don't appear in
   the cited sources: 7,790,000; they may be calculated or mistaken").

## Design decisions

The six things people said they need from a document assistant, and what each one became:

| What people need | What the app does |
|---|---|
| A wrong answer is worse than none; show sources | Grounded prompt plus a `NOT_FOUND` path, citations on every fact, and verification in code that drops bad citations and flags unsupported figures |
| My documents are private | Every query filters by the signed-in user's id, taken from the session and never from the request. Retrieval filters at two layers. Integration tests try every route with another user's ids |
| Newer versions replace old ones | Same-name upload becomes a new version that is current immediately. Search joins on the current version only, and old versions are purged once the new one is ready |
| Long PDFs full of tables | Table-aware PDF parsing, table headers repeated across chunks, keyword search for exact figures, page numbers on every citation |
| Documents written by others | Passages are delimited as data and escaped (text, file names and headings). Summaries and suggested questions show what's inside |
| Delete means gone | One transaction removes file bytes, versions, chunks and embeddings, and redacts every answer that depended on the document. No soft deletes |

**The decision I'd defend hardest: refuse rather than guess, and check the answer in code.**
The cheapest way to make a RAG demo look good is to let the model fill gaps from what it
already knows. That is also how it produces confident, wrong, uncited answers, which is the
worst outcome for someone relying on their own contracts or reports. So the model is
told to say "not found", and its output is not trusted blindly: deterministic checks
remove citations to passages it never saw and call out numbers that aren't in its sources. It
sometimes means a less impressive answer. It never means a made-up one presented as fact.

## Trade-offs

- **Postgres for everything** (data, vectors, keyword search, job queue). One service to run
  and back up, and deletes are transactional across files, text and vectors. A dedicated
  vector database or queue would scale further but would make "delete means gone" a
  multi-system problem.
- **File bytes stored in Postgres** rather than object storage: simple, and deleted in the
  same transaction. Fine at this scale; at real volume they'd move to S3 with a delete job.
- **Worker in the API process.** One deployable. A large upload competes with chat for CPU;
  the queue design already allows moving the worker to its own process.
- **Small, fast models** (`gpt-5.4-mini` for answers, `nano` for summaries). Answers start in
  about 2 seconds. Verification in code covers part of the accuracy gap a larger model would close.
- **Conservative redaction on delete.** An answer is redacted if it cites the document or shows
  its content (its name, its figures, or a run of its words). This can redact an answer that
  only mentioned the document in passing; that is the safer mistake.

## Not built, and why

- **OCR for scanned PDFs.** Pages with no text are detected and named to the user; adding OCR
  is a separate pipeline with its own accuracy problems.
- **Page numbers for Word and text files.** These formats have no fixed pages; citations
  show the section instead.
- **Sharing documents between users, teams, SSO.** Out of scope; isolation is per user.
- **Email verification, password reset and account deletion.** Needed before real use.
- **Spreadsheets and slides.** PDF, Word, text and Markdown cover the documents people described.

## Risks and known limitations

- **A right number from the wrong row.** Verification checks that a figure exists in the
  cited passage, not that it belongs to the row the question asked about.
- **Retrieval misses.** If the right passage isn't in the top 8, the honest answer is "not
  found" even though the document contains it. The eval tracks this, but it's a small eval.
- **Prompt injection** is contained, not solved. The model is told not to follow document
  text, and the delimiters can't be forged, but a determined attack could still sway wording.
  The model has no tools and sees only the user's own passages, which limits the damage.
- **Cost abuse.** Per-minute and per-day question limits, upload size, document count and
  storage caps bound the cost per account, but anyone can create accounts.
- **Small documents** can become a single chunk spanning several pages, so a citation may
  show a page range rather than one page.

## Tests

- **Unit tests:** PDF parsing (tables, headers/footers), chunking, the verifier, and prompt
  escaping against injection through text, file names and headings.
- **Integration tests** run the real app and SQL against a throwaway database, with OpenAI
  mocked: tenant isolation on every route and in search, versioning, delete, an end-to-end
  injection case, and every limit. They were mutation-checked: removing the `user_id`
  filters makes them fail.
- **Eval** (`apps/api/eval`): 10 questions over fixture documents that include a table, a
  conflict between two documents, a prompt injection, and questions whose answer isn't there.

## Deployment

The live demo runs on Railway as three services: `pgvector/pgvector:pg17` with a volume, and
the API and web Dockerfiles from this repo. The API reaches the database and the web app
reaches the API over Railway's private network, and only the web app is public. Behind
Railway's edge and the Next.js proxy, set `TRUST_PROXY=2` so rate limits key on the real
client IP. Limits are configurable through the environment; see `.env.example`.

## Built with AI

Built with Claude Code. [`CLAUDE.md`](CLAUDE.md) holds the rules the AI follows on every
change, and [`AI_NOTES.md`](AI_NOTES.md) logs every place it got something wrong and how
it was caught.

## Layout

```
apps/api         Express API, ingestion worker, retrieval and answering, migrations, tests, eval
apps/web         Next.js app (App Router) and Tailwind UI
packages/shared  zod schemas and types used by both
```
