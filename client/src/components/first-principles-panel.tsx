import { useQuery, useMutation } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  Atom,
  Sparkles,
  Loader2,
  ArrowUpRight,
  AlertTriangle,
  GitBranch,
  MessageSquare,
  Compass,
  CheckCircle2,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LessonMarkdown } from "@/components/lesson-markdown";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import type { CourseKnowledgeAidsResponse } from "@/components/course-index-dictionary";

interface FirstPrincipleAxiom {
  id: string;
  title: string;
  principle: string;
  governingEquation?: string;
  symbolGloss?: string;
  limitingCases?: string;
  generativeConsequences: string[];
  boundaryConditions: string[];
  unitId?: number;
  unitTitle?: string;
}

interface FirstPrinciplesSheet {
  summary: string;
  axioms: FirstPrincipleAxiom[];
  crossDomainInvariants: { domain: string; parallel: string }[];
  extractedEquations: { equation: string; unitId: number; unitTitle: string }[];
  source: "auto" | "ai";
  generatedByModel?: string;
  updatedAt: string;
}

interface FirstPrinciplesPanelProps {
  topicId: number;
  topicTitle: string;
  onJumpToUnit?: (unitId: number, anchorText?: string) => void;
  onPracticeWithTutor?: (prompt: string) => void;
}

