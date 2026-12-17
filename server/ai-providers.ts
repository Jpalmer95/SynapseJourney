import OpenAI from "openai";
import { GoogleGenAI } from "@google/genai";
import {
  type OAuthSubscriptionProviderId,
  type StoredOAuthSubscriptionsMap,
  OAUTH_SUBSCRIPTION_PROVIDER_IDS,
  XAI_DEFAULT_MODEL,
  NOUS_DEFAULT_MODEL,
  CODEX_DEFAULT_MODEL,
  MINIMAX_DEFAULT_MODEL,
  hasUsableOAuthSubscription,
  firstConnectedOAuthProvider,
  resolveOAuthRuntimeCredentials,
  callCodexResponsesApi,
  buildCodexAccountHeaders,
} from "./oauth-subscriptions";

export interface AIProvider {
  name: string;
  chat(messages: { role: string; content: string }[], options?: ChatOptions): Promise<string>;
  isConfigured(): boolean;
}

export interface ChatOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
  responseFormat?: "text" | "json";
  /** Optional task mode for Prepaid Credits OpenRouter routing */
  creditMode?:
    | "technical_course"
    | "general_course"
    | "tutor_direct"
    | "tutor_socratic"
    | "tutor_feynman"
    | "code_translate"
    | "quiz_distill";
  creditDescription?: string;
}

export interface ProviderConfig {
  provider:
    | "openai"
    | "huggingface"
    | "ollama"
    | "lmstudio"
    | "custom_openai"
    | "openrouter"
    | "gemini"
    | "xai"
    | "anthropic"
    | "synapse_credits"
    | OAuthSubscriptionProviderId;
  userId?: string;
  huggingFaceToken?: string;
  ollamaUrl?: string;
  lmStudioUrl?: string;
  customOpenaiUrl?: string;
  customOpenaiKey?: string;
  openRouterKey?: string;
  preferredModel?: string;
  // BYOK: user's own keys for paid providers
  xaiKey?: string;
  anthropicKey?: string;
  geminiKey?: string;
  // BYOS: user's OAuth subscription credentials (encrypted at rest)
  oauthSubscriptions?: StoredOAuthSubscriptionsMap;
}

// ── Grok (xAI) — primary course content engine ──────────────────────────────
// Override model at runtime (no redeploy needed) via XAI_COURSE_MODEL env var:
//   XAI_COURSE_MODEL=grok-4.20-reasoning
// Requires XAI_API_KEY to be set; falls back to Gemini if the key is absent
// or if xAI is unreachable.
const XAI_COURSE_MODEL = process.env.XAI_COURSE_MODEL || "grok-4.20-reasoning";

// ── Gemini — fallback engine when xAI is unavailable ────────────────────────
// Also used directly by infographic-generator.ts for image generation.
// Never change GEMINI_FALLBACK_MODEL to an experimental or preview model —
// it must always be a known-good stable model.
const GEMINI_FALLBACK_MODEL = "gemini-2.0-flash";

// Gemini model used when the Grok primary is unavailable.
// Override via GEMINI_COURSE_MODEL env var (e.g. GEMINI_COURSE_MODEL=gemini-2.5-pro).
const GEMINI_COURSE_MODEL = process.env.GEMINI_COURSE_MODEL || GEMINI_FALLBACK_MODEL;

// Determine primary engine for startup log
const _xaiConfigured = !!process.env.XAI_API_KEY;
console.log(
  `[AI] Course content model: ${_xaiConfigured ? `${XAI_COURSE_MODEL} via xAI` : `${GEMINI_COURSE_MODEL} via gemini (xAI key not set)`} ` +
  `(fallback: ${_xaiConfigured ? GEMINI_COURSE_MODEL : GEMINI_FALLBACK_MODEL})`
);

const DEFAULT_MODELS: Record<string, string> = {
  openai: GEMINI_COURSE_MODEL,
  gemini: GEMINI_COURSE_MODEL,
  huggingface: "meta-llama/Llama-3.3-70B-Instruct",
  ollama: "llama3.2",
  lmstudio: "local-model", // LM Studio serves whatever model is loaded; user overrides in Settings
  custom_openai: "default",
  openrouter: "anthropic/claude-3.5-sonnet",
};

class GeminiProvider implements AIProvider {
  name = "gemini";
  private client: GoogleGenAI;

  constructor() {
    this.client = new GoogleGenAI({
      apiKey: process.env.AI_INTEGRATIONS_GEMINI_API_KEY || "unconfigured",
      httpOptions: {
        apiVersion: "",
        baseUrl: process.env.AI_INTEGRATIONS_GEMINI_BASE_URL,
      },
    });
  }

  isConfigured(): boolean {
    return !!process.env.AI_INTEGRATIONS_GEMINI_API_KEY;
  }

  async chat(messages: { role: string; content: string }[], options?: ChatOptions): Promise<string> {
    const modelName = options?.model || DEFAULT_MODELS.gemini;

    const chatContents = messages.map(m => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));

    const config: Record<string, unknown> = {
      temperature: options?.temperature ?? 0.7,
    };
    if (options?.maxTokens) {
      config.maxOutputTokens = options.maxTokens;
    }
    if (options?.responseFormat === "json") {
      config.responseMimeType = "application/json";
    }

    try {
      const result = await this.client.models.generateContent({
        model: modelName,
        contents: chatContents,
        config,
      });
      return result.text || "";
    } catch (err: unknown) {
      // If the primary model is not found (deprecated/renamed), automatically
      // fall back to the known-good model rather than hard-failing.
      // Check structured fields first (SDK may expose status/code directly),
      // then fall back to message substring matching for resilience.
      const structuredNotFound =
        typeof err === "object" &&
        err !== null &&
        (
          (err as Record<string, unknown>).status === 404 ||
          (err as Record<string, unknown>).status === "NOT_FOUND" ||
          (err as Record<string, unknown>).code === 404 ||
          (err as Record<string, unknown>).code === "NOT_FOUND"
        );
      const messageNotFound =
        err instanceof Error &&
        (err.message.includes('"status":"NOT_FOUND"') ||
          err.message.includes('"code":404') ||
          err.message.includes("was not found"));
      const isNotFound = structuredNotFound || messageNotFound;

      if (isNotFound && modelName !== GEMINI_FALLBACK_MODEL) {
        console.warn(
          `[AI] Model "${modelName}" not found — falling back to "${GEMINI_FALLBACK_MODEL}". ` +
          `Set GEMINI_COURSE_MODEL env var to a valid model to resolve this.`
        );
        const fallbackResult = await this.client.models.generateContent({
          model: GEMINI_FALLBACK_MODEL,
          contents: chatContents,
          config,
        });
        return fallbackResult.text || "";
      }

      throw err;
    }
  }
}

class OpenAIProvider implements AIProvider {
  name = "openai";
  private client: OpenAI;

  constructor() {
    this.client = new OpenAI({
      apiKey: process.env.AI_INTEGRATIONS_OPENAI_API_KEY || "unconfigured",
      baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
    });
  }

  isConfigured(): boolean {
    return !!process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  }

  async chat(messages: { role: string; content: string }[], options?: ChatOptions): Promise<string> {
    const response = await this.client.chat.completions.create({
      model: options?.model || DEFAULT_MODELS.openai,
      messages: messages as any,
      temperature: options?.temperature ?? 0.7,
      max_tokens: options?.maxTokens,
      response_format: options?.responseFormat === "json" ? { type: "json_object" } : undefined,
    });

    return response.choices[0]?.message?.content || "";
  }
}

class HuggingFaceProvider implements AIProvider {
  name = "huggingface";
  private token: string;
  private model: string;

  constructor(token: string, model?: string) {
    this.token = token;
    this.model = model || DEFAULT_MODELS.huggingface;
  }

  isConfigured(): boolean {
    return !!this.token;
  }

