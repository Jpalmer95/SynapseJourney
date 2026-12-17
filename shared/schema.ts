import { sql, relations } from "drizzle-orm";
import { pgTable, text, varchar, serial, integer, bigint, timestamp, boolean, jsonb, uniqueIndex, doublePrecision } from "drizzle-orm/pg-core";
import { vector } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export * from "./models/auth";
export * from "./models/chat";

// Knowledge Categories
export const categories = pgTable("categories", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  color: text("color").notNull(),
  icon: text("icon").notNull(),
});

// Knowledge Topics (nodes in the knowledge graph)
export const topics = pgTable("topics", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  categoryId: integer("category_id").references(() => categories.id),
  difficulty: text("difficulty").notNull().default("beginner"),
  imageUrl: text("image_url"),
  embedding: vector("embedding", { dimensions: 768 }),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  // Content governance (migration 0013). A topic is only public when published is
  // true; per-user JIT courses stay visible to their owner and nobody else.
  published: boolean("published").default(false).notNull(),
  reviewed: boolean("reviewed").default(false).notNull(),
  qualityScore: integer("quality_score"),
  qualityReport: jsonb("quality_report"),
  lastAuditedAt: timestamp("last_audited_at"),
  kind: text("kind").default("core").notNull(),
  normalizedTitle: text("normalized_title"),
  ownerUserId: varchar("owner_user_id"),
  // Provenance & freshness metadata (migration 0018)
  generatedByModel: text("generated_by_model"),
  generatedByProvider: text("generated_by_provider"),
  generatorVersion: text("generator_version"),
  contentUpdatedAt: timestamp("content_updated_at"),
  volatility: text("volatility").default("evolving").notNull(), // evergreen | evolving | frontier
  nextRefreshDueAt: timestamp("next_refresh_due_at"),
  linksCheckedAt: timestamp("links_checked_at"),
  brokenLinkCount: integer("broken_link_count").default(0).notNull(),
});

// Knowledge Cards (content pieces)
export const knowledgeCards = pgTable("knowledge_cards", {
  id: serial("id").primaryKey(),
  topicId: integer("topic_id").references(() => topics.id).notNull(),
  title: text("title").notNull(),
  content: text("content").notNull(),
  cardType: text("card_type").notNull().default("text"),
  tags: text("tags").array(),
  order: integer("order").default(0),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Topic Connections (edges in the knowledge graph)
export const topicConnections = pgTable("topic_connections", {
  id: serial("id").primaryKey(),
  fromTopicId: integer("from_topic_id").references(() => topics.id).notNull(),
  toTopicId: integer("to_topic_id").references(() => topics.id).notNull(),
  connectionType: text("connection_type").notNull().default("related"),
  strength: integer("strength").default(1),
});

// User Learning Progress with XP tracking
export const userProgress = pgTable("user_progress", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  topicId: integer("topic_id").references(() => topics.id).notNull(),
  status: text("status").notNull().default("discovered"),
  mastery: integer("mastery").default(0),
  timeSpent: integer("time_spent").default(0),
  xp: integer("xp").default(0),
  currentLevel: integer("current_level").default(0),
  lastUnitId: integer("last_unit_id"), // resume continuum — last unit opened
  lastAccessedAt: timestamp("last_accessed_at").default(sql`CURRENT_TIMESTAMP`),
  startedAt: timestamp("started_at").default(sql`CURRENT_TIMESTAMP`),
});

// User XP totals and level
export const userXp = pgTable("user_xp", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().unique(),
  totalXp: integer("total_xp").default(0).notNull(),
  level: integer("level").default(1).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`),
});

// User Category Preferences (for settings)
export const userCategoryPreferences = pgTable("user_category_preferences", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  categoryId: integer("category_id").references(() => categories.id).notNull(),
  enabled: boolean("enabled").default(true).notNull(),
});

// Saved/Favorite Cards
export const savedCards = pgTable("saved_cards", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  cardId: integer("card_id").references(() => knowledgeCards.id).notNull(),
  savedAt: timestamp("saved_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Learning Roadmaps (AI-generated paths)
export const learningRoadmaps = pgTable("learning_roadmaps", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  topicId: integer("topic_id").references(() => topics.id).notNull(),
  levels: jsonb("levels").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Lesson Units (AI-generated learning content)
export const lessonUnits = pgTable("lesson_units", {
  id: serial("id").primaryKey(),
  topicId: integer("topic_id").references(() => topics.id).notNull(),
  difficulty: text("difficulty").notNull(), // beginner, intermediate, advanced, nextgen
  contentType: text("content_type").default("balanced"), // code_heavy, formula_heavy, visual_heavy, theory_heavy, balanced
  unitIndex: integer("unit_index").notNull(),
  title: text("title").notNull(),
  outline: text("outline"), // Brief description of unit
  contentJson: jsonb("content_json"), // Full lesson content: { concept, analogy, example, quiz, crossLinks, crossDomainInsights, etc }
  embedding: vector("embedding", { dimensions: 768 }),
  lastVerifiedAt: timestamp("last_verified_at"), // freshness tracking
  generatedAt: timestamp("generated_at").default(sql`CURRENT_TIMESTAMP`),
  generatedByModel: text("generated_by_model"),
  generatedByProvider: text("generated_by_provider"),
  generatorVersion: text("generator_version"),
});

// Lesson Progress (user completion tracking per unit)
export const lessonProgress = pgTable("lesson_progress", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  unitId: integer("unit_id").references(() => lessonUnits.id).notNull(),
  status: text("status").notNull().default("not_started"), // not_started, in_progress, completed
  quizScore: integer("quiz_score"), // null if not attempted, 0-100
  lastSection: text("last_section"), // optional resume anchor within unit (e.g. "concept", "example")
  completedAt: timestamp("completed_at"),
  lastAccessedAt: timestamp("last_accessed_at").default(sql`CURRENT_TIMESTAMP`),
});

// Topic Mastery (tracks unlocked tiers per user per topic)
export const topicMastery = pgTable("topic_mastery", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  topicId: integer("topic_id").references(() => topics.id).notNull(),
  beginnerUnlocked: boolean("beginner_unlocked").default(true).notNull(),
  intermediateUnlocked: boolean("intermediate_unlocked").default(false).notNull(),
  advancedUnlocked: boolean("advanced_unlocked").default(false).notNull(),
  nextgenUnlocked: boolean("nextgen_unlocked").default(false).notNull(),
  beginnerCompleted: integer("beginner_completed").default(0).notNull(),
  intermediateCompleted: integer("intermediate_completed").default(0).notNull(),
  advancedCompleted: integer("advanced_completed").default(0).notNull(),
  nextgenCompleted: integer("nextgen_completed").default(0).notNull(),
  keyUnlocked: boolean("key_unlocked").default(false).notNull(), // True if user used an unlock key on this topic
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`),
});

