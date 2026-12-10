# AI setup and notes

## Setup
- **Tool:** Claude Code (Claude Opus 5.5) in the Claude desktop app.
- **Project guide:** [`CLAUDE.md`](CLAUDE.md) holds the rules the AI must follow on every
  change. They come from six things people need from a document assistant: answers they can
  trust with sources shown, privacy, current versions only, long table-heavy PDFs, documents
  written by others, and deletion that really deletes.
- **Working mode:** milestone by milestone. The AI proposes and implements each
  milestone; I review the diff, run it, and steer before the next one.

## Where the AI was wrong (running log)

### 1. A lockfile that only worked on macOS
**What happened:** While pinning TypeScript, the AI deleted `package-lock.json` and
reinstalled with the old root `node_modules` still on disk. That hits a known npm bug
(npm/cli#4828): the regenerated lockfile listed only the macOS native binaries for
Tailwind's `oxide` engine and Next's SWC compiler. Everything worked locally.

**How it was caught:** The Docker build (Linux, musl) failed with
`Cannot find module '@tailwindcss/oxide-linux-arm64-musl'`. Checking the lockfile showed
only `*-darwin-arm64` entries for those packages.

**Fix:** Removed every `node_modules` and the lockfile, reinstalled from clean, and
checked that the Linux entries were present before rebuilding.

**Lesson:** "Works on my machine" is not verification for a project that other people
run in Docker. The Docker build is now part of checking each milestone.

### 2. Next.js version drift (caught before it bit)
The installed Next.js is 16.5, which is newer than the AI's training data: `middleware.ts`
is now `proxy.ts`, and `LayoutProps` is a generated type that needs `next typegen` before
`tsc`. The AI read the docs bundled in `node_modules/next/dist/docs` instead of writing
from memory. The typecheck failure on `LayoutProps` was the signal.
