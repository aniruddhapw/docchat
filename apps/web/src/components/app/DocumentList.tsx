"use client";

import { AlertTriangle, Eye, FileText, RotateCcw, Trash2, Upload, UploadCloud, X } from "lucide-react";
import { useRef } from "react";
import { SUPPORTED_EXTENSIONS, type DocumentInfo } from "shared";
import { Menu } from "@/components/ui/Menu";
import { Spinner } from "@/components/ui/Spinner";
import type { UploadTask } from "@/hooks/useDocuments";
import { fileKind } from "@/lib/format";

export const ACCEPT = SUPPORTED_EXTENSIONS.join(",");

export function DocumentList(props: {
  documents: DocumentInfo[] | null;
  uploads: UploadTask[];
  selectedId: string | null;
  onUpload: (files: File[], replaceId?: string) => void;
  onDismissUpload: (id: string) => void;
  onOpen: (doc: DocumentInfo) => void;
  onDelete: (doc: DocumentInfo) => void;
  onRestore: (doc: DocumentInfo) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const replaceTarget = useRef<string | null>(null);

  return (
    <section aria-labelledby="docs-heading" className="flex min-h-0 flex-col">
      <div className="flex items-center justify-between px-3 pb-2 pt-3">
        <h2 id="docs-heading" className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
          Documents
        </h2>
        <button
          onClick={() => input.current?.click()}
          className="flex items-center gap-1.5 rounded-md bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
        >
          <Upload className="size-3.5" /> Upload
        </button>
        <input
          ref={input}
          type="file"
          multiple
          accept={ACCEPT}
          className="hidden"
          onChange={(e) => {
            props.onUpload([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
        <input
          ref={replaceInput}
          type="file"
          accept={ACCEPT}
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f && replaceTarget.current) props.onUpload([f], replaceTarget.current);
            e.target.value = "";
          }}
        />
      </div>

      <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
        {props.uploads.map((u) => (
          <li key={u.id} className="flex items-center gap-2 rounded-md px-2 py-2 text-sm">
            {u.error ? <AlertTriangle className="size-4 shrink-0 text-red-500" /> : <Spinner className="size-4 shrink-0 text-zinc-400" />}
            <div className="min-w-0 flex-1">
              <p className="truncate">{u.name}</p>
              <p className={`truncate text-xs ${u.error ? "text-red-600 dark:text-red-400" : "text-zinc-500"}`}>{u.error ?? "Uploading…"}</p>
            </div>
            {u.error && (
              <button aria-label="Dismiss" onClick={() => props.onDismissUpload(u.id)} className="rounded p-1 text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100">
                <X className="size-3.5" />
              </button>
            )}
          </li>
        ))}

        {props.documents === null && <li className="px-2 py-2 text-sm text-zinc-500">Loading…</li>}

        {props.documents?.length === 0 && props.uploads.length === 0 && (
          <li>
            <button
              onClick={() => input.current?.click()}
              className="flex w-full flex-col items-center gap-2 rounded-lg border border-dashed border-zinc-300 px-3 py-6 text-center text-sm text-zinc-500 hover:border-zinc-400 hover:text-zinc-700 dark:border-zinc-700 dark:hover:text-zinc-300"
            >
              <UploadCloud className="size-5" />
              <span>Upload or drop files here</span>
              <span className="text-xs">PDF, Word, .txt or .md · up to 25 MB</span>
            </button>
          </li>
        )}

        {props.documents?.map((doc) => {
          const v = doc.currentVersion;
          const busy = v?.status === "queued" || v?.status === "processing";
          const failed = v?.status === "failed";
          const selected = props.selectedId === doc.id;
          return (
            <li key={doc.id}>
              <div
                role="button"
                tabIndex={0}
                onClick={() => props.onOpen(doc)}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), props.onOpen(doc))}
                className={`group flex cursor-pointer items-start gap-2 rounded-md px-2 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 ${
                  selected ? "bg-zinc-200/70 dark:bg-zinc-800" : "hover:bg-zinc-100 dark:hover:bg-zinc-800/60"
                }`}
              >
                <span className="mt-0.5 shrink-0">
                  {busy ? (
                    <Spinner className="size-4 text-zinc-400" />
                  ) : failed ? (
                    <AlertTriangle className="size-4 text-red-500" />
                  ) : (
                    <FileText className="size-4 text-zinc-400" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium" title={doc.title}>
                    {doc.title}
                  </p>
                  <p className={`truncate text-xs ${failed ? "text-red-600 dark:text-red-400" : "text-zinc-500"}`}>
                    {busy
                      ? v?.number && v.number > 1
                        ? `Processing version ${v.number}…`
                        : "Processing…"
                      : failed
                        ? (v?.error ?? "Processing failed")
                        : [v && v.number > 1 ? `v${v.number}` : null, fileKind(doc.title), v?.pageCount ? `${v.pageCount} pages` : null]
                            .filter(Boolean)
                            .join(" · ")}
                  </p>
                  {doc.previousVersionNumber && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onRestore(doc);
                      }}
                      className="mt-1 flex items-center gap-1 text-xs font-medium text-zinc-700 underline-offset-2 hover:underline dark:text-zinc-300"
                    >
                      <RotateCcw className="size-3" /> Restore version {doc.previousVersionNumber}
                    </button>
                  )}
                </div>
                <div className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
                  <Menu
                    label={`Actions for ${doc.title}`}
                    items={[
                      { label: "Overview", icon: <Eye className="size-4" />, onSelect: () => props.onOpen(doc) },
                      {
                        label: "Upload new version",
                        icon: <Upload className="size-4" />,
                        onSelect: () => {
                          replaceTarget.current = doc.id;
                          replaceInput.current?.click();
                        },
                      },
                      { label: "Delete", icon: <Trash2 className="size-4" />, destructive: true, onSelect: () => props.onDelete(doc) },
                    ]}
                  />
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
