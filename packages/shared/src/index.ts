import { z } from "zod";

export const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address").max(254),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(200, "Password is too long"),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export interface PublicUser {
  id: string;
  email: string;
  createdAt: string;
}

export interface ApiError {
  error: string;
  details?: Record<string, string[]>;
}

export type VersionStatus = "queued" | "processing" | "ready" | "failed";

export interface DocumentVersionInfo {
  id: string;
  number: number;
  filename: string;
  status: VersionStatus;
  /** User-facing reason when status is "failed". */
  error: string | null;
  sizeBytes: number;
  pageCount: number | null;
  chunkCount: number | null;
  /** Pages with no extractable text (likely scanned) — answers can't use them. */
  pagesWithoutText: number[];
  createdAt: string;
  processedAt: string | null;
}

export interface DocumentInfo {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  /** The version answers come from. Older versions are never searched. */
  currentVersion: DocumentVersionInfo | null;
  /** Set when the newest upload failed and the previous version can be restored. */
  previousVersionNumber: number | null;
  summary: string | null;
  suggestedQuestions: string[];
}

export type UploadOutcome = "created" | "new_version" | "unchanged";

export const SUPPORTED_EXTENSIONS = [".pdf", ".docx", ".txt", ".md"] as const;

// ---------- chat ----------

export type AnswerStatus = "answered" | "not_found" | "redacted" | "error";

/** A passage an answer cites. `n` matches the [n] marker in the answer text. */
export interface Citation {
  n: number;
  documentId: string;
  documentTitle: string;
  versionId: string;
  versionNumber: number;
  pageStart: number | null;
  pageEnd: number | null;
  section: string | null;
  /** The cited passage's text, so the user can check the answer against it. */
  quote: string;
  /** True when the document has been replaced by a newer version since this answer. */
  outdated?: boolean;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  status: AnswerStatus | null;
  citations: Citation[];
  warnings: string[];
  createdAt: string;
}

export interface ConversationSummary {
  id: string;
  title: string;
  updatedAt: string;
}

/** Server-sent events streamed by POST /api/chat. */
export type ChatEvent =
  | { type: "conversation"; conversationId: string; userMessage: ChatMessage }
  | { type: "status"; stage: "searching" | "answering" }
  | { type: "delta"; text: string }
  | { type: "done"; message: ChatMessage }
  | { type: "error"; error: string };

export const askSchema = z.object({
  conversationId: z.uuid().optional(),
  question: z.string().trim().min(1, "Type a question").max(2000, "Keep questions under 2000 characters"),
  /** Limit the search to these documents. Omit to search all of them. */
  documentIds: z.array(z.uuid()).max(500).optional(),
});
export type AskInput = z.infer<typeof askSchema>;
