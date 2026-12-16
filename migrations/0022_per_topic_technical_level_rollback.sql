-- Rollback: 0022_per_topic_technical_level.sql
ALTER TABLE topic_learning_prefs
  DROP COLUMN IF EXISTS technical_level;
