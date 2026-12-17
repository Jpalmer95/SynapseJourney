/**
 * Zero-Loss Prepaid Credits & OpenRouter Mode-Router Engine
 *
 * Guarantees for a solo builder:
 * 1. Reading & BYOC/BYOS remain 100% free forever — credits are strictly optional.
 * 2. Integer micro-dollar accounting (1_000_000 micros = $1.00 USD) with PostgreSQL
 *    `CHECK (balance_micros >= 0)` so balances can NEVER go negative.
 * 3. Atomic Reserve -> Upstream OpenRouter Call -> Settle Actual Cost -> Refund Unused.
 *    If OpenRouter fails or times out, 100% of the reservation is refunded automatically.
 * 4. Built-in safety markup (default 2.2x raw OpenRouter cost) covers Stripe 2.9% + $0.30
 *    processing fees + infrastructure + safe margin, with hard per-mode max_tokens caps
 *    and sliding-window per-user rate limits.
 * 5. Idempotent Stripe webhook signature verification (HMAC-SHA256 via crypto.timingSafeEqual,
 *    <= 300s timestamp tolerance, UNIQUE stripe_event_id deduplication).
 */

import { createHmac, timingSafeEqual } from "crypto";
import { sql } from "drizzle-orm";
import type { AIProvider, ChatOptions } from "./ai-providers";

async function getDb() {
  const { db } = await import("./db");
  return db;
}

export const MICROS_PER_USD = 1_000_000;

export type CreditModality =
  | "text"
  | "audio_tts"
  | "audio_stt"
  | "audio_realtime"
  | "image"
  | "3d";

export type CreditInferenceMode =
  | "technical_course"
  | "general_course"
  | "tutor_direct"
  | "tutor_socratic"
  | "tutor_feynman"
  | "code_translate"
  | "quiz_distill"
  | "tts_economy"
  | "tts_expressive"
  | "voice_stt"
  | "voice_realtime"
  | "image_cheatsheet"
  | "asset_3d_trophy";

export type CreditTierPreference = "economy" | "balanced" | "frontier";

export interface CreditPack {
  id: "starter_5" | "scholar_15" | "research_40";
  name: string;
  priceCents: number;
  creditMicros: number;
  badge?: string;
  tagline: string;
  estimates: string[];
}

export const CREDIT_PACKS: readonly CreditPack[] = [
  {
    id: "starter_5",
    name: "Starter Pack",
    priceCents: 500,
    creditMicros: 5 * MICROS_PER_USD,
    tagline: "One unified wallet for text, neural audio & voice · Never expires",
    estimates: [
      "~2–4 Frontier STEM courses (Gemini 4 Neon) or ~15–25 General courses",
      "~50 hours of neural roadtrip course audio (Synapse Cloud Kokoro, ~$0.10/hr)",
      "~600–1,000 Balanced Socratic / Feynman tutor turns or ~80+ min live voice tutor",
    ],
  },
  {
    id: "scholar_15",
    name: "Scholar Pack",
    priceCents: 1500,
    creditMicros: 15 * MICROS_PER_USD,
    badge: "Most Popular",
    tagline: "Built for deep multi-course study, roadtrip audio & tutoring · Never expires",
    estimates: [
      "~7–12 Frontier STEM courses or ~50–75 General courses",
      "~150 hours of preloaded neural audiobook courses",
      "~1,800–3,000 Balanced tutor turns + live voice tutoring & future visual cheat sheets",
    ],
  },
  {
    id: "research_40",
    name: "Research Pack",
    priceCents: 4000,
    creditMicros: 40 * MICROS_PER_USD,
    tagline: "Heavy frontier curriculum, Frontier tutoring & unlimited listening · Never expires",
    estimates: [
      "~20–35 Frontier STEM courses (Gemini 4 Neon)",
      "~400 hours of neural course audio + expressive voice tutoring",
      "Unified across all current & upcoming modalities (visual cheat sheets, 3D trophies)",
    ],
  },
] as const;

export function getCreditPackById(id: string): CreditPack | undefined {
  return CREDIT_PACKS.find((p) => p.id === id);
}

export interface ModeModelSpec {
  mode: CreditInferenceMode;
  label: string;
  primaryModel: string;
  fallbackModel: string;
  maxTokensCap: number;
  /** Conservative worst-case raw USD per 1M input tokens (used for pre-call reserve & fallback pricing) */
  estInputUsdPer1M: number;
  /** Conservative worst-case raw USD per 1M output tokens */
  estOutputUsdPer1M: number;
  description: string;
  /** True when the effective model was overridden from defaults (triggers live pricing check / high fallback floor) */
  isCustomOverride?: boolean;
}

export interface PlatformCreditModelOverrides {
  technical_course?: string;
  technical_fallback?: string;
  general_course?: string;
  general_fallback?: string;
  tutor_balanced?: string;
  tutor_socratic?: string;
  tutor_feynman?: string;
  tutor_direct?: string;
  tutor_economy?: string;
  tutor_frontier?: string;
  code_translate?: string;
  code_fallback?: string;
  quiz_distill?: string;
  tts_economy?: string;
  tts_expressive?: string;
  voice_realtime?: string;
}

