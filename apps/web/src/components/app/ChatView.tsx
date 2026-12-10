"use client";

import { ArrowUp, FileSearch, Square, UploadCloud } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ChatMessage, Citation, DocumentInfo } from "shared";
import { Spinner } from "@/components/ui/Spinner";
import type { Stage } from "@/hooks/useChat";
import { Markdown } from "./Markdown";
import { AssistantMessage, UserMessage } from "./MessageView";
import { ScopePicker } from "./ScopePicker";

export function ChatView(props: {
  messages: ChatMessage[];
  streaming: string | null;
  stage: Stage;
  error: string | null;
  documents: DocumentInfo[] | null;
  scope: string[];
  onScopeChange: (ids: string[]) => void;
  onAsk: (question: string) => void;
  onStop: () => void;
  onCite: (c: Citation) => void;
  onUploadClick: () => void;
}) {
  const [draft, setDraft] = useState("");
  const bottom = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const busy = props.stage !== "idle";

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [props.messages.length, props.streaming]);

  // Grow the textarea with its content, up to a limit.
  useEffect(() => {
    const t = textarea.current;
    if (!t) return;
    t.style.height = "auto";
    t.style.height = `${Math.min(t.scrollHeight, 200)}px`;
  }, [draft]);

  function submit(e?: FormEvent) {
    e?.preventDefault();
    const q = draft.trim();
    if (!q || busy) return;
    props.onAsk(q);
    setDraft("");
  }

  const docs = props.documents ?? [];
  const readyDocs = docs.filter((d) => d.currentVersion?.status === "ready");
  const empty = props.messages.length === 0 && props.streaming === null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6">
          {empty ? (
            <EmptyState documents={docs} readyCount={readyDocs.length} onAsk={props.onAsk} onUploadClick={props.onUploadClick} />
          ) : (
            <div className="space-y-6">
              {props.messages.map((m) =>
                m.role === "user" ? <UserMessage key={m.id} message={m} /> : <AssistantMessage key={m.id} message={m} onCite={props.onCite} />,
              )}
              {props.streaming !== null && (
                <div className="text-sm leading-relaxed text-zinc-800 dark:text-zinc-200" aria-live="polite">
                  {props.streaming === "" ? (
                    <p className="flex items-center gap-2 text-zinc-500">
                      <Spinner /> {props.stage === "searching" ? "Searching your documents…" : "Reading the relevant passages…"}
                    </p>
                  ) : (
                    <Markdown text={props.streaming} citable={new Set()} />
                  )}
                </div>
              )}
              {props.error && (
                <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/50 dark:text-red-300">
                  {props.error}
                </p>
              )}
            </div>
          )}
          <div ref={bottom} />
        </div>
      </div>

      <div className="border-t border-zinc-200 bg-white/80 px-4 pb-4 pt-2 backdrop-blur sm:px-6 dark:border-zinc-800 dark:bg-zinc-950/80">
        <form onSubmit={submit} className="mx-auto w-full max-w-3xl">
          <div className="mb-1.5 flex items-center justify-between">
            <ScopePicker documents={docs} selected={props.scope} onChange={props.onScopeChange} />
            <p className="hidden text-xs text-zinc-400 xl:block">Answers come only from your documents.</p>
          </div>
          <div className="flex items-end gap-2 rounded-xl border border-zinc-300 bg-white px-3 py-2 shadow-sm focus-within:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-900">
            <label htmlFor="question" className="sr-only">
              Ask a question about your documents
            </label>
            <textarea
              id="question"
              ref={textarea}
              rows={1}
              value={draft}
              maxLength={2000}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submit();
                }
              }}
              placeholder={readyDocs.length ? "Ask a question about your documents…" : "Upload a document to start asking questions"}
              className="max-h-[200px] min-h-6 flex-1 resize-none bg-transparent py-1 text-sm outline-none placeholder:text-zinc-400"
            />
            {busy ? (
              <button type="button" onClick={props.onStop} aria-label="Stop" className="rounded-lg bg-zinc-200 p-2 hover:bg-zinc-300 dark:bg-zinc-800 dark:hover:bg-zinc-700">
                <Square className="size-4" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!draft.trim()}
                aria-label="Send"
                className="rounded-lg bg-zinc-900 p-2 text-white hover:bg-zinc-700 disabled:opacity-30 dark:bg-zinc-100 dark:text-zinc-900"
              >
                <ArrowUp className="size-4" />
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}

function EmptyState(props: { documents: DocumentInfo[]; readyCount: number; onAsk: (q: string) => void; onUploadClick: () => void }) {
  if (props.documents.length === 0) {
    return (
      <div className="flex flex-col items-center py-16 text-center">
        <UploadCloud className="size-8 text-zinc-400" />
        <h1 className="mt-4 text-xl font-semibold tracking-tight">Ask questions about your documents</h1>
        <p className="mt-2 max-w-md text-sm text-zinc-500">
          Upload contracts, policies, manuals or reports. Every answer cites the passage it came from, and if the answer isn&apos;t in your
          documents, you&apos;ll be told.
        </p>
        <button onClick={props.onUploadClick} className="mt-6 rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900">
          Upload a document
        </button>
        <p className="mt-3 text-xs text-zinc-400">PDF, Word, .txt or .md · up to 25 MB · or drop files anywhere</p>
      </div>
    );
  }

  // Suggested questions help with documents the user didn't write themselves.
  const suggestions = props.documents
    .filter((d) => d.currentVersion?.status === "ready")
    .flatMap((d) => d.suggestedQuestions.slice(0, 2).map((q) => ({ q, doc: d.title })))
    .slice(0, 6);

  return (
    <div className="py-10">
      <FileSearch className="size-7 text-zinc-400" />
      <h1 className="mt-3 text-xl font-semibold tracking-tight">What would you like to know?</h1>
      <p className="mt-1 text-sm text-zinc-500">
        {props.readyCount === 0
          ? "Your documents are still processing. You can ask once they're ready."
          : `Searching ${props.readyCount} document${props.readyCount === 1 ? "" : "s"}. Answers cite their sources.`}
      </p>
      {suggestions.length > 0 && (
        <div className="mt-6 grid gap-2 sm:grid-cols-2">
          {suggestions.map((s) => (
            <button
              key={s.q}
              onClick={() => props.onAsk(s.q)}
              className="rounded-lg border border-zinc-200 px-3 py-2.5 text-left text-sm hover:border-zinc-400 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:border-zinc-600 dark:hover:bg-zinc-900"
            >
              <span className="line-clamp-2">{s.q}</span>
              <span className="mt-1 block truncate text-xs text-zinc-500">{s.doc}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
