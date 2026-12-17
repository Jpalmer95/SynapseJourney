-- 0023_audio_overhaul_and_voice_tutor.sql
-- Adds multi-tier TTS preferences (Synapse Cloud Credits, BYOC/Local GPU TTS, Qwen fast mode),
-- custom tutor voice personas + WebRTC bridge config, per-course audio preload preference,
-- and disk/object-backed compressed audio metadata index (tts_audio_objects).

ALTER TABLE user_profiles
  ADD COLUMN IF NOT EXISTS tts_cloud_voice TEXT DEFAULT 'af_bella',
  ADD COLUMN IF NOT EXISTS tts_qwen_model_size TEXT DEFAULT '0.6B',
  ADD COLUMN IF NOT EXISTS tts_byoc_provider TEXT,
  ADD COLUMN IF NOT EXISTS tts_byoc_url TEXT,
  ADD COLUMN IF NOT EXISTS tts_byoc_api_key TEXT,
  ADD COLUMN IF NOT EXISTS tts_byoc_model TEXT,
  ADD COLUMN IF NOT EXISTS tts_byoc_voice TEXT,
  ADD COLUMN IF NOT EXISTS tutor_voice_profiles JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE topic_learning_prefs
  ADD COLUMN IF NOT EXISTS audio_preload_mode TEXT DEFAULT 'off';

CREATE TABLE IF NOT EXISTS tts_audio_objects (
  id SERIAL PRIMARY KEY,
  unit_id INTEGER REFERENCES lesson_units(id) ON DELETE CASCADE,
  voice_config_hash TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'synapse_cloud',
  format TEXT NOT NULL DEFAULT 'mp3',
  file_path TEXT NOT NULL,
  byte_size INTEGER NOT NULL DEFAULT 0,
  duration_sec DOUBLE PRECISION,
  char_count INTEGER NOT NULL DEFAULT 0,
  is_shared_catalog BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_accessed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS tts_audio_objects_unit_voice_unique
  ON tts_audio_objects (unit_id, voice_config_hash);

CREATE INDEX IF NOT EXISTS tts_audio_objects_last_accessed_idx
  ON tts_audio_objects (last_accessed_at ASC);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sjuser') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON tts_audio_objects TO sjuser;
    GRANT USAGE, SELECT ON SEQUENCE tts_audio_objects_id_seq TO sjuser;
  END IF;
END $$;
