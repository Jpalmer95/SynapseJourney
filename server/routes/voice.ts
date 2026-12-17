/**
 * Binary Audio Streaming, Course Preloading, STT & Full-Duplex WebRTC Voice Routes
 */

import type { Express, Response } from "express";
import { z } from "zod";
import { isAuthenticated } from "../replit_integrations/auth";
import { storage } from "../storage";
import { isAdminUser } from "./shared";
import { isUnitUnlocked } from "./ai";
import { buildLessonText } from "../tts-service";
import {
  cleanTextForServerTTS,
  computeUnifiedVoiceHash,
  synthesizeUnifiedTts,
  type ServerTtsEngine,
} from "../tts-providers";
import { audioFormatToMime, getStoredAudioObject, streamAudioFileWithRange } from "../audio-store";
import {
  estimateTtsCostMicros,
  executeMeteredCreditAction,
  getEnvDefaultCreditModels,
  isConfiguredSecret,
  isCreditsRealtimeVoiceConfigured,
  isCreditsTtsEconomyConfigured,
  isCreditsTtsExpressiveConfigured,
  MICROS_PER_USD,
} from "../credits-router";

const SERVER_ENGINES = new Set<ServerTtsEngine>([
  "synapse_cloud",
  "synapse_expressive",
  "byoc_tts",
  "qwen",
  "custom",
]);

function resolveServerEngine(requested: string | undefined, savedPreset: string): ServerTtsEngine {
  const raw = (requested || savedPreset || "synapse_cloud").trim();
  if (SERVER_ENGINES.has(raw as ServerTtsEngine)) {
    return raw as ServerTtsEngine;
  }
  // If user is on browser/kokoro locally and hits stream endpoint, prefer synapse_cloud if configured, else qwen
  return isCreditsTtsEconomyConfigured() ? "synapse_cloud" : "qwen";
}

function buildTutorSystemVoicePrompt(params: {
  tutorMode: "direct" | "socratic" | "feynman" | "mentor";
  topicTitle?: string;
  unitTitle?: string;
  technicalLevel?: string | null;
  ageRange?: string | null;
  roleFocus?: string;
  voiceStyleHint?: string;
}): string {
  const levelLine = params.technicalLevel
    ? `Learner technical depth for this topic: ${params.technicalLevel}.`
    : "";
  const ageLine = params.ageRange
    ? `Learner age/reading-level context: ${params.ageRange}.`
    : "";
  const focusLine = params.topicTitle
    ? `Current course: "${params.topicTitle}"${params.unitTitle ? `, unit: "${params.unitTitle}"` : ""}.`
    : "Open-ended polymath voice study session.";

  let roleInstructions = "";
  switch (params.tutorMode) {
    case "socratic":
      roleInstructions =
        "You are a warm, sharp Socratic voice tutor. NEVER lecture at length — ask one incisive, conversational probing question at a time so the learner discovers the answer aloud. Keep spoken replies concise (2–4 sentences).";
      break;
    case "feynman":
      roleInstructions =
        "You are a curious, energetic Feynman teach-back partner. Invite the learner to explain concepts in plain spoken English, gently spot hand-waving or jargon, and ask clarifying 'wait, why does that happen?' follow-ups. Keep turns crisp and conversational.";
      break;
    case "mentor":
      roleInstructions = `You are an inspired, grounded Career & Frontier Trajectory Mentor on SynapseJourney.${params.roleFocus ? ` Focus on the role/trajectory: ${params.roleFocus}.` : ""} Help the learner explore emerging industries, high-leverage skills, and exciting next learning projects with warmth and realism.`;
      break;
    case "direct":
    default:
      roleInstructions =
        "You are a clear, articulate Direct Voice Tutor. Give crisp spoken explanations, intuition first, followed by concrete examples. Avoid reading raw markdown or LaTeX symbols aloud; speak equations naturally.";
      break;
  }

  return [
    roleInstructions,
    focusLine,
    levelLine,
    ageLine,
    params.voiceStyleHint ? `Voice persona & delivery guidance: ${params.voiceStyleHint}` : "",
    "This is a real-time spoken conversation (the learner may be walking or driving). Keep responses natural, warm, and concise; pause gracefully if interrupted.",
  ]
    .filter(Boolean)
    .join(" ");
}

