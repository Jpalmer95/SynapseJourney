-- 0021_first_principles_dictionary_career.sql
-- Adds:
--   1. topic_knowledge_aids: cached First Principles Axiom Sheets and Dynamic Smart Dictionary
--      glossaries per course/topic (generated once, read free forever).
--   2. user_career_profiles: evolving user passions, curiosities, target horizons, optional
--      resume text, and cached Career & Frontier Trajectory recommendations.

CREATE TABLE IF NOT EXISTS topic_knowledge_aids (
  topic_id INTEGER PRIMARY KEY REFERENCES topics(id) ON DELETE CASCADE,
  first_principles_json JSONB,
  glossary_json JSONB,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS user_career_profiles (
  user_id VARCHAR PRIMARY KEY,
  interests TEXT[] NOT NULL DEFAULT '{}'::text[],
  curiosities_text TEXT,
  target_horizons TEXT[] NOT NULL DEFAULT '{}'::text[],
  resume_filename TEXT,
  resume_text TEXT,
  recommendations_json JSONB,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sjuser') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON topic_knowledge_aids TO sjuser;
    GRANT SELECT, INSERT, UPDATE, DELETE ON user_career_profiles TO sjuser;
  END IF;
END $$;
