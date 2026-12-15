import { useState, useEffect, useMemo, useCallback } from "react";
import { Check, ChevronsUpDown, Loader2, RefreshCw, Search, ShieldCheck, Sparkles, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";

export interface ModelOption {
  id: string;
  label?: string;
  detail?: string;
  verified?: boolean;
}

export interface ModelComboboxCredentials {
  huggingFaceToken?: string;
  ollamaUrl?: string;
  lmStudioUrl?: string;
  customOpenaiUrl?: string;
  customOpenaiKey?: string;
  openRouterKey?: string;
  xaiKey?: string;
  geminiKey?: string;
  anthropicKey?: string;
}

interface ModelComboboxProps {
  id?: string;
  provider: string;
  value: string;
  onChange: (modelId: string) => void;
  placeholder?: string;
  credentials?: ModelComboboxCredentials;
  /** Optional pre-loaded model list (e.g. shared OpenRouter catalog across multiple admin rows) */
  preloadedModels?: ModelOption[];
  preloadedSource?: "live" | "curated";
  className?: string;
  compact?: boolean;
  "data-testid"?: string;
}

export function ModelCombobox({
  id,
  provider,
  value,
  onChange,
  placeholder,
  credentials,
  preloadedModels,
  preloadedSource,
  className,
  compact = false,
  "data-testid": testId,
}: ModelComboboxProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [models, setModels] = useState<ModelOption[]>(preloadedModels || []);
  const [source, setSource] = useState<"live" | "curated">(preloadedSource || "curated");
  const [note, setNote] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [loadedForProvider, setLoadedForProvider] = useState<string | null>(
    preloadedModels ? provider : null,
  );

  useEffect(() => {
    if (preloadedModels && preloadedModels.length > 0) {
      setModels(preloadedModels);
      setSource(preloadedSource || "live");
      setLoadedForProvider(provider);
    }
  }, [preloadedModels, preloadedSource, provider]);

  // Reset cached models when switching provider
  useEffect(() => {
    if (!preloadedModels && loadedForProvider && loadedForProvider !== provider) {
      setModels([]);
      setLoadedForProvider(null);
      setNote(undefined);
    }
  }, [provider, loadedForProvider, preloadedModels]);

  const fetchModels = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest("POST", "/api/ai/models", {
        provider,
        ...(credentials || {}),
      });
      const data = (await res.json()) as {
        models: ModelOption[];
        source: "live" | "curated";
        note?: string;
      };
      setModels(Array.isArray(data.models) ? data.models : []);
      setSource(data.source || "curated");
      setNote(data.note);
      setLoadedForProvider(provider);
    } catch {
      // Keep existing list on transient error
    } finally {
      setLoading(false);
    }
  }, [provider, credentials]);

  useEffect(() => {
    if (open && loadedForProvider !== provider && !loading) {
      void fetchModels();
    }
  }, [open, loadedForProvider, provider, loading, fetchModels]);

  const filteredModels = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return models.slice(0, 80);
    return models
      .filter(
        (m) =>
          m.id.toLowerCase().includes(q) ||
          (m.label && m.label.toLowerCase().includes(q)) ||
          (m.detail && m.detail.toLowerCase().includes(q)),
      )
      .slice(0, 80);
  }, [models, search]);

  const trimmedValue = value.trim();
  const matchedOption = useMemo(
    () => (trimmedValue ? models.find((m) => m.id === trimmedValue) : undefined),
    [models, trimmedValue],
  );
  const exactSearchMatch = useMemo(() => {
    const q = search.trim();
    if (!q) return true;
    return models.some((m) => m.id.toLowerCase() === q.toLowerCase());
  }, [models, search]);

  const selectModel = (modelId: string) => {
    onChange(modelId);
    setOpen(false);
    setSearch("");
  };

  return (
    <div className={cn("space-y-1.5", className)}>
      <div className="flex items-center gap-1.5">
        <div className="relative flex-1 min-w-0">
          <Input
            id={id}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder || "Type any model ID or browse…"}
            className={cn(compact ? "h-8 text-xs pr-7" : "h-9 text-sm pr-7", "font-mono")}
            data-testid={testId}
          />
          {trimmedValue && (
            <button
              type="button"
              onClick={() => onChange("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              aria-label="Clear model override"
              title="Reset to default model"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className={cn(compact ? "h-8 px-2.5 text-xs" : "h-9 px-3 text-xs", "shrink-0 gap-1.5")}
              data-testid={testId ? `${testId}-browse` : undefined}
            >
              {loading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Search className="h-3.5 w-3.5" />
              )}
              <span>Models</span>
              <ChevronsUpDown className="h-3 w-3 opacity-60" />
            </Button>
          </PopoverTrigger>

          <PopoverContent align="end" className="w-[340px] sm:w-[400px] p-0" sideOffset={6}>
            <div className="p-2.5 border-b border-border/70 space-y-2">
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search models or type custom ID…"
                    className="h-8 pl-8 text-xs"
                    autoFocus
                  />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 shrink-0"
                  onClick={() => void fetchModels()}
                  disabled={loading}
                  title="Refresh models from provider"
                >
                  <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
                </Button>
              </div>
              <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                <span className="truncate">
                  {loading
                    ? "Checking provider models…"
                    : note || (source === "live" ? `${models.length} verified models` : "Curated suggestions")}
                </span>
                <Badge
                  variant="outline"
                  className={cn(
                    "text-[9px] px-1.5 py-0 shrink-0",
                    source === "live"
                      ? "border-emerald-500/40 text-emerald-500"
                      : "border-border text-muted-foreground",
                  )}
                >
                  {source === "live" ? "Live" : "Curated"}
                </Badge>
              </div>
            </div>

            <div className="max-h-72 overflow-y-auto p-1.5 space-y-0.5">
              {/* Manual custom model entry option when typed text isn't an exact match */}
              {search.trim().length > 0 && !exactSearchMatch && (
                <button
                  type="button"
                  onClick={() => selectModel(search.trim())}
                  className="w-full text-left px-2.5 py-2 rounded-md text-xs hover:bg-primary/10 border border-dashed border-primary/40 flex items-center justify-between gap-2 mb-1"
                >
                  <span className="truncate">
                    <span className="text-muted-foreground">Use custom ID: </span>
                    <code className="font-semibold text-foreground">{search.trim()}</code>
                  </span>
                  <Sparkles className="h-3.5 w-3.5 text-primary shrink-0" />
                </button>
              )}

              {loading && models.length === 0 ? (
                <div className="py-6 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Loading models…
                </div>
              ) : filteredModels.length === 0 ? (
                <div className="py-5 px-3 text-center text-xs text-muted-foreground">
                  No preset match for “{search}”. Click above to use it as a custom model ID.
                </div>
              ) : (
                filteredModels.map((m) => {
                  const isSelected = trimmedValue === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => selectModel(m.id)}
                      className={cn(
                        "w-full text-left px-2.5 py-2 rounded-md transition-colors flex items-start justify-between gap-2",
                        isSelected ? "bg-primary/15 text-foreground" : "hover:bg-muted/60",
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-xs font-medium truncate">{m.id}</span>
                          {m.verified && (
                            <ShieldCheck className="h-3 w-3 text-emerald-500 shrink-0" />
                          )}
                        </div>
                        {(m.label || m.detail) && (
                          <div className="text-[10px] text-muted-foreground truncate mt-0.5">
                            {m.label && m.label !== m.id ? `${m.label}${m.detail ? " · " : ""}` : ""}
                            {m.detail || ""}
                          </div>
                        )}
                      </div>
                      {isSelected && <Check className="h-3.5 w-3.5 text-primary shrink-0 mt-0.5" />}
                    </button>
                  );
                })
              )}
            </div>
          </PopoverContent>
        </Popover>
      </div>

      {/* Inline validation indicator when user has entered/chosen a model */}
      {trimmedValue && (
        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          {matchedOption ? (
            <>
              <ShieldCheck className="h-3 w-3 text-emerald-500 shrink-0" />
              <span className="text-emerald-600 dark:text-emerald-400">
                {matchedOption.verified ? "Verified provider model" : "Recommended preset"}
              </span>
              {matchedOption.detail && <span className="truncate">· {matchedOption.detail}</span>}
            </>
          ) : (
            <span>Custom model ID — will be sent directly to {provider}</span>
          )}
        </div>
      )}
    </div>
  );
}
