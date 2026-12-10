"use client";

import { useCallback, useRef, useState } from "react";
import type { ChatMessage, ConversationSummary } from "shared";
import { api, ApiRequestError } from "@/lib/api";
import { streamChat } from "@/lib/chat";

export type Stage = "idle" | "searching" | "answering";

/** One conversation's messages, plus sending a question and streaming the answer. */
export function useChat(onConversationsChanged: () => void) {
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [streaming, setStreaming] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage>("idle");
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const open = useCallback(async (id: string | null) => {
    abortRef.current?.abort();
    setError(null);
    setStreaming(null);
    setStage("idle");
    setConversationId(id);
    if (!id) {
      setMessages([]);
      return;
    }
    const res = await api<{ conversation: ConversationSummary; messages: ChatMessage[] }>(`/conversations/${id}`);
    setMessages(res.messages);
  }, []);

  const ask = useCallback(
    async (question: string, documentIds?: string[]) => {
      if (stage !== "idle") return;
      setError(null);
      setStage("searching");
      setStreaming("");
      const abort = new AbortController();
      abortRef.current = abort;
      // Show the question immediately; replaced by the stored copy when the server confirms it.
      const pendingId = `pending-${Date.now()}`;
      setMessages((m) => [
        ...m,
        { id: pendingId, role: "user", content: question, status: null, citations: [], warnings: [], createdAt: new Date().toISOString() },
      ]);
      try {
        await streamChat(
          { question, conversationId: conversationId ?? undefined, documentIds },
          (e) => {
            if (e.type === "conversation") {
              setConversationId(e.conversationId);
              setMessages((m) => m.map((x) => (x.id === pendingId ? e.userMessage : x)));
              onConversationsChanged();
            } else if (e.type === "status") setStage(e.stage);
            else if (e.type === "delta") {
              setStage("answering");
              setStreaming((s) => (s ?? "") + e.text);
            } else if (e.type === "done") {
              setMessages((m) => [...m, e.message]);
              setStreaming(null);
            } else if (e.type === "error") setError(e.error);
          },
          abort.signal,
        );
      } catch (err) {
        if (!abort.signal.aborted) {
          setError(err instanceof ApiRequestError ? err.message : "Couldn't reach the server. Check your connection and try again.");
          // Remove the optimistic question unless the server already stored it (it would have a real id by now).
          setMessages((m) => m.filter((x) => x.id !== pendingId));
        }
      } finally {
        setStreaming(null);
        setStage("idle");
      }
    },
    [conversationId, onConversationsChanged, stage],
  );

  const stop = useCallback(() => abortRef.current?.abort(), []);

  return { conversationId, messages, streaming, stage, error, setError, open, ask, stop, setMessages };
}

export function useConversations() {
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const refresh = useCallback(async () => {
    const res = await api<{ conversations: ConversationSummary[] }>("/conversations");
    setConversations(res.conversations);
  }, []);
  const remove = useCallback(
    async (id: string) => {
      await api(`/conversations/${id}`, { method: "DELETE" });
      await refresh();
    },
    [refresh],
  );
  return { conversations, refresh, remove };
}