// Unlock Keys (earned by mastering topics, can unlock all tiers of any topic)
export const unlockKeys = pgTable("unlock_keys", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  totalKeys: integer("total_keys").default(3).notNull(),
  usedKeys: integer("used_keys").default(0).notNull(),
  lastKeyEarnedDate: varchar("last_key_earned_date"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`),
});

// Key Usage History (tracks which topics were unlocked with keys)
export const keyUsageHistory = pgTable("key_usage_history", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  topicId: integer("topic_id").references(() => topics.id).notNull(),
  usedAt: timestamp("used_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Key Earn History (tracks which topics counted toward earning a daily key)
export const keyEarnHistory = pgTable("key_earn_history", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  topicId: integer("topic_id").references(() => topics.id).notNull(),
  earnDate: varchar("earn_date").notNull(),
  earnedAt: timestamp("earned_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Key Purchase Requests (Dogecoin purchases awaiting admin approval)
export const keyPurchaseRequests = pgTable("key_purchase_requests", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  quantity: integer("quantity").notNull(),
  dogeAmount: integer("doge_amount").notNull(),
  status: varchar("status").default("pending").notNull(),
  adminNote: text("admin_note"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  resolvedAt: timestamp("resolved_at"),
});

// AI Chat Sessions (per topic context)
export const aiChatSessions = pgTable("ai_chat_sessions", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  topicId: integer("topic_id").references(() => topics.id),
  title: text("title").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const aiChatMessages = pgTable("ai_chat_messages", {
  id: serial("id").primaryKey(),
  sessionId: integer("session_id").references(() => aiChatSessions.id).notNull(),
  role: text("role").notNull(),
  content: text("content").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// User Profiles (background, expertise, preferences)
export const userProfiles = pgTable("user_profiles", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().unique(),
  ageRange: text("age_range"), // "under18", "18-24", "25-34", "35-44", "45-54", "55+"
  technicalLevel: text("technical_level").default("beginner"), // beginner, intermediate, advanced, expert
  priorExperience: text("prior_experience").array(), // ["software", "physics", "music", etc.]
  allowTestOut: boolean("allow_test_out").default(false).notNull(),
  huggingFaceToken: text("hugging_face_token"), // Optional HF token for free models
  ollamaUrl: text("ollama_url"), // Optional local Ollama URL (e.g., http://localhost:11434)
  lmStudioUrl: text("lm_studio_url"), // Optional LM Studio server URL (e.g., http://localhost:1234/v1)
  customOpenaiUrl: text("custom_openai_url"), // Optional generic OpenAI-compatible endpoint (llama.cpp, vLLM, text-gen-webui)
  customOpenaiKey: text("custom_openai_key"), // Optional key for the custom endpoint (many local servers accept any value)
  openRouterKey: text("open_router_key"), // Optional OpenRouter API key for paid models
  xaiKey: text("xai_key"), // xAI / Grok API key
  anthropicKey: text("anthropic_key"), // Anthropic / Claude API key
  geminiKey: text("gemini_key"), // Google Gemini API key
  oauthSubscriptions: jsonb("oauth_subscriptions").default('{}'), // BYOS OAuth subscription tokens (AES-256-GCM encrypted per provider)
  preferredAiProvider: text("preferred_ai_provider").default("openai"), // "openai", "huggingface", "ollama", "lmstudio", "custom_openai", "openrouter", "xai_oauth", "nous_oauth", "openai_codex", "minimax_oauth"
  preferredModel: text("preferred_model"), // Specific model name for the provider
  ttsVoicePreset: text("tts_voice_preset").default("synapse_cloud"), // TTS engine: "synapse_cloud", "synapse_expressive", "browser", "kokoro", "byoc_tts", "qwen", or "custom"
  ttsCloudVoice: text("tts_cloud_voice").default("af_bella"), // Voice ID for Synapse Cloud / Kokoro cloud narration
  ttsQwenModelSize: text("tts_qwen_model_size").default("0.6B"), // "0.6B" (fast) | "1.7B" (studio)
  ttsByocProvider: text("tts_byoc_provider"), // openai_compat | deepinfra | deepgram | inworld | cartesia | openai | elevenlabs | local_server
  ttsByocUrl: text("tts_byoc_url"), // Custom OpenAI-compatible /v1/audio/speech or local GPU TTS URL
  ttsByocApiKey: text("tts_byoc_api_key"), // User BYOC TTS API key
  ttsByocModel: text("tts_byoc_model"), // Model name for BYOC TTS
  ttsByocVoice: text("tts_byoc_voice"), // Voice ID for BYOC TTS
  tutorVoiceProfiles: jsonb("tutor_voice_profiles").default('{}'), // Per-tutor-mode voice personas (socratic/feynman/direct/mentor) + WebRTC settings
  ttsReferenceAudio: text("tts_reference_audio"), // base64-encoded reference audio for voice cloning
  ttsPlaybackSpeed: text("tts_playback_speed").default("1.0"), // playback speed as string to avoid float issues
  ttsQwenMode: text("tts_qwen_mode").default("custom_voice"), // Qwen3-TTS mode: "custom_voice", "voice_design", "voice_clone"
  ttsQwenStyleInstruction: text("tts_qwen_style_instruction"), // optional style guidance for custom_voice mode
  ttsQwenVoiceDescription: text("tts_qwen_voice_description"), // natural language voice description for voice_design mode
  ttsRefText: text("tts_ref_text"), // transcript of reference audio for voice_clone mode
  // Phase 9 adaptive learning defaults
  defaultDepthMode: text("default_depth_mode").default("standard"), // survey | standard | deep | speed_run
  preferredTutorMode: text("preferred_tutor_mode").default("direct"), // direct | socratic | feynman
  defaultContentView: text("default_content_view").default("full"), // full | skim
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`),
});

