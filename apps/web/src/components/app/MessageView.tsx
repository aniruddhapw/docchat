"use client";

import { AlertTriangle, Ban, FileSearch, History } from "lucide-react";
import type { ChatMessage, Citation } from "shared";
import { formatPages } from "@/lib/format";
import { Markdown } from "./Markdown";

export function UserMessage({ message }: { message: ChatMessage }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-zinc-900 px-4 py-2.5 text-sm text-white dark:bg-zinc-100 dark:text-zinc-900">
        {message.content}
      </div>
    </div>
  );
}

export function AssistantMessage({ message, onCite }: { message: ChatMessage; onCite: (c: Citation) => void }) {
  const byN = new Map(message.citations.map((c) => [c.n, c]));

  if (message.status === "redacted" || message.status === "error") {
    const Icon = message.status === "redacted" ? Ban : AlertTriangle;
    return (
      <div className="flex items-start gap-2 text-sm italic text-zinc-500">
        <Icon className="mt-0.5 size-4 shrink-0" />
        <p>{message.content}</p>
      </div>
    );
  }

  return (
    <div className="space-y-3 text-sm leading-relaxed">
      {message.status === "not_found" && (
        <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-zinc-500">
          <FileSearch className="size-3.5" /> Not found in your documents
        </p>
      )}
      <div className="text-zinc-800 dark:text-zinc-200">
        <Markdown text={message.content} citable={new Set(byN.keys())} onCite={(n) => byN.get(n) && onCite(byN.get(n)!)} />
      </div>

      {message.warnings.length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[13px] text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          {message.warnings.map((w) => (
            <p key={w} className="flex gap-2">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <span>{w}</span>
            </p>
          ))}
        </div>
      )}

      {message.citations.length > 0 && (
        <div>
          <p className="mb-1.5 text-xs font-medium text-zinc-500">Sources</p>
          <div className="flex flex-wrap gap-1.5">
            {message.citations.map((c) => (
              <button
                key={c.n}
                onClick={() => onCite(c)}
                className="flex max-w-full items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2 py-1 text-left text-xs hover:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-zinc-600"
              >
                <span className="font-semibold text-zinc-500">{c.n}</span>
                <span className="truncate font-medium">{c.documentTitle}</span>
                {formatPages(c.pageStart, c.pageEnd) && <span className="shrink-0 text-zinc-500">{formatPages(c.pageStart, c.pageEnd)}</span>}
                {c.outdated && (
                  <span className="flex shrink-0 items-center gap-0.5 text-amber-700 dark:text-amber-400" title="This document has been replaced by a newer version since this answer">
                    <History className="size-3" /> old version
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
