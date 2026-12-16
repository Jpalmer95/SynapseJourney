-- 0022_per_topic_technical_level.sql
-- Moves learner technical level to optional per-topic context (beginner | intermediate | advanced | expert | NULL)
-- since expertise varies across fields and evolves over time.

ALTER TABLE topic_learning_prefs
  ADD COLUMN IF NOT EXISTS technical_level TEXT;