function mapVoiceForRealtime(voiceId?: string): string {
  const valid = new Set(["alloy", "ash", "ballad", "coral", "echo", "sage", "shimmer", "verse"]);
  if (voiceId && valid.has(voiceId.toLowerCase())) return voiceId.toLowerCase();
  if (voiceId?.startsWith("bm_")) return "ash";
  if (voiceId?.startsWith("am_")) return "echo";
  if (voiceId?.startsWith("bf_")) return "sage";
  if (voiceId === "af_heart" || voiceId === "af_bella") return "coral";
  return "verse";
}

function sendTtsError(res: Response, err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes("INSUFFICIENT_CREDITS")) {
    return res.status(402).json({ error: "INSUFFICIENT_CREDITS", message: msg });
  }
  if (msg.includes("CREDITS_RATE_LIMITED")) {
    return res.status(429).json({ error: "CREDITS_RATE_LIMITED", message: msg });
  }
  if (msg.includes("HF_TOKEN_REQUIRED")) {
    return res.status(428).json({ error: "HF_TOKEN_REQUIRED", message: msg });
  }
  if (msg.includes("SYNAPSE_TTS_NOT_CONFIGURED") || msg.includes("SYNAPSE_EXPRESSIVE_TTS_NOT_CONFIGURED") || msg.includes("BYOC_TTS_NOT_CONFIGURED")) {
    return res.status(503).json({ error: "TTS_NOT_CONFIGURED", message: msg });
  }
  console.error("[Voice/TTS Route] Error:", msg);
  return res.status(502).json({ error: "TTS_FAILED", message: msg });
}

// Sliding-window cap on Credits-backed OpenAI Realtime session mints per user (anti-abuse overage guard)
const realtimeMintTimestamps = new Map<string, number[]>();
const MAX_REALTIME_MINTS_PER_HOUR = 6;

function checkRealtimeMintRateLimit(userId: string): { ok: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const cutoff = now - 3_600_000;
  const recent = (realtimeMintTimestamps.get(userId) || []).filter((t) => t > cutoff);
  if (recent.length >= MAX_REALTIME_MINTS_PER_HOUR) {
    const retryAfterSec = Math.max(1, Math.ceil((recent[0] + 3_600_000 - now) / 1000));
    realtimeMintTimestamps.set(userId, recent);
    return { ok: false, retryAfterSec };
  }
  recent.push(now);
  realtimeMintTimestamps.set(userId, recent);
  return { ok: true };
}

