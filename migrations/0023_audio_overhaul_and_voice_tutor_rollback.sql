-- 0023_audio_overhaul_and_voice_tutor_rollback.sql
DROP TABLE IF EXISTS tts_audio_objects;

ALTER TABLE topic_learning_prefs
  DROP COLUMN IF EXISTS audio_preload_mode;

ALTER TABLE user_profiles
  DROP COLUMN IF EXISTS tts_cloud_voice,
  DROP COLUMN IF EXISTS tts_qwen_model_size,
  DROP COLUMN IF EXISTS tts_byoc_provider,
  DROP COLUMN IF EXISTS tts_byoc_url,
  DROP COLUMN IF EXISTS tts_byoc_api_key,
  DROP COLUMN IF EXISTS tts_byoc_model,
  DROP COLUMN IF EXISTS tts_byoc_voice,
  DROP COLUMN IF EXISTS tutor_voice_profiles;
