/**
 * Multi-Tier Cloud & BYOC Text-to-Speech Providers
 *
 * Tiers supported on server:
 * 1. `synapse_cloud`      — Ultra-cheap Prepaid Credits TTS (DeepInfra hexgrad/Kokoro-82M, ~$0.99/1M chars raw → ~$0.10/hr retail)
 * 2. `synapse_expressive` — Expressive Prepaid Credits TTS (Inworld TTS-2 Flash or OpenAI gpt-4o-mini-tts w/ style instructions)
 * 3. `byoc_tts`           — User-supplied BYOC cloud/self-hosted endpoint (DeepInfra, OpenAI, Deepgram Aura 2, Inworld, Cartesia, ElevenLabs, OpenAI-compatible GPU server)
 * 4. `qwen` / `custom`    — Hugging Face Qwen3-TTS ZeroGPU (fast 0.6B default or 1.7B studio, custom speakers, voice design, voice cloning)
 */

import { createHash } from "crypto";
import {
  executeMeteredCreditAction,
  estimateTtsCostMicros,
  isConfiguredSecret,
  isCreditsTtsEconomyConfigured,
  isCreditsTtsExpressiveConfigured,
  resolveAudioTtsRateSpec,
} from "./credits-router";
import { callTTSDirect, detectAudioFormat, type QwenTTSOptions } from "./tts-service";
import { getStoredAudioObject, saveStoredAudioObject, type StoredAudioObject } from "./audio-store";

export type ServerTtsEngine =
  | "synapse_cloud"
  | "synapse_expressive"
  | "byoc_tts"
  | "qwen"
  | "custom";

export interface ByocTtsConfig {
  provider: string; // openai_compat | deepinfra | deepgram | inworld | cartesia | openai | elevenlabs | local_server
  url?: string | null;
  apiKey?: string | null;
  model?: string | null;
  voice?: string | null;
}

export interface UnifiedTtsRequest {
  userId: string;
  engine: ServerTtsEngine;
  text: string;
  unitId?: number;
  isSharedCatalogUnit?: boolean;
  cloudVoice?: string;
  styleInstruction?: string;
  qwenOptions?: QwenTTSOptions;
  byoc?: ByocTtsConfig;
  hfToken?: string;
  referenceAudio?: string;
  forceRegenerate?: boolean;
}

export interface UnifiedTtsResponse {
  buffer: Buffer;
  format: string;
  provider: string;
  fromCache: boolean;
  chargedMicros: number;
  charCount: number;
  storedObject?: StoredAudioObject;
}

/**
 * Clean markdown, LaTeX, code blocks, and common scientific notation into natural spoken English.
 * Keeps audio crisp, fast, and roadtrip-friendly without reading raw syntax.
 */