export function FirstPrinciplesPanel({
  topicId,
  topicTitle,
  onJumpToUnit,
  onPracticeWithTutor,
}: FirstPrinciplesPanelProps) {
  const { toast } = useToast();

  const { data, isLoading } = useQuery<CourseKnowledgeAidsResponse>({
    queryKey: [`/api/learn/topics/${topicId}/aids`],
    staleTime: 30_000,
  });

  const distillMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/learn/topics/${topicId}/first-principles/generate`, {});
      return res.json() as Promise<{ sheet: FirstPrinciplesSheet; modelUsed?: string }>;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/learn/topics/${topicId}/aids`] });
      toast({
        title: "First-Principles Sheet distilled!",
        description: "Cached on this course so every learner can read it instantly for $0.",
      });
    },
    onError: (err: any) => {
      toast({
        title: "Could not distill First Principles",
        description: err?.message || "Top up Prepaid Credits or connect a BYOC/BYOS provider in Settings.",
        variant: "destructive",
      });
    },
  });

  if (isLoading) {
    return (
      <Card className="border-cyan-500/30 bg-cyan-500/5">
        <CardContent className="p-6 flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin text-cyan-400" />
          Extracting core axioms &amp; equations for {topicTitle}…
        </CardContent>
      </Card>
    );
  }

  const sheet: FirstPrinciplesSheet | undefined = data?.firstPrinciples;
  if (!sheet) return null;

  return (
    <div className="space-y-4" data-testid="panel-first-principles">
      {/* Header Banner */}
      <Card className="border-cyan-500/35 bg-gradient-to-br from-cyan-500/10 via-background to-indigo-500/5">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <Badge variant="outline" className="border-cyan-500/40 text-cyan-400 text-[10px] gap-1">
                  <Atom className="h-3 w-3" />
                  First Principles Mode · Axioms &amp; Invariants Only
                </Badge>
                <Badge variant="secondary" className="text-[10px]">
                  {sheet.source === "ai" ? "Distilled Axiom Sheet (Cached)" : "Instant Equation & Takeaway Spine"}
                </Badge>
              </div>
              <CardTitle className="text-base sm:text-lg">
                Irreducible Core of {topicTitle}
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed">
                {sheet.summary}
              </CardDescription>
            </div>
            <Button
              type="button"
              size="sm"
              variant={sheet.source === "ai" ? "outline" : "default"}
              className="h-8 text-xs gap-1.5 shrink-0"
              onClick={() => distillMutation.mutate()}
              disabled={distillMutation.isPending}
              data-testid="btn-distill-first-principles"
            >
              {distillMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {sheet.source === "ai" ? "Re-Distill Sheet" : "Distill AI First-Principles Sheet"}
            </Button>
          </div>
        </CardHeader>
      </Card>

      {/* Core Axioms Grid */}
      {sheet.axioms.length > 0 ? (
        <div className="grid gap-3 md:grid-cols-2">
          {sheet.axioms.map((axiom, idx) => (
            <Card
              key={axiom.id || idx}
              className="border-border/80 bg-card/70 flex flex-col justify-between"
              data-testid={`axiom-card-${idx}`}
            >
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="h-6 w-6 rounded-full bg-cyan-500/15 border border-cyan-500/40 text-cyan-400 text-xs font-bold flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                    <CardTitle className="text-sm leading-snug">{axiom.title}</CardTitle>
                  </div>
                  {axiom.unitId && onJumpToUnit && (
                    <button
                      type="button"
                      onClick={() => onJumpToUnit(axiom.unitId!, axiom.title)}
                      className="text-[10px] text-primary hover:underline inline-flex items-center gap-0.5 shrink-0"
                    >
                      Unit
                      <ArrowUpRight className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-xs flex-1 flex flex-col justify-between">
                <div className="space-y-2.5">
                  {/* The irreducible principle */}
                  <p className="text-foreground font-medium leading-relaxed">{axiom.principle}</p>

                  {/* Governing Equation + Symbol Gloss + Limiting Cases */}
                  {axiom.governingEquation && (
                    <div className="rounded-lg border border-cyan-500/25 bg-background/80 p-2.5 space-y-1.5">
                      <div className="overflow-x-auto">
                        <LessonMarkdown text={`$$\n${axiom.governingEquation}\n$$`} />
                      </div>
                      {axiom.symbolGloss && (
                        <p className="text-[11px] text-muted-foreground leading-snug">
                          <strong className="text-foreground/80">Symbols:</strong> {axiom.symbolGloss}
                        </p>
                      )}
                      {axiom.limitingCases && (
                        <p className="text-[11px] text-cyan-400/90 leading-snug">
                          <strong>Limiting cases:</strong> {axiom.limitingCases}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Generative Consequences */}
                  {axiom.generativeConsequences?.length > 0 && (
                    <div className="space-y-1">
                      <p className="text-[10px] uppercase tracking-wider font-semibold text-emerald-500 flex items-center gap-1">
                        <CheckCircle2 className="h-3 w-3" />
                        What Follows From This
                      </p>
                      <ul className="space-y-1 pl-3.5 list-disc text-[11px] text-muted-foreground">
                        {axiom.generativeConsequences.map((c, i) => (
                          <li key={i}>{c}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Boundary Conditions — Where It Breaks */}
                  {axiom.boundaryConditions?.length > 0 && (
                    <div className="space-y-1 rounded-md border border-amber-500/25 bg-amber-500/5 p-2">
                      <p className="text-[10px] uppercase tracking-wider font-semibold text-amber-400 flex items-center gap-1">
                        <AlertTriangle className="h-3 w-3" />
                        Where It Breaks (Boundary Conditions)
                      </p>
                      <ul className="space-y-1 pl-3.5 list-disc text-[11px] text-muted-foreground">
                        {axiom.boundaryConditions.map((b, i) => (
                          <li key={i}>{b}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                {/* Actions: Pressure-Test or Explore SOTA Frontier */}
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/50 flex-wrap">
                  {onPracticeWithTutor && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-[11px] gap-1 text-primary"
                      onClick={() =>
                        onPracticeWithTutor(
                          `Pressure-test my first-principles understanding of "${axiom.title}" in ${topicTitle}: ${axiom.principle}. Ask me a probing question about its limiting cases or where its assumptions break.`,
                        )
                      }
                    >
                      <MessageSquare className="h-3 w-3" />
                      Test Intuition
                    </Button>
                  )}
                  <Link href="/open-science/bottlenecks">
                    <span className="inline-flex items-center gap-1 text-[11px] text-amber-400 hover:underline cursor-pointer">
                      <Compass className="h-3 w-3" />
                      Frontier / Propose Hypothesis
                    </span>
                  </Link>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <Card className="border-border/70">
          <CardContent className="p-5 text-center space-y-2 text-xs text-muted-foreground">
            <p>No lessons generated yet in this course to extract equations from.</p>
            <p>Click <strong>Distill AI First-Principles Sheet</strong> above to synthesize the core axioms directly from the syllabus!</p>
          </CardContent>
        </Card>
      )}

      {/* Cross-Domain Structural Invariants */}
      {sheet.crossDomainInvariants?.length > 0 && (
        <Card className="border-purple-500/30 bg-purple-500/5">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <GitBranch className="h-4 w-4 text-purple-400" />
              Cross-Domain Structural Isomorphisms
            </CardTitle>
            <CardDescription className="text-xs">
              Distant fields governed by the exact same underlying mathematical or causal pattern.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2 sm:grid-cols-2">
            {sheet.crossDomainInvariants.map((inv, idx) => (
              <div key={idx} className="rounded-md border border-purple-500/20 bg-background/70 p-2.5 space-y-1">
                <Badge variant="outline" className="text-[10px] border-purple-500/40 text-purple-400">
                  {inv.domain}
                </Badge>
                <p className="text-xs text-muted-foreground leading-relaxed">{inv.parallel}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
