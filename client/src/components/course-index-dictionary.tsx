import { useState, useMemo, useEffect, useRef } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  BookMarked,
  ListTree,
  Search,
  X,
  Sparkles,
  Loader2,
  ArrowUpRight,
  Hash,
  Lightbulb,
  FlaskConical,
  GitBranch,
  AlertTriangle,
  CheckCircle2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { Link } from "wouter";
import { courseUrl } from "@shared/urls";

export interface TocSectionItem {
  id: string;
  label: string;
  kind: "heading" | "analogy" | "example" | "diagram" | "takeaways" | "roadblocks";
  anchorText: string;
}

export interface TocUnitEntry {
  unitId: number;
  unitIndex: number;
  difficulty: string;
  title: string;
  outline: string;
  hasContent: boolean;
  sections: TocSectionItem[];
  searchableText: string;
}

export interface SmartDictionaryEntry {
  term: string;
  symbol?: string;
  intuition: string;
  formalDefinition: string;
  unitIds: number[];
  unitTitles: string[];
  sectionHint?: string;
  crossDomainLinks?: { topicId: number; topicTitle: string }[];
  source: "auto" | "ai" | "user_lookup";
}

export interface CourseKnowledgeAidsResponse {
  topicId: number;
  topicTitle: string;
  toc: TocUnitEntry[];
  glossary: SmartDictionaryEntry[];
  firstPrinciples: any;
  hasAiGlossary: boolean;
  hasAiFirstPrinciples: boolean;
}

interface CourseIndexDictionaryProps {
  topicId: number;
  topicTitle: string;
  activeUnitId?: number;
  initialTab?: "toc" | "dictionary";
  initialQuery?: string;
  initialContextSnippet?: string;
  onJumpToUnit: (unitId: number, anchorText?: string) => void;
  onClose: () => void;
}

function extractMatchSnippet(text: string, query: string): string | null {
  const q = query.trim().toLowerCase();
  if (!q || !text) return null;
  const idx = text.toLowerCase().indexOf(q);
  if (idx === -1) return null;
  const start = Math.max(0, idx - 48);
  const end = Math.min(text.length, idx + q.length + 88);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < text.length ? "…" : "";
  return `${prefix}${text.slice(start, end).trim()}${suffix}`;
}

