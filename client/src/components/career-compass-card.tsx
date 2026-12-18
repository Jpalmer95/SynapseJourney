import { useState, useEffect, useRef } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { courseUrl } from "@shared/urls";
import {
  Compass,
  Sparkles,
  Rocket,
  Briefcase,
  Upload,
  FileText,
  X,
  Plus,
  Loader2,
  TrendingUp,
  Atom,
  ChevronDown,
  ChevronUp,
  Target,
  Check,
  MessageSquare,
  Trash2,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { AiChat } from "@/components/ai-chat";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

interface RoleRecommendation {
  id: string;
  title: string;
  industry: string;
  horizon: "now" | "emerging" | "frontier";
  matchScore: number;
  whyUnexpectedFit: string;
  foreverKnowledgeCore: string[];
  accelerationSignal: string;
  skillGapsToClose: string[];
  jitSprintPrompt: string;
  roadmapTargetGoal: string;
}

interface CareerRecommendationsPayload {
  headline: string;
  trajectorySummary: string;
  recommendations: RoleRecommendation[];
  source: "ai" | "deterministic";
  generatedByModel?: string;
  generatedAt: string;
}

interface CareerProfileResponse {
  profile: {
    interests: string[];
    curiositiesText: string;
    targetHorizons: string[];
    resumeFilename: string | null;
    resumeText: string;
    hasResume: boolean;
    recommendations: CareerRecommendationsPayload | null;
    updatedAt: string | null;
  };
  horizonOptions: { id: string; label: string }[];
}

const SUGGESTED_INTERESTS = [
  "AI & Agents",
  "Space & Orbital Systems",
  "Robotics & Control",
  "Photonics & Silicon",
  "Energy & Grid",
  "Biotech & Longevity",
  "Physics & First Principles",
  "Systems Architecture",
  "Venture & Strategy",
  "Audio / DSP / Music",
  "3D Graphics & Simulation",
];

interface CareerCompassCardProps {
  onSelectRoadmapGoal?: (goal: string, trackType: "role_career" | "industry_frontier") => void;
}

export function CareerCompassCard({ onSelectRoadmapGoal }: CareerCompassCardProps) {
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const [showProfileEditor, setShowProfileEditor] = useState(false);
  const [interests, setInterests] = useState<string[]>([]);
  const [interestInput, setInterestInput] = useState("");
  const [curiositiesText, setCuriositiesText] = useState("");
  const [targetHorizons, setTargetHorizons] = useState<string[]>(["near_term_paid", "emerging_hybrid"]);
  const [resumeFilename, setResumeFilename] = useState<string | null>(null);
  const [resumeText, setResumeText] = useState("");
  const [horizonFilter, setHorizonFilter] = useState<"all" | "now" | "emerging" | "frontier">("all");
  const [launchingJitId, setLaunchingJitId] = useState<string | null>(null);
  const [showMentorChat, setShowMentorChat] = useState(false);
  const [mentorRoleFocus, setMentorRoleFocus] = useState<string | undefined>(undefined);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { data, isLoading } = useQuery<CareerProfileResponse>({
    queryKey: ["/api/learn/career-profile"],
    retry: false,
  });

  useEffect(() => {
    if (data?.profile) {
      setInterests(data.profile.interests || []);
      setCuriositiesText(data.profile.curiositiesText || "");
      setTargetHorizons(
        data.profile.targetHorizons?.length
          ? data.profile.targetHorizons
          : ["near_term_paid", "emerging_hybrid"],
      );
      setResumeFilename(data.profile.resumeFilename || null);
      setResumeText(data.profile.resumeText || "");
      if (!data.profile.recommendations) {
        setShowProfileEditor(true);
      }
    }
  }, [data?.profile]);

  const saveProfileMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("PUT", "/api/learn/career-profile", {
        interests,
        curiositiesText,
        targetHorizons,
        resumeFilename,
        resumeText,
      });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/learn/career-profile"] });
      toast({ title: "Career & curiosity profile saved" });
    },
    onError: (err: any) => {
      toast({
        title: "Could not save profile",
        description: err?.message || "Please sign in first.",
        variant: "destructive",
      });
    },
  });

  const deleteResumeMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("PUT", "/api/learn/career-profile", {
        resumeFilename: null,
        resumeText: "",
      });
      return res.json();
    },
    onSuccess: () => {
      setResumeFilename(null);
      setResumeText("");
      queryClient.invalidateQueries({ queryKey: ["/api/learn/career-profile"] });
      toast({ title: "Resume removed", description: "Your stored resume text has been deleted from your account." });
    },
    onError: (err: any) => {
      toast({
        title: "Could not remove resume",
        description: err?.message || "Please try again.",
        variant: "destructive",
      });
    },
  });

  const recommendMutation = useMutation({
    mutationFn: async () => {
      // Persist latest edits first so recommendations use the freshest context
      await apiRequest("PUT", "/api/learn/career-profile", {
        interests,
        curiositiesText,
        targetHorizons,
        resumeFilename,
        resumeText,
      });
      const res = await apiRequest("POST", "/api/learn/career-recommendations", {});
      return res.json() as Promise<{ recommendations: CareerRecommendationsPayload }>;
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["/api/learn/career-profile"] });
      setShowProfileEditor(false);
      toast({
        title: "Trajectory map updated!",
        description:
          res.recommendations.source === "ai"
            ? `Synthesized ${res.recommendations.recommendations.length} personalized role & frontier trajectories.`
            : "Generated baseline trajectories from your profile. Connect BYOC or Prepaid Credits for deeper AI synthesis.",
      });
    },
    onError: (err: any) => {
      toast({
        title: "Could not generate recommendations",
        description: err?.message || "Please sign in and try again.",
        variant: "destructive",
      });
    },
  });

  const launchJitForRole = async (rec: RoleRecommendation) => {
    setLaunchingJitId(rec.id);
    try {
      const res = await apiRequest("POST", "/api/learn/goal", {
        goalText: rec.jitSprintPrompt,
        topicTitle: `Role Sprint: ${rec.title}`.slice(0, 110),
        courseLength: "quick",
        rolePrepMode: "interview",
        jobDescription: `Target Role: ${rec.title} (${rec.industry})\nForever Knowledge Core: ${rec.foreverKnowledgeCore.join(", ")}\nSkill Gaps to Close: ${rec.skillGapsToClose.join(", ")}\nIndustry Context: ${rec.accelerationSignal}`,
      });
      const payload = await res.json();
      queryClient.invalidateQueries({ queryKey: ["/api/learn/my-courses"] });
      queryClient.invalidateQueries({ queryKey: ["/api/learn/goals"] });
      toast({
        title: "JIT Role Sprint created!",
        description: `Opening ${payload.topic?.title || rec.title}`,
      });
      if (payload.topic?.id) {
        setLocation(courseUrl(payload.topic.id, payload.topic.title));
      }
    } catch (err: any) {
      toast({
        title: "Could not launch JIT Sprint",
        description: err?.message || "Top up Prepaid Credits or connect a BYOC/BYOS provider in Settings.",
        variant: "destructive",
      });
    } finally {
      setLaunchingJitId(null);
    }
  };

  const addInterest = (raw: string) => {
    const clean = raw.trim();
    if (clean.length < 2 || interests.some((i) => i.toLowerCase() === clean.toLowerCase()) || interests.length >= 24) {
      return;
    }
    setInterests((prev) => [...prev, clean]);
    setInterestInput("");
  };

  const toggleHorizon = (id: string) => {
    setTargetHorizons((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleResumeFile = async (file: File) => {
    if (file.size > 2 * 1024 * 1024) {
      toast({ title: "File too large", description: "Please upload a text/markdown resume under 2MB or paste the text below.", variant: "destructive" });
      return;
    }
    try {
      const text = await file.text();
      // Guard against binary PDFs/DOCX that produce garbled bytes: tell user cleanly to paste text if binary
      const nonPrintableRatio = (text.match(/[\x00-\x08\x0E-\x1F]/g) || []).length / Math.max(1, text.length);
      if (nonPrintableRatio > 0.05) {
        toast({
          title: "Paste text for PDF/DOCX",
          description: "For best accuracy on PDF/Word resumes, copy & paste your resume text into the box below (plain .txt / .md files import automatically).",
        });
        return;
      }
      setResumeFilename(file.name);
      setResumeText(text.slice(0, 25000));
      toast({ title: "Resume loaded", description: `${file.name} (${text.length.toLocaleString()} chars) — click Discover to synthesize.` });
    } catch {
      toast({ title: "Could not read file", description: "Try pasting your resume text directly.", variant: "destructive" });
    }
  };

  if (isLoading || !data) return null;

  const recsPayload = data.profile.recommendations;
  const allRecs = recsPayload?.recommendations || [];
  const visibleRecs =
    horizonFilter === "all" ? allRecs : allRecs.filter((r) => r.horizon === horizonFilter);

  const horizonBadgeStyle = (h: RoleRecommendation["horizon"]) => {
    if (h === "now") return "border-emerald-500/40 bg-emerald-500/10 text-emerald-500";
    if (h === "emerging") return "border-cyan-500/40 bg-cyan-500/10 text-cyan-400";
    return "border-purple-500/40 bg-purple-500/10 text-purple-400";
  };

  const horizonLabel = (h: RoleRecommendation["horizon"]) => {
    if (h === "now") return "Paying Now (1–6 mo)";
    if (h === "emerging") return "Emerging (1–3 yr)";
    return "Frontier (3–10 yr)";
  };

  return (
    <Card
      className="mb-8 border-purple-500/30 bg-gradient-to-br from-purple-500/10 via-background to-emerald-500/5"
      data-testid="card-career-compass"
    >
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <Badge variant="outline" className="border-purple-500/40 text-purple-400 text-xs gap-1">
                <Compass className="h-3 w-3" />
                Career &amp; Frontier Trajectory Compass
              </Badge>
              <Badge variant="secondary" className="text-[10px]">
                Forever Knowledge × Accelerating Markets
              </Badge>
            </div>
            <CardTitle className="text-lg">
              Discover roles, industries &amp; frontiers you didn&apos;t know existed
            </CardTitle>
            <CardDescription className="text-xs leading-relaxed">
              Combines your evolving 3D Knowledge Web, passions, curiosities, and optional resume to surface paying roles today, emerging hybrid roles, and frontier trajectories (AI, space, robotics, biotech, energy) — anchored in timeless first-principles foundations.
            </CardDescription>
          </div>
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 text-xs gap-1.5 border-purple-500/40 text-purple-400 hover:bg-purple-500/10"
              onClick={() => {
                setMentorRoleFocus(undefined);
                setShowMentorChat(true);
              }}
              data-testid="btn-open-trajectory-mentor"
            >
              <MessageSquare className="h-3.5 w-3.5" />
              Trajectory Mentor
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 text-xs gap-1"
              onClick={() => setShowProfileEditor((v) => !v)}
              data-testid="btn-toggle-career-profile-editor"
            >
              {showProfileEditor ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              {showProfileEditor ? "Hide Profile Context" : "Edit Passions / Resume"}
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-8 text-xs gap-1.5"
              onClick={() => recommendMutation.mutate()}
              disabled={recommendMutation.isPending}
              data-testid="btn-discover-roles"
            >
              {recommendMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {recsPayload ? "Refresh Trajectories" : "Discover My Trajectories"}
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-5">
        {/* Editable Meta-Context: Passions, Curiosities, Horizons, Optional Resume */}
        {showProfileEditor && (
          <div className="rounded-xl border border-border/70 bg-background/80 p-4 space-y-4">
            {/* Passions & Interests */}
            <div className="space-y-2">
              <Label className="text-xs font-semibold">Passions, Interests &amp; Curiosities</Label>
              {interests.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {interests.map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex items-center gap-1 rounded-full border border-purple-500/40 bg-purple-500/10 px-2.5 py-0.5 text-xs"
                    >
                      {tag}
                      <button
                        type="button"
                        onClick={() => setInterests(interests.filter((x) => x !== tag))}
                        aria-label={`Remove ${tag}`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <div className="flex gap-2">
                <Input
                  value={interestInput}
                  onChange={(e) => setInterestInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addInterest(interestInput);
                    }
                  }}
                  placeholder="Add an interest (e.g. orbital propulsion, audio DSP, longevity, game worlds)…"
                  className="h-8 text-xs"
                  data-testid="input-career-interest"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs shrink-0"
                  disabled={interestInput.trim().length < 2}
                  onClick={() => addInterest(interestInput)}
                >
                  <Plus className="h-3.5 w-3.5 mr-1" />
                  Add
                </Button>
              </div>
              <div className="flex flex-wrap gap-1">
                {SUGGESTED_INTERESTS.filter((s) => !interests.includes(s)).slice(0, 8).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => addInterest(s)}
                    className="text-[10px] px-2 py-0.5 rounded-full border border-border/60 text-muted-foreground hover:text-foreground hover:border-purple-500/40 transition-colors"
                  >
                    + {s}
                  </button>
                ))}
              </div>
            </div>

            {/* Free-form curiosities */}
            <div className="space-y-1.5">
              <Label htmlFor="career-curiosities" className="text-xs font-semibold">
                What kinds of problems excite you or pull your curiosity? (optional)
              </Label>
              <Textarea
                id="career-curiosities"
                value={curiositiesText}
                onChange={(e) => setCuriositiesText(e.target.value)}
                placeholder="e.g. I love connecting hardware physics with software simulation, building tools for curious learners, or contributing to autonomous systems in space/energy…"
                rows={2}
                className="text-xs"
                data-testid="textarea-career-curiosities"
              />
            </div>

            {/* Target Horizons */}
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Target Horizons &amp; Acceleration Curves</Label>
              <div className="flex flex-wrap gap-1.5">
                {data.horizonOptions.map((h) => {
                  const selected = targetHorizons.includes(h.id);
                  return (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => toggleHorizon(h.id)}
                      className={cn(
                        "text-[11px] px-2.5 py-1 rounded-full border transition-colors inline-flex items-center gap-1",
                        selected
                          ? "border-primary bg-primary/15 text-foreground font-medium"
                          : "border-border/70 text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {selected && <Check className="h-3 w-3 text-primary" />}
                      {h.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Optional Resume Context */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <Label htmlFor="career-resume-text" className="text-xs font-semibold flex items-center gap-1.5">
                  <FileText className="h-3.5 w-3.5 text-muted-foreground" />
                  Optional Resume / Background Context (private to your account)
                </Label>
                <div className="flex items-center gap-1.5">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".txt,.md,.markdown"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleResumeFile(f);
                    }}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-[11px] gap-1"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload className="h-3 w-3" />
                    Import .txt / .md
                  </Button>
                  {(resumeText || data.profile.hasResume) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 text-[11px] text-destructive hover:text-destructive gap-1"
                      disabled={deleteResumeMutation.isPending}
                      onClick={() => deleteResumeMutation.mutate()}
                      data-testid="btn-delete-resume"
                    >
                      <Trash2 className="h-3 w-3" />
                      Remove Resume
                    </Button>
                  )}
                </div>
              </div>
              <Textarea
                id="career-resume-text"
                value={resumeText}
                onChange={(e) => setResumeText(e.target.value)}
                placeholder="Optional: paste your resume, projects, or work history here so role recommendations leverage your real past experience…"
                rows={3}
                className="text-xs font-mono"
                data-testid="textarea-career-resume"
              />
              {resumeFilename && (
                <p className="text-[10px] text-muted-foreground">
                  Loaded file: <code>{resumeFilename}</code> ({resumeText.length.toLocaleString()} chars)
                </p>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 text-xs"
                onClick={() => saveProfileMutation.mutate()}
                disabled={saveProfileMutation.isPending}
              >
                {saveProfileMutation.isPending ? "Saving…" : "Save Context Only"}
              </Button>
              <Button
                type="button"
                size="sm"
                className="h-8 text-xs gap-1.5"
                onClick={() => recommendMutation.mutate()}
                disabled={recommendMutation.isPending}
              >
                {recommendMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                Save &amp; Discover Trajectories
              </Button>
            </div>
          </div>
        )}

        {/* Recommendations Display */}
        {recsPayload && (
          <div className="space-y-3">
            <div className="rounded-lg border border-border/60 bg-background/70 p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 max-w-2xl">
                <h3 className="text-sm font-bold text-foreground">{recsPayload.headline}</h3>
                <p className="text-xs text-muted-foreground leading-relaxed">{recsPayload.trajectorySummary}</p>
              </div>
              <div className="flex items-center gap-1 flex-wrap">
                {(["all", "now", "emerging", "frontier"] as const).map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => setHorizonFilter(h)}
                    className={cn(
                      "text-[11px] px-2.5 py-1 rounded-full border capitalize transition-colors",
                      horizonFilter === h
                        ? "border-primary bg-primary text-primary-foreground font-medium"
                        : "border-border/70 text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {h === "all" ? `All (${allRecs.length})` : h}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              {visibleRecs.map((rec) => (
                <div
                  key={rec.id}
                  className="rounded-xl border border-border/75 bg-card/70 p-4 flex flex-col justify-between gap-3"
                  data-testid={`career-rec-${rec.id}`}
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap mb-1">
                          <Badge variant="outline" className={cn("text-[10px]", horizonBadgeStyle(rec.horizon))}>
                            {horizonLabel(rec.horizon)}
                          </Badge>
                          <Badge variant="secondary" className="text-[10px] font-mono">
                            {rec.matchScore}% match
                          </Badge>
                        </div>
                        <h4 className="font-semibold text-sm leading-snug">{rec.title}</h4>
                        <p className="text-[11px] text-muted-foreground">{rec.industry}</p>
                      </div>
                    </div>

                    <p className="text-xs text-foreground/90 leading-relaxed">{rec.whyUnexpectedFit}</p>

                    {rec.foreverKnowledgeCore?.length > 0 && (
                      <div className="space-y-1">
                        <span className="text-[10px] uppercase tracking-wider text-cyan-400 font-semibold flex items-center gap-1">
                          <Atom className="h-3 w-3" />
                          Forever Knowledge Core
                        </span>
                        <div className="flex flex-wrap gap-1">
                          {rec.foreverKnowledgeCore.map((fk, i) => (
                            <Badge key={i} variant="outline" className="text-[10px] border-cyan-500/30 text-foreground/85">
                              {fk}
                            </Badge>
                          ))}
                        </div>
                      </div>
                    )}

                    {rec.accelerationSignal && (
                      <p className="text-[11px] text-muted-foreground flex items-start gap-1.5">
                        <TrendingUp className="h-3.5 w-3.5 text-emerald-500 shrink-0 mt-0.5" />
                        <span>{rec.accelerationSignal}</span>
                      </p>
                    )}

                    {rec.skillGapsToClose?.length > 0 && (
                      <div className="text-[11px] text-muted-foreground">
                        <strong className="text-foreground/80">Key gaps to close:</strong>{" "}
                        {rec.skillGapsToClose.join(" · ")}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 pt-2 border-t border-border/50">
                    <Button
                      type="button"
                      size="sm"
                      variant="default"
                      className="flex-1 h-8 text-xs gap-1"
                      disabled={launchingJitId === rec.id}
                      onClick={() => launchJitForRole(rec)}
                      data-testid={`btn-rec-jit-${rec.id}`}
                    >
                      {launchingJitId === rec.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Target className="h-3.5 w-3.5" />
                      )}
                      JIT Sprint
                    </Button>
                    {onSelectRoadmapGoal && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="flex-1 h-8 text-xs gap-1"
                        onClick={() =>
                          onSelectRoadmapGoal(
                            rec.roadmapTargetGoal,
                            rec.horizon === "frontier" ? "industry_frontier" : "role_career",
                          )
                        }
                        data-testid={`btn-rec-roadmap-${rec.id}`}
                      >
                        <Rocket className="h-3.5 w-3.5" />
                        Roadmap
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-8 px-2.5 text-xs text-purple-400 hover:bg-purple-500/10 shrink-0"
                      title={`Talk to Trajectory Mentor about ${rec.title}`}
                      onClick={() => {
                        setMentorRoleFocus(rec.title);
                        setShowMentorChat(true);
                      }}
                      data-testid={`btn-rec-mentor-${rec.id}`}
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
      {showMentorChat && (
        <AiChat
          mentorMode
          mentorRoleFocus={mentorRoleFocus}
          onClose={() => {
            setShowMentorChat(false);
            setMentorRoleFocus(undefined);
          }}
        />
      )}
    </Card>
  );
}

/**
 * Compact Career Context & Resume management card for Settings —
 * lets users review, upload, edit, or delete their resume & interests from Settings
 * or jump straight to the full Career Compass or Trajectory Mentor.
 */
export function CareerProfileSettingsCard() {
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const [expanded, setExpanded] = useState(false);
  const [interests, setInterests] = useState<string[]>([]);
  const [interestInput, setInterestInput] = useState("");
  const [curiositiesText, setCuriositiesText] = useState("");
  const [resumeFilename, setResumeFilename] = useState<string | null>(null);
  const [resumeText, setResumeText] = useState("");
  const [showMentor, setShowMentor] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const { data } = useQuery<CareerProfileResponse>({
    queryKey: ["/api/learn/career-profile"],
    retry: false,
  });

  useEffect(() => {
    if (data?.profile) {
      setInterests(data.profile.interests || []);
      setCuriositiesText(data.profile.curiositiesText || "");
      setResumeFilename(data.profile.resumeFilename || null);
      setResumeText(data.profile.resumeText || "");
    }
  }, [data?.profile]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("PUT", "/api/learn/career-profile", {
        interests,
        curiositiesText,
        resumeFilename,
        resumeText,
      });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/learn/career-profile"] });
      toast({ title: "Career & resume context saved" });
    },
    onError: (err: any) => {
      toast({ title: "Save failed", description: err?.message || "Try again.", variant: "destructive" });
    },
  });

  const deleteResumeMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("PUT", "/api/learn/career-profile", {
        resumeFilename: null,
        resumeText: "",
      });
      return res.json();
    },
    onSuccess: () => {
      setResumeFilename(null);
      setResumeText("");
      queryClient.invalidateQueries({ queryKey: ["/api/learn/career-profile"] });
      toast({ title: "Resume deleted", description: "Removed resume data from your account." });
    },
  });

  const handleFile = async (file: File) => {
    if (file.size > 2 * 1024 * 1024) {
      toast({ title: "File too large", description: "Keep text/markdown files under 2MB or paste text.", variant: "destructive" });
      return;
    }
    const text = await file.text();
    const nonPrintable = (text.match(/[\x00-\x08\x0E-\x1F]/g) || []).length / Math.max(1, text.length);
    if (nonPrintable > 0.05) {
      toast({
        title: "Paste text for PDF/DOCX",
        description: "Copy & paste resume text directly into the box below (plain .txt / .md files import automatically).",
      });
      return;
    }
    setResumeFilename(file.name);
    setResumeText(text.slice(0, 25000));
  };

  if (!data) return null;

  return (
    <Card className="border-purple-500/25 bg-purple-500/5" data-testid="card-settings-career-context">
      <CardHeader className="py-4">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="w-full flex items-center justify-between gap-3 text-left"
          data-testid="btn-toggle-settings-career"
        >
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <Compass className="h-4 w-4 text-purple-400 shrink-0" />
              <CardTitle className="text-base">Career Compass, Passions &amp; Resume Context</CardTitle>
              {data.profile.hasResume ? (
                <Badge variant="outline" className="text-[10px] border-emerald-500/40 text-emerald-500">
                  Resume saved ({data.profile.resumeFilename || `${data.profile.resumeText.length.toLocaleString()} chars`})
                </Badge>
              ) : (
                <Badge variant="secondary" className="text-[10px]">
                  Optional · Private
                </Badge>
              )}
            </div>
            <CardDescription className="text-xs">
              Manage the passions, curiosities, and optional resume used by your Career &amp; Frontier Trajectory Compass and Trajectory Mentor.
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
        <CardContent className="space-y-4 pt-0">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 text-xs gap-1.5"
              onClick={() => setLocation("/pathways")}
            >
              <Compass className="h-3.5 w-3.5 text-purple-400" />
              Open Full Career Compass
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 text-xs gap-1.5 border-purple-500/40 text-purple-400 hover:bg-purple-500/10"
              onClick={() => setShowMentor(true)}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              Chat with Trajectory Mentor
            </Button>
          </div>

          {/* Passions / Interests */}
          <div className="space-y-2">
            <Label className="text-xs font-semibold">Interests &amp; Passions</Label>
            {interests.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {interests.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 rounded-full border border-purple-500/40 bg-purple-500/10 px-2.5 py-0.5 text-xs"
                  >
                    {tag}
                    <button type="button" onClick={() => setInterests(interests.filter((x) => x !== tag))} aria-label={`Remove ${tag}`}>
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="flex gap-2">
              <Input
                value={interestInput}
                onChange={(e) => setInterestInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && interestInput.trim().length >= 2) {
                    e.preventDefault();
                    setInterests((prev) => (prev.includes(interestInput.trim()) ? prev : [...prev, interestInput.trim()]));
                    setInterestInput("");
                  }
                }}
                placeholder="Add an interest or frontier domain…"
                className="h-8 text-xs"
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 text-xs"
                disabled={interestInput.trim().length < 2}
                onClick={() => {
                  const val = interestInput.trim();
                  if (val.length >= 2 && !interests.includes(val)) setInterests((prev) => [...prev, val]);
                  setInterestInput("");
                }}
              >
                <Plus className="h-3.5 w-3.5 mr-1" />
                Add
              </Button>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="settings-curiosities" className="text-xs font-semibold">
              Curiosities &amp; Problems That Excite You
            </Label>
            <Textarea
              id="settings-curiosities"
              value={curiositiesText}
              onChange={(e) => setCuriositiesText(e.target.value)}
              rows={2}
              className="text-xs"
              placeholder="What intersections or big problems do you love exploring?"
            />
          </div>

          {/* Resume Upload / Edit / Delete */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <Label htmlFor="settings-resume-text" className="text-xs font-semibold flex items-center gap-1.5">
                <FileText className="h-3.5 w-3.5 text-muted-foreground" />
                Resume / Background Context
              </Label>
              <div className="flex items-center gap-1.5">
                <input
                  ref={fileRef}
                  type="file"
                  accept=".txt,.md,.markdown"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleFile(f);
                  }}
                />
                <Button type="button" size="sm" variant="outline" className="h-7 text-[11px] gap-1" onClick={() => fileRef.current?.click()}>
                  <Upload className="h-3 w-3" />
                  Import .txt / .md
                </Button>
                {(resumeText || data.profile.hasResume) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 text-[11px] text-destructive hover:text-destructive gap-1"
                    disabled={deleteResumeMutation.isPending}
                    onClick={() => deleteResumeMutation.mutate()}
                    data-testid="btn-settings-delete-resume"
                  >
                    <Trash2 className="h-3 w-3" />
                    Delete Resume
                  </Button>
                )}
              </div>
            </div>
            <Textarea
              id="settings-resume-text"
              value={resumeText}
              onChange={(e) => setResumeText(e.target.value)}
              rows={3}
              className="text-xs font-mono"
              placeholder="Paste your resume or work history here (or import .txt/.md above)…"
            />
          </div>

          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              className="h-8 text-xs"
              disabled={saveMutation.isPending}
              onClick={() => saveMutation.mutate()}
              data-testid="btn-settings-save-career"
            >
              {saveMutation.isPending ? "Saving…" : "Save Career & Resume Context"}
            </Button>
          </div>
        </CardContent>
      )}

      {showMentor && <AiChat mentorMode onClose={() => setShowMentor(false)} />}
    </Card>
  );
}
