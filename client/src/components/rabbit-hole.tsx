import { useState, useCallback, useMemo, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { Helmet } from "react-helmet-async";
import {
  ArrowLeft,
  MessageCircle,
  CheckCircle,
  Circle,
  Lock,
  ChevronRight,
  Sparkles,
  BookOpen,
  Lightbulb,
  Zap,
  Brain,
  Trophy,
  Loader2,
  ArrowRight,
  X,
  Check,
  Rocket,
  FlaskConical,
  Compass,
  TrendingUp,
  Puzzle,
  ExternalLink,
  Heart,
  RefreshCw,
  Key,
  ShoppingCart,
  Gift,
  Copy,
  Share2,
  Coffee,
  Wallet,
  Star,
  Send,
  Users,
  ChevronDown,
  ChevronUp,
  Video,
  GraduationCap,
  FileText,
  Globe,
  Wrench,
  AlertTriangle,
  Coins,
  Play,
  Target,
  Volume2,
  HelpCircle,
  Download,
  Clock,
  ShieldCheck,
  StickyNote,
  BookMarked,
  Atom,
} from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AiChat } from "@/components/ai-chat";
import { TTSButton } from "@/components/tts-button";
import { CourseAudioBar } from "@/components/course-audio-bar";
import { MermaidDiagram } from "@/components/mermaid";
import { LessonMarkdown } from "@/components/lesson-markdown";
import { CodeSandbox } from "@/components/code-sandbox";
import { CoursePoster, type CoursePosterData } from "@/components/course-poster";
import { useTTS, type TTSSection, type CourseAudioQueueItem } from "@/hooks/use-tts";
import { cn } from "@/lib/utils";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { AgentPlaybookView } from "@/components/agent-playbook";
import { FirstPrinciplesSandbox } from "@/components/first-principles-sandbox";
import { PrerequisiteDiagnostic, type PrerequisiteStep } from "@/components/prerequisite-diagnostic";
import { FeynmanBlankSheet } from "@/components/feynman-blank-sheet";
import { SocraticSelfStudy } from "@/components/socratic-self-study";
import { CourseScratchSheet } from "@/components/course-scratch-sheet";
import { CourseIndexDictionary } from "@/components/course-index-dictionary";
import { FirstPrinciplesPanel } from "@/components/first-principles-panel";
import { buildCourseWordMonographHtml, triggerWordDownload } from "@/lib/word-export";
import { useAuth } from "@/hooks/use-auth";
import { courseUrl, unitUrl } from "@shared/urls";
import type { Topic, Category, LessonContent, NextGenContent } from "@shared/schema";

interface LessonUnit {
  id: number;
  topicId: number;
  difficulty: string;
  unitIndex: number;
  title: string;
  outline?: string | null;
  contentJson?: LessonContent | null;
  progress?: {
    status: string;
    quizScore?: number | null;
  } | null;
  locked?: boolean;
}

interface TopicMastery {
  beginnerUnlocked: boolean;
  intermediateUnlocked: boolean;
  advancedUnlocked: boolean;
  nextgenUnlocked: boolean;
  beginnerCompleted: number;
  intermediateCompleted: number;
  advancedCompleted: number;
  nextgenCompleted: number;
  keyUnlocked?: boolean;
}

interface LessonOutlineResponse {
  topic: Topic;
  units: LessonUnit[];
  mastery: TopicMastery;
  isAdmin?: boolean; // Admin status for bypass unlock requirements
  isPublic?: boolean;
}

interface RabbitHoleProps {
  topic: Topic;
  category?: Category;
  onBack: () => void;
  /** Jump into a specific unit when resuming continuum (uncontrolled fallback) */
  resumeUnitId?: number;
  /** URL-controlled active unit ID (null = course outline, number = unit view, undefined = uncontrolled) */
  activeUnitId?: number | null;
  /** Called when navigating into a specific lesson unit so the URL updates to /course/:id-:slug/unit/:unitId */
  onSelectUnit?: (unit: LessonUnit) => void;
  /** Called when navigating back from a unit to the course outline (/course/:id-:slug) */
  onClearUnit?: (opts?: { replace?: boolean }) => void;
}

const DEPTH_MODES = [
  {
    id: "survey",
    label: "Survey",
    hint: "Intuition & analogies first — places 'Think of it like…' and key takeaways above dense derivations",
  },
  {
    id: "standard",
    label: "Standard",
    hint: "Balanced curriculum — full concepts, visual maps, analogies, worked examples, and quizzes",
  },
  {
    id: "deep",
    label: "Deep",
    hint: "Graduate & frontier rigor — complete derivations, edge cases, and primary research literature",
  },
  {
    id: "speed_run",
    label: "Speed",
    hint: "Rapid review (quiz-first) — skims straight to key takeaways and active-recall quizzes",
  },
  {
    id: "first_principles",
    label: "First Principles",
    hint: "Ultra-stripped-down core axioms, governing equations, generative consequences, and boundary conditions",
  },
] as const;

const TUTOR_MODES = [
  {
    id: "direct",
    label: "Direct",
    hint: "Self-paced reading & audio narration directly on the page (no AI key required)",
  },
  {
    id: "socratic",
    label: "Socratic",
    hint: "Guided questioning — opens the AI Studio to ask probing questions instead of lecturing",
  },
  {
    id: "feynman",
    label: "Feynman",
    hint: "Teach it to learn it — explain concepts in plain words to the AI student or use the in-lesson Blank Sheet",
  },
] as const;

const difficultyColors: Record<string, string> = {
  beginner: "border-green-500/50 text-green-600 dark:text-green-400 bg-green-500/10",
  intermediate: "border-yellow-500/50 text-yellow-600 dark:text-yellow-400 bg-yellow-500/10",
  advanced: "border-orange-500/50 text-orange-600 dark:text-orange-400 bg-orange-500/10",
  nextgen: "border-purple-500/50 text-purple-600 dark:text-purple-400 bg-purple-500/10",
};

const difficultyIcons: Record<string, any> = {
  beginner: Lightbulb,
  intermediate: BookOpen,
  advanced: Brain,
  nextgen: Sparkles,
};

/** Extract optional `[Tier Name]` tag appended by the dynamic course planner */
function parseUnitTierLabel(outline?: string | null): { cleanOutline: string; tierName?: string } {
  if (!outline) return { cleanOutline: "" };
  const match = outline.match(/^(.*?)\s*\[([^\]]+)\]\s*(?:\(added via [^)]+\))?$/);
  if (match) {
    return { cleanOutline: match[1].trim(), tierName: match[2].trim() };
  }
  return { cleanOutline: outline };
}