export function CourseIndexDictionary({
  topicId,
  topicTitle,
  activeUnitId,
  initialTab = "toc",
  initialQuery = "",
  initialContextSnippet,
  onJumpToUnit,
  onClose,
}: CourseIndexDictionaryProps) {
  const { toast } = useToast();
  const [tab, setTab] = useState<"toc" | "dictionary">(initialTab);
  const [query, setQuery] = useState(initialQuery);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (initialQuery) setQuery(initialQuery);
  }, [initialQuery]);

  useEffect(() => {
    const t = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(t);
  }, []);

  const { data, isLoading } = useQuery<CourseKnowledgeAidsResponse>({
    queryKey: [`/api/learn/topics/${topicId}/aids`],
    staleTime: 30_000,
  });

  const enrichGlossaryMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/learn/topics/${topicId}/glossary/generate`, {});
      return res.json();
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: [`/api/learn/topics/${topicId}/aids`] });
      toast({
        title: "Smart Dictionary enriched",
        description: `Cached ${res.glossary?.length || 0} course-scoped definitions (free to read forever).`,
      });
    },
    onError: (err: any) => {
      toast({
        title: "Could not enrich dictionary",
        description: err?.message || "Top up Prepaid Credits or connect a BYOC/BYOS provider in Settings.",
        variant: "destructive",
      });
    },
  });

  const lookupTermMutation = useMutation({
    mutationFn: async (termToDefine: string) => {
      const res = await apiRequest("POST", `/api/learn/topics/${topicId}/glossary/lookup`, {
        term: termToDefine,
        contextSnippet: initialContextSnippet,
      });
      return res.json() as Promise<{ entry: SmartDictionaryEntry; fromCache: boolean }>;
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: [`/api/learn/topics/${topicId}/aids`] });
      toast({
        title: res.fromCache ? "Loaded from Smart Dictionary" : "Defined & saved to course glossary",
        description: `"${res.entry.term}" is now searchable for everyone in this course.`,
      });
    },
    onError: (err: any) => {
      toast({
        title: "Could not define term",
        description: err?.message || "Top up Prepaid Credits or connect a BYOC/BYOS provider in Settings.",
        variant: "destructive",
      });
    },
  });

  const toc = data?.toc || [];
  const glossary = data?.glossary || [];
  const trimmedQ = query.trim().toLowerCase();

  const filteredToc = useMemo(() => {
    if (!trimmedQ) return toc;
    return toc.filter(
      (u) =>
        u.title.toLowerCase().includes(trimmedQ) ||
        u.outline.toLowerCase().includes(trimmedQ) ||
        u.searchableText.toLowerCase().includes(trimmedQ) ||
        u.sections.some((s) => s.label.toLowerCase().includes(trimmedQ)),
    );
  }, [toc, trimmedQ]);

  const filteredGlossary = useMemo(() => {
    if (!trimmedQ) return glossary;
    return glossary.filter(
      (g) =>
        g.term.toLowerCase().includes(trimmedQ) ||
        (g.symbol && g.symbol.toLowerCase().includes(trimmedQ)) ||
        g.intuition.toLowerCase().includes(trimmedQ) ||
        g.formalDefinition.toLowerCase().includes(trimmedQ),
    );
  }, [glossary, trimmedQ]);

  const exactGlossaryMatch = useMemo(() => {
    if (!trimmedQ) return true;
    return glossary.some((g) => g.term.toLowerCase() === trimmedQ);
  }, [glossary, trimmedQ]);

  const sectionIcon = (kind: TocSectionItem["kind"]) => {
    switch (kind) {
      case "analogy":
        return <Lightbulb className="h-3 w-3 text-amber-400 shrink-0" />;
      case "example":
        return <FlaskConical className="h-3 w-3 text-cyan-400 shrink-0" />;
      case "diagram":
        return <GitBranch className="h-3 w-3 text-purple-400 shrink-0" />;
      case "roadblocks":
        return <AlertTriangle className="h-3 w-3 text-amber-500 shrink-0" />;
      case "takeaways":
        return <CheckCircle2 className="h-3 w-3 text-emerald-400 shrink-0" />;
      default:
        return <Hash className="h-3 w-3 text-muted-foreground shrink-0" />;
    }
  };

  return (
    <motion.div
      initial={{ x: "100%", opacity: 0.7 }}
      animate={{ x: 0, opacity: 1 }}
      exit={{ x: "100%", opacity: 0.7 }}
      transition={{ type: "spring", damping: 28, stiffness: 280 }}
      className="fixed inset-y-0 right-0 z-50 w-full sm:w-[440px] max-w-[100vw] bg-background/95 backdrop-blur-xl border-l border-border shadow-2xl flex flex-col"
      data-testid="drawer-course-index-dictionary"
    >
      {/* Header */}
      <div className="p-4 border-b border-border/70 space-y-3 shrink-0">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <BookMarked className="h-4 w-4 text-primary shrink-0" />
              <h3 className="font-semibold text-sm truncate">Course TOC &amp; Smart Dictionary</h3>
              <Badge variant="outline" className="text-[10px] hidden sm:inline-flex">
                ⌘K
              </Badge>
            </div>
            <p className="text-[11px] text-muted-foreground truncate mt-0.5">{topicTitle}</p>
          </div>
          <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" onClick={onClose} aria-label="Close">
            <X className="h-4 w-4" />
          </Button>
        </div>

        {/* Unified Instant Search */}
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
          <Input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search any term, equation, or section across the course…"
            className="pl-9 pr-8 h-9 text-xs"
            data-testid="input-course-index-search"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              aria-label="Clear search"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v as "toc" | "dictionary")}
        className="flex-1 flex flex-col min-h-0"
      >
        <div className="px-4 pt-2.5 shrink-0">
          <TabsList className="grid w-full grid-cols-2 h-8">
            <TabsTrigger value="toc" className="text-xs gap-1.5" data-testid="tab-course-toc">
              <ListTree className="h-3.5 w-3.5" />
              Contents ({filteredToc.length})
            </TabsTrigger>
            <TabsTrigger value="dictionary" className="text-xs gap-1.5" data-testid="tab-smart-dictionary">
              <BookMarked className="h-3.5 w-3.5" />
              Dictionary ({filteredGlossary.length})
            </TabsTrigger>
          </TabsList>
        </div>

        {/* TAB 1: SEARCHABLE TABLE OF CONTENTS */}
        <TabsContent value="toc" className="flex-1 overflow-y-auto px-4 py-3 space-y-2.5 mt-0">
          {isLoading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Indexing course sections…
            </div>
          ) : filteredToc.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <p className="text-xs text-muted-foreground">
                No sections matched “{query}”.
              </p>
              {query.trim().length >= 2 && (
                <Button
                  size="sm"
                  variant="outline"
                  className="text-xs gap-1.5"
                  onClick={() => {
                    setTab("dictionary");
                    lookupTermMutation.mutate(query.trim());
                  }}
                  disabled={lookupTermMutation.isPending}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Define “{query.trim()}” in Smart Dictionary
                </Button>
              )}
            </div>
          ) : (
            filteredToc.map((u) => {
              const isActive = activeUnitId === u.unitId;
              const snippet = trimmedQ ? extractMatchSnippet(u.searchableText, query) : null;
              return (
                <div
                  key={u.unitId}
                  className={cn(
                    "rounded-lg border p-2.5 space-y-1.5 transition-colors",
                    isActive
                      ? "border-primary/60 bg-primary/10"
                      : "border-border/70 bg-card/50 hover:border-primary/35",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onJumpToUnit(u.unitId, trimmedQ || undefined);
                      onClose();
                    }}
                    className="w-full text-left flex items-start justify-between gap-2 group"
                    data-testid={`toc-jump-unit-${u.unitId}`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <Badge variant="outline" className="text-[9px] capitalize px-1.5 py-0">
                          {u.difficulty}
                        </Badge>
                        {!u.hasContent && (
                          <span className="text-[10px] text-muted-foreground">outline only</span>
                        )}
                      </div>
                      <p className="text-xs font-semibold text-foreground group-hover:text-primary transition-colors mt-0.5 leading-snug">
                        {u.title}
                      </p>
                    </div>
                    <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary shrink-0 mt-0.5" />
                  </button>

                  {snippet && (
                    <p className="text-[11px] text-muted-foreground bg-muted/40 rounded px-2 py-1 leading-snug">
                      {snippet}
                    </p>
                  )}

                  {u.sections.length > 0 && (
                    <div className="pl-2 border-l border-border/60 space-y-0.5 pt-0.5">
                      {u.sections.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => {
                            onJumpToUnit(u.unitId, s.anchorText);
                            onClose();
                          }}
                          className="w-full text-left flex items-center gap-1.5 px-1.5 py-1 rounded text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
                        >
                          {sectionIcon(s.kind)}
                          <span className="truncate">{s.label}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </TabsContent>

        {/* TAB 2: DYNAMIC SMART DICTIONARY */}
        <TabsContent value="dictionary" className="flex-1 overflow-y-auto px-4 py-3 space-y-3 mt-0">
          {/* Enrich / Custom Define Action Bar */}
          <div className="flex items-center justify-between gap-2 flex-wrap rounded-lg border border-border/70 bg-muted/25 p-2.5">
            <span className="text-[11px] text-muted-foreground">
              {data?.hasAiGlossary
                ? "Course-scoped glossary cached ($0 to read)"
                : "Auto-indexed terms · Enrich once to cache full domain glossary"}
            </span>
            <Button
              type="button"
              size="sm"
              variant={data?.hasAiGlossary ? "outline" : "default"}
              className="h-7 text-[11px] gap-1"
              onClick={() => enrichGlossaryMutation.mutate()}
              disabled={enrichGlossaryMutation.isPending}
              data-testid="btn-enrich-smart-dictionary"
            >
              {enrichGlossaryMutation.isPending ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Sparkles className="h-3 w-3" />
              )}
              {data?.hasAiGlossary ? "Refresh Glossary" : "Build Full Glossary"}
            </Button>
          </div>

          {/* On-demand Define button when query doesn't match an exact entry */}
          {query.trim().length >= 2 && !exactGlossaryMatch && (
            <div className="rounded-lg border border-dashed border-primary/50 bg-primary/5 p-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-medium truncate">Define “{query.trim()}” in {topicTitle}</p>
                <p className="text-[11px] text-muted-foreground">
                  Generates a course-scoped definition and caches it in the Smart Dictionary.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                className="h-8 text-xs shrink-0 gap-1"
                onClick={() => lookupTermMutation.mutate(query.trim())}
                disabled={lookupTermMutation.isPending}
                data-testid="btn-define-custom-term"
              >
                {lookupTermMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                Define
              </Button>
            </div>
          )}

          {isLoading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading Smart Dictionary…
            </div>
          ) : filteredGlossary.length === 0 ? (
            <div className="py-8 text-center text-xs text-muted-foreground space-y-2">
              <p>No glossary entries yet for “{query || topicTitle}”.</p>
              <p className="text-[11px]">
                Click <strong>Build Full Glossary</strong> above or type any word to define it in context.
              </p>
            </div>
          ) : (
            filteredGlossary.map((entry) => (
              <div
                key={entry.term}
                className="rounded-lg border border-border/70 bg-card/60 p-3 space-y-1.5"
                data-testid={`glossary-entry-${entry.term.toLowerCase().replace(/\s+/g, "-")}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-semibold text-xs text-foreground">{entry.term}</span>
                    {entry.symbol && (
                      <Badge variant="secondary" className="text-[10px] font-mono px-1.5 py-0">
                        {entry.symbol}
                      </Badge>
                    )}
                  </div>
                  <Badge variant="outline" className="text-[9px] shrink-0">
                    {entry.source === "ai" ? "Curated" : entry.source === "user_lookup" ? "Defined" : "Indexed"}
                  </Badge>
                </div>

                <p className="text-xs text-foreground/90 leading-relaxed">{entry.intuition}</p>
                {entry.formalDefinition && entry.formalDefinition !== entry.intuition && (
                  <p className="text-[11px] text-muted-foreground leading-relaxed border-l-2 border-primary/30 pl-2">
                    {entry.formalDefinition}
                  </p>
                )}

                {/* Jump straight to unit(s) discussing this term */}
                {entry.unitIds.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1 pt-1">
                    <span className="text-[10px] text-muted-foreground">Jump to:</span>
                    {entry.unitIds.map((uid, idx) => (
                      <button
                        key={uid}
                        type="button"
                        onClick={() => {
                          onJumpToUnit(uid, entry.term);
                          onClose();
                        }}
                        className="inline-flex items-center gap-1 rounded-full border border-primary/35 bg-primary/10 px-2 py-0.5 text-[10px] text-primary hover:bg-primary/20 transition-colors max-w-[200px]"
                      >
                        <span className="truncate">{entry.unitTitles[idx] || `Unit ${idx + 1}`}</span>
                        <ArrowUpRight className="h-2.5 w-2.5 shrink-0" />
                      </button>
                    ))}
                  </div>
                )}

                {/* Cross-domain links to other courses sharing this term */}
                {entry.crossDomainLinks && entry.crossDomainLinks.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1 pt-0.5">
                    <span className="text-[10px] text-muted-foreground">Cross-domain:</span>
                    {entry.crossDomainLinks.map((cl) => (
                      <Link
                        key={cl.topicId}
                        href={courseUrl(cl.topicId, cl.topicTitle)}
                        className="inline-flex items-center gap-1 rounded-full border border-purple-500/35 bg-purple-500/10 px-2 py-0.5 text-[10px] text-purple-400 hover:bg-purple-500/20"
                      >
                        <GitBranch className="h-2.5 w-2.5 shrink-0" />
                        <span className="truncate max-w-[160px]">{cl.topicTitle}</span>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </TabsContent>
      </Tabs>
    </motion.div>
  );
}
