-- A document is what the user sees ("Lease.pdf"). Each upload of it is a version.
-- Only the CURRENT version is ever searchable; see the retrieval query, which joins
-- chunks to documents.current_version_id.
CREATE TABLE documents (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title              text NOT NULL,
  current_version_id uuid,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
-- Re-uploading a file with the same name (case-insensitive) makes a new version.
CREATE UNIQUE INDEX documents_user_title_idx ON documents (user_id, lower(title));

CREATE TYPE version_status AS ENUM ('queued', 'processing', 'ready', 'failed');

CREATE TABLE document_versions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id    uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version_number int  NOT NULL,
  filename       text NOT NULL,
  mime_type      text NOT NULL,
  size_bytes     int  NOT NULL,
  sha256         text NOT NULL,
  -- Original bytes live in the same database, so deleting a document removes
  -- the file, its chunks and its embeddings in one transaction.
  file_bytes     bytea NOT NULL,
  status         version_status NOT NULL DEFAULT 'queued',
  error          text,
  attempts       int NOT NULL DEFAULT 0,
  locked_at      timestamptz,
  page_count     int,
  chunk_count    int,
  -- Pages where no text could be extracted (likely scanned images).
  pages_without_text int[] NOT NULL DEFAULT '{}',
  summary        text,
  suggested_questions text[] NOT NULL DEFAULT '{}',
  created_at     timestamptz NOT NULL DEFAULT now(),
  processed_at   timestamptz,
  UNIQUE (document_id, version_number)
);
CREATE INDEX document_versions_queue_idx ON document_versions (created_at) WHERE status IN ('queued', 'processing');
CREATE INDEX document_versions_document_idx ON document_versions (document_id);

ALTER TABLE documents
  ADD CONSTRAINT documents_current_version_fk
  FOREIGN KEY (current_version_id) REFERENCES document_versions(id) ON DELETE SET NULL
  DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE chunks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id   uuid NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  document_id  uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  -- Denormalised so every retrieval query can filter by owner directly.
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chunk_index  int  NOT NULL,
  page_start   int,
  page_end     int,
  section      text,
  content      text NOT NULL,
  -- Keyword search catches exact numbers, codes and names that embeddings miss.
  content_tsv  tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
  embedding    vector(1536) NOT NULL,
  UNIQUE (version_id, chunk_index)
);
CREATE INDEX chunks_user_idx ON chunks (user_id);
CREATE INDEX chunks_version_idx ON chunks (version_id);
CREATE INDEX chunks_tsv_idx ON chunks USING gin (content_tsv);
CREATE INDEX chunks_embedding_idx ON chunks USING hnsw (embedding vector_cosine_ops);