export function RabbitHole({
  topic,
  category,
  onBack,
  resumeUnitId,
  activeUnitId,
  onSelectUnit,
  onClearUnit,
}: RabbitHoleProps) {
  const [, setLocation] = useLocation();
  const { isAuthenticated } = useAuth();
  const isUnitUrlControlled = activeUnitId !== undefined;
  const [showChat, setShowChat] = useState(false);
  const [showScratchSheet, setShowScratchSheet] = useState(false);
  const [showCourseIndex, setShowCourseIndex] = useState(false);
  const [indexInitialTab, setIndexInitialTab] = useState<"toc" | "dictionary">("toc");
  const [indexInitialQuery, setIndexInitialQuery] = useState("");
  const [indexContextSnippet, setIndexContextSnippet] = useState<string | undefined>();
  const [pendingScrollAnchor, setPendingScrollAnchor] = useState<string | null>(null);
  const [selectionPrompt, setSelectionPrompt] = useState<{ text: string; context: string } | null>(null);
  const [showSurveyFormalism, setShowSurveyFormalism] = useState(false);
  const [localSelectedUnit, setLocalSelectedUnit] = useState<LessonUnit | null>(null);
  const [copiedShareKey, setCopiedShareKey] = useState<string | null>(null);
  const startedUnitsRef = useRef<Set<number>>(new Set());
  const [activeTab, setActiveTab] = useState("beginner");
  const [quizAnswers, setQuizAnswers] = useState<Record<number, number>>({});
  const [quizSubmitted, setQuizSubmitted] = useState(false);
  const [xpEarned, setXpEarned] = useState(0);
  const [showResources, setShowResources] = useState(false);
  const [ideaTitle, setIdeaTitle] = useState("");
  const [ideaDescription, setIdeaDescription] = useState("");
  const [showIdeaForm, setShowIdeaForm] = useState(false);
  const [justSubmittedIdea, setJustSubmittedIdea] = useState(false);
  const [showBulkRegenConfirm, setShowBulkRegenConfirm] = useState(false);
  const [isBulkRegenPolling, setIsBulkRegenPolling] = useState(false);
  const [depthMode, setDepthMode] = useState<string>(() => {
    try {
      return localStorage.getItem(`synapse_depth_${topic.id}`) || "standard";
    } catch {
      return "standard";
    }
  });
  const [tutorMode, setTutorMode] = useState<string>(() => {
    try {
      return localStorage.getItem(`synapse_tutor_${topic.id}`) || "direct";
    } catch {
      return "direct";
    }
  });
  const [contentView, setContentView] = useState<"full" | "skim">(() => {
    try {
      const savedDepth = localStorage.getItem(`synapse_depth_${topic.id}`);
      if (savedDepth === "speed_run") return "skim";
      const savedView = localStorage.getItem(`synapse_view_${topic.id}`);
      return savedView === "skim" ? "skim" : "full";
    } catch {
      return "full";
    }
  });
  const [paceMode, setPaceMode] = useState<"fast_track" | "balanced" | "rigorous">(() => {
    try {
      const saved = localStorage.getItem(`synapse_pace_${topic.id}`);
      if (saved === "fast_track" || saved === "balanced" || saved === "rigorous") return saved;
    } catch {
      // ignore
    }
    return "balanced";
  });
  const [showSteeringGuide, setShowSteeringGuide] = useState(false);
  const [showFastTrackExtras, setShowFastTrackExtras] = useState(false);
  const [exportingCourseDoc, setExportingCourseDoc] = useState(false);
  const [interestFocusInput, setInterestFocusInput] = useState<string>("");
  const [topicTechnicalLevel, setTopicTechnicalLevel] = useState<"beginner" | "intermediate" | "advanced" | "expert" | null>(null);
  const [outlineViewMode, setOutlineViewMode] = useState<"linear" | "tabs">("linear");
  const [resumeApplied, setResumeApplied] = useState(false);
  const [quizFirst, setQuizFirst] = useState(false);
  const [onDemandQuiz, setOnDemandQuiz] = useState<LessonContent["quiz"] | null>(null);
  const [quizGenerating, setQuizGenerating] = useState(false);
  const [poster, setPoster] = useState<CoursePosterData | null>(null);
  const [posterLoading, setPosterLoading] = useState(false);
  const [replanLoading, setReplanLoading] = useState(false);
  const [showModeGuide, setShowModeGuide] = useState(false);
  const [blankSheetActive, setBlankSheetActive] = useState(false);
  const [chatInitialDraft, setChatInitialDraft] = useState<string>("");
  const [bulkRegenStatus, setBulkRegenStatus] = useState<{
    isRunning: boolean;
    completed: number;
    total: number;
    currentTopic: string;
    errors: string[];
    startedAt: string | null;
    completedAt: string | null;
  } | null>(null);
  const { toast } = useToast();

  // Fetch saved cards to check if this topic's card is saved
  const { data: savedTopics = [] } = useQuery<{ card: { id: number; topicId: number } }[]>({
    queryKey: ["/api/saved"],
    enabled: isAuthenticated,
  });

  // Find the card for this topic (if it exists)
  const { data: topicCards = [] } = useQuery<{ id: number }[]>({
    queryKey: ["/api/topics", topic.id, "cards"],
  });

  const mainCardId = topicCards[0]?.id;
  const isSaved = savedTopics.some(s => s.card.topicId === topic.id);

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!mainCardId) return;
      if (isSaved) {
        const savedItem = savedTopics.find(s => s.card.topicId === topic.id);
        if (savedItem) {
          await apiRequest("DELETE", `/api/saved/${savedItem.card.id}`);
        }
      } else {
        await apiRequest("POST", "/api/saved", { cardId: mainCardId });
      }
    },
    onSuccess: () => {
      toast({
        title: isSaved ? "Topic removed" : "Topic saved!",
        description: isSaved ? "Removed from your collection" : "Find it in your saved collection",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/saved"] });
    },
  });

  // Fetch lesson outline
  const { data: lessonData, isLoading, isFetching: isOutlineFetching } = useQuery<LessonOutlineResponse>({
    queryKey: ["/api/lessons", topic.id, "outline"],
  });

  // Derive active unit from URL in controlled mode (CoursePage), falling back to optimistic local selection
  const selectedUnit: LessonUnit | null = useMemo(() => {
    if (!isUnitUrlControlled) return localSelectedUnit;
    if (activeUnitId === null) return null;
    const fromOutline = lessonData?.units?.find((u) => u.id === activeUnitId);
    if (fromOutline) return fromOutline;
    if (localSelectedUnit && localSelectedUnit.id === activeUnitId) return localSelectedUnit;
    return null;
  }, [isUnitUrlControlled, activeUnitId, lessonData?.units, localSelectedUnit]);

  const selectUnit = useCallback(
    (unit: LessonUnit) => {
      setLocalSelectedUnit(unit);
      if (isUnitUrlControlled) {
        onSelectUnit?.(unit);
      }
    },
    [isUnitUrlControlled, onSelectUnit],
  );

  const clearUnit = useCallback(
    (opts?: { replace?: boolean }) => {
      setLocalSelectedUnit(null);
      if (isUnitUrlControlled) {
        onClearUnit?.(opts);
      }
    },
    [isUnitUrlControlled, onClearUnit],
  );

  const handleShareLink = useCallback(
    async (unit?: LessonUnit | null) => {
      const path = unit
        ? unitUrl(topic.id, unit.id, topic.title)
        : courseUrl(topic.id, topic.title);
      const fullUrl = `${window.location.origin}${path}`;
      const key = unit ? `unit-${unit.id}` : "course";
      try {
        await navigator.clipboard.writeText(fullUrl);
      } catch {
        const ta = document.createElement("textarea");
        ta.value = fullUrl;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        try {
          document.execCommand("copy");
        } finally {
          document.body.removeChild(ta);
        }
      }
      setCopiedShareKey(key);
      window.setTimeout(() => {
        setCopiedShareKey((prev) => (prev === key ? null : prev));
      }, 2000);
      toast({
        title: unit ? "Lesson link copied" : "Course link copied",
        description: fullUrl,
      });
    },
    [topic.id, topic.title, toast],
  );

  // Reset per-course unit tracking if topic changes without remount
  useEffect(() => {
    startedUnitsRef.current = new Set();
    setLocalSelectedUnit(null);
  }, [topic.id]);

  // Phase 9: per-topic learning prefs + course plan OER + Unified Knowledge Ledger prior knowledge
  const { data: topicPrefs } = useQuery<{
    depthMode: string;
    tutorMode: string;
    contentView: string;
    paceMode?: "fast_track" | "balanced" | "rigorous";
    interestFocus?: string;
    technicalLevel?: "beginner" | "intermediate" | "advanced" | "expert" | null;
    audioPreloadMode?: "off" | "lookahead_2" | "full_course";
  }>({
    queryKey: ["/api/learn/topics", topic.id, "prefs"],
    enabled: isAuthenticated,
  });

  const { data: priorKnowledge } = useQuery<{
    topicId: number | null;
    topicTitle: string | null;
    ledgerEntries: {
      id: number;
      conceptTitle: string;
      summary: string;
      stream: string;
      depthLevel: string;
      confidence: number;
      createdAt: string;
    }[];
    unitCoverage: {
      unitId: number;
      unitTitle: string;
      difficulty: string;
      completedDirectly: boolean;
      priorCovered: boolean;
      coveringEntries: {
        id: number;
        conceptTitle: string;
        stream: string;
        confidence: number;
        summary: string;
      }[];
    }[];
    recommendedStartUnitId: number | null;
    priorCoveredUnitCount: number;
    completedUnitCount: number;
    totalUnits: number;
    effectiveMasteryPct: number;
    streamBreakdown: Record<string, number>;
  }>({
    queryKey: ["/api/learn/topics", topic.id, "prior-knowledge"],
    enabled: isAuthenticated,
    retry: false,
  });

  const { data: coursePlan } = useQuery<{
    planJson?: {
      recommendedOER?: { name: string; url: string; reason: string }[];
      prerequisiteLadder?: PrerequisiteStep[];
      complexityAssessment?: string;
      scope?: string;
      tiers?: { name: string; description?: string; unitCount?: number }[];
      subTopics?: { title: string; description: string; units?: { title: string; outline?: string; difficulty?: string; tierName?: string }[] }[];
      fusion?: boolean;
      inputs?: string[];
      rationale?: string;
      capstoneProject?: { title: string; description: string; milestones?: string[] };
      crossLinks?: { domains: string[]; insight: string }[];
      researchAngles?: { title: string; whyInteresting: string; url?: string }[];
    };
    learningIntent?: string;
  }>({
    queryKey: ["/api/topics", topic.id, "course-plan"],
    retry: false,
  });

  useEffect(() => {
    if (!topicPrefs) return;
    const mode = topicPrefs.depthMode || "standard";
    setDepthMode(mode);
    setTutorMode(topicPrefs.tutorMode || "direct");
    // Survey mode should ALWAYS show full lessons (intuition & analogies first), never quiz-only skim
    setContentView(
      mode === "survey" ? "full" : ((topicPrefs.contentView as "full" | "skim") || "full"),
    );
    setPaceMode(topicPrefs.paceMode || "balanced");
    setInterestFocusInput(topicPrefs.interestFocus || "");
    setTopicTechnicalLevel(topicPrefs.technicalLevel ?? null);
    setQuizFirst(mode === "speed_run");
  }, [topicPrefs?.depthMode, topicPrefs?.tutorMode, topicPrefs?.contentView, topicPrefs?.paceMode, topicPrefs?.interestFocus, topicPrefs?.technicalLevel]);

  const saveTopicPrefs = async (patch: {
    depthMode?: string;
    tutorMode?: string;
    contentView?: string;
    paceMode?: "fast_track" | "balanced" | "rigorous";
    interestFocus?: string | null;
    technicalLevel?: "beginner" | "intermediate" | "advanced" | "expert" | null;
    audioPreloadMode?: "off" | "lookahead_2" | "full_course";
  }) => {
    try {
      if (patch.depthMode) localStorage.setItem(`synapse_depth_${topic.id}`, patch.depthMode);
      if (patch.tutorMode) localStorage.setItem(`synapse_tutor_${topic.id}`, patch.tutorMode);
      if (patch.contentView) localStorage.setItem(`synapse_view_${topic.id}`, patch.contentView);
      if (patch.paceMode) localStorage.setItem(`synapse_pace_${topic.id}`, patch.paceMode);
    } catch {
      // ignore localStorage errors
    }
    try {
      await apiRequest("PUT", `/api/learn/topics/${topic.id}/prefs`, patch);
      queryClient.invalidateQueries({ queryKey: ["/api/learn/topics", topic.id, "prefs"] });
      queryClient.invalidateQueries({ queryKey: ["/api/learn/continue"] });
    } catch {
      // non-blocking (logged-out learners still keep localStorage prefs)
    }
  };

  // Apply prior/scattered progress to credit overlapping units in this course
  const applyPriorMutation = useMutation({
    mutationFn: async (unitId?: number) => {
      const res = await apiRequest("POST", `/api/learn/topics/${topic.id}/apply-prior`, unitId ? { unitId } : {});
      return res.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/lessons", topic.id, "outline"] });
      queryClient.invalidateQueries({ queryKey: ["/api/learn/topics", topic.id, "prior-knowledge"] });
      queryClient.invalidateQueries({ queryKey: ["/api/knowledge-graph"] });
      queryClient.invalidateQueries({ queryKey: ["/api/learn/continue"] });
      toast({
        title: "Prior knowledge credited!",
        description: `Credited ${(data.creditedUnitIds || []).length} unit(s) from your prior JIT / Agent learning (${data.effectiveMasteryPct}% effective mastery).`,
      });
    },
    onError: (err: any) => {
      toast({
        title: "Could not apply prior progress",
        description: err?.message || "Try again in a moment.",
        variant: "destructive",
      });
    },
  });

  // Navigate Breadth or Depth from any unit or the course steering bar
  const navigateBranchMutation = useMutation({
    mutationFn: async (opts: { unitId?: number; direction: "depth" | "breadth" }) => {
      const res = await apiRequest("POST", `/api/learn/topics/${topic.id}/navigate`, {
        unitId: opts.unitId,
        direction: opts.direction,
        interestFocus: interestFocusInput.trim() || undefined,
        paceMode,
        technicalLevel: topicTechnicalLevel,
      });
      return res.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/lessons", topic.id, "outline"] });
      queryClient.invalidateQueries({ queryKey: ["/api/learn/topics", topic.id, "prior-knowledge"] });
      const addedCount = (data.createdUnits || []).length;
      toast({
        title: data.direction === "depth" ? "Depth branch added!" : "Breadth bridge added!",
        description:
          addedCount > 0
            ? `Added ${addedCount} ${data.direction} unit(s) to this course${interestFocusInput ? ` focused on "${interestFocusInput}"` : ""}.`
            : "Branch updated.",
      });
      if (data.firstNewUnit && !selectedUnit) {
        selectUnit(data.firstNewUnit);
      }
    },
    onError: (err: any) => {
      const msg = err?.message || "Could not generate branch.";
      toast({
        title: "Breadth/Depth navigation requires your AI key",
        description: msg.includes("BYOC_REQUIRED")
          ? "Add an AI key in Settings, or ask Hermes Agent to append a depth/breadth branch via topicId=" + topic.id
          : msg,
        variant: "destructive",
      });
    },
  });

  /** Instant, free live depth switcher — reshapes outline stages, lesson pacing, and AI Tutor rigor without wiping progress */
  const replanDepth = async (intent: string) => {
    const nextView: "full" | "skim" = intent === "speed_run" ? "skim" : "full";
    const nextPace: "fast_track" | "balanced" | "rigorous" =
      intent === "survey" ? "fast_track" : intent === "deep" ? "rigorous" : "balanced";

    setDepthMode(intent);
    setContentView(nextView);
    setPaceMode(nextPace);
    setShowFastTrackExtras(false);
    setShowSurveyFormalism(false);
    setQuizFirst(intent === "speed_run");
    setShowResources(intent === "deep");
    try {
      localStorage.setItem(`synapse_depth_${topic.id}`, intent);
      localStorage.setItem(`synapse_view_${topic.id}`, nextView);
      localStorage.setItem(`synapse_pace_${topic.id}`, nextPace);
    } catch {
      // ignore storage errors
    }

    const modeDesc =
      intent === "survey"
        ? "Intuition-first view: focuses on core stages, surfaces Takeaways, Analogies & Visual Maps up front, and tucks dense derivations behind a 1-click toggle."
        : intent === "speed_run"
        ? "High-velocity mode: adds a stage-jump bar on the outline and opens every lesson in Key Takeaways + Quiz-First active recall."
        : intent === "first_principles"
        ? "Axioms & invariants only: distills the course to its core philosophies, governing equations, limiting cases, and boundary conditions."
        : intent === "deep"
        ? "First-principles rigor: unlocks all stages, full derivations, worked examples, and auto-expands primary research literature."
        : "Balanced progression: all stages in linear order with full concepts, visual maps, analogies, worked examples, and quizzes.";

    toast({
      title: `Depth set to ${
        intent === "speed_run"
          ? "Speed"
          : intent === "first_principles"
            ? "First Principles"
            : intent.charAt(0).toUpperCase() + intent.slice(1)
      }`,
      description: modeDesc,
    });

    await saveTopicPrefs({ depthMode: intent, contentView: nextView, paceMode: nextPace });
  };

  // Cmd/Ctrl+K toggles the Course TOC & Smart Dictionary drawer
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setShowChat(false);
        setShowScratchSheet(false);
        setIndexInitialTab("toc");
        setShowCourseIndex((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Track highlighted text inside an open lesson for 1-click "Define in Smart Dictionary"
  useEffect(() => {
    if (!selectedUnit) {
      setSelectionPrompt(null);
      return;
    }
    const onSelectionChange = () => {
      const sel = window.getSelection();
      const raw = sel?.toString().trim() || "";
      if (raw.length >= 2 && raw.length <= 64 && raw.split(/\s+/).length <= 5 && !/[\n\r]/.test(raw)) {
        const anchorText = sel?.anchorNode?.textContent?.trim().slice(0, 320) || raw;
        setSelectionPrompt({ text: raw, context: anchorText });
      } else {
        setSelectionPrompt(null);
      }
    };
    document.addEventListener("mouseup", onSelectionChange);
    document.addEventListener("touchend", onSelectionChange);
    return () => {
      document.removeEventListener("mouseup", onSelectionChange);
      document.removeEventListener("touchend", onSelectionChange);
    };
  }, [selectedUnit]);

  const generateQuiz = async () => {
    if (!selectedUnit) return;
    setQuizGenerating(true);
    try {
      const res = await apiRequest("POST", `/api/lessons/unit/${selectedUnit.id}/quiz`, {
        questionCount: depthMode === "speed_run" ? 4 : 3,
      });
      const data = await res.json();
      if (data.quiz?.length) {
        setOnDemandQuiz(data.quiz);
        setQuizAnswers({});
        setQuizSubmitted(false);
        queryClient.invalidateQueries({ queryKey: ["/api/lessons/unit", selectedUnit.id, "content"] });
        toast({ title: "Quiz ready", description: `${data.quiz.length} questions generated for this lesson.` });
      } else {
        throw new Error(data.message || "Empty quiz");
      }
    } catch (err: any) {
      toast({
        title: "Quiz generation failed",
        description: err?.message || "Try again in a moment.",
        variant: "destructive",
      });
    } finally {
      setQuizGenerating(false);
    }
  };

  const generatePoster = async () => {
    setPosterLoading(true);
    try {
      const res = await apiRequest("POST", `/api/lessons/${topic.id}/poster`);
      const data = await res.json();
      if (data.poster) {
        setPoster(data.poster);
        toast({ title: "Poster earned!", description: "Your course completion poster is ready." });
      }
    } catch (err: any) {
      toast({
        title: "Poster failed",
        description: err?.message || "Could not generate poster.",
        variant: "destructive",
      });
    } finally {
      setPosterLoading(false);
    }
  };

  const handleExportWholeCourseWord = async () => {
    setExportingCourseDoc(true);
    try {
      const res = await fetch(`/api/learn/topics/${topic.id}/export`, { credentials: "include" });
      if (!res.ok) throw new Error("Could not fetch course units for export.");
      const data = await res.json();
      const htmlDoc = buildCourseWordMonographHtml({
        topicTitle: data.topic?.title || topic.title,
        topicDescription: data.topic?.description || topic.description,
        generatedByModel: data.topic?.generatedByModel || (topic as any).generatedByModel,
        updatedAt:
          data.topic?.contentUpdatedAt ||
          data.topic?.lastAuditedAt ||
          data.topic?.createdAt ||
          (topic as any).contentUpdatedAt ||
          (topic as any).createdAt,
        recommendedOER: data.coursePlan?.recommendedOER || coursePlan?.planJson?.recommendedOER,
        units: data.units || [],
      });
      const safeName = topic.title.replace(/[^a-zA-Z0-9-_]+/g, "-").slice(0, 60);
      triggerWordDownload(`${safeName}-Complete-Course.doc`, htmlDoc);
      toast({
        title: "Course monograph downloaded (.doc)",
        description: `Compiled ${(data.units || []).length} lessons with MathML equations, OER references, and your saved Feynman notes.`,
      });
    } catch (err: any) {
      toast({
        title: "Export failed",
        description: err?.message || "Could not build Word monograph.",
        variant: "destructive",
      });
    } finally {
      setExportingCourseDoc(false);
    }
  };

  const handleExplainEquation = useCallback(
    (latex: string) => {
      const unitCtx = selectedUnit ? ` in "${selectedUnit.title}"` : "";
      setChatInitialDraft(
        `Please unpack each symbol, its physical units/meaning, and the core intuition behind this equation${unitCtx}:\n\n$$${latex}$$`,
      );
      setShowChat(true);
    },
    [selectedUnit],
  );

  // Active goal for this topic
  const { data: topicGoalData } = useQuery<{ goal: any | null }>({
    queryKey: ["/api/learn/topics", topic.id, "goal"],
  });
  const topicGoal = topicGoalData?.goal;

  const toggleMilestone = async (index: number, done: boolean) => {
    if (!topicGoal) return;
    try {
      const res = await apiRequest("POST", `/api/learn/goals/${topicGoal.id}/milestones/${index}`, { done });
      const data = await res.json();
      queryClient.invalidateQueries({ queryKey: ["/api/learn/topics", topic.id, "goal"] });
      queryClient.invalidateQueries({ queryKey: ["/api/learn/goals"] });
      if (data.allDone) {
        toast({ title: "Goal complete!", description: "All milestones checked. Generating poster…" });
        generatePoster();
      }
    } catch {
      toast({ title: "Could not update milestone", variant: "destructive" });
    }
  };

  // Fetch lesson content when a unit is selected
  const {
    data: unitContent,
    isLoading: isLoadingContent,
    error: unitContentError,
    refetch: refetchUnitContent,
  } = useQuery<{
    unit: LessonUnit;
    content: LessonContent | NextGenContent;
    isNextGen?: boolean;
  }>({
    queryKey: ["/api/lessons/unit", selectedUnit?.id, "content"],
    enabled: !!selectedUnit && !selectedUnit.locked,
    retry: false,
  });

  // Fetch user XP
  const { data: userXp } = useQuery<{ totalXp: number; level: number; progress: number }>({
    queryKey: ["/api/user/xp"],
    enabled: isAuthenticated,
  });

  // Spawn a sub-topic as a linked course when clicked from a decomposed curriculum
  const spawnSubTopicMutation = useMutation({
    mutationFn: async (sub: { title: string; description: string }) => {
      const res = await apiRequest("POST", "/api/learn/custom-course", {
        subject: `${topic.title}: ${sub.title}`,
        courseLength: "standard",
        technicalLevel: "intermediate",
        learningIntent: "deep",
        categoryId: topic.categoryId || undefined,
      });
      return res.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/learn/my-courses"] });
      queryClient.invalidateQueries({ queryKey: ["/api/learn/continue"] });
      toast({
        title: "Sub-topic course ready",
        description: `Opening "${data.topic?.title}"...`,
      });
      if (data.topic?.id) {
        setLocation(courseUrl(data.topic.id, data.topic.title));
      }
    },
    onError: (err: any) => {
      toast({
        title: "Could not build sub-topic course",
        description: err?.message?.includes("BYOC_REQUIRED")
          ? "Connect an AI key in Settings (or author via Hermes Agent) to generate sub-topic courses."
          : err?.message || "Try again in a moment.",
        variant: "destructive",
      });
    },
  });

  // Fetch ideas for this topic (used in NextGen Idea Board)
  const { data: topicIdeas = [] } = useQuery<{
    id: number;
    userId: string;
    username?: string;
    title: string;
    description: string;
    submittedAt: string;
  }[]>({
    queryKey: ["/api/topics", topic.id, "ideas"],
  });

  // Fetch user's Nova Coins balance
  const { data: novaCoinsData } = useQuery<{
    id: number;
    userId: string;
    totalCoins: number;
    updatedAt: string;
  } | null>({
    queryKey: ["/api/user/nova-coins"],
    enabled: isAuthenticated,
  });

  // Submit idea mutation
  const submitIdeaMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/topics/${topic.id}/ideas`, {
        title: ideaTitle,
        description: ideaDescription,
        unitId: selectedUnit?.id,
      });
      return res.json();
    },
    onSuccess: (data) => {
      toast({
        title: "Pioneer Idea Submitted!",
        description: `You earned 1 Nova Coin! Your idea has been timestamped and attributed to you.`,
      });
      setIdeaTitle("");
      setIdeaDescription("");
      setShowIdeaForm(false);
      setJustSubmittedIdea(true);
      queryClient.invalidateQueries({ queryKey: ["/api/topics", topic.id, "ideas"] });
      queryClient.invalidateQueries({ queryKey: ["/api/user/nova-coins"] });
    },
    onError: (err: any) => {
      toast({ title: "Submission Failed", description: err.message || "Could not submit idea", variant: "destructive" });
    },
  });

  // Use admin status from lesson data (already fetched with outline)
  const isAdmin = lessonData?.isAdmin ?? false;

  // Regenerate lesson content mutation (admin only)
  const regenerateMutation = useMutation({
    mutationFn: async (unitId: number) => {
      const res = await apiRequest("POST", `/api/admin/lessons/${unitId}/regenerate`);
      return res.json();
    },
    onSuccess: (data) => {
      if (data.success) {
        toast({
          title: "Content Regenerated",
          description: data.message || "The lesson content has been refreshed.",
        });
        // Invalidate the lesson content cache to show the new content
        queryClient.invalidateQueries({ queryKey: ["/api/lessons/unit", selectedUnit?.id, "content"] });
        // Reset quiz state for fresh content
        setQuizAnswers({});
        setQuizSubmitted(false);
      } else {
        // AI generation failed - original content preserved, can retry
        toast({
          title: "Regeneration Failed",
          description: data.retryable 
            ? "AI generation failed. Original content is preserved - click Regenerate to try again."
            : (data.message || "AI content generation failed."),
          variant: "destructive",
        });
        // Don't close lesson - admin can retry from current view
      }
    },
    onError: (error: any) => {
      toast({
        title: "Regeneration Failed",
        description: error.message || "Failed to regenerate lesson content.",
        variant: "destructive",
      });
    },
  });

  // Batch generate all lesson content for topic (admin only)
  const batchGenerateMutation = useMutation({
    mutationFn: async ({ topicId, forceRegenerate = false }: { topicId: number; forceRegenerate?: boolean }) => {
      const res = await apiRequest("POST", `/api/admin/topics/${topicId}/generate-batch`, { forceRegenerate });
      return res.json();
    },
    onSuccess: (data) => {
      if (data.success) {
        toast({
          title: "Batch Generation Complete",
          description: data.message || `Generated content for ${data.generated} units`,
        });
        // Invalidate lesson data to refresh the content
        queryClient.invalidateQueries({ queryKey: ["/api/lessons", topic.id, "outline"] });
      } else {
        toast({
          title: "Batch Generation Failed",
          description: data.message || "Failed to generate content",
          variant: "destructive",
        });
      }
    },
    onError: (error: any) => {
      console.error("Batch generation error:", error);
      toast({
        title: "Error",
        description: error?.message || "Failed to batch generate lesson content",
        variant: "destructive",
      });
    },
  });

  // Bulk outline regeneration trigger mutation (admin only)
  const bulkRegenMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/regenerate-all-outlines");
      return res.json();
    },
    onSuccess: () => {
      setShowBulkRegenConfirm(false);
      setIsBulkRegenPolling(true);
      toast({ title: "Bulk Regeneration Started", description: "Processing all course outlines sequentially. Check progress below." });
    },
    onError: (error: any) => {
      toast({ title: "Failed to Start Regeneration", description: error?.message || "Could not trigger bulk regeneration", variant: "destructive" });
    },
  });

  // On mount (admin only): check if a bulk regen job is already running and auto-attach polling
  useEffect(() => {
    if (!isAdmin) return;
    const checkInitial = async () => {
      try {
        const res = await fetch("/api/admin/regeneration-status", { credentials: "include" });
        if (res.ok) {
          const status = await res.json();
          setBulkRegenStatus(status);
          if (status.isRunning) {
            setIsBulkRegenPolling(true);
          }
        }
      } catch {
        // silent
      }
    };
    checkInitial();
  }, [isAdmin]);

  // Poll regeneration status every 5 seconds while running
  useEffect(() => {
    if (!isBulkRegenPolling) return;
    const poll = async () => {
      try {
        const res = await fetch("/api/admin/regeneration-status", { credentials: "include" });
        if (res.ok) {
          const status = await res.json();
          setBulkRegenStatus(status);
          if (!status.isRunning) {
            setIsBulkRegenPolling(false);
          }
        }
      } catch {
        // silent — will retry
      }
    };
    poll();
    const interval = setInterval(poll, 5000);
    return () => clearInterval(interval);
  }, [isBulkRegenPolling]);

  // Start lesson mutation
  const startLessonMutation = useMutation({
    mutationFn: async (unitId: number) => {
      const res = await apiRequest("POST", "/api/lessons/start", { unitId });
      return res.json();
    },
    onSuccess: (data: { progress: any; xpAwarded: number }) => {
      if (data.xpAwarded > 0) {
        setXpEarned((prev) => prev + data.xpAwarded);
        toast({
          title: `+${data.xpAwarded} XP`,
          description: "Started a new lesson!",
        });
      }
      queryClient.invalidateQueries({ queryKey: ["/api/lessons", topic.id, "outline"] });
      queryClient.invalidateQueries({ queryKey: ["/api/user/xp"] });
    },
  });

  // Complete lesson mutation
  const completeLessonMutation = useMutation({
    mutationFn: async ({ unitId, quizScore }: { unitId: number; quizScore?: number }) => {
      const res = await apiRequest("POST", "/api/lessons/complete", { unitId, quizScore });
      return res.json();
    },
    onSuccess: (data: { progress: any; xpAwarded: number; mastery: any; message?: string; newAchievements?: { name: string }[] }) => {
      setXpEarned((prev) => prev + data.xpAwarded);
      // Surface newly-earned badges (e.g. "First Steps" on the very first
      // lesson — the roadmap A "earn your first badge" beat).
      if (data.newAchievements && data.newAchievements.length > 0) {
        const names = data.newAchievements.map((a) => a.name).join(", ");
        toast({
          title: `🏅 ${names} unlocked!`,
          description: `+${data.xpAwarded} XP · ${data.message || "Lesson completed!"}`,
        });
      } else {
        toast({
          title: `+${data.xpAwarded} XP`,
          description: data.message || "Lesson completed!",
        });
      }
      queryClient.invalidateQueries({ queryKey: ["/api/lessons", topic.id, "outline"] });
      queryClient.invalidateQueries({ queryKey: ["/api/user/xp"] });
      queryClient.invalidateQueries({ queryKey: ["/api/learn/continue"] });
      
      // Close content view and reset quiz state
      clearUnit();
      setQuizAnswers({});
      setQuizSubmitted(false);
    },
  });

  // Smoothly scroll to a matched heading/term after jumping from TOC or Smart Dictionary
  useEffect(() => {
    if (!pendingScrollAnchor || !selectedUnit) return;
    const needle = pendingScrollAnchor.toLowerCase();
    const timer = window.setTimeout(() => {
      const candidates = Array.from(
        document.querySelectorAll<HTMLElement>("main h1, main h2, main h3, main h4, main p, main li"),
      );
      const hit = candidates.find((el) => (el.textContent || "").toLowerCase().includes(needle));
      if (hit) {
        hit.scrollIntoView({ behavior: "smooth", block: "center" });
        hit.classList.add("ring-2", "ring-primary/60", "rounded-md", "bg-primary/10", "transition-colors");
        window.setTimeout(() => {
          hit.classList.remove("ring-2", "ring-primary/60", "rounded-md", "bg-primary/10");
        }, 2200);
      }
      setPendingScrollAnchor(null);
    }, 320);
    return () => window.clearTimeout(timer);
  }, [pendingScrollAnchor, selectedUnit?.id, unitContent]);

  const handleJumpToUnitFromIndex = useCallback(
    (unitId: number, anchorText?: string) => {
      const target = lessonData?.units?.find((u) => u.id === unitId);
      if (!target) return;
      if (target.locked) {
        setActiveTab(target.difficulty);
        toast({
          title: "Unit locked",
          description: `Complete earlier ${target.difficulty} prerequisites to unlock "${target.title}".`,
        });
        return;
      }
      selectUnit(target);
      setActiveTab(target.difficulty);
      if (isAuthenticated && !startedUnitsRef.current.has(target.id)) {
        startedUnitsRef.current.add(target.id);
        startLessonMutation.mutate(target.id);
      }
      if (anchorText) {
        setPendingScrollAnchor(anchorText);
      }
    },
    [lessonData?.units, selectUnit, isAuthenticated, startLessonMutation, toast],
  );

  // Sync URL-navigated units (direct link, refresh, browser Back/Forward):
  // - Record lesson start once per visit when authenticated
  // - Redirect cleanly back to course outline if the URL points to a locked or non-existent unit
  useEffect(() => {
    if (!isUnitUrlControlled || !activeUnitId) return;
    if (isLoading || !lessonData) return;

    const unit = lessonData.units.find((u) => u.id === activeUnitId);
    if (!unit) {
      // Avoid clearing a freshly appended Depth/Breadth branch while outline refetches
      if (!isOutlineFetching && localSelectedUnit?.id !== activeUnitId) {
        toast({
          title: "Lesson not found",
          description: "Showing the full course outline instead.",
        });
        clearUnit({ replace: true });
      }
      return;
    }

    if (unit.locked) {
      setActiveTab(unit.difficulty);
      toast({
        title: "Lesson Locked",
        description: "Complete earlier lessons to unlock this level.",
        variant: "destructive",
      });
      clearUnit({ replace: true });
      return;
    }

    setActiveTab(unit.difficulty);
    if (isAuthenticated && !startedUnitsRef.current.has(unit.id)) {
      startedUnitsRef.current.add(unit.id);
      startLessonMutation.mutate(unit.id);
    }
  }, [
    isUnitUrlControlled,
    activeUnitId,
    isLoading,
    isOutlineFetching,
    lessonData,
    localSelectedUnit?.id,
    isAuthenticated,
    clearUnit,
    toast,
  ]);

  // Reset quiz and UI state whenever the selected unit changes
  useEffect(() => {
    if (selectedUnit) {
      setQuizAnswers({});
      setQuizSubmitted(false);
      // In Deep or Rigorous Depth mode, automatically expand primary literature ("Go Deeper")
      setShowResources(depthMode === "deep" || paceMode === "rigorous");
      setShowSurveyFormalism(false);
      setOnDemandQuiz(null);
      if (!pendingScrollAnchor) {
        window.scrollTo(0, 0);
      }
    }
  }, [selectedUnit?.id, depthMode, paceMode]);

  // Auto-resume continuum into last unit once outline loads (uncontrolled fallback)
  useEffect(() => {
    if (isUnitUrlControlled) return;
    if (resumeApplied || !resumeUnitId || !lessonData?.units?.length) return;
    const unit = lessonData.units.find((u) => u.id === resumeUnitId);
    if (unit && !unit.locked) {
      selectUnit(unit);
      setActiveTab(unit.difficulty);
      if (isAuthenticated && !startedUnitsRef.current.has(unit.id)) {
        startedUnitsRef.current.add(unit.id);
        startLessonMutation.mutate(unit.id);
      }
      setResumeApplied(true);
    } else if (unit?.locked) {
      setActiveTab(unit.difficulty);
      setResumeApplied(true);
    }
  }, [isUnitUrlControlled, resumeUnitId, lessonData?.units, resumeApplied, selectUnit, isAuthenticated]);

  const handleStartUnit = (unit: LessonUnit) => {
    if (unit.locked) {
      toast({
        title: "Lesson Locked",
        description: "Complete more lessons in the previous difficulty to unlock this level.",
        variant: "destructive",
      });
      return;
    }
    setBlankSheetActive(false);
    selectUnit(unit);
    if (isAuthenticated && !startedUnitsRef.current.has(unit.id)) {
      startedUnitsRef.current.add(unit.id);
      startLessonMutation.mutate(unit.id);
    }
  };

  const handleSubmitQuiz = () => {
    const content = unitContent?.content;
    const quizSource =
      onDemandQuiz ||
      (content && "quiz" in content && content.quiz && content.quiz.length > 0
        ? (content.quiz as LessonContent["quiz"])
        : null);
    if (!quizSource) return;

    let correct = 0;
    quizSource.forEach((q, i) => {
      if (quizAnswers[i] === q.correctIndex) correct++;
    });

    const score = Math.round((correct / quizSource.length) * 100);
    setQuizSubmitted(true);

    if (selectedUnit) {
      completeLessonMutation.mutate({ unitId: selectedUnit.id, quizScore: score });
    }
  };

  // Group units by difficulty
  const unitsByDifficulty = lessonData?.units.reduce((acc, unit) => {
    if (!acc[unit.difficulty]) acc[unit.difficulty] = [];
    acc[unit.difficulty].push(unit);
    return acc;
  }, {} as Record<string, LessonUnit[]>) || {};

  // Dynamic tiers: only show difficulty tabs that actually have units (fallback to beginner if empty)
  const ALL_DIFFICULTIES = ["beginner", "intermediate", "advanced", "nextgen"] as const;
  const availableDifficulties = useMemo(() => {
    const present = ALL_DIFFICULTIES.filter((d) => (unitsByDifficulty[d]?.length || 0) > 0);
    return present.length > 0 ? present : (["beginner"] as const);
  }, [unitsByDifficulty]);

  // Ensure activeTab is always one of the available tiers
  useEffect(() => {
    if (availableDifficulties.length > 0 && !availableDifficulties.includes(activeTab as any)) {
      setActiveTab(availableDifficulties[0]);
    }
  }, [availableDifficulties, activeTab]);

  // Derive descriptive tier label per difficulty from unit outlines (`[Tier Name]`) or coursePlan.tiers
  const tierLabelsByDifficulty = useMemo(() => {
    const labels: Record<string, string> = {
      beginner: "Intro Course & Foundations",
      intermediate: "Core Mechanics",
      advanced: "Advanced Mastery",
      nextgen: "Frontier & SOTA",
    };
    for (const diff of ALL_DIFFICULTIES) {
      const units = unitsByDifficulty[diff] || [];
      for (const u of units) {
        const { tierName } = parseUnitTierLabel(u.outline);
        if (tierName) {
          labels[diff] = tierName;
          break;
        }
      }
    }
    return labels;
  }, [unitsByDifficulty]);

  // Map unitId -> prior coverage from Unified Knowledge Ledger (JIT, Agent Chat, Hermes MCP)
  const priorCoverageByUnitId = useMemo(() => {
    const map = new Map<
      number,
      {
        priorCovered: boolean;
        coveringEntries: { id: number; conceptTitle: string; stream: string; confidence: number; summary: string }[];
      }
    >();
    for (const item of priorKnowledge?.unitCoverage || []) {
      map.set(item.unitId, {
        priorCovered: item.priorCovered,
        coveringEntries: item.coveringEntries || [],
      });
    }
    return map;
  }, [priorKnowledge]);

  // Flat sequential spine ordered from Stage 1 (Intro) -> Stage N (Frontier)
  const orderedLinearUnits = useMemo(() => {
    const list: (LessonUnit & { globalStep: number; stageIndex: number; stageTitle: string })[] = [];
    let step = 1;
    availableDifficulties.forEach((diff, stageIdx) => {
      const stageUnits = unitsByDifficulty[diff] || [];
      const baseStageLabel = tierLabelsByDifficulty[diff] || diff;
      const stageTitle =
        stageIdx === 0 && !baseStageLabel.toLowerCase().includes("intro")
          ? `Stage 1: Intro Course — ${baseStageLabel}`
          : `Stage ${stageIdx + 1}: ${baseStageLabel}`;
      for (const u of stageUnits) {
        list.push({
          ...u,
          globalStep: step++,
          stageIndex: stageIdx + 1,
          stageTitle,
        });
      }
    });
    return list;
  }, [availableDifficulties, unitsByDifficulty, tierLabelsByDifficulty]);

  // Build continuous Course Audio Queue items from all unlocked units with generated content
  const courseAudioUnits = useMemo((): CourseAudioQueueItem[] => {
    const items: CourseAudioQueueItem[] = [];
    for (const u of orderedLinearUnits) {
      if (u.locked) continue;
      const c = u.contentJson as Record<string, any> | null | undefined;
      if (!c) continue;
      const parts: string[] = [];
      if (u.difficulty === "nextgen") {
        if (c.researchContext) parts.push(String(c.researchContext));
        if (c.industryChallenge?.title) {
          parts.push(`Industry Challenge: ${c.industryChallenge.title}. ${c.industryChallenge.description || ""}`);
        }
      } else {
        if (c.concept) parts.push(String(c.concept));
        if (c.analogy) parts.push(`Think of it this way: ${c.analogy}`);
        if (c.example?.title && c.example?.content) {
          parts.push(`Example: ${c.example.title}. ${c.example.content}`);
        }
        if (Array.isArray(c.keyTakeaways) && c.keyTakeaways.length > 0) {
          parts.push(`Key takeaways: ${c.keyTakeaways.join(". ")}`);
        }
        if (Array.isArray(c.sections)) {
          for (const s of c.sections) {
            if (s?.heading) parts.push(`${s.heading}.`);
            if (Array.isArray(s?.paragraphs)) parts.push(s.paragraphs.join(" "));
            if (Array.isArray(s?.list)) parts.push(s.list.join(". "));
          }
        }
      }
      const combined = parts.join(" ").trim();
      if (combined.length > 0) {
        items.push({
          unitId: u.id,
          title: u.title,
          text: combined,
          difficulty: u.difficulty,
        });
      }
    }
    return items;
  }, [orderedLinearUnits]);

  const mastery = lessonData?.mastery;
  
  const getProgressForDifficulty = (difficulty: string) => {
    const units = unitsByDifficulty[difficulty] || [];
    const completed = units.filter(u => u.progress?.status === "completed").length;
    return { completed, total: units.length, percentage: units.length > 0 ? (completed / units.length) * 100 : 0 };
  };

  const isTabLocked = (_difficulty: string) => false;

  // TTS section-level state shared with TTSButton via context
  const { currentSectionIndex, isSpeaking: isTtsSpeaking, speakSections } = useTTS();

  // Build ordered sections from lesson content for section-by-section listening
  // across ALL unit flavors: Standard LessonContent, NextGen Frontier, and Agent Playbook sections.
  const lessonSections = useMemo((): TTSSection[] => {
    const content = unitContent?.content;
    if (!content) return [];
    const isNg = unitContent?.isNextGen || selectedUnit?.difficulty === "nextgen";
    const sects: TTSSection[] = [];

    if (isNg) {
      const ng = content as NextGenContent & Record<string, any>;
      if (ng.researchContext) {
        sects.push({ label: "Research Context", text: ng.researchContext });
      }
      if (ng.industryChallenge?.title || ng.industryChallenge?.description) {
        const icParts = [
          ng.industryChallenge.title ? `Industry Challenge: ${ng.industryChallenge.title}.` : "",
          ng.industryChallenge.description || "",
          ng.industryChallenge.currentApproaches?.length
            ? `Current approaches: ${ng.industryChallenge.currentApproaches.join(". ")}.`
            : "",
          ng.industryChallenge.openQuestions?.length
            ? `Open questions: ${ng.industryChallenge.openQuestions.join(" ")}`
            : "",
        ].filter(Boolean);
        sects.push({ label: "Industry Challenge", text: icParts.join(" ") });
      }
      if (ng.thoughtExercises?.length) {
        const teText = ng.thoughtExercises
          .map((e: any, idx: number) =>
            [
              `Thought Exercise ${idx + 1}: ${e.prompt}`,
              e.hints?.length ? `Hints: ${e.hints.join(". ")}` : "",
            ]
              .filter(Boolean)
              .join(". "),
          )
          .join(" ");
        sects.push({ label: "Thought Exercises", text: teText });
      }
      if (ng.emergingTrends?.length) {
        const etText = ng.emergingTrends
          .map(
            (t: any) =>
              `${t.trend}. Implications: ${t.implications}. Potential breakthroughs: ${t.potentialBreakthroughs}`,
          )
          .join(". ");
        sects.push({ label: "Emerging Trends", text: etText });
      }
      if (ng.creativeSynthesis?.challenge) {
        const csParts = [
          ng.creativeSynthesis.challenge,
          ng.creativeSynthesis.suggestedConnections?.length
            ? `Suggested connections: ${ng.creativeSynthesis.suggestedConnections.join(". ")}`
            : "",
        ].filter(Boolean);
        sects.push({ label: "Creative Synthesis", text: csParts.join(". ") });
      }
      if (Array.isArray(ng.openRoadblocks) && ng.openRoadblocks.length > 0) {
        const rbText = ng.openRoadblocks
          .map((r: any) => `${r.title}. ${r.description}. ${r.whyItMatters ? `Why it matters: ${r.whyItMatters}` : ""}`)
          .join(" ");
        sects.push({ label: "Open SOTA Roadblocks", text: rbText });
      }
      if (Array.isArray(ng.crossDomainInsights) && ng.crossDomainInsights.length > 0) {
        const cdText = ng.crossDomainInsights
          .map((c: any) => `${c.distantDomain}: ${c.insight}. ${c.example || ""}`)
          .join(" ");
        sects.push({ label: "Cross-Domain Bridges", text: cdText });
      }
      if (ng.pitchFramework?.title || ng.experimentDesign?.hypothesis) {
        const pfParts = [
          ng.pitchFramework?.title && ng.pitchFramework.title !== "Content Unavailable"
            ? `${ng.pitchFramework.title}. Gap: ${ng.pitchFramework.problemStatement || ""}. Proposed angle: ${ng.pitchFramework.proposedApproach || ""}. Next step: ${ng.pitchFramework.nextStep || ""}.`
            : "",
          ng.experimentDesign?.hypothesis
            ? `Minimal Viable Experiment: ${ng.experimentDesign.title || ""}. Hypothesis: ${ng.experimentDesign.hypothesis}. Method: ${ng.experimentDesign.method || ""}.`
            : "",
        ].filter(Boolean);
        if (pfParts.length > 0) {
          sects.push({ label: "Open Science Pitch", text: pfParts.join(" ") });
        }
      }
      return sects;
    }

    const lc = content as LessonContent & { sections?: any[] };
    if (lc.keyTakeaways?.length) {
      sects.push({ label: "Key Takeaways", text: lc.keyTakeaways.join(". ") });
    }
    if (lc.concept) sects.push({ label: "Concept", text: lc.concept });
    if (lc.analogy) sects.push({ label: "Analogy", text: lc.analogy });
    if (lc.example?.content) {
      sects.push({
        label: lc.example.title || "Example",
        text: `${lc.example.title ? `${lc.example.title}. ` : ""}${lc.example.content}`,
      });
    }
    if (Array.isArray(lc.sections)) {
      for (const s of lc.sections) {
        if (!s) continue;
        const label = s.heading || "Section";
        const body = [
          s.heading,
          ...(Array.isArray(s.paragraphs) ? s.paragraphs : []),
          ...(Array.isArray(s.list) ? s.list : []),
          typeof s.agentBrief === "string" ? s.agentBrief : "",
        ]
          .filter(Boolean)
          .join(". ");
        if (body.trim()) {
          sects.push({ label, text: body });
        }
      }
    }
    if (lc.crossLinks?.length) {
      sects.push({
        label: "Connections",
        text: lc.crossLinks.map((l) => `${l.topicTitle}: ${l.connection}`).join(". "),
      });
    }
    const quizList = onDemandQuiz || (lc.quiz?.length ? lc.quiz : null);
    if (quizList?.length) {
      sects.push({
        label: "Quiz",
        text: quizList
          .map((q, i) => `Question ${i + 1}: ${q.question}. Options: ${q.options.join(". ")}`)
          .join(". "),
      });
    }
    return sects;
  }, [unitContent, selectedUnit?.difficulty, onDemandQuiz]);

  // Map section labels to indices for quick highlight lookup
  const sectionIndexMap = useMemo(() => {
    const map: Record<string, number> = {};
    lessonSections.forEach((s, i) => { map[s.label] = i; });
    return map;
  }, [lessonSections]);

  // Render content viewer
  if (selectedUnit && !selectedUnit.locked) {
    const content = unitContent?.content;
    const isNextGen = unitContent?.isNextGen || selectedUnit.difficulty === "nextgen";
    
    // Type guard for lesson vs nextgen content
    const lessonContent = !isNextGen ? (content as LessonContent) : null;
    const nextGenContent = isNextGen ? (content as NextGenContent) : null;
    
    return (
      <motion.div
        key={selectedUnit.id}
        className="min-h-screen bg-background overflow-x-hidden max-w-full"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
      >
        <Helmet>
          <title>{selectedUnit.title} · {topic.title} — SynapseJourney</title>
        </Helmet>
        <header className="sticky top-0 z-40 bg-background/80 backdrop-blur-lg border-b border-border overflow-x-hidden">
          <div className="flex items-center gap-2 sm:gap-4 px-4 py-3 md:px-8 flex-wrap">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => {
                clearUnit();
                setQuizAnswers({});
                setQuizSubmitted(false);
              }}
              aria-label="Back to unit list"
              data-testid="button-back-to-outline"
            >
              <ArrowLeft className="h-5 w-5" />
            </Button>
            <div className="flex-1 min-w-0">
              <Badge 
                variant="outline" 
                className={cn("text-xs capitalize mb-1", difficultyColors[selectedUnit.difficulty as keyof typeof difficultyColors])}
              >
                {selectedUnit.difficulty}
              </Badge>
              <h1 className="text-lg font-semibold truncate">{selectedUnit.title}</h1>
            </div>
            {/* Live Mid-Lesson Depth Switcher — shift pace on the fly without leaving the lesson */}
            <div
              className="hidden lg:inline-flex items-center rounded-full border border-border bg-muted/40 p-0.5 gap-0.5 shrink-0"
              aria-label="Live lesson depth"
              data-testid="lesson-inline-depth-switcher"
            >
              {DEPTH_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  title={m.hint}
                  onClick={() => replanDepth(m.id)}
                  className={cn(
                    "text-[11px] px-2 py-0.5 rounded-full transition-colors",
                    depthMode === m.id
                      ? "bg-primary text-primary-foreground font-medium"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                  data-testid={`lesson-chip-depth-${m.id}`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleShareLink(selectedUnit)}
              className="gap-1.5 shrink-0 text-xs"
              title="Copy direct shareable link to this lesson"
              data-testid="button-share-unit"
            >
              {copiedShareKey === `unit-${selectedUnit.id}` ? (
                <Check className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Share2 className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">
                {copiedShareKey === `unit-${selectedUnit.id}` ? "Copied" : "Share"}
              </span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setShowChat(false);
                setShowScratchSheet(false);
                setIndexInitialTab("toc");
                setShowCourseIndex((v) => !v);
              }}
              className={cn(
                "gap-1.5 shrink-0 text-xs",
                showCourseIndex
                  ? "border-primary/60 bg-primary/15 text-primary"
                  : "border-primary/30 text-primary hover:bg-primary/10",
              )}
              title="Open searchable Course Table of Contents & Smart Dictionary (⌘K)"
              data-testid="button-open-course-index-lesson"
            >
              <BookMarked className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">TOC &amp; Dict</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setShowChat(false);
                setShowCourseIndex(false);
                setShowScratchSheet((v) => !v);
              }}
              className={cn(
                "gap-1.5 shrink-0 text-xs",
                showScratchSheet
                  ? "border-amber-500/60 bg-amber-500/15 text-amber-600 dark:text-amber-300"
                  : "border-amber-500/30 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10",
              )}
              title="Open your free-form per-course Scratch Sheet (notes + doodle canvas)"
              data-testid="button-open-scratch-sheet-lesson"
            >
              <StickyNote className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Scratch Sheet</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setShowScratchSheet(false);
                setShowChat((v) => !v);
              }}
              className="gap-1.5 shrink-0 text-xs"
              title="Open AI Tutor Studio (Direct, Socratic, or Feynman)"
              data-testid="button-open-ai-chat-lesson"
            >
              <MessageCircle className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Tutor</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const next = contentView === "full" ? "skim" : "full";
                setContentView(next);
                saveTopicPrefs({ contentView: next });
              }}
              className="gap-1 shrink-0 text-xs"
              title="Toggle between Full lesson view and Skim summary view"
              data-testid="button-toggle-unit-content-view"
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{contentView === "skim" ? "Show Full Lesson" : "Full View"}</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => saveMutation.mutate()}
              className={cn("gap-1 sm:gap-2 shrink-0", isSaved && "text-red-500 border-red-500/50")}
              disabled={!mainCardId || saveMutation.isPending}
              data-testid="button-save-topic-lesson"
            >
              <Heart className={cn("h-4 w-4", isSaved && "fill-current")} />
              <span className="hidden sm:inline">{isSaved ? "Saved" : "Save"}</span>
            </Button>
            {isAdmin && selectedUnit && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => regenerateMutation.mutate(selectedUnit.id)}
                className="gap-1 sm:gap-2 text-orange-600 border-orange-500/50 shrink-0"
                disabled={regenerateMutation.isPending}
                data-testid="button-regenerate-lesson"
              >
                <RefreshCw className={cn("h-4 w-4", regenerateMutation.isPending && "animate-spin")} />
                <span className="hidden sm:inline">Regenerate</span>
              </Button>
            )}
            {userXp && (
              <div className="flex items-center gap-1 sm:gap-2 px-2 sm:px-3 py-1.5 rounded-full bg-primary/10 border border-primary/20 shrink-0">
                <Trophy className="h-4 w-4 text-primary" />
                <span className="text-sm font-medium">Lvl {userXp.level}</span>
                {xpEarned > 0 && (
                  <Badge variant="secondary" className="text-xs">
                    +{xpEarned} XP
                  </Badge>
                )}
              </div>
            )}
          </div>
        </header>

        <div className="h-[calc(100vh-64px)] w-full overflow-y-auto overflow-x-hidden">
          <main className="max-w-3xl mx-auto px-4 py-8 md:px-8 w-full box-border min-w-0">
            {isLoadingContent ? (
              <div className="flex items-center justify-center py-20">
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
                <span className="ml-3 text-muted-foreground">
                  {isNextGen ? "Generating frontier research content..." : "Generating lesson content..."}
                </span>
              </div>
            ) : nextGenContent ? (
              /* Next Gen Content - Frontier Research View */
              <div className="space-y-8 w-full min-w-0 max-w-full">
                {/* Header Badge + Section-Aware Audio Player */}
                <div className="flex flex-col items-center gap-3 w-full">
                  <Badge className="bg-purple-500/20 text-purple-600 dark:text-purple-400 border-purple-500/30 text-sm px-4 py-1">
                    <Rocket className="h-4 w-4 mr-2" />
                    Next Gen Analysis
                  </Badge>
                  <TTSButton
                    text={
                      lessonSections.length > 0
                        ? `${selectedUnit.title}. ${lessonSections.map((s) => `${s.label}. ${s.text}`).join(" ")}`
                        : `${selectedUnit.title}. Research Context: ${nextGenContent.researchContext || ""}`
                    }
                    unitId={selectedUnit.id}
                    topicId={topic.id}
                    unitTitle={selectedUnit.title}
                    courseTitle={topic.title}
                    showLabel
                    variant="outline"
                    size="default"
                    sections={lessonSections}
                    className={lessonSections.length > 0 ? "w-full" : undefined}
                  />
                </div>

                {/* Research Context */}
                {(() => {
                  const rcIdx = sectionIndexMap["Research Context"] ?? -1;
                  const rcActive = isTtsSpeaking && rcIdx >= 0 && currentSectionIndex === rcIdx;
                  return (
                <section className={cn("transition-all", rcActive && "border-l-2 border-primary pl-3 -ml-3")}>
                  <div className="flex items-center gap-2 mb-4">
                    <FlaskConical className="h-5 w-5 text-purple-500" />
                    <h2 className="text-xl font-semibold flex-1">Research Context</h2>
                    {rcIdx >= 0 && (
                      <button
                        type="button"
                        onClick={() => speakSections(lessonSections, rcIdx)}
                        className={cn(
                          "inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs transition-colors",
                          rcActive
                            ? "bg-primary/15 text-primary font-medium"
                            : "text-muted-foreground hover:bg-muted hover:text-foreground"
                        )}
                        title="Listen from here"
                        data-testid="button-tts-nextgen-research"
                      >
                        <Volume2 className="h-3.5 w-3.5" />
                        <span>{rcActive ? "Playing" : "Listen"}</span>
                      </button>
                    )}
                  </div>
                  <Card className="border-purple-500/20 overflow-hidden">
                    <CardContent className="p-4 sm:p-6">
                      <LessonMarkdown
                        text={nextGenContent.researchContext}
                        className="text-muted-foreground leading-relaxed break-words [overflow-wrap:anywhere]"
                      />
                    </CardContent>
                  </Card>
                </section>
                  );
                })()}

                {/* Industry Challenge */}
                {nextGenContent.industryChallenge && (() => {
                  const icIdx = sectionIndexMap["Industry Challenge"] ?? -1;
                  const icActive = isTtsSpeaking && icIdx >= 0 && currentSectionIndex === icIdx;
                  return (
                  <section className={cn("transition-all", icActive && "border-l-2 border-primary pl-3 -ml-3")}>
                    <div className="flex items-center gap-2 mb-4">
                      <Rocket className="h-5 w-5 text-orange-500" />
                      <h2 className="text-xl font-semibold flex-1">Industry Challenge</h2>
                      {icIdx >= 0 && (
                        <button
                          type="button"
                          onClick={() => speakSections(lessonSections, icIdx)}
                          className={cn(
                            "inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs transition-colors",
                            icActive
                              ? "bg-primary/15 text-primary font-medium"
                              : "text-muted-foreground hover:bg-muted hover:text-foreground"
                          )}
                          title="Listen from here"
                          data-testid="button-tts-nextgen-challenge"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                          <span>{icActive ? "Playing" : "Listen"}</span>
                        </button>
                      )}
                    </div>
                    <Card className="border-orange-500/20 bg-orange-500/5 overflow-hidden">
                      <CardContent className="p-4 sm:p-6 space-y-4">
                        <h3 className="font-semibold text-lg break-words [overflow-wrap:anywhere]">{nextGenContent.industryChallenge.title}</h3>
                        <p className="text-muted-foreground break-words [overflow-wrap:anywhere]">{nextGenContent.industryChallenge.description}</p>
                        
                        <div className="space-y-3">
                          <h4 className="font-medium text-sm text-orange-600 dark:text-orange-400">Current Approaches:</h4>
                          <ul className="list-disc list-inside text-muted-foreground space-y-1">
                            {nextGenContent.industryChallenge.currentApproaches.map((approach: string, i: number) => (
                              <li key={i} className="break-words [overflow-wrap:anywhere]">{approach}</li>
                            ))}
                          </ul>
                        </div>
                        
                        <div className="space-y-3">
                          <h4 className="font-medium text-sm text-orange-600 dark:text-orange-400">Open Questions:</h4>
                          <ul className="list-disc list-inside text-muted-foreground space-y-1">
                            {nextGenContent.industryChallenge.openQuestions.map((question: string, i: number) => (
                              <li key={i} className="italic break-words [overflow-wrap:anywhere]">{question}</li>
                            ))}
                          </ul>
                        </div>
                      </CardContent>
                    </Card>
                  </section>
                  );
                })()}

                {/* Thought Exercises */}
                {nextGenContent.thoughtExercises && nextGenContent.thoughtExercises.length > 0 && (() => {
                  const teIdx = sectionIndexMap["Thought Exercises"] ?? -1;
                  const teActive = isTtsSpeaking && teIdx >= 0 && currentSectionIndex === teIdx;
                  return (
                  <section className={cn("transition-all", teActive && "border-l-2 border-primary pl-3 -ml-3")}>
                    <div className="flex items-center gap-2 mb-4">
                      <Compass className="h-5 w-5 text-blue-500" />
                      <h2 className="text-xl font-semibold flex-1">Thought Exercises</h2>
                      {teIdx >= 0 && (
                        <button
                          type="button"
                          onClick={() => speakSections(lessonSections, teIdx)}
                          className={cn(
                            "inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs transition-colors",
                            teActive
                              ? "bg-primary/15 text-primary font-medium"
                              : "text-muted-foreground hover:bg-muted hover:text-foreground"
                          )}
                          title="Listen from here"
                          data-testid="button-tts-nextgen-exercises"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                          <span>{teActive ? "Playing" : "Listen"}</span>
                        </button>
                      )}
                    </div>
                    <div className="space-y-4">
                      {nextGenContent.thoughtExercises.map((exercise: any, i: number) => (
                        <Card key={i} className="border-blue-500/20 bg-blue-500/5 overflow-hidden">
                          <CardContent className="p-4 sm:p-6 space-y-4">
                            <p className="font-medium text-lg break-words [overflow-wrap:anywhere]">{exercise.prompt}</p>
                            
                            {exercise.hints && exercise.hints.length > 0 && (
                              <div className="space-y-2">
                                <h4 className="text-sm font-medium text-blue-600 dark:text-blue-400">Hints to get started:</h4>
                                <ul className="list-disc list-inside text-sm text-muted-foreground space-y-1">
                                  {exercise.hints.map((hint: string, j: number) => (
                                    <li key={j} className="break-words [overflow-wrap:anywhere]">{hint}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                            
                            {exercise.explorationPaths && exercise.explorationPaths.length > 0 && (
                              <div className="space-y-2">
                                <h4 className="text-sm font-medium text-blue-600 dark:text-blue-400">Exploration paths:</h4>
                                <ul className="list-disc list-inside text-sm text-muted-foreground space-y-1">
                                  {exercise.explorationPaths.map((path: string, j: number) => (
                                    <li key={j} className="break-words [overflow-wrap:anywhere]">{path}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </CardContent>
                        </Card>
                      ))}
                    </div>
                  </section>
                  );
                })()}

                {/* Emerging Trends */}
                {nextGenContent.emergingTrends && nextGenContent.emergingTrends.length > 0 && (() => {
                  const etIdx = sectionIndexMap["Emerging Trends"] ?? -1;
                  const etActive = isTtsSpeaking && etIdx >= 0 && currentSectionIndex === etIdx;
                  return (
                  <section className={cn("transition-all", etActive && "border-l-2 border-primary pl-3 -ml-3")}>
                    <div className="flex items-center gap-2 mb-4">
                      <TrendingUp className="h-5 w-5 text-green-500" />
                      <h2 className="text-xl font-semibold flex-1">Emerging Trends</h2>
                      {etIdx >= 0 && (
                        <button
                          type="button"
                          onClick={() => speakSections(lessonSections, etIdx)}
                          className={cn(
                            "inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs transition-colors",
                            etActive
                              ? "bg-primary/15 text-primary font-medium"
                              : "text-muted-foreground hover:bg-muted hover:text-foreground"
                          )}
                          title="Listen from here"
                          data-testid="button-tts-nextgen-trends"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                          <span>{etActive ? "Playing" : "Listen"}</span>
                        </button>
                      )}
                    </div>
                    <div className="space-y-4">
                      {nextGenContent.emergingTrends.map((trend: any, i: number) => (
                        <Card key={i} className="border-green-500/20 bg-green-500/5 overflow-hidden">
                          <CardContent className="p-4 sm:p-6 space-y-3">
                            <h3 className="font-semibold break-words [overflow-wrap:anywhere]">{trend.trend}</h3>
                            <p className="text-muted-foreground text-sm break-words [overflow-wrap:anywhere]"><span className="font-medium">Implications:</span> {trend.implications}</p>
                            <p className="text-muted-foreground text-sm break-words [overflow-wrap:anywhere]"><span className="font-medium">Potential Breakthroughs:</span> {trend.potentialBreakthroughs}</p>
                          </CardContent>
                        </Card>
                      ))}
                    </div>
                  </section>
                  );
                })()}

                {/* Creative Synthesis */}
                {nextGenContent.creativeSynthesis && (
                  <section>
                    <div className="flex items-center gap-2 mb-4">
                      <Puzzle className="h-5 w-5 text-purple-500" />
                      <h2 className="text-xl font-semibold">Creative Synthesis Challenge</h2>
                    </div>
                    <Card className="border-purple-500/30 bg-gradient-to-br from-purple-500/10 to-pink-500/10 overflow-hidden">
                      <CardContent className="p-4 sm:p-6 space-y-4">
                        <p className="font-medium text-lg break-words [overflow-wrap:anywhere]">{nextGenContent.creativeSynthesis.challenge}</p>
                        
                        {nextGenContent.creativeSynthesis.relatedConcepts && (
                          <div className="flex flex-wrap gap-2">
                            {nextGenContent.creativeSynthesis.relatedConcepts.map((concept: string, i: number) => (
                              <Badge key={i} variant="secondary">{concept}</Badge>
                            ))}
                          </div>
                        )}
                        
                        {nextGenContent.creativeSynthesis.suggestedConnections && (
                          <div className="space-y-2">
                            <h4 className="text-sm font-medium text-purple-600 dark:text-purple-400">Suggested connections to explore:</h4>
                            <ul className="list-disc list-inside text-sm text-muted-foreground space-y-1">
                              {nextGenContent.creativeSynthesis.suggestedConnections.map((conn: string, i: number) => (
                                <li key={i} className="break-words [overflow-wrap:anywhere]">{conn}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  </section>
                )}

                {/* Open Roadblocks */}
                {(nextGenContent as any).openRoadblocks && (nextGenContent as any).openRoadblocks.length > 0 && (
                  <section>
                    <div className="flex items-center gap-2 mb-4">
                      <AlertTriangle className="h-5 w-5 text-red-500" />
                      <h2 className="text-xl font-semibold">Open SOTA Roadblocks</h2>
                      <Badge variant="destructive" className="text-xs">Unsolved Bottlenecks</Badge>
                    </div>
                    <div className="space-y-4">
                      {(nextGenContent as any).openRoadblocks.map((roadblock: any, i: number) => (
                        <Card key={i} className="border-red-500/20 bg-red-500/5 overflow-hidden" data-testid={`card-roadblock-${i}`}>
                          <CardContent className="p-4 sm:p-6 space-y-3">
                            <div className="flex items-start justify-between gap-2 flex-wrap">
                              <h3 className="font-semibold break-words [overflow-wrap:anywhere] text-red-700 dark:text-red-400">{roadblock.title}</h3>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs border-amber-500/40 text-amber-500 hover:bg-amber-500/10"
                                onClick={() => {
                                  setIdeaTitle(`Hypothesis on: ${roadblock.title}`);
                                  setIdeaDescription(`Addressing bottleneck: ${roadblock.title}\n\nProposed approach & cross-domain mechanism:\n`);
                                  setShowIdeaForm(true);
                                  document.querySelector('[data-testid="section-idea-board"]')?.scrollIntoView({ behavior: "smooth" });
                                }}
                              >
                                <Sparkles className="h-3 w-3 mr-1" />
                                Propose Hypothesis
                              </Button>
                            </div>
                            <p className="text-muted-foreground text-sm break-words [overflow-wrap:anywhere]">{roadblock.description}</p>
                            {roadblock.whyItMatters && (
                              <div className="bg-red-500/10 rounded-md p-3">
                                <p className="text-xs font-medium text-red-600 dark:text-red-400 mb-1">Why solving this matters:</p>
                                <p className="text-sm text-muted-foreground break-words [overflow-wrap:anywhere]">{roadblock.whyItMatters}</p>
                              </div>
                            )}
                          </CardContent>
                        </Card>
                      ))}
                    </div>
                  </section>
                )}

                {/* Cross-Domain Insights (Polymath Bridges) */}
                {(nextGenContent as any).crossDomainInsights && (nextGenContent as any).crossDomainInsights.length > 0 && (
                  <section>
                    <div className="flex items-center gap-2 mb-4">
                      <Zap className="h-5 w-5 text-cyan-500" />
                      <h2 className="text-xl font-semibold">Cross-Domain Structural Bridges</h2>
                    </div>
                    <div className="space-y-4">
                      {(nextGenContent as any).crossDomainInsights.map((cd: any, i: number) => (
                        <Card key={i} className="border-cyan-500/20 bg-cyan-500/5 overflow-hidden">
                          <CardContent className="p-4 sm:p-6 space-y-2">
                            <div className="flex items-center gap-2 flex-wrap">
                              <Badge variant="outline" className="border-cyan-500/40 text-cyan-400">{topic.title} × {cd.distantDomain}</Badge>
                              {cd.abstraction && <span className="text-xs text-muted-foreground font-mono">{cd.abstraction}</span>}
                            </div>
                            <p className="text-sm text-foreground/90">{cd.insight}</p>
                            {cd.example && <p className="text-xs text-muted-foreground italic">{cd.example}</p>}
                          </CardContent>
                        </Card>
                      ))}
                    </div>
                  </section>
                )}

                {/* Open Science Pitch & Minimal Viable Experiment */}
                {((nextGenContent as any).pitchFramework?.title || (nextGenContent as any).experimentDesign?.title) && (
                  <section>
                    <div className="flex items-center gap-2 mb-4">
                      <Target className="h-5 w-5 text-amber-500" />
                      <h2 className="text-xl font-semibold">Open Science Pitch & Minimal Viable Experiment</h2>
                    </div>
                    <Card className="border-amber-500/30 bg-amber-500/5 overflow-hidden">
                      <CardContent className="p-4 sm:p-6 space-y-4">
                        {(nextGenContent as any).pitchFramework?.title && (nextGenContent as any).pitchFramework.title !== "Content Unavailable" && (
                          <div className="space-y-2">
                            <h3 className="font-semibold text-base text-amber-400">{(nextGenContent as any).pitchFramework.title}</h3>
                            <p className="text-sm text-muted-foreground"><strong>Gap:</strong> {(nextGenContent as any).pitchFramework.problemStatement}</p>
                            <p className="text-sm text-muted-foreground"><strong>Proposed Angle:</strong> {(nextGenContent as any).pitchFramework.proposedApproach}</p>
                            <p className="text-sm text-muted-foreground"><strong>2-Week Falsifiable Next Step:</strong> {(nextGenContent as any).pitchFramework.nextStep}</p>
                          </div>
                        )}
                        {(nextGenContent as any).experimentDesign?.hypothesis && (
                          <div className="pt-3 border-t border-amber-500/20 space-y-1.5">
                            <p className="text-xs font-semibold uppercase tracking-wide text-amber-400">Minimal Viable Experiment: {(nextGenContent as any).experimentDesign.title}</p>
                            <p className="text-sm text-muted-foreground"><strong>Hypothesis:</strong> {(nextGenContent as any).experimentDesign.hypothesis}</p>
                            <p className="text-sm text-muted-foreground"><strong>Method:</strong> {(nextGenContent as any).experimentDesign.method}</p>
                            <p className="text-xs text-muted-foreground"><strong>Falsification Criteria:</strong> {(nextGenContent as any).experimentDesign.successCriteria}</p>
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  </section>
                )}

                {/* Resources (with links) */}
                {nextGenContent.resources && nextGenContent.resources.length > 0 && (
                  <section>
                    <div className="flex items-center gap-2 mb-4">
                      <ExternalLink className="h-5 w-5 text-emerald-500" />
                      <h2 className="text-xl font-semibold">Research Resources</h2>
                    </div>
                    <div className="space-y-2">
                      {nextGenContent.resources.map((resource: any, i: number) => (
                        <Card key={i} className="hover:border-emerald-500/50 transition-colors" data-testid={`card-nextgen-resource-${i}`}>
                          <CardContent className="p-4 flex items-start gap-3">
                            <Badge variant="outline" className="text-xs shrink-0">{resource.type}</Badge>
                            <div className="min-w-0 flex-1">
                              {resource.url ? (
                                <a href={resource.url} target="_blank" rel="noopener noreferrer"
                                  className="font-medium break-words [overflow-wrap:anywhere] hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors flex items-center gap-1">
                                  {resource.title}
                                  <ExternalLink className="h-3 w-3 shrink-0" />
                                </a>
                              ) : (
                                <p className="font-medium break-words [overflow-wrap:anywhere]">{resource.title}</p>
                              )}
                              <p className="text-sm text-muted-foreground break-words [overflow-wrap:anywhere]">{resource.description}</p>
                            </div>
                          </CardContent>
                        </Card>
                      ))}
                    </div>
                  </section>
                )}

                {/* Community Forums */}
                {(nextGenContent as any).communityForums && (nextGenContent as any).communityForums.length > 0 && (
                  <section>
                    <div className="flex items-center gap-2 mb-4">
                      <Users className="h-5 w-5 text-blue-500" />
                      <h2 className="text-xl font-semibold">Community & Discussions</h2>
                    </div>
                    <div className="space-y-2">
                      {(nextGenContent as any).communityForums.map((forum: any, i: number) => (
                        <Card key={i} className="border-blue-500/20 bg-blue-500/5 hover:border-blue-500/50 transition-colors" data-testid={`card-forum-${i}`}>
                          <CardContent className="p-4 flex items-start gap-3">
                            <Users className="h-4 w-4 text-blue-500 shrink-0 mt-0.5" />
                            <div className="min-w-0 flex-1">
                              {forum.url ? (
                                <a href={forum.url} target="_blank" rel="noopener noreferrer"
                                  className="font-medium break-words [overflow-wrap:anywhere] hover:text-blue-600 dark:hover:text-blue-400 transition-colors flex items-center gap-1">
                                  {forum.name}
                                  <ExternalLink className="h-3 w-3 shrink-0" />
                                </a>
                              ) : (
                                <p className="font-medium break-words [overflow-wrap:anywhere]">{forum.name}</p>
                              )}
                              <p className="text-sm text-muted-foreground break-words [overflow-wrap:anywhere]">{forum.description}</p>
                            </div>
                          </CardContent>
                        </Card>
                      ))}
                    </div>
                  </section>
                )}

                {/* Pioneer Idea Board */}
                <section className="min-w-0 w-full" data-testid="section-idea-board">
                  <div className="flex items-center gap-2 mb-4">
                    <Star className="h-5 w-5 text-amber-500 shrink-0" />
                    <h2 className="text-xl font-semibold">Pioneer Idea Board</h2>
                    <Badge className="bg-amber-500/20 text-amber-700 dark:text-amber-400 text-xs border-amber-500/30">Nova Coins</Badge>
                  </div>

                  {/* Nova Coin Balance */}
                  {novaCoinsData !== undefined && (
                    <div className="flex items-center gap-2 mb-4 p-3 rounded-lg bg-amber-500/10 border border-amber-500/20">
                      <Coins className="h-4 w-4 text-amber-500 shrink-0" />
                      <span className="text-sm font-medium">Your Nova Coins: <span className="text-amber-600 dark:text-amber-400 font-bold">{novaCoinsData?.totalCoins ?? 0}</span></span>
                      <span className="text-xs text-muted-foreground ml-auto">(valueless — for attribution only)</span>
                    </div>
                  )}

                  <p className="text-sm text-muted-foreground mb-4 leading-relaxed">
                    Submit an original research idea or theoretical direction. Each submission is timestamped and permanently attributed to you. You earn 1 Nova Coin per idea — they have no monetary value, but represent your Pioneer status in this community of knowledge builders.
                  </p>

                  {/* Submitted Ideas */}
                  {topicIdeas.length > 0 && (
                    <div className="space-y-3 mb-4">
                      <p className="text-sm font-medium text-muted-foreground">{topicIdeas.length} community idea{topicIdeas.length !== 1 ? "s" : ""} submitted for this topic:</p>
                      {topicIdeas.map((idea) => (
                        <Card key={idea.id} className="border-amber-500/20 bg-amber-500/5" data-testid={`card-idea-${idea.id}`}>
                          <CardContent className="p-4 space-y-2">
                            <div className="flex items-start justify-between gap-2">
                              <p className="font-medium text-sm break-words [overflow-wrap:anywhere]">{idea.title}</p>
                              <div className="flex items-center gap-1 shrink-0">
                                <Badge className="bg-amber-500/20 text-amber-700 dark:text-amber-400 border-amber-500/30 text-xs">Pioneer</Badge>
                              </div>
                            </div>
                            <p className="text-sm text-muted-foreground break-words [overflow-wrap:anywhere]">{idea.description}</p>
                            <div className="flex items-center justify-between text-xs text-muted-foreground">
                              <span className="flex items-center gap-1">
                                <span className="font-medium" data-testid={`text-idea-author-${idea.id}`}>
                                  {idea.username || "Anonymous Pioneer"}
                                </span>
                                <span>·</span>
                                <span>{new Date(idea.submittedAt).toLocaleDateString()}</span>
                              </span>
                              <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400">
                                <Coins className="h-3 w-3" />
                                <span>+1 Nova Coin</span>
                              </span>
                            </div>
                          </CardContent>
                        </Card>
                      ))}
                    </div>
                  )}

                  {/* Submit Idea Form */}
                  {justSubmittedIdea ? (
                    <Card className="border-amber-500/30 bg-gradient-to-br from-amber-500/10 to-yellow-500/10">
                      <CardContent className="p-6 text-center space-y-2">
                        <Sparkles className="h-8 w-8 text-amber-500 mx-auto" />
                        <p className="font-semibold text-amber-700 dark:text-amber-400">Pioneer Attribution Recorded!</p>
                        <p className="text-sm text-muted-foreground">Your idea has been timestamped and attributed to you. You earned 1 Nova Coin.</p>
                        <Button variant="outline" size="sm" onClick={() => setJustSubmittedIdea(false)} data-testid="button-submit-another">
                          Submit Another Idea
                        </Button>
                      </CardContent>
                    </Card>
                  ) : showIdeaForm ? (
                    <Card className="border-amber-500/20">
                      <CardContent className="p-4 sm:p-6 space-y-4">
                        <div className="space-y-2">
                          <label className="text-sm font-medium">Idea Title</label>
                          <Input
                            placeholder="A concise title for your research idea..."
                            value={ideaTitle}
                            onChange={(e) => setIdeaTitle(e.target.value)}
                            data-testid="input-idea-title"
                          />
                        </div>
                        <div className="space-y-2">
                          <label className="text-sm font-medium">Description</label>
                          <Textarea
                            placeholder="Describe your original idea, theoretical direction, or novel research approach in detail..."
                            value={ideaDescription}
                            onChange={(e) => setIdeaDescription(e.target.value)}
                            rows={5}
                            data-testid="textarea-idea-description"
                          />
                        </div>
                        <div className="flex gap-2">
                          <Button
                            onClick={() => submitIdeaMutation.mutate()}
                            disabled={submitIdeaMutation.isPending || ideaTitle.trim().length < 5 || ideaDescription.trim().length < 20}
                            className="flex-1 bg-amber-600 hover:bg-amber-700 text-white"
                            data-testid="button-submit-idea"
                          >
                            {submitIdeaMutation.isPending ? (
                              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                            ) : (
                              <Send className="h-4 w-4 mr-2" />
                            )}
                            Submit & Claim Attribution
                          </Button>
                          <Button variant="outline" onClick={() => setShowIdeaForm(false)} data-testid="button-cancel-idea">
                            Cancel
                          </Button>
                        </div>
                        <p className="text-xs text-muted-foreground text-center">Nova Coins are valueless — they exist only to record your Pioneer attribution.</p>
                      </CardContent>
                    </Card>
                  ) : (
                    <Button
                      className="w-full border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-400"
                      variant="outline"
                      onClick={() => setShowIdeaForm(true)}
                      data-testid="button-show-idea-form"
                    >
                      <Star className="h-4 w-4 mr-2" />
                      Submit a Pioneer Idea (+1 Nova Coin)
                    </Button>
                  )}
                </section>

                {/* Mark Complete Button + Linear Navigation for Next Gen */}
                <div className="flex flex-wrap items-center justify-center gap-3 pt-4">
                  <Button
                    onClick={() => selectedUnit && completeLessonMutation.mutate({ unitId: selectedUnit.id })}
                    disabled={completeLessonMutation.isPending}
                    className="bg-purple-600 hover:bg-purple-700"
                    data-testid="button-complete-nextgen"
                  >
                    {completeLessonMutation.isPending ? (
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    ) : (
                      <Sparkles className="h-4 w-4 mr-2" />
                    )}
                    Mark as Explored
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => setShowChat(true)}
                    data-testid="button-ask-ai-nextgen"
                  >
                    <MessageCircle className="h-4 w-4 mr-2" />
                    Discuss ideas with AI Tutor
                  </Button>
                </div>
              </div>
            ) : lessonContent ? (
              /* Standard & Playbook Lesson Content View */
              <div className="space-y-8 w-full min-w-0 max-w-full flex flex-col">
                {depthMode === "first_principles" && (
                  <FirstPrinciplesPanel
                    topicId={topic.id}
                    topicTitle={topic.title}
                    onJumpToUnit={handleJumpToUnitFromIndex}
                    onPracticeWithTutor={(prompt) => {
                      setShowCourseIndex(false);
                      setShowScratchSheet(false);
                      setTutorMode("socratic");
                      setChatInitialDraft(prompt);
                      setShowChat(true);
                    }}
                  />
                )}
                {/* Listen Button / Audio Player + Course Roadtrip Preloader */}
                <div className="flex flex-col items-center gap-2">
                  <TTSButton
                    text={
                      lessonSections.length > 0
                        ? `${selectedUnit.title}. ${lessonSections.map((s) => `${s.label}. ${s.text}`).join(" ")}`
                        : `${selectedUnit.title}. ${lessonContent.concept || ""}. ${lessonContent.analogy || ""}. ${lessonContent.example?.title || ""}. ${lessonContent.example?.content || ""}`
                    }
                    unitId={selectedUnit.id}
                    topicId={topic.id}
                    unitTitle={selectedUnit.title}
                    courseTitle={topic.title}
                    showLabel
                    variant="outline"
                    size="default"
                    sections={lessonSections}
                    className={lessonSections.length > 0 ? "w-full" : undefined}
                  />
                  {courseAudioUnits.length > 0 && (
                    <CourseAudioBar
                      topicId={topic.id}
                      courseTitle={topic.title}
                      units={courseAudioUnits}
                      currentUnitId={selectedUnit.id}
                      audioPreloadMode={topicPrefs?.audioPreloadMode || "off"}
                      onAudioPreloadModeChange={(mode) => {
                        void saveTopicPrefs({ audioPreloadMode: mode });
                      }}
                    />
                  )}
                </div>

                {(quizFirst || depthMode === "speed_run" || contentView === "skim") && (
                  <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm flex flex-wrap items-center justify-between gap-3" data-testid="banner-speed-run">
                    <span>
                      {contentView === "skim" ? (
                        <>
                          <strong>Skim view active:</strong> showing takeaways &amp; quiz. Switch to Full view to read Concept, Analogy &amp; Examples.
                        </>
                      ) : (
                        <>
                          <strong>Speed-run:</strong> skim takeaways, then quiz yourself. Deep content is optional.
                        </>
                      )}
                    </span>
                    <div className="flex items-center gap-2">
                      {contentView === "skim" && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setContentView("full");
                            saveTopicPrefs({ contentView: "full" });
                          }}
                          data-testid="button-banner-show-full"
                        >
                          Show Full Content
                        </Button>
                      )}
                      <Button size="sm" variant="secondary" onClick={generateQuiz} disabled={quizGenerating}>
                        {quizGenerating ? <Loader2 className="h-3 w-3 animate-spin" /> : "Quiz now"}
                      </Button>
                    </div>
                  </div>
                )}

                {depthMode === "survey" && contentView === "full" && (
                  <div
                    className="rounded-lg border border-cyan-500/30 bg-cyan-500/5 p-3 text-sm flex flex-wrap items-center justify-between gap-3"
                    data-testid="banner-survey-mode"
                  >
                    <span>
                      <strong>Survey Mode (Intuition First):</strong> Key Takeaways, plain-English Analogy, and Visual Map lead this lesson. Dense formal derivations &amp; worked examples stay tucked until you want them.
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        onClick={() => setShowSurveyFormalism((v) => !v)}
                        data-testid="button-toggle-survey-formalism"
                      >
                        {showSurveyFormalism ? "Hide Formalism" : "Expand Derivation & Example"}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 text-xs"
                        onClick={() => replanDepth("standard")}
                      >
                        Standard
                      </Button>
                    </div>
                  </div>
                )}

                {depthMode === "deep" && contentView === "full" && (
                  <div
                    className="rounded-lg border border-purple-500/30 bg-purple-500/5 p-3 text-sm flex flex-wrap items-center justify-between gap-3"
                    data-testid="banner-deep-mode"
                  >
                    <span>
                      <strong>Deep Rigor Mode:</strong> Full mathematical derivations, code examples, and primary literature (&ldquo;Go Deeper&rdquo;) are expanded automatically below.
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs shrink-0"
                      onClick={() => replanDepth("standard")}
                    >
                      Switch to Standard
                    </Button>
                  </div>
                )}

                {blankSheetActive ? (
                  <div
                    className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm flex flex-wrap items-center justify-between gap-3"
                    data-testid="banner-blank-sheet-active"
                  >
                    <span>
                      <strong>Blank Sheet Mode Active:</strong> Lesson text (Concept, Analogy, Example) is hidden so you can teach the concept to yourself from scratch in the Feynman Blank Sheet below.
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setBlankSheetActive(false)}
                      data-testid="button-exit-blank-sheet"
                    >
                      Peek at Lesson Reference
                    </Button>
                  </div>
                ) : (
                  <>
                {/* Key Takeaways Section */}
                {lessonContent.keyTakeaways && lessonContent.keyTakeaways.length > 0 && (() => {
                  const ktIdx = sectionIndexMap["Key Takeaways"] ?? -1;
                  const ktActive = isTtsSpeaking && ktIdx >= 0 && currentSectionIndex === ktIdx;
                  return (
                  <section
                    className={cn("min-w-0 w-full group transition-all", ktActive && "border-l-2 border-primary pl-3 -ml-3")}
                    data-testid="section-key-takeaways"
                  >
                    <div className="flex items-center gap-2 mb-3">
                      <Star className="h-5 w-5 text-amber-500 shrink-0" />
                      <h2 className="text-xl font-semibold flex-1">Key Takeaways</h2>
                      {lessonSections.length > 0 && ktIdx >= 0 && (
                        <button
                          type="button"
                          onClick={() => speakSections(lessonSections, ktIdx)}
                          className={cn(
                            "inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs transition-colors",
                            ktActive
                              ? "bg-primary/15 text-primary font-medium"
                              : "text-muted-foreground hover:bg-muted hover:text-foreground"
                          )}
                          title="Listen from here"
                          data-testid="button-tts-section-takeaways"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                          <span>{ktActive ? "Playing" : "Listen"}</span>
                        </button>
                      )}
                    </div>
                    <Card className="border-amber-500/20 bg-amber-500/5 overflow-hidden w-full">
                      <CardContent className="p-4 sm:p-5 overflow-hidden">
                        <ul className="space-y-2">
                          {lessonContent.keyTakeaways.map((takeaway: string, i: number) => (
                            <li key={i} className="flex items-start gap-2 text-sm" data-testid={`text-takeaway-${i}`}>
                              <Check className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
                              <LessonMarkdown
                                text={takeaway}
                                className="text-muted-foreground break-words [overflow-wrap:anywhere]"
                              />
                            </li>
                          ))}
                        </ul>
                      </CardContent>
                    </Card>
                  </section>
                  );
                })()}

                {/* In Survey Mode, surface Analogy ("Think of it like...") ABOVE dense Concept derivation */}
                {contentView === "full" && depthMode === "survey" && lessonContent.analogy && (() => {
                  const aIdx = sectionIndexMap["Analogy"] ?? -1;
                  const aActive = isTtsSpeaking && aIdx >= 0 && currentSectionIndex === aIdx;
                  return (
                  <section className={cn("min-w-0 w-full group transition-all", aActive && "border-l-2 border-primary pl-3 -ml-3")}>
                    <div className="flex items-center gap-2 mb-4">
                      <Lightbulb className="h-5 w-5 text-yellow-500 shrink-0" />
                      <h2 className="text-xl font-semibold flex-1">Think of it like...</h2>
                      <Badge variant="outline" className="text-[10px] border-yellow-500/40 text-yellow-400">
                        Intuitive Mental Model
                      </Badge>
                      {lessonSections.length > 0 && aIdx >= 0 && (
                        <button
                          type="button"
                          onClick={() => speakSections(lessonSections, aIdx)}
                          className={cn(
                            "inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs transition-colors",
                            aActive
                              ? "bg-primary/15 text-primary font-medium"
                              : "text-muted-foreground hover:bg-muted hover:text-foreground"
                          )}
                          title="Listen from here"
                          data-testid="button-tts-section-analogy-survey"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                          <span>{aActive ? "Playing" : "Listen"}</span>
                        </button>
                      )}
                    </div>
                    <Card className="border-yellow-500/20 bg-yellow-500/5 overflow-hidden w-full">
                      <CardContent className="p-4 sm:p-6 overflow-hidden">
                        <LessonMarkdown
                          text={lessonContent.analogy}
                          className="space-y-3 text-muted-foreground break-words [overflow-wrap:anywhere] [word-break:break-word]"
                        />
                      </CardContent>
                    </Card>
                  </section>
                  );
                })()}

                {/* In Survey Mode, show Visual Map right after Analogy, then offer a 1-click Formal Derivation expander */}
                {contentView === "full" && depthMode === "survey" && (lessonContent.concept || lessonContent.example?.content) && !showSurveyFormalism && (
                  <div className="rounded-lg border border-dashed border-cyan-500/35 bg-cyan-500/5 p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5 text-xs">
                      <p className="font-semibold text-foreground">
                        Ready for the formal Concept derivation &amp; Worked Example?
                      </p>
                      <p className="text-muted-foreground">
                        Hidden by default in Survey Mode so you can lock in the intuition &amp; visual map first.
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs shrink-0 border-cyan-500/40 text-cyan-600 dark:text-cyan-400"
                      onClick={() => setShowSurveyFormalism(true)}
                      data-testid="button-expand-survey-formalism"
                    >
                      <ChevronDown className="h-3.5 w-3.5 mr-1" />
                      Show Concept &amp; Worked Example
                    </Button>
                  </div>
                )}

                {/* Concept Section */}
                {contentView === "full" && (depthMode !== "survey" || showSurveyFormalism) && lessonContent.concept && (() => {
                  const cIdx = sectionIndexMap["Concept"] ?? -1;
                  const cActive = isTtsSpeaking && cIdx >= 0 && currentSectionIndex === cIdx;
                  return (
                  <section className={cn("min-w-0 w-full group transition-all", cActive && "border-l-2 border-primary pl-3 -ml-3")}>
                    <div className="flex items-center gap-2 mb-4">
                      <BookOpen className="h-5 w-5 text-primary shrink-0" />
                      <h2 className="text-xl font-semibold flex-1">Concept</h2>
                      {lessonSections.length > 0 && cIdx >= 0 && (
                        <button
                          type="button"
                          onClick={() => speakSections(lessonSections, cIdx)}
                          className={cn(
                            "inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs transition-colors",
                            cActive
                              ? "bg-primary/15 text-primary font-medium"
                              : "text-muted-foreground hover:bg-muted hover:text-foreground"
                          )}
                          title="Listen from here"
                          data-testid="button-tts-section-concept"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                          <span>{cActive ? "Playing" : "Listen"}</span>
                        </button>
                      )}
                    </div>
                    <Card className="overflow-hidden w-full">
                      <CardContent className="p-4 sm:p-6 overflow-hidden">
                        <LessonMarkdown
                          text={lessonContent.concept}
                          className="space-y-3 text-muted-foreground break-words [overflow-wrap:anywhere] [word-break:break-word]"
                          onExplainEquation={handleExplainEquation}
                        />
                      </CardContent>
                    </Card>
                  </section>
                  );
                })()}

                {/* Mermaid Visual Diagram Selection */}
                {lessonContent.mermaidDiagram && (
                  <section className="min-w-0 w-full group transition-all">
                    <div className="flex items-center gap-2 mb-4">
                      <Sparkles className="h-5 w-5 text-indigo-500 shrink-0" />
                      <h2 className="text-xl font-semibold flex-1">Visual Map</h2>
                    </div>
                    <Card className="overflow-hidden w-full bg-indigo-500/5 border-indigo-500/20">
                      <CardContent className="p-4 sm:p-6 overflow-hidden">
                        <MermaidDiagram chart={lessonContent.mermaidDiagram} />
                      </CardContent>
                    </Card>
                  </section>
                )}

                {/* Analogy Section (in Standard / Deep mode) */}
                {contentView === "full" && depthMode !== "survey" && lessonContent.analogy && (() => {
                  const aIdx = sectionIndexMap["Analogy"] ?? -1;
                  const aActive = isTtsSpeaking && aIdx >= 0 && currentSectionIndex === aIdx;
                  return (
                  <section className={cn("min-w-0 w-full group transition-all", aActive && "border-l-2 border-primary pl-3 -ml-3")}>
                    <div className="flex items-center gap-2 mb-4">
                      <Lightbulb className="h-5 w-5 text-yellow-500 shrink-0" />
                      <h2 className="text-xl font-semibold flex-1">Think of it like...</h2>
                      {lessonSections.length > 0 && aIdx >= 0 && (
                        <button
                          type="button"
                          onClick={() => speakSections(lessonSections, aIdx)}
                          className={cn(
                            "inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs transition-colors",
                            aActive
                              ? "bg-primary/15 text-primary font-medium"
                              : "text-muted-foreground hover:bg-muted hover:text-foreground"
                          )}
                          title="Listen from here"
                          data-testid="button-tts-section-analogy"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                          <span>{aActive ? "Playing" : "Listen"}</span>
                        </button>
                      )}
                    </div>
                    <Card className="border-yellow-500/20 bg-yellow-500/5 overflow-hidden w-full">
                      <CardContent className="p-4 sm:p-6 overflow-hidden">
                        <LessonMarkdown
                          text={lessonContent.analogy}
                          className="space-y-3 text-muted-foreground break-words [overflow-wrap:anywhere] [word-break:break-word]"
                        />
                      </CardContent>
                    </Card>
                  </section>
                  );
                })()}

                {/* Example Section */}
                {contentView === "full" && (depthMode !== "survey" || showSurveyFormalism) && lessonContent.example?.content && (() => {
                  const exLabel = lessonContent.example.title || "Example";
                  const exIdx = sectionIndexMap[exLabel] ?? -1;
                  const exActive = isTtsSpeaking && exIdx >= 0 && currentSectionIndex === exIdx;
                  return (
                  <section className={cn("min-w-0 w-full group transition-all", exActive && "border-l-2 border-primary pl-3 -ml-3")}>
                    <div className="flex items-center gap-2 mb-4">
                      <Sparkles className="h-5 w-5 text-blue-500 shrink-0" />
                      <h2 className="text-xl font-semibold break-words [overflow-wrap:anywhere] flex-1">{lessonContent.example.title || "Example"}</h2>
                      {lessonSections.length > 0 && exIdx >= 0 && (
                        <button
                          type="button"
                          onClick={() => speakSections(lessonSections, exIdx)}
                          className={cn(
                            "inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs transition-colors shrink-0",
                            exActive
                              ? "bg-primary/15 text-primary font-medium"
                              : "text-muted-foreground hover:bg-muted hover:text-foreground"
                          )}
                          title="Listen from here"
                          data-testid="button-tts-section-example"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                          <span>{exActive ? "Playing" : "Listen"}</span>
                        </button>
                      )}
                    </div>
                    <Card className="border-blue-500/20 bg-blue-500/5 overflow-hidden w-full">
                      <CardContent className="p-4 sm:p-6 space-y-4 overflow-hidden">
                        <LessonMarkdown
                          text={lessonContent.example.content}
                          className="space-y-3 text-muted-foreground break-words [overflow-wrap:anywhere] [word-break:break-word]"
                          onExplainEquation={handleExplainEquation}
                        />
                        {lessonContent.example.code && (
                          <div className="mt-4 w-full min-w-0">
                            <CodeSandbox
                              code={lessonContent.example.code}
                              title={lessonContent.example.title || selectedUnit.title}
                            />
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  </section>
                  );
                })()}

                {/* Structured Playbook / Custom Sections (when present on capstone or agent-authored units) */}
                {Array.isArray((lessonContent as any).sections) && (lessonContent as any).sections.length > 0 && (
                  <AgentPlaybookView
                    content={lessonContent as any}
                    unitTitle={selectedUnit.title}
                    allSections={lessonSections}
                    sectionIndexMap={sectionIndexMap}
                  />
                )}
                  </>
                )}

                {/* Free Offline Socratic Self-Study Prompts (auto-opens in Socratic tutor mode, no AI key needed) */}
                <SocraticSelfStudy
                  unitId={selectedUnit.id}
                  unitTitle={selectedUnit.title}
                  lessonContent={lessonContent}
                  defaultOpen={tutorMode === "socratic"}
                  onContinueWithAiSocratic={(prompt) => {
                    setTutorMode("socratic");
                    saveTopicPrefs({ tutorMode: "socratic" });
                    setChatInitialDraft(prompt);
                    setShowChat(true);
                  }}
                />

                {/* Feynman Blank Sheet & Study Notebook (works offline + exports Word/Markdown + connects to Feynman AI) */}
                <FeynmanBlankSheet
                  topicTitle={topic.title}
                  unit={{
                    id: selectedUnit.id,
                    title: selectedUnit.title,
                    difficulty: selectedUnit.difficulty,
                  }}
                  lessonContent={lessonContent}
                  blankSheetActive={blankSheetActive}
                  onToggleBlankSheet={setBlankSheetActive}
                  onTeachAiStudent={(draft) => {
                    setTutorMode("feynman");
                    saveTopicPrefs({ tutorMode: "feynman" });
                    setChatInitialDraft(draft);
                    setShowChat(true);
                  }}
                />

                {/* Cross-links Section */}
                {lessonContent.crossLinks && lessonContent.crossLinks.length > 0 && (() => {
                  const clIdx = sectionIndexMap["Connections"] ?? -1;
                  const clActive = isTtsSpeaking && clIdx >= 0 && currentSectionIndex === clIdx;
                  return (
                  <section className={cn("min-w-0 w-full transition-all", clActive && "border-l-2 border-primary pl-3 -ml-3")}>
                    <div className="flex items-center gap-2 mb-4">
                      <Zap className="h-5 w-5 text-purple-500 shrink-0" />
                      <h2 className="text-xl font-semibold flex-1">Connections to What You Know</h2>
                      {lessonSections.length > 0 && clIdx >= 0 && (
                        <button
                          type="button"
                          onClick={() => speakSections(lessonSections, clIdx)}
                          className={cn(
                            "inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs transition-colors shrink-0",
                            clActive
                              ? "bg-primary/15 text-primary font-medium"
                              : "text-muted-foreground hover:bg-muted hover:text-foreground"
                          )}
                          title="Listen from here"
                          data-testid="button-tts-section-connections"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                          <span>{clActive ? "Playing" : "Listen"}</span>
                        </button>
                      )}
                    </div>
                    <div className="space-y-3">
                      {lessonContent.crossLinks.map((link, i) => {
                        const isCourseLink = link.topicId > 0;
                        const cardInner = (
                          <Card
                            className={cn(
                              "border-purple-500/20 bg-purple-500/5 overflow-hidden w-full",
                              isCourseLink && "transition-colors group-hover:border-purple-500/50 group-hover:bg-purple-500/10 cursor-pointer",
                            )}
                          >
                            <CardContent className="p-3 sm:p-4 overflow-hidden">
                              <div className="flex items-start justify-between gap-2 flex-wrap">
                                <p className="font-medium text-purple-600 dark:text-purple-400 break-words [overflow-wrap:anywhere] [word-break:break-word] flex-1 min-w-0">
                                  {link.topicTitle}
                                </p>
                                {isCourseLink && (
                                  <span
                                    className="inline-flex items-center gap-1 rounded-full border border-purple-500/35 bg-purple-500/10 px-2.5 py-0.5 text-[11px] font-medium text-purple-600 dark:text-purple-300 shrink-0 transition-colors group-hover:bg-purple-500/20 group-hover:border-purple-500/60"
                                    data-testid={`badge-crosslink-course-${link.topicId}`}
                                  >
                                    <BookOpen className="h-3 w-3 shrink-0" />
                                    <span>Open course</span>
                                    <ArrowRight className="h-3 w-3 shrink-0 transition-transform group-hover:translate-x-0.5" />
                                  </span>
                                )}
                              </div>
                              <p className="text-sm text-muted-foreground mt-1.5 break-words [overflow-wrap:anywhere] [word-break:break-word]">
                                {link.connection}
                              </p>
                            </CardContent>
                          </Card>
                        );
                        return isCourseLink ? (
                          <Link
                            key={i}
                            href={courseUrl(link.topicId, link.topicTitle)}
                            title={`Open the "${link.topicTitle}" course`}
                            className="block group"
                          >
                            {cardInner}
                          </Link>
                        ) : (
                          <div key={i}>{cardInner}</div>
                        );
                      })}
                    </div>
                  </section>
                  );
                })()}

                {/* Quiz Section — on-demand generation when empty */}
                {(() => {
                  const activeQuiz =
                    onDemandQuiz ||
                    (lessonContent.quiz && lessonContent.quiz.length > 0 ? lessonContent.quiz : null);
                  const quizBlock = !activeQuiz ? (
                  <section className={cn("min-w-0 w-full", quizFirst && "order-first")} data-testid="section-generate-quiz">
                    <div className="flex items-center gap-2 mb-4">
                      <Brain className="h-5 w-5 text-primary shrink-0" />
                      <h2 className="text-xl font-semibold">Check Your Understanding</h2>
                      {(quizFirst || depthMode === "speed_run") && (
                        <Badge variant="secondary" className="text-[10px]">Speed-run</Badge>
                      )}
                    </div>
                    <Card className="overflow-hidden w-full border-primary/20">
                      <CardContent className="p-4 sm:p-6 space-y-3">
                        <p className="text-sm text-muted-foreground">
                          Quizzes are generated on demand from this lesson — tailored to what you just read, not generic bank questions.
                        </p>
                        <Button
                          onClick={generateQuiz}
                          disabled={quizGenerating}
                          className="w-full"
                          data-testid="button-generate-quiz"
                        >
                          {quizGenerating ? (
                            <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                          ) : (
                            <Brain className="h-4 w-4 mr-2" />
                          )}
                          Generate Quiz
                        </Button>
                      </CardContent>
                    </Card>
                  </section>
                  ) : (
                  <section className={cn("min-w-0 w-full", quizFirst && "order-first")} data-testid="section-quiz">
                    <div className="flex items-center gap-2 mb-4">
                      <Brain className="h-5 w-5 text-primary shrink-0" />
                      <h2 className="text-xl font-semibold">Check Your Understanding</h2>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="ml-auto text-xs"
                        onClick={generateQuiz}
                        disabled={quizGenerating}
                        data-testid="button-regenerate-quiz"
                      >
                        {quizGenerating ? <Loader2 className="h-3 w-3 animate-spin" /> : "New quiz"}
                      </Button>
                    </div>
                    <Card className="overflow-hidden w-full">
                      <CardContent className="p-4 sm:p-6 space-y-6 overflow-hidden">
                        {activeQuiz.map((q, qIndex) => (
                          <div key={qIndex} className="space-y-3">
                            <p className="font-medium break-words [overflow-wrap:anywhere]">
                              {qIndex + 1}. <LessonMarkdown text={q.question} inline />
                            </p>
                            <RadioGroup
                              value={quizAnswers[qIndex]?.toString()}
                              onValueChange={(val) => setQuizAnswers(prev => ({ ...prev, [qIndex]: parseInt(val) }))}
                              disabled={quizSubmitted}
                            >
                              {q.options.map((option, oIndex) => (
                                <div 
                                  key={oIndex} 
                                  className={cn(
                                    "flex items-start space-x-3 p-3 rounded-md border transition-colors",
                                    quizSubmitted && oIndex === q.correctIndex && "bg-green-500/10 border-green-500/50",
                                    quizSubmitted && quizAnswers[qIndex] === oIndex && oIndex !== q.correctIndex && "bg-red-500/10 border-red-500/50",
                                    !quizSubmitted && "hover:bg-muted"
                                  )}
                                >
                                  <RadioGroupItem value={oIndex.toString()} id={`q${qIndex}-o${oIndex}`} className="mt-0.5 shrink-0" />
                                  <Label htmlFor={`q${qIndex}-o${oIndex}`} className="flex-1 cursor-pointer break-words [overflow-wrap:anywhere] min-w-0">
                                    <LessonMarkdown text={option} inline />
                                  </Label>
                                  {quizSubmitted && oIndex === q.correctIndex && (
                                    <Check className="h-4 w-4 text-green-500 shrink-0" />
                                  )}
                                  {quizSubmitted && quizAnswers[qIndex] === oIndex && oIndex !== q.correctIndex && (
                                    <X className="h-4 w-4 text-red-500 shrink-0" />
                                  )}
                                </div>
                              ))}
                            </RadioGroup>
                            {quizSubmitted && (
                              <p className="text-sm text-muted-foreground bg-muted p-3 rounded-md break-words [overflow-wrap:anywhere]">
                                {q.explanation}
                              </p>
                            )}
                          </div>
                        ))}
                        
                        {!quizSubmitted && (
                          <Button 
                            onClick={handleSubmitQuiz}
                            disabled={Object.keys(quizAnswers).length < activeQuiz.length}
                            className="w-full"
                            data-testid="button-submit-quiz"
                          >
                            Submit Answers
                            <ArrowRight className="ml-2 h-4 w-4" />
                          </Button>
                        )}
                      </CardContent>
                    </Card>
                  </section>
                  );
                  return quizBlock;
                })()}

                {/* Go Deeper: External Resources */}
                {lessonContent.externalResources && lessonContent.externalResources.length > 0 && (
                  <section className="min-w-0 w-full" data-testid="section-external-resources">
                    <button
                      type="button"
                      aria-expanded={showResources}
                      className="flex items-center justify-between gap-3 w-full text-left rounded-xl border border-emerald-500/25 bg-emerald-500/5 hover:bg-emerald-500/10 hover:border-emerald-500/45 px-4 py-3 transition-colors group"
                      onClick={() => setShowResources(r => !r)}
                      data-testid="button-toggle-resources"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <ExternalLink className="h-5 w-5 text-emerald-500 shrink-0" />
                        <div className="min-w-0">
                          <h2 className="text-lg font-semibold leading-tight">Go Deeper</h2>
                          <p className="text-xs text-muted-foreground">
                            Curated papers, courses, books &amp; videos for further reading
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Badge
                          variant="outline"
                          className="text-xs border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300"
                        >
                          {showResources ? "Hide" : "Show"} {lessonContent.externalResources.length}{" "}
                          {lessonContent.externalResources.length === 1 ? "resource" : "resources"}
                        </Badge>
                        {showResources
                          ? <ChevronUp className="h-4 w-4 text-emerald-500 shrink-0" />
                          : <ChevronDown className="h-4 w-4 text-emerald-500 shrink-0" />
                        }
                      </div>
                    </button>
                    <AnimatePresence>
                      {showResources && (
                        <motion.div
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: "auto" }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={{ duration: 0.2 }}
                          className="overflow-hidden"
                        >
                          <div className="space-y-3 mt-3">
                            {lessonContent.externalResources.map((resource: any, i: number) => {
                              const typeIcon = resource.type === "video"
                                ? <Video className="h-4 w-4 shrink-0 text-red-500" />
                                : resource.type === "course"
                                ? <GraduationCap className="h-4 w-4 shrink-0 text-blue-500" />
                                : resource.type === "paper"
                                ? <FileText className="h-4 w-4 shrink-0 text-purple-500" />
                                : resource.type === "forum"
                                ? <Users className="h-4 w-4 shrink-0 text-orange-500" />
                                : resource.type === "tool"
                                ? <Wrench className="h-4 w-4 shrink-0 text-gray-500" />
                                : resource.type === "encyclopedia"
                                ? <BookOpen className="h-4 w-4 shrink-0 text-cyan-500" />
                                : <Globe className="h-4 w-4 shrink-0 text-emerald-500" />;
                              return (
                                <Card key={i} className="border-emerald-500/20 bg-emerald-500/5 overflow-hidden w-full hover:border-emerald-500/50 transition-colors" data-testid={`card-resource-${i}`}>
                                  <CardContent className="p-4 overflow-hidden">
                                    <a
                                      href={resource.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="flex items-start gap-3 group"
                                    >
                                      <div className="mt-0.5">{typeIcon}</div>
                                      <div className="flex-1 min-w-0">
                                        <div className="flex items-center gap-2 flex-wrap">
                                          <span className="font-medium text-sm group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition-colors break-words [overflow-wrap:anywhere]">
                                            {resource.title}
                                          </span>
                                          <ExternalLink className="h-3 w-3 text-muted-foreground shrink-0" />
                                        </div>
                                        <p className="text-xs text-muted-foreground mt-1 break-words [overflow-wrap:anywhere]">
                                          {resource.description}
                                        </p>
                                      </div>
                                    </a>
                                  </CardContent>
                                </Card>
                              );
                            })}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </section>
                )}

                {/* Interactive First-Principles & Quantitative Trade-Off Sandbox */}
                <FirstPrinciplesSandbox
                  topicId={topic.id}
                  topicTitle={topic.title}
                  unitId={selectedUnit.id}
                  unitTitle={selectedUnit.title}
                />

                {/* Next-Gen Linear Progression + Inline Breadth/Depth Branching + Agentic Studio */}
                <div className="pt-6 border-t border-border/60 space-y-3" data-testid="unit-footer-navigation">
                  <div className="rounded-lg border border-border/70 bg-muted/30 p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground">
                        Optional AI Actions for This Lesson
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        Uses your connected AI key or subscription in Settings
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-auto py-2 px-3 flex flex-col items-start text-left gap-0.5"
                        disabled={navigateBranchMutation.isPending}
                        onClick={() => navigateBranchMutation.mutate({ unitId: selectedUnit.id, direction: "depth" })}
                        data-testid="button-unit-go-deeper"
                      >
                        <span className="flex items-center font-medium text-xs">
                          {navigateBranchMutation.isPending ? (
                            <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                          ) : (
                            <Brain className="h-3.5 w-3.5 mr-1.5 text-cyan-400" />
                          )}
                          + Add Depth Branch
                        </span>
                        <span className="text-[10px] font-normal text-muted-foreground whitespace-normal">
                          Generate a deeper follow-up lesson diving into derivations &amp; edge cases
                        </span>
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-auto py-2 px-3 flex flex-col items-start text-left gap-0.5"
                        disabled={navigateBranchMutation.isPending}
                        onClick={() => navigateBranchMutation.mutate({ unitId: selectedUnit.id, direction: "breadth" })}
                        data-testid="button-unit-explore-breadth"
                      >
                        <span className="flex items-center font-medium text-xs">
                          <Compass className="h-3.5 w-3.5 mr-1.5 text-amber-400" />
                          ↔ Add Breadth Bridge
                        </span>
                        <span className="text-[10px] font-normal text-muted-foreground whitespace-normal">
                          Generate a bridge lesson connecting this concept to an adjacent field
                        </span>
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-auto py-2 px-3 flex flex-col items-start text-left gap-0.5"
                        onClick={() => setShowChat(true)}
                        data-testid="button-ask-ai"
                      >
                        <span className="flex items-center font-medium text-xs">
                          <MessageCircle className="h-3.5 w-3.5 mr-1.5 text-emerald-400" />
                          Open AI Tutor Chat
                        </span>
                        <span className="text-[10px] font-normal text-muted-foreground whitespace-normal">
                          Discuss in Direct, Socratic, or Feynman mode &amp; save takeaways to your 3D Map
                        </span>
                      </Button>
                    </div>
                  </div>
                  <div className="flex justify-end">
                    {(() => {
                      const currentIdx = orderedLinearUnits.findIndex((u) => u.id === selectedUnit.id);
                      const nextUnit = currentIdx >= 0 ? orderedLinearUnits[currentIdx + 1] : null;
                      if (!nextUnit) return null;
                      return (
                        <Button
                          size="sm"
                          onClick={() => handleStartUnit(nextUnit)}
                          data-testid="button-next-linear-unit"
                        >
                          Next: {nextUnit.globalStep}. {nextUnit.title.slice(0, 32)}
                          {nextUnit.title.length > 32 ? "…" : ""}
                          <ArrowRight className="h-4 w-4 ml-1.5" />
                        </Button>
                      );
                    })()}
                  </div>
                </div>
              </div>
            ) : (
              <div className="max-w-lg mx-auto text-center py-16 space-y-4">
                <p className="text-sm font-medium text-foreground">
                  Unable to load or generate this lesson right now.
                </p>
                {unitContentError && (
                  <p className="text-xs text-muted-foreground rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
                    {(() => {
                      const raw = (unitContentError as Error)?.message || String(unitContentError);
                      const idx = raw.indexOf("{");
                      if (idx >= 0) {
                        try {
                          const p = JSON.parse(raw.slice(idx));
                          if (p?.message) return String(p.message);
                        } catch { /* fall through */ }
                      }
                      return raw.replace(/^\d{3}:\s*/, "");
                    })()}
                  </p>
                )}
                <div className="flex items-center justify-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void refetchUnitContent()}
                    data-testid="button-retry-unit-content"
                  >
                    <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
                    Try Again
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      setLocation("/settings");
                    }}
                    data-testid="button-unit-error-settings"
                  >
                    Check Credits / AI Settings
                  </Button>
                </div>
              </div>
            )}
          </main>
        </div>

        <AnimatePresence>
          {showChat && (
            <AiChat
              topic={topic}
              unitTitle={selectedUnit.title}
              depthMode={depthMode}
              onClose={() => {
                setShowChat(false);
                setChatInitialDraft("");
              }}
              initialTutorMode={tutorMode === "socratic" || tutorMode === "feynman" ? tutorMode : "direct"}
              onTutorModeChange={(mode) => {
                setTutorMode(mode);
                saveTopicPrefs({ tutorMode: mode });
              }}
              initialDraft={chatInitialDraft}
            />
          )}
          {showScratchSheet && (
            <CourseScratchSheet
              topicId={topic.id}
              topicTitle={topic.title}
              activeUnitTitle={selectedUnit.title}
              onClose={() => setShowScratchSheet(false)}
              onSendToTutor={(draft) => {
                setShowScratchSheet(false);
                setChatInitialDraft(`Here are my scratch notes on "${selectedUnit.title}":\n\n${draft}\n\nHelp me refine or pressure-test these ideas.`);
                setShowChat(true);
              }}
            />
          )}
          {showCourseIndex && (
            <CourseIndexDictionary
              topicId={topic.id}
              topicTitle={topic.title}
              activeUnitId={selectedUnit.id}
              initialTab={indexInitialTab}
              initialQuery={indexInitialQuery}
              initialContextSnippet={indexContextSnippet}
              onJumpToUnit={handleJumpToUnitFromIndex}
              onClose={() => {
                setShowCourseIndex(false);
                setIndexInitialQuery("");
                setIndexContextSnippet(undefined);
              }}
            />
          )}
        </AnimatePresence>

        {/* Highlight-to-Define Floating Action Pill */}
        {selectionPrompt && !showCourseIndex && (
          <div className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-40">
            <Button
              type="button"
              size="sm"
              className="rounded-full shadow-lg gap-1.5 text-xs"
              onClick={() => {
                setIndexInitialTab("dictionary");
                setIndexInitialQuery(selectionPrompt.text);
                setIndexContextSnippet(selectionPrompt.context);
                setShowChat(false);
                setShowScratchSheet(false);
                setShowCourseIndex(true);
                setSelectionPrompt(null);
              }}
              data-testid="btn-highlight-define"
            >
              <BookMarked className="h-3.5 w-3.5" />
              Define “{selectionPrompt.text.length > 26 ? `${selectionPrompt.text.slice(0, 24)}…` : selectionPrompt.text}” in course
            </Button>
          </div>
        )}
      </motion.div>
    );
  }

  // Render main outline view
  return (
    <motion.div
      className="min-h-screen bg-background"
      initial={{ opacity: 0, x: 100 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 100 }}
      transition={{ type: "spring", stiffness: 300, damping: 30 }}
    >
      <header className="sticky top-0 z-40 bg-background/80 backdrop-blur-lg border-b border-border">
        <div className="flex items-center gap-4 px-4 py-3 md:px-8">
          <Button
            variant="ghost"
            size="icon"
            onClick={onBack}
            data-testid="button-back"
          >
            <ArrowLeft className="h-5 w-5" />
          </Button>

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              {category && (
                <Badge variant="secondary" className="text-xs">
                  {category.name}
                </Badge>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => saveMutation.mutate()}
                className={cn("h-7 gap-1.5 px-2", isSaved && "text-red-500 border-red-500/50")}
                disabled={!mainCardId || saveMutation.isPending}
                data-testid="button-save-topic-header"
              >
                <Heart className={cn("h-3.5 w-3.5", isSaved && "fill-current")} />
                <span className="text-xs">{isSaved ? "Saved" : "Save"}</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleShareLink(null)}
                className="h-7 gap-1.5 px-2"
                title="Copy shareable link to this course"
                data-testid="button-share-course-header"
              >
                {copiedShareKey === "course" ? (
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                ) : (
                  <Share2 className="h-3.5 w-3.5" />
                )}
                <span className="text-xs">{copiedShareKey === "course" ? "Copied" : "Share"}</span>
              </Button>
            </div>
            <h1 className="text-lg font-semibold truncate">{topic.title}</h1>
          </div>

          <div className="flex items-center gap-3">
                      {userXp && (
              <div className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-full bg-primary/10 border border-primary/20">
                <Trophy className="h-4 w-4 text-primary" />
                <span className="text-sm font-medium">Lvl {userXp.level}</span>
                {xpEarned > 0 && (
                  <Badge variant="secondary" className="text-xs">
                    +{xpEarned} XP
                  </Badge>
                )}
              </div>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setShowChat(false);
                setShowScratchSheet(false);
                setIndexInitialTab("toc");
                setShowCourseIndex((v) => !v);
              }}
              className={cn(
                "h-9 gap-1.5 text-xs",
                showCourseIndex
                  ? "border-primary/60 bg-primary/15 text-primary"
                  : "border-primary/30 text-primary hover:bg-primary/10",
              )}
              title="Open searchable Course Table of Contents & Smart Dictionary (⌘K)"
              data-testid="button-open-course-index"
            >
              <BookMarked className="h-4 w-4" />
              <span className="hidden sm:inline">TOC &amp; Dict</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setShowChat(false);
                setShowCourseIndex(false);
                setShowScratchSheet((v) => !v);
              }}
              className={cn(
                "h-9 gap-1.5 text-xs",
                showScratchSheet
                  ? "border-amber-500/60 bg-amber-500/15 text-amber-600 dark:text-amber-300"
                  : "border-amber-500/30 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10",
              )}
              title="Open free-form per-course Scratch Sheet (notes + doodle canvas)"
              data-testid="button-open-scratch-sheet"
            >
              <StickyNote className="h-4 w-4" />
              <span className="hidden sm:inline">Scratch Sheet</span>
            </Button>
            <Button
              variant="outline"
              size="icon"
              onClick={() => {
                setShowScratchSheet(false);
                setShowChat((v) => !v);
              }}
              title="Open AI Tutor Studio"
              data-testid="button-open-ai-chat"
            >
              <MessageCircle className="h-5 w-5" />
            </Button>
          </div>
        </div>
      </header>

      <main className="px-4 py-6 md:px-8 md:py-8">
        <div className="max-w-3xl mx-auto">
          {/* Phase 9 adaptive learning chrome */}
          <div className="mb-6 space-y-3" data-testid="adaptive-learning-chrome">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold mr-1">Depth</span>
              {DEPTH_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  title={m.hint}
                  disabled={replanLoading}
                  onClick={() => replanDepth(m.id)}
                  className={cn(
                    "text-xs px-2.5 py-1 rounded-full border transition-colors",
                    depthMode === m.id
                      ? "bg-primary text-primary-foreground border-primary"
                      : "border-border text-muted-foreground hover:border-primary/40 hover:text-foreground",
                    replanLoading && "opacity-60"
                  )}
                  data-testid={`chip-depth-${m.id}`}
                >
                  {m.label}
                </button>
              ))}
              <span className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold ml-2 mr-1">Tutor</span>
              {TUTOR_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  title={m.hint}
                  onClick={() => {
                    setTutorMode(m.id);
                    saveTopicPrefs({ tutorMode: m.id });
                    if (m.id !== "direct") setShowChat(true);
                  }}
                  className={cn(
                    "text-xs px-2.5 py-1 rounded-full border transition-colors",
                    tutorMode === m.id
                      ? "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40"
                      : "border-border text-muted-foreground hover:border-amber-500/40 hover:text-foreground"
                  )}
                  data-testid={`chip-tutor-${m.id}`}
                >
                  {m.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setShowModeGuide((v) => !v)}
                className={cn(
                  "text-xs inline-flex items-center gap-1 px-2.5 py-1 rounded-full border transition-colors",
                  showModeGuide
                    ? "bg-indigo-500/15 text-indigo-300 border-indigo-500/40"
                    : "border-border text-muted-foreground hover:border-indigo-500/40 hover:text-foreground"
                )}
                title="Explain what Depth (Survey, Standard, Deep, Speed) and Tutor (Direct, Socratic, Feynman) modes do"
                data-testid="button-toggle-mode-guide"
              >
                <HelpCircle className="h-3.5 w-3.5" />
                <span>What do these mean?</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = contentView === "full" ? "skim" : "full";
                  setContentView(next);
                  saveTopicPrefs({ contentView: next });
                }}
                className={cn(
                  "text-xs px-2.5 py-1 rounded-full border transition-colors ml-auto",
                  contentView === "skim"
                    ? "bg-secondary text-foreground border-primary/30"
                    : "border-border text-muted-foreground"
                )}
                data-testid="chip-content-view"
              >
                {contentView === "skim" ? "Skim view" : "Full view"}
              </button>
            </div>

            {/* Optional Per-Topic Technical Level Context (steers AI chat & Depth/Breadth branches for THIS topic only) */}
            <div
              className="flex flex-wrap items-center gap-1.5 text-xs"
              data-testid="strip-topic-technical-level"
            >
              <span
                className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold mr-1"
                title="Optional: calibrate AI tutor chats and new Depth/Breadth units specifically to your comfort level in this topic"
              >
                Topic Level (optional)
              </span>
              {(
                [
                  { id: null, label: "Auto" },
                  { id: "beginner", label: "Beginner" },
                  { id: "intermediate", label: "Intermediate" },
                  { id: "advanced", label: "Advanced" },
                  { id: "expert", label: "Expert" },
                ] as const
              ).map((lvl) => {
                const active = topicTechnicalLevel === lvl.id;
                return (
                  <button
                    key={lvl.label}
                    type="button"
                    onClick={() => {
                      setTopicTechnicalLevel(lvl.id);
                      saveTopicPrefs({ technicalLevel: lvl.id });
                    }}
                    className={cn(
                      "text-[11px] px-2.5 py-0.5 rounded-full border transition-colors",
                      active
                        ? "border-cyan-500/50 bg-cyan-500/15 text-cyan-600 dark:text-cyan-300 font-medium"
                        : "border-border/70 text-muted-foreground hover:text-foreground hover:border-cyan-500/30",
                    )}
                    data-testid={`chip-topic-level-${lvl.id || "auto"}`}
                  >
                    {lvl.label}
                  </button>
                );
              })}
              <span className="text-[11px] text-muted-foreground/80 hidden sm:inline ml-1">
                · tunes AI chat &amp; Depth/Breadth branches for this topic
              </span>
            </div>

            {/* Active Depth & Tutor Status Summary — always visible so mode clicks have immediate, clear feedback */}
            <div
              className="rounded-lg border border-border/70 bg-muted/35 px-3 py-2 text-xs text-muted-foreground flex flex-wrap items-center justify-between gap-2"
              data-testid="strip-active-mode-status"
            >
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>
                  <strong className="text-foreground">
                    Depth ({DEPTH_MODES.find((d) => d.id === depthMode)?.label || "Standard"}):
                  </strong>{" "}
                  {depthMode === "survey"
                    ? "Lessons open with Key Takeaways & plain-English Analogies before dense equations."
                    : depthMode === "deep"
                    ? "Lessons show full derivations and auto-expand Go Deeper primary literature."
                    : depthMode === "speed_run"
                    ? "Lessons jump straight to Key Takeaways & Quiz-First rapid review."
                    : "Balanced lesson flow — Key Takeaways, Concept, Visual Map, Analogy, Worked Example & Quiz."}
                </span>
                <span className="hidden sm:inline text-border">|</span>
                <span>
                  <strong className="text-foreground">
                    Tutor ({TUTOR_MODES.find((t) => t.id === tutorMode)?.label || "Direct"}):
                  </strong>{" "}
                  {tutorMode === "direct"
                    ? "Self-paced reading, audio & in-lesson Feynman Blank Sheet (free, no AI key needed)."
                    : tutorMode === "socratic"
                    ? "Guided-questioning AI chat (uses your AI key/subscription in Settings)."
                    : "Teach-it-yourself Feynman method (built-in Blank Sheet is free; live AI student uses your key in Settings)."}
                </span>
              </div>
              {depthMode !== "standard" && (
                <button
                  type="button"
                  onClick={() => replanDepth("standard")}
                  className="text-[11px] text-primary hover:underline shrink-0"
                  data-testid="button-reset-depth-standard"
                >
                  Reset to Standard
                </button>
              )}
            </div>

            {showModeGuide && (
              <div
                className="rounded-lg border border-indigo-500/35 bg-indigo-500/10 p-3.5 space-y-3 text-xs"
                data-testid="panel-mode-guide"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-indigo-300 flex items-center gap-1.5">
                    <HelpCircle className="h-4 w-4" />
                    Guide to Depth &amp; Tutor Modes
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowModeGuide(false)}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5 rounded-md bg-background/80 p-3 border border-border/60">
                    <div className="font-semibold uppercase tracking-wider text-[11px] text-primary">
                      DEPTH — Live Course &amp; Lesson Pacing (Zero AI Cost)
                    </div>
                    <ul className="space-y-1.5 text-muted-foreground">
                      <li>
                        <strong className="text-foreground">Survey:</strong> Focuses the outline on core intuition stages and leads lessons with Key Takeaways, Analogy &amp; Visual Map (tucking dense derivations behind a 1-click toggle).
                      </li>
                      <li>
                        <strong className="text-foreground">Standard:</strong> Full progression across every stage — Key Takeaways → Concept → Visual Map → Analogy → Worked Example → Quiz.
                      </li>
                      <li>
                        <strong className="text-foreground">Deep:</strong> Unlocks all stages, full mathematical derivations, auto-expands Go Deeper primary literature, and sets the AI Tutor to first-principles rigor.
                      </li>
                      <li>
                        <strong className="text-foreground">Speed:</strong> Built for rapid generalists — unlocks a quick stage-jump bar on the outline and opens lessons in Takeaways + Quiz-First active recall.
                      </li>
                      <li>
                        <strong className="text-foreground">First Principles:</strong> Ultra-stripped-down view isolating only the irreducible axioms, governing equations, limiting cases, and boundary conditions where assumptions break.
                      </li>
                    </ul>
                    <p className="text-[10px] text-muted-foreground pt-1 border-t border-border/50">
                      Need more or fewer total units? Set <strong>Course Length</strong> (Quick 3–5 · Standard 8–12 · Deep 16–24) when creating a course, or click <strong>+ Depth Branch</strong> anytime to append new units.
                    </p>
                  </div>
                  <div className="space-y-1.5 rounded-md bg-background/80 p-3 border border-border/60">
                    <div className="font-semibold uppercase tracking-wider text-[11px] text-amber-400">
                      TUTOR — Controls how you interact &amp; test yourself
                    </div>
                    <ul className="space-y-1.5 text-muted-foreground">
                      <li>
                        <strong className="text-foreground">Direct:</strong> Read and listen to the structured course lessons at your own pace (works immediately for everyone, no AI key needed).
                      </li>
                      <li>
                        <strong className="text-foreground">Socratic:</strong> Opens the AI Learning Studio where the tutor guides you with probing questions instead of giving direct answers (uses your own AI key in Settings).
                      </li>
                      <li>
                        <strong className="text-foreground">Feynman:</strong> Based on Richard Feynman&apos;s method — you teach the concept in plain words! Every lesson includes a built-in <strong>Feynman Blank Sheet &amp; Word (.doc) Study Notebook</strong> (no AI key needed), or you can teach the live AI student in the sidebar.
                      </li>
                    </ul>
                  </div>
                </div>
              </div>
            )}
            {depthMode === "first_principles" && (
              <FirstPrinciplesPanel
                topicId={topic.id}
                topicTitle={topic.title}
                onJumpToUnit={handleJumpToUnitFromIndex}
                onPracticeWithTutor={(prompt) => {
                  setShowCourseIndex(false);
                  setShowScratchSheet(false);
                  setTutorMode("socratic");
                  setChatInitialDraft(prompt);
                  setShowChat(true);
                }}
              />
            )}

            {coursePlan?.planJson?.recommendedOER && coursePlan.planJson.recommendedOER.length > 0 && (
              <div className="rounded-lg border border-border/60 bg-muted/30 p-3 space-y-2 overflow-hidden min-w-0" data-testid="section-oer-links">
                <div className="flex flex-wrap items-start gap-2 text-sm font-medium min-w-0">
                  <span className="inline-flex items-center gap-1.5 shrink-0">
                    <GraduationCap className="h-4 w-4 text-primary shrink-0" />
                    Open resources
                  </span>
                  {coursePlan.planJson.scope && (
                    <Badge
                      variant="outline"
                      className="text-[10px] capitalize whitespace-normal break-words text-left max-w-full leading-snug h-auto py-0.5"
                    >
                      {coursePlan.planJson.scope}
                    </Badge>
                  )}
                </div>
                <div className="flex flex-wrap gap-2 min-w-0">
                  {coursePlan.planJson.recommendedOER.slice(0, 5).map((oer, i) => (
                    <a
                      key={`${oer.url}-${i}`}
                      href={oer.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={oer.reason}
                      className="text-xs inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-border/70 hover:border-primary/40 hover:bg-primary/5 transition-colors max-w-full whitespace-normal break-words"
                    >
                      <ExternalLink className="h-3 w-3 shrink-0" />
                      <span className="break-words">{oer.name}</span>
                    </a>
                  ))}
                </div>
              </div>
            )}

            {topicGoal && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 space-y-2" data-testid="section-goal-milestones">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Target className="h-4 w-4 text-amber-500" />
                  Goal: {topicGoal.goalText}
                </div>
                <ul className="space-y-1.5">
                  {(Array.isArray(topicGoal.milestones) ? topicGoal.milestones : []).map((m: any, i: number) => (
                    <li key={i}>
                      <label className="flex items-start gap-2 text-sm cursor-pointer">
                        <input
                          type="checkbox"
                          className="mt-1 rounded border-border"
                          checked={!!m.done}
                          onChange={(e) => toggleMilestone(i, e.target.checked)}
                          data-testid={`checkbox-milestone-${i}`}
                        />
                        <span className={cn(m.done && "line-through text-muted-foreground")}>{m.title}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {poster && (
              <CoursePoster poster={poster} topicTitle={topic.title} className="mt-2" />
            )}

            {!poster && (
              <div className="flex justify-end">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={generatePoster}
                  disabled={posterLoading}
                  data-testid="button-generate-poster"
                >
                  {posterLoading ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Trophy className="h-3.5 w-3.5 mr-1.5" />}
                  Completion poster
                </Button>
              </div>
            )}
          </div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-8"
          >
            <div className="space-y-3 mb-4 min-w-0">
              <div className="w-full min-w-0 space-y-2">
                <h2 className="text-3xl md:text-4xl font-bold leading-tight break-words">{topic.title}</h2>
                <p className="text-base sm:text-lg text-muted-foreground leading-relaxed break-words">{topic.description}</p>
                {/* Academic Provenance & Freshness Colophon */}
                <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-muted-foreground" data-testid="strip-course-provenance">
                  {(() => {
                    const tAny = topic as any;
                    const updatedRaw = tAny.contentUpdatedAt || tAny.lastAuditedAt || tAny.createdAt;
                    const updatedLabel = updatedRaw
                      ? new Date(updatedRaw).toLocaleDateString(undefined, { month: "short", year: "numeric" })
                      : null;
                    const qScore = typeof tAny.qualityScore === "number" ? tAny.qualityScore : null;
                    const modelTag = tAny.generatedByModel || null;
                    const volatility = tAny.volatility || "evolving";
                    return (
                      <>
                        {updatedLabel && (
                          <Badge variant="outline" className="text-[10px] font-normal gap-1">
                            <Clock className="h-3 w-3 text-primary" />
                            Updated {updatedLabel}
                          </Badge>
                        )}
                        {qScore != null && qScore >= 80 && (
                          <Badge variant="outline" className="text-[10px] font-normal gap-1 border-emerald-500/40 text-emerald-600 dark:text-emerald-400">
                            <ShieldCheck className="h-3 w-3" />
                            Quality {qScore}/100
                          </Badge>
                        )}
                        {modelTag && (
                          <Badge variant="outline" className="text-[10px] font-normal font-mono">
                            Model: {modelTag}
                          </Badge>
                        )}
                        <Badge variant="secondary" className="text-[10px] font-normal capitalize">
                          {volatility === "evergreen"
                            ? "Evergreen Foundations"
                            : volatility === "frontier"
                            ? "Fast-Moving Frontier"
                            : "Evolving Field"}
                        </Badge>
                      </>
                    );
                  })()}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={exportingCourseDoc}
                  onClick={handleExportWholeCourseWord}
                  className="gap-1.5 text-xs"
                  title="Download the entire course (all lessons, MathML equations, OER citations & your saved Feynman notes) as one Microsoft Word .doc monograph"
                  data-testid="button-export-course-word"
                >
                  {exportingCourseDoc ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5 text-blue-500" />
                  )}
                  <span>{exportingCourseDoc ? "Building .doc…" : "Export Course (.doc)"}</span>
                </Button>
                <TTSButton
                  text={`${topic.title}. ${topic.description || ""}. ${orderedLinearUnits.length > 0 ? `Course curriculum (${orderedLinearUnits.length} lessons): ` + orderedLinearUnits.map(u => `Lesson ${u.globalStep}: ${u.title}`).join(". ") : ""}`}
                  topicId={topic.id}
                  unitTitle={topic.title}
                  courseTitle={topic.title}
                  showLabel
                  variant="outline"
                  size="sm"
                  className="shrink-0"
                />
                {courseAudioUnits.length > 0 && (
                  <CourseAudioBar
                    topicId={topic.id}
                    courseTitle={topic.title}
                    units={courseAudioUnits}
                    audioPreloadMode={topicPrefs?.audioPreloadMode || "off"}
                    onAudioPreloadModeChange={(mode) => {
                      void saveTopicPrefs({ audioPreloadMode: mode });
                    }}
                  />
                )}
              </div>
            </div>

            {/* Donate / support builder — optional, not gated compute */}
            <div className="mt-4 p-3 rounded-lg bg-primary/5 border border-primary/15 text-sm text-muted-foreground">
              All courses and tiers are open. Custom goals, lessons, and pathways work with Synapse Prepaid Credits or your own AI keys/subscriptions in Settings. Support the mission anytime via Settings → Donate.
            </div>
            
            {/* Admin batch generation controls */}
            {isAdmin && (
              <div className="mt-4 flex flex-wrap items-center gap-2 p-3 rounded-lg bg-orange-500/10 border border-orange-500/20">
                <span className="text-sm text-orange-600 dark:text-orange-400 font-medium">Admin:</span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => batchGenerateMutation.mutate({ topicId: topic.id })}
                  disabled={batchGenerateMutation.isPending}
                  className="gap-2 text-orange-600 border-orange-500/50"
                  data-testid="button-batch-generate"
                >
                  <Zap className={cn("h-4 w-4", batchGenerateMutation.isPending && "animate-pulse")} />
                  {batchGenerateMutation.isPending ? "Generating..." : "Batch Generate All Content"}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => batchGenerateMutation.mutate({ topicId: topic.id, forceRegenerate: true })}
                  disabled={batchGenerateMutation.isPending}
                  className="gap-2 text-red-600 border-red-500/50"
                  data-testid="button-batch-regenerate"
                >
                  <RefreshCw className={cn("h-4 w-4", batchGenerateMutation.isPending && "animate-spin")} />
                  Force Regenerate All
                </Button>
              </div>
            )}

            {/* Admin global: bulk outline regeneration */}
            {isAdmin && (
              <div className="mt-3 p-3 rounded-lg bg-red-500/10 border border-red-500/20 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm text-red-600 dark:text-red-400 font-medium">Admin (Global):</span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setShowBulkRegenConfirm(true)}
                    disabled={bulkRegenStatus?.isRunning || isBulkRegenPolling}
                    className="gap-2 text-red-600 border-red-500/50"
                    data-testid="button-bulk-regen-all-outlines"
                  >
                    <RefreshCw className={cn("h-4 w-4", (bulkRegenStatus?.isRunning || isBulkRegenPolling) && "animate-spin")} />
                    {bulkRegenStatus?.isRunning ? "Regenerating..." : "Regenerate ALL Course Outlines"}
                  </Button>
                </div>

                {/* Progress display while running */}
                {(isBulkRegenPolling || (bulkRegenStatus && bulkRegenStatus.total > 0)) && (
                  <div className="space-y-2" data-testid="section-bulk-regen-progress">
                    {bulkRegenStatus?.isRunning && (
                      <p className="text-xs text-muted-foreground">
                        Regenerating topic {bulkRegenStatus.completed + 1} of {bulkRegenStatus.total}:&nbsp;
                        <span className="font-medium text-foreground">{bulkRegenStatus.currentTopic}</span>
                      </p>
                    )}
                    {bulkRegenStatus && bulkRegenStatus.total > 0 && (
                      <Progress
                        value={(bulkRegenStatus.completed / bulkRegenStatus.total) * 100}
                        className="h-2"
                        data-testid="progress-bulk-regen"
                      />
                    )}
                    {!bulkRegenStatus?.isRunning && bulkRegenStatus?.completedAt && (
                      <p className="text-xs text-green-600 dark:text-green-400 font-medium">
                        Done — {bulkRegenStatus.completed} topics processed
                        {bulkRegenStatus.errors.length > 0 && `, ${bulkRegenStatus.errors.length} error(s)`}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Bulk regen confirmation dialog */}
            <Dialog open={showBulkRegenConfirm} onOpenChange={setShowBulkRegenConfirm}>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle className="flex items-center gap-2 text-red-600 dark:text-red-400">
                    <AlertTriangle className="h-5 w-5" />
                    Regenerate ALL Course Outlines?
                  </DialogTitle>
                  <DialogDescription className="space-y-2 pt-2">
                    <span className="block">
                      This will delete and recreate lesson units for <strong>all courses</strong> in the catalog using the latest dynamic-count prompt.
                    </span>
                    <span className="block font-medium text-destructive">
                      Warning: All existing user progress (quiz scores, completion status) will be lost because unit IDs will change.
                    </span>
                    <span className="block">
                      New lesson content will be pre-generated in the background after each outline is rebuilt. Next Gen units are excluded (generated on demand).
                    </span>
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter className="gap-2">
                  <Button variant="outline" onClick={() => setShowBulkRegenConfirm(false)} data-testid="button-bulk-regen-cancel">
                    Cancel
                  </Button>
                  <Button
                    variant="destructive"
                    onClick={() => bulkRegenMutation.mutate()}
                    disabled={bulkRegenMutation.isPending}
                    data-testid="button-bulk-regen-confirm"
                  >
                    {bulkRegenMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                    Yes, Regenerate Everything
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </motion.div>

          {isLoading ? (
            <div className="flex items-center justify-center py-20">
              <Loader2 className="h-8 w-8 animate-spin text-primary" />
              <span className="ml-3 text-muted-foreground">Loading course outline...</span>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Sub-topic decomposition modules (when AI planned a broad/interdisciplinary course) */}
              {coursePlan?.planJson?.subTopics && coursePlan.planJson.subTopics.length > 0 && (
                <Card className="border-primary/25 bg-primary/5" data-testid="section-subtopics">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-base flex items-center gap-2">
                      <Compass className="h-4 w-4 text-primary" />
                      Decomposed Sub-Topic Modules ({coursePlan.planJson.subTopics.length})
                    </CardTitle>
                    <p className="text-xs text-muted-foreground">
                      This broad discipline breaks down into specialized sub-branches. Click any branch to launch a dedicated deep-dive course.
                    </p>
                  </CardHeader>
                  <CardContent className="grid gap-2.5 sm:grid-cols-2">
                    {coursePlan.planJson.subTopics.map((st, idx) => (
                      <div
                        key={idx}
                        className="rounded-lg border border-border/70 bg-background/80 p-3 flex flex-col justify-between gap-2"
                      >
                        <div>
                          <h4 className="font-semibold text-sm">{st.title}</h4>
                          <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{st.description}</p>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          className="w-full h-7 text-xs"
                          disabled={spawnSubTopicMutation.isPending}
                          onClick={() => spawnSubTopicMutation.mutate({ title: st.title, description: st.description })}
                        >
                          {spawnSubTopicMutation.isPending ? (
                            <Loader2 className="h-3 w-3 mr-1.5 animate-spin" />
                          ) : (
                            <Rocket className="h-3 w-3 mr-1.5" />
                          )}
                          Branch into Sub-Course
                        </Button>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              )}

              {/* Prior & Scattered Knowledge Continuity Banner (from JIT, Agent Chat, or Hermes MCP) */}
              {priorKnowledge && (priorKnowledge.ledgerEntries.length > 0 || priorKnowledge.priorCoveredUnitCount > 0) && (
                <Card
                  className="border-emerald-500/35 bg-gradient-to-br from-emerald-500/10 via-background to-cyan-500/5"
                  data-testid="section-prior-knowledge"
                >
                  <CardContent className="p-4 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge className="bg-emerald-500/20 text-emerald-500 border-emerald-500/40 text-xs">
                            <Sparkles className="h-3 w-3 mr-1" />
                            Prior & Scattered Progress Recognized
                          </Badge>
                          <span className="text-xs text-muted-foreground">
                            Effective Topic Mastery: <strong className="text-foreground">{priorKnowledge.effectiveMasteryPct}%</strong>
                          </span>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Synapse found <strong>{priorKnowledge.ledgerEntries.length}</strong> concept(s) you already covered across{" "}
                          {[
                            priorKnowledge.streamBreakdown?.jit ? `${priorKnowledge.streamBreakdown.jit} JIT Goal` : null,
                            priorKnowledge.streamBreakdown?.mcp_agent ? `${priorKnowledge.streamBreakdown.mcp_agent} Hermes/MCP` : null,
                            priorKnowledge.streamBreakdown?.agent_chat ? `${priorKnowledge.streamBreakdown.agent_chat} Agent Chat` : null,
                            priorKnowledge.streamBreakdown?.linear ? `${priorKnowledge.streamBreakdown.linear} Course` : null,
                          ]
                            .filter(Boolean)
                            .join(" · ") || "your learning streams"}
                          {priorKnowledge.priorCoveredUnitCount > 0
                            ? ` — overlapping with ${priorKnowledge.priorCoveredUnitCount} uncompleted unit(s) below.`
                            : "."}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {priorKnowledge.priorCoveredUnitCount > 0 && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 text-xs border-emerald-500/40 text-emerald-500 hover:bg-emerald-500/10"
                            disabled={applyPriorMutation.isPending}
                            onClick={() => applyPriorMutation.mutate(undefined)}
                            data-testid="button-apply-all-prior"
                          >
                            {applyPriorMutation.isPending ? (
                              <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />
                            ) : (
                              <CheckCircle className="h-3.5 w-3.5 mr-1" />
                            )}
                            Credit {priorKnowledge.priorCoveredUnitCount} Prior-Covered Unit(s)
                          </Button>
                        )}
                        {priorKnowledge.recommendedStartUnitId && (
                          <Button
                            size="sm"
                            className="h-8 text-xs"
                            onClick={() => {
                              const rec = orderedLinearUnits.find((u) => u.id === priorKnowledge.recommendedStartUnitId);
                              if (rec) handleStartUnit(rec);
                            }}
                            data-testid="button-jump-recommended-unit"
                          >
                            Jump to Next Uncovered Lesson
                            <ArrowRight className="h-3.5 w-3.5 ml-1" />
                          </Button>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {priorKnowledge.ledgerEntries.slice(0, 8).map((entry) => (
                        <Badge
                          key={entry.id}
                          variant="outline"
                          className="text-[10px] border-border/80 bg-background/60"
                          title={entry.summary}
                        >
                          <span className="uppercase text-[9px] text-emerald-400 mr-1">[{entry.stream.replace("_", " ")}]</span>
                          {entry.conceptTitle}
                        </Badge>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              )}

              {/* Prerequisite Ladder, Self-Diagnostic & Recommended Reading Order */}
              <PrerequisiteDiagnostic
                topic={topic}
                prerequisiteLadder={coursePlan?.planJson?.prerequisiteLadder}
                recommendedOER={coursePlan?.planJson?.recommendedOER}
                orderedUnits={orderedLinearUnits}
                depthMode={depthMode}
                onSelectDepthMode={(mode) => replanDepth(mode)}
              />

              {/* Breadth <-> Depth & Pace/Interest Steering Bar */}
              <Card className="border-border/70 bg-card/50" data-testid="section-breadth-depth-steering">
                <CardContent className="p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold mr-1">
                        Curriculum Pace
                      </span>
                      {(
                        [
                          {
                            id: "fast_track",
                            label: "Fast-Track",
                            hint: "Core essential lessons only (Stages 1–2); collapses optional deep/frontier units",
                          },
                          {
                            id: "balanced",
                            label: "Balanced",
                            hint: "Full structured course progression across all stages",
                          },
                          {
                            id: "rigorous",
                            label: "Rigorous Depth",
                            hint: "Full curriculum + auto-expands primary literature & formal derivations",
                          },
                        ] as const
                      ).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          title={p.hint}
                          onClick={() => {
                            setPaceMode(p.id);
                            setShowFastTrackExtras(false);
                            saveTopicPrefs({ paceMode: p.id });
                          }}
                          className={cn(
                            "text-xs px-2.5 py-0.5 rounded-full border transition-colors",
                            paceMode === p.id
                              ? "border-cyan-500/50 bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 font-medium"
                              : "border-border text-muted-foreground hover:text-foreground",
                          )}
                          data-testid={`chip-pace-${p.id}`}
                        >
                          {p.label}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => setShowSteeringGuide((v) => !v)}
                        className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground ml-1"
                        title="Explain Pace, Layout, and Depth/Breadth expansion controls"
                        data-testid="button-toggle-steering-guide"
                      >
                        <HelpCircle className="h-3.5 w-3.5" />
                        <span>Explain controls</span>
                      </button>
                    </div>

                    <div className="flex items-center gap-1 rounded-lg border border-border p-0.5 bg-background/60">
                      <button
                        type="button"
                        title="Show all lessons as one continuous numbered list from Stage 1 to the end"
                        onClick={() => setOutlineViewMode("linear")}
                        className={cn(
                          "text-xs px-2.5 py-1 rounded-md transition-colors",
                          outlineViewMode === "linear"
                            ? "bg-primary text-primary-foreground font-medium"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                        data-testid="toggle-view-linear"
                      >
                        Linear Spine ({orderedLinearUnits.length})
                      </button>
                      <button
                        type="button"
                        title="Group lessons into separate difficulty stage tabs (Intro, Core, Advanced, Frontier)"
                        onClick={() => setOutlineViewMode("tabs")}
                        className={cn(
                          "text-xs px-2.5 py-1 rounded-md transition-colors",
                          outlineViewMode === "tabs"
                            ? "bg-primary text-primary-foreground font-medium"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                        data-testid="toggle-view-tabs"
                      >
                        Stage Tabs ({availableDifficulties.length})
                      </button>
                    </div>
                  </div>

                  {/* Active Pace Feedback Strip */}
                  <div className="text-[11px] text-muted-foreground bg-muted/40 rounded-md px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {paceMode === "fast_track" ? (
                        <>
                          <strong className="text-cyan-600 dark:text-cyan-400">Fast-Track Active:</strong> Focusing on core foundational &amp; essential stages first (optional advanced/frontier units are tucked away below).
                        </>
                      ) : paceMode === "rigorous" ? (
                        <>
                          <strong className="text-purple-600 dark:text-purple-400">Rigorous Depth Active:</strong> Showing all stages with primary literature (&ldquo;Go Deeper&rdquo;) expanded automatically inside every lesson.
                        </>
                      ) : (
                        <>
                          <strong className="text-foreground">Balanced Pace:</strong> Complete progression from Stage 1 Intro Course through Advanced &amp; Frontier units.
                        </>
                      )}
                    </span>
                    <span className="text-[10px] text-muted-foreground">
                      Layout: <strong>{outlineViewMode === "linear" ? "Linear Spine (numbered 1 → N)" : "Stage Tabs (grouped by stage)"}</strong>
                    </span>
                  </div>

                  {showSteeringGuide && (
                    <div className="rounded-lg border border-indigo-500/30 bg-indigo-500/5 p-3 text-xs space-y-2" data-testid="panel-steering-guide">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-foreground">What These Curriculum Controls Do</span>
                        <button type="button" onClick={() => setShowSteeringGuide(false)} className="text-muted-foreground hover:text-foreground">
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <ul className="space-y-1 text-muted-foreground list-disc pl-4">
                        <li><strong className="text-foreground">Fast-Track / Balanced / Rigorous Depth:</strong> Filters which stages are prioritized (Fast-Track trims to core stages; Rigorous auto-expands primary literature &amp; derivations).</li>
                        <li><strong className="text-foreground">Linear Spine vs Stage Tabs:</strong> Two ways to browse the same lessons — one continuous numbered list vs. separate tabs per difficulty stage.</li>
                        <li><strong className="text-foreground">+ Depth Branch (Optional AI):</strong> Uses your connected AI key/subscription to generate and append 2–3 deeper follow-up lessons on this course (or on the specific topic you type in the focus box).</li>
                        <li><strong className="text-foreground">↔ Breadth Bridge (Optional AI):</strong> Uses your connected AI key/subscription to generate bridge lessons connecting this course to an adjacent field you specify in the focus box.</li>
                      </ul>
                    </div>
                  )}

                  <div className="space-y-1.5 pt-1 border-t border-border/50">
                    <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                      <span className="font-medium text-foreground">
                        Optional AI Course Expander — Add custom follow-up or cross-domain lessons
                      </span>
                      <span className="text-[10px] text-muted-foreground">
                        Uses Synapse Credits or your AI key/subscription in Settings
                      </span>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <Input
                        value={interestFocusInput}
                        onChange={(e) => setInterestFocusInput(e.target.value)}
                        onBlur={() => saveTopicPrefs({ interestFocus: interestFocusInput.trim() || null })}
                        placeholder="Optional focus lens (e.g. Polarization-Maintaining Fibers, Numerical FEM, Optical Gyroscopes)…"
                        className="h-8 text-xs flex-1"
                        data-testid="input-topic-interest-focus"
                      />
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 text-xs"
                          title="Use your AI key to generate deeper follow-up lessons focused on the topic above"
                          disabled={navigateBranchMutation.isPending}
                          onClick={() => navigateBranchMutation.mutate({ direction: "depth" })}
                          data-testid="button-course-navigate-depth"
                        >
                          {navigateBranchMutation.isPending ? (
                            <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                          ) : (
                            <Brain className="h-3 w-3 mr-1 text-cyan-400" />
                          )}
                          + Depth Branch
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 text-xs"
                          title="Use your AI key to generate bridge lessons connecting this course to an adjacent field"
                          disabled={navigateBranchMutation.isPending}
                          onClick={() => navigateBranchMutation.mutate({ direction: "breadth" })}
                          data-testid="button-course-navigate-breadth"
                        >
                          <Compass className="h-3 w-3 mr-1 text-amber-400" />
                          ↔ Breadth Bridge
                        </Button>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {outlineViewMode === "linear" ? (
                /* Mode 2: Generalized Sequential Linear Course Spine (Intro Course -> Sequentially Advanced) */
                <div className="space-y-6" data-testid="linear-course-spine">
                  {/* Speed Mode Rapid Generalist Stage-Jump Strip */}
                  {depthMode === "speed_run" && availableDifficulties.length > 1 && (
                    <div
                      className="rounded-lg border border-primary/35 bg-primary/5 p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                      data-testid="bar-speed-stage-jump"
                    >
                      <span className="text-muted-foreground">
                        <strong className="text-foreground">Speed Mode:</strong> Every lesson opens Quiz-First + Key Takeaways. Already know the basics? Jump straight to a stage:
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {availableDifficulties.map((diff, idx) => {
                          const firstInStage = orderedLinearUnits.find((u) => u.difficulty === diff && !u.locked);
                          const label = tierLabelsByDifficulty[diff] || `Stage ${idx + 1}`;
                          return (
                            <Button
                              key={diff}
                              size="sm"
                              variant="outline"
                              className="h-6 px-2 text-[11px]"
                              disabled={!firstInStage}
                              onClick={() => firstInStage && handleStartUnit(firstInStage)}
                            >
                              {idx + 1}. {label.replace(/^Stage \d+:\s*/, "").slice(0, 18)}
                            </Button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {(() => {
                    const isStageFiltered =
                      (paceMode === "fast_track" || depthMode === "survey") &&
                      !showFastTrackExtras &&
                      availableDifficulties.length > 2;
                    const visibleDifficulties = isStageFiltered
                      ? availableDifficulties.slice(0, 2)
                      : availableDifficulties;
                    const hiddenCount = isStageFiltered
                      ? orderedLinearUnits.filter((u) => !visibleDifficulties.includes(u.difficulty as any)).length
                      : 0;

                    return (
                      <>
                  {visibleDifficulties.map((diff, stageIdx) => {
                    const stageUnits = orderedLinearUnits.filter((u) => u.difficulty === diff);
                    if (stageUnits.length === 0) return null;
                    const progress = getProgressForDifficulty(diff);
                    const stageHeader = stageUnits[0]?.stageTitle || tierLabelsByDifficulty[diff] || diff;
                    const stageSubtitle =
                      stageIdx === 0
                        ? "Intro Course — Core mental model, vocabulary, and first-principles orientation"
                        : stageIdx === 1
                        ? "Sequential Core — Fundamental mechanisms and hands-on building blocks"
                        : stageIdx === 2
                        ? "Advanced Progression — Deep systems, derivations, and edge-case mastery"
                        : "Frontier & SOTA — Open industry bottlenecks, synthesis, and research hypotheses";

                    return (
                      <div key={diff} className="space-y-3" data-testid={`linear-stage-${diff}`}>
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2">
                          <div>
                            <h3 className="text-base font-semibold flex items-center gap-2">
                              <Badge
                                variant="outline"
                                className={cn("text-xs", difficultyColors[diff as keyof typeof difficultyColors])}
                              >
                                Stage {stageIdx + 1}
                              </Badge>
                              {stageHeader.replace(/^Stage \d+:\s*/, "")}
                            </h3>
                            <p className="text-xs text-muted-foreground">{stageSubtitle}</p>
                          </div>
                          <span className="text-xs text-muted-foreground">
                            {progress.completed}/{progress.total} completed
                          </span>
                        </div>

                        <div className="space-y-2.5 pl-2 sm:pl-4 border-l-2 border-primary/20">
                          {stageUnits.map((unit) => {
                            const isCompleted = unit.progress?.status === "completed";
                            const isInProgress = unit.progress?.status === "in_progress";
                            const priorInfo = priorCoverageByUnitId.get(unit.id);
                            const isPriorCovered = !isCompleted && !!priorInfo?.priorCovered;
                            const isRecommendedNext = priorKnowledge?.recommendedStartUnitId === unit.id;
                            const { cleanOutline, tierName } = parseUnitTierLabel(unit.outline);

                            return (
                              <Card
                                key={unit.id}
                                className={cn(
                                  "cursor-pointer transition-all hover-elevate",
                                  unit.locked && "opacity-60 cursor-not-allowed",
                                  isCompleted && "border-green-500/30 bg-green-500/5",
                                  isPriorCovered && "border-emerald-500/40 bg-emerald-500/5",
                                  isRecommendedNext && !isCompleted && "ring-1 ring-primary/50 border-primary/50",
                                )}
                                onClick={() => handleStartUnit(unit)}
                                data-testid={`unit-${unit.id}`}
                              >
                                <CardContent className="p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center gap-3">
                                  <div className="flex items-center gap-3 flex-1 min-w-0">
                                    <div
                                      className={cn(
                                        "w-9 h-9 rounded-full flex items-center justify-center shrink-0 text-sm font-semibold",
                                        isCompleted
                                          ? "bg-green-500 text-white"
                                          : isPriorCovered
                                          ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/40"
                                          : "bg-primary/10 text-primary border border-primary/20",
                                      )}
                                    >
                                      {isCompleted ? <CheckCircle className="h-4 w-4" /> : unit.globalStep}
                                    </div>

                                    <div className="flex-1 min-w-0">
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <h4 className="font-medium text-sm sm:text-base truncate">{unit.title}</h4>
                                        {tierName && (
                                          <Badge variant="outline" className="text-[10px]">
                                            {tierName}
                                          </Badge>
                                        )}
                                        <span className="inline-flex items-center gap-0.5 text-[10px] text-muted-foreground">
                                          <Clock className="h-2.5 w-2.5" />
                                          {unit.difficulty === "nextgen"
                                            ? "~8 min"
                                            : unit.difficulty === "advanced"
                                            ? "~7 min"
                                            : "~5 min"}
                                        </span>
                                        {isRecommendedNext && !isCompleted && (
                                          <Badge className="bg-primary/20 text-primary border-primary/30 text-[10px]">
                                            Next Up
                                          </Badge>
                                        )}
                                        {isPriorCovered && (
                                          <Badge
                                            variant="outline"
                                            className="border-emerald-500/40 text-emerald-400 text-[10px]"
                                            title={priorInfo?.coveringEntries
                                              ?.map((c) => `[${c.stream}] ${c.conceptTitle}: ${c.summary}`)
                                              .join("\n")}
                                          >
                                            Prior Coverage ({priorInfo?.coveringEntries?.[0]?.stream?.replace("_", " ") || "ledger"})
                                          </Badge>
                                        )}
                                      </div>
                                      {cleanOutline && (
                                        <p className="text-xs sm:text-sm text-muted-foreground line-clamp-2 mt-0.5">
                                          {cleanOutline}
                                        </p>
                                      )}
                                    </div>
                                  </div>

                                  <div
                                    className="flex items-center gap-1.5 shrink-0 self-end sm:self-center"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    {isPriorCovered && (
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        className="h-7 px-2 text-[11px] border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10"
                                        disabled={applyPriorMutation.isPending}
                                        onClick={() => applyPriorMutation.mutate(unit.id)}
                                        title="Mark this unit completed based on your prior JIT / Agent learning"
                                        data-testid={`button-credit-unit-${unit.id}`}
                                      >
                                        Credit Prior
                                      </Button>
                                    )}
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="h-7 px-2 text-[11px] text-muted-foreground hover:text-cyan-400"
                                      disabled={navigateBranchMutation.isPending}
                                      onClick={() => navigateBranchMutation.mutate({ unitId: unit.id, direction: "depth" })}
                                      title="Add a deeper sub-branch after this unit"
                                      data-testid={`button-depth-unit-${unit.id}`}
                                    >
                                      + Depth
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="h-7 px-2 text-[11px] text-muted-foreground hover:text-amber-400"
                                      disabled={navigateBranchMutation.isPending}
                                      onClick={() => navigateBranchMutation.mutate({ unitId: unit.id, direction: "breadth" })}
                                      title="Add a lateral breadth bridge from this unit"
                                      data-testid={`button-breadth-unit-${unit.id}`}
                                    >
                                      ↔ Breadth
                                    </Button>
                                    {isInProgress && (
                                      <Badge variant="secondary" className="text-xs">
                                        In Progress
                                      </Badge>
                                    )}
                                    {isCompleted && unit.progress?.quizScore != null && (
                                      <Badge variant="outline" className="text-xs">
                                        {unit.progress.quizScore}%
                                      </Badge>
                                    )}
                                    <ChevronRight
                                      className="h-4 w-4 text-muted-foreground cursor-pointer"
                                      onClick={() => handleStartUnit(unit)}
                                    />
                                  </div>
                                </CardContent>
                              </Card>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                  {hiddenCount > 0 && (
                    <div className="rounded-lg border border-dashed border-cyan-500/40 bg-cyan-500/5 p-3.5 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-muted-foreground">
                        <strong>{depthMode === "survey" ? "Survey Mode" : "Fast-Track Mode"}:</strong> {hiddenCount} Advanced / Frontier lesson{hiddenCount === 1 ? "" : "s"} tucked below to keep your intuition &amp; core path focused.
                      </span>
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          onClick={() => setShowFastTrackExtras(true)}
                          data-testid="button-show-fast-track-extras"
                        >
                          Show All {orderedLinearUnits.length} Lessons
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 text-xs"
                          onClick={() => replanDepth("standard")}
                        >
                          Switch to Standard
                        </Button>
                      </div>
                    </div>
                  )}
                      </>
                    );
                  })()}
                </div>
              ) : (
              <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
                <TabsList
                  className={cn(
                    "grid w-full",
                    availableDifficulties.length === 1
                      ? "grid-cols-1"
                      : availableDifficulties.length === 2
                      ? "grid-cols-2"
                      : availableDifficulties.length === 3
                      ? "grid-cols-3"
                      : "grid-cols-4"
                  )}
                >
                  {availableDifficulties.map((diff) => {
                    const Icon = difficultyIcons[diff] || BookOpen;
                    const locked = isTabLocked(diff);
                    const progress = getProgressForDifficulty(diff);
                    const tierLabel = tierLabelsByDifficulty[diff] || (diff === "nextgen" ? "Next Gen" : diff);
                    
                    return (
                      <TabsTrigger
                        key={diff}
                        value={diff}
                        disabled={locked}
                        className={cn("relative capitalize", locked && "opacity-50")}
                        data-testid={`tab-${diff}`}
                      >
                        <div className="flex items-center gap-1.5 truncate">
                          {locked ? (
                            <Lock className="h-4 w-4 shrink-0" />
                          ) : (
                            <Icon className="h-4 w-4 shrink-0" />
                          )}
                          <span className="truncate text-xs sm:text-sm">{tierLabel}</span>
                        </div>
                        {!locked && progress.total > 0 && (
                          <span className="ml-1.5 text-xs text-muted-foreground shrink-0">
                            {progress.completed}/{progress.total}
                          </span>
                        )}
                      </TabsTrigger>
                    );
                  })}
                </TabsList>

                {availableDifficulties.map((diff) => {
                  const units = unitsByDifficulty[diff] || [];
                  const progress = getProgressForDifficulty(diff);
                  
                  return (
                    <TabsContent key={diff} value={diff} className="space-y-4">
                      {progress.total > 0 && (
                        <div className="flex items-center gap-3 mb-6">
                          <Progress value={progress.percentage} className="flex-1 h-2" />
                          <span className="text-sm text-muted-foreground whitespace-nowrap">
                            {progress.completed} of {progress.total} complete
                          </span>
                        </div>
                      )}
                      
                      {units.length === 0 ? (
                        <Card>
                          <CardContent className="p-8 text-center text-muted-foreground">
                            <Loader2 className="h-6 w-6 animate-spin mx-auto mb-3" />
                            No lessons available yet. Check back soon!
                          </CardContent>
                        </Card>
                      ) : (
                        <div className="space-y-3">
                          {units.map((unit, index) => {
                            const isCompleted = unit.progress?.status === "completed";
                            const isInProgress = unit.progress?.status === "in_progress";
                            const { cleanOutline, tierName } = parseUnitTierLabel(unit.outline);
                            
                            return (
                              <motion.div
                                key={unit.id}
                                initial={{ opacity: 0, y: 10 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ delay: index * 0.05 }}
                              >
                                <Card
                                  className={cn(
                                    "cursor-pointer transition-all hover-elevate",
                                    unit.locked && "opacity-60 cursor-not-allowed",
                                    isCompleted && "border-green-500/30 bg-green-500/5"
                                  )}
                                  onClick={() => handleStartUnit(unit)}
                                  data-testid={`unit-${unit.id}`}
                                >
                                  <CardContent className="p-4 flex items-center gap-4">
                                    <div className={cn(
                                      "w-10 h-10 rounded-full flex items-center justify-center shrink-0",
                                      isCompleted ? "bg-green-500 text-white" :
                                      unit.locked ? "bg-muted text-muted-foreground" :
                                      "bg-primary/10 text-primary border border-primary/20"
                                    )}>
                                      {isCompleted ? (
                                        <CheckCircle className="h-5 w-5" />
                                      ) : unit.locked ? (
                                        <Lock className="h-4 w-4" />
                                      ) : (
                                        <span className="font-semibold">{index + 1}</span>
                                      )}
                                    </div>
                                    
                                    <div className="flex-1 min-w-0">
                                      <div className="flex items-center gap-2">
                                        <h3 className="font-medium truncate">{unit.title}</h3>
                                        {tierName && (
                                          <Badge variant="outline" className="text-[10px] shrink-0 hidden sm:inline-flex">
                                            {tierName}
                                          </Badge>
                                        )}
                                      </div>
                                      {cleanOutline && (
                                        <p className="text-sm text-muted-foreground truncate">
                                          {cleanOutline}
                                        </p>
                                      )}
                                    </div>
                                    
                                    <div className="flex items-center gap-2 shrink-0">
                                      {isInProgress && (
                                        <Badge variant="secondary" className="text-xs">
                                          In Progress
                                        </Badge>
                                      )}
                                      {isCompleted && unit.progress?.quizScore !== null && unit.progress?.quizScore !== undefined && (
                                        <Badge variant="outline" className="text-xs">
                                          {unit.progress.quizScore}%
                                        </Badge>
                                      )}
                                      {!unit.locked && (
                                        <ChevronRight className="h-5 w-5 text-muted-foreground" />
                                      )}
                                    </div>
                                  </CardContent>
                                </Card>
                              </motion.div>
                            );
                          })}
                        </div>
                      )}
                    </TabsContent>
                  );
                })}
              </Tabs>
              )}
            </div>
          )}
        </div>
      </main>

      <AnimatePresence>
        {showChat && (
          <AiChat
            topic={topic}
            depthMode={depthMode}
            onClose={() => {
              setShowChat(false);
              setChatInitialDraft("");
            }}
            initialTutorMode={tutorMode === "socratic" || tutorMode === "feynman" ? tutorMode : "direct"}
            onTutorModeChange={(mode) => {
              setTutorMode(mode);
              saveTopicPrefs({ tutorMode: mode });
            }}
            initialDraft={chatInitialDraft}
          />
        )}
        {showScratchSheet && (
          <CourseScratchSheet
            topicId={topic.id}
            topicTitle={topic.title}
            onClose={() => setShowScratchSheet(false)}
            onSendToTutor={(draft) => {
              setShowScratchSheet(false);
              setChatInitialDraft(`Here are my scratch notes for "${topic.title}":\n\n${draft}\n\nHelp me organize, test, or expand on these ideas.`);
              setShowChat(true);
            }}
          />
        )}
        {showCourseIndex && (
          <CourseIndexDictionary
            topicId={topic.id}
            topicTitle={topic.title}
            initialTab={indexInitialTab}
            initialQuery={indexInitialQuery}
            initialContextSnippet={indexContextSnippet}
            onJumpToUnit={handleJumpToUnitFromIndex}
            onClose={() => {
              setShowCourseIndex(false);
              setIndexInitialQuery("");
              setIndexContextSnippet(undefined);
            }}
          />
        )}
      </AnimatePresence>
    </motion.div>
  );
}