export interface PlatformCreditConfig {
  modelOverrides: PlatformCreditModelOverrides;
  markupMultiplier: number | null;
  maxSingleCallRawUsd: number | null;
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface OpenRouterCatalogModel {
  id: string;
  name: string;
  contextLength: number | null;
  promptUsdPer1M: number;
  completionUsdPer1M: number;
  supportsReasoning?: boolean;
  reasoningMandatory?: boolean;
}

const MIN_PROFIT_MARKUP_FLOOR = 1.35;
const MAX_MARKUP_CEILING = 5.0;
const RESERVE_VOLATILITY_BUFFER = 1.15; // 15% reserve buffer above live OpenRouter pricing against intra-TTL spikes
const UNKNOWN_OVERRIDE_INPUT_USD_PER_1M = 5.0; // Conservative safety floor if live pricing lookup fails for a custom slug
const UNKNOWN_OVERRIDE_OUTPUT_USD_PER_1M = 25.0;

// In-memory runtime cache for DB-backed admin overrides (hydrated asynchronously; sync-safe for selftests)
let runtimeConfigCache: PlatformCreditConfig = {
  modelOverrides: {},
  markupMultiplier: null,
  maxSingleCallRawUsd: null,
  updatedBy: null,
  updatedAt: null,
};
let runtimeConfigLoadedAt = 0;
let platformConfigTableEnsured = false;
const RUNTIME_CONFIG_TTL_MS = 60_000;

// In-memory live OpenRouter model catalog & pricing cache (15 min TTL)
let openRouterCatalogCache: { fetchedAt: number; models: OpenRouterCatalogModel[]; byId: Map<string, OpenRouterCatalogModel> } | null = null;
const OPENROUTER_CATALOG_TTL_MS = 15 * 60 * 1000;

export async function getOpenRouterModelCatalog(options?: { forceRefresh?: boolean }): Promise<OpenRouterCatalogModel[]> {
  const now = Date.now();
  if (!options?.forceRefresh && openRouterCatalogCache && now - openRouterCatalogCache.fetchedAt < OPENROUTER_CATALOG_TTL_MS) {
    return openRouterCatalogCache.models;
  }
  try {
    const resp = await fetch("https://openrouter.ai/api/v1/models", {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!resp.ok) {
      return openRouterCatalogCache?.models || [];
    }
    const json: any = await resp.json();
    const rawList: any[] = Array.isArray(json?.data) ? json.data : [];
    const models: OpenRouterCatalogModel[] = [];
    const byId = new Map<string, OpenRouterCatalogModel>();
    for (const m of rawList) {
      const id = typeof m?.id === "string" ? m.id.trim() : "";
      if (!id) continue;
      const promptPerTok = Number(m?.pricing?.prompt);
      const completionPerTok = Number(m?.pricing?.completion);
      const promptUsdPer1M = Number.isFinite(promptPerTok) && promptPerTok >= 0 ? promptPerTok * 1_000_000 : 0;
      const completionUsdPer1M = Number.isFinite(completionPerTok) && completionPerTok >= 0 ? completionPerTok * 1_000_000 : 0;
      const supportedParams: string[] = Array.isArray(m?.supported_parameters) ? m.supported_parameters : [];
      const item: OpenRouterCatalogModel = {
        id,
        name: typeof m?.name === "string" && m.name.trim() ? m.name.trim() : id,
        contextLength: typeof m?.context_length === "number" ? m.context_length : null,
        promptUsdPer1M: Number(promptUsdPer1M.toFixed(4)),
        completionUsdPer1M: Number(completionUsdPer1M.toFixed(4)),
        supportsReasoning: supportedParams.includes("reasoning") || Boolean(m?.reasoning),
        reasoningMandatory: Boolean(m?.reasoning?.mandatory),
      };
      models.push(item);
      byId.set(id, item);
    }
    openRouterCatalogCache = { fetchedAt: now, models, byId };
    return models;
  } catch (err) {
    console.warn("[Credits Regulator] Failed to refresh live OpenRouter pricing catalog:", err instanceof Error ? err.message : String(err));
    return openRouterCatalogCache?.models || [];
  }
}

export function getCachedOpenRouterPricing(modelId: string): OpenRouterCatalogModel | null {
  return openRouterCatalogCache?.byId.get(modelId) || null;
}

export async function getLiveOpenRouterModelPricing(modelId: string): Promise<OpenRouterCatalogModel | null> {
  if (!openRouterCatalogCache || Date.now() - openRouterCatalogCache.fetchedAt >= OPENROUTER_CATALOG_TTL_MS) {
    await getOpenRouterModelCatalog();
  }
  return openRouterCatalogCache?.byId.get(modelId) || null;
}

async function ensurePlatformCreditConfigTable(): Promise<void> {
  if (platformConfigTableEnsured) return;
  const db = await getDb();
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS platform_credit_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      model_overrides JSONB NOT NULL DEFAULT '{}'::jsonb,
      markup_multiplier DOUBLE PRECISION,
      max_single_call_raw_usd DOUBLE PRECISION,
      updated_by TEXT,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  platformConfigTableEnsured = true;
}

export async function ensurePlatformCreditConfigLoaded(force = false): Promise<PlatformCreditConfig> {
  const now = Date.now();
  if (!force && runtimeConfigLoadedAt > 0 && now - runtimeConfigLoadedAt < RUNTIME_CONFIG_TTL_MS) {
    return runtimeConfigCache;
  }
  try {
    await ensurePlatformCreditConfigTable();
    const db = await getDb();
    const res: any = await db.execute(sql`
      SELECT model_overrides, markup_multiplier, max_single_call_raw_usd, updated_by, updated_at
      FROM platform_credit_config
      WHERE id = 1
      LIMIT 1
    `);
    const row = (res.rows ?? res)[0];
    if (row) {
      const overrides =
        row.model_overrides && typeof row.model_overrides === "object"
          ? (row.model_overrides as PlatformCreditModelOverrides)
          : {};
      runtimeConfigCache = {
        modelOverrides: overrides,
        markupMultiplier: row.markup_multiplier != null ? Number(row.markup_multiplier) : null,
        maxSingleCallRawUsd: row.max_single_call_raw_usd != null ? Number(row.max_single_call_raw_usd) : null,
        updatedBy: row.updated_by ? String(row.updated_by) : null,
        updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
      };
    } else {
      runtimeConfigCache = {
        modelOverrides: {},
        markupMultiplier: null,
        maxSingleCallRawUsd: null,
        updatedBy: null,
        updatedAt: null,
      };
    }
    runtimeConfigLoadedAt = now;
  } catch (err) {
    console.warn("[Credits Config] Could not load platform_credit_config from DB; using env defaults:", err instanceof Error ? err.message : String(err));
  }
  return runtimeConfigCache;
}

export async function savePlatformCreditConfig(params: {
  modelOverrides: PlatformCreditModelOverrides;
  markupMultiplier?: number | null;
  maxSingleCallRawUsd?: number | null;
  updatedBy: string;
}): Promise<PlatformCreditConfig> {
  await ensurePlatformCreditConfigTable();

  // Sanitize overrides: strip empty strings so env defaults take over cleanly
  const cleanedOverrides: PlatformCreditModelOverrides = {};
  const allowedKeys: (keyof PlatformCreditModelOverrides)[] = [
    "technical_course",
    "technical_fallback",
    "general_course",
    "general_fallback",
    "tutor_balanced",
    "tutor_socratic",
    "tutor_feynman",
    "tutor_direct",
    "tutor_economy",
    "tutor_frontier",
    "code_translate",
    "code_fallback",
    "quiz_distill",
    "tts_economy",
    "tts_expressive",
    "voice_realtime",
  ];
  for (const k of allowedKeys) {
    const val = params.modelOverrides?.[k];
    if (typeof val === "string" && val.trim().length > 0) {
      cleanedOverrides[k] = val.trim().slice(0, 160);
    }
  }

  let markup: number | null = null;
  if (params.markupMultiplier != null && Number.isFinite(params.markupMultiplier)) {
    markup = Math.min(MAX_MARKUP_CEILING, Math.max(MIN_PROFIT_MARKUP_FLOOR, Number(params.markupMultiplier)));
  }

  let maxRaw: number | null = null;
  if (params.maxSingleCallRawUsd != null && Number.isFinite(params.maxSingleCallRawUsd)) {
    maxRaw = Math.min(5.0, Math.max(0.05, Number(params.maxSingleCallRawUsd)));
  }

  const db = await getDb();
  await db.execute(sql`
    INSERT INTO platform_credit_config (id, model_overrides, markup_multiplier, max_single_call_raw_usd, updated_by, updated_at)
    VALUES (1, ${JSON.stringify(cleanedOverrides)}::jsonb, ${markup}, ${maxRaw}, ${params.updatedBy}, CURRENT_TIMESTAMP)
    ON CONFLICT (id) DO UPDATE
      SET model_overrides = ${JSON.stringify(cleanedOverrides)}::jsonb,
          markup_multiplier = ${markup},
          max_single_call_raw_usd = ${maxRaw},
          updated_by = ${params.updatedBy},
          updated_at = CURRENT_TIMESTAMP
  `);

  runtimeConfigCache = {
    modelOverrides: cleanedOverrides,
    markupMultiplier: markup,
    maxSingleCallRawUsd: maxRaw,
    updatedBy: params.updatedBy,
    updatedAt: new Date().toISOString(),
  };
  runtimeConfigLoadedAt = Date.now();
  return runtimeConfigCache;
}

export function getCreditsMarkupMultiplier(): number {
  const override = runtimeConfigCache.markupMultiplier;
  if (typeof override === "number" && Number.isFinite(override) && override >= MIN_PROFIT_MARKUP_FLOOR) {
    return Math.min(override, MAX_MARKUP_CEILING);
  }
  const raw = Number(process.env.CREDITS_MARKUP_MULTIPLIER || "2.2");
  if (!Number.isFinite(raw) || raw < MIN_PROFIT_MARKUP_FLOOR) return 2.2; // hard floor: never below 1.35x so Stripe + variance never cause loss
  return Math.min(raw, MAX_MARKUP_CEILING);
}

export function getMaxSingleCallRawUsd(): number {
  const override = runtimeConfigCache.maxSingleCallRawUsd;
  if (typeof override === "number" && Number.isFinite(override) && override >= 0.05) {
    return Math.min(override, 5.0);
  }
  const raw = Number(process.env.CREDITS_MAX_SINGLE_CALL_RAW_USD || "0.75");
  if (!Number.isFinite(raw) || raw < 0.05) return 0.75;
  return Math.min(raw, 5.0);
}

export function getEnvDefaultCreditModels(): Required<PlatformCreditModelOverrides> {
  // All default slugs verified live on OpenRouter (google/gemini-2.5-flash & gemini-2.5-pro were retired -> 404)
  const tutorBalanced = process.env.OPENROUTER_MODEL_TUTOR || "google/gemini-3.1-flash-lite";
  return {
    technical_course: process.env.OPENROUTER_MODEL_TECHNICAL_COURSE || "google/gemini-4-neon",
    technical_fallback: process.env.OPENROUTER_MODEL_TECHNICAL_FALLBACK || "google/gemini-4-hydrogen",
    general_course: process.env.OPENROUTER_MODEL_GENERAL_COURSE || "google/gemini-3.1-flash-lite",
    general_fallback: process.env.OPENROUTER_MODEL_GENERAL_FALLBACK || "google/gemini-3.8-flash",
    tutor_balanced: tutorBalanced,
    tutor_socratic: process.env.OPENROUTER_MODEL_TUTOR_SOCRATIC || tutorBalanced,
    tutor_feynman: process.env.OPENROUTER_MODEL_TUTOR_FEYNMAN || tutorBalanced,
    tutor_direct: process.env.OPENROUTER_MODEL_TUTOR_DIRECT || tutorBalanced,
    tutor_economy: process.env.OPENROUTER_MODEL_TUTOR_ECONOMY || "google/gemini-2.5-flash-lite",
    tutor_frontier: process.env.OPENROUTER_MODEL_TUTOR_FRONTIER || "google/gemini-4-neon",
    code_translate: process.env.OPENROUTER_MODEL_CODE_TRANSLATE || "google/gemini-3.1-flash-lite",
    code_fallback: process.env.OPENROUTER_MODEL_CODE_FALLBACK || "google/gemini-4-neon",
    quiz_distill: process.env.OPENROUTER_MODEL_QUIZ_DISTILL || "google/gemini-2.5-flash-lite",
    tts_economy: process.env.SYNAPSE_TTS_ECONOMY_MODEL || "hexgrad/Kokoro-82M",
    tts_expressive: process.env.SYNAPSE_TTS_EXPRESSIVE_MODEL || "gpt-4o-mini-tts",
    voice_realtime: process.env.SYNAPSE_VOICE_REALTIME_MODEL || "gpt-4o-mini-realtime-preview",
  };
}

/**
 * Resolve the preselected OpenRouter model + token caps for each platform mode.
 * Priority: Admin DB runtime override -> ENV variable -> safe built-in default.
 */
export function resolveModeModelSpec(
  mode: CreditInferenceMode,
  tier: CreditTierPreference = "balanced",
): ModeModelSpec {
  const ov = runtimeConfigCache.modelOverrides || {};
  const envDefaults = getEnvDefaultCreditModels();

  const pick = (key: keyof PlatformCreditModelOverrides): { model: string; overridden: boolean } => {
    const dbVal = ov[key]?.trim();
    if (dbVal) return { model: dbVal, overridden: true };
    return { model: envDefaults[key], overridden: false };
  };

  const techPrimary = pick("technical_course");
  const techFallback = pick("technical_fallback");
  const generalPrimary = pick("general_course");
  const generalFallback = pick("general_fallback");
  const tutorEconomy = pick("tutor_economy");
  const tutorBalanced = pick("tutor_balanced");
  const tutorFrontier = pick("tutor_frontier");
  const codePrimary = pick("code_translate");
  const codeFallback = pick("code_fallback");
  const quizPrimary = pick("quiz_distill");

  const applyCachedLiveRates = (spec: ModeModelSpec): ModeModelSpec => {
    const livePrimary = getCachedOpenRouterPricing(spec.primaryModel);
    const liveFallback = getCachedOpenRouterPricing(spec.fallbackModel);
    if (livePrimary || liveFallback) {
      const liveIn = Math.max(livePrimary?.promptUsdPer1M ?? 0, liveFallback?.promptUsdPer1M ?? 0);
      const liveOut = Math.max(livePrimary?.completionUsdPer1M ?? 0, liveFallback?.completionUsdPer1M ?? 0);
      if (liveIn > 0 || liveOut > 0) {
        return {
          ...spec,
          estInputUsdPer1M: Math.max(spec.isCustomOverride ? 0 : spec.estInputUsdPer1M, liveIn),
          estOutputUsdPer1M: Math.max(spec.isCustomOverride ? 0 : spec.estOutputUsdPer1M, liveOut),
        };
      }
    }
    return spec;
  };

  switch (mode) {
    case "technical_course": {
      const useEconomy = tier === "economy";
      return applyCachedLiveRates({
        mode,
        label: "Technical / STEM Course Authoring",
        primaryModel: useEconomy ? generalPrimary.model : techPrimary.model,
        fallbackModel: useEconomy ? generalFallback.model : techFallback.model,
        maxTokensCap: 8192,
        estInputUsdPer1M: useEconomy ? 0.3 : 3.25,
        estOutputUsdPer1M: useEconomy ? 1.8 : 16.0,
        description: "Frontier math, physics, LaTeX derivations, and scientific code accuracy.",
        isCustomOverride: useEconomy ? generalPrimary.overridden : techPrimary.overridden,
      });
    }
    case "general_course": {
      const chosen =
        tier === "economy" ? tutorEconomy : tier === "frontier" ? techPrimary : generalPrimary;
      const fallback =
        tier === "economy" ? generalPrimary.model : tier === "frontier" ? techFallback.model : generalFallback.model;
      return applyCachedLiveRates({
        mode,
        label: "General & Survey Course Authoring",
        primaryModel: chosen.model,
        fallbackModel: fallback,
        maxTokensCap: 6144,
        estInputUsdPer1M: tier === "economy" ? 0.15 : tier === "frontier" ? 3.25 : 0.3,
        estOutputUsdPer1M: tier === "economy" ? 0.5 : tier === "frontier" ? 16.0 : 1.8,
        description: "Fast, structured curriculum synthesis with verified open resources.",
        isCustomOverride: chosen.overridden,
      });
    }
    case "code_translate": {
      const chosen =
        tier === "economy" ? tutorEconomy : tier === "frontier" ? tutorFrontier : codePrimary;
      const fallback =
        tier === "economy" ? codePrimary.model : tier === "frontier" ? techFallback.model : codeFallback.model;
      return applyCachedLiveRates({
        mode,
        label: "Scientific Code Translation (Python ↔ MATLAB / Mathematica)",
        primaryModel: chosen.model,
        fallbackModel: fallback,
        maxTokensCap: 3200,
        estInputUsdPer1M: tier === "economy" ? 0.15 : tier === "frontier" ? 3.25 : 0.3,
        estOutputUsdPer1M: tier === "economy" ? 0.5 : tier === "frontier" ? 16.0 : 1.8,
        description: "Idiomatic scientific code conversion preserving units, boundary conditions, and plotting.",
        isCustomOverride: chosen.overridden,
      });
    }
    case "quiz_distill":
      return applyCachedLiveRates({
        mode,
        label: "Quizzes & 3D Map Distillation",
        primaryModel: quizPrimary.model,
        fallbackModel: generalPrimary.model,
        maxTokensCap: 3200,
        estInputUsdPer1M: 0.15,
        estOutputUsdPer1M: 0.5,
        description: "Ultra-low-cost active recall generation and knowledge ledger extraction.",
        isCustomOverride: quizPrimary.overridden,
      });
    case "tutor_socratic":
    case "tutor_feynman":
    case "tutor_direct":
    default: {
      // Allow independent admin overrides for Socratic / Feynman / Direct in balanced tier
      const modeSpecificKey: keyof PlatformCreditModelOverrides =
        mode === "tutor_socratic"
          ? "tutor_socratic"
          : mode === "tutor_feynman"
            ? "tutor_feynman"
            : "tutor_direct";
      const modeOverride = ov[modeSpecificKey]?.trim() ||
        (mode === "tutor_socratic"
          ? process.env.OPENROUTER_MODEL_TUTOR_SOCRATIC?.trim()
          : mode === "tutor_feynman"
            ? process.env.OPENROUTER_MODEL_TUTOR_FEYNMAN?.trim()
            : process.env.OPENROUTER_MODEL_TUTOR_DIRECT?.trim());

      const chosen =
        tier === "economy"
          ? tutorEconomy
          : tier === "frontier"
            ? tutorFrontier
            : modeOverride
              ? { model: modeOverride, overridden: true }
              : tutorBalanced;

      const inRate = tier === "economy" ? 0.15 : tier === "frontier" ? 3.25 : 0.3;
      const outRate = tier === "economy" ? 0.5 : tier === "frontier" ? 16.0 : 1.8;
      const fallback = chosen.model === tutorBalanced.model ? tutorEconomy.model : tutorBalanced.model;
      return applyCachedLiveRates({
        mode,
        label:
          mode === "tutor_socratic"
            ? "Socratic Guided Tutoring"
            : mode === "tutor_feynman"
            ? "Feynman Teach-Back Student"
            : "Direct Q&A Tutor",
        primaryModel: chosen.model,
        fallbackModel: fallback,
        maxTokensCap: 1600,
        estInputUsdPer1M: inRate,
        estOutputUsdPer1M: outRate,
        description: "Low-latency interactive tutoring with Socratic questioning or Feynman gap detection.",
        isCustomOverride: chosen.overridden,
      });
    }
  }
}

/**
 * Resolve live real-time rates for pre-call reserve + circuit breaker.
 * Fetches OpenRouter's live model catalog (15-min TTL) so dynamic upstream price
 * increases immediately flow into pre-call reserve and retail billing.
 */
export async function resolveLiveDynamicModeSpec(
  mode: CreditInferenceMode,
  tier: CreditTierPreference = "balanced",
): Promise<{
  spec: ModeModelSpec;
  reserveSpec: ModeModelSpec;
  livePricingUsed: boolean;
}> {
  await ensurePlatformCreditConfigLoaded();
  const baseSpec = resolveModeModelSpec(mode, tier);
  const [livePrimary, liveFallback] = await Promise.all([
    getLiveOpenRouterModelPricing(baseSpec.primaryModel),
    getLiveOpenRouterModelPricing(baseSpec.fallbackModel),
  ]);

  if (livePrimary || liveFallback) {
    const worstIn = Math.max(livePrimary?.promptUsdPer1M ?? 0, liveFallback?.promptUsdPer1M ?? 0);
    const worstOut = Math.max(livePrimary?.completionUsdPer1M ?? 0, liveFallback?.completionUsdPer1M ?? 0);
    const settledSpec: ModeModelSpec = {
      ...baseSpec,
      estInputUsdPer1M: worstIn > 0 ? worstIn : baseSpec.estInputUsdPer1M,
      estOutputUsdPer1M: worstOut > 0 ? worstOut : baseSpec.estOutputUsdPer1M,
    };
    const reserveSpec: ModeModelSpec = {
      ...settledSpec,
      // Apply 15% volatility headroom on pre-call reserve; never drop below conservative default for built-in slugs
      estInputUsdPer1M: Math.max(
        settledSpec.estInputUsdPer1M * RESERVE_VOLATILITY_BUFFER,
        baseSpec.isCustomOverride ? 0 : baseSpec.estInputUsdPer1M,
      ),
      estOutputUsdPer1M: Math.max(
        settledSpec.estOutputUsdPer1M * RESERVE_VOLATILITY_BUFFER,
        baseSpec.isCustomOverride ? 0 : baseSpec.estOutputUsdPer1M,
      ),
    };
    return { spec: settledSpec, reserveSpec, livePricingUsed: true };
  }

  // Live catalog unavailable: if admin configured a custom model slug, use a high safety reserve floor
  // so we never under-reserve on an expensive model when OpenRouter's models endpoint is unreachable.
  const reserveSpec: ModeModelSpec = baseSpec.isCustomOverride
    ? {
        ...baseSpec,
        estInputUsdPer1M: Math.max(baseSpec.estInputUsdPer1M, UNKNOWN_OVERRIDE_INPUT_USD_PER_1M),
        estOutputUsdPer1M: Math.max(baseSpec.estOutputUsdPer1M, UNKNOWN_OVERRIDE_OUTPUT_USD_PER_1M),
      }
    : {
        ...baseSpec,
        estInputUsdPer1M: baseSpec.estInputUsdPer1M * RESERVE_VOLATILITY_BUFFER,
        estOutputUsdPer1M: baseSpec.estOutputUsdPer1M * RESERVE_VOLATILITY_BUFFER,
      };

  return { spec: baseSpec, reserveSpec, livePricingUsed: false };
}

export function getPublicModeRoutingTable(tier: CreditTierPreference = "balanced") {
  type TextMode = "technical_course" | "general_course" | "tutor_direct" | "tutor_socratic" | "tutor_feynman" | "code_translate" | "quiz_distill";
  const modes: TextMode[] = [
    "technical_course",
    "general_course",
    "tutor_socratic",
    "tutor_feynman",
    "code_translate",
    "quiz_distill",
  ];
  const typicalBudgets: Record<
    TextMode,
    { inTok: number; outTok: number; unitLabel: string }
  > = {
    technical_course: { inTok: 1800, outTok: 3500, unitLabel: "lesson" },
    general_course: { inTok: 1500, outTok: 2800, unitLabel: "lesson" },
    tutor_direct: { inTok: 3000, outTok: 650, unitLabel: "turn" },
    tutor_socratic: { inTok: 3000, outTok: 650, unitLabel: "turn" },
    tutor_feynman: { inTok: 3000, outTok: 650, unitLabel: "turn" },
    code_translate: { inTok: 1200, outTok: 1200, unitLabel: "script" },
    quiz_distill: { inTok: 2000, outTok: 700, unitLabel: "quiz" },
  };
  const markup = getCreditsMarkupMultiplier();
  return modes.map((m) => {
    const spec = resolveModeModelSpec(m, tier);
    const budget = typicalBudgets[m];
    const estUsd =
      ((budget.inTok / 1_000_000) * spec.estInputUsdPer1M +
        (budget.outTok / 1_000_000) * spec.estOutputUsdPer1M) *
      markup;
    return {
      mode: spec.mode,
      label: spec.label,
      model: spec.primaryModel,
      fallbackModel: spec.fallbackModel,
      maxTokensCap: spec.maxTokensCap,
      description: spec.description,
      unitLabel: budget.unitLabel,
      estTypicalCallUsd: Number(estUsd.toFixed(4)),
    };
  });
}

/** Reject empty strings and template placeholder keys (e.g. "placeholder", "sk-dummy", "your-key"). */
export function isConfiguredSecret(raw?: string | null): boolean {
  const v = raw?.trim() || "";
  if (v.length < 6) return false;
  return !/^(placeholder|dummy|changeme|your[_-]?key|sk-dummy|replace[_-]?me|test[_-]?key|todo|none|null|undefined)(?:$|[_\-\s:])/i.test(v);
}

export function isCreditsInferenceConfigured(): boolean {
  return isConfiguredSecret(process.env.OPENROUTER_CREDITS_API_KEY);
}

export function isCreditsTtsEconomyConfigured(): boolean {
  return isConfiguredSecret(process.env.DEEPINFRA_API_KEY) || isConfiguredSecret(process.env.SYNAPSE_TTS_API_KEY);
}

export function isCreditsTtsExpressiveConfigured(): boolean {
  return (
    isConfiguredSecret(process.env.INWORLD_API_KEY) ||
    isConfiguredSecret(process.env.OPENAI_API_KEY) ||
    isConfiguredSecret(process.env.AI_INTEGRATIONS_OPENAI_API_KEY)
  );
}

export function isCreditsRealtimeVoiceConfigured(): boolean {
  // Full-duplex WebRTC session minting currently uses OpenAI Realtime WebRTC (or user BYOC WebRTC peer).
  // Only advertise platform Credits WebRTC when a real OPENAI_API_KEY is configured.
  return isConfiguredSecret(process.env.OPENAI_API_KEY);
}

export interface AudioTtsRateSpec {
  tier: "economy" | "expressive";
  provider: string;
  model: string;
  rawUsdPer1MChars: number;
  label: string;
  description: string;
}

export function resolveAudioTtsRateSpec(tier: "economy" | "expressive" = "economy"): AudioTtsRateSpec {
  const ov = runtimeConfigCache.modelOverrides || {};
  const defaults = getEnvDefaultCreditModels();
  if (tier === "expressive") {
    const model = ov.tts_expressive?.trim() || defaults.tts_expressive;
    const rawRate = Number(process.env.SYNAPSE_TTS_EXPRESSIVE_USD_PER_1M_CHARS || "15.0");
    return {
      tier: "expressive",
      provider: process.env.INWORLD_API_KEY?.trim() ? "inworld" : "openai",
      model,
      rawUsdPer1MChars: Number.isFinite(rawRate) && rawRate > 0 ? rawRate : 15.0,
      label: "Synapse Expressive Voice (Pro)",
      description: "Emotion & tutor style-directed cloud speech for interactive tutoring.",
    };
  }
  const model = ov.tts_economy?.trim() || defaults.tts_economy;
  const rawRate = Number(process.env.SYNAPSE_TTS_ECONOMY_USD_PER_1M_CHARS || "1.05");
  return {
    tier: "economy",
    provider: process.env.SYNAPSE_TTS_API_URL?.trim() ? "custom_cloud" : "deepinfra",
    model,
    rawUsdPer1MChars: Number.isFinite(rawRate) && rawRate > 0 ? rawRate : 1.05,
    label: "Synapse Cloud Voice (Kokoro-82M)",
    description: "Ultra-low-cost neural MP3/Opus streaming (~$0.10/hr retail · iPhone/CarPlay/Tesla ready).",
  };
}

/**
 * Pure, deterministic retail cost math for ANY metered modality (audio TTS, STT,
 * realtime voice, future image cheat-sheets, 3D completion trophies).
 * Guarantees the hard >= 1.35x profit floor and non-zero integer micro-dollars.
 */
export function computeMeteredChargeMicros(params: {
  rawCostUsd: number;
  markup?: number;
  minRetailMicros?: number;
}): { rawCostMicros: number; retailCostMicros: number; effectiveMarkup: number } {
  const requestedMarkup = params.markup ?? getCreditsMarkupMultiplier();
  const effectiveMarkup = Math.min(MAX_MARKUP_CEILING, Math.max(MIN_PROFIT_MARKUP_FLOOR, requestedMarkup));
  const safeRawUsd = Number.isFinite(params.rawCostUsd) && params.rawCostUsd > 0 ? params.rawCostUsd : 0;
  const rawCostMicros = Math.max(10, Math.ceil(safeRawUsd * MICROS_PER_USD));
  const minFloor = params.minRetailMicros ?? 50; // min $0.00005 per metered op
  const retailCostMicros = Math.max(minFloor, Math.ceil(rawCostMicros * effectiveMarkup));
  return { rawCostMicros, retailCostMicros, effectiveMarkup };
}

export function estimateTtsCostMicros(params: {
  charCount: number;
  tier?: "economy" | "expressive";
  markup?: number;
}): {
  charCount: number;
  tier: "economy" | "expressive";
  provider: string;
  model: string;
  rawCostUsd: number;
  rawCostMicros: number;
  retailCostMicros: number;
  retailCostUsd: number;
  effectiveMarkup: number;
} {
  const tier = params.tier || "economy";
  const spec = resolveAudioTtsRateSpec(tier);
  const safeChars = Math.max(0, Math.floor(params.charCount || 0));
  const rawCostUsd = (safeChars / 1_000_000) * spec.rawUsdPer1MChars;
  const { rawCostMicros, retailCostMicros, effectiveMarkup } = computeMeteredChargeMicros({
    rawCostUsd,
    markup: params.markup,
    minRetailMicros: safeChars > 0 ? 50 : 0,
  });
  return {
    charCount: safeChars,
    tier,
    provider: spec.provider,
    model: spec.model,
    rawCostUsd,
    rawCostMicros: safeChars > 0 ? rawCostMicros : 0,
    retailCostMicros: safeChars > 0 ? retailCostMicros : 0,
    retailCostUsd: Number(((safeChars > 0 ? retailCostMicros : 0) / MICROS_PER_USD).toFixed(5)),
    effectiveMarkup,
  };
}

export function getPublicMultimodalRoutingTable() {
  const markup = getCreditsMarkupMultiplier();
  const econ = resolveAudioTtsRateSpec("economy");
  const expr = resolveAudioTtsRateSpec("expressive");
  // Typical 1-hour course narration ≈ 45,000 chars; 1 lesson ≈ 4,000 chars
  const econLesson = estimateTtsCostMicros({ charCount: 4_000, tier: "economy", markup });
  const econHour = estimateTtsCostMicros({ charCount: 45_000, tier: "economy", markup });
  const exprLesson = estimateTtsCostMicros({ charCount: 4_000, tier: "expressive", markup });
  const realtimeMin = computeMeteredChargeMicros({ rawCostUsd: 0.025, markup });
  return [
    {
      modality: "audio_tts" as CreditModality,
      mode: "tts_economy" as CreditInferenceMode,
      label: econ.label,
      model: econ.model,
      provider: econ.provider,
      configured: isCreditsTtsEconomyConfigured(),
      unitLabel: "lesson (~4k chars)",
      estTypicalCallUsd: Number(econLesson.retailCostUsd.toFixed(4)),
      estHourlyUsd: Number(econHour.retailCostUsd.toFixed(4)),
      description: econ.description,
    },
    {
      modality: "audio_tts" as CreditModality,
      mode: "tts_expressive" as CreditInferenceMode,
      label: expr.label,
      model: expr.model,
      provider: expr.provider,
      configured: isCreditsTtsExpressiveConfigured(),
      unitLabel: "lesson (~4k chars)",
      estTypicalCallUsd: Number(exprLesson.retailCostUsd.toFixed(4)),
      estHourlyUsd: Number((exprLesson.retailCostUsd * 11.25).toFixed(4)),
      description: expr.description,
    },
    {
      modality: "audio_realtime" as CreditModality,
      mode: "voice_realtime" as CreditInferenceMode,
      label: "Full-Duplex Live Voice Tutor",
      model: runtimeConfigCache.modelOverrides?.voice_realtime?.trim() || getEnvDefaultCreditModels().voice_realtime,
      provider: "openai_realtime",
      configured: isCreditsRealtimeVoiceConfigured(),
      unitLabel: "minute",
      estTypicalCallUsd: Number((realtimeMin.retailCostMicros / MICROS_PER_USD).toFixed(4)),
      estHourlyUsd: Number(((realtimeMin.retailCostMicros * 60) / MICROS_PER_USD).toFixed(2)),
      description: "Low-latency interactive WebRTC voice tutoring with natural barge-in (requires server OPENAI_API_KEY or BYOC key/peer).",
    },
  ];
}

export function isStripeCheckoutConfigured(): boolean {
  return Boolean(
    process.env.STRIPE_SECRET_KEY?.trim() &&
      process.env.STRIPE_WEBHOOK_SECRET?.trim() &&
      (isCreditsInferenceConfigured() || isCreditsTtsEconomyConfigured()),
  );
}

// ── Sliding-window per-user rate limiter (abuse / infinite-loop circuit breaker) ──
const userCallTimestamps = new Map<string, number[]>();
const MAX_CALLS_PER_MINUTE = 25;
const MAX_CALLS_PER_HOUR = 150;

export function checkAndRecordCreditRateLimit(userId: string, nowMs = Date.now()): { ok: boolean; retryAfterSec?: number } {
  const existing = userCallTimestamps.get(userId) || [];
  const oneHourAgo = nowMs - 3_600_000;
  const recent = existing.filter((t) => t > oneHourAgo);

  const oneMinAgo = nowMs - 60_000;
  const lastMin = recent.filter((t) => t > oneMinAgo);

  if (lastMin.length >= MAX_CALLS_PER_MINUTE) {
    const oldestInMin = lastMin[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldestInMin + 60_000 - nowMs) / 1000));
    userCallTimestamps.set(userId, recent);
    return { ok: false, retryAfterSec };
  }
  if (recent.length >= MAX_CALLS_PER_HOUR) {
    const oldestInHr = recent[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldestInHr + 3_600_000 - nowMs) / 1000));
    userCallTimestamps.set(userId, recent);
    return { ok: false, retryAfterSec };
  }

  recent.push(nowMs);
  userCallTimestamps.set(userId, recent);
  return { ok: true };
}

