"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { DocumentInfo, UploadOutcome } from "shared";
import { api } from "@/lib/api";

const POLL_MS = 2000;

export interface UploadTask {
  id: string;
  name: string;
  error?: string;
}

/** The user's documents, polled while any of them is still processing. */
export function useDocuments() {
  const [documents, setDocuments] = useState<DocumentInfo[] | null>(null);
  const [uploads, setUploads] = useState<UploadTask[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const refresh = useCallback(async () => {
    const { documents } = await api<{ documents: DocumentInfo[] }>("/documents");
    setDocuments(documents);
    return documents;
  }, []);

  // Poll only while something is queued or processing.
  useEffect(() => {
    const busy = documents?.some((d) => d.currentVersion?.status === "queued" || d.currentVersion?.status === "processing");
    if (!busy) return;
    timer.current = setTimeout(() => void refresh().catch(() => {}), POLL_MS);
    return () => clearTimeout(timer.current);
  }, [documents, refresh]);

  useEffect(() => {
    void refresh().catch(() => setDocuments([]));
  }, [refresh]);

  const upload = useCallback(
    async (files: File[], replaceId?: string) => {
      for (const file of files) {
        const task: UploadTask = { id: crypto.randomUUID(), name: file.name };
        setUploads((u) => [...u, task]);
        try {
          const form = new FormData();
          form.append("file", file);
          const res = await api<{ outcome: UploadOutcome; document: DocumentInfo }>(
            replaceId ? `/documents/${replaceId}/versions` : "/documents",
            { method: "POST", body: form },
          );
          setUploads((u) => u.filter((t) => t.id !== task.id));
          if (res.outcome === "unchanged") setNotice(`${res.document.title} is identical to the version you already have.`);
          else if (res.outcome === "new_version") {
            setNotice(`Uploaded version ${res.document.currentVersion?.number} of ${res.document.title}. The previous version no longer answers questions.`);
          }
        } catch (err) {
          setUploads((u) => u.map((t) => (t.id === task.id ? { ...t, error: (err as Error).message } : t)));
        }
      }
      await refresh();
    },
    [refresh],
  );

  const dismissUpload = useCallback((id: string) => setUploads((u) => u.filter((t) => t.id !== id)), []);

  const remove = useCallback(
    async (id: string) => {
      await api(`/documents/${id}`, { method: "DELETE" });
      await refresh();
    },
    [refresh],
  );

  const restore = useCallback(
    async (id: string) => {
      await api(`/documents/${id}/restore`, { method: "POST" });
      await refresh();
    },
    [refresh],
  );

  return { documents, uploads, notice, setNotice, refresh, upload, dismissUpload, remove, restore };
}