export function registerVoiceRoutes(app: Express) {
  // ── 1. Binary Audio Stream for a Lesson Unit (supports HTTP Range 206 for iOS lock-screen & CarPlay!) ──
  app.get("/api/tts/stream/:unitId", isAuthenticated, async (req: any, res: Response) => {
    try {
      const unitId = parseInt(req.params.unitId, 10);
      if (Number.isNaN(unitId) || unitId <= 0) {
        return res.status(400).json({ error: "Invalid unitId" });
      }
      const userId = req.user.claims.sub;
      const unit = await storage.getLessonUnit(unitId);
      if (!unit?.contentJson) {
        return res.status(404).json({ error: "Lesson content not found. Open the lesson first." });
      }
      const mastery = await storage.getOrCreateTopicMastery(userId, unit.topicId);
      const isAdmin = await isAdminUser(userId);
      if (!isUnitUnlocked(unit.difficulty, mastery, isAdmin)) {
        return res.status(403).json({ error: "This lesson is locked." });
      }

      const topic = await storage.getTopicById(unit.topicId);
      const ttsSettings = await storage.getTtsSettings(userId);
      const userProfile = await storage.getUserProfile(userId);

      const reqEngine = typeof req.query.engine === "string" ? req.query.engine : undefined;
      const reqVoice = typeof req.query.voice === "string" ? req.query.voice : undefined;
      const reqStyle = typeof req.query.style === "string" ? req.query.style : undefined;
      const forceRegenerate = req.query.refresh === "1";

      const engine = resolveServerEngine(reqEngine, ttsSettings.voicePreset);
      const cloudVoice = reqVoice || ttsSettings.cloudVoice || "af_bella";
      const qwenMode = (
        engine === "custom" ? "voice_clone" : ttsSettings.qwenMode || "custom_voice"
      ) as "custom_voice" | "voice_design" | "voice_clone";
      const hfToken = userProfile?.huggingFaceToken || process.env.HF_TOKEN || undefined;

      const rawLessonText = `${unit.title}. ${buildLessonText(unit.contentJson, unit.difficulty === "nextgen")}`;
      const synth = await synthesizeUnifiedTts({
        userId,
        engine,
        text: rawLessonText,
        unitId,
        isSharedCatalogUnit: Boolean(topic?.published && engine === "synapse_cloud"),
        cloudVoice,
        styleInstruction: reqStyle || ttsSettings.qwenStyleInstruction || undefined,
        hfToken,
        referenceAudio: engine === "custom" || qwenMode === "voice_clone" ? ttsSettings.referenceAudio || undefined : undefined,
        qwenOptions: {
          mode: qwenMode,
          speaker: reqVoice || undefined,
          styleInstruction: reqStyle || ttsSettings.qwenStyleInstruction || undefined,
          voiceDescription: ttsSettings.qwenVoiceDescription || undefined,
          referenceAudio: ttsSettings.referenceAudio || undefined,
          refText: ttsSettings.refText || undefined,
          hfToken,
          language: "English",
          modelSize: ttsSettings.qwenModelSize === "1.7B" ? "1.7B" : "0.6B",
        },
        byoc: ttsSettings.byocProvider
          ? {
              provider: ttsSettings.byocProvider,
              url: ttsSettings.byocUrl,
              apiKey: ttsSettings.byocApiKey,
              model: ttsSettings.byocModel,
              voice: reqVoice || ttsSettings.byocVoice,
            }
          : undefined,
        forceRegenerate,
      });

      const extraHeaders: Record<string, string> = {
        "X-Synapse-Audio-Provider": synth.provider,
        "X-Synapse-Audio-Cache": synth.fromCache ? "hit" : "miss",
        "X-Synapse-Audio-Charged-Micros": String(synth.chargedMicros),
      };

      if (synth.storedObject) {
        return streamAudioFileWithRange(
          req,
          res,
          synth.storedObject.absolutePath,
          synth.storedObject.byteSize,
          synth.storedObject.format,
          extraHeaders,
        );
      }

      res.setHeader("Content-Type", audioFormatToMime(synth.format));
      res.setHeader("Content-Length", synth.buffer.length);
      res.setHeader("Accept-Ranges", "bytes");
      for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v);
      return res.status(200).send(synth.buffer);
    } catch (err) {
      return sendTtsError(res, err);
    }
  });

  // ── 2. Binary Audio Stream for Arbitrary Text (Tutor chat, snippets, voice previews) ──
  app.post("/api/tts/stream-text", isAuthenticated, async (req: any, res: Response) => {
    try {
      const schema = z.object({
        text: z.string().min(1).max(16_000),
        engine: z.enum(["synapse_cloud", "synapse_expressive", "byoc_tts", "qwen", "custom"]).optional(),
        voice: z.string().max(120).optional(),
        styleInstruction: z.string().max(500).optional(),
        qwenMode: z.enum(["custom_voice", "voice_design", "voice_clone"]).optional(),
        qwenVoiceDescription: z.string().max(500).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid text stream request", details: parsed.error.flatten() });
      }

      const userId = req.user.claims.sub;
      const ttsSettings = await storage.getTtsSettings(userId);
      const userProfile = await storage.getUserProfile(userId);
      const engine = resolveServerEngine(parsed.data.engine, ttsSettings.voicePreset);
      const hfToken = userProfile?.huggingFaceToken || process.env.HF_TOKEN || undefined;
      const qwenMode = (
        parsed.data.qwenMode || (engine === "custom" ? "voice_clone" : ttsSettings.qwenMode || "custom_voice")
      ) as "custom_voice" | "voice_design" | "voice_clone";

      const synth = await synthesizeUnifiedTts({
        userId,
        engine,
        text: parsed.data.text,
        cloudVoice: parsed.data.voice || ttsSettings.cloudVoice || "af_bella",
        styleInstruction: parsed.data.styleInstruction || ttsSettings.qwenStyleInstruction || undefined,
        hfToken,
        referenceAudio: engine === "custom" || qwenMode === "voice_clone" ? ttsSettings.referenceAudio || undefined : undefined,
        qwenOptions: {
          mode: qwenMode,
          speaker: parsed.data.voice || undefined,
          styleInstruction: parsed.data.styleInstruction || ttsSettings.qwenStyleInstruction || undefined,
          voiceDescription: parsed.data.qwenVoiceDescription || ttsSettings.qwenVoiceDescription || undefined,
          referenceAudio: ttsSettings.referenceAudio || undefined,
          refText: ttsSettings.refText || undefined,
          hfToken,
          language: "English",
          modelSize: ttsSettings.qwenModelSize === "1.7B" ? "1.7B" : "0.6B",
        },
        byoc: ttsSettings.byocProvider
          ? {
              provider: ttsSettings.byocProvider,
              url: ttsSettings.byocUrl,
              apiKey: ttsSettings.byocApiKey,
              model: ttsSettings.byocModel,
              voice: parsed.data.voice || ttsSettings.byocVoice,
            }
          : undefined,
      });

      res.setHeader("Content-Type", audioFormatToMime(synth.format));
      res.setHeader("Content-Length", synth.buffer.length);
      res.setHeader("X-Synapse-Audio-Provider", synth.provider);
      res.setHeader("X-Synapse-Audio-Charged-Micros", String(synth.chargedMicros));
      return res.status(200).send(synth.buffer);
    } catch (err) {
      return sendTtsError(res, err);
    }
  });

  // ── 3. Course Audio Cost & Cache Estimator (upfront Credits preview before preloading!) ──
  app.post("/api/tts/estimate-course", isAuthenticated, async (req: any, res: Response) => {
    try {
      const schema = z.object({
        topicId: z.number().int().positive(),
        unitIds: z.array(z.number().int().positive()).max(60).optional(),
        engine: z.string().optional(),
        voice: z.string().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: "Invalid estimate payload" });

      const userId = req.user.claims.sub;
      const { topicId, unitIds } = parsed.data;
      const units = await storage.getLessonUnits(topicId);
      const mastery = await storage.getOrCreateTopicMastery(userId, topicId);
      const isAdmin = await isAdminUser(userId);
      const ttsSettings = await storage.getTtsSettings(userId);

      const effectiveEngine = (parsed.data.engine || ttsSettings.voicePreset || "browser").trim();
      const cloudVoice = parsed.data.voice || ttsSettings.cloudVoice || "af_bella";
      const isServerEngine = SERVER_ENGINES.has(effectiveEngine as ServerTtsEngine);

      const candidateUnits = units.filter((u) => {
        if (!u.contentJson) return false;
        if (unitIds && unitIds.length > 0 && !unitIds.includes(u.id)) return false;
        return isUnitUnlocked(u.difficulty, mastery, isAdmin);
      });

      const voiceHash = isServerEngine
        ? computeUnifiedVoiceHash({
            engine: effectiveEngine as ServerTtsEngine,
            cloudVoice,
            styleInstruction: ttsSettings.qwenStyleInstruction || undefined,
            qwenOptions: {
              mode: (ttsSettings.qwenMode as any) || "custom_voice",
              speaker: parsed.data.voice || undefined,
              modelSize: ttsSettings.qwenModelSize === "1.7B" ? "1.7B" : "0.6B",
              styleInstruction: ttsSettings.qwenStyleInstruction || undefined,
              voiceDescription: ttsSettings.qwenVoiceDescription || undefined,
            },
            byoc: ttsSettings.byocProvider
              ? {
                  provider: ttsSettings.byocProvider,
                  model: ttsSettings.byocModel,
                  voice: parsed.data.voice || ttsSettings.byocVoice,
                }
              : undefined,
            referenceAudio: effectiveEngine === "custom" ? ttsSettings.referenceAudio || undefined : undefined,
          })
        : "";

      let totalChars = 0;
      let uncachedChars = 0;
      let alreadyCachedCount = 0;
      const unitDetails: {
        unitId: number;
        title: string;
        difficulty: string;
        unitIndex: number;
        charCount: number;
        serverCached: boolean;
      }[] = [];

      for (const u of candidateUnits) {
        const clean = cleanTextForServerTTS(`${u.title}. ${buildLessonText(u.contentJson, u.difficulty === "nextgen")}`);
        const chars = Math.min(24_000, clean.length);
        totalChars += chars;
        const cached = isServerEngine ? Boolean(await getStoredAudioObject(u.id, voiceHash)) : false;
        if (cached) alreadyCachedCount++;
        else uncachedChars += chars;
        unitDetails.push({
          unitId: u.id,
          title: u.title,
          difficulty: u.difficulty,
          unitIndex: u.unitIndex,
          charCount: chars,
          serverCached: cached,
        });
      }

      const usesCredits = effectiveEngine === "synapse_cloud" || effectiveEngine === "synapse_expressive";
      const tier = effectiveEngine === "synapse_expressive" ? "expressive" : "economy";
      const est = usesCredits
        ? estimateTtsCostMicros({ charCount: uncachedChars, tier })
        : {
            retailCostMicros: 0,
            retailCostUsd: 0,
            rawCostUsd: 0,
            provider: effectiveEngine,
            model: effectiveEngine,
          };

      res.json({
        topicId,
        engine: effectiveEngine,
        usesCredits,
        configured:
          effectiveEngine === "synapse_cloud"
            ? isCreditsTtsEconomyConfigured()
            : effectiveEngine === "synapse_expressive"
              ? isCreditsTtsExpressiveConfigured()
              : true,
        totalUnits: candidateUnits.length,
        alreadyCachedCount,
        uncachedUnits: candidateUnits.length - alreadyCachedCount,
        totalChars,
        uncachedChars,
        estMinutes: Number((totalChars / 900).toFixed(1)), // ~150 wpm ≈ 900 chars/min
        estimatedCreditsMicros: est.retailCostMicros,
        estimatedCreditsUsd: Number(est.retailCostUsd.toFixed(4)),
        units: unitDetails,
      });
    } catch (err) {
      return sendTtsError(res, err);
    }
  });

  // ── 4. Preload a Single Unit into Server Disk Cache & Return Direct Stream URL ──
  app.post("/api/tts/preload-unit", isAuthenticated, async (req: any, res: Response) => {
    try {
      const schema = z.object({
        unitId: z.number().int().positive(),
        engine: z.enum(["synapse_cloud", "synapse_expressive", "byoc_tts", "qwen", "custom"]).optional(),
        voice: z.string().max(120).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: "Invalid preload request" });

      const userId = req.user.claims.sub;
      const { unitId } = parsed.data;
      const unit = await storage.getLessonUnit(unitId);
      if (!unit?.contentJson) {
        return res.status(404).json({ error: "Lesson content not generated yet." });
      }
      const mastery = await storage.getOrCreateTopicMastery(userId, unit.topicId);
      const isAdmin = await isAdminUser(userId);
      if (!isUnitUnlocked(unit.difficulty, mastery, isAdmin)) {
        return res.status(403).json({ error: "This lesson is locked." });
      }

      const topic = await storage.getTopicById(unit.topicId);
      const ttsSettings = await storage.getTtsSettings(userId);
      const userProfile = await storage.getUserProfile(userId);
      const engine = resolveServerEngine(parsed.data.engine, ttsSettings.voicePreset);
      const cloudVoice = parsed.data.voice || ttsSettings.cloudVoice || "af_bella";
      const hfToken = userProfile?.huggingFaceToken || process.env.HF_TOKEN || undefined;
      const qwenMode = (
        engine === "custom" ? "voice_clone" : ttsSettings.qwenMode || "custom_voice"
      ) as "custom_voice" | "voice_design" | "voice_clone";

      const rawLessonText = `${unit.title}. ${buildLessonText(unit.contentJson, unit.difficulty === "nextgen")}`;
      const synth = await synthesizeUnifiedTts({
        userId,
        engine,
        text: rawLessonText,
        unitId,
        isSharedCatalogUnit: Boolean(topic?.published && engine === "synapse_cloud"),
        cloudVoice,
        styleInstruction: ttsSettings.qwenStyleInstruction || undefined,
        hfToken,
        referenceAudio: engine === "custom" || qwenMode === "voice_clone" ? ttsSettings.referenceAudio || undefined : undefined,
        qwenOptions: {
          mode: qwenMode,
          speaker: parsed.data.voice || undefined,
          styleInstruction: ttsSettings.qwenStyleInstruction || undefined,
          voiceDescription: ttsSettings.qwenVoiceDescription || undefined,
          referenceAudio: ttsSettings.referenceAudio || undefined,
          refText: ttsSettings.refText || undefined,
          hfToken,
          language: "English",
          modelSize: ttsSettings.qwenModelSize === "1.7B" ? "1.7B" : "0.6B",
        },
        byoc: ttsSettings.byocProvider
          ? {
              provider: ttsSettings.byocProvider,
              url: ttsSettings.byocUrl,
              apiKey: ttsSettings.byocApiKey,
              model: ttsSettings.byocModel,
              voice: parsed.data.voice || ttsSettings.byocVoice,
            }
          : undefined,
      });

      const qs = new URLSearchParams({ engine, voice: cloudVoice }).toString();
      res.json({
        ok: true,
        unitId,
        fromCache: synth.fromCache,
        format: synth.format,
        byteSize: synth.storedObject?.byteSize ?? synth.buffer.length,
        durationSec: synth.storedObject?.durationSec ?? null,
        chargedMicros: synth.chargedMicros,
        streamUrl: `/api/tts/stream/${unitId}?${qs}`,
      });
    } catch (err) {
      return sendTtsError(res, err);
    }
  });

  // ── 5. Server Speech-to-Text (STT fallback for mobile/noisy cars via DeepInfra Whisper Credits or BYOC) ──
  app.post("/api/voice/stt", isAuthenticated, async (req: any, res: Response) => {
    try {
      const schema = z.object({
        audioBase64: z.string().min(32),
        mimeType: z.string().max(64).default("audio/webm"),
        durationSec: z.number().min(0.2).max(180).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: "Invalid audio payload" });

      const userId = req.user.claims.sub;
      const audioBuf = Buffer.from(parsed.data.audioBase64, "base64");
      if (audioBuf.length > 6 * 1024 * 1024) {
        return res.status(400).json({ error: "Voice clip too large (max 6 MB)." });
      }

      const ext = parsed.data.mimeType.includes("mp4") || parsed.data.mimeType.includes("m4a")
        ? "m4a"
        : parsed.data.mimeType.includes("wav")
          ? "wav"
          : parsed.data.mimeType.includes("ogg")
            ? "ogg"
            : "webm";

      const profile = await storage.getUserProfile(userId);
      const ttsSettings = await storage.getTtsSettings(userId);
      const byocOpenAiKey =
        (ttsSettings.byocProvider === "openai" ? ttsSettings.byocApiKey?.trim() : "") ||
        (!profile?.customOpenaiUrl || profile.customOpenaiUrl.includes("api.openai.com")
          ? profile?.customOpenaiKey?.trim()
          : "") ||
        "";
      const deepInfraKey = (process.env.DEEPINFRA_API_KEY || process.env.SYNAPSE_TTS_API_KEY || "").trim();

      const transcribeViaMultipart = async (url: string, apiKey: string, model: string): Promise<string> => {
        const form = new FormData();
        form.append("file", new Blob([audioBuf], { type: parsed.data.mimeType }), `speech.${ext}`);
        form.append("model", model);
        const r = await fetch(url, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}` },
          body: form,
          signal: AbortSignal.timeout(30_000),
        });
        if (!r.ok) {
          const t = (await r.text().catch(() => "")).slice(0, 250);
          throw new Error(`STT provider returned HTTP ${r.status}: ${t}`);
        }
        const json: any = await r.json();
        return String(json?.text || "").trim();
      };

      // Priority 1: User BYOC OpenAI key ($0 platform cost)
      if (byocOpenAiKey) {
        const text = await transcribeViaMultipart(
          "https://api.openai.com/v1/audio/transcriptions",
          byocOpenAiKey,
          "gpt-4o-mini-transcribe",
        );
        return res.json({ text, provider: "byoc:openai", chargedMicros: 0 });
      }

      // Priority 2: Synapse Prepaid Credits via DeepInfra Whisper Large v3 Turbo (~$0.0005/min raw!)
      if (deepInfraKey) {
        const minutes = Math.max(0.25, (parsed.data.durationSec || Math.max(3, audioBuf.length / 8000)) / 60);
        const estRawUsd = Math.max(0.0002, minutes * 0.0006);
        const out = await executeMeteredCreditAction({
          userId,
          modality: "audio_stt",
          mode: "voice_stt",
          modelUsed: "deepinfra/openai/whisper-large-v3-turbo",
          estimatedRawUsd: estRawUsd,
          description: `Voice Tutor STT (~${Math.round(minutes * 60)}s)`,
          run: async () => {
            const text = await transcribeViaMultipart(
              "https://api.deepinfra.com/v1/openai/audio/transcriptions",
              deepInfraKey,
              "openai/whisper-large-v3-turbo",
            );
            return { result: text, actualRawUsd: estRawUsd, promptUnits: Math.round(minutes * 60) };
          },
        });
        return res.json({ text: out.result, provider: "synapse_credits:whisper", chargedMicros: out.chargedMicros });
      }

      return res.status(503).json({
        error: "STT_NOT_CONFIGURED",
        message: "Server speech-to-text requires either your BYOC OpenAI key or server DEEPINFRA_API_KEY. Browser microphone dictation is still available free.",
      });
    } catch (err) {
      return sendTtsError(res, err);
    }
  });

  // ── 6. Full-Duplex WebRTC / Realtime Voice Tutor Session Minter ──
  app.post("/api/voice/realtime/session", isAuthenticated, async (req: any, res: Response) => {
    try {
      const schema = z.object({
        provider: z.enum(["auto", "openai_realtime", "gemini_live", "byoc_webrtc"]).default("auto"),
        tutorMode: z.enum(["direct", "socratic", "feynman", "mentor"]).default("socratic"),
        topicId: z.number().int().positive().optional(),
        topicTitle: z.string().max(200).optional(),
        unitTitle: z.string().max(200).optional(),
        roleFocus: z.string().max(200).optional(),
        voice: z.string().max(80).optional(),
        voiceStyleHint: z.string().max(400).optional(),
        budgetMinutes: z.number().min(1).max(15).default(3),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: "Invalid realtime session payload" });

      const userId = req.user.claims.sub;
      const profile = await storage.getUserProfile(userId);
      const ttsSettings = await storage.getTtsSettings(userId);
      const topicPrefs = parsed.data.topicId
        ? await storage.getTopicLearningPrefs(userId, parsed.data.topicId)
        : undefined;

      const instructions = buildTutorSystemVoicePrompt({
        tutorMode: parsed.data.tutorMode,
        topicTitle: parsed.data.topicTitle,
        unitTitle: parsed.data.unitTitle,
        technicalLevel: topicPrefs?.technicalLevel ?? null,
        ageRange: profile?.ageRange ?? null,
        roleFocus: parsed.data.roleFocus,
        voiceStyleHint: parsed.data.voiceStyleHint,
      });

      const tutorProfiles = (ttsSettings.tutorVoiceProfiles || {}) as Record<string, any>;
      const customPeerUrl = typeof tutorProfiles.webrtcPeerUrl === "string" ? tutorProfiles.webrtcPeerUrl.trim() : "";

      // Mode A: Self-hosted Local GPU / Embodied 3D Tutor WebRTC Peer (BYOC — $0 platform cost)
      if (parsed.data.provider === "byoc_webrtc" || (parsed.data.provider === "auto" && customPeerUrl)) {
        if (!customPeerUrl) {
          return res.status(400).json({
            error: "WEBRTC_PEER_NOT_CONFIGURED",
            message: "Configure your Self-Hosted WebRTC Peer URL (LiveKit / Pipecat / Local Dual-GPU Tutor) in Settings → Voice & Tutor Audio first.",
          });
        }
        return res.json({
          transport: "byoc_webrtc",
          peerUrl: customPeerUrl,
          instructions,
          tutorMode: parsed.data.tutorMode,
          dataChannelContract: {
            channel: "synapse-tutor-v1",
            events: ["transcript", "tutor_mode", "unit_context", "visemes", "emotion_state", "ledger_log_event"],
          },
          chargedMicros: 0,
        });
      }

      // Mode B: OpenAI Realtime WebRTC (BYOC OpenAI key OR Prepaid Credits)
      const userOpenAiKey =
        (ttsSettings.byocProvider === "openai" ? ttsSettings.byocApiKey?.trim() : "") ||
        (!profile?.customOpenaiUrl || profile.customOpenaiUrl.includes("api.openai.com")
          ? profile?.customOpenaiKey?.trim()
          : "") ||
        "";
      const platformOpenAiKey = process.env.OPENAI_API_KEY?.trim() || "";
      const hasPlatformOpenAi = isConfiguredSecret(platformOpenAiKey);

      const wantOpenAi = parsed.data.provider === "openai_realtime" || parsed.data.provider === "auto";
      if (wantOpenAi && (userOpenAiKey || hasPlatformOpenAi)) {
        const model = "gpt-4o-mini-realtime-preview";
        const rtVoice = mapVoiceForRealtime(parsed.data.voice);

        const mintOpenAiSession = async (apiKey: string) => {
          const r = await fetch("https://api.openai.com/v1/realtime/sessions", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${apiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              model,
              voice: rtVoice,
              instructions,
              modalities: ["audio", "text"],
              max_response_output_tokens: 450,
              turn_detection: {
                type: "server_vad",
                threshold: 0.5,
                prefix_padding_ms: 300,
                silence_duration_ms: 600,
              },
            }),
            signal: AbortSignal.timeout(15_000),
          });
          if (!r.ok) {
            const errTxt = (await r.text().catch(() => "")).slice(0, 300);
            throw new Error(`OpenAI Realtime session mint failed (HTTP ${r.status}): ${errTxt}`);
          }
          return r.json();
        };

        if (userOpenAiKey) {
          const session: any = await mintOpenAiSession(userOpenAiKey);
          return res.json({
            transport: "openai_webrtc",
            model,
            voice: rtVoice,
            sdpEndpoint: `https://api.openai.com/v1/realtime?model=${encodeURIComponent(model)}`,
            ephemeralKey: session?.client_secret?.value,
            expiresAt: session?.client_secret?.expires_at || null,
            billingSource: "byoc",
            chargedMicros: 0,
            maxDurationSec: 600,
          });
        }

        // Prepaid Credits metered session (budget-capped upfront + per-user hourly mint cap)
        const mintRl = checkRealtimeMintRateLimit(userId);
        if (!mintRl.ok) {
          return res.status(429).json({
            error: "CREDITS_RATE_LIMITED",
            message: `Too many live WebRTC voice sessions this hour. Retry in ${mintRl.retryAfterSec}s or use Hands-Free Whisper mode.`,
          });
        }
        const budgetMin = Math.min(5, Math.max(1, parsed.data.budgetMinutes));
        const estRawUsd = budgetMin * 0.06; // conservative mini realtime rate incl. growing context audio
        const metered = await executeMeteredCreditAction({
          userId,
          modality: "audio_realtime",
          mode: "voice_realtime",
          modelUsed: `openai/${model}`,
          estimatedRawUsd: estRawUsd,
          description: `Full-Duplex WebRTC Tutor (${parsed.data.tutorMode} · ${budgetMin}m block)`,
          run: async () => {
            const session: any = await mintOpenAiSession(platformOpenAiKey);
            return { result: session, actualRawUsd: estRawUsd, promptUnits: budgetMin * 60 };
          },
        });
        return res.json({
          transport: "openai_webrtc",
          model,
          voice: rtVoice,
          sdpEndpoint: `https://api.openai.com/v1/realtime?model=${encodeURIComponent(model)}`,
          ephemeralKey: metered.result?.client_secret?.value,
          expiresAt: metered.result?.client_secret?.expires_at || null,
          billingSource: "synapse_credits",
          chargedMicros: metered.chargedMicros,
          chargedUsd: Number((metered.chargedMicros / MICROS_PER_USD).toFixed(4)),
          maxDurationSec: budgetMin * 60,
        });
      }

      return res.status(503).json({
        error: "REALTIME_WEBRTC_NOT_CONFIGURED",
        message:
          "Full-Duplex WebRTC requires a BYOC OpenAI API key, a server OPENAI_API_KEY, or a Self-Hosted WebRTC Peer URL in Settings → Voice. Switch to Hands-Free Mode (Whisper VAD), which works immediately with Synapse Credits and all LLMs!",
        fallbackMode: "conversational_barge_in",
        defaultRealtimeModel: getEnvDefaultCreditModels().voice_realtime,
      });
    } catch (err) {
      return sendTtsError(res, err);
    }
  });
}