  async chat(messages: { role: string; content: string }[], options?: ChatOptions): Promise<string> {
    const model = options?.model || this.model;
    // HF retired api-inference.huggingface.co (DNS dead) — router.huggingface.co
    // is the OpenAI-compatible successor endpoint.
    const url = `https://router.huggingface.co/v1/chat/completions`;

    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: model,
        messages: messages,
        max_tokens: options?.maxTokens || 2048,
        temperature: options?.temperature ?? 0.7,
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`HuggingFace API error: ${response.status} - ${error}`);
    }

    const data = await response.json();
    return data.choices?.[0]?.message?.content || "";
  }
}

class OllamaProvider implements AIProvider {
  name = "ollama";
  private baseUrl: string;
  private model: string;

  constructor(baseUrl: string, model?: string) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.model = model || DEFAULT_MODELS.ollama;
  }

  isConfigured(): boolean {
    return !!this.baseUrl;
  }

  async chat(messages: { role: string; content: string }[], options?: ChatOptions): Promise<string> {
    const response = await fetch(`${this.baseUrl}/api/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: options?.model || this.model,
        messages: messages,
        stream: false,
        options: {
          temperature: options?.temperature ?? 0.7,
          num_predict: options?.maxTokens,
        },
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Ollama API error: ${response.status} - ${error}`);
    }

    const data = await response.json();
    return data.message?.content || "";
  }
}

class OpenRouterProvider implements AIProvider {
  name = "openrouter";
  private apiKey: string;
  private model: string;

  constructor(apiKey: string, model?: string) {
    this.apiKey = apiKey;
    this.model = model || DEFAULT_MODELS.openrouter;
  }

  isConfigured(): boolean {
    return !!this.apiKey;
  }

  async chat(messages: { role: string; content: string }[], options?: ChatOptions): Promise<string> {
    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": process.env.REPLIT_DEPLOYMENT_URL || "https://synapse.replit.app",
        "X-Title": "Synapse Learning Platform",
      },
      body: JSON.stringify({
        model: options?.model || this.model,
        messages: messages,
        temperature: options?.temperature ?? 0.7,
        // Cap default spend: OpenRouter defaults max_tokens to 65536 when omitted,
        // which exceeds many users' key credit caps (402 "requires more credits").
        max_tokens: options?.maxTokens ?? 4096,
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`OpenRouter API error: ${response.status} - ${error}`);
    }

    const data = await response.json();
    return data.choices?.[0]?.message?.content || "";
  }
}

// ── OpenAI-compatible local servers: LM Studio, llama.cpp, vLLM, text-gen-webui ─
// All expose POST {baseUrl}/chat/completions with the OpenAI schema. LM Studio's
// default is http://localhost:1234/v1; llama.cpp server uses http://localhost:8080/v1.
// Local servers usually ignore the api key — any non-empty string works.
class OpenAICompatibleProvider implements AIProvider {
  name: string;
  private baseUrl: string;
  private apiKey: string;
  private model: string;

  constructor(name: string, baseUrl: string, apiKey: string, model?: string) {
    this.name = name;
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.apiKey = apiKey || "local";
    this.model = model || "local-model";
  }

  isConfigured(): boolean {
    return !!this.baseUrl;
  }

  async chat(messages: { role: string; content: string }[], options?: ChatOptions): Promise<string> {
    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: options?.model || this.model,
        messages: messages,
        temperature: options?.temperature ?? 0.7,
        max_tokens: options?.maxTokens || 4096,
        stream: false,
      }),
      // Local servers can be slow on first token while the model loads
      signal: AbortSignal.timeout(120_000),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`${this.name} API error: ${response.status} - ${error.slice(0, 300)}`);
    }

    const data = await response.json();
    return data.choices?.[0]?.message?.content || "";
  }
}

// ── GrokProvider — uses xAI's OpenAI-compatible API ─────────────────────────
class GrokProvider implements AIProvider {
  name = "grok";
  private client: OpenAI;
  private model: string;

  constructor() {
    this.client = new OpenAI({
      apiKey: process.env.XAI_API_KEY || "unconfigured",
      baseURL: "https://api.x.ai/v1",
    });
    this.model = XAI_COURSE_MODEL;
  }

  isConfigured(): boolean {
    return !!process.env.XAI_API_KEY;
  }

  async chat(messages: { role: string; content: string }[], options?: ChatOptions): Promise<string> {
    const model = options?.model || this.model;
    const response = await this.client.chat.completions.create({
      model,
      messages: messages as any,
      temperature: options?.temperature ?? 0.7,
      max_tokens: options?.maxTokens,
      response_format: options?.responseFormat === "json" ? { type: "json_object" } : undefined,
    });
    return response.choices[0]?.message?.content || "";
  }
}

const defaultOpenAIProvider = new OpenAIProvider();
const defaultGeminiProvider = new GeminiProvider();
const defaultGrokProvider = new GrokProvider();

export function getAIProvider(config: ProviderConfig): AIProvider {
  switch (config.provider) {
    case "gemini":
      return defaultGeminiProvider;

    case "huggingface":
      if (!config.huggingFaceToken) {
        console.warn("HuggingFace token not configured, falling back to Gemini");
        return defaultGeminiProvider;
      }
      return new HuggingFaceProvider(config.huggingFaceToken, config.preferredModel);

    case "ollama":
      if (!config.ollamaUrl) {
        console.warn("Ollama URL not configured, falling back to Gemini");
        return defaultGeminiProvider;
      }
      return new OllamaProvider(config.ollamaUrl, config.preferredModel);

    case "lmstudio":
      if (!config.lmStudioUrl) {
        console.warn("LM Studio URL not configured, falling back to Gemini");
        return defaultGeminiProvider;
      }
      return new OpenAICompatibleProvider("lmstudio", config.lmStudioUrl, "lm-studio", config.preferredModel);

    case "custom_openai":
      if (!config.customOpenaiUrl) {
        console.warn("Custom OpenAI-compatible URL not configured, falling back to Gemini");
        return defaultGeminiProvider;
      }
      return new OpenAICompatibleProvider("custom_openai", config.customOpenaiUrl, config.customOpenaiKey || "local", config.preferredModel);

    case "openrouter":
      if (!config.openRouterKey) {
        console.warn("OpenRouter key not configured, falling back to Gemini");
        return defaultGeminiProvider;
      }
      return new OpenRouterProvider(config.openRouterKey, config.preferredModel);

    case "openai":
    default:
      return defaultGeminiProvider;
  }
}

export function getDefaultProvider(): AIProvider {
  return defaultGeminiProvider;
}

/**
 * TWO-TIER AI ARCHITECTURE:
 *
 * 1. COURSE CONTENT (xAI Grok primary, Gemini fallback — platform pays)
 *    - Lesson units, roadmaps, practice tests, custom topics
 *    - Uses: getCourseContentProvider() or generateCourseContent()
 *    - Shared across all users, generated once and cached in database
 *    - Primary: GrokProvider (XAI_API_KEY required)
 *        Model: XAI_COURSE_MODEL env var (default: grok-4.20-reasoning)
 *    - Fallback: GeminiProvider — used automatically when XAI_API_KEY is absent
 *        or when xAI returns any error. Logs a warning so failures are never silent.
 *        Model: GEMINI_COURSE_MODEL env var (default: gemini-2.0-flash)
 *    - Note: infographic-generator.ts uses Gemini directly for IMAGE generation
 *        (raw PNG bytes via responseModalities). That path is separate and unchanged.
 *
 * 2. USER CHAT/Q&A (User's choice — user pays via their own API keys)
 *    - Interactive tutoring, follow-up questions, exploration
 *    - Uses: getUserChatProvider() with user's provider config
 *    - Personal to each user, unlimited if they use their own keys
 */

/**
 * Get the provider for generating shared course content.
 * Returns GrokProvider when XAI_API_KEY is set; falls back to GeminiProvider.
 * User preferences are always ignored for course content.
 */
export function getCourseContentProvider(): AIProvider {
  return defaultGrokProvider.isConfigured() ? defaultGrokProvider : defaultGeminiProvider;
}

/**
 * Generate course content. Uses Grok (xAI) as the primary engine when
 * XAI_API_KEY is set, automatically falling back to Gemini on any error.
 * Generated content is shared across all users and cached in the database.
 */
