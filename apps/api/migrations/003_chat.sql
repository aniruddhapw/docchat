CREATE TABLE conversations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX conversations_user_idx ON conversations (user_id, updated_at DESC);

CREATE TYPE message_role AS ENUM ('user', 'assistant');
-- answered: grounded answer with citations
-- not_found: the documents don't contain the answer (a real, first-class outcome)
-- redacted: a source document was deleted, so text taken from it was removed
-- error: generation failed
CREATE TYPE answer_status AS ENUM ('answered', 'not_found', 'redacted', 'error');

CREATE TABLE messages (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role            message_role NOT NULL,
  content         text NOT NULL,
  status          answer_status,
  -- Snapshot of the passages the answer cited (quote, document, version, pages).
  citations       jsonb NOT NULL DEFAULT '[]',
  -- Verification warnings, e.g. figures not found verbatim in the cited passages.
  warnings        jsonb NOT NULL DEFAULT '[]',
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_conversation_idx ON messages (conversation_id, created_at);

-- Which documents an answer drew on. Answers quote document text, so when a
-- document is deleted every answer that used it is redacted (see documents route).
CREATE TABLE message_sources (
  message_id  uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  document_id uuid NOT NULL,
  PRIMARY KEY (message_id, document_id)
);
CREATE INDEX message_sources_document_idx ON message_sources (document_id);
