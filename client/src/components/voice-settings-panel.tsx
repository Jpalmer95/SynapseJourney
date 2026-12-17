import { useState, useEffect, useRef } from "react";
import {
  Volume2,
  Zap,
  Cloud,
  Sparkles,
  Server,
  Mic,
  Upload,
  Check,
  Loader2,
  ChevronDown,
  ChevronUp,
  Smartphone,
  WifiOff,
  Trash2,
  Radio,
  Play,
  GraduationCap,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { useTTS } from "@/hooks/use-tts";
import { useToast } from "@/hooks/use-toast";
import {
  KOKORO_VOICES,
  QWEN_VOICES,
  BYOC_TTS_PROVIDERS,
  DEFAULT_TUTOR_VOICE_PROFILES,
  type ByocTtsProviderId,
  type TutorVoiceModeKey,
  type TutorVoiceSettingsMap,
} from "@/lib/tts-constants";
import { getEngineDeviceGuidance } from "@/lib/audio-capabilities";
import { clearAllOfflineAudio, formatBytesCompact, getOfflineStorageSummary } from "@/lib/audio-cache";
import { queryClient } from "@/lib/queryClient";
import { cn } from "@/lib/utils";

const TUTOR_MODES_META: { key: TutorVoiceModeKey; label: string; hint: string }[] = [
  { key: "socratic", label: "Socratic Tutor", hint: "Probing question-led mentor voice" },
  { key: "feynman", label: "Feynman Partner", hint: "Curious teach-back explainer voice" },
  { key: "direct", label: "Direct Lecturer", hint: "Clear, concise direct Q&A voice" },
  { key: "mentor", label: "Trajectory Mentor", hint: "Inspiring career & frontier advisor" },
];

export function VoiceSettingsPanel() {
  const { toast } = useToast();
  const {
    serverVoicePreset,
    setServerVoicePreset,
    rate,
    setRate,
    availableVoices,
    selectedVoiceName,
    setSelectedVoice,
    cloudVoice,
    setCloudVoice,
    kokoroVoice,
    setKokoroVoice,
    kokoroIncompatible,
    qwenVoice,
    setQwenVoice,
    qwenModelSize,
    setQwenModelSize,
    byocConfig,
    saveByocConfig,
    tutorVoiceProfiles,
    saveTutorVoiceProfiles,
    synapseCloudConfigured,
    synapseExpressiveConfigured,
    deviceProfile,
    previewVoice,
  } = useTTS();

  const [moreConfigsOpen, setMoreConfigsOpen] = useState(
    serverVoicePreset === "byoc_tts" || serverVoicePreset === "synapse_expressive",
  );
  const [tutorSectionOpen, setTutorSectionOpen] = useState(false);

  // Local BYOC draft state
  const [byocProvider, setByocProvider] = useState<ByocTtsProviderId>(byocConfig.provider || "deepinfra");
  const [byocUrl, setByocUrl] = useState(byocConfig.url || "");
  const [byocApiKey, setByocApiKey] = useState("");
  const [byocModel, setByocModel] = useState(byocConfig.model || "");
  const [byocVoice, setByocVoice] = useState(byocConfig.voice || "");
  const [savingByoc, setSavingByoc] = useState(false);

  // Tutor personas draft
  const [tutorDraft, setTutorDraft] = useState<TutorVoiceSettingsMap>(tutorVoiceProfiles);
  const [savingTutor, setSavingTutor] = useState(false);

  // Voice clone upload state
  const [ttsUploading, setTtsUploading] = useState(false);
  const [ttsUploadStatus, setTtsUploadStatus] = useState<"idle" | "success" | "error">("idle");
  const ttsFileRef = useRef<HTMLInputElement>(null);

  // Offline storage summary
  const [offlineSummary, setOfflineSummary] = useState<{ totalBytes: number; unitCount: number; courseCount: number }>({
    totalBytes: 0,
    unitCount: 0,
    courseCount: 0,
  });

  useEffect(() => {
    if (byocConfig.provider) setByocProvider(byocConfig.provider);
    setByocUrl(byocConfig.url || "");
    setByocModel(byocConfig.model || "");
    setByocVoice(byocConfig.voice || "");
  }, [byocConfig.provider, byocConfig.url, byocConfig.model, byocConfig.voice]);

  useEffect(() => {
    setTutorDraft(tutorVoiceProfiles || {});
  }, [tutorVoiceProfiles]);

  const refreshOfflineSummary = async () => {
    const s = await getOfflineStorageSummary();
    setOfflineSummary({ totalBytes: s.totalBytes, unitCount: s.unitCount, courseCount: s.courseCount });
  };

  useEffect(() => {
    void refreshOfflineSummary();
  }, []);

  const selectedByocMeta = BYOC_TTS_PROVIDERS.find((p) => p.id === byocProvider) || BYOC_TTS_PROVIDERS[0];

  const handleSelectEngine = async (engineId: string) => {
    await setServerVoicePreset(engineId);
    queryClient.invalidateQueries({ queryKey: ["/api/tts/settings"] });
    toast({ title: "Voice engine updated", description: `Active listening engine set to ${engineId.replace("_", " ")}.` });
  };

  const handleSaveByoc = async (activate = true) => {
    setSavingByoc(true);
    try {
      await saveByocConfig({
        provider: byocProvider,
        url: byocUrl.trim() || null,
        apiKey: byocApiKey.trim() ? byocApiKey.trim() : undefined,
        model: byocModel.trim() || selectedByocMeta.defaultModel,
        voice: byocVoice.trim() || selectedByocMeta.defaultVoice,
      });
      setByocApiKey("");
      if (activate) {
        await setServerVoicePreset("byoc_tts");
      }
      toast({
        title: "BYOC Voice saved",
        description: `${selectedByocMeta.name} is configured ($0 platform cost).`,
      });
    } catch (err: any) {
      toast({ title: "Could not save BYOC Voice", description: err?.message, variant: "destructive" });
    } finally {
      setSavingByoc(false);
    }
  };

  const handleSaveTutorProfiles = async () => {
    setSavingTutor(true);
    try {
      await saveTutorVoiceProfiles(tutorDraft);
      toast({
        title: "Tutor voice personas saved",
        description: "Socratic, Feynman, Direct, and Trajectory Mentor voices & WebRTC bridge updated.",
      });
    } catch (err: any) {
      toast({ title: "Save failed", description: err?.message, variant: "destructive" });
    } finally {
      setSavingTutor(false);
    }
  };

  const handleTtsVoiceUpload = async (file: File) => {
    if (!file) return;
    setTtsUploading(true);
    setTtsUploadStatus("idle");
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve((reader.result as string).split(",")[1]);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      const res = await fetch("/api/tts/voice-upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ audioBase64: base64, mimeType: file.type || "audio/wav" }),
      });
      if (res.ok) {
        setTtsUploadStatus("success");
        await setServerVoicePreset("custom");
        queryClient.invalidateQueries({ queryKey: ["/api/tts/settings"] });
        toast({ title: "Voice sample uploaded", description: "Custom cloned voice saved via HF Qwen3-TTS." });
      } else {
        setTtsUploadStatus("error");
        toast({ title: "Upload failed", description: "Use a WAV/MP3/OGG sample under 30s (max 2MB).", variant: "destructive" });
      }
    } catch {
      setTtsUploadStatus("error");
    } finally {
      setTtsUploading(false);
    }
  };

  const primaryEngines = [
    {
      id: "synapse_cloud",
      label: "Synapse Cloud Voice (Prepaid Credits)",
      description: synapseCloudConfigured
        ? "DeepInfra Kokoro-82M MP3 streaming (~$0.10/hr · 50 hrs per $5 pack) · Best for iPhone lock-screen, CarPlay & Tesla"
        : "DeepInfra Kokoro-82M (~$0.10/hr via unified Credits) · Add DEEPINFRA_API_KEY in server .env to activate",
      icon: <Sparkles className="h-4 w-4 text-emerald-500" />,
      guidance: getEngineDeviceGuidance("synapse_cloud", deviceProfile),
    },
    {
      id: "browser",
      label: "Browser Native Voice (Free Instant)",
      description: getEngineDeviceGuidance("browser", deviceProfile).note,
      icon: <Volume2 className="h-4 w-4 text-primary" />,
      guidance: getEngineDeviceGuidance("browser", deviceProfile),
    },
    {
      id: "kokoro",
      label: "Kokoro On-Device Neural (Free Offline)",
      description: kokoroIncompatible
        ? getEngineDeviceGuidance("kokoro", deviceProfile).note
        : "Runs privately inside your browser (54 voices, $0 forever). Best on desktops/laptops; uses compact q4f16 on mobile.",
      icon: <Zap className="h-4 w-4 text-emerald-500" />,
      guidance: getEngineDeviceGuidance("kokoro", deviceProfile),
    },
    {
      id: "qwen",
      label: "HF Qwen3-TTS (Free / HF Token · Design & Clone)",
      description: "Hugging Face ZeroGPU — preset speakers, natural-language Voice Design, or custom Voice Cloning.",
      icon: <Cloud className="h-4 w-4 text-blue-500" />,
      guidance: getEngineDeviceGuidance("qwen", deviceProfile),
    },
  ];

  const englishKokoroVoices = KOKORO_VOICES.filter((v) => v.isEnglish);

  return (
    <Card data-testid="card-voice-settings-overhaul">
      <CardHeader>
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Volume2 className="h-5 w-5" />
              Listening, Roadtrip Audio &amp; Tutor Voices
            </CardTitle>
            <CardDescription className="mt-1">
              Configure course narration, offline preloading, BYOC/local GPU voice servers, and custom Socratic/Feynman voice personas.
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-xs gap-1.5"
            onClick={() => void previewVoice()}
            data-testid="btn-settings-preview-voice"
          >
            <Play className="h-3.5 w-3.5" />
            Test Voice
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-6">
        {/* Device Capability Advisor */}
        <div
          className={cn(
            "rounded-lg border p-3 flex items-start gap-2.5 text-xs",
            deviceProfile.bannerTone === "amber"
              ? "border-amber-500/35 bg-amber-500/10"
              : "border-primary/25 bg-primary/5",
          )}
          data-testid="settings-device-audio-advisor"
        >
          <Smartphone className="h-4 w-4 shrink-0 mt-0.5 text-primary" />
          <div className="space-y-0.5">
            <p className="font-semibold text-foreground">{deviceProfile.bannerTitle}</p>
            <p className="text-muted-foreground leading-relaxed">{deviceProfile.bannerDetail}</p>
          </div>
        </div>

        {/* Primary Voice Engine Selector */}
        <div className="space-y-2.5">
          <Label className="text-sm font-medium">Primary Narration Engine</Label>
          <div className="grid grid-cols-1 gap-2">
            {primaryEngines.map((eng) => {
              const active =
                serverVoicePreset === eng.id || (eng.id === "qwen" && serverVoicePreset === "custom");
              return (
                <button
                  key={eng.id}
                  type="button"
                  disabled={eng.guidance.disabled}
                  onClick={() => void handleSelectEngine(eng.id)}
                  className={cn(
                    "flex items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors",
                    eng.guidance.disabled
                      ? "opacity-45 cursor-not-allowed border-border"
                      : active
                        ? "border-primary bg-primary/10"
                        : "border-border hover:border-primary/50 hover:bg-muted/50",
                  )}
                  data-testid={`button-settings-voice-${eng.id}`}
                >
                  <div className="shrink-0 mt-0.5">{eng.icon}</div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-sm">{eng.label}</span>
                      <Badge
                        variant="secondary"
                        className={cn(
                          "text-[10px] px-1.5 py-0 h-4 border-0",
                          eng.guidance.tone === "emerald" && "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
                          eng.guidance.tone === "amber" && "bg-amber-500/15 text-amber-600 dark:text-amber-400",
                          eng.guidance.tone === "blue" && "bg-blue-500/15 text-blue-600 dark:text-blue-400",
                          eng.guidance.tone === "red" && "bg-red-500/15 text-red-600 dark:text-red-400",
                        )}
                      >
                        {eng.guidance.badge}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5 leading-snug">{eng.description}</p>
                  </div>
                  {active && <Check className="h-4 w-4 text-primary shrink-0 mt-0.5" />}
                </button>
              );
            })}
          </div>

          {/* Inline Voice Picker for active engine */}
          {(serverVoicePreset === "synapse_cloud" || serverVoicePreset === "kokoro") && (
            <div className="rounded-lg border border-border/70 bg-muted/20 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs font-medium">
                  {serverVoicePreset === "synapse_cloud" ? "Synapse Cloud Voice (Kokoro-82M)" : "Local Kokoro Voice"}
                </Label>
                <span className="text-[11px] text-muted-foreground">Same 54 voices in Cloud &amp; Local</span>
              </div>
              <select
                value={serverVoicePreset === "synapse_cloud" ? cloudVoice : kokoroVoice}
                onChange={(e) => {
                  if (serverVoicePreset === "synapse_cloud") setCloudVoice(e.target.value);
                  else setKokoroVoice(e.target.value);
                }}
                className="w-full text-xs rounded-md border border-border bg-background px-2.5 py-2"
              >
                {KOKORO_VOICES.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({v.gender} · {v.style})
                  </option>
                ))}
              </select>
            </div>
          )}

          {serverVoicePreset === "browser" && availableVoices.length > 0 && (
            <div className="rounded-lg border border-border/70 bg-muted/20 p-3 space-y-2">
              <Label className="text-xs font-medium">OS System Voice ({availableVoices.length} available)</Label>
              <select
                value={selectedVoiceName || ""}
                onChange={(e) => setSelectedVoice(e.target.value)}
                className="w-full text-xs rounded-md border border-border bg-background px-2.5 py-2"
              >
                {availableVoices.map((v) => (
                  <option key={`${v.name}-${v.lang}`} value={v.name}>
                    {v.name} ({v.lang})
                  </option>
                ))}
              </select>
            </div>
          )}

          {(serverVoicePreset === "qwen" || serverVoicePreset === "custom") && (
            <div className="rounded-lg border border-border/70 bg-muted/20 p-3 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <Label className="text-xs font-medium">HF Qwen3-TTS Speed &amp; Speaker</Label>
                <div className="flex items-center gap-1">
                  {(["0.6B", "1.7B"] as const).map((sz) => (
                    <Button
                      key={sz}
                      type="button"
                      size="sm"
                      variant={qwenModelSize === sz ? "default" : "outline"}
                      className="h-6 text-[11px] px-2"
                      onClick={() => setQwenModelSize(sz)}
                    >
                      {sz === "0.6B" ? "0.6B Fast (Default)" : "1.7B Studio"}
                    </Button>
                  ))}
                </div>
              </div>
              <select
                value={qwenVoice}
                onChange={(e) => setQwenVoice(e.target.value)}
                className="w-full text-xs rounded-md border border-border bg-background px-2.5 py-2"
              >
                {QWEN_VOICES.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({v.gender}) — {v.voiceDescription}
                  </option>
                ))}
              </select>

              {/* Voice Clone Sample Upload */}
              <div className="space-y-1.5">
                <Label className="text-xs flex items-center gap-1.5">
                  <Mic className="h-3.5 w-3.5" />
                  Custom Voice Clone Sample (WAV/MP3/M4A · ≤30s · max 2MB)
                </Label>
                <div
                  className={cn(
                    "border-2 border-dashed rounded-lg p-3 text-center cursor-pointer transition-colors",
                    ttsUploading ? "opacity-50 pointer-events-none" : "hover:border-primary/50 hover:bg-muted/30",
                  )}
                  onClick={() => ttsFileRef.current?.click()}
                  data-testid="dropzone-settings-voice-upload"
                >
                  <input
                    ref={ttsFileRef}
                    type="file"
                    accept="audio/wav,audio/mp3,audio/mpeg,audio/m4a,audio/x-m4a,audio/ogg"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleTtsVoiceUpload(f);
                    }}
                  />
                  {ttsUploading ? (
                    <span className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> Uploading voice sample…
                    </span>
                  ) : ttsUploadStatus === "success" || serverVoicePreset === "custom" ? (
                    <span className="flex items-center justify-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
                      <Check className="h-3.5 w-3.5" /> Voice sample ready — click to replace
                    </span>
                  ) : (
                    <span className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
                      <Upload className="h-3.5 w-3.5" /> Click to upload a reference voice clip
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Playback Speed */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <Label className="text-sm font-medium">Default Playback Speed (Pitch-Preserved)</Label>
            <span className="text-sm font-mono font-medium text-muted-foreground" data-testid="text-settings-tts-speed">
              {rate.toFixed(1)}×
            </span>
          </div>
          <Slider
            min={0.5}
            max={3}
            step={0.1}
            value={[rate]}
            onValueChange={([v]) => setRate(v)}
            className="w-full"
            data-testid="slider-settings-tts-speed"
          />
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>0.5×</span>
            <span>1.0×</span>
            <span>1.5×</span>
            <span>2.0×</span>
            <span>3.0×</span>
          </div>
        </div>

        {/* Expandable Additional Voice Configurations (Expressive Credits + BYOC / Local GPU Server) */}
        <div className="rounded-lg border border-border/80 bg-muted/15">
          <button
            type="button"
            onClick={() => setMoreConfigsOpen((v) => !v)}
            className="w-full flex items-center justify-between px-3.5 py-3 text-left"
            data-testid="btn-toggle-additional-voice-configs"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Server className="h-4 w-4 text-cyan-500 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-foreground">
                  Additional Voice Configurations (Expressive Pro &amp; BYOC / Local GPU Server)
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Connect DeepInfra, Inworld, Deepgram Aura 2, Cartesia, OpenAI, ElevenLabs, or your own GPU TTS server ($0 platform fee).
                </p>
              </div>
            </div>
            {moreConfigsOpen ? <ChevronUp className="h-4 w-4 shrink-0" /> : <ChevronDown className="h-4 w-4 shrink-0" />}
          </button>

          {moreConfigsOpen && (
            <div className="px-3.5 pb-4 pt-2 border-t border-border/60 space-y-4">
              {/* Expressive Pro Credits option */}
              <div className="flex items-center justify-between gap-3 rounded-lg border border-border/70 bg-background p-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold">Synapse Expressive Voice (Pro Credits)</span>
                    <Badge variant="outline" className="text-[10px]">~$1.50/hr</Badge>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {synapseExpressiveConfigured
                      ? "Style-prompted cloud voice for expressive tutoring & dramatic lectures."
                      : "Server optional tier (requires INWORLD_API_KEY or OPENAI_API_KEY on server)."}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant={serverVoicePreset === "synapse_expressive" ? "default" : "outline"}
                  className="h-7 text-xs shrink-0"
                  onClick={() => void handleSelectEngine("synapse_expressive")}
                >
                  {serverVoicePreset === "synapse_expressive" ? "Active" : "Select"}
                </Button>
              </div>

              {/* BYOC / Local GPU Form */}
              <div className="space-y-3 rounded-lg border border-border/70 bg-background p-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <Label className="text-xs font-semibold">Bring Your Own Cloud Key or Local GPU TTS Server</Label>
                  {serverVoicePreset === "byoc_tts" && (
                    <Badge className="text-[10px] bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 border-0">
                      BYOC Active
                    </Badge>
                  )}
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label className="text-[11px]">Provider</Label>
                    <select
                      value={byocProvider}
                      onChange={(e) => {
                        const nextId = e.target.value as ByocTtsProviderId;
                        setByocProvider(nextId);
                        const meta = BYOC_TTS_PROVIDERS.find((p) => p.id === nextId);
                        if (meta) {
                          setByocModel(meta.defaultModel);
                          setByocVoice(meta.defaultVoice);
                        }
                      }}
                      className="w-full text-xs rounded-md border border-border bg-background px-2.5 py-2"
                    >
                      {BYOC_TTS_PROVIDERS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <p className="text-[10px] text-muted-foreground">{selectedByocMeta.pricingHint}</p>
                  </div>

                  {selectedByocMeta.needsKey && (
                    <div className="space-y-1">
                      <Label className="text-[11px]">
                        API Key {byocConfig.hasApiKey && <span className="text-emerald-500">(Saved)</span>}
                      </Label>
                      <Input
                        type="password"
                        value={byocApiKey}
                        onChange={(e) => setByocApiKey(e.target.value)}
                        placeholder={byocConfig.hasApiKey ? "•••••••• (leave blank to keep)" : "Paste your provider API key"}
                        className="h-8 text-xs"
                      />
                    </div>
                  )}

                  {selectedByocMeta.needsUrl && (
                    <div className="space-y-1 sm:col-span-2">
                      <Label className="text-[11px]">Endpoint URL</Label>
                      <Input
                        value={byocUrl}
                        onChange={(e) => setByocUrl(e.target.value)}
                        placeholder={selectedByocMeta.urlPlaceholder || "http://127.0.0.1:8880/v1/audio/speech"}
                        className="h-8 text-xs font-mono"
                      />
                      {selectedByocMeta.browserDirect && (
                        <p className="text-[10px] text-muted-foreground">
                          Browser-direct: calls your local GPU server (Kokoro-FastAPI, pagevoice, Qwen3-TTS, Chatterbox) straight from your browser over LAN or Tailscale.
                        </p>
                      )}
                    </div>
                  )}

                  <div className="space-y-1">
                    <Label className="text-[11px]">Model ID</Label>
                    <Input
                      value={byocModel}
                      onChange={(e) => setByocModel(e.target.value)}
                      placeholder={selectedByocMeta.defaultModel}
                      className="h-8 text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px]">Voice ID</Label>
                    <Input
                      value={byocVoice}
                      onChange={(e) => setByocVoice(e.target.value)}
                      placeholder={selectedByocMeta.defaultVoice}
                      className="h-8 text-xs font-mono"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <Button
                    type="button"
                    size="sm"
                    disabled={savingByoc}
                    onClick={() => void handleSaveByoc(true)}
                    className="h-8 text-xs gap-1.5"
                    data-testid="btn-save-byoc-voice"
                  >
                    {savingByoc && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Save &amp; Use BYOC Voice
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Custom Tutor Voice Personas & Full-Duplex WebRTC Bridge */}
        <div className="rounded-lg border border-border/80 bg-muted/15">
          <button
            type="button"
            onClick={() => setTutorSectionOpen((v) => !v)}
            className="w-full flex items-center justify-between px-3.5 py-3 text-left"
            data-testid="btn-toggle-tutor-voice-personas"
          >
            <div className="flex items-center gap-2 min-w-0">
              <GraduationCap className="h-4 w-4 text-violet-500 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-foreground">
                  Tutor Mode Voices &amp; Full-Duplex WebRTC Bridge
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Customize distinct voices &amp; tone descriptors for Socratic, Feynman, Direct, and Trajectory Mentor tutors + local embodied WebRTC peer.
                </p>
              </div>
            </div>
            {tutorSectionOpen ? <ChevronUp className="h-4 w-4 shrink-0" /> : <ChevronDown className="h-4 w-4 shrink-0" />}
          </button>

          {tutorSectionOpen && (
            <div className="px-3.5 pb-4 pt-2 border-t border-border/60 space-y-4">
              <div className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-background px-3 py-2">
                <div>
                  <p className="text-xs font-medium">Auto-speak AI Tutor replies</p>
                  <p className="text-[11px] text-muted-foreground">
                    Automatically read tutor messages aloud using the active mode&apos;s persona voice.
                  </p>
                </div>
                <Switch
                  checked={Boolean(tutorDraft.autoSpeakReplies)}
                  onCheckedChange={(checked) =>
                    setTutorDraft((prev) => ({ ...prev, autoSpeakReplies: checked }))
                  }
                />
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2">
                {TUTOR_MODES_META.map((tm) => {
                  const def = DEFAULT_TUTOR_VOICE_PROFILES[tm.key];
                  const cur = tutorDraft[tm.key] || {};
                  return (
                    <div key={tm.key} className="rounded-lg border border-border/70 bg-background p-2.5 space-y-2">
                      <div>
                        <p className="text-xs font-semibold">{tm.label}</p>
                        <p className="text-[10px] text-muted-foreground">{tm.hint}</p>
                      </div>
                      <select
                        value={cur.voiceId || def.voiceId}
                        onChange={(e) =>
                          setTutorDraft((prev) => ({
                            ...prev,
                            [tm.key]: { ...prev[tm.key], voiceId: e.target.value },
                          }))
                        }
                        className="w-full text-xs rounded-md border border-border bg-background px-2 py-1.5"
                      >
                        {englishKokoroVoices.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name} ({v.gender} · {v.style})
                          </option>
                        ))}
                      </select>
                      <Input
                        value={cur.styleDescriptor ?? def.styleDescriptor}
                        onChange={(e) =>
                          setTutorDraft((prev) => ({
                            ...prev,
                            [tm.key]: { ...prev[tm.key], styleDescriptor: e.target.value },
                          }))
                        }
                        placeholder={def.styleDescriptor}
                        className="h-7 text-[11px]"
                      />
                    </div>
                  );
                })}
              </div>

              {/* Optional Self-Hosted WebRTC Peer URL (LiveKit / Pipecat / Future Dual-GPU Embodied Tutor) */}
              <div className="rounded-lg border border-border/70 bg-background p-3 space-y-1.5">
                <Label className="text-xs font-medium flex items-center gap-1.5">
                  <Radio className="h-3.5 w-3.5 text-emerald-500" />
                  Self-Hosted Full-Duplex WebRTC Peer URL (Optional · Local GPU Embodied Tutor)
                </Label>
                <Input
                  value={tutorDraft.webrtcPeerUrl || ""}
                  onChange={(e) =>
                    setTutorDraft((prev) => ({ ...prev, webrtcPeerUrl: e.target.value }))
                  }
                  placeholder="https://100.x.x.x:8080/webrtc/offer (LiveKit / Pipecat / Dual-GPU Tutor)"
                  className="h-8 text-xs font-mono"
                />
                <p className="text-[10px] text-muted-foreground">
                  Connects Tutor Live Voice directly to your own local WebRTC signaling endpoint with Opus audio + a bidirectional <code>synapse-tutor-v1</code> DataChannel (transcript, visemes, avatar state).
                </p>
              </div>

              <div className="flex justify-end">
                <Button
                  type="button"
                  size="sm"
                  disabled={savingTutor}
                  onClick={() => void handleSaveTutorProfiles()}
                  className="h-8 text-xs gap-1.5"
                  data-testid="btn-save-tutor-voices"
                >
                  {savingTutor && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Save Tutor Voices
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* Offline Audio Storage Bar */}
        <div className="flex items-center justify-between gap-3 rounded-lg border border-border/70 bg-muted/20 px-3 py-2.5 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <WifiOff className="h-4 w-4 text-emerald-500 shrink-0" />
            <div className="min-w-0">
              <p className="font-medium text-foreground">
                Offline Device Audio Cache: {formatBytesCompact(offlineSummary.totalBytes)}
              </p>
              <p className="text-[11px] text-muted-foreground">
                {offlineSummary.unitCount} unit{offlineSummary.unitCount === 1 ? "" : "s"} cached across{" "}
                {offlineSummary.courseCount} course{offlineSummary.courseCount === 1 ? "" : "s"} in IndexedDB.
              </p>
            </div>
          </div>
          {offlineSummary.unitCount > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 text-xs text-muted-foreground hover:text-destructive gap-1 shrink-0"
              onClick={async () => {
                await clearAllOfflineAudio();
                await refreshOfflineSummary();
                toast({ title: "Offline audio cleared" });
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear All
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