export async function generateCourseContent(
  messages: { role: string; content: string }[],
  options?: ChatOptions
): Promise<string> {
  if (!defaultGrokProvider.isConfigured()) {
    return defaultGeminiProvider.chat(messages, options);
  }

  try {
    return await defaultGrokProvider.chat(messages, options);
  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : String(err);
    console.warn(
      `[AI] Grok request failed (${errMsg.slice(0, 120)}) — falling back to Gemini. ` +
      `Check XAI_API_KEY or set XAI_COURSE_MODEL to a valid model.`
    );
    return defaultGeminiProvider.chat(messages, options);
  }
}

/**
 * Check if user has valid chat credentials configured.
 * Returns null if credentials are missing, provider config if valid.
 */
export function validateUserChatCredentials(config: ProviderConfig): { valid: boolean; missingCredential?: string; provider?: string } {
  switch (config.provider) {
    case "huggingface":
      if (!config.huggingFaceToken) {
        return { valid: false, missingCredential: "Hugging Face Access Token", provider: "huggingface" };
      }
      return { valid: true, provider: "huggingface" };

    case "ollama":
      if (!config.ollamaUrl) {
        return { valid: false, missingCredential: "Ollama Server URL", provider: "ollama" };
      }
      return { valid: true, provider: "ollama" };

    case "lmstudio":
      if (!config.lmStudioUrl) {
        return { valid: false, missingCredential: "LM Studio Server URL", provider: "lmstudio" };
      }
      return { valid: true, provider: "lmstudio" };

    case "custom_openai":
      if (!config.customOpenaiUrl) {
        return { valid: false, missingCredential: "OpenAI-compatible endpoint URL", provider: "custom_openai" };
      }
      return { valid: true, provider: "custom_openai" };

    case "openrouter":
      if (!config.openRouterKey) {
        return { valid: false, missingCredential: "OpenRouter API Key", provider: "openrouter" };
      }
      return { valid: true, provider: "openrouter" };

    case "xai":
      if (!config.xaiKey) {
        return { valid: false, missingCredential: "xAI / Grok API Key", provider: "xai" };
      }
      return { valid: true, provider: "xai" };

    case "gemini":
      if (!config.geminiKey) {
        return { valid: false, missingCredential: "Google Gemini API Key", provider: "gemini" };
      }
      return { valid: true, provider: "gemini" };

    case "anthropic":
      if (!config.anthropicKey) {
        return { valid: false, missingCredential: "Anthropic API Key", provider: "anthropic" };
      }
      return { valid: true, provider: "anthropic" };

    case "xai_oauth":
      if (!hasUsableOAuthSubscription(config.oauthSubscriptions, "xai_oauth")) {
        return { valid: false, missingCredential: "xAI Grok OAuth Subscription Login", provider: "xai_oauth" };
      }
      return { valid: true, provider: "xai_oauth" };

    case "nous_oauth":
      if (!hasUsableOAuthSubscription(config.oauthSubscriptions, "nous_oauth")) {
        return { valid: false, missingCredential: "Nous Portal Subscription Login", provider: "nous_oauth" };
      }
      return { valid: true, provider: "nous_oauth" };

    case "openai_codex":
      if (!hasUsableOAuthSubscription(config.oauthSubscriptions, "openai_codex")) {
        return { valid: false, missingCredential: "OpenAI ChatGPT / Codex Subscription Login", provider: "openai_codex" };
      }
      return { valid: true, provider: "openai_codex" };

    case "minimax_oauth":
      if (!hasUsableOAuthSubscription(config.oauthSubscriptions, "minimax_oauth")) {
        return { valid: false, missingCredential: "MiniMax OAuth Subscription Login", provider: "minimax_oauth" };
      }
      return { valid: true, provider: "minimax_oauth" };

    case "openai":
    default: {
      // Fallback: if user didn't switch preferredAiProvider dropdown away from "openai"
      // but DID paste a BYOK key or connect an OAuth subscription on their profile, honor it.
      const anyCheck = validateByokCredentials(config);
      if (anyCheck.valid) {
        return anyCheck;
      }
      return { valid: false, missingCredential: "AI provider credentials", provider: "none" };
    }
  }
}

/**
 * Get the provider for user chat/Q&A.
 * REQUIRES user's own credentials - does NOT fall back to platform Gemini.
 * Returns null if user hasn't configured valid credentials.
 */
export function getUserChatProvider(config: ProviderConfig): AIProvider | null {
  return getByokProvider(config);
}

// ── BYOK connection health check (Settings "Test Connection" button) ────────
// Per-provider reachability + auth validation. Uses lightweight probe endpoints
// (no generation, no token spend, no gated-model ambiguity) so a first-time
// user gets a fast, accurate "is my setup actually working" answer.
export interface ConnectionTestResult {
  ok: boolean;
  provider?: string;
  latencyMs?: number;
  message?: string;
  detail?: string;
}

