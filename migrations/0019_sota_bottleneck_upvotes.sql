-- 0019_sota_bottleneck_upvotes.sql
-- Tracks per-user upvotes on SOTA bottlenecks so each user can upvote a bottleneck at most once.

CREATE TABLE IF NOT EXISTS sota_bottleneck_upvotes (
  id            serial PRIMARY KEY,
  bottleneck_id integer NOT NULL REFERENCES sota_bottlenecks(id) ON DELETE CASCADE,
  user_id       varchar NOT NULL,
  created_at    timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS sota_bottleneck_upvotes_bottleneck_user_unique
  ON sota_bottleneck_upvotes (bottleneck_id, user_id);

CREATE INDEX IF NOT EXISTS sota_bottleneck_upvotes_user_idx
  ON sota_bottleneck_upvotes (user_id);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sjuser') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON sota_bottleneck_upvotes TO sjuser;
    GRANT USAGE, SELECT ON SEQUENCE sota_bottleneck_upvotes_id_seq TO sjuser;
  END IF;
END $$;
