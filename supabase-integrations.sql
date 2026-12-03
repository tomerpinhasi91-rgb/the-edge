-- ============================================================
-- The Edge — private store for connections (Outlook tokens, phone push subscriptions)
-- Run once in: Supabase → SQL Editor → New query → paste → Run
-- ============================================================
-- Row Level Security is ON with NO policies, so the browser can never read these rows.
-- Only the server (service role key) can — which is what we want for login tokens.

CREATE TABLE IF NOT EXISTS integrations (
  user_id    uuid        NOT NULL,
  provider   text        NOT NULL,           -- 'outlook' | 'push'
  key        text        NOT NULL DEFAULT '',-- e.g. one row per phone for push
  data       jsonb       NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, provider, key)
);

ALTER TABLE integrations ENABLE ROW LEVEL SECURITY;