// ── Cost Math Helpers (pure, unit-tested) ──────────────────────────────────

export function estimatePromptTokens(messages: { role: string; content: string }[]): number {
  const chars = messages.reduce((sum, m) => sum + (m.content?.length || 0) + 16, 0);
  return Math.max(32, Math.ceil(chars / 3.4)); // slightly conservative vs 4 chars/token
}

export function computeReservationMicros(
  promptTokens: number,
  maxOutputTokens: number,
  spec: ModeModelSpec,
  markup = getCreditsMarkupMultiplier(),
): number {
  const rawInputUsd = (promptTokens / 1_000_000) * spec.estInputUsdPer1M;
  const rawOutputUsd = (maxOutputTokens / 1_000_000) * spec.estOutputUsdPer1M;
  const rawMicros = Math.ceil((rawInputUsd + rawOutputUsd) * MICROS_PER_USD);
  // Minimum reserve of $0.001 (1,000 micros) to cover rounding & tiny calls
  return Math.max(1_000, Math.ceil(rawMicros * markup));
}

export function computeRetailChargeMicros(params: {
  upstreamCostUsd?: number | null;
  promptTokens: number;
  completionTokens: number;
  spec: ModeModelSpec;
  markup?: number;
}): { rawCostMicros: number; retailCostMicros: number } {
  const markup = params.markup ?? getCreditsMarkupMultiplier();
  let rawCostMicros: number;
  if (typeof params.upstreamCostUsd === "number" && Number.isFinite(params.upstreamCostUsd) && params.upstreamCostUsd > 0) {
    rawCostMicros = Math.ceil(params.upstreamCostUsd * MICROS_PER_USD);
  } else {
    const rawUsd =
      (params.promptTokens / 1_000_000) * params.spec.estInputUsdPer1M +
      (params.completionTokens / 1_000_000) * params.spec.estOutputUsdPer1M;
    rawCostMicros = Math.max(50, Math.ceil(rawUsd * MICROS_PER_USD));
  }
  const retailCostMicros = Math.max(100, Math.ceil(rawCostMicros * markup)); // min $0.0001 per completed call
  return { rawCostMicros, retailCostMicros };
}