export async function testByokConnection(config: ProviderConfig): Promise<ConnectionTestResult> {
  const started = Date.now();
  const done = (r: Omit<ConnectionTestResult, "latencyMs">): ConnectionTestResult => ({
    ...r,
    latencyMs: Date.now() - started,
  });
  const timeout = () => AbortSignal.timeout(15_000);

  try {
    switch (config.provider) {
      case "huggingface": {
        if (!config.huggingFaceToken) {
          return done({ ok: false, provider: "huggingface", message: "Missing Hugging Face token — paste it above, then test again." });
        }
        // /api/whoami-v2 validates the token without touching any (possibly gated) model.
        const r = await fetch("https://huggingface.co/api/whoami-v2", {
          headers: { Authorization: `Bearer ${config.huggingFaceToken}` },
          signal: timeout(),
        });
        if (r.ok) {
          const data = await r.json().catch(() => null);
          const name = data?.name || data?.fullname || null;
          return done({ ok: true, provider: "huggingface", detail: name ? `Token valid — signed in as ${name}` : "Token valid" });
        }
        return done({ ok: false, provider: "huggingface", message: `Hugging Face rejected that token (HTTP ${r.status}).` });
      }

      case "ollama": {
        if (!config.ollamaUrl) {
          return done({ ok: false, provider: "ollama", message: "Missing Ollama server URL — add it above, then test again." });
        }
        const base = config.ollamaUrl.replace(/\/+$/, "");
        const r = await fetch(`${base}/api/tags`, { signal: timeout() });
        if (r.ok) {
          const data = await r.json().catch(() => null);
          const models: string[] = Array.isArray(data?.models) ? data.models.map((m: any) => m.name) : [];
          return done({
            ok: true,
            provider: "ollama",
            detail: models.length ? `${models.length} model(s) ready: ${models.join(", ")}` : "Server reachable — pull a model with `ollama pull <name>`",
          });
        }
        return done({ ok: false, provider: "ollama", message: `Couldn't reach Ollama at ${base} (HTTP ${r.status}). Is it running?` });
      }

      case "lmstudio":
      case "custom_openai": {
        const url = config.provider === "lmstudio" ? config.lmStudioUrl : config.customOpenaiUrl;
        if (!url) {
          return done({ ok: false, provider: config.provider, message: "Missing server URL — add it above, then test again." });
        }
        const base = url.replace(/\/+$/, "");
        const key = config.provider === "lmstudio" ? "lm-studio" : config.customOpenaiKey || "local";
        const r = await fetch(`${base}/models`, {
          headers: { Authorization: `Bearer ${key}` },
          signal: timeout(),
        });
        if (r.ok) {
          return done({ ok: true, provider: config.provider, detail: "Endpoint reachable and responding" });
        }
        return done({
          ok: false,
          provider: config.provider,
          message: `Couldn't reach ${base}/models (HTTP ${r.status}). Confirm the server is running and the URL is correct.`,
        });
      }

      case "openrouter": {
        if (!config.openRouterKey) {
          return done({ ok: false, provider: "openrouter", message: "Missing OpenRouter API key — paste it above, then test again." });
        }
        const r = await fetch("https://openrouter.ai/api/v1/models", {
          headers: { Authorization: `Bearer ${config.openRouterKey}` },
          signal: timeout(),
        });
        if (r.ok) {
          return done({ ok: true, provider: "openrouter", detail: "Key valid — OpenRouter reachable" });
        }
        return done({ ok: false, provider: "openrouter", message: `OpenRouter rejected that key (HTTP ${r.status}).` });
      }

      case "xai": {
        if (!config.xaiKey) {
          return done({ ok: false, provider: "xai", message: "Missing xAI API key — paste it above, then test again." });
        }
        const r = await fetch("https://api.x.ai/v1/models", {
          headers: { Authorization: `Bearer ${config.xaiKey}` },
          signal: timeout(),
        });
        if (r.ok) {
          return done({ ok: true, provider: "xai", detail: "Key valid — xAI Grok reachable" });
        }
        return done({ ok: false, provider: "xai", message: `xAI rejected that key (HTTP ${r.status}).` });
      }

      case "gemini": {
        if (!config.geminiKey) {
          return done({ ok: false, provider: "gemini", message: "Missing Google Gemini API key — paste it above, then test again." });
        }
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(config.geminiKey)}`, {
          signal: timeout(),
        });
        if (r.ok) {
          return done({ ok: true, provider: "gemini", detail: "Key valid — Google Gemini reachable" });
        }
        return done({ ok: false, provider: "gemini", message: `Google Gemini rejected that key (HTTP ${r.status}).` });
      }

      case "anthropic": {
        if (!config.anthropicKey) {
          return done({ ok: false, provider: "anthropic", message: "Missing Anthropic API key — paste it above, then test again." });
        }
        const r = await fetch("https://api.anthropic.com/v1/models", {
          headers: {
            "x-api-key": config.anthropicKey,
            "anthropic-version": "2023-06-01",
          },
          signal: timeout(),
        });
        if (r.ok) {
          return done({ ok: true, provider: "anthropic", detail: "Key valid — Anthropic Claude reachable" });
        }
        return done({ ok: false, provider: "anthropic", message: `Anthropic rejected that key (HTTP ${r.status}).` });
      }

      case "xai_oauth": {
        if (!hasUsableOAuthSubscription(config.oauthSubscriptions, "xai_oauth")) {
          return done({ ok: false, provider: "xai_oauth", message: "Not signed in to xAI Grok OAuth — click Sign In above first." });
        }
        const creds = await resolveOAuthRuntimeCredentials(config.userId, "xai_oauth", config.oauthSubscriptions);
        const r = await fetch(`${creds.inferenceBaseUrl}/models`, {
          headers: { Authorization: `Bearer ${creds.accessToken}` },
          signal: timeout(),
        });
        if (r.ok) {
          return done({
            ok: true,
            provider: "xai_oauth",
            detail: `xAI Grok OAuth active${creds.accountLabel ? ` (${creds.accountLabel})` : ""}`,
          });
        }
        return done({
          ok: false,
          provider: "xai_oauth",
          message:
            r.status === 403
              ? "xAI returned HTTP 403 — your account tier may not include OAuth API access. Use an xAI API Key (xai-...) or upgrade to SuperGrok."
              : `xAI OAuth check failed (HTTP ${r.status}). Try reconnecting in Settings.`,
        });
      }

      case "nous_oauth": {
        if (!hasUsableOAuthSubscription(config.oauthSubscriptions, "nous_oauth")) {
          return done({ ok: false, provider: "nous_oauth", message: "Not signed in to Nous Portal — click Sign In above first." });
        }
        const creds = await resolveOAuthRuntimeCredentials(config.userId, "nous_oauth", config.oauthSubscriptions);
        const r = await fetch(`${creds.inferenceBaseUrl}/models`, {
          headers: { Authorization: `Bearer ${creds.accessToken}` },
          signal: timeout(),
        });
        if (r.ok) {
          return done({
            ok: true,
            provider: "nous_oauth",
            detail: `Nous Portal subscription active${creds.accountLabel ? ` (${creds.accountLabel})` : ""}`,
          });
        }
        return done({ ok: false, provider: "nous_oauth", message: `Nous Portal rejected the token (HTTP ${r.status}). Reconnect in Settings.` });
      }

      case "openai_codex": {
        if (!hasUsableOAuthSubscription(config.oauthSubscriptions, "openai_codex")) {
          return done({ ok: false, provider: "openai_codex", message: "Not signed in to OpenAI ChatGPT / Codex — click Sign In above first." });
        }
        const creds = await resolveOAuthRuntimeCredentials(config.userId, "openai_codex", config.oauthSubscriptions);
        const usageUrl = `${creds.inferenceBaseUrl.replace(/\/codex$/, "")}/wham/usage`;
        const r = await fetch(usageUrl, {
          headers: {
            Authorization: `Bearer ${creds.accessToken}`,
            Accept: "application/json",
            ...buildCodexAccountHeaders(creds.accessToken),
          },
          signal: timeout(),
        }).catch(() => null);
        if (r && r.ok) {
          return done({
            ok: true,
            provider: "openai_codex",
            detail: `ChatGPT Codex subscription active${creds.accountLabel ? ` (${creds.accountLabel})` : ""}`,
          });
        }
        // Even if the usage probe endpoint changes, a freshly verified non-expired JWT is ready
        if (creds.accessToken) {
          return done({
            ok: true,
            provider: "openai_codex",
            detail: `ChatGPT OAuth token valid${creds.accountLabel ? ` (${creds.accountLabel})` : ""}`,
          });
        }
        return done({ ok: false, provider: "openai_codex", message: "OpenAI Codex token validation failed." });
      }

      case "minimax_oauth": {
        if (!hasUsableOAuthSubscription(config.oauthSubscriptions, "minimax_oauth")) {
          return done({ ok: false, provider: "minimax_oauth", message: "Not signed in to MiniMax OAuth — click Sign In above first." });
        }
        const creds = await resolveOAuthRuntimeCredentials(config.userId, "minimax_oauth", config.oauthSubscriptions);
        if (creds.accessToken) {
          return done({
            ok: true,
            provider: "minimax_oauth",
            detail: "MiniMax OAuth subscription active and ready",
          });
        }
        return done({ ok: false, provider: "minimax_oauth", message: "MiniMax OAuth token validation failed." });
      }

      case "synapse_credits": {
        const { isCreditsInferenceConfigured, getUserCreditSummary, MICROS_PER_USD } = await import("./credits-router");
        if (!isCreditsInferenceConfigured()) {
          return done({
            ok: false,
            provider: "synapse_credits",
            message: "Platform Prepaid Credits inference is not configured on this server yet.",
          });
        }
        if (!config.userId) {
          return done({ ok: false, provider: "synapse_credits", message: "Sign in to check your Prepaid Credits wallet." });
        }
        const summary = await getUserCreditSummary(config.userId);
        if (summary.balanceMicros < 1_500) {
          return done({
            ok: false,
            provider: "synapse_credits",
            message: `Your Prepaid Credits balance is $${(summary.balanceMicros / MICROS_PER_USD).toFixed(2)}. Purchase a credit pack above or connect a free BYOC/BYOS provider.`,
          });
        }
        return done({
          ok: true,
          provider: "synapse_credits",
          detail: `Synapse Prepaid Credits active — $${(summary.balanceMicros / MICROS_PER_USD).toFixed(2)} available (${summary.creditTierPreference} tier)`,
        });
      }

      default:
        return done({
          ok: false,
          message: "Select Synapse Prepaid Credits or an AI provider (xAI, Gemini, Anthropic, OpenRouter, Hugging Face, Ollama, LM Studio, or OpenAI-compatible) and add its credentials, then test.",
        });
    }
  } catch (err: unknown) {
    const e = err as any;
    const name = e?.name || "";
    const cause = e?.cause?.code || "";
    const raw = e?.message || String(err);
    if (name === "TimeoutError" || name === "AbortError" || cause === "UND_ERR_CONNECT_TIMEOUT") {
      return done({ ok: false, message: "Connection timed out. Check the URL and your network, then try again." });
    }
    if (cause === "ECONNREFUSED" || raw.includes("fetch failed")) {
      return done({ ok: false, message: "Could not connect — is the server running at that address? (connection refused)" });
    }
    return done({ ok: false, message: raw.slice(0, 300) });
  }
}

// ── BYOK (Bring Your Own Key) Provider Factory ──────────────────────────────
// Phase 1.3: User's keys pay for content generation, not the platform.
// Priority: user's BYOK key → community pool (capped) → reject with 402.

class ByokGrokProvider implements AIProvider {
  name = "grok-byok";
  private client: OpenAI;
  private model: string;

  constructor(apiKey: string, model?: string) {
    this.client = new OpenAI({
      apiKey,
      baseURL: "https://api.x.ai/v1",
    });
    this.model = model || XAI_COURSE_MODEL;
  }

  isConfigured(): boolean { return true; }

  async chat(messages: { role: string; content: string }[], options?: ChatOptions): Promise<string> {
    const model = options?.model || this.model;
    const response = await this.client.chat.completions.create({
      model,
      messages: messages as any,
      temperature: options?.temperature ?? 0.7,
      max_tokens: options?.maxTokens,
      response_format: options?.responseFormat === "json" ? { type: "json_object" } : undefined,
    });
    return response.choices[0]?.message?.content || "";
  }
}

class ByokGeminiProvider implements AIProvider {
  name = "gemini-byok";
  private client: GoogleGenAI;
  private model: string;

  constructor(apiKey: string, model?: string) {
    this.client = new GoogleGenAI({ apiKey });
    this.model = model || "gemini-2.5-flash";
  }

  isConfigured(): boolean { return true; }

  async chat(messages: { role: string; content: string }[], options?: ChatOptions): Promise<string> {
    const modelName = options?.model || this.model || DEFAULT_MODELS.gemini;
    const chatContents = messages.map(m => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));
    const config: Record<string, unknown> = {
      temperature: options?.temperature ?? 0.7,
    };
    if (options?.maxTokens) config.maxOutputTokens = options.maxTokens;
    if (options?.responseFormat === "json") config.responseMimeType = "application/json";

    const result = await this.client.models.generateContent({
      model: modelName,
      contents: chatContents,
      config,
    });
    return result.text || "";
  }
}

class ByokAnthropicProvider implements AIProvider {
  name = "anthropic-byok";
  private apiKey: string;
  private model: string;

  constructor(apiKey: string, model?: string) {
    this.apiKey = apiKey;
    this.model = model || "claude-sonnet-4-20250514";
  }

  isConfigured(): boolean { return true; }

  async chat(messages: { role: string; content: string }[], options?: ChatOptions): Promise<string> {
    const systemMsgs = messages.filter(m => m.role === "system").map(m => m.content).join("\n\n");
    const nonSystem = messages.filter(m => m.role !== "system").map(m => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: m.content,
    }));

    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: options?.model || this.model,
        max_tokens: options?.maxTokens || 4096,
        temperature: options?.temperature ?? 0.7,
        ...(systemMsgs ? { system: systemMsgs } : {}),
        messages: nonSystem.length > 0 ? nonSystem : [{ role: "user", content: systemMsgs || "Hello" }],
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Anthropic API error: ${response.status} - ${error.slice(0, 300)}`);
    }

    const data = await response.json();
    const block = Array.isArray(data?.content) ? data.content.find((b: any) => b.type === "text") : null;
    return block?.text || "";
  }
}

