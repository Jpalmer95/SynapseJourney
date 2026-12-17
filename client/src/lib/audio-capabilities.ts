/**
 * Device Audio Capability Profiler & Smart Engine Recommender
 *
 * Inspects browser, OS, RAM, WebGPU, COOP/COEP isolation, MediaSession, and AudioSession
 * capabilities so learners on iPhone, Android, Tesla/in-car browsers, or desktops get clear,
 * accurate guidance about which audio engine will perform best on their device.
 */

export interface AudioDeviceProfile {
  isIOS: boolean;
  isIPad: boolean;
  isSafari: boolean;
  isAndroid: boolean;
  isTeslaBrowser: boolean;
  isCarBrowser: boolean;
  isMobile: boolean;
  deviceMemoryGb: number | null;
  hardwareConcurrency: number;
  hasWebGPU: boolean;
  crossOriginIsolated: boolean;
  hasSpeechSynthesis: boolean;
  hasMediaSession: boolean;
  hasAudioSession: boolean;
  hasWakeLock: boolean;
  hasManagedMediaSource: boolean;
  kokoroSupported: boolean;
  kokoroRecommended: boolean;
  deviceLabel: string;
  recommendedEngines: string[];
  bannerTitle: string;
  bannerDetail: string;
  bannerTone: "info" | "amber";
}

export interface EngineDeviceGuidance {
  badge: string;
  tone: "emerald" | "blue" | "amber" | "red";
  note: string;
  disabled?: boolean;
}

let cachedProfile: AudioDeviceProfile | null = null;

export function getAudioDeviceProfile(): AudioDeviceProfile {
  if (cachedProfile) return cachedProfile;
  if (typeof navigator === "undefined" || typeof window === "undefined") {
    return {
      isIOS: false,
      isIPad: false,
      isSafari: false,
      isAndroid: false,
      isTeslaBrowser: false,
      isCarBrowser: false,
      isMobile: false,
      deviceMemoryGb: null,
      hardwareConcurrency: 4,
      hasWebGPU: false,
      crossOriginIsolated: false,
      hasSpeechSynthesis: false,
      hasMediaSession: false,
      hasAudioSession: false,
      hasWakeLock: false,
      hasManagedMediaSource: false,
      kokoroSupported: true,
      kokoroRecommended: true,
      deviceLabel: "Desktop Browser",
      recommendedEngines: ["synapse_cloud", "kokoro", "browser"],
      bannerTitle: "Desktop audio ready",
      bannerDetail: "All voice tiers are supported on this device.",
      bannerTone: "info",
    };
  }

  const ua = navigator.userAgent || "";
  const uaLower = ua.toLowerCase();

  const isIPad =
    /ipad/i.test(ua) ||
    (navigator.platform === "MacIntel" && typeof navigator.maxTouchPoints === "number" && navigator.maxTouchPoints > 1);
  const isIOS = /iphone|ipod/i.test(ua) || isIPad;
  const isSafari = /safari/i.test(ua) && !/chrome|crios|fxios|edg|android/i.test(ua);
  const isAndroid = /android/i.test(ua);
  const isTeslaBrowser = uaLower.includes("tesla") || uaLower.includes("qtcarbrowser");
  const isCarBrowser =
    isTeslaBrowser ||
    uaLower.includes("automotive") ||
    uaLower.includes("carplay") ||
    uaLower.includes("rivian") ||
    uaLower.includes("polestar");
  const isMobile = isIOS || isAndroid || /mobile/i.test(ua);

  const memRaw = (navigator as unknown as { deviceMemory?: number }).deviceMemory;
  const deviceMemoryGb = typeof memRaw === "number" && Number.isFinite(memRaw) ? memRaw : null;
  const hardwareConcurrency = navigator.hardwareConcurrency || 4;
  const hasWebGPU = "gpu" in navigator;
  const crossOriginIsolated = Boolean((window as unknown as { crossOriginIsolated?: boolean }).crossOriginIsolated);
  const hasSpeechSynthesis = "speechSynthesis" in window;
  const hasMediaSession = "mediaSession" in navigator;
  const hasAudioSession = "audioSession" in navigator;
  const hasWakeLock = "wakeLock" in navigator;
  const hasManagedMediaSource = "ManagedMediaSource" in window;

  const isOldIOS = isIOS && (uaLower.includes("os 12_") || uaLower.includes("os 13_") || uaLower.includes("os 14_"));
  const lowRam = deviceMemoryGb !== null && deviceMemoryGb < 2;

  const kokoroSupported = !isTeslaBrowser && !lowRam && !isOldIOS;
  // On iOS Safari WebKit, strict per-worker Jetsam RAM caps + single-threaded WASM make Kokoro slow/unreliable
  const kokoroRecommended = kokoroSupported && !isIOS && !isCarBrowser && (deviceMemoryGb === null || deviceMemoryGb >= 4);

  let deviceLabel = "Desktop Browser";
  let recommendedEngines = ["kokoro", "synapse_cloud", "browser"];
  let bannerTitle = "Desktop Audio · All Engines Supported";
  let bannerDetail =
    "Local Kokoro (free offline), Synapse Cloud Voice (~$0.10/hr with Credits), HF Qwen3, BYOC, and Browser Voice all work well here.";
  let bannerTone: "info" | "amber" = "info";

  if (isCarBrowser) {
    deviceLabel = isTeslaBrowser ? "Tesla In-Car Browser" : "Vehicle Browser";
    recommendedEngines = ["synapse_cloud", "byoc_tts", "browser"];
    bannerTitle = `${deviceLabel} detected — Best: Synapse Cloud or BYOC Voice`;
    bannerDetail =
      "In-car browsers block heavy local AI audio models. Use Synapse Cloud Voice (~$0.10/hr via Credits) or BYOC Cloud for instant streaming MP3 playback, or Browser Voice for free.";
    bannerTone = "amber";
  } else if (isIOS) {
    deviceLabel = isIPad ? "iPad Safari" : "iPhone Safari";
    recommendedEngines = ["synapse_cloud", "byoc_tts", "browser"];
    bannerTitle = `${deviceLabel} detected — Best for Driving & Lock-Screen: Synapse Cloud Voice`;
    bannerDetail =
      "On iOS, Synapse Cloud Voice (~$0.10/hr via Credits) or BYOC Cloud streams native MP3 with Lock Screen, AirPods & CarPlay controls and offline course preloading. Browser Voice works instantly while screen is awake; Local Kokoro is heavy for Safari's mobile memory limit.";
    bannerTone = "amber";
  } else if (isAndroid) {
    deviceLabel = "Android Mobile";
    recommendedEngines = ["synapse_cloud", "byoc_tts", "browser", "kokoro"];
    bannerTitle = "Android detected — Best for Roadtrips: Synapse Cloud + Course Preload";
    bannerDetail =
      "Synapse Cloud Voice (~$0.10/hr) or BYOC Cloud streams zero-battery MP3 with lock-screen & Bluetooth controls. Browser Voice is free and instant; Local Kokoro works on 6GB+ phones (may drain battery).";
    bannerTone = "info";
  }

  cachedProfile = {
    isIOS,
    isIPad,
    isSafari,
    isAndroid,
    isTeslaBrowser,
    isCarBrowser,
    isMobile,
    deviceMemoryGb,
    hardwareConcurrency,
    hasWebGPU,
    crossOriginIsolated,
    hasSpeechSynthesis,
    hasMediaSession,
    hasAudioSession,
    hasWakeLock,
    hasManagedMediaSource,
    kokoroSupported,
    kokoroRecommended,
    deviceLabel,
    recommendedEngines,
    bannerTitle,
    bannerDetail,
    bannerTone,
  };
  return cachedProfile;
}

