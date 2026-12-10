"use client";

import { LogOut, Menu as MenuIcon, MessageSquare, Plus, Trash2, UploadCloud, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DocumentInfo, PublicUser } from "shared";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useChat, useConversations } from "@/hooks/useChat";
import { useDocuments } from "@/hooks/useDocuments";
import { api } from "@/lib/api";
import { timeAgo } from "@/lib/format";
import { ChatView } from "./ChatView";
import { ACCEPT, DocumentList } from "./DocumentList";
import { SidePanel, type PanelState } from "./SidePanel";

export function AppShell() {
  const router = useRouter();
  const [user, setUser] = useState<PublicUser | null>(null);
  const docs = useDocuments();
  const convs = useConversations();
  const { refresh: refreshConversations } = convs;
  const chat = useChat(useCallback(() => void refreshConversations(), [refreshConversations]));
  const [panel, setPanel] = useState<PanelState>(null);
  const [scope, setScope] = useState<string[]>([]);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<DocumentInfo | null>(null);
  const [deleting, setDeleting] = useState(false);
  const uploadInput = useRef<HTMLInputElement>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const replaceTarget = useRef<string | null>(null);

  useEffect(() => {
    api<{ user: PublicUser }>("/auth/me")
      .then((r) => setUser(r.user))
      .catch(() => router.replace("/login"));
    void refreshConversations().catch(() => {});
  }, [router, refreshConversations]);

  // Ignore scope entries for documents that have since been deleted.
  const activeScope = docs.documents ? scope.filter((id) => docs.documents!.some((d) => d.id === id)) : scope;

  // Hide the "new version" notice after a while.
  useEffect(() => {
    if (!docs.notice) return;
    const t = setTimeout(() => docs.setNotice(null), 8000);
    return () => clearTimeout(t);
  }, [docs.notice, docs]);

  async function signOut() {
    await api("/auth/logout", { method: "POST" }).catch(() => {});
    router.replace("/login");
  }

  async function doDelete() {
    if (!confirmDelete) return;
    setDeleting(true);
    try {
      await docs.remove(confirmDelete.id);
      if (panel?.kind === "document" && panel.documentId === confirmDelete.id) setPanel(null);
      if (panel?.kind === "source" && panel.citation.documentId === confirmDelete.id) setPanel(null);
      // Answers that used this document were redacted on the server: reload the open conversation.
      if (chat.conversationId) await chat.open(chat.conversationId);
    } finally {
      setDeleting(false);
      setConfirmDelete(null);
    }
  }

  const startReplace = (doc: DocumentInfo) => {
    replaceTarget.current = doc.id;
    replaceInput.current?.click();
  };

  return (
    <div
      className="flex h-dvh flex-col bg-white text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100"
      onDragEnter={(e) => {
        if (e.dataTransfer.types.includes("Files")) setDragging(true);
      }}
    >
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-zinc-200 px-3 dark:border-zinc-800">
        <div className="flex items-center gap-2">
          <button onClick={() => setSidebarOpen(true)} aria-label="Open documents and chats" className="rounded p-1.5 hover:bg-zinc-100 md:hidden dark:hover:bg-zinc-800">
            <MenuIcon className="size-5" />
          </button>
          <span className="text-sm font-semibold tracking-tight">DocChat</span>
        </div>
        <div className="flex items-center gap-3 text-sm">
          <span className="hidden max-w-48 truncate text-zinc-500 sm:inline">{user?.email}</span>
          <button onClick={signOut} className="flex items-center gap-1.5 rounded-md px-2 py-1 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100">
            <LogOut className="size-4" /> <span className="hidden sm:inline">Sign out</span>
          </button>
        </div>
      </header>

      {docs.notice && (
        <div role="status" className="flex items-center justify-between gap-3 border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-200">
          <span>{docs.notice}</span>
          <button onClick={() => docs.setNotice(null)} aria-label="Dismiss" className="rounded p-0.5 hover:bg-emerald-100 dark:hover:bg-emerald-900/40">
            <X className="size-4" />
          </button>
        </div>
      )}

      <div className="relative flex min-h-0 flex-1">
        {/* Sidebar: static on desktop, drawer on mobile */}
        {sidebarOpen && <div className="fixed inset-0 z-30 bg-black/30 md:hidden" onClick={() => setSidebarOpen(false)} aria-hidden="true" />}
        <nav
          aria-label="Documents and chats"
          className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-zinc-200 bg-zinc-50 transition-transform md:static md:z-auto md:translate-x-0 dark:border-zinc-800 dark:bg-zinc-950 md:dark:bg-zinc-900/40 ${
            sidebarOpen ? "translate-x-0" : "-translate-x-full"
          }`}
        >
          <div className="flex items-center justify-between border-b border-zinc-200 px-3 py-2 md:hidden dark:border-zinc-800">
            <span className="text-sm font-semibold">DocChat</span>
            <button onClick={() => setSidebarOpen(false)} aria-label="Close" className="rounded p-1 hover:bg-zinc-200 dark:hover:bg-zinc-800">
              <X className="size-4" />
            </button>
          </div>

          <div className="flex min-h-0 flex-[3] flex-col">
            <DocumentList
              documents={docs.documents}
              uploads={docs.uploads}
              selectedId={panel?.kind === "document" ? panel.documentId : null}
              onUpload={(files, replaceId) => void docs.upload(files, replaceId)}
              onDismissUpload={docs.dismissUpload}
              onOpen={(d) => {
                setPanel({ kind: "document", documentId: d.id });
                setSidebarOpen(false);
              }}
              onDelete={setConfirmDelete}
              onRestore={(d) => void docs.restore(d.id)}
            />
          </div>

          <section aria-labelledby="chats-heading" className="flex min-h-0 flex-[2] flex-col border-t border-zinc-200 dark:border-zinc-800">
            <div className="flex items-center justify-between px-3 pb-2 pt-3">
              <h2 id="chats-heading" className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                Chats
              </h2>
              <button
                onClick={() => {
                  void chat.open(null);
                  setSidebarOpen(false);
                }}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-200 dark:text-zinc-400 dark:hover:bg-zinc-800"
              >
                <Plus className="size-3.5" /> New chat
              </button>
            </div>
            <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
              {convs.conversations.length === 0 && <li className="px-2 py-1 text-xs text-zinc-500">Your conversations will appear here.</li>}
              {convs.conversations.map((c) => (
                <li key={c.id} className="group relative">
                  <button
                    onClick={() => {
                      void chat.open(c.id);
                      setSidebarOpen(false);
                    }}
                    className={`flex w-full items-start gap-2 rounded-md px-2 py-1.5 pr-8 text-left text-sm ${
                      chat.conversationId === c.id ? "bg-zinc-200/70 dark:bg-zinc-800" : "hover:bg-zinc-100 dark:hover:bg-zinc-800/60"
                    }`}
                  >
                    <MessageSquare className="mt-0.5 size-3.5 shrink-0 text-zinc-400" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{c.title}</span>
                      <span className="block text-xs text-zinc-500">{timeAgo(c.updatedAt)}</span>
                    </span>
                  </button>
                  <button
                    aria-label={`Delete chat ${c.title}`}
                    onClick={async () => {
                      await convs.remove(c.id);
                      if (chat.conversationId === c.id) void chat.open(null);
                    }}
                    className="absolute right-1.5 top-1.5 rounded p-1 text-zinc-400 opacity-100 hover:bg-zinc-200 hover:text-red-600 sm:opacity-0 sm:group-hover:opacity-100 dark:hover:bg-zinc-800"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </nav>

        <main className="flex min-w-0 flex-1 flex-col">
          <ChatView
            messages={chat.messages}
            streaming={chat.streaming}
            stage={chat.stage}
            error={chat.error}
            documents={docs.documents}
            scope={activeScope}
            onScopeChange={setScope}
            onAsk={(q) => void chat.ask(q, activeScope.length ? activeScope : undefined)}
            onStop={chat.stop}
            onCite={(citation) => setPanel({ kind: "source", citation })}
            onUploadClick={() => uploadInput.current?.click()}
          />
        </main>

        <SidePanel
          state={panel}
          documents={docs.documents}
          onClose={() => setPanel(null)}
          onAskAbout={(q, id) => {
            setScope([id]);
            setPanel(null);
            void chat.open(null).then(() => chat.ask(q, [id]));
          }}
          onReplace={startReplace}
          onDelete={setConfirmDelete}
        />

        {dragging && (
          <div
            className="absolute inset-0 z-50 flex items-center justify-center border-2 border-dashed border-zinc-400 bg-white/90 dark:bg-zinc-950/90"
            onDragOver={(e) => e.preventDefault()}
            onDragLeave={(e) => e.currentTarget === e.target && setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const files = [...e.dataTransfer.files];
              if (files.length) void docs.upload(files);
            }}
          >
            <div className="pointer-events-none flex flex-col items-center gap-2 text-zinc-600 dark:text-zinc-300">
              <UploadCloud className="size-8" />
              <p className="text-sm font-medium">Drop files to upload</p>
              <p className="text-xs text-zinc-500">A file with the same name as an existing document becomes its new version.</p>
            </div>
          </div>
        )}
      </div>

      <input
        ref={uploadInput}
        type="file"
        multiple
        accept={ACCEPT}
        className="hidden"
        onChange={(e) => {
          void docs.upload([...(e.target.files ?? [])]);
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
          if (f && replaceTarget.current) void docs.upload([f], replaceTarget.current);
          e.target.value = "";
        }}
      />

      <ConfirmDialog
        open={confirmDelete !== null}
        title={`Delete ${confirmDelete?.title ?? "document"}?`}
        confirmLabel="Delete permanently"
        destructive
        busy={deleting}
        onConfirm={() => void doDelete()}
        onCancel={() => setConfirmDelete(null)}
      >
        <p>This permanently deletes the file, every version of it, and all text extracted from it.</p>
        <p>Any answers in your chats that used this document will be removed too. This can&apos;t be undone.</p>
      </ConfirmDialog>
    </div>
  );
}