// ── Balance Queries & Atomic Ledger Operations ─────────────────────────────

export interface UserCreditSummary {
  balanceMicros: number;
  balanceUsd: number;
  reservedMicros: number;
  lifetimePurchasedMicros: number;
  lifetimeSpentMicros: number;
  creditTierPreference: CreditTierPreference;
}

export async function getUserCreditSummary(userId: string): Promise<UserCreditSummary> {
  const db = await getDb();
  const res: any = await db.execute(sql`
    SELECT balance_micros, reserved_micros, lifetime_purchased_micros, lifetime_spent_micros, credit_tier_preference
    FROM user_credit_balances
    WHERE user_id = ${userId}
  `);
  const row = (res.rows ?? res)[0];
  if (!row) {
    return {
      balanceMicros: 0,
      balanceUsd: 0,
      reservedMicros: 0,
      lifetimePurchasedMicros: 0,
      lifetimeSpentMicros: 0,
      creditTierPreference: "balanced",
    };
  }
  const balanceMicros = Number(row.balance_micros || 0);
  const tierRaw = String(row.credit_tier_preference || "balanced");
  const creditTierPreference: CreditTierPreference =
    tierRaw === "economy" || tierRaw === "frontier" ? tierRaw : "balanced";
  return {
    balanceMicros,
    balanceUsd: Number((balanceMicros / MICROS_PER_USD).toFixed(4)),
    reservedMicros: Number(row.reserved_micros || 0),
    lifetimePurchasedMicros: Number(row.lifetime_purchased_micros || 0),
    lifetimeSpentMicros: Number(row.lifetime_spent_micros || 0),
    creditTierPreference,
  };
}