// TTS Audio Cache (server-generated audio for lessons)
export const ttsAudioCache = pgTable("tts_audio_cache", {
  id: serial("id").primaryKey(),
  unitId: integer("unit_id").references(() => lessonUnits.id).notNull(),
  voiceConfigHash: text("voice_config_hash").notNull(), // hash of voice preset + reference audio
  audioData: text("audio_data").notNull(), // base64-encoded audio (wav/mp3)
  audioFormat: text("audio_format").default("wav").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => ({
  unitVoiceUnique: uniqueIndex("tts_audio_cache_unit_voice_unique").on(table.unitId, table.voiceConfigHash),
}));

// Disk / Object-backed compressed binary TTS audio index (replaces bloated Postgres base64 blobs)
export const ttsAudioObjects = pgTable("tts_audio_objects", {
  id: serial("id").primaryKey(),
  unitId: integer("unit_id").references(() => lessonUnits.id, { onDelete: "cascade" }),
  voiceConfigHash: text("voice_config_hash").notNull(),
  provider: text("provider").default("synapse_cloud").notNull(),
  format: text("format").default("mp3").notNull(),
  filePath: text("file_path").notNull(),
  byteSize: integer("byte_size").default(0).notNull(),
  durationSec: doublePrecision("duration_sec"),
  charCount: integer("char_count").default(0).notNull(),
  isSharedCatalog: boolean("is_shared_catalog").default(false).notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  lastAccessedAt: timestamp("last_accessed_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => ({
  unitVoiceUnique: uniqueIndex("tts_audio_objects_unit_voice_unique").on(table.unitId, table.voiceConfigHash),
}));

// Learning Pathways (curated groupings like Physics, Engineering, Role/Career Roadmaps, etc.)
export const pathways = pgTable("pathways", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  icon: text("icon").notNull(),
  color: text("color").notNull(),
  difficulty: text("difficulty").default("mixed"), // beginner, intermediate, advanced, mixed
  estimatedHours: integer("estimated_hours"),
  trackType: text("track_type").default("classical_science").notNull(), // role_career | industry_frontier | classical_science
  targetRole: text("target_role"),
  roadmapMeta: jsonb("roadmap_meta"),
  isActive: boolean("is_active").default(true).notNull(),
  createdByUserId: varchar("created_by_user_id"), // null = system pathway, set = user-created custom pathway
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Pathway Topics (topics recommended within a pathway)
export const pathwayTopics = pgTable("pathway_topics", {
  id: serial("id").primaryKey(),
  pathwayId: integer("pathway_id").references(() => pathways.id).notNull(),
  topicId: integer("topic_id").references(() => topics.id).notNull(),
  order: integer("order").default(0).notNull(), // kept for general top-down ordering constraint
  prerequisiteTopicIds: integer("prerequisite_topic_ids").array(), // For DAG explicit graph branches mapping topicIds
  isRequired: boolean("is_required").default(true).notNull(),
  impactScore: integer("impact_score").default(80).notNull(), // 1-100 Pareto impact ranking
  impactTier: text("impact_tier").default("core").notNull(), // foundation | core | high_impact | frontier
  estimatedHours: integer("estimated_hours").default(8).notNull(), // per-course estimated hours
  phaseLabel: text("phase_label"), // e.g. "Phase 1: Foundations"
  whyItMatters: text("why_it_matters"), // why this building block is critical for the role/field
});

// User Pathway Enrollment
export const userPathways = pgTable("user_pathways", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  pathwayId: integer("pathway_id").references(() => pathways.id).notNull(),
  status: text("status").default("enrolled").notNull(), // enrolled, in_progress, completed
  progress: integer("progress").default(0).notNull(), // percentage 0-100
  startedAt: timestamp("started_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  completedAt: timestamp("completed_at"),
});

// SOTA Bottlenecks & Open Roadblocks Registry (Fixed + Generative SOTA challenges)
export const sotaBottlenecks = pgTable("sota_bottlenecks", {
  id: serial("id").primaryKey(),
  topicId: integer("topic_id").references(() => topics.id),
  unitId: integer("unit_id").references(() => lessonUnits.id),
  domain: text("domain").notNull().default("STEM"), // AI/ML, Physics, Biotech, Energy, Software, Mathematics, Interdisciplinary
  title: text("title").notNull(),
  description: text("description").notNull(),
  whyItMatters: text("why_it_matters").notNull(),
  currentApproaches: jsonb("current_approaches").default('[]'), // string[]
  openQuestions: jsonb("open_questions").default('[]'), // string[]
  difficulty: text("difficulty").default("frontier").notNull(), // applied | advanced | frontier
  status: text("status").default("open").notNull(), // open | active_research | partially_solved | solved
  source: text("source").default("curated").notNull(), // curated | nextgen_extracted | community | agent
  createdByUserId: varchar("created_by_user_id"),
  upvotes: integer("upvotes").default(0).notNull(),
  embedding: vector("embedding", { dimensions: 768 }),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Per-user upvote ledger for SOTA bottlenecks (one vote per user per bottleneck)
export const sotaBottleneckUpvotes = pgTable(
  "sota_bottleneck_upvotes",
  {
    id: serial("id").primaryKey(),
    bottleneckId: integer("bottleneck_id")
      .references(() => sotaBottlenecks.id, { onDelete: "cascade" })
      .notNull(),
    userId: varchar("user_id").notNull(),
    createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  },
  (table) => ({
    bottleneckUserUnique: uniqueIndex("sota_bottleneck_upvotes_bottleneck_user_unique").on(
      table.bottleneckId,
      table.userId,
    ),
  }),
);

// Knowledge Resources Commons (OER, textbooks, papers, videos, wikis, tools — indexed as the system grows)
export const knowledgeResources = pgTable("knowledge_resources", {
  id: serial("id").primaryKey(),
  topicId: integer("topic_id").references(() => topics.id),
  unitId: integer("unit_id").references(() => lessonUnits.id),
  title: text("title").notNull(),
  url: text("url").notNull(),
  resourceType: text("resource_type").notNull().default("course"), // course | video | paper | book | forum | tool | encyclopedia
  description: text("description").notNull(),
  providerName: text("provider_name"), // MIT OCW, arXiv, OpenStax, Khan Academy, LibreTexts, etc.
  isFreeOer: boolean("is_free_oer").default(true).notNull(),
  upvotes: integer("upvotes").default(0).notNull(),
  embedding: vector("embedding", { dimensions: 768 }),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Open Science Global Feed (User & Agent submitted research theories / structured hypotheses)
export const openScienceIdeas = pgTable("open_science_ideas", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  authorName: text("author_name").notNull(),
  topicId: integer("topic_id").references(() => topics.id), // optional primary topic relation
  bottleneckId: integer("bottleneck_id").references(() => sotaBottlenecks.id), // optional SOTA bottleneck being tackled
  title: text("title").notNull(),
  content: text("content").notNull(), // general summary / abstract
  hypothesis: text("hypothesis"), // testable claim or novel approach
  methodology: text("methodology"), // proposed experiment, derivation, or build
  falsifiability: text("falsifiability"), // what result would disprove or validate this within 2 weeks
  crossDomainTopicIds: integer("cross_domain_topic_ids").array(), // multiple topics fused into this hypothesis
  evidenceLinks: jsonb("evidence_links").default('[]'), // [{ title, url }]
  confidenceScore: integer("confidence_score"), // 0-100 AI or peer rubric score
  aiReviewJson: jsonb("ai_review_json"), // { feasibility, novelty, critique, nextStep, modelUsed, reviewedAt }
  status: text("status").default("submitted").notNull(), // draft | submitted | peer_reviewed | validated
  upvotes: integer("upvotes").default(0).notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const openScienceComments = pgTable("open_science_comments", {
  id: serial("id").primaryKey(),
  ideaId: integer("idea_id").references(() => openScienceIdeas.id).notNull(),
  userId: varchar("user_id").notNull(),
  authorName: text("author_name").notNull(),
  content: text("content").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// 3D knowledge-axis coordinates (PCA over embeddings) for the relational map
export const topicCoordinates = pgTable("topic_coordinates", {
  topicId: integer("topic_id").primaryKey().references(() => topics.id, { onDelete: "cascade" }),
  x: doublePrecision("x").notNull(),
  y: doublePrecision("y").notNull(),
  z: doublePrecision("z").notNull(),
  axis0Label: text("axis_0_label"),
  axis1Label: text("axis_1_label"),
  axis2Label: text("axis_2_label"),
  computedAt: timestamp("computed_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Achievements System
export const achievements = pgTable("achievements", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  description: text("description").notNull(),
  icon: text("icon").notNull(),
  category: text("category").notNull(), // milestone, streak, rare, mastery, research
  requirement: jsonb("requirement").notNull(), // { type: "xp", value: 100 } or { type: "topics", value: 25 }
  xpReward: integer("xp_reward").default(0),
  isSecret: boolean("is_secret").default(false).notNull(), // Easter egg achievements
  rarity: text("rarity").default("common"), // common, uncommon, rare, epic, legendary
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// User Achievements (earned achievements)
export const userAchievements = pgTable("user_achievements", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  achievementId: integer("achievement_id").references(() => achievements.id).notNull(),
  earnedAt: timestamp("earned_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  progress: integer("progress").default(0), // For tracking progress toward achievement
});

// Monthly/Quarterly Challenges
export const monthlyChallenges = pgTable("monthly_challenges", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  topicTitle: text("topic_title").notNull(), // The frontier topic to explore
  topicDescription: text("topic_description").notNull(),
  startDate: timestamp("start_date").notNull(),
  endDate: timestamp("end_date").notNull(),
  xpMultiplier: integer("xp_multiplier").default(2), // Bonus XP multiplier
  isActive: boolean("is_active").default(true).notNull(),
  challengeType: text("challenge_type").default("monthly"), // monthly, quarterly
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// User Challenge Progress
export const userChallengeProgress = pgTable("user_challenge_progress", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  challengeId: integer("challenge_id").references(() => monthlyChallenges.id).notNull(),
  lessonsCompleted: integer("lessons_completed").default(0).notNull(),
  xpEarned: integer("xp_earned").default(0).notNull(),
  rank: integer("rank"), // Leaderboard position
  completedAt: timestamp("completed_at"),
  joinedAt: timestamp("joined_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Research Ideas (for Polymath achievement - novel research paths)
export const researchIdeas = pgTable("research_ideas", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  relatedTopics: integer("related_topics").array(), // Topic IDs that inspired this
  status: text("status").default("submitted"), // submitted, validated, featured
  votes: integer("votes").default(0),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// User Learning Streaks
export const userStreaks = pgTable("user_streaks", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().unique(),
  currentStreak: integer("current_streak").default(0).notNull(),
  longestStreak: integer("longest_streak").default(0).notNull(),
  lastActivityDate: timestamp("last_activity_date"),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`),
});

// Custom User Topics (user-created learning journeys)
export const customTopics = pgTable("custom_topics", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  generatedCategoryId: integer("generated_category_id").references(() => categories.id),
  generatedTopicId: integer("generated_topic_id").references(() => topics.id),
  status: text("status").default("pending"), // pending, generating, ready, failed
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// User Infographics (recap cheat sheets earned on topic completion)
export const userInfographics = pgTable("user_infographics", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  topicId: integer("topic_id").references(() => topics.id).notNull(),
  topicTitle: text("topic_title").notNull(),
  imageUrl: text("image_url").notNull(),
  thumbnailUrl: text("thumbnail_url"),
  prompt: text("prompt"), // The prompt used to generate the infographic
  generatedAt: timestamp("generated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// 3D Model Rewards (earned after collecting 10 infographics)
export const user3DRewards = pgTable("user_3d_rewards", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  topicIds: integer("topic_ids").array().notNull(), // The 10 topics that unlocked this reward
  artDescription: text("art_description").notNull(), // AI-generated artistic blend description
  modelUrl: text("model_url"), // URL to the 3D model once generated (null = pending)
  status: text("status").default("pending").notNull(), // pending, generating, ready, failed
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  completedAt: timestamp("completed_at"),
});

// Custom Feeds (user-defined topic filters for personalized feed experience)
export const customFeeds = pgTable("custom_feeds", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  name: text("name").notNull(),
  topicIds: integer("topic_ids").array().notNull(),
  isDefault: boolean("is_default").default(false).notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Practice Tests (standardized test prep like MCAT, GRE, SAT)
export const practiceTests = pgTable("practice_tests", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  testType: text("test_type").notNull(), // MCAT, GRE, SAT, IQ, custom
  title: text("title").notNull(),
  description: text("description"),
  totalQuestions: integer("total_questions").default(0).notNull(),
  timeLimit: integer("time_limit"), // in minutes, null = untimed
  categories: text("categories").array(), // question categories/sections
  status: text("status").default("generating").notNull(), // generating, ready, failed
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Question Bank - Reusable pool of practice questions to reduce AI generation costs
export const practiceQuestionBank = pgTable("practice_question_bank", {
  id: serial("id").primaryKey(),
  testType: text("test_type").notNull(), // MCAT, GRE, SAT, etc.
  category: text("category").notNull(), // e.g., Biology, Chemistry for MCAT
  questionType: text("question_type").default("multiple_choice").notNull(),
  passage: text("passage"), // for passage-based questions
  question: text("question").notNull(),
  options: jsonb("options").notNull(), // string array of options
  correctIndex: integer("correct_index").notNull(),
  explanation: text("explanation").notNull(),
  difficulty: text("difficulty").default("medium"), // easy, medium, hard
  isPublic: boolean("is_public").default(true), // publicly available question
  source: text("source"), // source attribution if any
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Practice Test Questions
export const practiceTestQuestions = pgTable("practice_test_questions", {
  id: serial("id").primaryKey(),
  testId: integer("test_id").references(() => practiceTests.id).notNull(),
  questionIndex: integer("question_index").notNull(),
  category: text("category").notNull(), // e.g., Biology, Chemistry for MCAT
  questionType: text("question_type").default("multiple_choice").notNull(), // multiple_choice, passage_based
  passage: text("passage"), // for passage-based questions
  question: text("question").notNull(),
  options: jsonb("options").notNull(), // string array of options
  correctIndex: integer("correct_index").notNull(),
  explanation: text("explanation").notNull(),
  difficulty: text("difficulty").default("medium"), // easy, medium, hard
});

// Practice Test Attempts (user's test sessions)
export const practiceTestAttempts = pgTable("practice_test_attempts", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  testId: integer("test_id").references(() => practiceTests.id).notNull(),
  status: text("status").default("in_progress").notNull(), // in_progress, completed, abandoned
  answers: jsonb("answers").default('{}').notNull(), // { questionId: selectedIndex }
  flaggedQuestions: integer("flagged_questions").array(), // question IDs flagged for review
  score: integer("score"), // percentage 0-100
  categoryScores: jsonb("category_scores"), // { category: { correct: n, total: n } }
  timeSpent: integer("time_spent").default(0), // seconds
  startedAt: timestamp("started_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  completedAt: timestamp("completed_at"),
});

// Recommended Learning from Test Gaps
export const testGapRecommendations = pgTable("test_gap_recommendations", {
  id: serial("id").primaryKey(),
  attemptId: integer("attempt_id").references(() => practiceTestAttempts.id).notNull(),
  category: text("category").notNull(),
  gapScore: integer("gap_score").notNull(), // how weak in this area (0-100, higher = weaker)
  suggestedTopicTitle: text("suggested_topic_title").notNull(),
  suggestedTopicDescription: text("suggested_topic_description"),
  customTopicId: integer("custom_topic_id").references(() => customTopics.id), // if user created the journey
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Spaced Repetition System (SRS) - Flashcards generated from lessons
export const flashcards = pgTable("flashcards", {
  id: serial("id").primaryKey(),
  topicId: integer("topic_id").references(() => topics.id).notNull(),
  unitId: integer("unit_id").references(() => lessonUnits.id),
  front: text("front").notNull(),
  back: text("back").notNull(),
  cardType: text("card_type").default("qna").notNull(), // qna, code, vocab, etc.
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// User Flashcard Reviews (SRS Tracking)
export const flashcardReviews = pgTable("flashcard_reviews", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  flashcardId: integer("flashcard_id").references(() => flashcards.id).notNull(),
  interval: integer("interval").default(0).notNull(), // days until next review
  repetition: integer("repetition").default(0).notNull(), // consecutive correct reviews
  easeFactor: integer("ease_factor").default(2500).notNull(), // SRS ease factor (1000 = 1.0)
  nextReviewDate: timestamp("next_review_date").default(sql`CURRENT_TIMESTAMP`).notNull(),
  lastReviewedAt: timestamp("last_reviewed_at"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Idea Contributions (Pioneer system for novel research ideas)
export const ideaContributions = pgTable("idea_contributions", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  topicId: integer("topic_id").references(() => topics.id).notNull(),
  unitId: integer("unit_id").references(() => lessonUnits.id),
  title: text("title").notNull(),
  description: text("description").notNull(),
  submittedAt: timestamp("submitted_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Nova Coins (valueless credits tracking novel idea contributions)
export const novaCoins = pgTable("nova_coins", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().unique(),
  totalCoins: integer("total_coins").default(0).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`),
});

// Community Pool Usage Tracking (for BYOK sustainability)
export const communityPoolUsage = pgTable("community_pool_usage", {
  id: serial("id").primaryKey(),
  date: varchar("date").notNull(), // YYYY-MM-DD format
  unitsGenerated: integer("units_generated").default(0).notNull(),
  costCents: integer("cost_cents").default(0).notNull(), // cost in cents
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`),
});

// Community Pool Queue (queued requests when budget available)
export const communityPoolQueue = pgTable("community_pool_queue", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  topicId: integer("topic_id").references(() => topics.id).notNull(),
  difficulty: text("difficulty").notNull(),
  contentType: text("content_type").default("balanced"),
  status: text("status").default("queued").notNull(), // queued, processing, completed, failed, expired
  priority: integer("priority").default(0).notNull(), // higher = processed first
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  processedAt: timestamp("processed_at"),
});

// Content Versions (Wikipedia-style edit history for lesson units)
export const contentVersions = pgTable("content_versions", {
  id: serial("id").primaryKey(),
  unitId: integer("unit_id").references(() => lessonUnits.id).notNull(),
  versionNumber: integer("version_number").notNull(),
  authorId: varchar("author_id").notNull(),
  authorType: text("author_type").default("human").notNull(), // human, agent
  contentJson: jsonb("content_json").notNull(),
  changeSummary: text("change_summary"), // brief description of what changed
  modelUsed: text("model_used"), // if AI-generated, which model
  status: text("status").default("pending_review").notNull(), // pending_review, approved, rejected, active
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Content Reviews (approvals/rejections for submitted content versions)
export const contentReviews = pgTable("content_reviews", {
  id: serial("id").primaryKey(),
  versionId: integer("version_id").references(() => contentVersions.id).notNull(),
  reviewerId: varchar("reviewer_id").notNull(),
  reviewerType: text("reviewer_type").default("human").notNull(), // human, agent
  rating: integer("rating"), // 1-5
  feedback: text("feedback"),
  approved: boolean("approved").notNull(),
  reviewedAt: timestamp("reviewed_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// User API Keys (BYOK — users bring their own keys for content generation)
export const userApiKeys = pgTable("user_api_keys", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  provider: text("provider").notNull(), // openai, anthropic, gemini, xai, openrouter, huggingface
  encryptedKey: text("encrypted_key").notNull(), // AES-256 encrypted at rest
  keyLabel: text("key_label"), // user-friendly label like "My OpenAI Key"
  isActive: boolean("is_active").default(true).notNull(),
  lastUsedAt: timestamp("last_used_at"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Personal access tokens (Hermes / external agents upload authored content)
export const userAccessTokens = pgTable("user_access_tokens", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  name: text("name").notNull().default("Hermes"),
  tokenPrefix: varchar("token_prefix", { length: 16 }).notNull(), // first chars for UI display
  tokenHash: text("token_hash").notNull(), // sha256 hex
  lastUsedAt: timestamp("last_used_at"),
  revokedAt: timestamp("revoked_at"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Agent Profiles (registered AI agents with owner accountability)
export const agentProfiles = pgTable("agent_profiles", {
  id: serial("id").primaryKey(),
  agentId: varchar("agent_id").notNull().unique(),
  ownerId: varchar("owner_id").notNull(),
  name: text("name").notNull(),
  description: text("description"),
  apiKey: text("api_key"), // hashed agent auth key (legacy)
  modelUsed: text("model_used"),
  isVerified: boolean("is_verified").default(false).notNull(),
  rateLimitPerHour: integer("rate_limit_per_hour").default(50).notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Course Completion Posters — generated when a learner completes all units in a course
// Contains a condensed, visually-friendly summary of the entire course
export const coursePosters = pgTable("course_posters", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  topicId: integer("topic_id").references(() => topics.id).notNull(),
  posterData: jsonb("poster_data").notNull(), // { title, summary, keyTakeaways, visualStyle, colorScheme, stats }
  // posterData structure:
  //   title: string — course title
  //   summary: string — 2-3 sentence course summary
  //   keyTakeaways: string[] — 5-10 most important concepts from the entire course
  //   stats: { unitsCompleted, quizAvgScore, timeSpent, xpEarned }
  //   visualStyle: string — e.g. "minimal", "infographic", "mind-map"
  //   colorScheme: string — e.g. "charcoal-rust", "ocean", "forest"
  //   sections: { title, content }[] — condensed sections per tier
  generatedAt: timestamp("generated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// AI-generated course plans (Phase 8.1 / 9.1) — versioned curriculum blueprints
export const coursePlans = pgTable("course_plans", {
  id: serial("id").primaryKey(),
  topicId: integer("topic_id").references(() => topics.id).notNull(),
  learningIntent: text("learning_intent").default("standard").notNull(), // survey | standard | deep | speed_run | goal
  goalDescription: text("goal_description"), // set when learningIntent = goal
  planJson: jsonb("plan_json").notNull(), // CoursePlan shape from course-planner.ts
  version: integer("version").default(1).notNull(),
  createdByUserId: varchar("created_by_user_id"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Goal-oriented learning (Phase 9.3)
export const learningGoals = pgTable("learning_goals", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  goalText: text("goal_text").notNull(),
  topicId: integer("topic_id").references(() => topics.id),
  status: text("status").default("active").notNull(), // active | completed | abandoned
  planJson: jsonb("plan_json"), // optional snapshot of generated plan
  milestones: jsonb("milestones"), // [{ title, unitId?, done }]
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  completedAt: timestamp("completed_at"),
});

// Learning journey timeline (Phase 8.5 / 9.2)
export const learningTimeline = pgTable("learning_timeline", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  topicId: integer("topic_id").references(() => topics.id),
  eventType: text("event_type").notNull(), // started | completed | mastered | quiz_passed | poster_earned | mode_changed | goal_set | resumed
  metadata: jsonb("metadata"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Per-topic learning preferences (depth / tutor / view / pace / interest override global profile defaults)
export const topicLearningPrefs = pgTable("topic_learning_prefs", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  topicId: integer("topic_id").references(() => topics.id).notNull(),
  depthMode: text("depth_mode").default("standard").notNull(), // survey | standard | deep | speed_run
  tutorMode: text("tutor_mode").default("direct").notNull(), // direct | socratic | feynman
  contentView: text("content_view").default("full").notNull(), // full | skim
  paceMode: text("pace_mode").default("balanced").notNull(), // fast_track | balanced | rigorous
  interestFocus: text("interest_focus"), // optional user-defined interest lens for breadth/depth navigation
  technicalLevel: text("technical_level"), // optional per-topic level: beginner | intermediate | advanced | expert | null (auto)
  audioPreloadMode: text("audio_preload_mode").default("off"), // off | lookahead_2 | full_course
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`),
});

// Unified Knowledge Ledger — cross-stream concept tracking across JIT, Linear Courses, In-App Agent Chat, and External MCP Agents
export const userKnowledgeLedger = pgTable("user_knowledge_ledger", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  topicId: integer("topic_id").references(() => topics.id),
  sourceTopicId: integer("source_topic_id").references(() => topics.id),
  matchedUnitId: integer("matched_unit_id").references(() => lessonUnits.id),
  conceptTitle: text("concept_title").notNull(),
  normalizedConcept: text("normalized_concept").notNull(),
  summary: text("summary").notNull(),
  stream: text("stream").default("linear").notNull(), // jit | linear | agent_chat | mcp_agent | diagnostic
  depthLevel: text("depth_level").default("core").notNull(), // intro | core | advanced | frontier
  confidence: integer("confidence").default(80).notNull(), // 0-100 mastery confidence
  tags: text("tags").array(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Proof-of-Work Portfolio Artifacts (verifiable deliverables across STEM, Role Roadmaps & Alt-MBA Case Studios)
export const userPortfolioArtifacts = pgTable("user_portfolio_artifacts", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  pathwayId: integer("pathway_id").references(() => pathways.id),
  topicId: integer("topic_id").references(() => topics.id),
  unitId: integer("unit_id").references(() => lessonUnits.id),
  title: text("title").notNull(),
  artifactType: text("artifact_type").default("architecture_memo").notNull(), // architecture_memo | code_simulation | financial_case_model | derivation_proof | sota_hypothesis
  summary: text("summary").notNull(),
  artifactUrl: text("artifact_url"),
  metricsJson: jsonb("metrics_json"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Prepaid Credit Balances (zero-loss micro-dollar wallet; 1_000_000 micros = $1.00 USD)
export const userCreditBalances = pgTable("user_credit_balances", {
  userId: varchar("user_id").primaryKey(),
  balanceMicros: bigint("balance_micros", { mode: "number" }).default(0).notNull(),
  reservedMicros: bigint("reserved_micros", { mode: "number" }).default(0).notNull(),
  lifetimePurchasedMicros: bigint("lifetime_purchased_micros", { mode: "number" }).default(0).notNull(),
  lifetimeSpentMicros: bigint("lifetime_spent_micros", { mode: "number" }).default(0).notNull(),
  creditTierPreference: text("credit_tier_preference").default("balanced").notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Immutable Credit Transaction Ledger
export const creditTransactions = pgTable("credit_transactions", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  kind: text("kind").notNull(), // purchase | usage | refund | admin_grant
  amountMicros: bigint("amount_micros", { mode: "number" }).notNull(),
  balanceAfterMicros: bigint("balance_after_micros", { mode: "number" }).notNull(),
  mode: text("mode"),
  modelUsed: text("model_used"),
  promptTokens: integer("prompt_tokens"),
  completionTokens: integer("completion_tokens"),
  rawCostMicros: bigint("raw_cost_micros", { mode: "number" }),
  markupMultiplier: doublePrecision("markup_multiplier"),
  stripeEventId: text("stripe_event_id").unique(),
  stripeSessionId: text("stripe_session_id").unique(),
  description: text("description"),
  metadata: jsonb("metadata"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Relations
export const categoriesRelations = relations(categories, ({ many }) => ({
  topics: many(topics),
}));

export const topicsRelations = relations(topics, ({ one, many }) => ({
  category: one(categories, {
    fields: [topics.categoryId],
    references: [categories.id],
  }),
  cards: many(knowledgeCards),
  connectionsFrom: many(topicConnections, { relationName: "fromTopic" }),
  connectionsTo: many(topicConnections, { relationName: "toTopic" }),
  progress: many(userProgress),
}));

export const knowledgeCardsRelations = relations(knowledgeCards, ({ one }) => ({
  topic: one(topics, {
    fields: [knowledgeCards.topicId],
    references: [topics.id],
  }),
}));

export const topicConnectionsRelations = relations(topicConnections, ({ one }) => ({
  fromTopic: one(topics, {
    fields: [topicConnections.fromTopicId],
    references: [topics.id],
    relationName: "fromTopic",
  }),
  toTopic: one(topics, {
    fields: [topicConnections.toTopicId],
    references: [topics.id],
    relationName: "toTopic",
  }),
}));

export const userProgressRelations = relations(userProgress, ({ one }) => ({
  topic: one(topics, {
    fields: [userProgress.topicId],
    references: [topics.id],
  }),
}));

// Insert Schemas
export const insertCategorySchema = createInsertSchema(categories).omit({ id: true });
export const insertTopicSchema = createInsertSchema(topics).omit({ id: true, createdAt: true });
export const insertKnowledgeCardSchema = createInsertSchema(knowledgeCards).omit({ id: true, createdAt: true });
export const insertTopicConnectionSchema = createInsertSchema(topicConnections).omit({ id: true });
export const insertUserProgressSchema = createInsertSchema(userProgress).omit({ id: true, lastAccessedAt: true, startedAt: true });
export const insertSavedCardSchema = createInsertSchema(savedCards).omit({ id: true, savedAt: true });
export const insertLearningRoadmapSchema = createInsertSchema(learningRoadmaps).omit({ id: true, createdAt: true });
export const insertAiChatSessionSchema = createInsertSchema(aiChatSessions).omit({ id: true, createdAt: true });
export const insertAiChatMessageSchema = createInsertSchema(aiChatMessages).omit({ id: true, createdAt: true });
export const insertUserXpSchema = createInsertSchema(userXp).omit({ id: true, updatedAt: true });
export const insertUserCategoryPreferenceSchema = createInsertSchema(userCategoryPreferences).omit({ id: true });
export const insertLessonUnitSchema = createInsertSchema(lessonUnits).omit({ id: true, generatedAt: true });
export const insertLessonProgressSchema = createInsertSchema(lessonProgress).omit({ id: true, completedAt: true, lastAccessedAt: true });
export const insertTopicMasterySchema = createInsertSchema(topicMastery).omit({ id: true, updatedAt: true });
export const insertUnlockKeysSchema = createInsertSchema(unlockKeys).omit({ id: true, createdAt: true, updatedAt: true });
export const insertKeyUsageHistorySchema = createInsertSchema(keyUsageHistory).omit({ id: true, usedAt: true });
export const insertKeyEarnHistorySchema = createInsertSchema(keyEarnHistory).omit({ id: true, earnedAt: true });
export const insertKeyPurchaseRequestSchema = createInsertSchema(keyPurchaseRequests).omit({ id: true, createdAt: true, resolvedAt: true });
export const insertUserProfileSchema = createInsertSchema(userProfiles).omit({ id: true, createdAt: true, updatedAt: true });
export const insertPathwaySchema = createInsertSchema(pathways).omit({ id: true, createdAt: true });
export const insertPathwayTopicSchema = createInsertSchema(pathwayTopics).omit({ id: true });
export const insertUserPathwaySchema = createInsertSchema(userPathways).omit({ id: true, startedAt: true, completedAt: true });
export const insertAchievementSchema = createInsertSchema(achievements).omit({ id: true, createdAt: true });
export const insertUserAchievementSchema = createInsertSchema(userAchievements).omit({ id: true, earnedAt: true });
export const insertMonthlyChallengeSchema = createInsertSchema(monthlyChallenges).omit({ id: true, createdAt: true });
export const insertUserChallengeProgressSchema = createInsertSchema(userChallengeProgress).omit({ id: true, joinedAt: true, completedAt: true });
export const insertResearchIdeaSchema = createInsertSchema(researchIdeas).omit({ id: true, createdAt: true });
export const insertUserStreakSchema = createInsertSchema(userStreaks).omit({ id: true, updatedAt: true });
export const insertCustomTopicSchema = createInsertSchema(customTopics).omit({ id: true, createdAt: true });
export const insertUserInfographicSchema = createInsertSchema(userInfographics).omit({ id: true, generatedAt: true });
export const insertUser3DRewardSchema = createInsertSchema(user3DRewards).omit({ id: true, createdAt: true, completedAt: true });
export const insertCustomFeedSchema = createInsertSchema(customFeeds).omit({ id: true, createdAt: true });
export const insertPracticeTestSchema = createInsertSchema(practiceTests).omit({ id: true, createdAt: true });
export const insertPracticeQuestionBankSchema = createInsertSchema(practiceQuestionBank).omit({ id: true, createdAt: true });
export const insertPracticeTestQuestionSchema = createInsertSchema(practiceTestQuestions).omit({ id: true });
export const insertPracticeTestAttemptSchema = createInsertSchema(practiceTestAttempts).omit({ id: true, startedAt: true, completedAt: true });
export const insertTestGapRecommendationSchema = createInsertSchema(testGapRecommendations).omit({ id: true, createdAt: true });
export const insertIdeaContributionSchema = createInsertSchema(ideaContributions).omit({ id: true, submittedAt: true });
export const insertNovaCoinSchema = createInsertSchema(novaCoins).omit({ id: true, updatedAt: true });
export const insertTtsAudioCacheSchema = createInsertSchema(ttsAudioCache).omit({ id: true, createdAt: true });
export const insertFlashcardSchema = createInsertSchema(flashcards).omit({ id: true, createdAt: true });
export const insertFlashcardReviewSchema = createInsertSchema(flashcardReviews).omit({ id: true, createdAt: true });
export const insertContentVersionSchema = createInsertSchema(contentVersions).omit({ id: true, createdAt: true });
export const insertContentReviewSchema = createInsertSchema(contentReviews).omit({ id: true, reviewedAt: true });
export const insertUserApiKeySchema = createInsertSchema(userApiKeys).omit({ id: true, createdAt: true, lastUsedAt: true });
export const insertUserAccessTokenSchema = createInsertSchema(userAccessTokens).omit({ id: true, createdAt: true, lastUsedAt: true, revokedAt: true });
export const insertAgentProfileSchema = createInsertSchema(agentProfiles).omit({ id: true, createdAt: true });
export const insertCommunityPoolUsageSchema = createInsertSchema(communityPoolUsage).omit({ id: true, updatedAt: true });
export const insertCommunityPoolQueueSchema = createInsertSchema(communityPoolQueue).omit({ id: true, createdAt: true, processedAt: true });
export const insertCoursePosterSchema = createInsertSchema(coursePosters).omit({ id: true, generatedAt: true });
export const insertCoursePlanSchema = createInsertSchema(coursePlans).omit({ id: true, createdAt: true });
export const insertLearningGoalSchema = createInsertSchema(learningGoals).omit({ id: true, createdAt: true, completedAt: true });
export const insertLearningTimelineSchema = createInsertSchema(learningTimeline).omit({ id: true, createdAt: true });
export const insertTopicLearningPrefsSchema = createInsertSchema(topicLearningPrefs).omit({ id: true, updatedAt: true });
export const insertUserKnowledgeLedgerSchema = createInsertSchema(userKnowledgeLedger).omit({ id: true, createdAt: true, updatedAt: true });
export const insertUserPortfolioArtifactSchema = createInsertSchema(userPortfolioArtifacts).omit({ id: true, createdAt: true });

// Types
export type Category = typeof categories.$inferSelect;
export type InsertCategory = z.infer<typeof insertCategorySchema>;
export type Topic = typeof topics.$inferSelect;
export const insertSotaBottleneckSchema = createInsertSchema(sotaBottlenecks).omit({ id: true, createdAt: true, upvotes: true });
export const insertKnowledgeResourceSchema = createInsertSchema(knowledgeResources).omit({ id: true, createdAt: true, upvotes: true });
export const insertOpenScienceIdeaSchema = createInsertSchema(openScienceIdeas).omit({ id: true, createdAt: true, upvotes: true });
export const insertOpenScienceCommentSchema = createInsertSchema(openScienceComments).omit({ id: true, createdAt: true });

export type SotaBottleneck = typeof sotaBottlenecks.$inferSelect;
export type InsertSotaBottleneck = z.infer<typeof insertSotaBottleneckSchema>;
export type KnowledgeResource = typeof knowledgeResources.$inferSelect;
export type InsertKnowledgeResource = z.infer<typeof insertKnowledgeResourceSchema>;

export type InsertTopic = z.infer<typeof insertTopicSchema>;
export type KnowledgeCard = typeof knowledgeCards.$inferSelect;
export type InsertKnowledgeCard = z.infer<typeof insertKnowledgeCardSchema>;
export type TopicConnection = typeof topicConnections.$inferSelect;
export type InsertTopicConnection = z.infer<typeof insertTopicConnectionSchema>;
export type UserProgress = typeof userProgress.$inferSelect;
export type InsertUserProgress = z.infer<typeof insertUserProgressSchema>;
export type SavedCard = typeof savedCards.$inferSelect;
export type InsertSavedCard = z.infer<typeof insertSavedCardSchema>;
export type LearningRoadmap = typeof learningRoadmaps.$inferSelect;
export type InsertLearningRoadmap = z.infer<typeof insertLearningRoadmapSchema>;
export type AiChatSession = typeof aiChatSessions.$inferSelect;
export type InsertAiChatSession = z.infer<typeof insertAiChatSessionSchema>;
export type AiChatMessage = typeof aiChatMessages.$inferSelect;
export type InsertAiChatMessage = z.infer<typeof insertAiChatMessageSchema>;
export type UserXp = typeof userXp.$inferSelect;
export type InsertUserXp = z.infer<typeof insertUserXpSchema>;
export type UserCategoryPreference = typeof userCategoryPreferences.$inferSelect;
export type InsertUserCategoryPreference = z.infer<typeof insertUserCategoryPreferenceSchema>;
export type LessonUnit = typeof lessonUnits.$inferSelect;
export type InsertLessonUnit = z.infer<typeof insertLessonUnitSchema>;
export type LessonProgress = typeof lessonProgress.$inferSelect;
export type InsertLessonProgress = z.infer<typeof insertLessonProgressSchema>;
export type TopicMastery = typeof topicMastery.$inferSelect;
export type InsertTopicMastery = z.infer<typeof insertTopicMasterySchema>;
export type UnlockKeys = typeof unlockKeys.$inferSelect;
export type InsertUnlockKeys = z.infer<typeof insertUnlockKeysSchema>;
export type KeyUsageHistory = typeof keyUsageHistory.$inferSelect;
export type InsertKeyUsageHistory = z.infer<typeof insertKeyUsageHistorySchema>;
export type KeyEarnHistory = typeof keyEarnHistory.$inferSelect;
export type InsertKeyEarnHistory = z.infer<typeof insertKeyEarnHistorySchema>;
export type KeyPurchaseRequest = typeof keyPurchaseRequests.$inferSelect;
export type InsertKeyPurchaseRequest = z.infer<typeof insertKeyPurchaseRequestSchema>;
export type UserProfile = typeof userProfiles.$inferSelect;
export type InsertUserProfile = z.infer<typeof insertUserProfileSchema>;
export type OpenScienceIdea = typeof openScienceIdeas.$inferSelect;
export type InsertOpenScienceIdea = z.infer<typeof insertOpenScienceIdeaSchema>;
export type OpenScienceComment = typeof openScienceComments.$inferSelect;
export type InsertOpenScienceComment = z.infer<typeof insertOpenScienceCommentSchema>;
export type Pathway = typeof pathways.$inferSelect;
export type InsertPathway = z.infer<typeof insertPathwaySchema>;
export type PathwayTopic = typeof pathwayTopics.$inferSelect;
export type InsertPathwayTopic = z.infer<typeof insertPathwayTopicSchema>;
export type UserPathway = typeof userPathways.$inferSelect;
export type InsertUserPathway = z.infer<typeof insertUserPathwaySchema>;
export type Achievement = typeof achievements.$inferSelect;
export type InsertAchievement = z.infer<typeof insertAchievementSchema>;
export type UserAchievement = typeof userAchievements.$inferSelect;
export type InsertUserAchievement = z.infer<typeof insertUserAchievementSchema>;
export type MonthlyChallenge = typeof monthlyChallenges.$inferSelect;
export type InsertMonthlyChallenge = z.infer<typeof insertMonthlyChallengeSchema>;
export type UserChallengeProgress = typeof userChallengeProgress.$inferSelect;
export type InsertUserChallengeProgress = z.infer<typeof insertUserChallengeProgressSchema>;
export type ResearchIdea = typeof researchIdeas.$inferSelect;
export type InsertResearchIdea = z.infer<typeof insertResearchIdeaSchema>;
export type UserStreak = typeof userStreaks.$inferSelect;
export type InsertUserStreak = z.infer<typeof insertUserStreakSchema>;
export type CustomTopic = typeof customTopics.$inferSelect;
export type InsertCustomTopic = z.infer<typeof insertCustomTopicSchema>;
export type UserInfographic = typeof userInfographics.$inferSelect;
export type InsertUserInfographic = z.infer<typeof insertUserInfographicSchema>;
export type User3DReward = typeof user3DRewards.$inferSelect;
export type InsertUser3DReward = z.infer<typeof insertUser3DRewardSchema>;
export type CustomFeed = typeof customFeeds.$inferSelect;
export type InsertCustomFeed = z.infer<typeof insertCustomFeedSchema>;
export type PracticeTest = typeof practiceTests.$inferSelect;
export type InsertPracticeTest = z.infer<typeof insertPracticeTestSchema>;
export type PracticeQuestionBank = typeof practiceQuestionBank.$inferSelect;
export type InsertPracticeQuestionBank = z.infer<typeof insertPracticeQuestionBankSchema>;
export type PracticeTestQuestion = typeof practiceTestQuestions.$inferSelect;
export type InsertPracticeTestQuestion = z.infer<typeof insertPracticeTestQuestionSchema>;
export type PracticeTestAttempt = typeof practiceTestAttempts.$inferSelect;
export type InsertPracticeTestAttempt = z.infer<typeof insertPracticeTestAttemptSchema>;
export type TestGapRecommendation = typeof testGapRecommendations.$inferSelect;
export type InsertTestGapRecommendation = z.infer<typeof insertTestGapRecommendationSchema>;
export type IdeaContribution = typeof ideaContributions.$inferSelect;
export type InsertIdeaContribution = z.infer<typeof insertIdeaContributionSchema>;
export type NovaCoin = typeof novaCoins.$inferSelect;
export type InsertNovaCoin = z.infer<typeof insertNovaCoinSchema>;
export type TtsAudioCache = typeof ttsAudioCache.$inferSelect;
export type InsertTtsAudioCache = z.infer<typeof insertTtsAudioCacheSchema>;
export type Flashcard = typeof flashcards.$inferSelect;
export type InsertFlashcard = z.infer<typeof insertFlashcardSchema>;
export type FlashcardReview = typeof flashcardReviews.$inferSelect;
export type InsertFlashcardReview = z.infer<typeof insertFlashcardReviewSchema>;

// Phase 1 new types
export type ContentVersion = typeof contentVersions.$inferSelect;
export type InsertContentVersion = z.infer<typeof insertContentVersionSchema>;
export type ContentReview = typeof contentReviews.$inferSelect;
export type InsertContentReview = z.infer<typeof insertContentReviewSchema>;
export type UserApiKey = typeof userApiKeys.$inferSelect;
export type InsertUserApiKey = z.infer<typeof insertUserApiKeySchema>;
export type UserAccessToken = typeof userAccessTokens.$inferSelect;
export type InsertUserAccessToken = z.infer<typeof insertUserAccessTokenSchema>;
export type AgentProfile = typeof agentProfiles.$inferSelect;
export type InsertAgentProfile = z.infer<typeof insertAgentProfileSchema>;
export type CommunityPoolUsage = typeof communityPoolUsage.$inferSelect;
export type InsertCommunityPoolUsage = z.infer<typeof insertCommunityPoolUsageSchema>;
export type CommunityPoolQueue = typeof communityPoolQueue.$inferSelect;
export type InsertCommunityPoolQueue = z.infer<typeof insertCommunityPoolQueueSchema>;
export type CoursePoster = typeof coursePosters.$inferSelect;
export type InsertCoursePoster = z.infer<typeof insertCoursePosterSchema>;
export type CoursePlanRecord = typeof coursePlans.$inferSelect;
export type InsertCoursePlan = z.infer<typeof insertCoursePlanSchema>;
export type LearningGoal = typeof learningGoals.$inferSelect;
export type InsertLearningGoal = z.infer<typeof insertLearningGoalSchema>;
export type LearningTimelineEvent = typeof learningTimeline.$inferSelect;
export type InsertLearningTimelineEvent = z.infer<typeof insertLearningTimelineSchema>;
export type TopicLearningPrefs = typeof topicLearningPrefs.$inferSelect;
export type InsertTopicLearningPrefs = z.infer<typeof insertTopicLearningPrefsSchema>;
export type UserKnowledgeLedgerEntry = typeof userKnowledgeLedger.$inferSelect;
export type InsertUserKnowledgeLedgerEntry = z.infer<typeof insertUserKnowledgeLedgerSchema>;
export type UserPortfolioArtifact = typeof userPortfolioArtifacts.$inferSelect;
export type InsertUserPortfolioArtifact = z.infer<typeof insertUserPortfolioArtifactSchema>;

// Lesson content structure for AI generation
export interface LessonContent {
  concept: string;
  analogy: string;
  mermaidDiagram?: string; // Optional Mermaid.js syntax string for visual diagrams
  keyTakeaways?: string[];
  example: {
    title: string;
    content: string;
    code?: string;
  };
  quiz: {
    question: string;
    options: string[];
    correctIndex: number;
    explanation: string;
  }[];
  crossLinks?: {
    topicId: number;
    topicTitle: string;
    connection: string;
  }[];
  externalResources?: {
    title: string;
    url: string;
    type: "course" | "video" | "paper" | "book" | "forum" | "tool";
    description: string;
  }[];
}

// Next Gen content structure for frontier research challenges
export interface NextGenContent {
  researchContext: string;
  openRoadblocks?: {
    title: string;
    description: string;
    whyItMatters: string;
  }[];
  industryChallenge: {
    title: string;
    description: string;
    currentApproaches: string[];
    openQuestions: string[];
  };
  thoughtExercises: {
    prompt: string;
    hints: string[];
    explorationPaths: string[];
  }[];
  emergingTrends: {
    trend: string;
    implications: string;
    potentialBreakthroughs: string;
  }[];
  creativeSynthesis: {
    challenge: string;
    relatedConcepts: string[];
    suggestedConnections: string[];
  };
  communityForums?: {
    name: string;
    url: string;
    description: string;
  }[];
  resources?: {
    title: string;
    url?: string;
    type: string;
    description: string;
  }[];
}
