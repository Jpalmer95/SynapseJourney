-- 0024_default_synapse_cloud_voice.sql
-- Sets Synapse Cloud Voice (DeepInfra Kokoro-82M) as the default narration engine
-- for new profiles (fastest startup, 0.5x-3.0x speed, iPhone lock-screen & CarPlay ready).

ALTER TABLE user_profiles
  ALTER COLUMN tts_voice_preset SET DEFAULT 'synapse_cloud';
