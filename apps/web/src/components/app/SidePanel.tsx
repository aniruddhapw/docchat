"use client";

import { AlertTriangle, ExternalLink, History, MessageSquare, Trash2, Upload, X } from "lucide-react";
import type { Citation, DocumentInfo } from "shared";
import { Spinner } from "@/components/ui/Spinner";
import { fileKind, formatBytes, formatPages, timeAgo } from "@/lib/format";
import { Markdown } from "./Markdown";

export type PanelState = { kind: "source"; citation: Citation } | { kind: "document"; documentId: string } | null;

export function SidePanel(props: {
  state: PanelState;
  documents: DocumentInfo[] | null;
  onClose: () => void;
  onAskAbout: (question: string, documentId: string) => void;
  onReplace: (doc: DocumentInfo) => void;
  onDelete: (doc: DocumentInfo) => void;
}) {
  if (!props.state) return null;
  return (
    <>
      {/* On small screens the panel is a drawer over the chat. */}
      <div className="fixed inset-0 z-30 bg-black/30 lg:hidden" onClick={props.onClose} aria-hidden="true" />
      <aside
        aria-label={props.state.kind === "source" ? "Source" : "Document overview"}
        className="fixed inset-y-0 right-0 z-40 flex w-[min(28rem,100vw)] flex-col border-l border-zinc-200 bg-white shadow-xl lg:static lg:z-auto lg:w-[26rem] lg:shrink-0 lg:shadow-none dark:border-zinc-800 dark:bg-zinc-950"
      >
        <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
          <h2 className="text-sm font-semibold">{props.state.kind === "source" ? `Source ${props.state.citation.n}` : "Document"}</h2>
          <button onClick={props.onClose} aria-label="Close panel" className="rounded p-1 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100">
            <X className="size-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {props.state.kind === "source" ? (
            <SourceView citation={props.state.citation} document={props.documents?.find((d) => d.id === (props.state as { citation: Citation }).citation.documentId)} />
          ) : (
            <DocumentView
              document={props.documents?.find((d) => d.id === (props.state as { documentId: string }).documentId)}
              onAskAbout={props.onAskAbout}
              onReplace={props.onReplace}
              onDelete={props.onDelete}
            />
          )}
        </div>
      </aside>
    </>
  );
}