export async function setUserCreditTierPreference(
  userId: string,
  tier: CreditTierPreference,
): Promise<UserCreditSummary> {
  const db = await getDb();
  await db.execute(sql`
    INSERT INTO user_credit_balances (user_id, balance_micros, reserved_micros, lifetime_purchased_micros, lifetime_spent_micros, credit_tier_preference, updated_at)
    VALUES (${userId}, 0, 0, 0, 0, ${tier}, CURRENT_TIMESTAMP)
    ON CONFLICT (user_id) DO UPDATE
      SET credit_tier_preference = ${tier},
          updated_at = CURRENT_TIMESTAMP
  `);
  return getUserCreditSummary(userId);
}

export async function getUserCreditTransactions(userId: string, limit = 30) {
  const db = await getDb();
  const clamped = Math.max(1, Math.min(100, limit));
  const res: any = await db.execute(sql`
    SELECT id, kind, amount_micros, balance_after_micros, mode, model_used,
           prompt_tokens, completion_tokens, raw_cost_micros, markup_multiplier,
           description, created_at
    FROM credit_transactions
    WHERE user_id = ${userId}
    ORDER BY created_at DESC, id DESC
    LIMIT ${clamped}
  `);
  const rows = res.rows ?? res ?? [];
  return rows.map((r: any) => ({
    id: Number(r.id),
    kind: String(r.kind),
    amountMicros: Number(r.amount_micros),
    amountUsd: Number((Number(r.amount_micros) / MICROS_PER_USD).toFixed(5)),
    balanceAfterMicros: Number(r.balance_after_micros),
    balanceAfterUsd: Number((Number(r.balance_after_micros) / MICROS_PER_USD).toFixed(4)),
    mode: r.mode || null,
    modelUsed: r.model_used || null,
    promptTokens: r.prompt_tokens != null ? Number(r.prompt_tokens) : null,
    completionTokens: r.completion_tokens != null ? Number(r.completion_tokens) : null,
    description: r.description || null,
    createdAt: r.created_at,
  }));
}

