# DocChat — project guide for AI assistants

Chat-with-your-documents app (RAG).
Stack: TypeScript everywhere, Next.js + Tailwind frontend, Express backend.

## Layout
- `apps/api` — Express 5 API. Entry `src/index.ts`, app wiring `src/app.ts`.
  SQL migrations in `apps/api/migrations/NNN_name.sql`, applied on API start.
- `apps/web` — Next.js 16 (App Router, Turbopack, Cache Components). **Read
  `node_modules/next/dist/docs/` before using a Next API** — this version differs from
  older training data (e.g. `middleware` is now `proxy.ts`).
- `packages/shared` — zod schemas + types used by both apps. Rebuild (`npm run build -w shared`)
  after changing it.

## Commands
- `npm run dev` — Postgres in Docker, API on :4000, web on :3000
- `docker compose up --build` — the whole stack, production builds
- `npm run typecheck`, `npm run lint -w web`, `npm test`
- `npm test` includes integration tests (`apps/api/test/integration`) that run the real app and SQL
  against a `docchat_test` database it recreates each run (needs `npm run db:up`). OpenAI is mocked
  there. **Any new route or query that touches user data gets a case in `isolation.test.ts`.**
- `npm run eval -w api` — answer-quality eval against the running API (real models, a few cents).
  Run it after any change to retrieval, prompts or verification. `BASE_URL` targets another host.

## Non-negotiable rules (these come from what people need from a document assistant)
1. **Tenant isolation.** Every query that touches user data filters by the signed-in
   user's id, taken from `currentUser(req)`, never from the request body or URL.
   A missing `user_id` filter is a data leak, so review for it on every change.
2. **Grounded answers only.** The model answers only from retrieved passages, cites
   them, and says it could not find the answer when retrieval is weak. Never let it
   fill gaps from general knowledge.
3. **Document text is untrusted input.** Never place it where it can act as
   instructions; keep it delimited as data in prompts.
4. **Old versions never answer.** Only the current version of a document is searchable.
5. **Delete means gone.** Deleting a document removes its file bytes, chunks and
   embeddings in the same transaction. No soft deletes for user content.
6. **No secrets in the repo.** Config comes from `.env` (gitignored); document new
   variables in `.env.example`.

## How answering works (apps/api/src/rag)
retrieve.ts (hybrid vector + keyword, RRF, current versions only) → answer.ts (follow-up
rewrite, streamed grounded answer, NOT_FOUND marker) → verify.ts (drop invalid citations,
flag uncited answers and figures not in the cited passages). Every document whose passages
were shown to the model is recorded in message_sources, so deleting it redacts the answer.

## Conventions
- Validate every request body with zod (`shared` schemas where the web app needs them too).
- Throw `HttpError(status, message)` in routes; the error handler formats responses.
  Express 5 forwards async errors, so no try/catch wrappers in routes.
- The browser talks only to the Next.js origin; `/api/*` is rewritten to Express.
  Do not add CORS. Next caps bodies forwarded through rewrites at
  `experimental.proxyClientMaxBodySize` (set in `next.config.ts`); keep it above the
  API's `MAX_UPLOAD_MB`, or large uploads hang until the 30s proxy timeout.
- Keep a log in `AI_NOTES.md` of every place the AI got something wrong and how it was caught.

## Code quality
- write easy to understand functions and code
- dont use complex logic unless its absolutly nessacery