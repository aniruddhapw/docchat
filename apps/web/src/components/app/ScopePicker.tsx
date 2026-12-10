"use client";

import { Check, ChevronDown, Files } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { DocumentInfo } from "shared";

/** Choose which documents a question searches. Empty selection = all documents. */
export function ScopePicker({
  documents,
  selected,
  onChange,
}: {
  documents: DocumentInfo[];
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const ready = documents.filter((d) => d.currentVersion?.status === "ready");
  const label =
    selected.length === 0
      ? "All documents"
      : selected.length === 1
        ? (documents.find((d) => d.id === selected[0])?.title ?? "1 document")
        : `${selected.length} documents`;

  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex max-w-56 items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
      >
        <Files className="size-3.5 shrink-0" />
        <span className="truncate">Searching: {label}</span>
        <ChevronDown className="size-3.5 shrink-0" />
      </button>
      {open && (
        <div className="absolute bottom-full left-0 z-30 mb-1 max-h-72 w-72 overflow-y-auto rounded-lg border border-zinc-200 bg-white py-1 shadow-lg dark:border-zinc-800 dark:bg-zinc-900">
          <button onClick={() => onChange([])} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800">
            <span className="size-4">{selected.length === 0 && <Check className="size-4" />}</span>
            All documents
          </button>
          <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />
          {ready.length === 0 && <p className="px-3 py-2 text-sm text-zinc-500">No documents are ready yet.</p>}
          {ready.map((d) => (
            <button key={d.id} onClick={() => toggle(d.id)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800">
              <span className="size-4 shrink-0">{selected.includes(d.id) && <Check className="size-4" />}</span>
              <span className="truncate">{d.title}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
