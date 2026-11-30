import { useState } from "react";
import { Link } from "wouter";
import { Helmet } from "react-helmet-async";
import {
  Sliders,
  LayoutGrid,
  Focus,
  Sparkles,
  ArrowLeft,
  Compass,
} from "lucide-react";
import { AppLayout } from "@/components/app-layout";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  FirstPrinciplesSandbox,
  SANDBOX_DOMAIN_META,
  type SandboxDomain,
} from "@/components/first-principles-sandbox";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";

const ALL_DOMAINS: SandboxDomain[] = [
  "optics_photonics",
  "silicon",
  "orbital_physics",
  "ai_systems",
  "finance_mba",
];

export function PlaygroundPage() {
  const { isAuthenticated } = useAuth();
  const [viewMode, setViewMode] = useState<"grid" | "focused">("grid");
  const [activeDomain, setActiveDomain] = useState<SandboxDomain>("optics_photonics");

  const content = (
    <div className="min-h-screen bg-background pb-24 md:pb-12 pt-16 md:pt-0">
      <Helmet>
        <title>Interactive Learning Playground — Synapse</title>
        <meta
          name="description"
          content="Play with live first-principles sliders across photonics, silicon PPA, orbital mechanics, AI roofline inference, and unit economics."
        />
      </Helmet>

      {/* Top Header */}
      <div className="sticky top-16 md:top-0 z-30 border-b border-border/60 bg-background/90 backdrop-blur px-4 md:px-8 py-3">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {!isAuthenticated && (
              <Link href="/">
                <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0">
                  <ArrowLeft className="h-4 w-4" />
                </Button>
              </Link>
            )}
            <div className="p-2 rounded-xl bg-cyan-500/15 border border-cyan-500/35 shrink-0">
              <Sliders className="h-4 w-4 text-cyan-400" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-base md:text-lg font-bold leading-tight truncate">
                  Interactive First-Principles Playground
                </h1>
                <Badge variant="outline" className="text-[10px] border-cyan-500/40 text-cyan-400">
                  Free · Live Sliders
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground hidden sm:block">
                Dynamic trade-off sandboxes across disciplines — play, stress-test scaling laws, and build quantitative intuition.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex items-center rounded-lg border border-border p-0.5 bg-muted/40">
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                className={cn(
                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors",
                  viewMode === "grid"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
                data-testid="playground-view-grid"
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span>All Labs ({ALL_DOMAINS.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("focused")}
                className={cn(
                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors",
                  viewMode === "focused"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
                data-testid="playground-view-focused"
              >
                <Focus className="h-3.5 w-3.5" />
                <span>Focused</span>
              </button>
            </div>

            <Link href="/explore">
              <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5 hidden sm:inline-flex">
                <Compass className="h-3.5 w-3.5" />
                <span>Browse Courses</span>
              </Button>
            </Link>
          </div>
        </div>
      </div>

      {/* Body */}
      <main className="max-w-6xl mx-auto px-4 md:px-8 pt-6 space-y-6">
        {/* Intro Strip */}
        <div className="rounded-xl border border-cyan-500/25 bg-gradient-to-br from-cyan-500/10 via-background to-amber-500/5 p-4 md:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-cyan-500 dark:text-cyan-400">
              <Sparkles className="h-3.5 w-3.5" />
              <span>Multi-Industry Sandbox Hub</span>
            </div>
            <p className="text-sm text-muted-foreground leading-relaxed">
              Inside a course, a sandbox only appears when it matches that subject. Here in the{" "}
              <strong className="text-foreground">Interactive Playground</strong>, you can explore every quantitative model freely — drag parameters to feel quadratic power laws, waveguide cutoffs, orbital Δv budgets, GPU memory rooflines, and cohort compounding first-hand.
            </p>
          </div>

          <div className="flex flex-wrap gap-1.5 shrink-0">
            {ALL_DOMAINS.map((d) => {
              const meta = SANDBOX_DOMAIN_META[d];
              const Icon = meta.icon;
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => {
                    setActiveDomain(d);
                    setViewMode("focused");
                  }}
                  className={cn(
                    "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs transition-colors",
                    viewMode === "focused" && activeDomain === d
                      ? "border-cyan-500/60 bg-cyan-500/15 text-foreground font-medium"
                      : "border-border/70 bg-background/70 text-muted-foreground hover:text-foreground hover:border-cyan-500/40",
                  )}
                  data-testid={`playground-quick-domain-${d}`}
                >
                  <Icon className={cn("h-3.5 w-3.5", meta.accentClass)} />
                  <span>{meta.shortLabel}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Sandboxes */}
        {viewMode === "focused" ? (
          <div className="space-y-4">
            <FirstPrinciplesSandbox
              mode="playground"
              lockedDomain={activeDomain}
              hideDomainTabs
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {ALL_DOMAINS.map((d) => (
              <div
                key={d}
                className={cn(d === "finance_mba" && "lg:col-span-2")}
              >
                <FirstPrinciplesSandbox
                  mode="playground"
                  lockedDomain={d}
                  hideDomainTabs
                />
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );

  if (!isAuthenticated) {
    return content;
  }

  return <AppLayout mobileTitle="Interactive Playground">{content}</AppLayout>;
}

export default PlaygroundPage;
