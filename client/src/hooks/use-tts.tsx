import { useState, useRef, useCallback, useEffect, createContext, useContext } from "react";
import { useQuery } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import {
  KOKORO_VOICES,
  KOKORO_DEFAULT_VOICE,
  QWEN_DEFAULT_VOICE,
  QWEN_VOICES,
  DEFAULT_TUTOR_VOICE_PROFILES,
  getVoiceTier,
  cleanTextForTTS,
  type QwenMode,
  type ByocTtsProviderId,
  type TutorVoiceModeKey,
  type TutorVoiceSettingsMap,
} from "@/lib/tts-constants";
import { getAudioDeviceProfile, type AudioDeviceProfile } from "@/lib/audio-capabilities";
import {
  getOfflineUnitAudio,
  saveOfflineUnitAudio,
  listOfflineCourseUnits,
  clearOfflineCourseAudio,
} from "@/lib/audio-cache";
import { useToast } from "@/hooks/use-toast";

// localStorage keys
const PRESET_STORAGE_KEY = "tts_voice_preset";
const SPEED_STORAGE_KEY = "tts_playback_speed";
const BROWSER_VOICE_KEY = "tts_browser_voice";
const KOKORO_VOICE_KEY = "kokoro_voice";
const CLOUD_VOICE_KEY = "tts_cloud_voice";
const QWEN_VOICE_KEY = "qwen_voice";
const QWEN_MODE_KEY = "qwen_mode";
const QWEN_MODEL_SIZE_KEY = "qwen_model_size";
const QWEN_STYLE_KEY = "qwen_style_instruction";
const QWEN_VOICE_DESC_KEY = "qwen_voice_description";
const QWEN_REF_TEXT_KEY = "qwen_ref_text";
const AUTO_ADVANCE_KEY = "tts_auto_advance_units";

export interface VoicePreset {
  id: string;
  name: string;
  description: string;
  gender: "female" | "male" | "neutral";
  style: string;
}

export interface TTSSection {
  label: string;
  text: string;
}

export interface CourseAudioQueueItem {
  unitId: number;
  title: string;
  text: string;
  difficulty?: string;
}

export interface CourseQueueState {
  activeTopicId: number | null;
  courseTitle: string | null;
  units: CourseAudioQueueItem[];
  currentUnitIndex: number;
}

export interface PreloadProgressState {
  topicId: number | null;
  active: boolean;
  completed: number;
  total: number;
  currentUnitTitle: string | null;
  chargedMicros: number;
  error: string | null;
}

export interface ByocTtsSettingsState {
  provider: ByocTtsProviderId | null;
  url: string;
  hasApiKey: boolean;
  model: string;
  voice: string;
}

interface TTSState {
  isLoading: boolean;
  isSpeaking: boolean;
  isPaused: boolean;
  isSupported: boolean;
  error: string | null;
  progress: number;
  currentTime: number;
  duration: number;
  isOfflineHit: boolean;
  availableVoices: SpeechSynthesisVoice[];
  usingServerTTS: boolean;
  currentSectionIndex: number;
  totalSections: number;
  currentSectionLabel: string | null;
  activeTrackTitle: string | null;
  activeCourseTitle: string | null;
}

interface UseTTSReturn extends TTSState {
  speak: (text: string, unitId?: number, meta?: { topicId?: number; unitTitle?: string; courseTitle?: string }) => Promise<void>;
  speakSections: (
    sections: TTSSection[],
    startIndex?: number,
    meta?: { unitId?: number; topicId?: number; unitTitle?: string; courseTitle?: string },
  ) => Promise<void>;
  playCourseQueue: (params: {
    topicId: number;
    courseTitle: string;
    units: CourseAudioQueueItem[];
    startIndex?: number;
  }) => Promise<void>;
  speakTutorReply: (text: string, tutorMode: TutorVoiceModeKey) => Promise<void>;
  previewVoice: (overrideEngine?: string, overrideVoice?: string) => Promise<void>;
  jumpToSection: (index: number) => void;
  nextSection: () => void;
  prevSection: () => void;
  nextUnit: () => void;
  prevUnit: () => void;
  seekBy: (deltaSeconds: number) => void;
  seekTo: (seconds: number) => void;
  stop: () => void;
  pause: () => void;
  resume: () => void;
  setRate: (rate: number) => void;
  setSelectedVoice: (voiceName: string) => void;
  rate: number;
  selectedVoiceName: string | null;
  serverVoicePreset: string;
  setServerVoicePreset: (preset: string) => Promise<void>;
  cloudVoice: string;
  setCloudVoice: (voiceId: string) => void;
  qwenModelSize: "0.6B" | "1.7B";
  setQwenModelSize: (size: "0.6B" | "1.7B") => void;
  byocConfig: ByocTtsSettingsState;
  saveByocConfig: (patch: {
    provider?: ByocTtsProviderId | null;
    url?: string | null;
    apiKey?: string | null;
    model?: string | null;
    voice?: string | null;
  }) => Promise<void>;
  tutorVoiceProfiles: TutorVoiceSettingsMap;
  saveTutorVoiceProfiles: (next: TutorVoiceSettingsMap) => Promise<void>;
  synapseCloudConfigured: boolean;
  synapseExpressiveConfigured: boolean;
  realtimeVoiceConfigured: boolean;
  autoAdvanceUnits: boolean;
  setAutoAdvanceUnits: (val: boolean) => void;
  courseQueue: CourseQueueState;
  preloadProgress: PreloadProgressState;
  preloadCourseUnits: (params: {
    topicId: number;
    courseTitle: string;
    units: CourseAudioQueueItem[];
  }) => Promise<void>;
  cancelPreload: () => void;
  getOfflineCourseStatus: (topicId: number) => Promise<{ unitIds: number[]; totalBytes: number; count: number }>;
  clearCourseOfflineCache: (topicId: number) => Promise<number>;
  getActiveVoiceCacheKey: () => string;
  isAudioCached: (unitId: number) => Promise<boolean>;
  deviceProfile: AudioDeviceProfile;
  kokoroReady: boolean;
  kokoroLoading: boolean;
  kokoroStalled: boolean;
  kokoroDownloadPercent: number | null;
  kokoroDownloadPhase: "download" | "compile" | null;
  kokoroLoadError: string | null;
  kokoroDeviceWarning: string | null;
  kokoroEngine: "webgpu-fp32" | "wasm-q8" | "wasm-q4f16" | null;
  kokoroLoadMs: number | null;
  kokoroFromCache: boolean | null;
  kokoroIncompatible: boolean;
  kokoroVoice: string;
  setKokoroVoice: (voiceId: string) => void;
  qwenVoice: string;
  setQwenVoice: (voiceId: string) => void;
  qwenMode: QwenMode;
  setQwenMode: (mode: QwenMode) => void;
  qwenStyleInstruction: string;
  setQwenStyleInstruction: (text: string) => void;
  qwenVoiceDescription: string;
  setQwenVoiceDescription: (text: string) => void;
  refText: string;
  setRefText: (text: string) => void;
}

const BROWSER_SPEECH_SUPPORTED = typeof window !== "undefined" && "speechSynthesis" in window;

function setIOSAudioSessionPlayback() {
  try {
    const nav = navigator as unknown as { audioSession?: { type: string } };
    if (nav.audioSession) {
      nav.audioSession.type = "playback";
    }
  } catch {
    /* non-fatal */
  }
}

function isSaneTtsSamples(samples: Float32Array): boolean {
  const n = samples.length;
  if (n === 0) return false;
  let peak = 0;
  let sumSq = 0;
  let crossings = 0;
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const v = samples[i];
    if (!Number.isFinite(v)) return false;
    const a = v < 0 ? -v : v;
    if (a > peak) peak = a;
    sumSq += v * v;
    if (i > 0 && (v >= 0) !== (prev >= 0)) crossings++;
    prev = v;
  }
  if (peak > 4) return false;
  const rms = Math.sqrt(sumSq / n);
  const zcr = crossings / n;
  return rms >= 0.0008 && zcr <= 0.35;
}

function float32ToWav(samples: Float32Array, sampleRate: number): Blob {
  const numChannels = 1;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = samples.length * bytesPerSample;
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);

  const writeStr = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return new Blob([buf], { type: "audio/wav" });
}

function concatWavBlobs(blobs: Blob[]): Promise<Blob> {
  if (blobs.length <= 1) return Promise.resolve(blobs[0] || new Blob([], { type: "audio/wav" }));
  return Promise.all(blobs.map((b) => b.arrayBuffer())).then((arrs) => {
    const header = new Uint8Array(arrs[0].slice(0, 44));
    const pcmParts = arrs.map((ab) => new Uint8Array(ab.slice(44)));
    const totalPcm = pcmParts.reduce((s, p) => s + p.byteLength, 0);
    const out = new Uint8Array(44 + totalPcm);
    out.set(header, 0);
    const dv = new DataView(out.buffer);
    dv.setUint32(4, 36 + totalPcm, true);
    dv.setUint32(40, totalPcm, true);
    let offset = 44;
    for (const part of pcmParts) {
      out.set(part, offset);
      offset += part.byteLength;
    }
    return new Blob([out], { type: "audio/wav" });
  });
}

function splitIntoBrowserChunks(rawText: string, maxLength = 210): string[] {
  const text = cleanTextForTTS(rawText);
  if (!text) return [];
  const sentences = text.match(/[^.!?;]+[.!?;]+|[^.!?;]+$/g) || [text];
  const chunks: string[] = [];
  let currentChunk = "";
  for (const rawSentence of sentences) {
    const sentence = rawSentence.trim();
    if (!sentence) continue;
    if (sentence.length > maxLength) {
      if (currentChunk) {
        chunks.push(currentChunk.trim());
        currentChunk = "";
      }
      const clauses = sentence.split(/(?<=[,:—])\s+/);
      let clauseBuf = "";
      for (const cl of clauses) {
        if (clauseBuf.length + cl.length + 1 <= maxLength) {
          clauseBuf = clauseBuf ? `${clauseBuf} ${cl}` : cl;
        } else {
          if (clauseBuf) chunks.push(clauseBuf.trim());
          clauseBuf = cl;
        }
      }
      if (clauseBuf) chunks.push(clauseBuf.trim());
      continue;
    }
    if (currentChunk.length + sentence.length + 1 <= maxLength) {
      currentChunk = currentChunk ? `${currentChunk} ${sentence}` : sentence;
    } else {
      if (currentChunk) chunks.push(currentChunk.trim());
      currentChunk = sentence;
    }
  }
  if (currentChunk) chunks.push(currentChunk.trim());
  return chunks.filter((c) => c.length > 0);
}

function splitIntoKokoroBlocks(rawText: string, isLeadIn = false, isMobile = false): string[] {
  const text = cleanTextForTTS(rawText);
  if (!text) return [];

  const rawSentences = text
    .replace(/([.!?;])\s+/g, "$1\n")
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const maxSentence = isMobile ? 200 : 420;
  const normSentences: string[] = [];
  for (const s of rawSentences) {
    if (normSentences.length > 0 && normSentences[normSentences.length - 1].length < 28) {
      normSentences[normSentences.length - 1] += " " + s;
    } else if (s.length > maxSentence) {
      const parts = s.split(/(?<=[,:—])\s+/);
      let acc = "";
      for (const p of parts) {
        if (acc.length + p.length + 1 <= maxSentence - 20) {
          acc = acc ? `${acc} ${p}` : p;
        } else {
          if (acc) normSentences.push(acc);
          acc = p;
        }
      }
      if (acc) normSentences.push(acc);
    } else {
      normSentences.push(s);
    }
  }
  if (normSentences.length === 0) return [text];

  const LEAD_IN_MAX = isMobile ? 140 : 200;
  const BLOCK_MAX = isMobile ? 190 : 410;
  const useShortLeadIn = isLeadIn && text.length > 240 && normSentences.length > 1;

  const blocks: string[] = [];
  let currentBlock = "";
  for (const sentence of normSentences) {
    const targetMax = blocks.length === 0 && useShortLeadIn ? LEAD_IN_MAX : BLOCK_MAX;
    if (!currentBlock) {
      currentBlock = sentence;
    } else if (currentBlock.length + 1 + sentence.length <= targetMax) {
      currentBlock = `${currentBlock} ${sentence}`;
    } else {
      blocks.push(currentBlock);
      currentBlock = sentence;
    }
  }
  if (currentBlock) blocks.push(currentBlock);
  return blocks.length > 0 ? blocks : [text];
}

const VALID_PRESET_SET = new Set([
  "synapse_cloud",
  "synapse_expressive",
  "browser",
  "kokoro",
  "qwen",
  "custom",
  "byoc_tts",
]);

const TTSContext = createContext<UseTTSReturn | null>(null);