export async function hasUsableCreditBalance(userId?: string | null, minMicros = 1_500): Promise<boolean> {
  if (!userId || !isCreditsInferenceConfigured()) return false;
  try {
    const summary = await getUserCreditSummary(userId);
    return summary.balanceMicros >= minMicros;
  } catch {
    return false;
  }
}

/**
 * Atomically grant credits (from a verified Stripe webhook or admin grant).
 * Strictly idempotent when stripeEventId / stripeSessionId is provided.
 */
export async function grantUserCredits(params: {
  userId: string;
  amountMicros: number;
  kind: "purchase" | "admin_grant" | "refund";
  stripeEventId?: string | null;
  stripeSessionId?: string | null;
  description: string;
  metadata?: Record<string, unknown>;
}): Promise<{ applied: boolean; balanceMicros: number }> {
  if (!Number.isInteger(params.amountMicros) || params.amountMicros <= 0) {
    throw new Error("Credit grant amountMicros must be a positive integer");
  }

  const db = await getDb();
  return db.transaction(async (tx) => {
    // Check idempotency inside transaction
    if (params.stripeEventId) {
      const dup: any = await tx.execute(sql`
        SELECT id FROM credit_transactions WHERE stripe_event_id = ${params.stripeEventId} LIMIT 1
      `);
      if ((dup.rows ?? dup).length > 0) {
        const cur: any = await tx.execute(sql`
          SELECT balance_micros FROM user_credit_balances WHERE user_id = ${params.userId}
        `);
        return { applied: false, balanceMicros: Number((cur.rows ?? cur)[0]?.balance_micros || 0) };
      }
    }
    if (params.stripeSessionId) {
      const dup: any = await tx.execute(sql`
        SELECT id FROM credit_transactions WHERE stripe_session_id = ${params.stripeSessionId} LIMIT 1
      `);
      if ((dup.rows ?? dup).length > 0) {
        const cur: any = await tx.execute(sql`
          SELECT balance_micros FROM user_credit_balances WHERE user_id = ${params.userId}
        `);
        return { applied: false, balanceMicros: Number((cur.rows ?? cur)[0]?.balance_micros || 0) };
      }
    }

    const purchasedDelta = params.kind === "purchase" ? params.amountMicros : 0;
    const upserted: any = await tx.execute(sql`
      INSERT INTO user_credit_balances (user_id, balance_micros, reserved_micros, lifetime_purchased_micros, lifetime_spent_micros, updated_at)
      VALUES (${params.userId}, ${params.amountMicros}, 0, ${purchasedDelta}, 0, CURRENT_TIMESTAMP)
      ON CONFLICT (user_id) DO UPDATE
        SET balance_micros = user_credit_balances.balance_micros + ${params.amountMicros},
            lifetime_purchased_micros = user_credit_balances.lifetime_purchased_micros + ${purchasedDelta},
            updated_at = CURRENT_TIMESTAMP
      RETURNING balance_micros
    `);
    const newBalance = Number((upserted.rows ?? upserted)[0]?.balance_micros || 0);

    await tx.execute(sql`
      INSERT INTO credit_transactions (
        user_id, kind, amount_micros, balance_after_micros, mode,
        stripe_event_id, stripe_session_id, description, metadata
      ) VALUES (
        ${params.userId},
        ${params.kind},
        ${params.amountMicros},
        ${newBalance},
        ${params.kind === "purchase" ? "stripe_pack" : "admin"},
        ${params.stripeEventId || null},
        ${params.stripeSessionId || null},
        ${params.description},
        ${params.metadata ? JSON.stringify(params.metadata) : null}::jsonb
      )
    `);

    return { applied: true, balanceMicros: newBalance };
  });
}

// ── Atomic Reserve / Settle / Release Helpers ──────────────────────────────

async function reserveCreditsAtomic(userId: string, reserveMicros: number): Promise<boolean> {
  const db = await getDb();
  const res: any = await db.execute(sql`
    UPDATE user_credit_balances
    SET balance_micros = balance_micros - ${reserveMicros},
        reserved_micros = reserved_micros + ${reserveMicros},
        updated_at = CURRENT_TIMESTAMP
    WHERE user_id = ${userId}
      AND balance_micros >= ${reserveMicros}
    RETURNING balance_micros
  `);
  return (res.rows ?? res).length > 0;
}

async function releaseReservationAtomic(userId: string, reserveMicros: number): Promise<void> {
  const db = await getDb();
  await db.execute(sql`
    UPDATE user_credit_balances
    SET balance_micros = balance_micros + ${reserveMicros},
        reserved_micros = GREATEST(0, reserved_micros - ${reserveMicros}),
        updated_at = CURRENT_TIMESTAMP
    WHERE user_id = ${userId}
  `);
}

async function settleReservationAtomic(params: {
  userId: string;
  reserveMicros: number;
  actualRetailMicros: number;
  rawCostMicros: number;
  markup: number;
  mode: CreditInferenceMode;
  modelUsed: string;
  promptTokens: number;
  completionTokens: number;
  description: string;
}): Promise<{ chargedMicros: number; balanceAfterMicros: number }> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const curRes: any = await tx.execute(sql`
      SELECT balance_micros, reserved_micros FROM user_credit_balances WHERE user_id = ${params.userId} FOR UPDATE
    `);
    const row = (curRes.rows ?? curRes)[0];
    const currentAvail = Number(row?.balance_micros || 0);

    // If actual cost <= reserved, refund the unused difference; if actual cost > reserved,
    // take any extra only up to available balance (never negative).
    let chargedMicros = params.actualRetailMicros;
    let balanceDelta = params.reserveMicros - params.actualRetailMicros;
    if (balanceDelta < 0) {
      const extraNeeded = -balanceDelta;
      const extraTaken = Math.min(extraNeeded, currentAvail);
      chargedMicros = params.reserveMicros + extraTaken;
      balanceDelta = -extraTaken;
    }

    const updated: any = await tx.execute(sql`
      UPDATE user_credit_balances
      SET balance_micros = balance_micros + ${balanceDelta},
          reserved_micros = GREATEST(0, reserved_micros - ${params.reserveMicros}),
          lifetime_spent_micros = lifetime_spent_micros + ${chargedMicros},
          updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ${params.userId}
      RETURNING balance_micros
    `);
    const balanceAfterMicros = Number((updated.rows ?? updated)[0]?.balance_micros || 0);

    await tx.execute(sql`
      INSERT INTO credit_transactions (
        user_id, kind, amount_micros, balance_after_micros, mode, model_used,
        prompt_tokens, completion_tokens, raw_cost_micros, markup_multiplier, description
      ) VALUES (
        ${params.userId},
        'usage',
        ${-chargedMicros},
        ${balanceAfterMicros},
        ${params.mode},
        ${params.modelUsed},
        ${params.promptTokens},
        ${params.completionTokens},
        ${params.rawCostMicros},
        ${params.markup},
        ${params.description}
      )
    `);

    return { chargedMicros, balanceAfterMicros };
  });
}