export function cleanTextForServerTTS(raw: string): string {
  if (!raw) return "";
  let s = raw;

  // Replace fenced code blocks with concise spoken cue
  s = s.replace(/```([a-zA-Z0-9_+-]*)\n?[\s\S]*?```/g, (_m, lang) => {
    const label = lang ? `${lang} code example` : "code example";
    return ` See the ${label} in the lesson notes. `;
  });

  // Replace markdown tables with a brief spoken cue instead of reading pipe characters
  s = s.replace(/(?:^|\n)\|[^\n]+\|\n\|[\s:|-]+\|(?:\n\|[^\n]+\|)+/g, " Refer to the comparison table in the lesson notes. ");

  const cleanLatex = (math: string): string =>
    math
      .replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, "$1 over $2")
      .replace(/\\sqrt\s*\{([^{}]*)\}/g, "square root of $1")
      .replace(/\\(?:mathbf|mathrm|mathit|mathcal|text|operatorname)\s*\{([^{}]*)\}/g, "$1")
      .replace(/\\Delta\b/g, "delta ")
      .replace(/\\delta\b/g, "delta ")
      .replace(/\\alpha\b/g, "alpha ")
      .replace(/\\beta\b/g, "beta ")
      .replace(/\\gamma\b/g, "gamma ")
      .replace(/\\theta\b/g, "theta ")
      .replace(/\\lambda\b/g, "lambda ")
      .replace(/\\sigma\b/g, "sigma ")
      .replace(/\\omega\b/g, "omega ")
      .replace(/\\Omega\b/g, "omega ")
      .replace(/\\pi\b/g, "pi ")
      .replace(/\\mu\b/g, "mu ")
      .replace(/\\tau\b/g, "tau ")
      .replace(/\\rho\b/g, "rho ")
      .replace(/\\phi\b/g, "phi ")
      .replace(/\\epsilon\b/g, "epsilon ")
      .replace(/\\infty\b/g, "infinity ")
      .replace(/\\approx\b/g, " approximately equals ")
      .replace(/\\neq\b/g, " is not equal to ")
      .replace(/\\leq\b/g, " is less than or equal to ")
      .replace(/\\geq\b/g, " is greater than or equal to ")
      .replace(/\\(?:times|cdot)\b/g, " times ")
      .replace(/\\(?:rightarrow|to|implies)\b/g, " leads to ")
      .replace(/\\sum\b/g, " sum ")
      .replace(/\\int\b/g, " integral ")
      .replace(/\\partial\b/g, " partial ")
      .replace(/\\nabla\b/g, " del ")
      .replace(/\\[a-zA-Z]+/g, " ")
      .replace(/[{}^_]/g, " ")
      .replace(/=/g, " equals ")
      .replace(/\s+/g, " ")
      .trim();

  s = s.replace(/\$\$([\s\S]*?)\$\$/g, (_m, inner) => ` ${cleanLatex(inner)}. `);
  s = s.replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner) => ` ${cleanLatex(inner)}. `);
  s = s.replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner) => ` ${cleanLatex(inner)} `);
  s = s.replace(/\$([^$\n]+)\$/g, (_m, inner) => ` ${cleanLatex(inner)} `);

  // Common CS / academic shorthand
  s = s.replace(/\bO\(([^)]{1,24})\)/g, "Big O of $1");
  s = s.replace(/\be\.g\.,?\s*/gi, "for example, ");
  s = s.replace(/\bi\.e\.,?\s*/gi, "that is, ");
  s = s.replace(/\bvs\.?\s+/gi, "versus ");
  s = s.replace(/\bFig\.\s*(\d+)/gi, "Figure $1");
  s = s.replace(/\bEq\.\s*(\d+)/gi, "Equation $1");

  // Links & URLs
  s = s.replace(/\[([^\]]+)\]\((?:https?:\/\/|\/)[^)]+\)/g, "$1");
  s = s.replace(/https?:\/\/\S+/g, "");

  // Headings / lists / quotes / rules
  s = s.replace(/^[ \t]*#{1,6}[ \t]+(.+)$/gm, "$1.");
  s = s.replace(/^[ \t]*[-*+][ \t]+/gm, "");
  s = s.replace(/^[ \t]*\d+[.)][ \t]+/gm, "");
  s = s.replace(/^[ \t]*>[ \t]*/gm, "");
  s = s.replace(/^[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*$/gm, " ");

  // Inline markdown formatting
  s = s.replace(/\*\*([^*]+)\*\*/g, "$1");
  s = s.replace(/\*([^*\n]+)\*/g, "$1");
  s = s.replace(/__([^_]+)__/g, "$1");
  s = s.replace(/`([^`]+)`/g, "$1");
  s = s.replace(/~~([^~]+)~~/g, "$1");

  s = s
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => (/[.!?;:]$/.test(line) ? line : `${line}.`))
    .join(" ");

  return s.replace(/\s{2,}/g, " ").trim();
}

/**
 * Split long lesson scripts on sentence boundaries so multi-paragraph lessons synthesize
 * in parallel / bounded chunks without ever truncating at 3,000 chars.
 */
export function splitTextForCloudChunks(text: string, maxChars = 1600): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const sentences = clean.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [clean];
  const chunks: string[] = [];
  let buf = "";

  for (const raw of sentences) {
    const sent = raw.trim();
    if (!sent) continue;
    if (sent.length > maxChars) {
      if (buf) {
        chunks.push(buf.trim());
        buf = "";
      }
      for (let i = 0; i < sent.length; i += maxChars) {
        chunks.push(sent.slice(i, i + maxChars).trim());
      }
      continue;
    }
    if (buf.length + sent.length + 1 <= maxChars) {
      buf = buf ? `${buf} ${sent}` : sent;
    } else {
      if (buf) chunks.push(buf.trim());
      buf = sent;
    }
  }
  if (buf) chunks.push(buf.trim());
  return chunks.filter(Boolean);
}

/**
 * Concatenate multiple MP3 chunks cleanly (stripping ID3v2 headers on subsequent frames
 * so every audio player & iOS Safari decodes a single seamless MP3 stream).
 */
function stripLeadingId3v2(buf: Buffer): Buffer {
  if (buf.length < 10) return buf;
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) {
    // Synchsafe 28-bit integer size
    const size =
      ((buf[6] & 0x7f) << 21) |
      ((buf[7] & 0x7f) << 14) |
      ((buf[8] & 0x7f) << 7) |
      (buf[9] & 0x7f);
    const offset = 10 + size;
    if (offset < buf.length) return buf.subarray(offset);
  }
  return buf;
}

function concatAudioBuffers(buffers: Buffer[], format: string): Buffer {
  if (buffers.length === 0) return Buffer.alloc(0);
  if (buffers.length === 1) return buffers[0];
  if (format === "mp3") {
    return Buffer.concat(buffers.map((b, i) => (i === 0 ? b : stripLeadingId3v2(b))));
  }
  // WAV concatenation (append PCM data chunks when headers match)
  if (format === "wav" && buffers.every((b) => b.length > 44 && b.toString("ascii", 0, 4) === "RIFF")) {
    const header = Buffer.from(buffers[0].subarray(0, 44));
    const pcmChunks = buffers.map((b) => {
      let off = 12;
      while (off + 8 <= b.length) {
        const id = b.toString("ascii", off, off + 4);
        const sz = b.readUInt32LE(off + 4);
        if (id === "data") return b.subarray(off + 8, Math.min(b.length, off + 8 + sz));
        off += 8 + sz;
        if (sz === 0) break;
      }
      return b.subarray(44);
    });
    const combinedPcm = Buffer.concat(pcmChunks);
    header.writeUInt32LE(36 + combinedPcm.length, 4);
    header.writeUInt32LE(combinedPcm.length, 40);
    return Buffer.concat([header, combinedPcm]);
  }
  return Buffer.concat(buffers);
}

/**
 * Guard server-side BYOC TTS URLs against SSRF into cloud metadata or droplet loopback.
 */
function assertSafeRemoteTtsUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid BYOC TTS endpoint URL.");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("BYOC TTS URL must use http:// or https://.");
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "0.0.0.0" ||
    host === "169.254.169.254" ||
    host.endsWith(".internal") ||
    host.startsWith("169.254.")
  ) {
    throw new Error(
      "Localhost/loopback TTS servers must be accessed directly from your browser (select Local GPU Server mode), not proxied through the cloud droplet.",
    );
  }
  return parsed;
}

/**
 * Map Synapse Kokoro voice IDs cleanly to OpenAI / Inworld / Deepgram voices when using expressive/other providers.
 */
function mapToOpenAiVoice(voiceId?: string): string {
  const valid = new Set(["alloy", "ash", "ballad", "coral", "echo", "fable", "nova", "onyx", "sage", "shimmer", "verse"]);
  if (voiceId && valid.has(voiceId.toLowerCase())) return voiceId.toLowerCase();
  if (!voiceId) return "coral";
  // Map Kokoro gender/style hints naturally
  if (voiceId.startsWith("bm_")) return "onyx";
  if (voiceId.startsWith("am_")) return "echo";
  if (voiceId.startsWith("bf_")) return "sage";
  if (voiceId === "af_heart" || voiceId === "af_bella") return "coral";
  return "nova";
}

function mapToDeepgramModel(voiceId?: string): string {
  if (voiceId && voiceId.startsWith("aura-")) return voiceId;
  if (voiceId?.startsWith("bm_") || voiceId?.startsWith("am_")) return "aura-2-apollo-en";
  return "aura-2-thalia-en";
}

async function callOpenAiCompatibleSpeech(params: {
  url: string;
  apiKey?: string | null;
  model: string;
  voice: string;
  input: string;
  responseFormat?: "mp3" | "opus" | "wav";
  instructions?: string;
  timeoutMs?: number;
}): Promise<{ buffer: Buffer; format: string }> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (params.apiKey?.trim()) {
    headers["Authorization"] = `Bearer ${params.apiKey.trim()}`;
  }
  const body: Record<string, unknown> = {
    model: params.model,
    voice: params.voice,
    input: params.input,
    response_format: params.responseFormat || "mp3",
  };
  if (params.instructions?.trim()) {
    body.instructions = params.instructions.trim().slice(0, 500);
  }

  const res = await fetch(params.url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(params.timeoutMs ?? 45_000),
  });

  if (!res.ok) {
    const errBody = (await res.text().catch(() => "")).slice(0, 300);
    throw new Error(`TTS endpoint returned HTTP ${res.status}: ${errBody}`);
  }

  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length < 100) {
    throw new Error("TTS provider returned an empty audio buffer");
  }
  return { buffer, format: detectAudioFormat(buffer) };
}

async function callDeepInfraKokoro(text: string, voice: string, model: string, apiKey: string, customUrl?: string): Promise<{ buffer: Buffer; format: string }> {
  const endpoint = customUrl?.trim() || "https://api.deepinfra.com/v1/openai/audio/speech";
  const chunks = splitTextForCloudChunks(text, 1600);
  const parts: Buffer[] = [];
  let detectedFmt = "mp3";

  // Synthesize chunks with bounded concurrency (up to 3 at once) for ultra-fast full-lesson turnaround
  const CONCURRENCY = 3;
  for (let i = 0; i < chunks.length; i += CONCURRENCY) {
    const batch = chunks.slice(i, i + CONCURRENCY);
    const batchRes = await Promise.all(
      batch.map((chunk) =>
        callOpenAiCompatibleSpeech({
          url: endpoint,
          apiKey,
          model,
          voice: voice || "af_bella",
          input: chunk,
          responseFormat: "mp3",
          timeoutMs: 40_000,
        }),
      ),
    );
    for (const r of batchRes) {
      detectedFmt = r.format;
      parts.push(r.buffer);
    }
  }
  return { buffer: concatAudioBuffers(parts, detectedFmt), format: detectedFmt };
}

function mapToInworldVoice(voiceId?: string): string {
  if (voiceId && !voiceId.includes("_") && voiceId.length <= 40) return voiceId;
  if (!voiceId) return "Sarah";
  if (voiceId.startsWith("bm_")) return "Alex";
  if (voiceId.startsWith("am_")) return "Dennis";
  if (voiceId.startsWith("bf_")) return "Ashley";
  return "Sarah";
}

async function callInworldSpeech(params: {
  apiKey: string;
  text: string;
  voiceId?: string;
  modelId?: string;
}): Promise<{ buffer: Buffer; format: string; processedChars: number }> {
  const chunks = splitTextForCloudChunks(params.text, 1600);
  const parts: Buffer[] = [];
  let fmt = "mp3";
  let processedChars = 0;
  const authHeader = params.apiKey.trim().startsWith("Basic ") || params.apiKey.trim().startsWith("Bearer ")
    ? params.apiKey.trim()
    : `Basic ${params.apiKey.trim()}`;
  const resolvedVoice = mapToInworldVoice(params.voiceId);
  const modelId = params.modelId || "inworld-tts-2-flash";

  const CONCURRENCY = 3;
  for (let i = 0; i < chunks.length; i += CONCURRENCY) {
    const batch = chunks.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (chunk) => {
        const res = await fetch("https://api.inworld.ai/tts/v1/voice", {
          method: "POST",
          headers: {
            Authorization: authHeader,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            text: chunk,
            voiceId: resolvedVoice,
            modelId,
            audioConfig: { audioEncoding: "MP3" },
          }),
          signal: AbortSignal.timeout(40_000),
        });
        if (!res.ok) {
          const errText = (await res.text().catch(() => "")).slice(0, 300);
          throw new Error(`Inworld TTS error (${res.status}): ${errText}`);
        }
        const data: any = await res.json();
        const b64 = data?.audioContent;
        if (typeof b64 !== "string" || !b64) {
          throw new Error("Inworld TTS returned no audioContent");
        }
        const buf = Buffer.from(b64, "base64");
        const chars = Number(data?.usage?.processedCharactersCount || chunk.length);
        return { buf, fmt: detectAudioFormat(buf), chars };
      }),
    );
    for (const r of results) {
      fmt = r.fmt;
      processedChars += r.chars;
      parts.push(r.buf);
    }
  }
  return { buffer: concatAudioBuffers(parts, fmt), format: fmt, processedChars };
}

async function callDeepgramAura(params: {
  apiKey: string;
  text: string;
  voiceModel?: string;
}): Promise<{ buffer: Buffer; format: string }> {
  const model = mapToDeepgramModel(params.voiceModel);
  const chunks = splitTextForCloudChunks(params.text, 1800);
  const parts: Buffer[] = [];
  let fmt = "mp3";

  for (const chunk of chunks) {
    const res = await fetch(
      `https://api.deepgram.com/v1/speak?model=${encodeURIComponent(model)}&encoding=mp3`,
      {
        method: "POST",
        headers: {
          Authorization: `Token ${params.apiKey.trim()}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ text: chunk }),
        signal: AbortSignal.timeout(35_000),
      },
    );
    if (!res.ok) {
      const errText = (await res.text().catch(() => "")).slice(0, 300);
      throw new Error(`Deepgram Aura error (${res.status}): ${errText}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    fmt = detectAudioFormat(buf);
    parts.push(buf);
  }
  return { buffer: concatAudioBuffers(parts, fmt), format: fmt };
}

