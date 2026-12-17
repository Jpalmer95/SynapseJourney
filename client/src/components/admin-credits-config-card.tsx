import { useState, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Shield, ChevronDown, ChevronUp, Loader2, Save, RotateCcw, TrendingUp, AlertTriangle } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ModelCombobox, type ModelOption } from "@/components/model-combobox";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

interface AdminCreditConfigResponse {
  config: {
    modelOverrides: Record<string, string | undefined>;
    markupMultiplier: number | null;
    maxSingleCallRawUsd: number | null;
    updatedBy: string | null;
    updatedAt: string | null;
  };
  envDefaults: Record<string, string>;
  effectiveModels: Record<string, string>;
  effectiveMarkupMultiplier: number;
  effectiveMaxSingleCallRawUsd: number;
  minMarkupFloor: number;
  maxMarkupCeiling: number;
  worstCaseNetMarginPct: number;
  livePricing: Record<
    string,
    { promptUsdPer1M: number; completionUsdPer1M: number; contextLength: number | null; verified: boolean }
  >;
}

const MODE_FIELDS: { key: string; label: string; hint: string }[] = [
  { key: "technical_course", label: "Technical / STEM Course Gen", hint: "Math, physics, CS, engineering outlines & lessons" },
  { key: "technical_fallback", label: "Technical Course Fallback", hint: "Used if primary STEM model returns 404/429/503" },
  { key: "general_course", label: "General Course Gen", hint: "Non-STEM & survey courses (balanced tier)" },
  { key: "tutor_socratic", label: "Socratic Tutor (Balanced)", hint: "Probing question-only tutor mode" },
  { key: "tutor_feynman", label: "Feynman Tutor (Balanced)", hint: "Teach-back student & strict professor grading" },
  { key: "tutor_direct", label: "Direct Q&A Tutor (Balanced)", hint: "Standard direct AI assistant chat" },
  { key: "tutor_economy", label: "Economy Tier Tutor", hint: "Budget-friendly tutor option" },
  { key: "tutor_frontier", label: "Frontier Tier Tutor", hint: "Premium deep-reasoning tutor option" },
  { key: "code_translate", label: "Code Translation", hint: "Python ↔ MATLAB / Mathematica" },
  { key: "quiz_distill", label: "Quizzes & 3D Map Distillation", hint: "On-demand quizzes & chat ledger extraction" },
  { key: "tts_economy", label: "Cloud Audio TTS (Economy · DeepInfra)", hint: "Default: hexgrad/Kokoro-82M (~$0.99/1M chars raw → ~$0.10/hr retail)" },
  { key: "tts_expressive", label: "Cloud Audio TTS (Expressive Pro)", hint: "Default: gpt-4o-mini-tts or inworld-tts-2-flash" },
  { key: "voice_realtime", label: "Full-Duplex Live Voice Tutor", hint: "Default: gemini-2.5-flash-native-audio-preview / gpt-4o-mini-realtime-preview" },
];