class OAuthSubscriptionProvider implements AIProvider {
  name: string;
  private providerId: OAuthSubscriptionProviderId;
  private userId?: string;
  private oauthSubscriptions?: StoredOAuthSubscriptionsMap;
  private preferredModel?: string;

  constructor(
    providerId: OAuthSubscriptionProviderId,
    userId?: string,
    oauthSubscriptions?: StoredOAuthSubscriptionsMap,
    preferredModel?: string,
  ) {
    this.providerId = providerId;
    this.name = `${providerId}-byos`;
    this.userId = userId;
    this.oauthSubscriptions = oauthSubscriptions;
    this.preferredModel = preferredModel;
  }

  isConfigured(): boolean {
    return hasUsableOAuthSubscription(this.oauthSubscriptions, this.providerId);
  }

  async chat(messages: { role: string; content: string }[], options?: ChatOptions): Promise<string> {
    return this.executeWithRefreshRetry(messages, options, false);
  }

  private async executeWithRefreshRetry(
    messages: { role: string; content: string }[],
    options: ChatOptions | undefined,
    forceRefresh: boolean,
  ): Promise<string> {
    const creds = await resolveOAuthRuntimeCredentials(
      this.userId,
      this.providerId,
      this.oauthSubscriptions,
      { forceRefresh },
    );

    try {
      if (this.providerId === "openai_codex") {
        const model = options?.model || this.preferredModel || CODEX_DEFAULT_MODEL;
        return await callCodexResponsesApi(creds.accessToken, messages, {
          model,
          responseFormat: options?.responseFormat,
          baseUrl: creds.inferenceBaseUrl,
        });
      }

      if (this.providerId === "minimax_oauth") {
        const model = options?.model || this.preferredModel || MINIMAX_DEFAULT_MODEL;
        const systemMsgs = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
        const nonSystem = messages
          .filter((m) => m.role !== "system")
          .map((m) => ({
            role: m.role === "assistant" ? "assistant" : "user",
            content: m.content,
          }));

        const resp = await fetch(`${creds.inferenceBaseUrl.replace(/\/+$/, "")}/v1/messages`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${creds.accessToken}`,
            "anthropic-version": "2023-06-01",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model,
            max_tokens: options?.maxTokens || 4096,
            temperature: options?.temperature ?? 0.7,
            ...(systemMsgs ? { system: systemMsgs } : {}),
            messages: nonSystem.length > 0 ? nonSystem : [{ role: "user", content: systemMsgs || "Hello" }],
          }),
          signal: AbortSignal.timeout(120_000),
        });

        if (resp.status === 401 && !forceRefresh && this.userId) {
          return this.executeWithRefreshRetry(messages, options, true);
        }
        if (!resp.ok) {
          const errText = await resp.text();
          throw new Error(`MiniMax OAuth API error (${resp.status}): ${errText.slice(0, 300)}`);
        }
        const data = await resp.json();
        const block = Array.isArray(data?.content) ? data.content.find((b: any) => b.type === "text") : null;
        return block?.text || "";
      }

      // OpenAI-compatible OAuth endpoints: xai_oauth (https://api.x.ai/v1) and nous_oauth (https://inference-api.nousresearch.com/v1)
      const defaultModel = this.providerId === "xai_oauth" ? XAI_DEFAULT_MODEL : NOUS_DEFAULT_MODEL;
      const model = options?.model || this.preferredModel || defaultModel;

      const resp = await fetch(`${creds.inferenceBaseUrl.replace(/\/+$/, "")}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${creds.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          messages,
          temperature: options?.temperature ?? 0.7,
          max_tokens: options?.maxTokens || 4096,
          ...(options?.responseFormat === "json" ? { response_format: { type: "json_object" } } : {}),
        }),
        signal: AbortSignal.timeout(120_000),
      });

      if (resp.status === 401 && !forceRefresh && this.userId) {
        return this.executeWithRefreshRetry(messages, options, true);
      }
      if (!resp.ok) {
        const errText = await resp.text();
        throw new Error(`${this.providerId} API error (${resp.status}): ${errText.slice(0, 300)}`);
      }
      const data = await resp.json();
      return data.choices?.[0]?.message?.content || "";
    } catch (err: any) {
      if (!forceRefresh && this.userId && String(err?.message || "").includes("(401)")) {
        return this.executeWithRefreshRetry(messages, options, true);
      }
      throw err;
    }
  }
}

/**
 * Check if user has any BYOK or BYOS OAuth subscription credentials configured.
 */