function useTTSImpl(): UseTTSReturn {
  const { toast } = useToast();
  const deviceProfile = useRef<AudioDeviceProfile>(getAudioDeviceProfile()).current;

  const [state, setState] = useState<TTSState>({
    isLoading: false,
    isSpeaking: false,
    isPaused: false,
    isSupported: true,
    error: null,
    progress: 0,
    currentTime: 0,
    duration: 0,
    isOfflineHit: false,
    availableVoices: [],
    usingServerTTS: false,
    currentSectionIndex: -1,
    totalSections: 0,
    currentSectionLabel: null,
    activeTrackTitle: null,
    activeCourseTitle: null,
  });

  const [rate, setRateState] = useState<number>(() => {
    try {
      const stored = parseFloat(localStorage.getItem(SPEED_STORAGE_KEY) || "");
      if (!isNaN(stored) && stored >= 0.5 && stored <= 3) return stored;
    } catch { /* ignore */ }
    return 1.0;
  });

  const [selectedVoiceName, setSelectedVoiceState] = useState<string | null>(() => {
    try { return localStorage.getItem(BROWSER_VOICE_KEY) || null; } catch { return null; }
  });

  const [serverVoicePreset, setServerVoicePresetState] = useState<string>(() => {
    try {
      const stored = localStorage.getItem(PRESET_STORAGE_KEY);
      if (stored && VALID_PRESET_SET.has(stored)) return stored;
    } catch { /* ignore */ }
    return "synapse_cloud";
  });

  const [kokoroVoice, setKokoroVoiceState] = useState<string>(() => {
    try {
      const stored = localStorage.getItem(KOKORO_VOICE_KEY);
      return KOKORO_VOICES.some((v) => v.id === stored) ? stored! : KOKORO_DEFAULT_VOICE;
    } catch { return KOKORO_DEFAULT_VOICE; }
  });

  const [cloudVoice, setCloudVoiceState] = useState<string>(() => {
    try {
      const stored = localStorage.getItem(CLOUD_VOICE_KEY);
      return stored && stored.trim() ? stored : KOKORO_DEFAULT_VOICE;
    } catch { return KOKORO_DEFAULT_VOICE; }
  });

  const [qwenVoice, setQwenVoiceState] = useState<string>(() => {
    try {
      const stored = localStorage.getItem(QWEN_VOICE_KEY);
      return QWEN_VOICES.some((v) => v.id === stored) ? stored! : QWEN_DEFAULT_VOICE;
    } catch { return QWEN_DEFAULT_VOICE; }
  });

  const [qwenMode, setQwenModeState] = useState<QwenMode>(() => {
    try {
      const stored = localStorage.getItem(QWEN_MODE_KEY);
      if (stored === "custom_voice" || stored === "voice_design" || stored === "voice_clone") return stored;
    } catch { /* ignore */ }
    return "custom_voice";
  });

  const [qwenModelSize, setQwenModelSizeState] = useState<"0.6B" | "1.7B">(() => {
    try {
      return localStorage.getItem(QWEN_MODEL_SIZE_KEY) === "1.7B" ? "1.7B" : "0.6B";
    } catch { return "0.6B"; }
  });

  const [qwenStyleInstruction, setQwenStyleInstructionState] = useState<string>(() => {
    try { return localStorage.getItem(QWEN_STYLE_KEY) || ""; } catch { return ""; }
  });

  const [qwenVoiceDescription, setQwenVoiceDescriptionState] = useState<string>(() => {
    try { return localStorage.getItem(QWEN_VOICE_DESC_KEY) || ""; } catch { return ""; }
  });

  const [refText, setRefTextState] = useState<string>(() => {
    try { return localStorage.getItem(QWEN_REF_TEXT_KEY) || ""; } catch { return ""; }
  });

  const [autoAdvanceUnits, setAutoAdvanceUnitsState] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem(AUTO_ADVANCE_KEY);
      return stored === null ? true : stored === "1";
    } catch { return true; }
  });

  const [byocConfig, setByocConfig] = useState<ByocTtsSettingsState>({
    provider: null,
    url: "",
    hasApiKey: false,
    model: "",
    voice: "",
  });

  const [tutorVoiceProfiles, setTutorVoiceProfiles] = useState<TutorVoiceSettingsMap>({});
  const [synapseCloudConfigured, setSynapseCloudConfigured] = useState<boolean>(false);
  const [synapseExpressiveConfigured, setSynapseExpressiveConfigured] = useState<boolean>(false);
  const [realtimeVoiceConfigured, setRealtimeVoiceConfigured] = useState<boolean>(false);

  const [courseQueue, setCourseQueue] = useState<CourseQueueState>({
    activeTopicId: null,
    courseTitle: null,
    units: [],
    currentUnitIndex: -1,
  });

  const [preloadProgress, setPreloadProgress] = useState<PreloadProgressState>({
    topicId: null,
    active: false,
    completed: 0,
    total: 0,
    currentUnitTitle: null,
    chargedMicros: 0,
    error: null,
  });

  const [kokoroReady, setKokoroReady] = useState(false);
  const [kokoroLoading, setKokoroLoading] = useState(false);
  const [kokoroStalled, setKokoroStalled] = useState(false);
  const [kokoroDownloadPercent, setKokoroDownloadPercent] = useState<number | null>(null);
  const [kokoroDownloadPhase, setKokoroDownloadPhase] = useState<"download" | "compile" | null>(null);
  const [kokoroEngine, setKokoroEngine] = useState<"webgpu-fp32" | "wasm-q8" | "wasm-q4f16" | null>(null);
  const [kokoroLoadMs, setKokoroLoadMs] = useState<number | null>(null);
  const [kokoroFromCache, setKokoroFromCache] = useState<boolean | null>(null);
  const [kokoroLoadError, setKokoroLoadError] = useState<string | null>(null);

  const [kokoroDeviceWarning] = useState<string | null>(() => {
    if (!deviceProfile.kokoroSupported) {
      return deviceProfile.isTeslaBrowser
        ? "Tesla browser: local neural TTS is blocked here. Use Synapse Cloud Voice or Browser Voice."
        : "This device has low memory for local neural TTS. Use Synapse Cloud Voice or Browser Voice.";
    }
    if (deviceProfile.isIOS) {
      return "iPhone/iPad Safari: local Kokoro uses ~45MB WASM and may stall or pause on lock-screen. Synapse Cloud Voice (~$0.10/hr) is recommended for roadtrips.";
    }
    return null;
  });

  const [kokoroIncompatible, setKokoroIncompatible] = useState<boolean>(() => !deviceProfile.kokoroSupported);

  // Mutable refs for race-free async playback
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const persistentAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeBlobUrlRef = useRef<string | null>(null);
  const kokoroBlobCacheRef = useRef<Map<string, Blob>>(new Map());
  const kokoroInFlightRef = useRef<Map<string, Promise<Blob>>>(new Map());
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const cancelledRef = useRef<boolean>(false);
  const runIdRef = useRef<number>(0);
  const activeSectionsRef = useRef<TTSSection[]>([]);
  const activeSectionMetaRef = useRef<{ unitId?: number; topicId?: number; unitTitle?: string; courseTitle?: string } | undefined>(undefined);
  const courseQueueRef = useRef<CourseQueueState>(courseQueue);
  const autoAdvanceRef = useRef<boolean>(autoAdvanceUnits);
  const preloadAbortRef = useRef<boolean>(false);
  const rateRef = useRef(rate);
  const voiceRef = useRef<string | null>(selectedVoiceName);
  const audioUnlockedRef = useRef<boolean>(false);
  const kokoroVoiceRef = useRef<string>(kokoroVoice);
  const cloudVoiceRef = useRef<string>(cloudVoice);
  const qwenVoiceRef = useRef<string>(qwenVoice);
  const qwenModeRef = useRef<QwenMode>(qwenMode);
  const qwenModelSizeRef = useRef<"0.6B" | "1.7B">(qwenModelSize);
  const qwenStyleInstructionRef = useRef<string>(qwenStyleInstruction);
  const qwenVoiceDescriptionRef = useRef<string>(qwenVoiceDescription);
  const refTextRef = useRef<string>(refText);
  const byocConfigRef = useRef<ByocTtsSettingsState>(byocConfig);
  const tutorProfilesRef = useRef<TutorVoiceSettingsMap>(tutorVoiceProfiles);
  const kokoroIncompatibleRef = useRef<boolean>(kokoroIncompatible);
  const serverVoicePresetRef = useRef<string>(serverVoicePreset);
  const autoSwitchedToBrowserRef = useRef<boolean>(false);
  const browserFallbackNotifiedRef = useRef<boolean>(false);
  const engineSwitchNotifiedRef = useRef<boolean>(false);
  const kokoroStallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  type WorkerBridge = { postMessage: (data: unknown) => void; terminate?: () => void };
  type PoolEntry = {
    bridge: WorkerBridge;
    pending: Map<number, { resolve: (v: Blob | undefined) => void; reject: (e: Error) => void }>;
    nextId: number;
    ready: boolean;
    readyPromise: Promise<void> | null;
    retries: number;
    inFlight: number;
    dead: boolean;
  };
  const poolRef = useRef<PoolEntry[]>([]);
  const poolTargetRef = useRef<number>(0);
  const poolWarmedRef = useRef<boolean>(false);
  const gpuRejectedRef = useRef<boolean>(false);

  useEffect(() => { rateRef.current = rate; }, [rate]);
  useEffect(() => { voiceRef.current = selectedVoiceName; }, [selectedVoiceName]);
  useEffect(() => { kokoroVoiceRef.current = kokoroVoice; }, [kokoroVoice]);
  useEffect(() => { cloudVoiceRef.current = cloudVoice; }, [cloudVoice]);
  useEffect(() => { qwenVoiceRef.current = qwenVoice; }, [qwenVoice]);
  useEffect(() => { qwenModeRef.current = qwenMode; }, [qwenMode]);
  useEffect(() => { qwenModelSizeRef.current = qwenModelSize; }, [qwenModelSize]);
  useEffect(() => { qwenStyleInstructionRef.current = qwenStyleInstruction; }, [qwenStyleInstruction]);
  useEffect(() => { qwenVoiceDescriptionRef.current = qwenVoiceDescription; }, [qwenVoiceDescription]);
  useEffect(() => { refTextRef.current = refText; }, [refText]);
  useEffect(() => { byocConfigRef.current = byocConfig; }, [byocConfig]);
  useEffect(() => { tutorProfilesRef.current = tutorVoiceProfiles; }, [tutorVoiceProfiles]);
  useEffect(() => { kokoroIncompatibleRef.current = kokoroIncompatible; }, [kokoroIncompatible]);
  useEffect(() => { courseQueueRef.current = courseQueue; }, [courseQueue]);
  useEffect(() => { autoAdvanceRef.current = autoAdvanceUnits; }, [autoAdvanceUnits]);

  // 20-second Kokoro stall detector so mobile/slow users get an immediate recovery path
  useEffect(() => {
    if (kokoroStallTimerRef.current) {
      clearTimeout(kokoroStallTimerRef.current);
      kokoroStallTimerRef.current = null;
    }
    if (kokoroLoading && !kokoroReady) {
      setKokoroStalled(false);
      kokoroStallTimerRef.current = setTimeout(() => {
        setKokoroStalled(true);
      }, 20_000);
    } else {
      setKokoroStalled(false);
    }
    return () => {
      if (kokoroStallTimerRef.current) clearTimeout(kokoroStallTimerRef.current);
    };
  }, [kokoroLoading, kokoroReady, kokoroDownloadPercent]);

  useEffect(() => {
    if (kokoroIncompatible && serverVoicePreset === "kokoro" && !autoSwitchedToBrowserRef.current) {
      autoSwitchedToBrowserRef.current = true;
      serverVoicePresetRef.current = "browser";
      setServerVoicePresetState("browser");
      toast({
        title: "Switched to Browser Voice",
        description: "Local neural synthesis isn't supported on this device. Use Browser Voice (free) or Synapse Cloud Voice.",
        duration: 6000,
      });
    }
  }, [kokoroIncompatible, serverVoicePreset, toast]);

  const { data: ttsSettings } = useQuery<{
    voicePreset: string;
    cloudVoice?: string;
    qwenModelSize?: string;
    byocProvider?: ByocTtsProviderId | null;
    byocUrl?: string | null;
    hasByocApiKey?: boolean;
    byocModel?: string | null;
    byocVoice?: string | null;
    tutorVoiceProfiles?: TutorVoiceSettingsMap;
    hasReferenceAudio: boolean;
    playbackSpeed: number;
    qwenMode?: QwenMode;
    qwenStyleInstruction?: string;
    qwenVoiceDescription?: string;
    refText?: string;
    synapseCloudConfigured?: boolean;
    synapseExpressiveConfigured?: boolean;
    realtimeVoiceConfigured?: boolean;
  }>({
    queryKey: ["/api/tts/settings"],
    staleTime: 60_000,
    retry: false,
  });

  useEffect(() => {
    if (!ttsSettings) return;
    const raw = ttsSettings.voicePreset || (ttsSettings.synapseCloudConfigured ? "synapse_cloud" : "browser");
    const LEGACY_QWEN = new Set(["aria", "nova", "echo", "onyx", "fable", "shimmer", "lyra", "sage", "orion"]);
    const normalized = LEGACY_QWEN.has(raw) ? "qwen" : VALID_PRESET_SET.has(raw) ? raw : "synapse_cloud";
    serverVoicePresetRef.current = normalized;
    setServerVoicePresetState(normalized);
    try { localStorage.setItem(PRESET_STORAGE_KEY, normalized); } catch { /* ignore */ }

    if (ttsSettings.cloudVoice) {
      setCloudVoiceState(ttsSettings.cloudVoice);
      cloudVoiceRef.current = ttsSettings.cloudVoice;
      try { localStorage.setItem(CLOUD_VOICE_KEY, ttsSettings.cloudVoice); } catch { /* ignore */ }
    }
    if (ttsSettings.qwenModelSize === "0.6B" || ttsSettings.qwenModelSize === "1.7B") {
      setQwenModelSizeState(ttsSettings.qwenModelSize);
      qwenModelSizeRef.current = ttsSettings.qwenModelSize;
      try { localStorage.setItem(QWEN_MODEL_SIZE_KEY, ttsSettings.qwenModelSize); } catch { /* ignore */ }
    }
    setByocConfig({
      provider: ttsSettings.byocProvider || null,
      url: ttsSettings.byocUrl || "",
      hasApiKey: Boolean(ttsSettings.hasByocApiKey),
      model: ttsSettings.byocModel || "",
      voice: ttsSettings.byocVoice || "",
    });
    if (ttsSettings.tutorVoiceProfiles && typeof ttsSettings.tutorVoiceProfiles === "object") {
      setTutorVoiceProfiles(ttsSettings.tutorVoiceProfiles);
      tutorProfilesRef.current = ttsSettings.tutorVoiceProfiles;
    }
    setSynapseCloudConfigured(Boolean(ttsSettings.synapseCloudConfigured));
    setSynapseExpressiveConfigured(Boolean(ttsSettings.synapseExpressiveConfigured));
    setRealtimeVoiceConfigured(Boolean(ttsSettings.realtimeVoiceConfigured));

    if (ttsSettings.playbackSpeed) {
      setRateState(ttsSettings.playbackSpeed);
      rateRef.current = ttsSettings.playbackSpeed;
      try { localStorage.setItem(SPEED_STORAGE_KEY, String(ttsSettings.playbackSpeed)); } catch { /* ignore */ }
    }
    if (ttsSettings.qwenMode) {
      setQwenModeState(ttsSettings.qwenMode);
      qwenModeRef.current = ttsSettings.qwenMode;
      try { localStorage.setItem(QWEN_MODE_KEY, ttsSettings.qwenMode); } catch { /* ignore */ }
    }
    if (ttsSettings.qwenStyleInstruction !== undefined) {
      const v = ttsSettings.qwenStyleInstruction ?? "";
      setQwenStyleInstructionState(v);
      qwenStyleInstructionRef.current = v;
    }
    if (ttsSettings.qwenVoiceDescription !== undefined) {
      const v = ttsSettings.qwenVoiceDescription ?? "";
      setQwenVoiceDescriptionState(v);
      qwenVoiceDescriptionRef.current = v;
    }
    if (ttsSettings.refText !== undefined) {
      const v = ttsSettings.refText ?? "";
      setRefTextState(v);
      refTextRef.current = v;
    }
  }, [ttsSettings]);

  // Eagerly populate browser SpeechSynthesis voices so synchronous iOS taps have voices ready
  useEffect(() => {
    if (!BROWSER_SPEECH_SUPPORTED) return;
    const loadVoices = () => {
      try {
        const voices = Array.from(window.speechSynthesis.getVoices());
        if (voices.length > 0) {
          setState((prev) => ({ ...prev, availableVoices: voices }));
          if (!voiceRef.current || !voices.some((v) => v.name === voiceRef.current)) {
            const preferred =
              voices.find((v) => v.lang.startsWith("en") && /enhanced|premium|natural/i.test(v.name)) ||
              voices.find((v) => v.lang.startsWith("en") && /samantha|ava|zoe|allison|google/i.test(v.name)) ||
              voices.find((v) => v.lang.startsWith("en") && v.default) ||
              voices.find((v) => v.lang.startsWith("en")) ||
              voices[0];
            if (preferred) {
              setSelectedVoiceState(preferred.name);
              voiceRef.current = preferred.name;
            }
          }
        }
      } catch { /* iOS WebKit may throw during init */ }
    };
    loadVoices();
    window.speechSynthesis.addEventListener("voiceschanged", loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener("voiceschanged", loadVoices);
    };
  }, []);

  const getActiveVoiceCacheKey = useCallback((): string => {
    const preset = serverVoicePresetRef.current;
    if (preset === "synapse_cloud" || preset === "synapse_expressive") {
      return `${preset}:${cloudVoiceRef.current}`;
    }
    if (preset === "kokoro") {
      return `kokoro:${kokoroVoiceRef.current}`;
    }
    if (preset === "byoc_tts") {
      const b = byocConfigRef.current;
      return `byoc:${b.provider || "custom"}:${b.voice || cloudVoiceRef.current}`;
    }
    if (preset === "qwen" || preset === "custom") {
      return `${preset}:${qwenModeRef.current}:${qwenVoiceRef.current}:${qwenModelSizeRef.current}`;
    }
    return `browser:${voiceRef.current || "default"}`;
  }, []);

  const applyPitchPreservedRate = useCallback((audio: HTMLAudioElement, speed: number) => {
    const clamped = Math.max(0.5, Math.min(3, speed));
    audio.preservesPitch = true;
    (audio as unknown as { mozPreservesPitch?: boolean }).mozPreservesPitch = true;
    (audio as unknown as { webkitPreservesPitch?: boolean }).webkitPreservesPitch = true;
    audio.defaultPlaybackRate = clamped;
    audio.playbackRate = clamped;
  }, []);

  const getPlayerAudio = useCallback((): HTMLAudioElement => {
    if (!persistentAudioRef.current) {
      const a = new Audio();
      a.preload = "auto";
      (a as unknown as { playsInline?: boolean }).playsInline = true;
      applyPitchPreservedRate(a, rateRef.current);
      persistentAudioRef.current = a;
    }
    return persistentAudioRef.current;
  }, [applyPitchPreservedRate]);

  /**
   * Bless the persistent HTMLAudioElement inside a user click gesture (ONLY for non-browser engines)
   * AND set iOS AudioSession to "playback" so the hardware silent switch never mutes courses.
   */
  const unlockMediaAudio = useCallback(() => {
    setIOSAudioSessionPlayback();
    if (audioUnlockedRef.current) return;
    try {
      const player = getPlayerAudio();
      player.muted = true;
      player.src = "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";
      player
        .play()
        .then(() => {
          player.pause();
          player.muted = false;
        })
        .catch(() => {
          player.muted = false;
        });
      audioUnlockedRef.current = true;
    } catch { /* best-effort */ }
  }, [getPlayerAudio]);

  const cancelActivePlayback = useCallback(() => {
    cancelledRef.current = true;
    if (BROWSER_SPEECH_SUPPORTED) {
      try {
        if (window.speechSynthesis.speaking || window.speechSynthesis.pending || window.speechSynthesis.paused) {
          window.speechSynthesis.cancel();
        }
      } catch { /* ignore */ }
    }
    utteranceRef.current = null;
    if (audioRef.current) {
      try { audioRef.current.pause(); } catch { /* ignore */ }
      audioRef.current = null;
    }
  }, []);

  // ── MediaSession Lock-Screen / CarPlay / AirPods Integration ─────────────
  const updateMediaSessionMetadata = useCallback((title: string, courseTitle?: string | null) => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    try {
      const ms = navigator.mediaSession;
      if (typeof MediaMetadata !== "undefined") {
        ms.metadata = new MediaMetadata({
          title: title || "SynapseJourney Lesson",
          artist: courseTitle || "SynapseJourney",
          album: "SynapseJourney Audio Course",
          artwork: [
            { src: "/favicon.png", sizes: "192x192", type: "image/png" },
            { src: "/favicon.png", sizes: "512x512", type: "image/png" },
          ],
        });
      }
      ms.playbackState = "playing";
    } catch { /* non-fatal */ }
  }, []);

  const syncMediaSessionPosition = useCallback((audio: HTMLAudioElement) => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    try {
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
      const pos = Number.isFinite(audio.currentTime) ? Math.min(dur, Math.max(0, audio.currentTime)) : 0;
      if (dur > 0 && navigator.mediaSession.setPositionState) {
        navigator.mediaSession.setPositionState({
          duration: dur,
          playbackRate: audio.playbackRate || 1,
          position: pos,
        });
      }
    } catch { /* ignore */ }
  }, []);

  // ── Core <audio> Blob playback with live time/progress & lock-screen sync ──
  const playBlobAudio = useCallback(
    async (
      blob: Blob,
      myRunId: number,
      opts?: { trackTitle?: string; courseTitle?: string | null; trackProgress?: boolean },
    ): Promise<void> => {
      if (cancelledRef.current || runIdRef.current !== myRunId) throw new Error("cancelled");
      setIOSAudioSessionPlayback();

      return new Promise<void>((resolve, reject) => {
        if (cancelledRef.current || runIdRef.current !== myRunId) {
          reject(new Error("cancelled"));
          return;
        }
        let blobUrl: string | null = URL.createObjectURL(blob);
        if (activeBlobUrlRef.current) {
          try { URL.revokeObjectURL(activeBlobUrlRef.current); } catch { /* ignore */ }
        }
        activeBlobUrlRef.current = blobUrl;

        const audio = getPlayerAudio();
        audio.muted = false;
        audio.src = blobUrl;
        applyPitchPreservedRate(audio, rateRef.current);
        audioRef.current = audio;

        const cleanup = () => {
          audio.onended = null;
          audio.onerror = null;
          audio.onpause = null;
          audio.onloadedmetadata = null;
          audio.onplay = null;
          audio.ontimeupdate = null;
          if (blobUrl) {
            if (activeBlobUrlRef.current === blobUrl) activeBlobUrlRef.current = null;
            try { URL.revokeObjectURL(blobUrl); } catch { /* ignore */ }
            blobUrl = null;
          }
        };

        audio.onloadedmetadata = () => {
          applyPitchPreservedRate(audio, rateRef.current);
          const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
          setState((prev) => ({ ...prev, duration: dur, currentTime: 0 }));
          syncMediaSessionPosition(audio);
        };

        audio.onplay = () => {
          applyPitchPreservedRate(audio, rateRef.current);
          if (opts?.trackTitle) {
            updateMediaSessionMetadata(opts.trackTitle, opts.courseTitle);
          }
          syncMediaSessionPosition(audio);
        };

        audio.ontimeupdate = () => {
          if (runIdRef.current !== myRunId) return;
          const cur = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
          const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
          setState((prev) => ({
            ...prev,
            currentTime: cur,
            duration: dur || prev.duration,
            progress: opts?.trackProgress && dur > 0 ? Math.min(100, Math.round((cur / dur) * 100)) : prev.progress,
          }));
        };

        audio.onended = () => {
          audioRef.current = null;
          cleanup();
          if (cancelledRef.current || runIdRef.current !== myRunId) reject(new Error("cancelled"));
          else resolve();
        };

        audio.onerror = () => {
          audioRef.current = null;
          cleanup();
          reject(new Error("audio_error"));
        };

        audio.onpause = () => {
          if (cancelledRef.current || runIdRef.current !== myRunId) {
            cleanup();
            reject(new Error("cancelled"));
          }
        };

        audio.play().catch((err) => {
          cleanup();
          reject(err);
        });
      });
    },
    [getPlayerAudio, applyPitchPreservedRate, syncMediaSessionPosition, updateMediaSessionMetadata],
  );

  // ── Fixed iOS-Safe Synchronous Browser Speech Runner ──────────────────────
  const selectBestBrowserVoice = useCallback((): SpeechSynthesisVoice | undefined => {
    if (!BROWSER_SPEECH_SUPPORTED) return undefined;
    try {
      const voices = Array.from(window.speechSynthesis.getVoices());
      if (voices.length === 0) return undefined;
      if (voiceRef.current) {
        const match = voices.find((v) => v.name === voiceRef.current);
        if (match) return match;
      }
      return (
        voices.find((v) => v.lang.startsWith("en") && /enhanced|premium|natural/i.test(v.name)) ||
        voices.find((v) => v.lang.startsWith("en") && /samantha|ava|zoe|google/i.test(v.name)) ||
        voices.find((v) => v.lang.startsWith("en") && v.default) ||
        voices.find((v) => v.lang.startsWith("en")) ||
        voices[0]
      );
    } catch {
      return undefined;
    }
  }, []);

  /**
   * Synchronously speak a single Browser Speech chunk.
   * CRITICAL FOR iOS SAFARI: Must be invoked synchronously inside the user tap handler for chunk 0
   * with ZERO preceding awaits, and MUST NOT run Chrome's pause()/resume() keep-alive on WebKit.
   */
  const speakBrowserChunkSync = useCallback(
    (
      text: string,
      myRunId: number,
      allowRetry = true,
      onAudioStart?: () => void,
    ): Promise<void> => {
      return new Promise((resolve, reject) => {
        if (cancelledRef.current || runIdRef.current !== myRunId) {
          reject(new Error("cancelled"));
          return;
        }
        if (!BROWSER_SPEECH_SUPPORTED) {
          reject(new Error("not_supported"));
          return;
        }
        const trimmed = text.trim();
        if (!trimmed) {
          resolve();
          return;
        }

        const synth = window.speechSynthesis;
        const utterance = new SpeechSynthesisUtterance(trimmed);
        utterance.rate = Math.max(0.5, Math.min(3, rateRef.current));
        utterance.pitch = 1;
        utterance.volume = 1;
        utterance.lang = "en-US";

        const chosenVoice = selectBestBrowserVoice();
        if (chosenVoice) {
          utterance.voice = chosenVoice;
          if (chosenVoice.lang) utterance.lang = chosenVoice.lang;
        }

        let started = false;
        let settled = false;
        let startWatchdog: ReturnType<typeof setTimeout> | null = null;
        let maxDurationTimer: ReturnType<typeof setTimeout> | null = null;
        let keepAliveTimer: ReturnType<typeof setInterval> | null = null;

        const cleanupTimers = () => {
          if (startWatchdog) { clearTimeout(startWatchdog); startWatchdog = null; }
          if (maxDurationTimer) { clearTimeout(maxDurationTimer); maxDurationTimer = null; }
          if (keepAliveTimer) { clearInterval(keepAliveTimer); keepAliveTimer = null; }
        };

        // IMPORTANT: Do NOT trust `synth.speaking === true` without `onstart`!
        // On Linux Brave/Chromium without speech-dispatcher, `synth.speak()` flips `synth.speaking = true`
        // while NEVER firing `onstart` or `onend` and emitting zero sound.
        const watchdogMs = deviceProfile.isIOS ? 5000 : 2800;
        startWatchdog = setTimeout(() => {
          if (settled || started) return;
          settled = true;
          cleanupTimers();
          try { synth.cancel(); } catch { /* ignore */ }
          reject(new Error("synthesis-unavailable"));
        }, watchdogMs);

        utterance.onstart = () => {
          started = true;
          if (startWatchdog) { clearTimeout(startWatchdog); startWatchdog = null; }
          onAudioStart?.();
          // Hard ceiling so a stalled engine can never hang forever even after onstart
          const estMaxMs = Math.max(18_000, Math.round((trimmed.length * 170) / Math.max(0.5, rateRef.current)));
          maxDurationTimer = setTimeout(() => {
            if (settled) return;
            settled = true;
            cleanupTimers();
            try { synth.cancel(); } catch { /* ignore */ }
            reject(new Error("synthesis-stalled"));
          }, estMaxMs);
          // Desktop Chrome only! Running pause()/resume() on iOS/Safari kills WebKit speech.
          if (!deviceProfile.isIOS && !deviceProfile.isSafari) {
            keepAliveTimer = setInterval(() => {
              try {
                if (synth.speaking && !synth.paused) {
                  synth.pause();
                  synth.resume();
                }
              } catch { /* ignore */ }
            }, 10_000);
          }
        };

        utterance.onend = () => {
          if (settled) return;
          settled = true;
          cleanupTimers();
          if (cancelledRef.current || runIdRef.current !== myRunId) reject(new Error("cancelled"));
          else resolve();
        };

        utterance.onerror = (e) => {
          if (settled) return;
          settled = true;
          cleanupTimers();
          if (cancelledRef.current || runIdRef.current !== myRunId) {
            reject(new Error("cancelled"));
            return;
          }
          if ((e.error === "interrupted" || e.error === "canceled") && allowRetry) {
            setTimeout(() => {
              speakBrowserChunkSync(trimmed, myRunId, false, onAudioStart).then(resolve, reject);
            }, 90);
            return;
          }
          reject(new Error(e.error || "speech_synthesis_error"));
        };

        utteranceRef.current = utterance;
        try {
          synth.speak(utterance);
        } catch {
          settled = true;
          cleanupTimers();
          reject(new Error("speech_synthesis_error"));
        }
      });
    },
    [deviceProfile.isIOS, deviceProfile.isSafari, selectBestBrowserVoice],
  );

  /**
   * Dispatch a full Browser Speech sequence synchronously starting with chunk 0
   * inside the active tap gesture.
   */
  const runBrowserChunksSync = useCallback(
    (
      chunks: string[],
      myRunId: number,
      onProgress?: (idx: number, total: number) => void,
      onAudioStart?: () => void,
    ): Promise<boolean> => {
      if (!BROWSER_SPEECH_SUPPORTED || chunks.length === 0) return Promise.resolve(false);
      const synth = window.speechSynthesis;
      try {
        if (synth.speaking || synth.pending || synth.paused) {
          synth.cancel();
        }
      } catch { /* ignore */ }

      // Fire chunk 0 IMMEDIATELY and synchronously inside the user gesture!
      onProgress?.(0, chunks.length);
      const firstPromise = speakBrowserChunkSync(chunks[0], myRunId, true, onAudioStart);

      return (async () => {
        try {
          await firstPromise;
          for (let i = 1; i < chunks.length; i++) {
            if (cancelledRef.current || runIdRef.current !== myRunId) return true;
            onProgress?.(i, chunks.length);
            await speakBrowserChunkSync(chunks[i], myRunId);
          }
          return true;
        } catch (err) {
          if (err instanceof Error && err.message === "cancelled") return true;
          console.warn("[TTS] Browser speech failed:", err);
          return false;
        }
      })();
    },
    [speakBrowserChunkSync],
  );

  // ── Kokoro DedicatedWorker Pool ──────────────────────────────────────────
  const getPoolTarget = useCallback((): number => {
    if (poolTargetRef.current > 0) return poolTargetRef.current;
    if (deviceProfile.isMobile || deviceProfile.isIOS) {
      poolTargetRef.current = 1;
      return 1;
    }
    const cores = deviceProfile.hardwareConcurrency || 4;
    const mem = deviceProfile.deviceMemoryGb ?? 8;
    let target = 2;
    if (cores >= 16 && mem >= 8) target = 4;
    else if (cores >= 8 && mem >= 8) target = 3;
    else if (cores < 4 || mem < 4) target = 1;
    poolTargetRef.current = target;
    return target;
  }, [deviceProfile]);

  const createPoolEntry = useCallback((): PoolEntry => {
    const entry: PoolEntry = {
      bridge: { postMessage: () => {} },
      pending: new Map(),
      nextId: 0,
      ready: false,
      readyPromise: null,
      retries: 0,
      inFlight: 0,
      dead: false,
    };

    const onMessage = ({ data }: MessageEvent) => {
      const { id, type, samples, sampleRate, message, engine, loadMs: lms, fromCache: fc, percent } = data as {
        id: number;
        type: "ready" | "audio" | "error" | "progress" | "notice";
        samples?: Float32Array;
        sampleRate?: number;
        message?: string;
        kind?: string;
        engine?: "webgpu-fp32" | "wasm-q8" | "wasm-q4f16";
        loadMs?: number;
        fromCache?: boolean;
        percent?: number;
      };

      if (type === "progress") {
        if (percent !== undefined) setKokoroDownloadPercent(percent);
        if ((data as { phase?: string }).phase) {
          setKokoroDownloadPhase((data as { phase: "download" | "compile" }).phase);
        }
        if (!entry.ready) setKokoroLoading(true);
        return;
      }
      if (type === "error" && id === -1) {
        console.error("[TTS] Unhandled worker error:", message);
        return;
      }
      if (type === "notice") {
        const { kind, engine: noticeEngine } = data as { kind?: string; engine?: "webgpu-fp32" | "wasm-q8" | "wasm-q4f16" };
        if (noticeEngine) setKokoroEngine(noticeEngine);
        if (noticeEngine === "wasm-q8" || noticeEngine === "wasm-q4f16") gpuRejectedRef.current = true;
        if (kind === "engine-switch" && !engineSwitchNotifiedRef.current) {
          engineSwitchNotifiedRef.current = true;
          toast({
            title: "Switched local voice engine",
            description: "Moved Kokoro narration to CPU WASM for clean audio.",
            duration: 5000,
          });
        }
        return;
      }

      const p = entry.pending.get(id);
      if (!p) return;
      entry.pending.delete(id);

      if (type === "ready") {
        if (engine) setKokoroEngine(engine);
        if (lms !== undefined) setKokoroLoadMs(lms);
        if (fc !== undefined) setKokoroFromCache(fc);
        setKokoroDownloadPercent(null);
        setKokoroDownloadPhase(null);
        setKokoroLoadError(null);
        setKokoroStalled(false);
        p.resolve(undefined);
      } else if (type === "audio") {
        if (engine) setKokoroEngine(engine);
        if (samples && sampleRate) {
          if (!isSaneTtsSamples(samples)) {
            p.reject(new Error("corrupt-audio"));
            return;
          }
          p.resolve(float32ToWav(samples, sampleRate));
        } else {
          p.reject(new Error("Worker returned audio with no samples"));
        }
      } else if (type === "error") {
        p.reject(new Error(message || "Worker error"));
      }
    };

    const spawn = () => {
      const w = new Worker(new URL("../workers/tts.worker.ts", import.meta.url), { type: "module" });
      w.onmessage = onMessage;
      w.onerror = onWorkerError;
      entry.bridge = {
        postMessage: (data: unknown) => w.postMessage(data),
        terminate: () => w.terminate(),
      };
    };

    const onWorkerError = (event: ErrorEvent) => {
      const detail = event.message || "Worker script failed to load";
      Array.from(entry.pending.values()).forEach((p) => p.reject(new Error(`Worker error: ${detail}`)));
      entry.pending.clear();
      entry.ready = false;
      entry.readyPromise = null;
      entry.inFlight = 0;
      setKokoroReady(false);
      setKokoroLoading(false);
      setKokoroDownloadPercent(null);
      setKokoroDownloadPhase(null);
      if (entry.retries < 1) {
        entry.retries++;
        try { spawn(); return; } catch { /* fall through */ }
      }
      setKokoroLoadError("Kokoro worker couldn't start — try Synapse Cloud Voice or Browser Voice.");
    };

    spawn();
    return entry;
  }, [toast]);

  const getPoolEntry = useCallback((): PoolEntry => {
    const pool = poolRef.current;
    const target = getPoolTarget();
    while (pool.length < target) pool.push(createPoolEntry());
    const alive = pool.filter((e) => !e.dead);
    if (alive.length === 0) {
      pool.length = 0;
      pool.push(createPoolEntry());
      return pool[0];
    }
    return alive.reduce((best, cur) => (cur.inFlight < best.inFlight ? cur : best), alive[0]);
  }, [createPoolEntry, getPoolTarget]);

  const ensureKokoroInit = useCallback(async (entry: PoolEntry): Promise<void> => {
    if (entry.ready) return;
    if (entry.readyPromise) return entry.readyPromise;
    setKokoroLoading(true);
    setKokoroLoadError(null);
    entry.readyPromise = new Promise<void>((resolve, reject) => {
      const id = ++entry.nextId;
      entry.pending.set(id, {
        resolve: () => {
          entry.ready = true;
          setKokoroReady(true);
          setKokoroLoading(false);
          resolve();
        },
        reject: (err) => {
          entry.readyPromise = null;
          setKokoroLoading(false);
          setKokoroDownloadPercent(null);
          setKokoroDownloadPhase(null);
          const msg = err instanceof Error ? err.message : "Kokoro failed to load";
          if (msg.includes("lacks WebGPU") || msg.includes("insufficient memory")) {
            setKokoroIncompatible(true);
          }
          setKokoroLoadError(msg);
          reject(err);
        },
      });
      entry.bridge.postMessage({
        id,
        type: "init",
        preference: deviceProfile.isMobile ? "wasm-q4f16" : gpuRejectedRef.current ? "wasm-q8" : "wasm-q8",
      });
    });
    return entry.readyPromise;
  }, [deviceProfile.isMobile]);

  const warmPool = useCallback(async (): Promise<void> => {
    if (poolWarmedRef.current) return;
    poolWarmedRef.current = true;
    getPoolEntry();
    for (const entry of poolRef.current) {
      if (entry.dead || entry.ready) continue;
      try { await ensureKokoroInit(entry); } catch { entry.dead = true; }
    }
  }, [ensureKokoroInit, getPoolEntry]);

  const kokoroSpeak = useCallback(async (text: string, voice: string): Promise<Blob> => {
    let entry = getPoolEntry();
    try {
      await ensureKokoroInit(entry);
    } catch (err) {
      entry.dead = true;
      const alts = poolRef.current.filter((c) => !c.dead);
      if (alts.length === 0) throw err;
      entry = getPoolEntry();
      await ensureKokoroInit(entry);
    }
    if (!poolWarmedRef.current) void warmPool();

    const timeoutMs = deviceProfile.isMobile ? 55_000 : 120_000;
    return new Promise<Blob>((resolve, reject) => {
      const id = ++entry.nextId;
      entry.inFlight++;
      const timer = setTimeout(() => {
        if (entry.pending.delete(id)) {
          entry.inFlight = Math.max(0, entry.inFlight - 1);
          reject(new Error("Kokoro synthesis timed out"));
        }
      }, timeoutMs);
      const settle = () => {
        clearTimeout(timer);
        entry.inFlight = Math.max(0, entry.inFlight - 1);
      };
      entry.pending.set(id, {
        resolve: (blob) => {
          settle();
          if (blob) resolve(blob);
          else reject(new Error("No audio returned from worker"));
        },
        reject: (err) => {
          settle();
          reject(err);
        },
      });
      entry.bridge.postMessage({ id, type: "speak", text, voice });
    });
  }, [deviceProfile.isMobile, ensureKokoroInit, getPoolEntry, warmPool]);

  const getKokoroBlockBlob = useCallback((text: string, voice: string): Promise<Blob> => {
    const key = `${voice}::${text}`;
    const cached = kokoroBlobCacheRef.current.get(key);
    if (cached) {
      kokoroBlobCacheRef.current.delete(key);
      kokoroBlobCacheRef.current.set(key, cached);
      return Promise.resolve(cached);
    }
    const inFlight = kokoroInFlightRef.current.get(key);
    if (inFlight) return inFlight;

    const promise = kokoroSpeak(text, voice)
      .catch(async (err) => {
        if (err instanceof Error && err.message === "corrupt-audio") {
          return kokoroSpeak(text, voice);
        }
        throw err;
      })
      .then((blob) => {
        kokoroInFlightRef.current.delete(key);
        kokoroBlobCacheRef.current.set(key, blob);
        if (kokoroBlobCacheRef.current.size > 50) {
          const oldest = kokoroBlobCacheRef.current.keys().next().value;
          if (oldest !== undefined) kokoroBlobCacheRef.current.delete(oldest);
        }
        return blob;
      })
      .catch((err) => {
        kokoroInFlightRef.current.delete(key);
        throw err;
      });
    kokoroInFlightRef.current.set(key, promise);
    return promise;
  }, [kokoroSpeak]);

  // ── Direct Browser Fetch for Self-Hosted Local GPU TTS Server (localhost / Tailscale LAN) ──
  const fetchLocalGpuServerBlob = useCallback(
    async (text: string, voiceOverride?: string): Promise<Blob> => {
      const b = byocConfigRef.current;
      let url = (b.url || "").trim().replace(/\/+$/, "");
      if (!url) throw new Error("Local GPU TTS URL not set in Settings.");
      if (!url.endsWith("/audio/speech") && !url.endsWith("/synthesize")) {
        url = `${url}/v1/audio/speech`;
      }
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: b.model || "kokoro",
          voice: voiceOverride || b.voice || cloudVoiceRef.current || "af_bella",
          input: cleanTextForTTS(text),
          response_format: "mp3",
        }),
      });
      if (!res.ok) {
        throw new Error(`Local GPU TTS server error (${res.status})`);
      }
      return res.blob();
    },
    [],
  );

  // ── Unified Binary Streaming Fetchers (Zero Base64 Bloat + IndexedDB Offline Cache) ──
  const fetchUnitBinaryBlob = useCallback(
    async (
      unitId: number,
      opts?: {
        topicId?: number;
        unitTitle?: string;
        courseTitle?: string;
        textFallback?: string;
        engineOverride?: string;
        voiceOverride?: string;
      },
    ): Promise<{ blob: Blob; fromOffline: boolean; chargedMicros: number }> => {
      const engine = opts?.engineOverride || serverVoicePresetRef.current;
      const voice =
        opts?.voiceOverride ||
        (engine === "qwen" || engine === "custom"
          ? qwenVoiceRef.current
          : engine === "byoc_tts"
            ? byocConfigRef.current.voice || cloudVoiceRef.current
            : cloudVoiceRef.current);
      const cacheKey = `${engine}:${voice}`;

      // 1. Instant 0ms IndexedDB offline cache hit!
      const offlineHit = await getOfflineUnitAudio(unitId, cacheKey);
      if (offlineHit) {
        return { blob: offlineHit.blob, fromOffline: true, chargedMicros: 0 };
      }

      // 2. Self-hosted browser-direct local GPU server
      if (engine === "byoc_tts" && byocConfigRef.current.provider === "local_server") {
        const blob = await fetchLocalGpuServerBlob(opts?.textFallback || "", voice);
        if (opts?.topicId) {
          void saveOfflineUnitAudio({
            topicId: opts.topicId,
            unitId,
            voiceKey: cacheKey,
            unitTitle: opts.unitTitle,
            courseTitle: opts.courseTitle,
            format: "mp3",
            blob,
          });
        }
        return { blob, fromOffline: false, chargedMicros: 0 };
      }

      // 3. Server binary streaming endpoint (disk-cached MP3/Opus + Credits regulator)
      const qs = new URLSearchParams({ engine, voice });
      const res = await fetch(`/api/tts/stream/${unitId}?${qs.toString()}`, {
        method: "GET",
        credentials: "include",
      });
      if (!res.ok) {
        let errMsg = `Audio stream failed (HTTP ${res.status})`;
        try {
          const j = await res.json();
          if (j?.message) errMsg = j.message;
        } catch { /* ignore */ }
        throw new Error(errMsg);
      }

      const chargedMicros = Number(res.headers.get("X-Synapse-Audio-Charged-Micros") || "0") || 0;
      if (chargedMicros > 0) {
        queryClient.invalidateQueries({ queryKey: ["/api/credits/status"] });
      }
      const blob = await res.blob();
      if (opts?.topicId && blob.size > 0) {
        void saveOfflineUnitAudio({
          topicId: opts.topicId,
          unitId,
          voiceKey: cacheKey,
          unitTitle: opts.unitTitle,
          courseTitle: opts.courseTitle,
          format: blob.type.includes("wav") ? "wav" : "mp3",
          blob,
        });
      }
      return { blob, fromOffline: false, chargedMicros };
    },
    [fetchLocalGpuServerBlob],
  );

  const fetchTextBinaryBlob = useCallback(
    async (
      text: string,
      opts?: {
        engineOverride?: string;
        voiceOverride?: string;
        styleInstruction?: string;
      },
    ): Promise<{ blob: Blob; chargedMicros: number }> => {
      const engine = opts?.engineOverride || serverVoicePresetRef.current;
      const voice =
        opts?.voiceOverride ||
        (engine === "qwen" || engine === "custom"
          ? qwenVoiceRef.current
          : engine === "byoc_tts"
            ? byocConfigRef.current.voice || cloudVoiceRef.current
            : cloudVoiceRef.current);

      if (engine === "byoc_tts" && byocConfigRef.current.provider === "local_server") {
        const blob = await fetchLocalGpuServerBlob(text, voice);
        return { blob, chargedMicros: 0 };
      }

      const res = await fetch("/api/tts/stream-text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          text,
          engine:
            engine === "synapse_cloud" ||
            engine === "synapse_expressive" ||
            engine === "byoc_tts" ||
            engine === "qwen" ||
            engine === "custom"
              ? engine
              : undefined,
          voice,
          styleInstruction: opts?.styleInstruction || qwenStyleInstructionRef.current || undefined,
          qwenMode: qwenModeRef.current,
          qwenVoiceDescription: qwenVoiceDescriptionRef.current || undefined,
        }),
      });
      if (!res.ok) {
        let errMsg = `Voice generation failed (HTTP ${res.status})`;
        try {
          const j = await res.json();
          if (j?.message) errMsg = j.message;
        } catch { /* ignore */ }
        throw new Error(errMsg);
      }
      const chargedMicros = Number(res.headers.get("X-Synapse-Audio-Charged-Micros") || "0") || 0;
      if (chargedMicros > 0) {
        queryClient.invalidateQueries({ queryKey: ["/api/credits/status"] });
      }
      const blob = await res.blob();
      return { blob, chargedMicros };
    },
    [fetchLocalGpuServerBlob],
  );

  // ── Shared Kokoro Runner ─────────────────────────────────────────────────
  const speakTextViaKokoro = useCallback(
    async (
      txt: string,
      myRunId: number,
      meta?: { unitId?: number; topicId?: number; unitTitle?: string; courseTitle?: string; voiceOverride?: string },
    ): Promise<boolean> => {
      if (kokoroIncompatibleRef.current) return false;
      const voice = meta?.voiceOverride || kokoroVoiceRef.current;

      // Check IndexedDB offline cache first for preloaded full-unit Kokoro WAV!
      if (meta?.unitId) {
        const offline = await getOfflineUnitAudio(meta.unitId, `kokoro:${voice}`);
        if (offline) {
          setState((prev) => ({
            ...prev,
            isLoading: false,
            isSpeaking: true,
            isOfflineHit: true,
            usingServerTTS: false,
          }));
          await playBlobAudio(offline.blob, myRunId, {
            trackTitle: meta.unitTitle || "Lesson Audio",
            courseTitle: meta.courseTitle,
            trackProgress: true,
          });
          return true;
        }
      }

      try {
        const blocks = splitIntoKokoroBlocks(txt, true, deviceProfile.isMobile);
        if (blocks.length === 0) return false;

        // Dispatch prefetch blocks IN PARALLEL across the worker pool (fixes sequential 1-worker bottleneck!)
        const poolSize = getPoolTarget();
        const PREFETCH_AHEAD = deviceProfile.isMobile ? 2 : Math.max(4, poolSize * 2);

        const pumpParallel = (fromIdx: number) => {
          const endIdx = Math.min(blocks.length, fromIdx + PREFETCH_AHEAD);
          for (let idx = fromIdx; idx < endIdx; idx++) {
            if (cancelledRef.current || runIdRef.current !== myRunId) break;
            const key = `${voice}::${blocks[idx]}`;
            if (kokoroBlobCacheRef.current.has(key) || kokoroInFlightRef.current.has(key)) continue;
            void getKokoroBlockBlob(blocks[idx], voice).catch(() => {});
          }
        };

        const collectedBlobs: Blob[] = [];
        // Start warming up block 1+ immediately on sibling workers once worker 0 is ready
        if (poolSize > 1 && blocks.length > 1) {
          setTimeout(() => {
            if (!cancelledRef.current && runIdRef.current === myRunId) pumpParallel(1);
          }, 50);
        }
        for (let bi = 0; bi < blocks.length; bi++) {
          if (cancelledRef.current || runIdRef.current !== myRunId) return true;
          const blob = await getKokoroBlockBlob(blocks[bi], voice);
          if (cancelledRef.current || runIdRef.current !== myRunId) return true;
          collectedBlobs.push(blob);
          pumpParallel(bi + 1);

          setState((prev) => ({
            ...prev,
            isLoading: false,
            isSpeaking: true,
            isOfflineHit: false,
            usingServerTTS: false,
            progress: Math.round(((bi + 1) / blocks.length) * 100),
          }));
          await playBlobAudio(blob, myRunId, {
            trackTitle: meta?.unitTitle || "Lesson Audio",
            courseTitle: meta?.courseTitle,
          });
        }

        // Persist completed full-unit Kokoro synthesis into IndexedDB so next replay is 0ms!
        if (meta?.unitId && meta?.topicId && collectedBlobs.length === blocks.length && !cancelledRef.current) {
          void concatWavBlobs(collectedBlobs)
            .then((merged) =>
              saveOfflineUnitAudio({
                topicId: meta.topicId!,
                unitId: meta.unitId!,
                voiceKey: `kokoro:${voice}`,
                unitTitle: meta.unitTitle,
                courseTitle: meta.courseTitle,
                format: "wav",
                blob: merged,
              }),
            )
            .catch(() => {});
        }
        return true;
      } catch (err) {
        if (err instanceof Error && err.message === "cancelled") return true;
        console.warn("[TTS] Kokoro local failed:", err);
        return false;
      }
    },
    [deviceProfile.isMobile, getKokoroBlockBlob, getPoolTarget, playBlobAudio],
  );

  // ── Primary `speak()` Entry Point ────────────────────────────────────────
  const speak = useCallback(
    async (
      rawText: string,
      unitId?: number,
      meta?: { topicId?: number; unitTitle?: string; courseTitle?: string },
    ) => {
      const text = cleanTextForTTS(rawText);
      if (!text) return;

      cancelActivePlayback();
      const myRunId = ++runIdRef.current;
      cancelledRef.current = false;
      activeSectionsRef.current = [];
      const currentPreset = serverVoicePresetRef.current;
      const voiceTier = getVoiceTier(currentPreset);

      // ── CRITICAL iOS FIX + LINUX BRAVE GUARD: Browser Voice runs SYNCHRONOUSLY inside user tap gesture! ──
      if (voiceTier === "server") {
        const chunks = splitIntoBrowserChunks(text);
        if (chunks.length === 0) return;
        const isLinuxNoVoices =
          typeof navigator !== "undefined" &&
          /linux/i.test(navigator.userAgent || "") &&
          window.speechSynthesis.getVoices().length === 0;
        setState((prev) => ({
          ...prev,
          isLoading: true,
          isSpeaking: false,
          isPaused: false,
          error: null,
          progress: 0,
          currentTime: 0,
          duration: 0,
          isOfflineHit: false,
          usingServerTTS: false,
          currentSectionIndex: -1,
          totalSections: 0,
          currentSectionLabel: null,
          activeTrackTitle: meta?.unitTitle || "Listening",
          activeCourseTitle: meta?.courseTitle || null,
        }));
        const ok = await runBrowserChunksSync(
          chunks,
          myRunId,
          (i, total) => {
            setState((prev) => ({ ...prev, progress: Math.round(((i + 1) / total) * 100) }));
          },
          () => {
            if (runIdRef.current === myRunId && !cancelledRef.current) {
              setState((prev) => ({ ...prev, isLoading: false, isSpeaking: true }));
            }
          },
        );
        if (runIdRef.current !== myRunId) return;
        if (ok) {
          if (!cancelledRef.current) {
            setState((prev) => ({ ...prev, isLoading: false, isSpeaking: false, progress: 100 }));
          }
          return;
        }
        const errDetail = isLinuxNoVoices
          ? "Linux Brave/Chromium has no OS speech voices installed (missing speech-dispatcher). Switch to Synapse Cloud Voice (~$0.10/hr) or Local Kokoro in Voice Settings."
          : "Browser voice did not start on this device. Switch to Synapse Cloud Voice (~$0.10/hr) or Local Kokoro in Voice Settings.";
        toast({
          title: "Browser Voice unavailable",
          description: errDetail,
          variant: "destructive",
          duration: 7500,
        });
        setState((prev) => ({
          ...prev,
          isLoading: false,
          isSpeaking: false,
          error: errDetail,
        }));
        return;
      }

      // Non-browser audio engines unlock persistent HTMLAudioElement + iOS playback AudioSession
      unlockMediaAudio();
      setState((prev) => ({
        ...prev,
        isLoading: true,
        isSpeaking: false,
        isPaused: false,
        error: null,
        progress: 0,
        currentTime: 0,
        duration: 0,
        isOfflineHit: false,
        usingServerTTS: voiceTier !== "local",
        currentSectionIndex: -1,
        totalSections: 0,
        currentSectionLabel: null,
        activeTrackTitle: meta?.unitTitle || "Listening",
        activeCourseTitle: meta?.courseTitle || null,
      }));

      try {
        // Tier: Local Kokoro
        if (voiceTier === "local") {
          const ok = await speakTextViaKokoro(text, myRunId, {
            unitId,
            topicId: meta?.topicId,
            unitTitle: meta?.unitTitle,
            courseTitle: meta?.courseTitle,
          });
          if (ok && runIdRef.current === myRunId && !cancelledRef.current) {
            setState((prev) => ({ ...prev, isLoading: false, isSpeaking: false, progress: 100 }));
            return;
          }
          if (runIdRef.current !== myRunId || cancelledRef.current) return;
          throw new Error(kokoroLoadError || "Local Kokoro could not synthesize audio on this device. Try Synapse Cloud Voice or Browser Voice.");
        }

        // Tier: Synapse Cloud Credits / Expressive / BYOC / HF Qwen (single contiguous MP3/WAV track!)
        const { blob, fromOffline } = unitId
          ? await fetchUnitBinaryBlob(unitId, {
              topicId: meta?.topicId,
              unitTitle: meta?.unitTitle,
              courseTitle: meta?.courseTitle,
              textFallback: text,
            })
          : { ...(await fetchTextBinaryBlob(text)), fromOffline: false };

        if (cancelledRef.current || runIdRef.current !== myRunId) return;

        setState((prev) => ({
          ...prev,
          isLoading: false,
          isSpeaking: true,
          isOfflineHit: fromOffline,
          usingServerTTS: !fromOffline,
        }));

        await playBlobAudio(blob, myRunId, {
          trackTitle: meta?.unitTitle || "Lesson Audio",
          courseTitle: meta?.courseTitle,
          trackProgress: true,
        });

        if (!cancelledRef.current && runIdRef.current === myRunId) {
          setState((prev) => ({ ...prev, isLoading: false, isSpeaking: false, progress: 100 }));
        }
      } catch (err) {
        if (err instanceof Error && err.message === "cancelled") return;
        const msg = err instanceof Error ? err.message : "Audio playback failed";
        toast({
          title: "Audio error",
          description: msg,
          variant: "destructive",
          duration: 7000,
        });
        if (runIdRef.current === myRunId) {
          setState((prev) => ({
            ...prev,
            isLoading: false,
            isSpeaking: false,
            isPaused: false,
            error: msg,
          }));
        }
      }
    },
    [
      cancelActivePlayback,
      runBrowserChunksSync,
      unlockMediaAudio,
      speakTextViaKokoro,
      getKokoroBlockBlob,
      getPoolTarget,
      deviceProfile.isMobile,
      fetchUnitBinaryBlob,
      fetchTextBinaryBlob,
      playBlobAudio,
      kokoroLoadError,
      toast,
    ],
  );

  // ── Section-Aware Speaking (with contiguous lock-screen optimization for Cloud unit playback!) ──
  const speakSections = useCallback(
    async (
      sections: TTSSection[],
      startIndex = 0,
      meta?: { unitId?: number; topicId?: number; unitTitle?: string; courseTitle?: string },
    ) => {
      if (sections.length === 0) return;

      cancelActivePlayback();
      const myRunId = ++runIdRef.current;
      cancelledRef.current = false;
      activeSectionsRef.current = sections;
      activeSectionMetaRef.current = meta;
      const start = Math.max(0, Math.min(startIndex, sections.length - 1));
      const currentPreset = serverVoicePresetRef.current;
      const voiceTier = getVoiceTier(currentPreset);

      // ── Fast contiguous roadtrip track when starting from section 0 of a unit on Cloud/BYOC/Qwen ──
      // Plays ONE seamless MP3/WAV track (cached in disk + IndexedDB!) so iOS lock-screen & CarPlay scrubbing work flawlessly.
      if (
        start === 0 &&
        meta?.unitId &&
        (voiceTier === "credits" || voiceTier === "byoc" || voiceTier === "cloud")
      ) {
        const combined = sections.map((s) => `${s.label}. ${s.text}`).join(" ");
        return speak(combined, meta.unitId, meta);
      }

      // ── Synchronous iOS Safari Browser Speech + Linux Brave Guard for sections ──
      if (voiceTier === "server") {
        // Flatten remaining sections into tagged chunks so chunk 0 fires synchronously in the tap!
        const taggedChunks: { sectionIdx: number; label: string; text: string }[] = [];
        for (let si = start; si < sections.length; si++) {
          const chs = splitIntoBrowserChunks(sections[si].text);
          for (const c of chs) {
            taggedChunks.push({ sectionIdx: si, label: sections[si].label, text: c });
          }
        }
        if (taggedChunks.length === 0) return;

        const isLinuxNoVoices =
          typeof navigator !== "undefined" &&
          /linux/i.test(navigator.userAgent || "") &&
          window.speechSynthesis.getVoices().length === 0;

        setState((prev) => ({
          ...prev,
          isLoading: true,
          isSpeaking: false,
          isPaused: false,
          error: null,
          progress: 0,
          currentTime: 0,
          duration: 0,
          isOfflineHit: false,
          usingServerTTS: false,
          currentSectionIndex: start,
          totalSections: sections.length,
          currentSectionLabel: sections[start]?.label ?? null,
          activeTrackTitle: meta?.unitTitle || sections[start]?.label || "Listening",
          activeCourseTitle: meta?.courseTitle || null,
        }));

        const ok = await runBrowserChunksSync(
          taggedChunks.map((t) => t.text),
          myRunId,
          (idx, total) => {
            const item = taggedChunks[idx];
            setState((prev) => ({
              ...prev,
              currentSectionIndex: item.sectionIdx,
              currentSectionLabel: item.label,
              progress: Math.round(((idx + 1) / total) * 100),
            }));
          },
          () => {
            if (runIdRef.current === myRunId && !cancelledRef.current) {
              setState((prev) => ({ ...prev, isLoading: false, isSpeaking: true }));
            }
          },
        );
        if (runIdRef.current !== myRunId) return;
        if (ok && !cancelledRef.current) {
          setState((prev) => ({
            ...prev,
            isLoading: false,
            isSpeaking: false,
            progress: 100,
            currentSectionIndex: -1,
            totalSections: 0,
            currentSectionLabel: null,
          }));
          return;
        }
        if (!ok) {
          const errDetail = isLinuxNoVoices
            ? "Linux Brave/Chromium has no OS speech voices installed (missing speech-dispatcher). Switch to Synapse Cloud Voice (~$0.10/hr) or Local Kokoro in Voice Settings."
            : "Native browser voice didn't start. Open Voice Settings to pick Synapse Cloud Voice or Kokoro.";
          toast({
            title: "Browser Voice unavailable",
            description: errDetail,
            variant: "destructive",
            duration: 7500,
          });
          setState((prev) => ({
            ...prev,
            isLoading: false,
            isSpeaking: false,
            error: errDetail,
          }));
        }
        return;
      }

      unlockMediaAudio();
      setState((prev) => ({
        ...prev,
        isLoading: true,
        isSpeaking: false,
        isPaused: false,
        error: null,
        progress: Math.round((start / sections.length) * 100),
        currentTime: 0,
        duration: 0,
        isOfflineHit: false,
        usingServerTTS: voiceTier !== "local",
        currentSectionIndex: start,
        totalSections: sections.length,
        currentSectionLabel: sections[start]?.label ?? null,
        activeTrackTitle: meta?.unitTitle || sections[start]?.label || "Listening",
        activeCourseTitle: meta?.courseTitle || null,
      }));

      try {
        // ── Cross-Section Parallel Kokoro Pipeline (eliminates inter-paragraph dead air!) ──
        if (voiceTier === "local") {
          const voice = kokoroVoiceRef.current;
          // If starting from section 0 and full unit is already preloaded in IndexedDB, play it instantly!
          if (start === 0 && meta?.unitId) {
            const offline = await getOfflineUnitAudio(meta.unitId, `kokoro:${voice}`);
            if (offline) {
              setState((prev) => ({ ...prev, isLoading: false, isSpeaking: true, isOfflineHit: true }));
              await playBlobAudio(offline.blob, myRunId, {
                trackTitle: meta.unitTitle || "Lesson Audio",
                courseTitle: meta.courseTitle,
                trackProgress: true,
              });
              if (!cancelledRef.current && runIdRef.current === myRunId) {
                setState((prev) => ({ ...prev, isLoading: false, isSpeaking: false, progress: 100, currentSectionIndex: -1, totalSections: 0, currentSectionLabel: null }));
              }
              return;
            }
          }

          // Flatten ALL remaining sections into one continuous tagged block queue so Workers 2-4
          // synthesize Section N+1 in parallel while Section N is still playing!
          const flatBlocks: { sectionIdx: number; label: string; text: string }[] = [];
          for (let si = start; si < sections.length; si++) {
            const sBlocks = splitIntoKokoroBlocks(sections[si].text, si === start, deviceProfile.isMobile);
            for (const b of sBlocks) {
              flatBlocks.push({ sectionIdx: si, label: sections[si].label, text: b });
            }
          }
          if (flatBlocks.length === 0) return;

          const poolSize = getPoolTarget();
          const PREFETCH_AHEAD = deviceProfile.isMobile ? 2 : Math.max(4, poolSize * 2);
          const pumpFlatParallel = (fromIdx: number) => {
            const endIdx = Math.min(flatBlocks.length, fromIdx + PREFETCH_AHEAD);
            for (let idx = fromIdx; idx < endIdx; idx++) {
              if (cancelledRef.current || runIdRef.current !== myRunId) break;
              const txtBlock = flatBlocks[idx].text;
              const key = `${voice}::${txtBlock}`;
              if (kokoroBlobCacheRef.current.has(key) || kokoroInFlightRef.current.has(key)) continue;
              void getKokoroBlockBlob(txtBlock, voice).catch(() => {});
            }
          };

          if (poolSize > 1 && flatBlocks.length > 1) {
            setTimeout(() => {
              if (!cancelledRef.current && runIdRef.current === myRunId) pumpFlatParallel(1);
            }, 50);
          }

          const collectedBlobs: Blob[] = [];
          for (let bi = 0; bi < flatBlocks.length; bi++) {
            if (cancelledRef.current || runIdRef.current !== myRunId) break;
            const item = flatBlocks[bi];
            const blob = await getKokoroBlockBlob(item.text, voice);
            if (cancelledRef.current || runIdRef.current !== myRunId) break;
            collectedBlobs.push(blob);
            pumpFlatParallel(bi + 1);

            setState((prev) => ({
              ...prev,
              isLoading: false,
              isSpeaking: true,
              isOfflineHit: false,
              usingServerTTS: false,
              currentSectionIndex: item.sectionIdx,
              currentSectionLabel: item.label,
              activeTrackTitle: meta?.unitTitle ? `${meta.unitTitle} · ${item.label}` : item.label,
              progress: Math.round(((bi + 1) / flatBlocks.length) * 100),
            }));

            await playBlobAudio(blob, myRunId, {
              trackTitle: meta?.unitTitle ? `${meta.unitTitle} · ${item.label}` : item.label,
              courseTitle: meta?.courseTitle,
            });
          }

          if (start === 0 && meta?.unitId && meta?.topicId && collectedBlobs.length === flatBlocks.length && !cancelledRef.current) {
            void concatWavBlobs(collectedBlobs)
              .then((merged) =>
                saveOfflineUnitAudio({
                  topicId: meta.topicId!,
                  unitId: meta.unitId!,
                  voiceKey: `kokoro:${voice}`,
                  unitTitle: meta.unitTitle,
                  courseTitle: meta.courseTitle,
                  format: "wav",
                  blob: merged,
                }),
              )
              .catch(() => {});
          }

          if (!cancelledRef.current && runIdRef.current === myRunId) {
            setState((prev) => ({
              ...prev,
              isLoading: false,
              isSpeaking: false,
              progress: 100,
              currentSectionIndex: -1,
              totalSections: 0,
              currentSectionLabel: null,
            }));
          }
          return;
        }

        let nextBinaryPromise: Promise<{ blob: Blob; chargedMicros: number }> | null = null;

        for (let i = start; i < sections.length; i++) {
          if (cancelledRef.current || runIdRef.current !== myRunId) break;
          const label = sections[i]?.label ?? `Section ${i + 1}`;
          setState((prev) => ({
            ...prev,
            currentSectionIndex: i,
            currentSectionLabel: label,
            activeTrackTitle: meta?.unitTitle ? `${meta.unitTitle} · ${label}` : label,
            progress: Math.round((i / sections.length) * 100),
          }));

          const sectionText = cleanTextForTTS(sections[i].text);
          if (!sectionText) continue;

          // Binary-streamed section with 1-section lookahead prefetch
          let currentRes: { blob: Blob; chargedMicros: number };
          if (nextBinaryPromise) {
            currentRes = await nextBinaryPromise;
            nextBinaryPromise = null;
          } else {
            currentRes = await fetchTextBinaryBlob(sectionText);
          }

          if (i + 1 < sections.length && !cancelledRef.current && runIdRef.current === myRunId) {
            const nextTxt = cleanTextForTTS(sections[i + 1].text);
            if (nextTxt) {
              nextBinaryPromise = fetchTextBinaryBlob(nextTxt).catch(() => null as any);
            }
          }

          if (cancelledRef.current || runIdRef.current !== myRunId) break;
          setState((prev) => ({
            ...prev,
            isLoading: false,
            isSpeaking: true,
            usingServerTTS: true,
            progress: Math.round(((i + 0.5) / sections.length) * 100),
          }));

          await playBlobAudio(currentRes.blob, myRunId, {
            trackTitle: meta?.unitTitle ? `${meta.unitTitle} · ${label}` : label,
            courseTitle: meta?.courseTitle,
          });
        }

        if (!cancelledRef.current && runIdRef.current === myRunId) {
          setState((prev) => ({
            ...prev,
            isLoading: false,
            isSpeaking: false,
            progress: 100,
            currentSectionIndex: -1,
            totalSections: 0,
            currentSectionLabel: null,
          }));
        }
      } catch (err) {
        if (err instanceof Error && err.message === "cancelled") return;
        const msg = err instanceof Error ? err.message : "Audio playback failed";
        toast({ title: "Audio error", description: msg, variant: "destructive" });
        if (runIdRef.current === myRunId) {
          setState((prev) => ({
            ...prev,
            isLoading: false,
            isSpeaking: false,
            isPaused: false,
            error: msg,
          }));
        }
      }
    },
    [
      cancelActivePlayback,
      speak,
      runBrowserChunksSync,
      unlockMediaAudio,
      speakTextViaKokoro,
      getKokoroBlockBlob,
      getPoolTarget,
      deviceProfile.isMobile,
      fetchTextBinaryBlob,
      playBlobAudio,
      kokoroLoadError,
      toast,
    ],
  );

  // ── Course-Level Continuous Roadtrip Playlist Queue ──────────────────────
  const playCourseQueue = useCallback(
    async (params: {
      topicId: number;
      courseTitle: string;
      units: CourseAudioQueueItem[];
      startIndex?: number;
    }) => {
      if (!params.units || params.units.length === 0) return;
      const start = Math.max(0, Math.min(params.startIndex ?? 0, params.units.length - 1));

      cancelActivePlayback();
      const myRunId = ++runIdRef.current;
      cancelledRef.current = false;
      activeSectionsRef.current = [];

      const initialQueue: CourseQueueState = {
        activeTopicId: params.topicId,
        courseTitle: params.courseTitle,
        units: params.units,
        currentUnitIndex: start,
      };
      setCourseQueue(initialQueue);
      courseQueueRef.current = initialQueue;

      const currentPreset = serverVoicePresetRef.current;
      const voiceTier = getVoiceTier(currentPreset);

      // Browser Speech synchronous start for Unit `start`
      if (voiceTier === "server") {
        const firstUnit = params.units[start];
        const firstChunks = splitIntoBrowserChunks(`${firstUnit.title}. ${firstUnit.text}`);
        setState((prev) => ({
          ...prev,
          isLoading: false,
          isSpeaking: true,
          isPaused: false,
          error: null,
          activeTrackTitle: firstUnit.title,
          activeCourseTitle: params.courseTitle,
        }));
        const okFirst = await runBrowserChunksSync(firstChunks, myRunId, (ci, tot) => {
          setState((prev) => ({ ...prev, progress: Math.round(((ci + 1) / tot) * 100) }));
        });
        if (!okFirst || cancelledRef.current || runIdRef.current !== myRunId) return;
        // Auto-advance subsequent units if enabled
        for (let ui = start + 1; ui < params.units.length; ui++) {
          if (!autoAdvanceRef.current || cancelledRef.current || runIdRef.current !== myRunId) break;
          const u = params.units[ui];
          setCourseQueue((prev) => ({ ...prev, currentUnitIndex: ui }));
          setState((prev) => ({ ...prev, activeTrackTitle: u.title, progress: 0 }));
          const chs = splitIntoBrowserChunks(`${u.title}. ${u.text}`);
          const ok = await runBrowserChunksSync(chs, myRunId, (ci, tot) => {
            setState((prev) => ({ ...prev, progress: Math.round(((ci + 1) / tot) * 100) }));
          });
          if (!ok) break;
        }
        if (!cancelledRef.current && runIdRef.current === myRunId) {
          setState((prev) => ({ ...prev, isLoading: false, isSpeaking: false, progress: 100 }));
        }
        return;
      }

      unlockMediaAudio();
      try {
        for (let ui = start; ui < params.units.length; ui++) {
          if (cancelledRef.current || runIdRef.current !== myRunId) break;
          if (ui > start && !autoAdvanceRef.current) break;

          const u = params.units[ui];
          setCourseQueue((prev) => ({ ...prev, currentUnitIndex: ui }));
          setState((prev) => ({
            ...prev,
            isLoading: true,
            isSpeaking: false,
            isPaused: false,
            error: null,
            progress: 0,
            currentTime: 0,
            duration: 0,
            activeTrackTitle: u.title,
            activeCourseTitle: params.courseTitle,
            usingServerTTS: voiceTier !== "local",
          }));

          // Background lookahead prefetch for the NEXT unit while current unit plays (zero pause between lessons!)
          const nextU = params.units[ui + 1];
          if (nextU && autoAdvanceRef.current && (voiceTier === "credits" || voiceTier === "byoc" || voiceTier === "cloud")) {
            void fetchUnitBinaryBlob(nextU.unitId, {
              topicId: params.topicId,
              unitTitle: nextU.title,
              courseTitle: params.courseTitle,
              textFallback: `${nextU.title}. ${nextU.text}`,
            }).catch(() => {});
          }

          if (voiceTier === "local") {
            const ok = await speakTextViaKokoro(`${u.title}. ${u.text}`, myRunId, {
              unitId: u.unitId,
              topicId: params.topicId,
              unitTitle: u.title,
              courseTitle: params.courseTitle,
            });
            if (!ok) throw new Error(kokoroLoadError || "Local Kokoro could not synthesize this unit.");
          } else {
            const { blob, fromOffline } = await fetchUnitBinaryBlob(u.unitId, {
              topicId: params.topicId,
              unitTitle: u.title,
              courseTitle: params.courseTitle,
              textFallback: `${u.title}. ${u.text}`,
            });
            if (cancelledRef.current || runIdRef.current !== myRunId) break;
            setState((prev) => ({
              ...prev,
              isLoading: false,
              isSpeaking: true,
              isOfflineHit: fromOffline,
              usingServerTTS: !fromOffline,
            }));
            await playBlobAudio(blob, myRunId, {
              trackTitle: u.title,
              courseTitle: params.courseTitle,
              trackProgress: true,
            });
          }
        }

        if (!cancelledRef.current && runIdRef.current === myRunId) {
          setState((prev) => ({ ...prev, isLoading: false, isSpeaking: false, progress: 100 }));
        }
      } catch (err) {
        if (err instanceof Error && err.message === "cancelled") return;
        const msg = err instanceof Error ? err.message : "Course playback failed";
        toast({ title: "Course audio stopped", description: msg, variant: "destructive" });
        if (runIdRef.current === myRunId) {
          setState((prev) => ({ ...prev, isLoading: false, isSpeaking: false, error: msg }));
        }
      }
    },
    [
      cancelActivePlayback,
      runBrowserChunksSync,
      unlockMediaAudio,
      fetchUnitBinaryBlob,
      speakTextViaKokoro,
      playBlobAudio,
      kokoroLoadError,
      toast,
    ],
  );

  // ── Per-Course Background Preloader (Server + IndexedDB Offline Pack!) ──
  const preloadCourseUnits = useCallback(
    async (params: { topicId: number; courseTitle: string; units: CourseAudioQueueItem[] }) => {
      if (!params.units || params.units.length === 0) return;
      const preset = serverVoicePresetRef.current;
      const tier = getVoiceTier(preset);

      if (tier === "server") {
        toast({
          title: "Browser Voice streams live",
          description: "OS Browser Voice doesn't need preloading (it starts instantly while screen is on). Switch to Synapse Cloud Voice, BYOC, or Local Kokoro to preload offline audio packs.",
        });
        return;
      }

      preloadAbortRef.current = false;
      setPreloadProgress({
        topicId: params.topicId,
        active: true,
        completed: 0,
        total: params.units.length,
        currentUnitTitle: params.units[0]?.title || null,
        chargedMicros: 0,
        error: null,
      });

      let totalCharged = 0;
      let done = 0;

      try {
        for (const u of params.units) {
          if (preloadAbortRef.current) break;
          setPreloadProgress((prev) => ({
            ...prev,
            currentUnitTitle: u.title,
          }));

          if (tier === "local") {
            const voice = kokoroVoiceRef.current;
            const existing = await getOfflineUnitAudio(u.unitId, `kokoro:${voice}`);
            if (!existing) {
              const blocks = splitIntoKokoroBlocks(`${u.title}. ${u.text}`, false, deviceProfile.isMobile);
              const wavParts: Blob[] = [];
              for (const b of blocks) {
                if (preloadAbortRef.current) break;
                wavParts.push(await getKokoroBlockBlob(b, voice));
              }
              if (!preloadAbortRef.current && wavParts.length > 0) {
                const merged = await concatWavBlobs(wavParts);
                await saveOfflineUnitAudio({
                  topicId: params.topicId,
                  unitId: u.unitId,
                  voiceKey: `kokoro:${voice}`,
                  unitTitle: u.title,
                  courseTitle: params.courseTitle,
                  format: "wav",
                  blob: merged,
                });
              }
            }
          } else {
            const res = await fetchUnitBinaryBlob(u.unitId, {
              topicId: params.topicId,
              unitTitle: u.title,
              courseTitle: params.courseTitle,
              textFallback: `${u.title}. ${u.text}`,
            });
            totalCharged += res.chargedMicros;
          }

          done++;
          setPreloadProgress((prev) => ({
            ...prev,
            completed: done,
            chargedMicros: totalCharged,
          }));
        }

        if (!preloadAbortRef.current) {
          toast({
            title: "Course audio ready offline",
            description: `${done} unit${done === 1 ? "" : "s"} saved to your device for instant 0ms & roadtrip playback.`,
          });
        }
        setPreloadProgress((prev) => ({ ...prev, active: false, currentUnitTitle: null }));
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Preloading stopped";
        setPreloadProgress((prev) => ({ ...prev, active: false, error: msg }));
        toast({ title: "Preloading paused", description: msg, variant: "destructive" });
      }
    },
    [deviceProfile.isMobile, fetchUnitBinaryBlob, getKokoroBlockBlob, toast],
  );

  const cancelPreload = useCallback(() => {
    preloadAbortRef.current = true;
    setPreloadProgress((prev) => ({ ...prev, active: false, currentUnitTitle: null }));
  }, []);

  // ── Speak AI Tutor Reply using Per-Mode Voice Persona ────────────────────
  const speakTutorReply = useCallback(
    async (rawText: string, tutorMode: TutorVoiceModeKey) => {
      const text = cleanTextForTTS(rawText);
      if (!text) return;
      const defaults = DEFAULT_TUTOR_VOICE_PROFILES[tutorMode];
      const override = tutorProfilesRef.current?.[tutorMode] || {};
      const voiceId = override.voiceId || defaults.voiceId;
      const qwenSpeaker = override.qwenSpeaker || defaults.qwenSpeaker;
      const styleDescriptor = override.styleDescriptor || defaults.styleDescriptor;

      cancelActivePlayback();
      const myRunId = ++runIdRef.current;
      cancelledRef.current = false;
      const preset = serverVoicePresetRef.current;
      const tier = getVoiceTier(preset);

      if (tier === "server") {
        const chunks = splitIntoBrowserChunks(text);
        setState((prev) => ({
          ...prev,
          isLoading: false,
          isSpeaking: true,
          isPaused: false,
          activeTrackTitle: `${defaults.label}`,
          activeCourseTitle: "Synapse Tutor",
        }));
        await runBrowserChunksSync(chunks, myRunId);
        if (runIdRef.current === myRunId && !cancelledRef.current) {
          setState((prev) => ({ ...prev, isSpeaking: false, isLoading: false }));
        }
        return;
      }

      unlockMediaAudio();
      setState((prev) => ({
        ...prev,
        isLoading: true,
        isSpeaking: false,
        isPaused: false,
        error: null,
        activeTrackTitle: override.label || defaults.label,
        activeCourseTitle: "Synapse Tutor",
      }));

      try {
        if (tier === "local") {
          const ok = await speakTextViaKokoro(text, myRunId, {
            voiceOverride: voiceId,
            unitTitle: defaults.label,
            courseTitle: "Synapse Tutor",
          });
          if (ok && runIdRef.current === myRunId && !cancelledRef.current) {
            setState((prev) => ({ ...prev, isSpeaking: false, isLoading: false }));
          }
          return;
        }
        const chosenVoice = preset === "qwen" || preset === "custom" ? qwenSpeaker : voiceId;
        const { blob } = await fetchTextBinaryBlob(text, {
          engineOverride: preset,
          voiceOverride: chosenVoice,
          styleInstruction: styleDescriptor,
        });
        if (cancelledRef.current || runIdRef.current !== myRunId) return;
        setState((prev) => ({ ...prev, isLoading: false, isSpeaking: true, usingServerTTS: true }));
        await playBlobAudio(blob, myRunId, {
          trackTitle: defaults.label,
          courseTitle: "Synapse Tutor",
          trackProgress: true,
        });
        if (runIdRef.current === myRunId && !cancelledRef.current) {
          setState((prev) => ({ ...prev, isSpeaking: false, isLoading: false }));
        }
      } catch (err) {
        if (err instanceof Error && err.message === "cancelled") return;
        if (runIdRef.current === myRunId) {
          setState((prev) => ({ ...prev, isLoading: false, isSpeaking: false }));
        }
      }
    },
    [cancelActivePlayback, runBrowserChunksSync, unlockMediaAudio, speakTextViaKokoro, fetchTextBinaryBlob, playBlobAudio],
  );

  const previewVoice = useCallback(
    async (overrideEngine?: string, overrideVoice?: string) => {
      const sample = "Welcome to Synapse Journey. Your audio course is crystal clear and ready for the road.";
      const prevPreset = serverVoicePresetRef.current;
      const prevCloud = cloudVoiceRef.current;
      const prevKokoro = kokoroVoiceRef.current;
      if (overrideEngine) serverVoicePresetRef.current = overrideEngine;
      if (overrideVoice) {
        cloudVoiceRef.current = overrideVoice;
        kokoroVoiceRef.current = overrideVoice;
      }
      try {
        await speak(sample, undefined, { unitTitle: "Voice Preview", courseTitle: "SynapseJourney" });
      } finally {
        serverVoicePresetRef.current = prevPreset;
        cloudVoiceRef.current = prevCloud;
        kokoroVoiceRef.current = prevKokoro;
      }
    },
    [speak],
  );

  // ── Transport & Navigation Controls ──────────────────────────────────────
  const jumpToSection = useCallback((index: number) => {
    const sects = activeSectionsRef.current;
    if (!sects || sects.length === 0) return;
    const clamped = Math.max(0, Math.min(index, sects.length - 1));
    void speakSections(sects, clamped, activeSectionMetaRef.current);
  }, [speakSections]);

  const nextSection = useCallback(() => {
    const sects = activeSectionsRef.current;
    if (!sects || sects.length === 0) return;
    const nextIdx = state.currentSectionIndex + 1;
    if (nextIdx < sects.length) void speakSections(sects, nextIdx, activeSectionMetaRef.current);
  }, [speakSections, state.currentSectionIndex]);

  const prevSection = useCallback(() => {
    const sects = activeSectionsRef.current;
    if (!sects || sects.length === 0) return;
    const prevIdx = Math.max(0, state.currentSectionIndex - 1);
    void speakSections(sects, prevIdx, activeSectionMetaRef.current);
  }, [speakSections, state.currentSectionIndex]);

  const nextUnit = useCallback(() => {
    const q = courseQueueRef.current;
    if (!q.activeTopicId || q.units.length === 0) return;
    const nextIdx = q.currentUnitIndex + 1;
    if (nextIdx < q.units.length) {
      void playCourseQueue({
        topicId: q.activeTopicId,
        courseTitle: q.courseTitle || "Course",
        units: q.units,
        startIndex: nextIdx,
      });
    }
  }, [playCourseQueue]);

  const prevUnit = useCallback(() => {
    const q = courseQueueRef.current;
    if (!q.activeTopicId || q.units.length === 0) return;
    const prevIdx = Math.max(0, q.currentUnitIndex - 1);
    void playCourseQueue({
      topicId: q.activeTopicId,
      courseTitle: q.courseTitle || "Course",
      units: q.units,
      startIndex: prevIdx,
    });
  }, [playCourseQueue]);

  const seekBy = useCallback((deltaSeconds: number) => {
    const audio = audioRef.current || persistentAudioRef.current;
    if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
    const target = Math.max(0, Math.min(audio.duration - 0.1, (audio.currentTime || 0) + deltaSeconds));
    audio.currentTime = target;
    setState((prev) => ({
      ...prev,
      currentTime: target,
      progress: Math.min(100, Math.round((target / audio.duration) * 100)),
    }));
    syncMediaSessionPosition(audio);
  }, [syncMediaSessionPosition]);

  const seekTo = useCallback((seconds: number) => {
    const audio = audioRef.current || persistentAudioRef.current;
    if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
    const target = Math.max(0, Math.min(audio.duration - 0.1, seconds));
    audio.currentTime = target;
    setState((prev) => ({
      ...prev,
      currentTime: target,
      progress: Math.min(100, Math.round((target / audio.duration) * 100)),
    }));
    syncMediaSessionPosition(audio);
  }, [syncMediaSessionPosition]);

  const stop = useCallback(() => {
    runIdRef.current++;
    cancelActivePlayback();
    if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
      try { navigator.mediaSession.playbackState = "none"; } catch { /* ignore */ }
    }
    setState((prev) => ({
      ...prev,
      isSpeaking: false,
      isPaused: false,
      isLoading: false,
      usingServerTTS: false,
      currentTime: 0,
      duration: 0,
      currentSectionIndex: -1,
      totalSections: 0,
      currentSectionLabel: null,
    }));
  }, [cancelActivePlayback]);

  const pause = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
    } else if (BROWSER_SPEECH_SUPPORTED) {
      try { window.speechSynthesis.pause(); } catch { /* ignore */ }
    }
    if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
      try { navigator.mediaSession.playbackState = "paused"; } catch { /* ignore */ }
    }
    setState((prev) => ({ ...prev, isPaused: true }));
  }, []);

  const resume = useCallback(() => {
    if (audioRef.current) {
      setIOSAudioSessionPlayback();
      audioRef.current.play().catch(console.error);
    } else if (BROWSER_SPEECH_SUPPORTED) {
      try { window.speechSynthesis.resume(); } catch { /* ignore */ }
    }
    if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
      try { navigator.mediaSession.playbackState = "playing"; } catch { /* ignore */ }
    }
    setState((prev) => ({ ...prev, isPaused: false }));
  }, []);

  // Wire hardware MediaSession action handlers (Lock Screen, AirPods, CarPlay, Steering Wheel!)
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    const safeHandle = (action: MediaSessionAction, fn: MediaSessionActionHandler | null) => {
      try { ms.setActionHandler(action, fn); } catch { /* unsupported action */ }
    };
    safeHandle("play", () => resume());
    safeHandle("pause", () => pause());
    safeHandle("stop", () => stop());
    safeHandle("seekbackward", (details) => seekBy(-(details.seekOffset || 15)));
    safeHandle("seekforward", (details) => seekBy(details.seekOffset || 15));
    safeHandle("previoustrack", () => {
      if (courseQueueRef.current.units.length > 1) prevUnit();
      else prevSection();
    });
    safeHandle("nexttrack", () => {
      if (courseQueueRef.current.units.length > 1) nextUnit();
      else nextSection();
    });
  }, [pause, resume, stop, seekBy, prevUnit, nextUnit, prevSection, nextSection]);

  // ── Settings Mutators ────────────────────────────────────────────────────
  const persistSpeedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const setRate = useCallback((newRate: number) => {
    const clamped = Math.max(0.5, Math.min(3, newRate));
    setRateState(clamped);
    rateRef.current = clamped;
    try { localStorage.setItem(SPEED_STORAGE_KEY, String(clamped)); } catch { /* ignore */ }
    if (audioRef.current) applyPitchPreservedRate(audioRef.current, clamped);
    if (persistentAudioRef.current) applyPitchPreservedRate(persistentAudioRef.current, clamped);
    if (persistSpeedTimerRef.current) clearTimeout(persistSpeedTimerRef.current);
    persistSpeedTimerRef.current = setTimeout(() => {
      fetch("/api/tts/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ playbackSpeed: clamped }),
      }).catch(() => {});
    }, 600);
  }, [applyPitchPreservedRate]);

  const setSelectedVoice = useCallback((voiceName: string) => {
    setSelectedVoiceState(voiceName);
    voiceRef.current = voiceName;
    try { localStorage.setItem(BROWSER_VOICE_KEY, voiceName); } catch { /* ignore */ }
  }, []);

  const setServerVoicePreset = useCallback(async (preset: string) => {
    serverVoicePresetRef.current = preset;
    setServerVoicePresetState(preset);
    setState((prev) => ({ ...prev, error: null }));
    try {
      localStorage.setItem("tts_engine_pinned", "1");
      localStorage.setItem(PRESET_STORAGE_KEY, preset);
    } catch { /* ignore */ }
    try {
      await fetch("/api/tts/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ voicePreset: preset, playbackSpeed: rateRef.current }),
      });
    } catch (e) {
      console.warn("Failed to save TTS preset:", e);
    }
  }, []);

  const setCloudVoice = useCallback((voiceId: string) => {
    setCloudVoiceState(voiceId);
    cloudVoiceRef.current = voiceId;
    try { localStorage.setItem(CLOUD_VOICE_KEY, voiceId); } catch { /* ignore */ }
    fetch("/api/tts/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ cloudVoice: voiceId }),
    }).catch(() => {});
  }, []);

  const setQwenModelSize = useCallback((size: "0.6B" | "1.7B") => {
    setQwenModelSizeState(size);
    qwenModelSizeRef.current = size;
    try { localStorage.setItem(QWEN_MODEL_SIZE_KEY, size); } catch { /* ignore */ }
    fetch("/api/tts/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ qwenModelSize: size }),
    }).catch(() => {});
  }, []);

  const saveByocConfig = useCallback(async (patch: {
    provider?: ByocTtsProviderId | null;
    url?: string | null;
    apiKey?: string | null;
    model?: string | null;
    voice?: string | null;
  }) => {
    const res = await fetch("/api/tts/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        byocProvider: patch.provider,
        byocUrl: patch.url,
        byocApiKey: patch.apiKey,
        byocModel: patch.model,
        byocVoice: patch.voice,
      }),
    });
    if (!res.ok) throw new Error("Failed to save BYOC TTS configuration");
    setByocConfig((prev) => {
      const next: ByocTtsSettingsState = {
        provider: patch.provider !== undefined ? patch.provider : prev.provider,
        url: patch.url !== undefined ? (patch.url || "") : prev.url,
        hasApiKey:
          patch.apiKey === null
            ? false
            : patch.apiKey && patch.apiKey.trim().length > 0
              ? true
              : prev.hasApiKey,
        model: patch.model !== undefined ? (patch.model || "") : prev.model,
        voice: patch.voice !== undefined ? (patch.voice || "") : prev.voice,
      };
      byocConfigRef.current = next;
      return next;
    });
    queryClient.invalidateQueries({ queryKey: ["/api/tts/settings"] });
  }, []);

  const saveTutorVoiceProfiles = useCallback(async (next: TutorVoiceSettingsMap) => {
    setTutorVoiceProfiles(next);
    tutorProfilesRef.current = next;
    const res = await fetch("/api/tts/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ tutorVoiceProfiles: next }),
    });
    if (!res.ok) throw new Error("Failed to save tutor voice profiles");
    queryClient.invalidateQueries({ queryKey: ["/api/tts/settings"] });
  }, []);

  const setAutoAdvanceUnits = useCallback((val: boolean) => {
    setAutoAdvanceUnitsState(val);
    autoAdvanceRef.current = val;
    try { localStorage.setItem(AUTO_ADVANCE_KEY, val ? "1" : "0"); } catch { /* ignore */ }
  }, []);

  const getOfflineCourseStatus = useCallback(
    async (topicId: number) => listOfflineCourseUnits(topicId, getActiveVoiceCacheKey()),
    [getActiveVoiceCacheKey],
  );

  const clearCourseOfflineCache = useCallback((topicId: number) => clearOfflineCourseAudio(topicId), []);

  const isAudioCached = useCallback(async (unitId: number): Promise<boolean> => {
    const offline = await getOfflineUnitAudio(unitId, getActiveVoiceCacheKey());
    if (offline) return true;
    try {
      const res = await fetch(`/api/tts/cache-status/${unitId}`, { credentials: "include" });
      const data = await res.json();
      return data.cached === true;
    } catch {
      return false;
    }
  }, [getActiveVoiceCacheKey]);

  const setKokoroVoice = useCallback((voiceId: string) => {
    setKokoroVoiceState(voiceId);
    kokoroVoiceRef.current = voiceId;
    try { localStorage.setItem(KOKORO_VOICE_KEY, voiceId); } catch { /* ignore */ }
  }, []);

  const setQwenVoice = useCallback((voiceId: string) => {
    setQwenVoiceState(voiceId);
    qwenVoiceRef.current = voiceId;
    try { localStorage.setItem(QWEN_VOICE_KEY, voiceId); } catch { /* ignore */ }
  }, []);

  const setQwenMode = useCallback((mode: QwenMode) => {
    setQwenModeState(mode);
    qwenModeRef.current = mode;
    try { localStorage.setItem(QWEN_MODE_KEY, mode); } catch { /* ignore */ }
    fetch("/api/tts/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ qwenMode: mode }),
    }).catch(() => {});
  }, []);

  const setQwenStyleInstruction = useCallback((text: string) => {
    const trimmed = text.slice(0, 500);
    setQwenStyleInstructionState(trimmed);
    qwenStyleInstructionRef.current = trimmed;
    try { if (trimmed) localStorage.setItem(QWEN_STYLE_KEY, trimmed); else localStorage.removeItem(QWEN_STYLE_KEY); } catch { /* ignore */ }
    fetch("/api/tts/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ qwenStyleInstruction: trimmed }),
    }).catch(() => {});
  }, []);

  const setQwenVoiceDescription = useCallback((text: string) => {
    const trimmed = text.slice(0, 500);
    setQwenVoiceDescriptionState(trimmed);
    qwenVoiceDescriptionRef.current = trimmed;
    try { if (trimmed) localStorage.setItem(QWEN_VOICE_DESC_KEY, trimmed); else localStorage.removeItem(QWEN_VOICE_DESC_KEY); } catch { /* ignore */ }
    fetch("/api/tts/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ qwenVoiceDescription: trimmed }),
    }).catch(() => {});
  }, []);

  const setRefText = useCallback((text: string) => {
    const trimmed = text.slice(0, 1000);
    setRefTextState(trimmed);
    refTextRef.current = trimmed;
    try { if (trimmed) localStorage.setItem(QWEN_REF_TEXT_KEY, trimmed); else localStorage.removeItem(QWEN_REF_TEXT_KEY); } catch { /* ignore */ }
    fetch("/api/tts/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ refText: trimmed }),
    }).catch(() => {});
  }, []);

  return {
    ...state,
    speak,
    speakSections,
    playCourseQueue,
    speakTutorReply,
    previewVoice,
    jumpToSection,
    nextSection,
    prevSection,
    nextUnit,
    prevUnit,
    seekBy,
    seekTo,
    stop,
    pause,
    resume,
    setRate,
    setSelectedVoice,
    rate,
    selectedVoiceName,
    serverVoicePreset,
    setServerVoicePreset,
    cloudVoice,
    setCloudVoice,
    qwenModelSize,
    setQwenModelSize,
    byocConfig,
    saveByocConfig,
    tutorVoiceProfiles,
    saveTutorVoiceProfiles,
    synapseCloudConfigured,
    synapseExpressiveConfigured,
    realtimeVoiceConfigured,
    autoAdvanceUnits,
    setAutoAdvanceUnits,
    courseQueue,
    preloadProgress,
    preloadCourseUnits,
    cancelPreload,
    getOfflineCourseStatus,
    clearCourseOfflineCache,
    getActiveVoiceCacheKey,
    isAudioCached,
    deviceProfile,
    kokoroReady,
    kokoroLoading,
    kokoroStalled,
    kokoroDownloadPercent,
    kokoroDownloadPhase,
    kokoroLoadError,
    kokoroDeviceWarning,
    kokoroEngine,
    kokoroLoadMs,
    kokoroFromCache,
    kokoroIncompatible,
    kokoroVoice,
    setKokoroVoice,
    qwenVoice,
    setQwenVoice,
    qwenMode,
    setQwenMode,
    qwenStyleInstruction,
    setQwenStyleInstruction,
    qwenVoiceDescription,
    setQwenVoiceDescription,
    refText,
    setRefText,
  };
}

export function TTSProvider({ children }: { children: React.ReactNode }) {
  const tts = useTTSImpl();
  return <TTSContext.Provider value={tts}>{children}</TTSContext.Provider>;
}

export function useTTS(): UseTTSReturn {
  const ctx = useContext(TTSContext);
  if (!ctx) throw new Error("useTTS must be used within TTSProvider");
  return ctx;
}