export function AdminCreditsConfigCard() {
  const { toast } = useToast();
  const [expanded, setExpanded] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [markupStr, setMarkupStr] = useState("2.2");
  const [maxRawStr, setMaxRawStr] = useState("0.75");
  const [dirty, setDirty] = useState(false);

  const { data: adminCheck } = useQuery<{ isAdmin: boolean }>({
    queryKey: ["/api/admin/check"],
    staleTime: 60_000,
    retry: false,
  });

  const isAdmin = Boolean(adminCheck?.isAdmin);

  const { data, isLoading } = useQuery<AdminCreditConfigResponse>({
    queryKey: ["/api/credits/admin/config"],
    enabled: isAdmin && expanded,
  });

  // Fetch shared live OpenRouter catalog once when panel opens
  const { data: openRouterModelsData } = useQuery<{
    models: ModelOption[];
    source: "live" | "curated";
  }>({
    queryKey: ["/api/ai/models", "openrouter_credits"],
    queryFn: async () => {
      const res = await apiRequest("POST", "/api/ai/models", { provider: "openrouter_credits" });
      return res.json();
    },
    enabled: isAdmin && expanded,
    staleTime: 10 * 60_000,
  });

  useEffect(() => {
    if (data) {
      const next: Record<string, string> = {};
      for (const f of MODE_FIELDS) {
        next[f.key] = data.config.modelOverrides?.[f.key] || "";
      }
      setOverrides(next);
      setMarkupStr(String(data.effectiveMarkupMultiplier));
      setMaxRawStr(String(data.effectiveMaxSingleCallRawUsd));
      setDirty(false);
    }
  }, [data]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const parsedMarkup = Number(markupStr);
      const parsedMaxRaw = Number(maxRawStr);
      const res = await apiRequest("PUT", "/api/credits/admin/config", {
        modelOverrides: overrides,
        markupMultiplier: Number.isFinite(parsedMarkup) ? Math.max(1.35, Math.min(5.0, parsedMarkup)) : null,
        maxSingleCallRawUsd: Number.isFinite(parsedMaxRaw) ? Math.max(0.05, Math.min(5.0, parsedMaxRaw)) : null,
      });
      return res.json();
    },
    onSuccess: () => {
      setDirty(false);
      queryClient.invalidateQueries({ queryKey: ["/api/credits/admin/config"] });
      queryClient.invalidateQueries({ queryKey: ["/api/credits/status"] });
      toast({
        title: "Platform inference config saved",
        description: "Updated models and margin safeguards are live immediately (no restart needed).",
      });
    },
    onError: (err: any) => {
      toast({
        title: "Could not save admin config",
        description: err?.message || "Please verify values and try again.",
        variant: "destructive",
      });
    },
  });

  if (!isAdmin) return null;

  const parsedMarkup = Number(markupStr);
  const safeMarkup = Number.isFinite(parsedMarkup) ? Math.max(1.35, Math.min(5.0, parsedMarkup)) : 2.2;
  const smallestPackNetRatio = (5.0 - (5.0 * 0.029 + 0.3)) / 5.0; // $4.555 / $5.00 = 0.911
  const previewMarginPct = ((smallestPackNetRatio - 1 / safeMarkup) * 100).toFixed(1);

  return (
    <Card className="border-amber-500/35 bg-amber-500/5" data-testid="card-admin-credits-config">
      <CardHeader className="pb-3">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="w-full flex items-center justify-between gap-3 text-left"
          data-testid="btn-toggle-admin-credits-config"
        >
          <div className="space-y-1 min-w-0">
            <CardTitle className="text-sm sm:text-base flex items-center gap-2 flex-wrap">
              <Shield className="h-4 w-4 text-amber-500 shrink-0" />
              <span>Admin: Platform Models &amp; Profit-Margin Regulator</span>
              <Badge variant="outline" className="text-[10px] border-amber-500/40 text-amber-500">
                Live Override · No Restart
              </Badge>
            </CardTitle>
            <CardDescription className="text-xs">
              Swap default OpenRouter models for Socratic, Feynman, or Course Generation live and tune real-time margin protection.
            </CardDescription>
          </div>
          {expanded ? (
            <ChevronUp className="h-4 w-4 text-muted-foreground shrink-0" />
          ) : (
            <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" />
          )}
        </button>
      </CardHeader>

      {expanded && (
        <CardContent className="space-y-5 pt-0">
          {isLoading || !data ? (
            <div className="py-4 flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading live OpenRouter pricing and platform routing…
            </div>
          ) : (
            <>
              {/* Dynamic Margin & Circuit Breaker Controls */}
              <div className="rounded-lg border border-border/70 bg-background/80 p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-semibold flex items-center gap-1.5">
                    <TrendingUp className="h-3.5 w-3.5 text-emerald-500" />
                    Real-Time Margin &amp; Price-Spike Safeguards
                  </span>
                  <Badge variant="outline" className="text-[10px] border-emerald-500/40 text-emerald-600 dark:text-emerald-400">
                    Guaranteed Net Margin on $5 pack: ~{previewMarginPct}%
                  </Badge>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor="admin-markup-multiplier" className="text-xs">
                      Retail Markup Multiplier (min 1.35× · max 5.0×)
                    </Label>
                    <Input
                      id="admin-markup-multiplier"
                      type="number"
                      step="0.05"
                      min={1.35}
                      max={5.0}
                      value={markupStr}
                      onChange={(e) => {
                        setMarkupStr(e.target.value);
                        setDirty(true);
                      }}
                      className="h-8 text-xs font-mono"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Applied directly on top of OpenRouter&apos;s real-time billed <code>usage.cost</code> on every call. Break-even on $5 Stripe pack is 1.10×.
                    </p>
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="admin-max-raw-usd" className="text-xs">
                      Single-Call Raw Cost Circuit Breaker (USD)
                    </Label>
                    <Input
                      id="admin-max-raw-usd"
                      type="number"
                      step="0.05"
                      min={0.05}
                      max={5.0}
                      value={maxRawStr}
                      onChange={(e) => {
                        setMaxRawStr(e.target.value);
                        setDirty(true);
                      }}
                      className="h-8 text-xs font-mono"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Blocks any request BEFORE calling OpenRouter if live pricing × max_tokens exceeds this raw USD cap.
                    </p>
                  </div>
                </div>
              </div>

              {/* Per-Mode Default Platform Models */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-semibold">Platform Default Models (Leave blank to use env default)</span>
                  <span className="text-[11px] text-muted-foreground">
                    Live OpenRouter pricing auto-refreshes every 15 min
                  </span>
                </div>

                <div className="grid gap-3">
                  {MODE_FIELDS.map((field) => {
                    const envDefault = data.envDefaults[field.key] || "";
                    const pricing = data.livePricing[field.key];
                    const effectiveSlug = overrides[field.key]?.trim() || envDefault;
                    return (
                      <div
                        key={field.key}
                        className="rounded-lg border border-border/60 bg-background/70 p-3 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div>
                            <Label htmlFor={`admin-model-${field.key}`} className="text-xs font-semibold">
                              {field.label}
                            </Label>
                            <p className="text-[11px] text-muted-foreground">{field.hint}</p>
                          </div>
                          {pricing?.verified ? (
                            <Badge variant="secondary" className="text-[10px] font-mono">
                              Live: ${pricing.promptUsdPer1M}/${pricing.completionUsdPer1M} per 1M
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-[10px] text-amber-500 border-amber-500/40 gap-1">
                              <AlertTriangle className="h-2.5 w-2.5" />
                              High safety reserve floor
                            </Badge>
                          )}
                        </div>
                        <ModelCombobox
                          id={`admin-model-${field.key}`}
                          provider="openrouter_credits"
                          value={overrides[field.key] || ""}
                          onChange={(val) => {
                            setOverrides((prev) => ({ ...prev, [field.key]: val }));
                            setDirty(true);
                          }}
                          placeholder={`Env default: ${envDefault}`}
                          preloadedModels={openRouterModelsData?.models}
                          preloadedSource={openRouterModelsData?.source}
                          compact
                        />
                        {!overrides[field.key]?.trim() && (
                          <p className="text-[10px] text-muted-foreground">
                            Currently using env default: <code>{effectiveSlug}</code>
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Save / Reset Controls */}
              <div className="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-border/60">
                <div className="text-[11px] text-muted-foreground">
                  {data.config.updatedAt
                    ? `Last saved by ${data.config.updatedBy || "admin"} on ${new Date(data.config.updatedAt).toLocaleString()}`
                    : "Using .env / built-in defaults"}
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs gap-1"
                    onClick={() => {
                      const empty: Record<string, string> = {};
                      for (const f of MODE_FIELDS) empty[f.key] = "";
                      setOverrides(empty);
                      setMarkupStr("2.2");
                      setMaxRawStr("0.75");
                      setDirty(true);
                    }}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset to Defaults
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    className="h-8 text-xs gap-1"
                    disabled={!dirty || saveMutation.isPending}
                    onClick={() => saveMutation.mutate()}
                    data-testid="btn-save-admin-credits-config"
                  >
                    {saveMutation.isPending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                    Save Live Config
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      )}
    </Card>
  );
}
