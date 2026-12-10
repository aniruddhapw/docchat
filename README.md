# DocChat

Upload your documents and ask questions about them in plain language. Every answer
cites the passages it came from, and when the answer isn't in your documents, it says so.

> Work in progress: milestone 1 (scaffold + auth) is done. Upload, retrieval and chat follow.

## Run it

**One command (Docker):**

```bash
cp .env.example .env   # then add your OPENAI_API_KEY
docker compose up --build
```

Open http://localhost:3000.

**Local development:**

```bash
npm install
cp .env.example .env
npm run dev
```

This starts Postgres in Docker, the API on :4000 and the web app on :3000.

## Architecture (so far)

```
browser ──► Next.js (apps/web, :3000) ──/api/* rewrite──► Express (apps/api, :4000) ──► Postgres + pgvector
```

- The browser only talks to the Next.js origin, and `/api/*` is forwarded to Express.
  The session cookie is therefore first-party: no CORS, and no third-party cookie
  problems when web and API are deployed on different hosts.
- **Auth:** email + password. Passwords are hashed with scrypt (built into Node). Sessions
  are random 256-bit tokens in an `httpOnly`, `SameSite=Lax` cookie, and only their SHA-256
  hash is stored. Login is rate-limited and runs in constant time whether or not the
  email exists.

_Decisions, trade-offs, what's not built and risks will be filled in as the build progresses._