async function callCartesiaSonic(params: {
  apiKey: string;
  text: string;
  voiceId?: string;
  modelId?: string;
}): Promise<{ buffer: Buffer; format: string }> {
  const chunks = splitTextForCloudChunks(params.text, 1600);
  const parts: Buffer[] = [];
  let fmt = "mp3";

  for (const chunk of chunks) {
    const res = await fetch("https://api.cartesia.ai/tts/bytes", {
      method: "POST",
      headers: {
        "X-API-Key": params.apiKey.trim(),
        "Cartesia-Version": "2025-04-16",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model_id: params.modelId || "sonic-2",
        transcript: chunk,
        voice: {
          mode: "id",
          id: params.voiceId || "a0e99841-438c-4a64-b679-ae501e7d6091",
        },
        output_format: {
          container: "mp3",
          bit_rate: 96000,
          sample_rate: 24000,
        },
      }),
      signal: AbortSignal.timeout(35_000),
    });
    if (!res.ok) {
      const errText = (await res.text().catch(() => "")).slice(0, 300);
      throw new Error(`Cartesia TTS error (${res.status}): ${errText}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    fmt = detectAudioFormat(buf);
    parts.push(buf);
  }
  return { buffer: concatAudioBuffers(parts, fmt), format: fmt };
}

async function callElevenLabs(params: {
  apiKey: string;
  text: string;
  voiceId?: string;
  modelId?: string;
}): Promise<{ buffer: Buffer; format: string }> {
  const voiceId = params.voiceId?.trim() || "21m00Tcm4TlvDq8ikWAM"; // Rachel default
  const chunks = splitTextForCloudChunks(params.text, 2200);
  const parts: Buffer[] = [];
  let fmt = "mp3";

  for (const chunk of chunks) {
    const res = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_96`,
      {
        method: "POST",
        headers: {
          "xi-api-key": params.apiKey.trim(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text: chunk,
          model_id: params.modelId || "eleven_flash_v2_5",
        }),
        signal: AbortSignal.timeout(40_000),
      },
    );
    if (!res.ok) {
      const errText = (await res.text().catch(() => "")).slice(0, 300);
      throw new Error(`ElevenLabs TTS error (${res.status}): ${errText}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    fmt = detectAudioFormat(buf);
    parts.push(buf);
  }
  return { buffer: concatAudioBuffers(parts, fmt), format: fmt };
}

export function computeUnifiedVoiceHash(req: {
  engine: ServerTtsEngine;
  cloudVoice?: string;
  styleInstruction?: string;
  qwenOptions?: QwenTTSOptions;
  byoc?: ByocTtsConfig;
  referenceAudio?: string;
}): string {
  const refHash = req.referenceAudio
    ? createHash("sha256").update(req.referenceAudio).digest("hex").slice(0, 12)
    : "";
  const key = [
    req.engine,
    req.cloudVoice || "",
    req.styleInstruction || "",
    req.qwenOptions?.mode || "",
    req.qwenOptions?.speaker || "",
    req.qwenOptions?.modelSize || "",
    req.qwenOptions?.styleInstruction || "",
    req.qwenOptions?.voiceDescription || "",
    req.byoc?.provider || "",
    req.byoc?.model || "",
    req.byoc?.voice || "",
    refHash,
  ].join("|");
  return createHash("sha256").update(key).digest("hex").slice(0, 20);
}

/**
 * Unified server TTS entry point:
 * - Checks binary disk cache (`tts_audio_objects`) first when `unitId` is present (0ms, $0 replay!)
 * - Routes to Synapse Credits Economy (DeepInfra Kokoro), Synapse Credits Expressive,
 *   BYOC Cloud/Server, or Hugging Face Qwen3-TTS
 * - Persists generated compressed MP3 to disk cache when `unitId` is present
 */
export async function synthesizeUnifiedTts(req: UnifiedTtsRequest): Promise<UnifiedTtsResponse> {
  const cleanText = cleanTextForServerTTS(req.text);
  if (!cleanText || cleanText.length < 2) {
    throw new Error("No speakable text provided.");
  }

  const MAX_TOTAL_CHARS = 24_000; // ~25 min single unit safety bound
  const boundedText = cleanText.length > MAX_TOTAL_CHARS ? `${cleanText.slice(0, MAX_TOTAL_CHARS)}...` : cleanText;
  const charCount = boundedText.length;

  const voiceConfigHash = computeUnifiedVoiceHash(req);

  // 1. Check disk-backed binary cache first (instant replay, zero upstream call, zero extra credits charge!)
  if (req.unitId && !req.forceRegenerate) {
    const cached = await getStoredAudioObject(req.unitId, voiceConfigHash);
    if (cached) {
      const fsp = await import("fs/promises");
      const buffer = await fsp.readFile(cached.absolutePath);
      return {
        buffer,
        format: cached.format,
        provider: cached.provider,
        fromCache: true,
        chargedMicros: 0,
        charCount: cached.charCount || charCount,
        storedObject: cached,
      };
    }
  }

  let audioBuffer: Buffer;
  let audioFormat = "mp3";
  let providerLabel: string = req.engine;
  let chargedMicros = 0;

  // ── Tier 1A: Synapse Cloud Economy (Prepaid Credits → DeepInfra Kokoro-82M) ──
  if (req.engine === "synapse_cloud") {
    if (!isCreditsTtsEconomyConfigured()) {
      throw new Error(
        "SYNAPSE_TTS_NOT_CONFIGURED: Synapse Cloud Voice requires DEEPINFRA_API_KEY in server .env. Use Browser Voice, Local Kokoro, HF Qwen, or BYOC Voice meanwhile.",
      );
    }
    const spec = resolveAudioTtsRateSpec("economy");
    const est = estimateTtsCostMicros({ charCount, tier: "economy" });
    const apiKey = (process.env.SYNAPSE_TTS_API_KEY || process.env.DEEPINFRA_API_KEY)!.trim();
    const customUrl = process.env.SYNAPSE_TTS_API_URL?.trim() || undefined;
    const voice = req.cloudVoice || "af_bella";

    const outcome = await executeMeteredCreditAction({
      userId: req.userId,
      modality: "audio_tts",
      mode: "tts_economy",
      modelUsed: `${spec.provider}/${spec.model}`,
      estimatedRawUsd: est.rawCostUsd,
      description: req.unitId
        ? `Cloud Voice (${voice}) · Unit #${req.unitId} (${charCount} chars)`
        : `Cloud Voice (${voice}) · ${charCount} chars`,
      run: async () => {
        const res = await callDeepInfraKokoro(boundedText, voice, spec.model, apiKey, customUrl);
        return {
          result: res,
          actualRawUsd: est.rawCostUsd,
          promptUnits: charCount,
          outputUnits: Math.ceil(res.buffer.length / 1024),
        };
      },
    });
    audioBuffer = outcome.result.buffer;
    audioFormat = outcome.result.format;
    providerLabel = `${spec.provider}:${spec.model}`;
    chargedMicros = outcome.chargedMicros;
  }
  // ── Tier 1B: Synapse Cloud Expressive (Prepaid Credits → Inworld TTS-2 Flash or OpenAI gpt-4o-mini-tts) ──
  else if (req.engine === "synapse_expressive") {
    if (!isCreditsTtsExpressiveConfigured()) {
      throw new Error(
        "SYNAPSE_EXPRESSIVE_TTS_NOT_CONFIGURED: Synapse Expressive Voice requires INWORLD_API_KEY or OPENAI_API_KEY in server .env. Try Synapse Cloud Voice (Kokoro) or BYOC Voice instead.",
      );
    }
    const spec = resolveAudioTtsRateSpec("expressive");
    const est = estimateTtsCostMicros({ charCount, tier: "expressive" });
    const inworldKey = isConfiguredSecret(process.env.INWORLD_API_KEY) ? process.env.INWORLD_API_KEY!.trim() : "";
    const openAiKey = isConfiguredSecret(process.env.OPENAI_API_KEY)
      ? process.env.OPENAI_API_KEY!.trim()
      : isConfiguredSecret(process.env.AI_INTEGRATIONS_OPENAI_API_KEY)
        ? process.env.AI_INTEGRATIONS_OPENAI_API_KEY!.trim()
        : "";

    const outcome = await executeMeteredCreditAction({
      userId: req.userId,
      modality: "audio_tts",
      mode: "tts_expressive",
      modelUsed: `${spec.provider}/${spec.model}`,
      estimatedRawUsd: est.rawCostUsd,
      description: req.unitId
        ? `Expressive Voice · Unit #${req.unitId} (${charCount} chars)`
        : `Expressive Voice · ${charCount} chars`,
      run: async () => {
        if (inworldKey) {
          const res = await callInworldSpeech({
            apiKey: inworldKey,
            text: boundedText,
            voiceId: req.cloudVoice,
            modelId: spec.model.includes("inworld") ? spec.model : "inworld-tts-2-flash",
          });
          const actualRawUsd = (Math.max(charCount, res.processedChars) / 1_000_000) * spec.rawUsdPer1MChars;
          return {
            result: { buffer: res.buffer, format: res.format },
            actualRawUsd,
            promptUnits: res.processedChars || charCount,
          };
        }
        const chunks = splitTextForCloudChunks(boundedText, 2400);
        const parts: Buffer[] = [];
        let fmt = "mp3";
        for (const chunk of chunks) {
          const r = await callOpenAiCompatibleSpeech({
            url: `${(process.env.AI_INTEGRATIONS_OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "")}/audio/speech`,
            apiKey: openAiKey,
            model: spec.model || "gpt-4o-mini-tts",
            voice: mapToOpenAiVoice(req.cloudVoice),
            input: chunk,
            responseFormat: "mp3",
            instructions: req.styleInstruction,
          });
          fmt = r.format;
          parts.push(r.buffer);
        }
        return {
          result: { buffer: concatAudioBuffers(parts, fmt), format: fmt },
          actualRawUsd: est.rawCostUsd,
          promptUnits: charCount,
        };
      },
    });
    audioBuffer = outcome.result.buffer;
    audioFormat = outcome.result.format;
    providerLabel = `${spec.provider}:${spec.model}`;
    chargedMicros = outcome.chargedMicros;
  }
  // ── Tier 5: BYOC Cloud / Self-Hosted TTS (Zero Platform Cost) ──
  else if (req.engine === "byoc_tts") {
    const byoc = req.byoc;
    if (!byoc?.provider) {
      throw new Error("BYOC_TTS_NOT_CONFIGURED: Configure your BYOC Voice provider in Settings first.");
    }
    const p = byoc.provider.toLowerCase();
    const apiKey = byoc.apiKey?.trim() || "";

    if (p === "deepinfra") {
      if (!apiKey) throw new Error("DeepInfra BYOC requires your DeepInfra API key in Settings.");
      const r = await callDeepInfraKokoro(
        boundedText,
        byoc.voice || req.cloudVoice || "af_bella",
        byoc.model || "hexgrad/Kokoro-82M",
        apiKey,
      );
      audioBuffer = r.buffer;
      audioFormat = r.format;
      providerLabel = "byoc:deepinfra";
    } else if (p === "openai") {
      if (!apiKey) throw new Error("OpenAI BYOC requires your OpenAI API key in Settings.");
      const chunks = splitTextForCloudChunks(boundedText, 2800);
      const parts: Buffer[] = [];
      let fmt = "mp3";
      for (const c of chunks) {
        const r = await callOpenAiCompatibleSpeech({
          url: "https://api.openai.com/v1/audio/speech",
          apiKey,
          model: byoc.model || "gpt-4o-mini-tts",
          voice: mapToOpenAiVoice(byoc.voice || req.cloudVoice),
          input: c,
          responseFormat: "mp3",
          instructions: req.styleInstruction,
        });
        fmt = r.format;
        parts.push(r.buffer);
      }
      audioBuffer = concatAudioBuffers(parts, fmt);
      audioFormat = fmt;
      providerLabel = "byoc:openai";
    } else if (p === "deepgram") {
      if (!apiKey) throw new Error("Deepgram Aura BYOC requires your Deepgram API key in Settings.");
      const r = await callDeepgramAura({
        apiKey,
        text: boundedText,
        voiceModel: byoc.voice || byoc.model || "aura-2-thalia-en",
      });
      audioBuffer = r.buffer;
      audioFormat = r.format;
      providerLabel = "byoc:deepgram";
    } else if (p === "inworld") {
      if (!apiKey) throw new Error("Inworld BYOC requires your Inworld API key in Settings.");
      const r = await callInworldSpeech({
        apiKey,
        text: boundedText,
        voiceId: byoc.voice || "Dennis",
        modelId: byoc.model || "inworld-tts-2-flash",
      });
      audioBuffer = r.buffer;
      audioFormat = r.format;
      providerLabel = "byoc:inworld";
    } else if (p === "cartesia") {
      if (!apiKey) throw new Error("Cartesia BYOC requires your Cartesia API key in Settings.");
      const r = await callCartesiaSonic({
        apiKey,
        text: boundedText,
        voiceId: byoc.voice || undefined,
        modelId: byoc.model || "sonic-2",
      });
      audioBuffer = r.buffer;
      audioFormat = r.format;
      providerLabel = "byoc:cartesia";
    } else if (p === "elevenlabs") {
      if (!apiKey) throw new Error("ElevenLabs BYOC requires your ElevenLabs API key in Settings.");
      const r = await callElevenLabs({
        apiKey,
        text: boundedText,
        voiceId: byoc.voice || undefined,
        modelId: byoc.model || "eleven_flash_v2_5",
      });
      audioBuffer = r.buffer;
      audioFormat = r.format;
      providerLabel = "byoc:elevenlabs";
    } else {
      // openai_compat or remote self-hosted GPU TTS server (Kokoro-FastAPI, Qwen3-TTS, Chatterbox, pagevoice over Tailscale Funnel/HTTPS)
      if (!byoc.url?.trim()) {
        throw new Error("Custom OpenAI-compatible TTS requires an endpoint URL in Settings.");
      }
      const safeUrl = assertSafeRemoteTtsUrl(byoc.url);
      let finalUrl = safeUrl.toString().replace(/\/+$/, "");
      if (!finalUrl.endsWith("/audio/speech") && !finalUrl.endsWith("/synthesize")) {
        finalUrl = `${finalUrl}/v1/audio/speech`;
      }
      const chunks = splitTextForCloudChunks(boundedText, 1800);
      const parts: Buffer[] = [];
      let fmt = "mp3";
      for (const c of chunks) {
        const r = await callOpenAiCompatibleSpeech({
          url: finalUrl,
          apiKey: apiKey || undefined,
          model: byoc.model || "kokoro",
          voice: byoc.voice || req.cloudVoice || "af_bella",
          input: c,
          responseFormat: "mp3",
          instructions: req.styleInstruction,
          timeoutMs: 60_000,
        });
        fmt = r.format;
        parts.push(r.buffer);
      }
      audioBuffer = concatAudioBuffers(parts, fmt);
      audioFormat = fmt;
      providerLabel = `byoc:${p}`;
    }
  }
  // ── Tier 4: HF Qwen3-TTS (ZeroGPU Space — single-pass chunked, fast 0.6B default) ──
  else {
    const qwenOpts: QwenTTSOptions = {
      ...(req.qwenOptions || { mode: req.engine === "custom" ? "voice_clone" : "custom_voice" }),
      hfToken: req.hfToken,
      referenceAudio: req.referenceAudio || req.qwenOptions?.referenceAudio,
      modelSize: req.qwenOptions?.modelSize || "0.6B",
    };
    const chunks = splitTextForCloudChunks(boundedText, 1800);
    const parts: Buffer[] = [];
    let fmt = "wav";
    for (const c of chunks) {
      const r = await callTTSDirect(c, req.engine, req.referenceAudio, req.hfToken, qwenOpts);
      if (!r) {
        if (!req.hfToken) {
          throw new Error("HF_TOKEN_REQUIRED: Qwen Cloud TTS couldn't reach the Hugging Face Space. Add a free HF token in Settings or switch to Synapse Cloud Voice.");
        }
        throw new Error("TTS_UNAVAILABLE: Hugging Face Qwen3-TTS Space is busy or timed out.");
      }
      fmt = r.format;
      parts.push(r.buffer);
    }
    audioBuffer = concatAudioBuffers(parts, fmt);
    audioFormat = fmt;
    providerLabel = `hf_qwen:${qwenOpts.modelSize}`;
  }

  // Save to disk-backed binary cache if this is a lesson unit
  let storedObject: StoredAudioObject | undefined;
  if (req.unitId && audioBuffer.length > 0) {
    storedObject = await saveStoredAudioObject({
      unitId: req.unitId,
      voiceConfigHash,
      provider: providerLabel,
      format: audioFormat,
      buffer: audioBuffer,
      charCount,
      isSharedCatalog: req.isSharedCatalogUnit,
    }).catch((err) => {
      console.warn("[AudioStore] Failed to save cached audio file:", err instanceof Error ? err.message : String(err));
      return undefined;
    });
  }

  return {
    buffer: audioBuffer,
    format: audioFormat,
    provider: providerLabel,
    fromCache: false,
    chargedMicros,
    charCount,
    storedObject,
  };
}
