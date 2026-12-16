-- 0020_platform_credit_config.sql
-- Stores admin-configurable runtime model routing overrides and margin regulator
-- safeguards for Synapse Prepaid Credits (takes effect live without restarts).

CREATE TABLE IF NOT EXISTS platform_credit_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  model_overrides JSONB NOT NULL DEFAULT '{}'::jsonb,
  markup_multiplier DOUBLE PRECISION,
  max_single_call_raw_usd DOUBLE PRECISION,
  updated_by TEXT,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sjuser') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON platform_credit_config TO sjuser;
  END IF;
END $$;
