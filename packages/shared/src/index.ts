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