export function validateByokCredentials(config: ProviderConfig): { valid: boolean; missingCredential?: string; provider?: string } {
  // Check connected OAuth subscriptions first if selected, or any available key/subscription
  for (const oauthId of OAUTH_SUBSCRIPTION_PROVIDER_IDS) {
    if (config.provider === oauthId && hasUsableOAuthSubscription(config.oauthSubscriptions, oauthId)) {
      return { valid: true, provider: oauthId };
    }
  }
  if (config.xaiKey) return { valid: true, provider: "xai" };
  if (config.geminiKey) return { valid: true, provider: "gemini" };
  if (config.openRouterKey) return { valid: true, provider: "openrouter" };
  if (config.anthropicKey) return { valid: true, provider: "anthropic" };
  if (config.huggingFaceToken) return { valid: true, provider: "huggingface" };
  if (config.ollamaUrl) return { valid: true, provider: "ollama" };
  if (config.lmStudioUrl) return { valid: true, provider: "lmstudio" };
  if (config.customOpenaiUrl) return { valid: true, provider: "custom_openai" };
  const connectedOAuth = firstConnectedOAuthProvider(config.oauthSubscriptions);
  if (connectedOAuth) return { valid: true, provider: connectedOAuth };

  return {
    valid: false,
    missingCredential:
      "AI subscription login (xAI Grok, Nous Portal, OpenAI ChatGPT Codex, MiniMax) or API key (xAI, Gemini, OpenRouter, Anthropic, HuggingFace, Ollama, LM Studio)",
    provider: "none",
  };
}

/**
 * Get a BYOK or BYOS OAuth provider for content generation.
 * Uses user's own subscription or key, never falls back to platform keys.
 * Returns null if user has no valid BYOC credentials.
 */
export function getByokProvider(config: ProviderConfig): AIProvider | null {
  // Honor the user's selected provider first when its credential exists —
  // silently picking a different provider ignores their choice (and their
  // preferredModel, which is provider-specific).
  switch (config.provider) {
    case "xai_oauth":
    case "nous_oauth":
    case "openai_codex":
    case "minimax_oauth":
      if (hasUsableOAuthSubscription(config.oauthSubscriptions, config.provider)) {
        return new OAuthSubscriptionProvider(
          config.provider,
          config.userId,
          config.oauthSubscriptions,
          config.preferredModel,
        );
      }
      break;
    case "huggingface":
      if (config.huggingFaceToken) return new HuggingFaceProvider(config.huggingFaceToken, config.preferredModel);
      break;
    case "ollama":
      if (config.ollamaUrl) return new OllamaProvider(config.ollamaUrl, config.preferredModel);
      break;
    case "lmstudio":
      if (config.lmStudioUrl) return new OpenAICompatibleProvider("lmstudio", config.lmStudioUrl, "lm-studio", config.preferredModel);
      break;
    case "custom_openai":
      if (config.customOpenaiUrl) return new OpenAICompatibleProvider("custom_openai", config.customOpenaiUrl, config.customOpenaiKey || "local", config.preferredModel);
      break;
    case "openrouter":
      if (config.openRouterKey) return new OpenRouterProvider(config.openRouterKey, config.preferredModel);
      break;
    case "xai":
      if (config.xaiKey) return new ByokGrokProvider(config.xaiKey, config.preferredModel);
      break;
    case "gemini":
      if (config.geminiKey) return new ByokGeminiProvider(config.geminiKey, config.preferredModel);
      break;
    case "anthropic":
      if (config.anthropicKey) return new ByokAnthropicProvider(config.anthropicKey, config.preferredModel);
      break;
  }

  // Fallback priority scan: OAuth subscriptions → xAI → Gemini → OpenRouter → Anthropic → HuggingFace → Ollama → LM Studio → custom
  const connectedOAuth = firstConnectedOAuthProvider(config.oauthSubscriptions);
  if (connectedOAuth) {
    return new OAuthSubscriptionProvider(
      connectedOAuth,
      config.userId,
      config.oauthSubscriptions,
      config.preferredModel,
    );
  }
  if (config.xaiKey) {
    return new ByokGrokProvider(config.xaiKey, config.preferredModel);
  }
  if (config.geminiKey) {
    return new ByokGeminiProvider(config.geminiKey, config.preferredModel);
  }
  if (config.openRouterKey) {
    return new OpenRouterProvider(config.openRouterKey, config.preferredModel);
  }
  if (config.anthropicKey) {
    return new ByokAnthropicProvider(config.anthropicKey, config.preferredModel);
  }
  if (config.huggingFaceToken) {
    return new HuggingFaceProvider(config.huggingFaceToken, config.preferredModel);
  }
  if (config.ollamaUrl) {
    return new OllamaProvider(config.ollamaUrl, config.preferredModel);
  }
  if (config.lmStudioUrl) {
    return new OpenAICompatibleProvider("lmstudio", config.lmStudioUrl, "lm-studio", config.preferredModel);
  }
  if (config.customOpenaiUrl) {
    return new OpenAICompatibleProvider("custom_openai", config.customOpenaiUrl, config.customOpenaiKey || "local", config.preferredModel);
  }
  return null;
}

/**
 * Check whether the learner has ANY valid generation source: either BYOC/BYOS
 * credentials OR a usable Synapse Prepaid Credits balance.
 */
export async function hasByokOrCredits(config?: ProviderConfig | null): Promise<boolean> {
  if (!config) return false;
  if (config.provider === "synapse_credits") {
    if (config.userId) {
      const { hasUsableCreditBalance } = await import("./credits-router");
      if (await hasUsableCreditBalance(config.userId)) return true;
    }
    return validateByokCredentials(config).valid;
  }
  if (validateByokCredentials(config).valid) return true;
  if (config.userId) {
    const { hasUsableCreditBalance } = await import("./credits-router");
    return hasUsableCreditBalance(config.userId);
  }
  return false;
}

/**
 * Generate content using ONLY the learner's BYOC keys or BYOS OAuth subscriptions,
 * or optional Synapse Prepaid Credits. No platform free-pool fallback.
 *
 * For Hermes-authored content, use POST /api/learn/ingest instead —
 * generation happens in Hermes; Synapse only stores the result.
 */
