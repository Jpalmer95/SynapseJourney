import { useState, useRef, useEffect } from "react";
import {
  Volume2,
  Loader2,
  Pause,
  Play,
  Settings2,
  Check,
  Mic,
  Square,
  Zap,
  Cloud,
  ChevronDown,
  X,
  AlertTriangle,
  SkipBack,
  SkipForward,
  Sparkles,
  Server,
  Smartphone,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
} from "@/components/ui/tabs";
import { Slider } from "@/components/ui/slider";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { useTTS, type TTSSection } from "@/hooks/use-tts";
import { useToast } from "@/hooks/use-toast";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { KOKORO_VOICES, QWEN_VOICES, getVoiceTier } from "@/lib/tts-constants";
import type { QwenMode } from "@/lib/tts-constants";
import { getEngineDeviceGuidance } from "@/lib/audio-capabilities";

interface TTSButtonProps {
  text: string;
  unitId?: number;
  topicId?: number;
  unitTitle?: string;
  courseTitle?: string;
  className?: string;
  variant?: "default" | "outline" | "ghost" | "secondary";
  size?: "default" | "sm" | "lg" | "icon";
  showLabel?: boolean;
  sections?: TTSSection[];
}

/** Encode an AudioBuffer as a 16-bit PCM WAV Blob (server expects WAV/MP3/OGG). */
function audioBufferToWavBlob(buffer: AudioBuffer): Blob {
  const numCh = Math.min(2, buffer.numberOfChannels);
  const sr = buffer.sampleRate;
  const length = buffer.length * numCh;
  const view = new DataView(new ArrayBuffer(44 + length * 2));
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numCh, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * numCh * 2, true);
  view.setUint16(32, numCh * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, length * 2, true);

  const channels: Float32Array[] = [];
  for (let c = 0; c < numCh; c++) channels.push(buffer.getChannelData(c));
  let offset = 44;
  for (let i = 0; i < buffer.length; i++) {
    for (let c = 0; c < numCh; c++) {
      const s = Math.max(-1, Math.min(1, channels[c][i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([view.buffer], { type: "audio/wav" });
}

/** Decode a MediaRecorder blob (webm/opus etc.) and re-encode as WAV File. */
async function blobToWavFile(blob: Blob): Promise<File> {
  const arrayBuffer = await blob.arrayBuffer();
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AC();
  try {
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    return new File([audioBufferToWavBlob(audioBuffer)], "recording.wav", { type: "audio/wav" });
  } finally {
    void ctx.close();
  }
}

export function TTSButton({
  text,
  unitId,
  topicId,
  unitTitle,
  courseTitle,
  className,
  variant = "outline",
  size = "sm",
  showLabel = false,
  sections,
}: TTSButtonProps) {
  const {
    isLoading,
    isSpeaking,
    isPaused,
    error: ttsError,
    rate,
    availableVoices,
    selectedVoiceName,
    setSelectedVoice,
    speak,
    speakSections,
    previewVoice,
    stop,
    pause,
    resume,
    setRate,
    serverVoicePreset,
    setServerVoicePreset,
    cloudVoice,
    setCloudVoice,
    qwenModelSize,
    setQwenModelSize,
    byocConfig,
    synapseCloudConfigured,
    synapseExpressiveConfigured,
    deviceProfile,
    currentSectionIndex,
    totalSections,
    kokoroLoading,
    kokoroDownloadPercent,
    kokoroDownloadPhase,
    kokoroLoadError,
    kokoroDeviceWarning,
    kokoroReady,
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
  } = useTTS();

  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showAllKokoroVoices, setShowAllKokoroVoices] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<"idle" | "success" | "error">("idle");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [activeQwenTab, setActiveQwenTab] = useState<QwenMode>(qwenMode);
  const fileRef = useRef<HTMLInputElement>(null);
  const kokoroWarmShownRef = useRef(false);

  useEffect(() => {
    setActiveQwenTab(qwenMode);
  }, [qwenMode]);

  const activeTier = getVoiceTier(serverVoicePreset);

  const handleQwenTabChange = (tabValue: string) => {
    const mode = tabValue as QwenMode;
    setActiveQwenTab(mode);
    setQwenMode(mode);
  };

  useEffect(() => {
    if (kokoroLoading && serverVoicePreset === "kokoro" && !kokoroWarmShownRef.current) {
      kokoroWarmShownRef.current = true;
      toast({
        title: "Loading Kokoro voice model…",
        description: "First-time load caches the model in your browser — subsequent playback is instant.",
        duration: 15000,
      });
    }
    if (!kokoroLoading) {
      kokoroWarmShownRef.current = false;
    }
  }, [kokoroLoading, serverVoicePreset, toast]);

  const { data: cacheStatus } = useQuery<{ cached: boolean }>({
    queryKey: unitId ? [`/api/tts/cache-status/${unitId}`] : ["no-unit"],
    enabled: !!unitId && (serverVoicePreset === "qwen" || serverVoicePreset === "custom"),
    staleTime: 30000,
    retry: false,
  });

  const isInSectionMode = !!(sections && sections.length > 0 && totalSections > 0 &&
    ((isSpeaking || isPaused || isLoading) || !!ttsError));
  const currentLabel = isInSectionMode && currentSectionIndex >= 0 ? sections[currentSectionIndex]?.label : null;

  const isKokoroDownloading = kokoroLoading && kokoroDownloadPhase === "download";
  const kokoroProgressLabel = isKokoroDownloading ? "Downloading model…" : "Compiling model…";
  const kokoroProgressPct   = isKokoroDownloading && kokoroDownloadPercent !== null ? kokoroDownloadPercent : null;

  const KokoroProgressBar = kokoroLoading ? (
    <div className="space-y-0.5">
      <div className="flex items-center justify-between text-[10px] text-muted-foreground">
        <span className="flex items-center gap-1">
          <Loader2 className="h-2.5 w-2.5 animate-spin shrink-0" />
          {kokoroProgressLabel}
        </span>
        {kokoroProgressPct !== null && (
          <span className="font-mono">{kokoroProgressPct}%</span>
        )}
      </div>
      <div className="h-1 w-full rounded-full bg-muted overflow-hidden">
        {kokoroProgressPct !== null ? (
          <div
            className="h-full bg-emerald-500 rounded-full transition-all duration-300"
            style={{ width: `${kokoroProgressPct}%` }}
          />
        ) : (
          <div className="h-full w-full bg-emerald-500/40 animate-pulse rounded-full" />
        )}
      </div>
    </div>
  ) : null;

  const sectionMeta = { unitId, topicId, unitTitle, courseTitle };

  const handleClick = () => {
    if (isLoading) return;
    if (isPaused) { resume(); return; }
    if (isSpeaking) { pause(); return; }
    if (sections && sections.length > 0) {
      speakSections(sections, 0, sectionMeta);
    } else {
      speak(text, unitId, sectionMeta);
    }
  };

  const handleStop = (e: React.MouseEvent) => {
    e.stopPropagation();
    stop();
  };

  const handleEngineSelect = async (engineId: string) => {
    if (isSpeaking || isPaused || isLoading) {
      stop();
    }
    await setServerVoicePreset(engineId);
    queryClient.invalidateQueries({ queryKey: ["/api/tts/settings"] });
    if (unitId) {
      queryClient.invalidateQueries({ queryKey: [`/api/tts/cache-status/${unitId}`] });
    }
  };

  const uploadVoiceFile = async (file: File) => {
    if (file.size > 2 * 1024 * 1024) { setUploadStatus("error"); return; }
    setUploading(true);
    setUploadStatus("idle");
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve((reader.result as string).split(",")[1]);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      const res = await fetch("/api/tts/voice-upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ audioBase64: base64, mimeType: file.type }),
      });
      if (res.ok) {
        setUploadStatus("success");
        setSelectedFile(null);
        await setServerVoicePreset("custom");
        queryClient.invalidateQueries({ queryKey: ["/api/tts/settings"] });
      } else {
        setUploadStatus("error");
      }
    } catch {
      setUploadStatus("error");
    } finally {
      setUploading(false);
    }
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "";
      const rec = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        recorderRef.current = null;
        try {
          const blob = new Blob(chunksRef.current, { type: rec.mimeType || "audio/webm" });
          const file = await blobToWavFile(blob);
          setSelectedFile(file);
          setUploadStatus("idle");
        } catch {
          setUploadStatus("error");
          toast({ title: "Recording failed", description: "Could not process the recording. Please try again." });
        } finally {
          setIsRecording(false);
        }
      };
      recorderRef.current = rec;
      rec.start();
      setIsRecording(true);
    } catch {
      toast({ title: "Microphone unavailable", description: "Please allow microphone access to record a voice sample." });
    }
  };

  const stopRecording = () => {
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
  };

  useEffect(() => {
    return () => {
      if (recorderRef.current && recorderRef.current.state !== "inactive") recorderRef.current.stop();
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const getIcon = () => {
    if (isLoading) return <Loader2 className="h-4 w-4 animate-spin" />;
    if (isSpeaking) return isPaused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />;
    return <Volume2 className="h-4 w-4" />;
  };

  const getTooltipText = () => {
    if (isLoading && kokoroLoading && serverVoicePreset === "kokoro") {
      return isKokoroDownloading
        ? `Downloading Kokoro model… ${kokoroProgressPct !== null ? kokoroProgressPct + "%" : ""}`
        : "Compiling Kokoro model…";
    }
    if (isLoading) return "Generating audio…";
    if (isSpeaking) return isPaused ? "Resume" : "Pause";
    if (kokoroIncompatible) return "Kokoro unavailable on this device · using Browser TTS";
    if (serverVoicePreset === "kokoro") {
      if (kokoroLoading) {
        return isKokoroDownloading
          ? `Downloading Kokoro model… ${kokoroProgressPct !== null ? kokoroProgressPct + "%" : ""}`
          : "Compiling Kokoro model…";
      }
      if (kokoroLoadError && !kokoroReady) return "Kokoro error — tap Listen to retry";
      if (!kokoroReady) return "Read aloud · Kokoro (model loads on first Listen)";
      return "Read aloud · Kokoro ready · instant playback";
    }
    if (serverVoicePreset === "qwen" || serverVoicePreset === "custom") return "Read aloud · Qwen TTS";
    return "Read aloud · Browser TTS";
  };

  const getTierBadge = (tier: ReturnType<typeof getVoiceTier>, small = false) => {
    const cls = small ? "text-[10px] px-1 py-0 h-4" : "text-[10px] px-1.5 py-0.5 h-5";
    if (tier === "credits") {
      return (
        <Badge className={cn(cls, "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-0 font-medium gap-0.5")}>
          <Sparkles className="h-2.5 w-2.5" />Cloud
        </Badge>
      );
    }
    if (tier === "byoc") {
      return (
        <Badge className={cn(cls, "bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 border-0 font-medium gap-0.5")}>
          <Server className="h-2.5 w-2.5" />BYOC
        </Badge>
      );
    }
    if (tier === "local") {
      return (
        <Badge className={cn(cls, "bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 border-0 font-medium gap-0.5")}>
          <Zap className="h-2.5 w-2.5" />Offline
        </Badge>
      );
    }
    if (tier === "cloud") {
      return (
        <Badge className={cn(cls, "bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 border-0 font-medium gap-0.5")}>
          <Cloud className="h-2.5 w-2.5" />HF
        </Badge>
      );
    }
    return null;
  };

  const isCached = cacheStatus?.cached === true;

  const kokoroDiagnostic = (() => {
    if (!kokoroReady || !kokoroEngine) return null;
    const engineLabel = kokoroEngine === "webgpu-fp32" ? "WebGPU · fp32" : "WASM · q8";
    const sourceLabel = kokoroFromCache ? "cached" : kokoroLoadMs !== null ? `${(kokoroLoadMs / 1000).toFixed(1)}s` : null;
    return sourceLabel ? `${engineLabel} · ${sourceLabel}` : engineLabel;
  })();

  const displayedKokoroVoices = showAllKokoroVoices
    ? KOKORO_VOICES
    : KOKORO_VOICES.filter((v) => v.isEnglish);

  const EngineRow = ({ engineId, label, sublabel, icon, badge, active, disabled }: {
    engineId: string;
    label: string;
    sublabel: string;
    icon: React.ReactNode;
    badge?: React.ReactNode;
    active: boolean;
    disabled?: boolean;
  }) => (
    <button
      onClick={disabled ? undefined : () => handleEngineSelect(engineId)}
      disabled={disabled}
      className={cn(
        "w-full flex items-center gap-2.5 rounded-lg border px-3 py-2.5 text-left text-xs transition-colors",
        disabled
          ? "opacity-40 cursor-not-allowed border-border"
          : active
            ? "border-primary bg-primary/5 hover:bg-muted/60"
            : "border-border hover:bg-muted/60"
      )}
      data-testid={`button-engine-${engineId}`}
    >
      <div className="shrink-0 text-muted-foreground">{icon}</div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="font-semibold text-sm">{label}</span>
          {badge}
        </div>
        <span className="text-muted-foreground leading-tight">{sublabel}</span>
      </div>
      {active && !disabled && <Check className="h-3.5 w-3.5 text-primary shrink-0" />}
    </button>
  );

  const SettingsPopover = (
    <Popover open={settingsOpen} onOpenChange={setSettingsOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className={cn(serverVoicePreset !== "browser" && "text-violet-500 dark:text-violet-400")}
              aria-label="Voice settings"
              data-testid="button-tts-settings"
            >
              <Settings2 className="h-4 w-4" />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>Voice settings</TooltipContent>
      </Tooltip>

      <PopoverContent className="w-80 p-0" align="start">
        {/* Header */}
        <div className="p-3 border-b">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold">Voice Settings</h4>
            {getTierBadge(activeTier)}
          </div>
          {KokoroProgressBar && (
            <div className="mt-1.5">{KokoroProgressBar}</div>
          )}
          {!kokoroLoading && serverVoicePreset === "kokoro" && kokoroLoadError && (
            <p className="text-[10px] text-red-500 dark:text-red-400 mt-1 flex items-start gap-1" data-testid="status-kokoro-error">
              <X className="h-2.5 w-2.5 shrink-0 mt-0.5" />{kokoroLoadError}
            </p>
          )}
          {!kokoroLoading && serverVoicePreset === "kokoro" && !kokoroLoadError && kokoroDeviceWarning && (
            <p className="text-[10px] text-amber-600 dark:text-amber-400 mt-1 flex items-start gap-1" data-testid="status-kokoro-device-warning">
              <X className="h-2.5 w-2.5 shrink-0 mt-0.5" />{kokoroDeviceWarning}
            </p>
          )}
          {kokoroIncompatible && (
            <p className="text-[10px] text-amber-600 dark:text-amber-400 mt-1 flex items-start gap-1" data-testid="status-kokoro-incompatible">
              <AlertTriangle className="h-2.5 w-2.5 shrink-0 mt-0.5" />Kokoro is not supported on this device. Using Browser TTS instead.
            </p>
          )}
          {!kokoroLoading && serverVoicePreset === "kokoro" && !kokoroReady && !kokoroLoadError && !kokoroIncompatible && (
            <p className="text-[10px] text-muted-foreground mt-1 flex items-center gap-1">
              <Zap className="h-2.5 w-2.5 text-emerald-500" />Model loads on first Listen
            </p>
          )}
          {kokoroReady && serverVoicePreset === "kokoro" && (
            <p className="text-[10px] text-emerald-600 dark:text-emerald-400 mt-1 flex items-center gap-1">
              <Check className="h-2.5 w-2.5" />{kokoroDiagnostic ?? "Kokoro ready · instant playback"}
            </p>
          )}
        </div>

        <div className="overflow-y-auto max-h-[70vh]">
          <div className="p-3 space-y-2">

            {/* Device Capability Guidance Banner */}
            <div
              className={cn(
                "rounded-lg border px-2.5 py-2 text-[10px] leading-snug flex items-start gap-2",
                deviceProfile.bannerTone === "amber"
                  ? "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                  : "border-primary/25 bg-primary/5 text-muted-foreground",
              )}
              data-testid="banner-tts-device-advisor"
            >
              <Smartphone className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-foreground">{deviceProfile.bannerTitle}</p>
                <p className="mt-0.5">{deviceProfile.bannerDetail}</p>
              </div>
            </div>

            {/* ── Synapse Cloud Voice (Ultra-Cheap Prepaid Credits · Best for iPhone / CarPlay / Tesla) ── */}
            <EngineRow
              engineId="synapse_cloud"
              label="Synapse Cloud Voice"
              sublabel={
                synapseCloudConfigured
                  ? "DeepInfra Kokoro-82M MP3 (~$0.10/hr Credits) · iPhone lock-screen & CarPlay ready"
                  : "DeepInfra Kokoro-82M (~$0.10/hr Credits) · add DEEPINFRA_API_KEY on server to enable"
              }
              icon={<Sparkles className="h-4 w-4 text-emerald-500" />}
              badge={
                <Badge className="text-[10px] px-1 py-0 h-4 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-0 font-medium">
                  {getEngineDeviceGuidance("synapse_cloud", deviceProfile).badge}
                </Badge>
              }
              active={serverVoicePreset === "synapse_cloud"}
            />

            {/* Cloud Voice 54-voice picker */}
            {serverVoicePreset === "synapse_cloud" && (
              <div className="ml-3 pl-3 border-l border-border space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[10px] text-muted-foreground">Cloud voice ({displayedKokoroVoices.length})</p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void previewVoice("synapse_cloud", cloudVoice)}
                      className="text-[10px] text-emerald-600 dark:text-emerald-400 hover:underline font-medium"
                    >
                      Preview
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAllKokoroVoices((v) => !v)}
                      className="text-[10px] text-primary hover:underline"
                    >
                      {showAllKokoroVoices ? "English only" : "All 54"}
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-1 max-h-40 overflow-y-auto pr-0.5">
                  {displayedKokoroVoices.map((v) => (
                    <button
                      key={v.id}
                      onClick={() => setCloudVoice(v.id)}
                      className={cn(
                        "flex flex-col items-start rounded-md border px-2 py-1 text-left text-xs transition-colors hover:bg-muted/60",
                        cloudVoice === v.id ? "border-primary bg-primary/5" : "border-border",
                      )}
                      data-testid={`button-cloud-voice-${v.id}`}
                    >
                      <div className="flex items-center justify-between w-full">
                        <span className="font-medium text-xs truncate">{v.name}</span>
                        {cloudVoice === v.id && <Check className="h-2.5 w-2.5 text-primary shrink-0" />}
                      </div>
                      <span className="text-muted-foreground/70 text-[10px] leading-tight capitalize">{v.gender}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* ── Browser TTS Engine Row (Free Instant) ── */}
            <EngineRow
              engineId="browser"
              label="Browser Voice"
              sublabel={getEngineDeviceGuidance("browser", deviceProfile).note}
              icon={<Volume2 className="h-4 w-4 text-primary" />}
              badge={
                <Badge className="text-[10px] px-1 py-0 h-4 bg-primary/15 text-primary border-0 font-medium">
                  {getEngineDeviceGuidance("browser", deviceProfile).badge}
                </Badge>
              }
              active={serverVoicePreset === "browser"}
            />

            {/* Browser TTS voice picker */}
            {serverVoicePreset === "browser" && (
              <div className="ml-3 pl-3 border-l border-border space-y-1.5">
                {availableVoices.length > 0 ? (
                  <>
                    <Label className="text-[10px] text-muted-foreground">System voice ({availableVoices.length} available)</Label>
                    <select
                      value={selectedVoiceName || ""}
                      onChange={(e) => setSelectedVoice(e.target.value)}
                      className="w-full text-xs rounded-md border border-border bg-background px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-primary"
                      data-testid="select-browser-voice"
                    >
                      {availableVoices.map((v) => (
                        <option key={`${v.name}-${v.lang}`} value={v.name}>
                          {v.name} ({v.lang})
                        </option>
                      ))}
                    </select>
                  </>
                ) : (
                  <p className="text-[10px] text-amber-600 dark:text-amber-400">
                    No OS system voices found (common on Linux Brave/Chromium without <code>speech-dispatcher</code>). Use <strong>Synapse Cloud Voice</strong> (~$0.10/hr) or <strong>Kokoro On-Device</strong> instead.
                  </p>
                )}
              </div>
            )}

            {/* ── Kokoro Engine Row (Opt-in Local CPU/WASM Neural Voice) ── */}
            <EngineRow
              engineId="kokoro"
              label="Kokoro On-Device"
              sublabel={
                kokoroIncompatible
                  ? getEngineDeviceGuidance("kokoro", deviceProfile).note
                  : kokoroReady && kokoroDiagnostic
                    ? kokoroDiagnostic
                    : deviceProfile.isMobile
                      ? "Compact q4f16 (~45 MB) · desktop recommended; Cloud Voice is faster on phones"
                      : "Offline CPU/WASM (~90 MB once) · 54 voices, $0 forever"
              }
              icon={<Zap className="h-4 w-4 text-emerald-500" />}
              badge={
                <Badge
                  className={cn(
                    "text-[10px] px-1 py-0 h-4 border-0 font-medium",
                    deviceProfile.isIOS
                      ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                      : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
                  )}
                >
                  {getEngineDeviceGuidance("kokoro", deviceProfile).badge}
                </Badge>
              }
              active={serverVoicePreset === "kokoro"}
              disabled={kokoroIncompatible}
            />

            {/* Kokoro voice sub-grid */}
            {serverVoicePreset === "kokoro" && (
              <div className="ml-3 pl-3 border-l border-border space-y-1.5">
                <div className="flex items-center justify-between">
                  <p className="text-[10px] text-muted-foreground">Choose voice ({displayedKokoroVoices.length})</p>
                  <button
                    type="button"
                    onClick={() => setShowAllKokoroVoices(v => !v)}
                    className="text-[10px] text-primary hover:underline"
                    data-testid="button-toggle-all-kokoro-voices"
                  >
                    {showAllKokoroVoices ? "English only" : "All 54 voices"}
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1 max-h-48 overflow-y-auto pr-0.5">
                  {displayedKokoroVoices.map(v => (
                    <button
                      key={v.id}
                      onClick={() => setKokoroVoice(v.id)}
                      className={cn(
                        "flex flex-col items-start rounded-md border px-2 py-1.5 text-left text-xs transition-colors hover:bg-muted/60",
                        kokoroVoice === v.id ? "border-primary bg-primary/5" : "border-border"
                      )}
                      data-testid={`button-kokoro-voice-${v.id}`}
                    >
                      <div className="flex items-center justify-between w-full">
                        <span className="font-medium text-xs truncate">{v.name}</span>
                        {kokoroVoice === v.id && <Check className="h-2.5 w-2.5 text-primary shrink-0" />}
                      </div>
                      <span className="text-muted-foreground/70 text-[10px] leading-tight capitalize">{v.gender}</span>
                      <span className="text-muted-foreground/50 text-[10px] leading-tight truncate w-full">{v.style}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* ── Qwen Cloud Engine Row ── */}
            <EngineRow
              engineId="qwen"
              label="Qwen TTS"
              sublabel="Hugging Face ZeroGPU · speakers, design & clone"
              icon={<Cloud className="h-4 w-4 text-blue-500" />}
              badge={getTierBadge("cloud", true)}
              active={serverVoicePreset === "qwen" || serverVoicePreset === "custom"}
            />

            {/* Qwen sub-section */}
            {(serverVoicePreset === "qwen" || serverVoicePreset === "custom") && (
              <div className="ml-3 pl-3 border-l border-border space-y-3">
                <div className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-muted/30 px-2 py-1">
                  <span className="text-[10px] text-muted-foreground">Model Speed</span>
                  <div className="flex items-center gap-1">
                    {(["0.6B", "1.7B"] as const).map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => setQwenModelSize(sz)}
                        className={cn(
                          "text-[10px] px-1.5 py-0.5 rounded font-medium transition-colors",
                          qwenModelSize === sz ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {sz === "0.6B" ? "0.6B Fast" : "1.7B Studio"}
                      </button>
                    ))}
                  </div>
                </div>
                <Tabs value={activeQwenTab} onValueChange={handleQwenTabChange}>
                  <TabsList className="grid w-full grid-cols-3 h-7">
                    <TabsTrigger value="custom_voice" className="text-[10px] py-0 px-1">Speakers</TabsTrigger>
                    <TabsTrigger value="voice_design" className="text-[10px] py-0 px-1">Design</TabsTrigger>
                    <TabsTrigger value="voice_clone" className="text-[10px] py-0 px-1">Clone</TabsTrigger>
                  </TabsList>

                  {/* Preset Speakers tab */}
                  <TabsContent value="custom_voice" className="space-y-2">
                    <p className="text-[10px] text-muted-foreground">Select a preset voice character</p>
                    <div className="grid grid-cols-2 gap-1">
                      {QWEN_VOICES.map(v => (
                        <button
                          key={v.id}
                          onClick={() => {
                            setQwenVoice(v.id);
                            if (serverVoicePreset === "custom") handleEngineSelect("qwen");
                          }}
                          className={cn(
                            "flex flex-col items-start rounded-md border px-2 py-1.5 text-left text-xs transition-colors hover:bg-muted/60",
                            qwenVoice === v.id && serverVoicePreset !== "custom" ? "border-primary bg-primary/5" : "border-border"
                          )}
                          data-testid={`button-qwen-voice-${v.id}`}
                        >
                          <div className="flex items-center justify-between w-full">
                            <span className={cn("font-medium text-xs", v.color)}>{v.name}</span>
                            {qwenVoice === v.id && serverVoicePreset !== "custom" && (
                              <Check className="h-2.5 w-2.5 text-primary shrink-0" />
                            )}
                          </div>
                          <span className="text-muted-foreground/70 text-[10px] leading-tight capitalize">{v.gender}</span>
                        </button>
                      ))}
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10px] text-muted-foreground">Style instruction (optional)</Label>
                      <textarea
                        value={qwenStyleInstruction}
                        onChange={e => setQwenStyleInstruction(e.target.value)}
                        placeholder="e.g. 'Speak warmly, with a gentle storyteller's cadence'"
                        maxLength={500}
                        rows={2}
                        className="w-full text-xs rounded-md border border-border bg-background px-2 py-1.5 resize-none placeholder:text-muted-foreground/50 focus:outline-none focus:ring-1 focus:ring-primary"
                        data-testid="textarea-qwen-style-instruction"
                      />
                      {qwenStyleInstruction && (
                        <p className="text-[10px] text-blue-500 dark:text-blue-400">
                          Custom style active
                        </p>
                      )}
                    </div>
                  </TabsContent>

                  {/* Voice Design tab */}
                  <TabsContent value="voice_design" className="space-y-2">
                    <p className="text-[10px] text-muted-foreground">Describe the voice you want</p>
                    <div className="space-y-1">
                      <textarea
                        value={qwenVoiceDescription}
                        onChange={e => setQwenVoiceDescription(e.target.value)}
                        placeholder="e.g. 'calm female narrator with a soft American accent'"
                        maxLength={500}
                        rows={3}
                        className="w-full text-xs rounded-md border border-border bg-background px-2 py-1.5 resize-none placeholder:text-muted-foreground/50 focus:outline-none focus:ring-1 focus:ring-primary"
                        data-testid="textarea-qwen-voice-design"
                      />
                    </div>
                    {qwenVoiceDescription && (
                      <p className="text-[10px] text-blue-500 dark:text-blue-400">
                        Voice design active — overrides preset speakers
                      </p>
                    )}
                    <Button
                      size="sm"
                      className="w-full"
                      disabled={!qwenVoiceDescription?.trim()}
                      onClick={() =>
                        toast({
                          title: "Voice description applied",
                          description: "This voice will be used the next time you press Listen.",
                        })
                      }
                      data-testid="button-voice-design-apply"
                    >
                      Apply voice description
                    </Button>
                  </TabsContent>

                  {/* Voice Clone tab */}
                  <TabsContent value="voice_clone" className="space-y-2">
                    <p className="text-[10px] text-muted-foreground">Upload a short voice sample to clone</p>

                    <div
                      className={cn(
                        "border-2 border-dashed rounded-lg p-2.5 text-center cursor-pointer hover:bg-muted/40 transition-colors",
                        uploadStatus === "success" && "border-green-500/50 bg-green-50/50 dark:bg-green-900/10",
                        uploadStatus === "error" && "border-red-500/50 bg-red-50/50 dark:bg-red-900/10"
                      )}
                      onClick={() => fileRef.current?.click()}
                      data-testid="dropzone-voice-upload"
                    >
                      <input
                        ref={fileRef}
                        type="file"
                        accept="audio/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0] ?? null;
                          setSelectedFile(f);
                          if (f) setUploadStatus("idle");
                          if (fileRef.current) fileRef.current.value = "";
                        }}
                        data-testid="input-voice-file"
                      />
                      {uploading ? (
                        <div className="flex items-center justify-center gap-1">
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                          <p className="text-xs text-muted-foreground">Uploading…</p>
                        </div>
                      ) : uploadStatus === "success" ? (
                        <div className="flex items-center justify-center gap-1">
                          <Check className="h-3.5 w-3.5 text-green-500" />
                          <p className="text-xs text-green-600 dark:text-green-400">Voice uploaded!</p>
                        </div>
                      ) : uploadStatus === "error" ? (
                        <div className="flex items-center justify-center gap-1">
                          <Square className="h-3.5 w-3.5 text-red-500" />
                          <p className="text-xs text-red-500">Upload failed. Max 2MB, ≤30 s.</p>
                        </div>
                      ) : selectedFile ? (
                        <div className="flex flex-col items-center gap-0.5">
                          <Check className="h-3.5 w-3.5 text-blue-500" />
                          <p className="text-xs font-medium truncate max-w-full">{selectedFile.name}</p>
                          <p className="text-xs text-muted-foreground/60">Ready — click "Upload &amp; use this voice" below</p>
                        </div>
                      ) : (
                        <div className="flex flex-col items-center gap-0.5">
                          <Mic className="h-3.5 w-3.5 text-muted-foreground" />
                          <p className="text-xs text-muted-foreground">Upload voice sample to clone</p>
                          <p className="text-xs text-muted-foreground/60">WAV · MP3 · M4A · Max 2MB</p>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={isRecording ? stopRecording : startRecording}
                        data-testid="button-voice-record"
                      >
                        {isRecording ? (
                          <><Square className="h-3.5 w-3.5 text-red-500" /> Stop recording</>
                        ) : (
                          <><Mic className="h-3.5 w-3.5" /> Record voice sample</>
                        )}
                      </Button>
                      {isRecording && <span className="text-xs text-red-500 animate-pulse">Recording…</span>}
                    </div>

                    <div className="space-y-1">
                      <Label className="text-[10px] text-muted-foreground">Reference transcript (optional)</Label>
                      <textarea
                        value={refText}
                        onChange={e => setRefText(e.target.value)}
                        placeholder="Transcript of the uploaded audio sample…"
                        maxLength={1000}
                        rows={2}
                        className="w-full text-xs rounded-md border border-border bg-background px-2 py-1.5 resize-none placeholder:text-muted-foreground/50 focus:outline-none focus:ring-1 focus:ring-primary"
                        data-testid="textarea-qwen-ref-text"
                      />
                    </div>

                    <Button
                      size="sm"
                      className="w-full"
                      disabled={!selectedFile || uploading}
                      onClick={() => selectedFile && uploadVoiceFile(selectedFile)}
                      data-testid="button-voice-upload"
                    >
                      {uploading ? "Uploading…" : "Upload & use this voice"}
                    </Button>
                  </TabsContent>
                </Tabs>
                {unitId && isCached && (
                  <p className="text-xs text-green-600 dark:text-green-400 flex items-center gap-1 mt-1.5">
                    <Check className="h-3 w-3" /> Cached audio ready for instant playback
                  </p>
                )}
              </div>
            )}

            {/* ── Expandable Additional Engines (Expressive Pro Credits & BYOC / Self-Hosted GPU) ── */}
            <div className="pt-1 border-t border-border/60">
              <button
                type="button"
                onClick={() => setAdvancedOpen((v) => !v)}
                className="w-full flex items-center justify-between py-1.5 text-[11px] font-medium text-muted-foreground hover:text-foreground"
                data-testid="button-advanced-toggle"
              >
                <span>More Voices: Expressive Pro &amp; BYOC / Local GPU</span>
                <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", advancedOpen && "rotate-180")} />
              </button>
              {advancedOpen && (
                <div className="space-y-2 pt-1">
                  <EngineRow
                    engineId="synapse_expressive"
                    label="Synapse Expressive (Pro)"
                    sublabel={
                      synapseExpressiveConfigured
                        ? "Style-directed cloud voice (~$1.50/hr Credits) · best for tutor personas"
                        : "Requires INWORLD_API_KEY or OPENAI_API_KEY on server"
                    }
                    icon={<Sparkles className="h-4 w-4 text-violet-500" />}
                    badge={getTierBadge("credits", true)}
                    active={serverVoicePreset === "synapse_expressive"}
                  />
                  <EngineRow
                    engineId="byoc_tts"
                    label="BYOC / Local GPU Voice"
                    sublabel={
                      byocConfig.provider
                        ? `Configured: ${byocConfig.provider}${byocConfig.voice ? ` (${byocConfig.voice})` : ""} · $0 credits`
                        : "Connect DeepInfra, Inworld, Deepgram, Cartesia, OpenAI, or Local GPU in Settings"
                    }
                    icon={<Server className="h-4 w-4 text-cyan-500" />}
                    badge={getTierBadge("byoc", true)}
                    active={serverVoicePreset === "byoc_tts"}
                  />
                </div>
              )}
            </div>

          </div>

          {/* ── Speed ── */}
          <div className="p-3 pt-2 border-t space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="speed" className="text-xs font-medium">Speed (pitch-preserved)</Label>
              <span className="text-xs text-muted-foreground">{rate.toFixed(1)}x</span>
            </div>
            <Slider
              id="speed"
              min={0.5}
              max={3}
              step={0.1}
              value={[rate]}
              onValueChange={([value]) => setRate(value)}
              className="w-full"
              data-testid="slider-tts-speed"
            />
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>0.5x</span><span>1x</span><span>2x</span><span>3x</span>
            </div>
          </div>
        </div>

        {/* ── pagevoice companion call-out ── */}
        <div className="border-t px-3 py-2.5">
          <p className="text-[11px] text-muted-foreground leading-relaxed">
            Want a full-page reading overlay with per-paragraph navigation and custom voice cloning? Try the{" "}
            <a
              href="https://github.com/Jpalmer95/pagevoice"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-primary underline underline-offset-2 hover:opacity-80"
            >
              pagevoice
            </a>{" "}
            Brave extension — free &amp; open source.
          </p>
        </div>
      </PopoverContent>
    </Popover>
  );

  // Section-mode audio bar
  if (isInSectionMode) {
    return (
      <div className={cn("w-full rounded-xl border bg-muted/30 p-3 space-y-2.5", className)}>
        <div className="flex items-center gap-1.5">
          {sections!.map((sect, i) => (
            <button
              key={i}
              type="button"
              title={`Jump to: ${sect.label}`}
              onClick={() => speakSections(sections!, i, sectionMeta)}
              className={cn(
                "h-2 flex-1 rounded-full transition-all duration-300 cursor-pointer hover:opacity-90",
                i < currentSectionIndex
                  ? "bg-primary"
                  : i === currentSectionIndex
                  ? "bg-primary/70 animate-pulse"
                  : "bg-muted-foreground/20 hover:bg-muted-foreground/40"
              )}
              data-testid={`button-tts-segment-${i}`}
            />
          ))}
        </div>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {isLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground shrink-0" />
            ) : (
              <div className="h-1.5 w-1.5 rounded-full bg-primary shrink-0 animate-pulse" />
            )}
            <span className="text-xs font-medium text-foreground truncate">
              {isLoading
                ? (kokoroLoading
                    ? (isKokoroDownloading
                        ? `Downloading Kokoro… ${kokoroProgressPct !== null ? kokoroProgressPct + "%" : ""}`
                        : "Compiling Kokoro model…")
                    : "Generating audio…")
                : currentLabel
                ? `${currentLabel} (${currentSectionIndex + 1}/${sections!.length})`
                : "Listening…"}
            </span>
            {getTierBadge(activeTier, true)}
          </div>
          <div className="flex items-center gap-0.5 shrink-0">
            {sections!.length > 1 && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    disabled={currentSectionIndex <= 0}
                    onClick={() => speakSections(sections!, Math.max(0, currentSectionIndex - 1), sectionMeta)}
                    data-testid="button-tts-prev-section"
                  >
                    <SkipBack className="h-3.5 w-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Previous section</TooltipContent>
              </Tooltip>
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={handleClick}
                  data-testid="button-tts-pause-resume"
                >
                  {isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{isPaused ? "Resume" : "Pause"}</TooltipContent>
            </Tooltip>
            {sections!.length > 1 && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    disabled={currentSectionIndex >= sections!.length - 1}
                    onClick={() => speakSections(sections!, Math.min(sections!.length - 1, currentSectionIndex + 1), sectionMeta)}
                    data-testid="button-tts-next-section"
                  >
                    <SkipForward className="h-3.5 w-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Next section</TooltipContent>
              </Tooltip>
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={handleStop}
                  data-testid="button-tts-stop"
                >
                  <Square className="h-3.5 w-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Stop</TooltipContent>
            </Tooltip>
            {SettingsPopover}
          </div>
        </div>
        {KokoroProgressBar && (
          <div>{KokoroProgressBar}</div>
        )}
        {ttsError && (
          <p className="text-xs text-red-400">{ttsError}</p>
        )}
      </div>
    );
  }

  // Default mode
  const kokoroStatusLine = serverVoicePreset === "kokoro" && !isSpeaking && (
    KokoroProgressBar ? (
      <div data-testid="status-kokoro-loading">{KokoroProgressBar}</div>
    ) : kokoroLoadError && !kokoroReady ? (
      <p className="text-[10px] text-red-500 dark:text-red-400 flex items-start gap-1 max-w-[200px]" data-testid="status-kokoro-error-inline">
        <X className="h-2.5 w-2.5 shrink-0 mt-0.5" />{kokoroLoadError}
      </p>
    ) : !kokoroReady ? (
      <p className="text-[10px] text-muted-foreground flex items-center gap-1" data-testid="status-kokoro-idle">
        <Zap className="h-2.5 w-2.5 text-emerald-500 shrink-0" />Loads on first Listen
      </p>
    ) : (
      <p className="text-[10px] text-emerald-600 dark:text-emerald-400 flex items-center gap-1" data-testid="status-kokoro-ready">
        <Check className="h-2.5 w-2.5 shrink-0" />{kokoroDiagnostic ?? "Kokoro ready"}
      </p>
    )
  );

  return (
    <div className={cn("flex flex-col gap-0.5", className)}>
      <div className="flex items-center gap-1">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant={variant}
              size={size}
              onClick={handleClick}
              disabled={isLoading}
              className={cn(
                isSpeaking && !isPaused && "bg-primary/10 border-primary/30"
              )}
              data-testid="button-tts"
            >
              {getIcon()}
              {showLabel && (
                <span className="ml-2 flex items-center gap-1.5">
                  {isLoading
                    ? (kokoroLoading
                        ? (isKokoroDownloading
                            ? `Downloading… ${kokoroProgressPct !== null ? kokoroProgressPct + "%" : ""}`
                            : "Compiling…")
                        : "Generating…")
                    : isSpeaking ? (isPaused ? "Resume" : "Pause") : "Listen"}
                  {!isLoading && !isSpeaking && getTierBadge(activeTier, true)}
                </span>
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            <div className="flex flex-col gap-1 min-w-[150px]">
              <div className="flex items-center gap-1.5">
                {getTooltipText()}
                {isCached && !isSpeaking && activeTier === "cloud" && (
                  <Badge variant="secondary" className="text-xs px-1 py-0 h-4">cached</Badge>
                )}
              </div>
              {KokoroProgressBar && (
                <div className="mt-0.5">{KokoroProgressBar}</div>
              )}
              {ttsError && (
                <p className="text-xs text-red-400 max-w-[200px]">{ttsError}</p>
              )}
            </div>
          </TooltipContent>
        </Tooltip>

        {(isSpeaking || isPaused || isLoading) && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon" onClick={handleStop} data-testid="button-tts-stop">
                <Square className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Stop</TooltipContent>
          </Tooltip>
        )}

        {SettingsPopover}
      </div>
      {kokoroStatusLine}
    </div>
  );
}