// ── OpenRouter Credit-Backed AIProvider ────────────────────────────────────

export interface CreditInferenceResult {
  content: string;
  modelUsed: string;
  promptTokens: number;
  completionTokens: number;
  chargedMicros: number;
  balanceAfterMicros: number;
}

async function callOpenRouterPlatform(
  apiKey: string,
  model: string,
  messages: { role: string; content: string }[],
  options: { temperature?: number; maxTokens: number; responseFormat?: "text" | "json" },
): Promise<{ content: string; modelUsed: string; promptTokens: number; completionTokens: number; upstreamCostUsd: number | null; finishReason: string | null }> {
  const body: Record<string, unknown> = {
    model,
    messages,
    temperature: options.temperature ?? 0.7,
    max_tokens: options.maxTokens,
    usage: { include: true },
  };
  if (options.responseFormat === "json") {
    body.response_format = { type: "json_object" };
    // Prevent mandatory/default reasoning models (e.g. Gemini 3.8 Flash / Gemini 4 Neon / DeepSeek V4)
    // from burning most of max_tokens on internal thinking and truncating structured JSON mid-string.
    const cached = getCachedOpenRouterPricing(model);
    const likelyReasoning =
      cached?.supportsReasoning ||
      cached?.reasoningMandatory ||
      /gemini-(3\.[5-9]|4-)|deepseek-v4|gpt-5/i.test(model);
    if (likelyReasoning) {
      body.reasoning = { effort: "low" };
    }
  }

  const resp = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": process.env.APP_URL || "https://synapsejourney.org",
      "X-Title": "SynapseJourney Prepaid Credits",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  });

  if (!resp.ok) {
    const errText = (await resp.text().catch(() => "")).slice(0, 500);
    if (resp.status === 402 || /openrouter_credits|requires more credits/i.test(errText)) {
      const err: any = new Error(
        `PLATFORM_CREDITS_UPSTREAM_EXHAUSTED: Platform OpenRouter credit balance is depleted (${errText.slice(0, 220)}). Top up OpenRouter credits on the platform account or connect a BYOC/BYOS provider in Settings.`,
      );
      err.status = 402;
      err.isUpstreamCreditsExhausted = true;
      throw err;
    }
    const err: any = new Error(`OpenRouter error (${resp.status}): ${errText}`);
    err.status = resp.status;
    throw err;
  }

  const data: any = await resp.json();
  const choice = data?.choices?.[0];
  const content = String(choice?.message?.content || "");
  const finishReason = typeof choice?.finish_reason === "string" ? choice.finish_reason : null;
  const usage = data?.usage || {};
  const promptTokens = Number(usage.prompt_tokens || estimatePromptTokens(messages));
  const completionTokens = Number(usage.completion_tokens || Math.ceil(content.length / 4));
  const upstreamCostUsd =
    typeof usage.cost === "number" && Number.isFinite(usage.cost) ? usage.cost : null;
  const modelUsed = String(data?.model || model);

  if (finishReason === "length" && options.responseFormat === "json") {
    console.warn(
      `[Credits Router] Model ${modelUsed} hit max_tokens (${options.maxTokens}) while emitting JSON (completion_tokens=${completionTokens}, content_len=${content.length}).`,
    );
  }

  return { content, modelUsed, promptTokens, completionTokens, upstreamCostUsd, finishReason };
}

export async function executeCreditBackedChat(params: {
  userId: string;
  mode: CreditInferenceMode;
  messages: { role: string; content: string }[];
  options?: ChatOptions;
  description?: string;
}): Promise<CreditInferenceResult> {
  const apiKey = process.env.OPENROUTER_CREDITS_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("CREDITS_NOT_CONFIGURED: Platform prepaid credit inference is not enabled yet.");
  }

  const rl = checkAndRecordCreditRateLimit(params.userId);
  if (!rl.ok) {
    throw new Error(`CREDITS_RATE_LIMITED: Too many requests. Please retry in ${rl.retryAfterSec}s.`);
  }

  const summary = await getUserCreditSummary(params.userId);
  const { spec, reserveSpec } = await resolveLiveDynamicModeSpec(params.mode, summary.creditTierPreference);
  const markup = getCreditsMarkupMultiplier();
  const maxSingleCallRawUsd = getMaxSingleCallRawUsd();
  const cappedMaxTokens = Math.min(params.options?.maxTokens || spec.maxTokensCap, spec.maxTokensCap);
  const estPromptTok = estimatePromptTokens(params.messages);

  // Single-call raw cost circuit breaker: blocks sudden upstream price spikes before spending a cent
  const worstCaseRawUsd =
    (estPromptTok / 1_000_000) * reserveSpec.estInputUsdPer1M +
    (cappedMaxTokens / 1_000_000) * reserveSpec.estOutputUsdPer1M;
  if (worstCaseRawUsd > maxSingleCallRawUsd) {
    console.error(
      `[Credits Regulator] Circuit breaker tripped for mode=${params.mode} model=${spec.primaryModel}: worstCaseRawUsd=$${worstCaseRawUsd.toFixed(4)} > cap=$${maxSingleCallRawUsd.toFixed(2)}`,
    );
    throw new Error(
      `CREDITS_PRICE_GUARD: Estimated upstream cost for ${spec.primaryModel} ($${worstCaseRawUsd.toFixed(3)}) exceeds the platform safety cap ($${maxSingleCallRawUsd.toFixed(2)}). Please try again or switch model tier.`,
    );
  }

  const reserveMicros = computeReservationMicros(estPromptTok, cappedMaxTokens, reserveSpec, markup);

  const reserved = await reserveCreditsAtomic(params.userId, reserveMicros);
  if (!reserved) {
    throw new Error(
      `INSUFFICIENT_CREDITS: Need at least $${(reserveMicros / MICROS_PER_USD).toFixed(4)} in prepaid credits (balance: $${(summary.balanceMicros / MICROS_PER_USD).toFixed(4)}). Top up in Settings or connect your own free/BYOC key.`,
    );
  }

  let result: {
    content: string;
    modelUsed: string;
    promptTokens: number;
    completionTokens: number;
    upstreamCostUsd: number | null;
    finishReason: string | null;
  };
  try {
    try {
      result = await callOpenRouterPlatform(apiKey, spec.primaryModel, params.messages, {
        temperature: params.options?.temperature,
        maxTokens: cappedMaxTokens,
        responseFormat: params.options?.responseFormat,
      });
    } catch (primaryErr: any) {
      // Automatic fallback if primary slug is unavailable/404/400-invalid-model/502/503/429 on OpenRouter
      const status = primaryErr?.status;
      const isInvalidModel400 =
        status === 400 && /not a valid model|no endpoints found|model/i.test(String(primaryErr?.message || ""));
      if (
        !primaryErr?.isUpstreamCreditsExhausted &&
        spec.fallbackModel &&
        spec.fallbackModel !== spec.primaryModel &&
        (status === 404 || status === 502 || status === 503 || status === 429 || isInvalidModel400)
      ) {
        console.warn(
          `[Credits Router] Primary model ${spec.primaryModel} returned HTTP ${status}; falling back to ${spec.fallbackModel}`,
        );
        result = await callOpenRouterPlatform(apiKey, spec.fallbackModel, params.messages, {
          temperature: params.options?.temperature,
          maxTokens: cappedMaxTokens,
          responseFormat: params.options?.responseFormat,
        });
      } else {
        throw primaryErr;
      }
    }
  } catch (err) {
    // Upstream failure -> 100% refund of reserved credits
    await releaseReservationAtomic(params.userId, reserveMicros).catch((re) =>
      console.error("[Credits Router] Failed to release reservation:", re),
    );
    throw err;
  }

  const { rawCostMicros, retailCostMicros } = computeRetailChargeMicros({
    upstreamCostUsd: result.upstreamCostUsd,
    promptTokens: result.promptTokens,
    completionTokens: result.completionTokens,
    spec,
    markup,
  });

  if (retailCostMicros > reserveMicros) {
    console.warn(
      `[Credits Regulator] Actual retail cost (${retailCostMicros} micros) exceeded reserve (${reserveMicros} micros) for model=${result.modelUsed}; settling remainder from user balance.`,
    );
  }

  const settled = await settleReservationAtomic({
    userId: params.userId,
    reserveMicros,
    actualRetailMicros: retailCostMicros,
    rawCostMicros,
    markup,
    mode: params.mode,
    modelUsed: result.modelUsed,
    promptTokens: result.promptTokens,
    completionTokens: result.completionTokens,
    description: params.description || spec.label,
  });

  return {
    content: result.content,
    modelUsed: result.modelUsed,
    promptTokens: result.promptTokens,
    completionTokens: result.completionTokens,
    chargedMicros: settled.chargedMicros,
    balanceAfterMicros: settled.balanceAfterMicros,
  };
}