export async function generateByokOrPool(
  messages: { role: string; content: string }[],
  config: ProviderConfig,
  options?: ChatOptions
): Promise<{ content: string; source: "byok" | "pool" | "credits"; provider: string; modelUsed?: string }> {
  const preferCredits = config.provider === "synapse_credits";
  const byokCheck = validateByokCredentials(config);

  // Priority 1: Learner's own BYOC key / BYOS OAuth subscription ($0 platform cost)
  if (!preferCredits && byokCheck.valid) {
    const provider = getByokProvider(config);
    if (provider) {
      try {
        const content = await provider.chat(messages, options);
        return {
          content,
          source: "byok",
          provider: provider.name,
          modelUsed: options?.model || config.preferredModel || undefined,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(
          `Your BYOC provider (${provider.name}) failed: ${msg}. ` +
            `Fix the subscription/key/model in Settings, or author the course in Hermes and upload it.`
        );
      }
    }
  }

  // Priority 2 (Optional): Learner's Prepaid Credits Wallet via OpenRouter Mode-Router
  if (config.userId) {
    const {
      isCreditsInferenceConfigured,
      hasUsableCreditBalance,
      getUserCreditSummary,
      executeCreditBackedChat,
      MICROS_PER_USD,
    } = await import("./credits-router");
    if (await hasUsableCreditBalance(config.userId)) {
      const res = await executeCreditBackedChat({
        userId: config.userId,
        mode: options?.creditMode || "technical_course",
        messages,
        options,
        description: options?.creditDescription || "Course generation",
      });
      return {
        content: res.content,
        source: "credits",
        provider: "synapse_credits",
        modelUsed: res.modelUsed,
      };
    }
    if (preferCredits) {
      if (!isCreditsInferenceConfigured()) {
        throw new Error("CREDITS_NOT_CONFIGURED: Platform Prepaid Credits inference is not configured on this server yet.");
      }
      const summary = await getUserCreditSummary(config.userId);
      throw new Error(
        `INSUFFICIENT_CREDITS: Your Prepaid Credits balance is $${(summary.balanceMicros / MICROS_PER_USD).toFixed(4)}. Top up in Settings or switch to a BYOC/BYOS provider.`,
      );
    }
  }

  throw new Error(
    "BYOC_REQUIRED: Connect a subscription (xAI Grok, Nous Portal, OpenAI ChatGPT, MiniMax) or add an AI key in Settings, " +
      "top up optional Prepaid Credits, or use Hermes Agent to author the course and upload it via a personal access token."
  );
}

/**
 * Build ProviderConfig from a user_profiles row (BYOC + BYOS OAuth subscriptions).
 */
export function providerConfigFromProfile(profile: {
  userId?: string | null;
  preferredAiProvider?: string | null;
  preferredModel?: string | null;
  huggingFaceToken?: string | null;
  ollamaUrl?: string | null;
  lmStudioUrl?: string | null;
  customOpenaiUrl?: string | null;
  customOpenaiKey?: string | null;
  openRouterKey?: string | null;
  xaiKey?: string | null;
  anthropicKey?: string | null;
  geminiKey?: string | null;
  oauthSubscriptions?: unknown;
} | null | undefined): ProviderConfig {
  return {
    provider: (profile?.preferredAiProvider as ProviderConfig["provider"]) || "openai",
    userId: profile?.userId || undefined,
    preferredModel: profile?.preferredModel || undefined,
    huggingFaceToken: profile?.huggingFaceToken || undefined,
    ollamaUrl: profile?.ollamaUrl || undefined,
    lmStudioUrl: profile?.lmStudioUrl || undefined,
    customOpenaiUrl: profile?.customOpenaiUrl || undefined,
    customOpenaiKey: profile?.customOpenaiKey || undefined,
    openRouterKey: profile?.openRouterKey || undefined,
    xaiKey: profile?.xaiKey || undefined,
    anthropicKey: profile?.anthropicKey || undefined,
    geminiKey: profile?.geminiKey || undefined,
    oauthSubscriptions:
      profile?.oauthSubscriptions && typeof profile.oauthSubscriptions === "object"
        ? (profile.oauthSubscriptions as StoredOAuthSubscriptionsMap)
        : undefined,
  };
}

export interface DiscoveredModelOption {
  id: string;
  label?: string;
  detail?: string;
  verified?: boolean;
}

const CURATED_PROVIDER_MODELS: Record<string, DiscoveredModelOption[]> = {
  openrouter: [
    { id: "google/gemini-3.1-flash-lite", label: "Gemini 3.1 Flash Lite", detail: "Fast & affordable general default" },
    { id: "google/gemini-3.8-flash", label: "Gemini 3.8 Flash", detail: "Strong reasoning Flash" },
    { id: "google/gemini-4-hydrogen", label: "Gemini 4 Hydrogen", detail: "High-value STEM & coding" },
    { id: "google/gemini-4-neon", label: "Gemini 4 Neon", detail: "Frontier STEM & curriculum authoring" },
    { id: "google/gemini-2.5-flash-lite", label: "Gemini 2.5 Flash Lite", detail: "Ultra-low cost" },
    { id: "deepseek/deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash", detail: "High value open-weights" },
    { id: "anthropic/claude-haiku-5.5", label: "Claude Haiku 5.5", detail: "Fast precision writing & coding" },
    { id: "anthropic/claude-sonnet-5.5", label: "Claude Sonnet 5.5", detail: "High-precision writing & coding" },
    { id: "openai/gpt-4o-mini", label: "GPT-4o Mini", detail: "Low cost, reliable JSON" },
    { id: "openai/gpt-4.1-mini", label: "GPT-4.1 Mini", detail: "Strong instruction following" },
  ],
  xai: [
    { id: "grok-3-mini", label: "Grok 3 Mini", detail: "Fast reasoning default" },
    { id: "grok-3", label: "Grok 3", detail: "Flagship general reasoning" },
    { id: "grok-4", label: "Grok 4", detail: "Frontier STEM & analysis" },
    { id: "grok-4.20-reasoning", label: "Grok 4.20 Reasoning", detail: "Deep course authoring" },
  ],
  xai_oauth: [
    { id: "grok-3-mini", label: "Grok 3 Mini", detail: "Fast reasoning default" },
    { id: "grok-3", label: "Grok 3", detail: "Flagship reasoning" },
    { id: "grok-4", label: "Grok 4", detail: "Frontier STEM" },
    { id: "grok-4.20-reasoning", label: "Grok 4.20 Reasoning", detail: "Deep course authoring" },
  ],
  gemini: [
    { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash", detail: "Fast, free-tier friendly default" },
    { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", detail: "Deep STEM & derivation accuracy" },
    { id: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash Lite", detail: "Ultra-fast, lowest cost" },
    { id: "gemini-2.0-flash", label: "Gemini 2.0 Flash", detail: "Stable fallback" },
  ],
  anthropic: [
    { id: "claude-sonnet-4-20250514", label: "Claude Sonnet 4", detail: "Balanced coding & teaching default" },
    { id: "claude-opus-4-20250514", label: "Claude Opus 4", detail: "Frontier depth & rigor" },
    { id: "claude-3-7-sonnet-20250219", label: "Claude 3.7 Sonnet", detail: "Hybrid reasoning" },
    { id: "claude-3-5-haiku-20241022", label: "Claude 3.5 Haiku", detail: "Fast & economical" },
  ],
  huggingface: [
    { id: "meta-llama/Llama-3.3-70B-Instruct", label: "Llama 3.3 70B Instruct", detail: "Default general model" },
    { id: "Qwen/Qwen2.5-72B-Instruct", label: "Qwen 2.5 72B Instruct", detail: "Strong STEM & coding" },
    { id: "deepseek-ai/DeepSeek-R1", label: "DeepSeek R1", detail: "Reasoning model" },
    { id: "mistralai/Mistral-Small-24B-Instruct-2501", label: "Mistral Small 24B", detail: "Fast open model" },
  ],
  ollama: [
    { id: "llama3.2", label: "llama3.2", detail: "Lightweight local default" },
    { id: "qwen2.5:14b", label: "qwen2.5:14b", detail: "Strong local STEM & JSON" },
    { id: "qwen3:14b", label: "qwen3:14b", detail: "Modern local reasoning" },
    { id: "deepseek-r1:14b", label: "deepseek-r1:14b", detail: "Local reasoning" },
    { id: "gemma3:12b", label: "gemma3:12b", detail: "Fast local general" },
  ],
  lmstudio: [
    { id: "local-model", label: "Currently loaded model", detail: "Leave blank or use loaded model" },
    { id: "qwen2.5-14b-instruct", label: "qwen2.5-14b-instruct", detail: "Common local instruct model" },
    { id: "llama-3.3-70b-instruct", label: "llama-3.3-70b-instruct", detail: "Large local model" },
  ],
  custom_openai: [
    { id: "default", label: "Server default", detail: "Uses endpoint's active model" },
  ],
  nous_oauth: [
    { id: "deepseek/deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash", detail: "Nous Portal default" },
    { id: "moonshotai/kimi-k2.6", label: "Kimi K2.6", detail: "Long-context reasoning" },
    { id: "Hermes-4-70B", label: "Hermes 4 70B", detail: "Nous Research flagship" },
  ],
  openai_codex: [
    { id: "gpt-5.4", label: "GPT-5.4", detail: "ChatGPT Codex default" },
    { id: "gpt-5.3-codex", label: "GPT-5.3 Codex", detail: "Coding & STEM specialist" },
    { id: "o4-mini", label: "o4-mini", detail: "Fast reasoning" },
  ],
  minimax_oauth: [
    { id: "MiniMax-M2.5", label: "MiniMax M2.5", detail: "MiniMax default" },
    { id: "MiniMax-M2.5-highspeed", label: "MiniMax M2.5 Highspeed", detail: "Low-latency variant" },
  ],
};

function mergeCuratedAndLive(
  live: DiscoveredModelOption[],
  curated: DiscoveredModelOption[],
): DiscoveredModelOption[] {
  const seen = new Set<string>();
  const out: DiscoveredModelOption[] = [];
  for (const m of live) {
    if (!m.id || seen.has(m.id)) continue;
    seen.add(m.id);
    out.push({ ...m, verified: true });
  }
  for (const c of curated) {
    if (!c.id || seen.has(c.id)) continue;
    seen.add(c.id);
    out.push(c);
  }
  return out;
}

/**
 * Discover validated models for a provider: queries the provider's live /models (or /api/tags)
 * endpoint when reachable/configured, falling back gracefully to curated provider models.
 */
export async function discoverProviderModels(
  config: ProviderConfig,
  providerOverride?: string,
): Promise<{ models: DiscoveredModelOption[]; source: "live" | "curated"; note?: string }> {
  const target = (providerOverride || config.provider || "openrouter").trim();
  const curated = CURATED_PROVIDER_MODELS[target] || [];
  const timeout = () => AbortSignal.timeout(8_000);

  try {
    if (target === "openrouter" || target === "openrouter_credits") {
      const { getOpenRouterModelCatalog } = await import("./credits-router");
      const catalog = await getOpenRouterModelCatalog();
      if (catalog.length > 0) {
        const live: DiscoveredModelOption[] = catalog.map((m) => ({
          id: m.id,
          label: m.name !== m.id ? m.name : undefined,
          detail: `$${m.promptUsdPer1M}/$${m.completionUsdPer1M} per 1M${m.contextLength ? ` · ${Math.round(m.contextLength / 1000)}k ctx` : ""}`,
          verified: true,
        }));
        return { models: live, source: "live", note: `${live.length} live OpenRouter models with real-time pricing` };
      }
      return { models: CURATED_PROVIDER_MODELS.openrouter, source: "curated" };
    }

    if (target === "ollama" && config.ollamaUrl) {
      const base = config.ollamaUrl.replace(/\/+$/, "");
      const r = await fetch(`${base}/api/tags`, { signal: timeout() });
      if (r.ok) {
        const data: any = await r.json().catch(() => null);
        const live: DiscoveredModelOption[] = Array.isArray(data?.models)
          ? data.models.map((m: any) => ({
              id: String(m.name || m.model || ""),
              detail: m.details?.parameter_size ? `Local · ${m.details.parameter_size}` : "Installed on your Ollama",
              verified: true,
            })).filter((m: DiscoveredModelOption) => m.id)
          : [];
        if (live.length > 0) {
          return { models: mergeCuratedAndLive(live, curated), source: "live", note: `${live.length} model(s) detected on your Ollama server` };
        }
      }
    }

    if ((target === "lmstudio" && config.lmStudioUrl) || (target === "custom_openai" && config.customOpenaiUrl)) {
      const base = (target === "lmstudio" ? config.lmStudioUrl! : config.customOpenaiUrl!).replace(/\/+$/, "");
      const key = target === "lmstudio" ? "lm-studio" : config.customOpenaiKey || "local";
      const r = await fetch(`${base}/models`, {
        headers: { Authorization: `Bearer ${key}` },
        signal: timeout(),
      });
      if (r.ok) {
        const data: any = await r.json().catch(() => null);
        const arr = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
        const live: DiscoveredModelOption[] = arr
          .map((m: any) => ({
            id: String(m?.id || m || ""),
            detail: "Detected on endpoint",
            verified: true,
          }))
          .filter((m: DiscoveredModelOption) => m.id);
        if (live.length > 0) {
          return { models: mergeCuratedAndLive(live, curated), source: "live", note: `${live.length} model(s) reported by server` };
        }
      }
    }

    if (target === "xai" && config.xaiKey) {
      const r = await fetch("https://api.x.ai/v1/models", {
        headers: { Authorization: `Bearer ${config.xaiKey}` },
        signal: timeout(),
      });
      if (r.ok) {
        const data: any = await r.json().catch(() => null);
        const live: DiscoveredModelOption[] = (Array.isArray(data?.data) ? data.data : [])
          .map((m: any) => ({ id: String(m?.id || ""), detail: "xAI API", verified: true }))
          .filter((m: DiscoveredModelOption) => m.id);
        if (live.length > 0) {
          return { models: mergeCuratedAndLive(live, curated), source: "live", note: `${live.length} live xAI models` };
        }
      }
    }

    if (target === "xai_oauth" && hasUsableOAuthSubscription(config.oauthSubscriptions, "xai_oauth")) {
      const creds = await resolveOAuthRuntimeCredentials(config.userId, "xai_oauth", config.oauthSubscriptions);
      const r = await fetch(`${creds.inferenceBaseUrl}/models`, {
        headers: { Authorization: `Bearer ${creds.accessToken}` },
        signal: timeout(),
      });
      if (r.ok) {
        const data: any = await r.json().catch(() => null);
        const live: DiscoveredModelOption[] = (Array.isArray(data?.data) ? data.data : [])
          .map((m: any) => ({ id: String(m?.id || ""), detail: "xAI OAuth", verified: true }))
          .filter((m: DiscoveredModelOption) => m.id);
        if (live.length > 0) {
          return { models: mergeCuratedAndLive(live, curated), source: "live", note: `${live.length} live xAI OAuth models` };
        }
      }
    }

    if (target === "nous_oauth" && hasUsableOAuthSubscription(config.oauthSubscriptions, "nous_oauth")) {
      const creds = await resolveOAuthRuntimeCredentials(config.userId, "nous_oauth", config.oauthSubscriptions);
      const r = await fetch(`${creds.inferenceBaseUrl}/models`, {
        headers: { Authorization: `Bearer ${creds.accessToken}` },
        signal: timeout(),
      });
      if (r.ok) {
        const data: any = await r.json().catch(() => null);
        const live: DiscoveredModelOption[] = (Array.isArray(data?.data) ? data.data : [])
          .map((m: any) => ({ id: String(m?.id || ""), detail: "Nous Portal", verified: true }))
          .filter((m: DiscoveredModelOption) => m.id);
        if (live.length > 0) {
          return { models: mergeCuratedAndLive(live, curated), source: "live", note: `${live.length} live Nous Portal models` };
        }
      }
    }

    if (target === "gemini" && config.geminiKey) {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(config.geminiKey)}`,
        { signal: timeout() },
      );
      if (r.ok) {
        const data: any = await r.json().catch(() => null);
        const live: DiscoveredModelOption[] = (Array.isArray(data?.models) ? data.models : [])
          .filter((m: any) => Array.isArray(m?.supportedGenerationMethods) && m.supportedGenerationMethods.includes("generateContent"))
          .map((m: any) => ({
            id: String(m?.name || "").replace(/^models\//, ""),
            label: typeof m?.displayName === "string" ? m.displayName : undefined,
            detail: "Google Gemini API",
            verified: true,
          }))
          .filter((m: DiscoveredModelOption) => m.id && m.id.startsWith("gemini"));
        if (live.length > 0) {
          return { models: mergeCuratedAndLive(live, curated), source: "live", note: `${live.length} live Gemini models` };
        }
      }
    }

    if (target === "anthropic" && config.anthropicKey) {
      const r = await fetch("https://api.anthropic.com/v1/models", {
        headers: { "x-api-key": config.anthropicKey, "anthropic-version": "2023-06-01" },
        signal: timeout(),
      });
      if (r.ok) {
        const data: any = await r.json().catch(() => null);
        const live: DiscoveredModelOption[] = (Array.isArray(data?.data) ? data.data : [])
          .map((m: any) => ({
            id: String(m?.id || ""),
            label: typeof m?.display_name === "string" ? m.display_name : undefined,
            detail: "Anthropic API",
            verified: true,
          }))
          .filter((m: DiscoveredModelOption) => m.id);
        if (live.length > 0) {
          return { models: mergeCuratedAndLive(live, curated), source: "live", note: `${live.length} live Claude models` };
        }
      }
    }
  } catch (err) {
    console.warn(`[AI Models] Live discovery failed for ${target}:`, err instanceof Error ? err.message : String(err));
  }

  return {
    models: curated,
    source: "curated",
    note: curated.length > 0 ? "Curated models (paste key/URL or type any custom model ID)" : "Enter any custom model ID supported by your endpoint",
  };
}

export { DEFAULT_MODELS };