function SourceView({ citation: c, document }: { citation: Citation; document?: DocumentInfo }) {
  const pages = formatPages(c.pageStart, c.pageEnd);
  const stillCurrent = document?.currentVersion?.id === c.versionId;
  const isPdf = fileKind(c.documentTitle) === "PDF";
  const fileUrl = `/api/documents/${c.documentId}/file${isPdf && c.pageStart ? `#page=${c.pageStart}` : ""}`;

  return (
    <div className="space-y-4">
      <div>
        <p className="font-medium">{c.documentTitle}</p>
        <p className="mt-0.5 text-xs text-zinc-500">
          {[`Version ${c.versionNumber}`, pages, c.section ? `“${c.section}”` : null].filter(Boolean).join(" · ")}
        </p>
      </div>

      {!stillCurrent && (
        <p className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[13px] text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          <History className="mt-0.5 size-3.5 shrink-0" />
          {document
            ? `This passage is from version ${c.versionNumber}. The document has since been replaced, so ask again for an answer from the current version.`
            : "This document is no longer in your library."}
        </p>
      )}

      <div className="rounded-lg border border-zinc-200 bg-zinc-50 px-3.5 py-3 text-[13px] leading-relaxed text-zinc-800 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200">
        <Markdown text={c.quote} />
      </div>
      <p className="text-xs text-zinc-500">This is the exact text the answer was based on.</p>

      {stillCurrent && (
        <a href={fileUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-sm font-medium underline-offset-4 hover:underline">
          <ExternalLink className="size-3.5" />
          {isPdf ? `Open the PDF${c.pageStart ? ` at page ${c.pageStart}` : ""}` : "Download the original"}
        </a>
      )}
    </div>
  );
}

function DocumentView({
  document: d,
  onAskAbout,
  onReplace,
  onDelete,
}: {
  document?: DocumentInfo;
  onAskAbout: (question: string, documentId: string) => void;
  onReplace: (doc: DocumentInfo) => void;
  onDelete: (doc: DocumentInfo) => void;
}) {
  if (!d) return <p className="text-sm text-zinc-500">This document is no longer in your library.</p>;
  const v = d.currentVersion;
  const busy = v?.status === "queued" || v?.status === "processing";

  return (
    <div className="space-y-5">
      <div>
        <p className="break-words font-medium">{d.title}</p>
        {v && (
          <p className="mt-0.5 text-xs text-zinc-500">
            {[
              `Version ${v.number}`,
              fileKind(d.title),
              v.pageCount ? `${v.pageCount} pages` : null,
              formatBytes(v.sizeBytes),
              `uploaded ${timeAgo(v.createdAt)}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
      </div>

      {busy && (
        <p className="flex items-center gap-2 text-sm text-zinc-500">
          <Spinner /> Reading and indexing this document…
        </p>
      )}
      {v?.status === "failed" && (
        <p className="flex gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/50 dark:text-red-300">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {v.error}
        </p>
      )}
      {v && v.pagesWithoutText.length > 0 && (
        <p className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[13px] text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>
            No text could be read on {v.pagesWithoutText.length === 1 ? "page" : "pages"} {summarizePages(v.pagesWithoutText)}. They may be scanned
            images, so answers can&apos;t use them.
          </span>
        </p>
      )}

      {d.summary && (
        <div>
          <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-zinc-500">What&apos;s in it</h3>
          <p className="text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">{d.summary}</p>
          <p className="mt-1.5 text-xs text-zinc-400">Summary generated automatically. Check important details in the document itself.</p>
        </div>
      )}

      {d.suggestedQuestions.length > 0 && (
        <div>
          <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-zinc-500">Ask about this document</h3>
          <div className="space-y-1.5">
            {d.suggestedQuestions.map((q) => (
              <button
                key={q}
                onClick={() => onAskAbout(q, d.id)}
                className="flex w-full items-start gap-2 rounded-lg border border-zinc-200 px-3 py-2 text-left text-sm hover:border-zinc-400 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:border-zinc-600 dark:hover:bg-zinc-900"
              >
                <MessageSquare className="mt-0.5 size-3.5 shrink-0 text-zinc-400" />
                {q}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-t border-zinc-200 pt-4 dark:border-zinc-800">
        {v?.status === "ready" && (
          <a
            href={`/api/documents/${d.id}/file`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-md border border-zinc-300 px-3 py-1.5 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
          >
            <ExternalLink className="size-3.5" /> Open original
          </a>
        )}
        <button
          onClick={() => onReplace(d)}
          className="inline-flex items-center gap-1.5 rounded-md border border-zinc-300 px-3 py-1.5 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
        >
          <Upload className="size-3.5" /> New version
        </button>
        <button
          onClick={() => onDelete(d)}
          className="inline-flex items-center gap-1.5 rounded-md border border-red-200 px-3 py-1.5 text-sm font-medium text-red-600 hover:bg-red-50 dark:border-red-900/60 dark:text-red-400 dark:hover:bg-red-950/40"
        >
          <Trash2 className="size-3.5" /> Delete
        </button>
      </div>
    </div>
  );
}

/** [1,2,3,7] -> "1–3, 7" */
function summarizePages(pages: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < pages.length; i++) {
    let j = i;
    while (j + 1 < pages.length && pages[j + 1] === pages[j]! + 1) j++;
    out.push(i === j ? `${pages[i]}` : `${pages[i]}–${pages[j]}`);
    i = j;
  }
  return out.join(", ");
}