/**
 * Generic, modality-agnostic credit-backed execution primitive.
 * Works identically for Audio TTS, STT, Full-Duplex Realtime Voice, and future
 * visual Cheat Sheets / 3D Trophies — atomic Reserve -> Execute -> Settle/Refund
 * with the live profit-margin regulator and single-call circuit breaker.
 */
export async function executeMeteredCreditAction<T>(params: {
  userId: string;
  modality: CreditModality;
  mode: CreditInferenceMode;
  modelUsed: string;
  estimatedRawUsd: number;
  description: string;
  skipRateLimit?: boolean;
  run: () => Promise<{
    result: T;
    actualRawUsd?: number;
    promptUnits?: number;
    outputUnits?: number;
  }>;
}): Promise<{
  result: T;
  chargedMicros: number;
  rawCostMicros: number;
  balanceAfterMicros: number;
}> {
  await ensurePlatformCreditConfigLoaded();

  if (!params.skipRateLimit) {
    const rl = checkAndRecordCreditRateLimit(params.userId);
    if (!rl.ok) {
      throw new Error(`CREDITS_RATE_LIMITED: Too many requests. Please retry in ${rl.retryAfterSec}s.`);
    }
  }

  const markup = getCreditsMarkupMultiplier();
  const maxSingleCallRawUsd = getMaxSingleCallRawUsd();
  const reserveRawUsd = Math.max(0.00001, params.estimatedRawUsd * RESERVE_VOLATILITY_BUFFER);

  if (reserveRawUsd > maxSingleCallRawUsd) {
    throw new Error(
      `CREDITS_PRICE_GUARD: Estimated upstream ${params.modality} cost ($${reserveRawUsd.toFixed(4)}) exceeds platform safety cap ($${maxSingleCallRawUsd.toFixed(2)}).`,
    );
  }

  const reserveCalc = computeMeteredChargeMicros({ rawCostUsd: reserveRawUsd, markup });
  const reserveMicros = reserveCalc.retailCostMicros;
  const reserved = await reserveCreditsAtomic(params.userId, reserveMicros);
  if (!reserved) {
    const summary = await getUserCreditSummary(params.userId);
    throw new Error(
      `INSUFFICIENT_CREDITS: Need at least $${(reserveMicros / MICROS_PER_USD).toFixed(4)} in prepaid credits (balance: $${(summary.balanceMicros / MICROS_PER_USD).toFixed(4)}). Top up in Settings or use a free/BYOC voice.`,
    );
  }

  let execOutcome: {
    result: T;
    actualRawUsd?: number;
    promptUnits?: number;
    outputUnits?: number;
  };
  try {
    execOutcome = await params.run();
  } catch (err) {
    await releaseReservationAtomic(params.userId, reserveMicros).catch((re) =>
      console.error(`[Credits:${params.modality}] Failed to release reservation:`, re),
    );
    throw err;
  }

  const finalRawUsd =
    typeof execOutcome.actualRawUsd === "number" && Number.isFinite(execOutcome.actualRawUsd) && execOutcome.actualRawUsd >= 0
      ? execOutcome.actualRawUsd
      : params.estimatedRawUsd;
  const finalCharge = computeMeteredChargeMicros({ rawCostUsd: finalRawUsd, markup });

  const settled = await settleReservationAtomic({
    userId: params.userId,
    reserveMicros,
    actualRetailMicros: finalCharge.retailCostMicros,
    rawCostMicros: finalCharge.rawCostMicros,
    markup: finalCharge.effectiveMarkup,
    mode: params.mode,
    modelUsed: params.modelUsed,
    promptTokens: Math.max(0, Math.round(execOutcome.promptUnits || 0)),
    completionTokens: Math.max(0, Math.round(execOutcome.outputUnits || 0)),
    description: params.description,
  });

  return {
    result: execOutcome.result,
    chargedMicros: settled.chargedMicros,
    rawCostMicros: finalCharge.rawCostMicros,
    balanceAfterMicros: settled.balanceAfterMicros,
  };
}

/**
 * AIProvider adapter backed by Prepaid Credits so existing routes (chat, code translation,
 * course generation) can invoke it transparently with full provenance reporting.
 */
export class PrepaidCreditsProvider implements AIProvider {
  name = "synapse_credits";
  lastModelUsed: string | null = null;
  lastChargedMicros: number = 0;

  constructor(
    private userId: string,
    private mode: CreditInferenceMode,
    private description?: string,
  ) {}

  isConfigured(): boolean {
    return isCreditsInferenceConfigured();
  }

  async chat(messages: { role: string; content: string }[], options?: ChatOptions): Promise<string> {
    const res = await executeCreditBackedChat({
      userId: this.userId,
      mode: this.mode,
      messages,
      options,
      description: this.description,
    });
    this.lastModelUsed = res.modelUsed;
    this.lastChargedMicros = res.chargedMicros;
    return res.content;
  }
}

// ── Stripe Webhook Signature Verification (zero external SDK dependency) ───

export function verifyStripeWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  webhookSecret: string,
  toleranceSeconds = 300,
  nowSec = Math.floor(Date.now() / 1000),
): { valid: boolean; reason?: string } {
  if (!signatureHeader || !webhookSecret) {
    return { valid: false, reason: "Missing signature header or webhook secret" };
  }

  const parts = signatureHeader.split(",").map((p) => p.trim());
  let timestampStr = "";
  const v1Sigs: string[] = [];
  for (const p of parts) {
    const eq = p.indexOf("=");
    if (eq <= 0) continue;
    const k = p.slice(0, eq);
    const v = p.slice(eq + 1);
    if (k === "t") timestampStr = v;
    if (k === "v1") v1Sigs.push(v);
  }

  const ts = Number(timestampStr);
  if (!Number.isFinite(ts) || v1Sigs.length === 0) {
    return { valid: false, reason: "Malformed stripe-signature header" };
  }
  if (Math.abs(nowSec - ts) > toleranceSeconds) {
    return { valid: false, reason: "Stripe webhook timestamp outside replay tolerance" };
  }

  const payloadStr = Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : rawBody;
  const signedPayload = `${timestampStr}.${payloadStr}`;
  const expectedHex = createHmac("sha256", webhookSecret).update(signedPayload, "utf8").digest("hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");

  for (const sigHex of v1Sigs) {
    if (!/^[0-9a-fA-F]{64}$/.test(sigHex)) continue;
    const candidateBuf = Buffer.from(sigHex, "hex");
    if (candidateBuf.length === expectedBuf.length && timingSafeEqual(candidateBuf, expectedBuf)) {
      return { valid: true };
    }
  }
  return { valid: false, reason: "Signature mismatch" };
}

/**
 * Create a Stripe Checkout Session via Stripe's HTTPS API (server-side price allowlist only).
 */
export async function createStripeCreditCheckoutSession(params: {
  userId: string;
  userEmail?: string | null;
  pack: CreditPack;
  successUrl: string;
  cancelUrl: string;
}): Promise<{ sessionId: string; checkoutUrl: string }> {
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
  if (!secretKey) {
    throw new Error("Stripe checkout is not configured on this server yet.");
  }

  const form = new URLSearchParams();
  form.set("mode", "payment");
  form.set("success_url", params.successUrl);
  form.set("cancel_url", params.cancelUrl);
  form.set("client_reference_id", params.userId);
  if (params.userEmail) {
    form.set("customer_email", params.userEmail);
  }
  form.set("line_items[0][quantity]", "1");
  form.set("line_items[0][price_data][currency]", "usd");
  form.set("line_items[0][price_data][unit_amount]", String(params.pack.priceCents));
  form.set("line_items[0][price_data][product_data][name]", `SynapseJourney Prepaid Credits — ${params.pack.name}`);
  form.set(
    "line_items[0][price_data][product_data][description]",
    `$${(params.pack.priceCents / 100).toFixed(2)} non-expiring unified prepaid credits (course generation, Socratic/Feynman tutor, neural roadtrip audio, live voice tutoring & future modalities).`,
  );
  form.set("metadata[userId]", params.userId);
  form.set("metadata[packId]", params.pack.id);
  form.set("metadata[creditMicros]", String(params.pack.creditMicros));

  const resp = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
    signal: AbortSignal.timeout(20_000),
  });

  if (!resp.ok) {
    const errText = (await resp.text().catch(() => "")).slice(0, 300);
    throw new Error(`Stripe Checkout creation failed (HTTP ${resp.status}): ${errText}`);
  }

  const session: any = await resp.json();
  if (!session?.id || !session?.url) {
    throw new Error("Stripe returned an incomplete checkout session.");
  }
  return { sessionId: String(session.id), checkoutUrl: String(session.url) };
}
