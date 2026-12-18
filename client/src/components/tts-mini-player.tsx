import { useState, useEffect, useRef } from "react";
import {
  Pause,
  Play,
  Square,
  Volume2,
  SkipBack,
  SkipForward,
  RotateCcw,
  RotateCw,
  Car,
  X,
  WifiOff,
  Loader2,
  AlertTriangle,
  Sun,
  Repeat,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Badge } from "@/components/ui/badge";
import { useTTS } from "@/hooks/use-tts";
import { cn } from "@/lib/utils";
import { Link } from "wouter";
import { courseUrl, unitUrl } from "@shared/urls";

function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

const SPEED_PILLS = [1.0, 1.25, 1.5, 1.75, 2.0, 2.5];

/**
 * Sticky Mini-Player + Hands-Free Driving Mode Overlay.
 * Surfaces live Kokoro download progress, 20s stall recovery, ±15s scrubbing,
 * offline cache status, unit playlist auto-advance, and iOS/CarPlay lock-screen playback.
 */
export function TTSMiniPlayer() {
  const {
    isSpeaking,
    isPaused,
    isLoading,
    progress,
    currentTime,
    duration,
    isOfflineHit,
    currentSectionIndex,
    totalSections,
    currentSectionLabel,
    activeTrackTitle,
    activeCourseTitle,
    courseQueue,
    autoAdvanceUnits,
    setAutoAdvanceUnits,
    serverVoicePreset,
    setServerVoicePreset,
    synapseCloudConfigured,
    kokoroLoading,
    kokoroStalled,
    kokoroDownloadPercent,
    kokoroDownloadPhase,
    rate,
    setRate,
    pause,
    resume,
    stop,
    prevSection,
    nextSection,
    prevUnit,
    nextUnit,
    seekBy,
    seekTo,
    deviceProfile,
  } = useTTS();

  const [drivingModeOpen, setDrivingModeOpen] = useState(false);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

  const visible = isSpeaking || isPaused || isLoading;

  // Release WakeLock if driving mode closes or playback stops
  useEffect(() => {
    if (!drivingModeOpen && wakeLockRef.current) {
      wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
      setWakeLockActive(false);
    }
  }, [drivingModeOpen]);

  const toggleWakeLock = async () => {
    if (wakeLockRef.current) {
      await wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
      setWakeLockActive(false);
      return;
    }
    try {
      const nav = navigator as unknown as { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } };
      if (nav.wakeLock) {
        wakeLockRef.current = await nav.wakeLock.request("screen");
        setWakeLockActive(true);
      }
    } catch {
      setWakeLockActive(false);
    }
  };

  if (!visible) return null;

  const engineLabel =
    serverVoicePreset === "synapse_cloud"
      ? "Cloud Voice"
      : serverVoicePreset === "synapse_expressive"
        ? "Expressive"
        : serverVoicePreset === "byoc_tts"
          ? "BYOC Voice"
          : serverVoicePreset === "kokoro"
            ? "Kokoro"
            : serverVoicePreset === "qwen" || serverVoicePreset === "custom"
              ? "Qwen TTS"
              : "Browser";

  const inCourseQueue = courseQueue.units.length > 1 && courseQueue.currentUnitIndex >= 0;
  const hasPrev = inCourseQueue ? courseQueue.currentUnitIndex > 0 : totalSections > 1 && currentSectionIndex > 0;
  const hasNext = inCourseQueue
    ? courseQueue.currentUnitIndex < courseQueue.units.length - 1
    : totalSections > 1 && currentSectionIndex < totalSections - 1;
  const handlePrev = () => (inCourseQueue ? prevUnit() : prevSection());
  const handleNext = () => (inCourseQueue ? nextUnit() : nextSection());

  const canSeek = duration > 1;
  const statusHeadline = isLoading
    ? kokoroLoading && serverVoicePreset === "kokoro"
      ? kokoroDownloadPhase === "compile"
        ? "Compiling Kokoro model…"
        : `Downloading Kokoro… ${kokoroDownloadPercent !== null ? `${kokoroDownloadPercent}%` : ""}`
      : "Preparing audio…"
    : isPaused
      ? "Paused"
      : activeTrackTitle || currentSectionLabel || "Listening";

  const counterSuffix = inCourseQueue
    ? ` · Unit ${courseQueue.currentUnitIndex + 1}/${courseQueue.units.length}`
    : totalSections > 0 && currentSectionIndex >= 0
      ? ` · ${currentSectionIndex + 1}/${totalSections}`
      : "";

  const activeCourseHref = (() => {
    if (!courseQueue.activeTopicId) return null;
    const currentQueueUnit =
      courseQueue.currentUnitIndex >= 0 ? courseQueue.units[courseQueue.currentUnitIndex] : undefined;
    const title = courseQueue.courseTitle || activeCourseTitle || undefined;
    return currentQueueUnit?.unitId
      ? unitUrl(courseQueue.activeTopicId, currentQueueUnit.unitId, title)
      : courseUrl(courseQueue.activeTopicId, title);
  })();

  const handleQuickSwitchEngine = async (target: "synapse_cloud" | "browser") => {
    stop();
    await setServerVoicePreset(target);
  };

  return (
    <>
      <div
        className={cn(
          "fixed bottom-16 md:bottom-4 left-1/2 -translate-x-1/2 z-[60]",
          "w-[min(600px,calc(100vw-1rem))] rounded-xl border border-border/80",
          "bg-background/95 backdrop-blur-md shadow-xl px-3 py-2.5 space-y-1.5",
        )}
        data-testid="tts-mini-player"
      >
        <div className="flex items-center gap-2">
          {isLoading ? (
            <Loader2 className="h-4 w-4 text-primary shrink-0 animate-spin" />
          ) : (
            <Volume2 className="h-4 w-4 text-primary shrink-0" />
          )}

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              {activeCourseHref ? (
                <Link
                  href={activeCourseHref}
                  className="text-xs font-medium truncate max-w-[230px] sm:max-w-[300px] hover:text-primary hover:underline transition-colors"
                  title="Jump to this lesson"
                >
                  {statusHeadline}
                  {counterSuffix}
                </Link>
              ) : (
                <p className="text-xs font-medium truncate max-w-[230px] sm:max-w-[300px]">
                  {statusHeadline}
                  {counterSuffix}
                </p>
              )}
              <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 shrink-0">
                {engineLabel}
              </Badge>
              {isOfflineHit && (
                <Badge className="text-[10px] px-1.5 py-0 h-4 shrink-0 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-0 gap-0.5">
                  <WifiOff className="h-2.5 w-2.5" />
                  Offline
                </Badge>
              )}
            </div>

            {canSeek ? (
              <div className="flex items-center gap-2 mt-1">
                <span className="text-[10px] font-mono text-muted-foreground shrink-0">{formatClock(currentTime)}</span>
                <Slider
                  value={[currentTime]}
                  min={0}
                  max={Math.max(1, duration)}
                  step={1}
                  onValueChange={([v]) => seekTo(v)}
                  className="flex-1"
                  data-testid="slider-mini-tts-seek"
                />
                <span className="text-[10px] font-mono text-muted-foreground shrink-0">{formatClock(duration)}</span>
              </div>
            ) : (
              <div className="h-1.5 mt-1.5 rounded-full bg-muted overflow-hidden">
                <div
                  className={cn(
                    "h-full transition-all duration-300",
                    kokoroLoading ? "bg-emerald-500" : "bg-primary",
                  )}
                  style={{
                    width: `${Math.max(
                      4,
                      kokoroLoading && kokoroDownloadPercent !== null ? kokoroDownloadPercent : progress,
                    )}%`,
                  }}
                />
              </div>
            )}
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            {canSeek && (
              <Button
                size="icon"
                variant="ghost"
                className="h-8 w-8 hidden sm:inline-flex"
                onClick={() => seekBy(-15)}
                title="Back 15s"
                data-testid="button-mini-tts-back15"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </Button>
            )}
            {(inCourseQueue || totalSections > 1) && (
              <Button
                size="icon"
                variant="ghost"
                className="h-8 w-8"
                onClick={handlePrev}
                disabled={isLoading || !hasPrev}
                title={inCourseQueue ? "Previous unit" : "Previous section"}
                data-testid="button-mini-tts-prev"
              >
                <SkipBack className="h-3.5 w-3.5" />
              </Button>
            )}
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8"
              onClick={() => (isPaused ? resume() : pause())}
              disabled={isLoading}
              data-testid="button-mini-tts-pause"
            >
              {isPaused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
            </Button>
            {(inCourseQueue || totalSections > 1) && (
              <Button
                size="icon"
                variant="ghost"
                className="h-8 w-8"
                onClick={handleNext}
                disabled={isLoading || !hasNext}
                title={inCourseQueue ? "Next unit" : "Next section"}
                data-testid="button-mini-tts-next"
              >
                <SkipForward className="h-3.5 w-3.5" />
              </Button>
            )}
            {canSeek && (
              <Button
                size="icon"
                variant="ghost"
                className="h-8 w-8 hidden sm:inline-flex"
                onClick={() => seekBy(15)}
                title="Forward 15s"
                data-testid="button-mini-tts-fwd15"
              >
                <RotateCw className="h-3.5 w-3.5" />
              </Button>
            )}
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8 text-primary"
              onClick={() => setDrivingModeOpen(true)}
              title="Driving / Hands-Free Mode"
              data-testid="button-mini-tts-driving-mode"
            >
              <Car className="h-4 w-4" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8"
              onClick={() => stop()}
              data-testid="button-mini-tts-stop"
            >
              <Square className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        {/* 20s Kokoro Stall Recovery Bar (prevents silent hangs on mobile!) */}
        {kokoroStalled && serverVoicePreset === "kokoro" && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 flex items-center justify-between gap-2 flex-wrap text-[11px]">
            <span className="flex items-center gap-1.5 text-amber-600 dark:text-amber-300">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              Local Kokoro is slow on {deviceProfile.deviceLabel}. Switch for instant playback:
            </span>
            <div className="flex items-center gap-1.5">
              {synapseCloudConfigured && (
                <Button
                  size="sm"
                  className="h-6 text-[10px] px-2"
                  onClick={() => handleQuickSwitchEngine("synapse_cloud")}
                >
                  Use Cloud Voice
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                className="h-6 text-[10px] px-2"
                onClick={() => handleQuickSwitchEngine("browser")}
              >
                Use Browser Voice
              </Button>
            </div>
          </div>
        )}

        {/* Compact Speed Bar */}
        <div className="flex items-center gap-2 px-0.5">
          <span className="text-[10px] text-muted-foreground w-8 font-mono">{rate.toFixed(1)}×</span>
          <Slider
            value={[rate]}
            min={0.5}
            max={3}
            step={0.1}
            onValueChange={([v]) => setRate(v)}
            className="flex-1"
            data-testid="slider-mini-tts-rate"
          />
          {inCourseQueue && (
            <button
              type="button"
              onClick={() => setAutoAdvanceUnits(!autoAdvanceUnits)}
              className={cn(
                "text-[10px] px-1.5 py-0.5 rounded border flex items-center gap-1 transition-colors",
                autoAdvanceUnits
                  ? "border-primary/40 bg-primary/10 text-primary"
                  : "border-border text-muted-foreground",
              )}
              title="Automatically continue to the next lesson unit"
            >
              <Repeat className="h-2.5 w-2.5" />
              Auto-next
            </button>
          )}
        </div>
      </div>

      {/* ── Hands-Free / Driving Full-Screen Overlay ── */}
      {drivingModeOpen && (
        <div
          className="fixed inset-0 z-[90] bg-slate-950 text-slate-50 flex flex-col justify-between p-6 safe-area-inset"
          data-testid="overlay-driving-mode"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <Car className="h-5 w-5 text-emerald-400 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs uppercase tracking-wider text-slate-400">
                  Driving &amp; Roadtrip Audio · {engineLabel}
                </p>
                <p className="text-sm font-semibold truncate text-slate-100">
                  {activeCourseTitle || "SynapseJourney Audio"}
                </p>
              </div>
            </div>
            <Button
              variant="outline"
              size="icon"
              className="h-11 w-11 rounded-full border-slate-700 bg-slate-900 text-slate-100 hover:bg-slate-800"
              onClick={() => setDrivingModeOpen(false)}
              aria-label="Close Driving Mode"
            >
              <X className="h-5 w-5" />
            </Button>
          </div>

          <div className="flex flex-col items-center text-center space-y-5 my-auto max-w-lg mx-auto w-full">
            <div className="space-y-1.5">
              <div className="flex items-center justify-center gap-2 flex-wrap">
                {isOfflineHit && (
                  <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/30 gap-1">
                    <WifiOff className="h-3 w-3" />
                    Preloaded Offline
                  </Badge>
                )}
                {inCourseQueue && (
                  <Badge variant="outline" className="border-slate-700 text-slate-300">
                    Unit {courseQueue.currentUnitIndex + 1} of {courseQueue.units.length}
                  </Badge>
                )}
              </div>
              <h2 className="text-2xl sm:text-3xl font-bold leading-tight text-white">
                {statusHeadline}
              </h2>
              <p className="text-xs text-slate-400">
                {serverVoicePreset === "browser" && deviceProfile.isIOS
                  ? "Keep screen awake while using Browser Voice on iPhone (or switch to Synapse Cloud Voice for lock-screen & CarPlay playback)."
                  : "Lock-screen, AirPods & CarPlay media controls active."}
              </p>
            </div>

            {canSeek && (
              <div className="w-full space-y-1.5">
                <Slider
                  value={[currentTime]}
                  min={0}
                  max={Math.max(1, duration)}
                  step={1}
                  onValueChange={([v]) => seekTo(v)}
                />
                <div className="flex justify-between text-xs font-mono text-slate-400">
                  <span>{formatClock(currentTime)}</span>
                  <span>{formatClock(duration)}</span>
                </div>
              </div>
            )}

            {/* Giant Thumb-Friendly Controls */}
            <div className="flex items-center justify-center gap-4 sm:gap-6">
              <Button
                variant="outline"
                size="icon"
                disabled={!hasPrev || isLoading}
                onClick={handlePrev}
                className="h-14 w-14 rounded-full border-slate-700 bg-slate-900 text-white hover:bg-slate-800"
                aria-label="Previous unit"
              >
                <SkipBack className="h-6 w-6" />
              </Button>

              {canSeek && (
                <Button
                  variant="outline"
                  onClick={() => seekBy(-15)}
                  className="h-14 w-14 rounded-full border-slate-700 bg-slate-900 text-white hover:bg-slate-800 flex flex-col gap-0"
                  aria-label="Rewind 15 seconds"
                >
                  <RotateCcw className="h-5 w-5" />
                  <span className="text-[10px]">15s</span>
                </Button>
              )}

              <Button
                disabled={isLoading}
                onClick={() => (isPaused ? resume() : pause())}
                className="h-20 w-20 rounded-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-lg"
                aria-label={isPaused ? "Play" : "Pause"}
              >
                {isLoading ? (
                  <Loader2 className="h-9 w-9 animate-spin" />
                ) : isPaused ? (
                  <Play className="h-9 w-9 ml-1" />
                ) : (
                  <Pause className="h-9 w-9" />
                )}
              </Button>

              {canSeek && (
                <Button
                  variant="outline"
                  onClick={() => seekBy(15)}
                  className="h-14 w-14 rounded-full border-slate-700 bg-slate-900 text-white hover:bg-slate-800 flex flex-col gap-0"
                  aria-label="Forward 15 seconds"
                >
                  <RotateCw className="h-5 w-5" />
                  <span className="text-[10px]">15s</span>
                </Button>
              )}

              <Button
                variant="outline"
                size="icon"
                disabled={!hasNext || isLoading}
                onClick={handleNext}
                className="h-14 w-14 rounded-full border-slate-700 bg-slate-900 text-white hover:bg-slate-800"
                aria-label="Next unit"
              >
                <SkipForward className="h-6 w-6" />
              </Button>
            </div>

            {/* Speed Preset Pills */}
            <div className="flex flex-wrap items-center justify-center gap-2">
              {SPEED_PILLS.map((s) => (
                <Button
                  key={s}
                  variant={Math.abs(rate - s) < 0.05 ? "default" : "outline"}
                  size="sm"
                  onClick={() => setRate(s)}
                  className={cn(
                    "h-10 px-3.5 text-sm font-mono rounded-full",
                    Math.abs(rate - s) < 0.05
                      ? "bg-primary text-primary-foreground"
                      : "border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800",
                  )}
                >
                  {s}×
                </Button>
              ))}
            </div>
          </div>

          {/* Bottom Toggles */}
          <div className="flex items-center justify-center gap-3 flex-wrap pt-2">
            {deviceProfile.hasWakeLock && (
              <Button
                variant="outline"
                size="sm"
                onClick={toggleWakeLock}
                className={cn(
                  "h-10 gap-1.5 rounded-full border-slate-700",
                  wakeLockActive ? "bg-amber-500/20 text-amber-300 border-amber-500/40" : "bg-slate-900 text-slate-300",
                )}
              >
                <Sun className="h-4 w-4" />
                {wakeLockActive ? "Screen Awake ON" : "Keep Screen Awake"}
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setAutoAdvanceUnits(!autoAdvanceUnits)}
              className={cn(
                "h-10 gap-1.5 rounded-full border-slate-700",
                autoAdvanceUnits ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40" : "bg-slate-900 text-slate-300",
              )}
            >
              <Repeat className="h-4 w-4" />
              Auto-Next Unit: {autoAdvanceUnits ? "ON" : "OFF"}
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                stop();
                setDrivingModeOpen(false);
              }}
              className="h-10 gap-1.5 rounded-full px-4"
            >
              <Square className="h-3.5 w-3.5" />
              Stop Audio
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
