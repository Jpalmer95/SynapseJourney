import { useState, useEffect, useCallback } from "react";
import {
  Headphones,
  Download,
  Check,
  Loader2,
  Trash2,
  X,
  WifiOff,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useTTS, type CourseAudioQueueItem } from "@/hooks/use-tts";
import { formatBytesCompact } from "@/lib/audio-cache";
import { apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";

interface CourseAudioBarProps {
  topicId: number;
  courseTitle: string;
  units: CourseAudioQueueItem[];
  currentUnitId?: number;
  audioPreloadMode?: "off" | "lookahead_2" | "full_course";
  onAudioPreloadModeChange?: (mode: "off" | "lookahead_2" | "full_course") => void;
}

interface CourseEstimate {
  engine: string;
  usesCredits: boolean;
  configured: boolean;
  totalUnits: number;
  alreadyCachedCount: number;
  uncachedUnits: number;
  totalChars: number;
  estMinutes: number;
  estimatedCreditsUsd: number;
}

/**
 * Compact Course-Level Roadtrip & Offline Audio Preload Controls.
 * Allows learners to play the entire course continuously (auto-advancing units with CarPlay/Lock-Screen
 * support) or preload the next 2 units / entire course into IndexedDB for 0ms offline playback.
 */
export function CourseAudioBar({
  topicId,
  courseTitle,
  units,
  currentUnitId,
  audioPreloadMode = "off",
  onAudioPreloadModeChange,
}: CourseAudioBarProps) {
  const {
    playCourseQueue,
    preloadCourseUnits,
    cancelPreload,
    preloadProgress,
    getOfflineCourseStatus,
    clearCourseOfflineCache,
    serverVoicePreset,
    getActiveVoiceCacheKey,
  } = useTTS();

  const [popoverOpen, setPopoverOpen] = useState(false);
  const [offlineStatus, setOfflineStatus] = useState<{ count: number; totalBytes: number }>({
    count: 0,
    totalBytes: 0,
  });
  const [estimate, setEstimate] = useState<CourseEstimate | null>(null);
  const [estimating, setEstimating] = useState(false);

  const isPreloadingThisCourse = preloadProgress.active && preloadProgress.topicId === topicId;
  const voiceKey = getActiveVoiceCacheKey();

  const refreshOfflineStatus = useCallback(async () => {
    const st = await getOfflineCourseStatus(topicId);
    setOfflineStatus({ count: st.count, totalBytes: st.totalBytes });
  }, [getOfflineCourseStatus, topicId]);

  useEffect(() => {
    void refreshOfflineStatus();
  }, [refreshOfflineStatus, voiceKey, preloadProgress.completed, preloadProgress.active]);

  useEffect(() => {
    if (!popoverOpen || units.length === 0) return;
    let cancelled = false;
    setEstimating(true);
    apiRequest("POST", "/api/tts/estimate-course", {
      topicId,
      unitIds: units.map((u) => u.unitId),
      engine: serverVoicePreset,
    })
      .then((r) => r.json())
      .then((data: CourseEstimate) => {
        if (!cancelled) setEstimate(data);
      })
      .catch(() => {
        if (!cancelled) setEstimate(null);
      })
      .finally(() => {
        if (!cancelled) setEstimating(false);
      });
    return () => {
      cancelled = true;
    };
  }, [popoverOpen, topicId, units, serverVoicePreset]);

  if (units.length === 0) return null;

  const currentIdx = Math.max(
    0,
    currentUnitId ? units.findIndex((u) => u.unitId === currentUnitId) : 0,
  );

  const handlePlayCourse = () => {
    void playCourseQueue({
      topicId,
      courseTitle,
      units,
      startIndex: currentIdx >= 0 ? currentIdx : 0,
    });
  };

  const handlePreloadNext2 = () => {
    const slice = units.slice(currentIdx, currentIdx + 2);
    onAudioPreloadModeChange?.("lookahead_2");
    void preloadCourseUnits({ topicId, courseTitle, units: slice });
  };

  const handlePreloadFullCourse = () => {
    onAudioPreloadModeChange?.("full_course");
    void preloadCourseUnits({ topicId, courseTitle, units });
  };

  const handleClearOffline = async () => {
    await clearCourseOfflineCache(topicId);
    onAudioPreloadModeChange?.("off");
    await refreshOfflineStatus();
  };

  return (
    <div className="flex items-center gap-1.5 flex-wrap" data-testid="course-audio-bar">
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={handlePlayCourse}
        className="h-8 text-xs gap-1.5 border-primary/30 hover:bg-primary/10"
        data-testid="btn-play-course-audio"
      >
        <Headphones className="h-3.5 w-3.5 text-primary" />
        <span>Play Course</span>
        {offlineStatus.count > 0 && (
          <Badge className="text-[10px] px-1 py-0 h-4 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-0">
            {offlineStatus.count}/{units.length} offline
          </Badge>
        )}
      </Button>

      <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className={cn(
              "h-8 text-xs gap-1.5",
              isPreloadingThisCourse && "border-emerald-500/50 bg-emerald-500/10",
            )}
            data-testid="btn-course-preload-menu"
          >
            {isPreloadingThisCourse ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-500" />
                <span>
                  Preloading {preloadProgress.completed}/{preloadProgress.total}
                </span>
              </>
            ) : offlineStatus.count >= units.length && units.length > 0 ? (
              <>
                <WifiOff className="h-3.5 w-3.5 text-emerald-500" />
                <span>Offline Ready</span>
              </>
            ) : (
              <>
                <Download className="h-3.5 w-3.5 text-muted-foreground" />
                <span>Preload Audio</span>
              </>
            )}
          </Button>
        </PopoverTrigger>

        <PopoverContent className="w-80 p-3 space-y-3" align="end">
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-semibold flex items-center gap-1.5">
                <Download className="h-3.5 w-3.5 text-primary" />
                Roadtrip &amp; Offline Audio Preloader
              </h4>
              {offlineStatus.totalBytes > 0 && (
                <Badge variant="secondary" className="text-[10px] font-mono">
                  {formatBytesCompact(offlineStatus.totalBytes)}
                </Badge>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Pre-generate and store units on this device so playback starts in 0ms at 1×–3× speed with zero pauses or cell signal.
            </p>
          </div>

          {/* Live Cost / Duration Estimate */}
          <div className="rounded-lg border border-border/70 bg-muted/40 p-2.5 text-[11px] space-y-1">
            {estimating ? (
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <Loader2 className="h-3 w-3 animate-spin" /> Estimating course audio…
              </span>
            ) : estimate ? (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Ready units ({units.length} loaded):</span>
                  <span className="font-medium">~{estimate.estMinutes} min audio</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Estimated cost:</span>
                  {estimate.usesCredits ? (
                    <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                      ~${estimate.estimatedCreditsUsd.toFixed(3)} Credits
                    </span>
                  ) : (
                    <span className="font-medium text-emerald-600 dark:text-emerald-400">
                      $0.00 (Free / BYOC)
                    </span>
                  )}
                </div>
                {offlineStatus.count > 0 && (
                  <p className="text-[10px] text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                    <Check className="h-3 w-3" /> {offlineStatus.count} of {units.length} units already cached on this device.
                  </p>
                )}
              </>
            ) : (
              <span className="text-muted-foreground">
                {units.length} units ready for audio preloading.
              </span>
            )}
          </div>

          {/* Active Preload Progress */}
          {isPreloadingThisCourse && (
            <div className="space-y-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium truncate pr-2">
                  {preloadProgress.currentUnitTitle || "Preloading…"}
                </span>
                <span className="font-mono shrink-0">
                  {preloadProgress.completed}/{preloadProgress.total}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                <div
                  className="h-full bg-emerald-500 transition-all duration-300"
                  style={{
                    width: `${Math.max(5, Math.round((preloadProgress.completed / Math.max(1, preloadProgress.total)) * 100))}%`,
                  }}
                />
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={cancelPreload}
                className="w-full h-7 text-[11px] gap-1"
              >
                <X className="h-3 w-3" /> Cancel Preload
              </Button>
            </div>
          )}

          {/* Action Buttons */}
          {!isPreloadingThisCourse && (
            <div className="grid gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handlePreloadNext2}
                disabled={serverVoicePreset === "browser"}
                className="w-full h-8 text-xs justify-between"
                data-testid="btn-preload-next-2"
              >
                <span>Preload Next 2 Units</span>
                {audioPreloadMode === "lookahead_2" && <Check className="h-3.5 w-3.5 text-primary" />}
              </Button>

              <Button
                type="button"
                size="sm"
                onClick={handlePreloadFullCourse}
                disabled={serverVoicePreset === "browser"}
                className="w-full h-8 text-xs gap-1.5"
                data-testid="btn-preload-full-course"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Preload Entire Course ({units.length} units)
              </Button>

              {serverVoicePreset === "browser" && (
                <p className="text-[10px] text-amber-600 dark:text-amber-400">
                  Switch Voice Settings to <strong>Synapse Cloud Voice</strong>, <strong>BYOC</strong>, or <strong>Local Kokoro</strong> to preload offline MP3/WAV packs.
                </p>
              )}

              {offlineStatus.count > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={handleClearOffline}
                  className="w-full h-7 text-[11px] text-muted-foreground hover:text-destructive gap-1"
                >
                  <Trash2 className="h-3 w-3" />
                  Clear Offline Audio ({formatBytesCompact(offlineStatus.totalBytes)})
                </Button>
              )}
            </div>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}