export function getEngineDeviceGuidance(
  engineId: string,
  profile: AudioDeviceProfile = getAudioDeviceProfile(),
): EngineDeviceGuidance {
  switch (engineId) {
    case "synapse_cloud":
      return {
        badge: profile.isIOS || profile.isCarBrowser || profile.isAndroid ? "Best for this device" : "Roadtrip Ready",
        tone: "emerald",
        note: "Streams compact MP3 (~$0.10/hr via Credits). Works on iPhone lock-screen, CarPlay, Tesla & offline after preloading.",
      };
    case "synapse_expressive":
      return {
        badge: "Expressive Pro",
        tone: "blue",
        note: "Style-directed cloud voice (~$1.50/hr via Credits). Ideal for Socratic/Feynman tutor personas & lock-screen listening.",
      };
    case "byoc_tts":
      return {
        badge: profile.isIOS || profile.isCarBrowser ? "Great for this device" : "Zero Platform Fee",
        tone: "blue",
        note: "Uses your own cloud TTS key (DeepInfra, Inworld, Deepgram, Cartesia, OpenAI, ElevenLabs) or self-hosted GPU TTS server.",
      };
    case "browser":
      if (!profile.hasSpeechSynthesis) {
        return {
          badge: "Unavailable",
          tone: "red",
          note: "This browser does not expose the Web Speech API. Use Synapse Cloud or BYOC Voice.",
          disabled: true,
        };
      }
      if (profile.isIOS) {
        return {
          badge: "Screen-On Free",
          tone: "amber",
          note: "Instant & free while screen is awake (iOS pauses Web Speech when the screen locks — use Cloud Voice for roadtrips).",
        };
      }
      return {
        badge: "Instant Free",
        tone: "emerald",
        note: "Built-in OS speech · starts immediately with zero downloads or credits.",
      };
    case "kokoro":
      if (!profile.kokoroSupported) {
        return {
          badge: "Not Supported",
          tone: "red",
          note: profile.isTeslaBrowser
            ? "Tesla's browser cannot run on-device neural WASM models. Use Synapse Cloud or Browser Voice."
            : "Insufficient browser memory for local neural synthesis. Use Synapse Cloud or Browser Voice.",
          disabled: true,
        };
      }
      if (profile.isIOS) {
        return {
          badge: "Desktop Best",
          tone: "amber",
          note: "Uses a ~45MB mobile neural model inside Safari; may load slowly or hit iOS memory limits. Synapse Cloud uses the exact same 54 voices with zero phone lag.",
        };
      }
      return {
        badge: profile.kokoroRecommended ? "Best Free Neural" : "Free Offline",
        tone: "emerald",
        note: "Runs privately on your device (54 voices). Free forever & offline after first download.",
      };
    case "qwen":
    case "custom":
      return {
        badge: "Creative / Clone",
        tone: "blue",
        note: "HF ZeroGPU (free / optional HF token): text-prompt Voice Design & Voice Cloning. Fast 0.6B default; queue times vary.",
      };
    default:
      return {
        badge: "Available",
        tone: "blue",
        note: "Ready to use.",
      };
  }
}
