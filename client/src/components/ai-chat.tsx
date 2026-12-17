import { useState, useRef, useEffect, useMemo } from "react";
import { motion } from "framer-motion";
import {
  X,
  Send,
  Sparkles,
  User,
  Loader2,
  Settings,
  Key,
  Server,
  Zap,
  MapPin,
  CheckCircle2,
  MessageSquare,
  HelpCircle,
  GraduationCap,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Lightbulb,
  Compass,
  Volume2,
  PhoneCall,
  Mic,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { useLocation } from "wouter";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { LessonMarkdown } from "@/components/lesson-markdown";
import { VoiceTutorPanel } from "@/components/voice-tutor-panel";
import { useTTS } from "@/hooks/use-tts";
import type { TutorVoiceModeKey } from "@/lib/tts-constants";
import type { Topic } from "@shared/schema";

export type TutorMode = "direct" | "socratic" | "feynman";
export type ChatDepthMode = "survey" | "standard" | "deep" | "speed_run" | "first_principles";

interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: Date;
}

interface TutorSuggestion {
  label: string;
  prompt: string;
  /** If true, pre-fills composer so learner can finish typing (e.g. Feynman teach-back) */
  isDraft?: boolean;
}

interface AiChatProps {
  topic?: Topic;
  /** Optional active lesson unit title for laser-focused suggestions & system context */
  unitTitle?: string;
  /** Optional active depth mode from course chrome */
  depthMode?: string;
  /** Optional free-text subject for open-ended agentic learning without a pre-selected topic */
  subjectHint?: string;
  synthesisTopics?: string;
  onClose: () => void;
  /** Initial tutor style from lesson chrome */
  initialTutorMode?: TutorMode;
  /** Keep parent TUTOR chips in sync when user toggles Socratic/Feynman in sidebar */
  onTutorModeChange?: (mode: TutorMode) => void;
  /** Optional pre-populated prompt (e.g. from Feynman Blank Sheet inside a lesson) */
  initialDraft?: string;
  /** Activates the Inspired Career & Frontier Trajectory Mentor persona */
  mentorMode?: boolean;
  /** Optional specific role / trajectory focus when launched from a recommendation card */
  mentorRoleFocus?: string;
}

function normalizeDepth(depthMode?: string): ChatDepthMode {
  if (depthMode === "survey" || depthMode === "deep" || depthMode === "speed_run" || depthMode === "first_principles") {
    return depthMode;
  }
  return "standard";
}

const DEPTH_LABELS: Record<ChatDepthMode, string> = {
  survey: "Survey",
  standard: "Standard",
  deep: "Deep",
  speed_run: "Speed",
  first_principles: "First Principles",
};

const TUTOR_META: Record<
  TutorMode,
  {
    label: string;
    icon: typeof MessageSquare;
    accentText: string;
    accentBg: string;
    accentBorder: string;
    headerTint: string;
    summary: string;
    placeholder: string;
  }
> = {
  direct: {
    label: "Direct",
    icon: MessageSquare,
    accentText: "text-primary",
    accentBg: "bg-primary/15",
    accentBorder: "border-primary/40",
    headerTint: "from-primary/10 via-background to-background",
    summary: "Clear answers, intuition, derivations, and cross-domain analogies on demand.",
    placeholder: "Ask a question, unpack an equation, or request a cross-domain analogy…",
  },
  socratic: {
    label: "Socratic",
    icon: HelpCircle,
    accentText: "text-indigo-500 dark:text-indigo-400",
    accentBg: "bg-indigo-500/15",
    accentBorder: "border-indigo-500/40",
    headerTint: "from-indigo-500/12 via-background to-background",
    summary: "Instead of lecturing, the tutor asks probing questions so you derive the insight yourself.",
    placeholder: "Share a concept that feels fuzzy or state your hypothesis to be questioned…",
  },
  feynman: {
    label: "Feynman",
    icon: GraduationCap,
    accentText: "text-amber-600 dark:text-amber-400",
    accentBg: "bg-amber-500/15",
    accentBorder: "border-amber-500/40",
    headerTint: "from-amber-500/12 via-background to-background",
    summary: "You teach the concept in plain words; the AI plays a curious beginner (or strict grader) exposing jargon & gaps.",
    placeholder: "Explain the idea in your own plain words as if teaching a curious beginner…",
  },
};

function shortFocus(unitTitle?: string, activeSubject?: string): string {
  const raw = (unitTitle || activeSubject || "this topic").trim();
  if (raw.length <= 44) return raw;
  return `${raw.slice(0, 41).trim()}…`;
}

function getTutorSuggestions(
  tutorMode: TutorMode,
  depthMode: ChatDepthMode,
  activeSubject?: string,
  unitTitle?: string,
): TutorSuggestion[] {
  const focus = shortFocus(unitTitle, activeSubject);

  if (tutorMode === "direct") {
    switch (depthMode) {
      case "survey":
        return [
          {
            label: "Big-picture mental model",
            prompt: `Give me the single clearest mental model for "${focus}" in plain English before any math or jargon.`,
          },
          {
            label: "Cross-industry analogy",
            prompt: `Map "${focus}" onto an intuitive analogy from another field (like architecture, finance, biology, or software) and note where the analogy breaks.`,
          },
          {
            label: "What problem does this solve?",
            prompt: `Why did people invent or care about "${focus}"? What concrete real-world problem fails without it?`,
          },
          {
            label: "3 ideas to remember forever",
            prompt: `If I only remember 3 core principles from "${focus}" a year from now, what should they be and why?`,
          },
        ];
      case "deep":
        return [
          {
            label: "First-principles derivation",
            prompt: `Walk me through the first-principles derivation and hidden assumptions behind "${focus}", step by step.`,
          },
          {
            label: "Boundary & failure regimes",
            prompt: `Where do the standard models or equations for "${focus}" break down? Show the key edge cases and limiting regimes.`,
          },
          {
            label: "Compare competing approaches",
            prompt: `Compare the leading formalisms, architectures, or design trade-offs in "${focus}" — when does each win?`,
          },
          {
            label: "Frontier bottlenecks",
            prompt: `What are the hardest unsolved engineering or research bottlenecks in "${focus}" right now?`,
          },
        ];
      case "speed_run":
        return [
          {
            label: "60-second synthesis",
            prompt: `Give me an ultra-dense 60-second executive synthesis of "${focus}": core invariant, governing trade-off, and primary failure mode.`,
          },
          {
            label: "80/20 leverage points",
            prompt: `What 20% of "${focus}" unlocks 80% of practical mastery? Skip fluff and go straight to the high-leverage mechanisms.`,
          },
          {
            label: "Rapid 5-question check",
            prompt: `Hit me with 5 rapid-fire diagnostic questions on "${focus}" (from core intuition to edge case) so I can test my retention fast.`,
          },
          {
            label: "Transfer to another domain",
            prompt: `Where does the exact same structural pattern from "${focus}" show up in completely different industries?`,
          },
        ];
      default: // standard
        return [
          {
            label: "Core mechanism walkthrough",
            prompt: `Explain the core mechanism of "${focus}" step-by-step with one concrete worked example.`,
          },
          {
            label: "Common misconceptions",
            prompt: `What are the top 3 traps or misconceptions learners fall into with "${focus}", and how do I spot them?`,
          },
          {
            label: "Key variables & trade-offs",
            prompt: `What are the main governing variables in "${focus}", and how does pushing one force a trade-off on the others?`,
          },
          {
            label: "Real-world engineering use",
            prompt: `Walk through a concrete modern system where "${focus}" is used in production and why the design choices matter.`,
          },
        ];
    }
  }

  if (tutorMode === "socratic") {
    switch (depthMode) {
      case "survey":
        return [
          {
            label: "Guide me to the core intuition",
            prompt: `Guide me Socratically to discover the core intuition behind "${focus}" — start with a simple everyday scenario and ask me one question at a time.`,
          },
          {
            label: "Deduce why this exists",
            prompt: `Don't tell me what "${focus}" does — describe the problem that existed before it and question me until I deduce the idea myself.`,
          },
          {
            label: "Test my mental model",
            prompt: `Ask me a probing conceptual question to check whether my mental model of "${focus}" actually holds water.`,
          },
          {
            label: "Spot where an analogy fails",
            prompt: `Give me an intuitive analogy for "${focus}" and ask me questions to uncover where that analogy breaks down.`,
          },
        ];
      case "deep":
        return [
          {
            label: "Interrogate my assumptions",
            prompt: `Challenge me Socratically on the hidden physical or mathematical assumptions behind "${focus}". Push back if I hand-wave.`,
          },
          {
            label: "Edge-case paradox",
            prompt: `Pose a counterintuitive limiting case or paradox in "${focus}" and guide me with questions until I resolve it from first principles.`,
          },
          {
            label: "Defend a design trade-off",
            prompt: `Put me in the seat of a lead engineer on "${focus}": present a tough trade-off scenario and interrogate my proposed architecture.`,
          },
          {
            label: "Derive the scaling law",
            prompt: `Guide me with Socratic questions to deduce how the key quantities in "${focus}" scale when parameters double or approach extremes.`,
          },
        ];
      case "speed_run":
        return [
          {
            label: "3-question rapid drill",
            prompt: `Run a fast, high-signal 3-question Socratic drill on "${focus}" to expose my weakest link as quickly as possible.`,
          },
          {
            label: "Find my blind spot fast",
            prompt: `Ask me one sharp diagnostic question on "${focus}" that distinguishes surface familiarity from deep mastery.`,
          },
          {
            label: "One-shot synthesis challenge",
            prompt: `Give me a crisp cross-domain problem involving "${focus}" and question my reasoning in 2–3 tight turns.`,
          },
          {
            label: "Compress the core rule",
            prompt: `Ask me to compress "${focus}" into one governing rule, then poke at the exact corner case my rule misses.`,
          },
        ];
      default: // standard
        return [
          {
            label: "Question my understanding",
            prompt: `Start a Socratic dialogue on "${focus}" — ask me one clear diagnostic question to gauge what I already grasp.`,
          },
          {
            label: "Step through a problem",
            prompt: `Give me a concrete problem on "${focus}" and guide me step-by-step using only questions (no spoilers!).`,
          },
          {
            label: "Connect two core ideas",
            prompt: `Ask me Socratic questions that force me to connect the core mechanism of "${focus}" to its real-world consequence.`,
          },
          {
            label: "Stress-test my intuition",
            prompt: `I think I understand "${focus}", so test me with a subtle "what happens if we change X?" question.`,
          },
        ];
    }
  }

  // Feynman mode — user teaches the AI student!
  switch (depthMode) {
    case "survey":
      return [
        {
          label: "Teach the big picture (fill in)",
          prompt: `Let me explain the big picture of "${focus}" in plain words — stop me the moment I use jargon:\n\n`,
          isDraft: true,
        },
        {
          label: "Test my everyday analogy",
          prompt: `Think of "${focus}" like `,
          isDraft: true,
        },
        {
          label: "Play a curious 12-year-old",
          prompt: `Play a curious beginner who has never heard of "${focus}". Ask me your first naive question so I can try teaching it cleanly.`,
        },
        {
          label: "Teach why it matters",
          prompt: `Ask me to explain why "${focus}" matters in the real world without using a single formula — keep asking "why?" until it's crystal clear.`,
        },
      ];
    case "deep":
      return [
        {
          label: "Teach the derivation (fill in)",
          prompt: `Let me walk you through why "${focus}" works from first principles — attack any unstated assumption or hand-wave:\n\n`,
          isDraft: true,
        },
        {
          label: "Explain the failure mode",
          prompt: `Ask me to explain in plain words *where* "${focus}" breaks down and why — grill me if I hide behind jargon.`,
        },
        {
          label: "Strict peer-review teach-back",
          prompt: `I'm going to teach you the core mechanism and edge cases of "${focus}". Hold me to a strict standard and flag every gap in my logic.`,
        },
        {
          label: "Simplify the hardest piece",
          prompt: `Pick the single most technical sub-concept in "${focus}" and make me explain it cleanly enough that a smart generalist from another field gets it.`,
        },
      ];
    case "speed_run":
      return [
        {
          label: "3-sentence elevator teach-back",
          prompt: `Challenge me to teach "${focus}" in 3 plain sentences, then immediately point out the biggest gap or hidden assumption.`,
        },
        {
          label: "Rapid jargon-buster",
          prompt: `Let me give you a fast summary of "${focus}" — interrupt me on the very first buzzword I fail to ground:\n\n`,
          isDraft: true,
        },
        {
          label: "Hardest concept lightning test",
          prompt: `Pick the single trickiest concept in "${focus}" and ask me to teach it to you in under a paragraph.`,
        },
        {
          label: "Quick mastery audit",
          prompt: `Give me a rapid 2-turn Feynman teach-back audit on "${focus}" to verify I can actually explain it without notes.`,
        },
      ];
    default: // standard
      return [
        {
          label: "Teach it in my own words",
          prompt: `Here is my plain-English explanation of "${focus}" — ask "why?" wherever I gloss over a step:\n\n`,
          isDraft: true,
        },
        {
          label: "Explain the key equation simply",
          prompt: `Ask me to translate the main equation or mechanism of "${focus}" into plain English and challenge any undefined terms.`,
        },
        {
          label: "Be a skeptical student",
          prompt: `Play a curious, slightly skeptical student learning "${focus}" for the first time. Ask me to explain the core idea from scratch.`,
        },
        {
          label: "Audit my worked example",
          prompt: `Let me walk you through an example of "${focus}" step-by-step and call out where my intuition gets fuzzy:\n\n`,
          isDraft: true,
        },
      ];
  }
}

function getMentorSuggestions(roleFocus?: string): TutorSuggestion[] {
  if (roleFocus) {
    return [
      {
        label: "2-week proof-of-work project",
        prompt: `Design a concrete, impressive 2-week proof-of-work project I could build right now to signal readiness for "${roleFocus}".`,
      },
      {
        label: "Position my background",
        prompt: `Looking at my saved interests, 3D Knowledge Web, and resume, how should I position my unconventional strengths for "${roleFocus}"?`,
      },
      {
        label: "Forever knowledge vs hype",
        prompt: `For "${roleFocus}", what is the timeless 'forever knowledge' I should master from first principles vs. tools that will change in 2 years?`,
      },
      {
        label: "Mock interview pressure-test",
        prompt: `Act as a sharp hiring manager for "${roleFocus}" and ask me one deep, realistic technical/strategic question to see how I think.`,
      },
    ];
  }
  return [
    {
      label: "Unexpected career intersections",
      prompt: "Based on my curiosities, 3D Knowledge Web, and background, what are 3 exciting roles or frontier niches I might have never heard of that fit me?",
    },
    {
      label: "30-day excitement sprint",
      prompt: "Help me turn my curiosities into an exciting 30-day learning + building sprint that compounds into real career leverage.",
    },
    {
      label: "What's accelerating right now?",
      prompt: "Where are the fastest-growing frontier curves right now (AI, space/aerospace, robotics, energy, biotech) for a curious polymath builder?",
    },
    {
      label: "Find hidden strengths in my resume",
      prompt: "Review my saved background/resume and interests — what rare cross-domain superpower do you see that I might be undervaluing?",
    },
  ];
}

function buildWelcomeMessage(
  synthesisTopics?: string,
  activeSubject?: string,
  tutorMode: TutorMode = "direct",
  depthMode: ChatDepthMode = "standard",
  unitTitle?: string,
  mentorMode?: boolean,
  mentorRoleFocus?: string,
): string {
  if (mentorMode) {
    if (mentorRoleFocus) {
      return `Welcome to your **Trajectory Mentor** session focused on **${mentorRoleFocus}**. I have your 3D Knowledge Web, passions, and resume context loaded — let's map out the timeless *forever knowledge*, exciting proof-of-work projects, and unconventional ways to break in or level up!`;
    }
    return `Welcome! I'm your **Career & Frontier Trajectory Mentor**. I can see your 3D Knowledge Web, stated passions, and optional resume — let's explore exciting industries, emerging roles you may not have heard of yet, and concrete next steps to turn your curiosity into real-world leverage.`;
  }
  const focus = unitTitle || activeSubject;
  const depthTag =
    depthMode === "survey"
      ? " (*Survey — intuition first*)"
      : depthMode === "deep"
      ? " (*Deep — first-principles rigor*)"
      : depthMode === "speed_run"
      ? " (*Speed — high-density rapid recall*)"
      : "";

  if (synthesisTopics) {
    return `I see you have mastered **${synthesisTopics}**... Let us see what you are truly capable of. I have constructed a Synthesis Quest to test your multidisciplinary understanding. Are you ready?`;
  }
  if (focus) {
    if (tutorMode === "socratic") {
      return `**Socratic Tutor**${depthTag}: I'll guide you through **${focus}** with probing questions instead of lecturing. Pick a prompt below or tell me which concept or assumption feels unclear right now.`;
    }
    if (tutorMode === "feynman") {
      return `**Feynman Technique**${depthTag}: Teach me **${focus}** in your own plain words as if I'm a curious beginner. I'll ask *"why?"* whenever a step hides behind jargon or an unstated assumption. Toggle **Grade Me** above for strict professor grading.`;
    }
    return `**Direct Tutor**${depthTag} on **${focus}**. Ask anything, test edge cases, or request cross-domain analogies — click **Log to 3D Map** anytime to distill insights into your 3D Knowledge Web.`;
  }
  return "Welcome to open-ended Agentic Learning! Explore any concept, ask questions, or jump across subjects. Click **Log to 3D Map** anytime to distill and save your scattered learnings into your 3D Knowledge Web so future courses recognize what you already know.";
}

export function AiChat({
  topic,
  unitTitle,
  depthMode: rawDepthMode,
  subjectHint,
  synthesisTopics,
  onClose,
  initialTutorMode = "direct",
  onTutorModeChange,
  initialDraft,
  mentorMode = false,
  mentorRoleFocus,
}: AiChatProps) {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const { speakTutorReply, tutorVoiceProfiles } = useTTS();
  const [voiceCallOpen, setVoiceCallOpen] = useState(false);
  const [autoSpeakOn, setAutoSpeakOn] = useState<boolean>(false);

  useEffect(() => {
    if (tutorVoiceProfiles?.autoSpeakReplies) {
      setAutoSpeakOn(true);
    }
  }, [tutorVoiceProfiles?.autoSpeakReplies]);

  const activeSubject = topic?.title || subjectHint || "";
  const depthMode = normalizeDepth(rawDepthMode);
  const [tutorMode, setTutorMode] = useState<TutorMode>(initialTutorMode);
  const activeVoiceMode: TutorVoiceModeKey = mentorMode ? "mentor" : tutorMode;
  const [feynmanGraded, setFeynmanGraded] = useState(false);
  const [showSuggestionsDrawer, setShowSuggestionsDrawer] = useState(true);

  const [messages, setMessages] = useState<Message[]>([
    {
      id: "welcome",
      role: "assistant",
      content: buildWelcomeMessage(synthesisTopics, activeSubject, initialTutorMode, depthMode, unitTitle, mentorMode, mentorRoleFocus),
      timestamp: new Date(),
    },
  ]);
  const [input, setInput] = useState(initialDraft || "");
  const [isLoading, setIsLoading] = useState(false);
  const [isDistilling, setIsDistilling] = useState(false);
  const [distilledSummary, setDistilledSummary] = useState<{
    concepts: string[];
    topics: { title: string; masteryPct: number }[];
    matchedUnitsCount: number;
    xpAwarded: number;
  } | null>(null);
  const [showProviderSetup, setShowProviderSetup] = useState(false);
  const [authRequired, setAuthRequired] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const socraticMode = tutorMode === "socratic";
  const feynmanMode = tutorMode === "feynman";
  const meta = TUTOR_META[tutorMode];

  const dynamicSuggestions = useMemo(
    () =>
      mentorMode
        ? getMentorSuggestions(mentorRoleFocus)
        : getTutorSuggestions(tutorMode, depthMode, activeSubject, unitTitle),
    [mentorMode, mentorRoleFocus, tutorMode, depthMode, activeSubject, unitTitle],
  );

  useEffect(() => {
    setTutorMode(initialTutorMode);
  }, [initialTutorMode]);

  useEffect(() => {
    setMessages((prev) => {
      if (prev.length === 1 && prev[0].id === "welcome") {
        return [
          {
            ...prev[0],
            content: buildWelcomeMessage(synthesisTopics, activeSubject, tutorMode, depthMode, unitTitle),
          },
        ];
      }
      return prev;
    });
  }, [tutorMode, depthMode, synthesisTopics, activeSubject, unitTitle]);

  useEffect(() => {
    if (initialDraft && initialDraft.trim()) {
      setInput(initialDraft);
      textareaRef.current?.focus();
    }
  }, [initialDraft]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  const selectTutorMode = (nextMode: TutorMode) => {
    setTutorMode(nextMode);
    onTutorModeChange?.(nextMode);
    if (nextMode !== "feynman") {
      setFeynmanGraded(false);
    }
  };

  const handleResetChat = () => {
    setMessages([
      {
        id: "welcome",
        role: "assistant",
        content: buildWelcomeMessage(synthesisTopics, activeSubject, tutorMode, depthMode, unitTitle),
        timestamp: new Date(),
      },
    ]);
    setDistilledSummary(null);
    setShowSuggestionsDrawer(true);
  };

  const handleSend = async (overrideMessage?: string) => {
    const textToSend = (overrideMessage ?? input).trim();
    if (!textToSend || isLoading) return;

    const userMessage: Message = {
      id: Date.now().toString(),
      role: "user",
      content: textToSend,
      timestamp: new Date(),
    };

    setMessages((prev) => [...prev, userMessage]);
    setInput("");
    setShowSuggestionsDrawer(false);
    setIsLoading(true);

    try {
      const response = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: userMessage.content,
          topicId: topic?.id,
          unitTitle: unitTitle || undefined,
          depthMode,
          socraticMode: mentorMode ? false : socraticMode,
          feynmanMode: mentorMode ? false : feynmanMode,
          feynmanGraded: !mentorMode && feynmanMode ? feynmanGraded : false,
          synthesisQuest: synthesisTopics,
          mentorMode,
          mentorRoleFocus: mentorRoleFocus || undefined,
          history: messages.map((m) => ({ role: m.role, content: m.content })),
        }),
      });

      if (!response.ok) {
        if (response.status === 401) {
          setAuthRequired(true);
          setShowProviderSetup(true);
          setIsLoading(false);
          setInput(userMessage.content);
          setMessages((prev) => prev.filter((m) => m.id !== userMessage.id));
          return;
        }
        if (response.status === 402) {
          const errorData = await response.json();
          if (errorData.error === "CHAT_PROVIDER_REQUIRED") {
            setAuthRequired(false);
            setShowProviderSetup(true);
            setIsLoading(false);
            setInput(userMessage.content);
            setMessages((prev) => prev.filter((m) => m.id !== userMessage.id));
            return;
          }
        }
        throw new Error("Failed to get response");
      }

      const reader = response.body?.getReader();
      const decoder = new TextDecoder();
      let assistantContent = "";

      const assistantMessage: Message = {
        id: (Date.now() + 1).toString(),
        role: "assistant",
        content: "",
        timestamp: new Date(),
      };

      setMessages((prev) => [...prev, assistantMessage]);

      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          const chunk = decoder.decode(value);
          const lines = chunk.split("\n");

          for (const line of lines) {
            if (line.startsWith("data: ")) {
              try {
                const data = JSON.parse(line.slice(6));

                if (data.error === "CHAT_PROVIDER_REQUIRED") {
                  setAuthRequired(false);
                  setShowProviderSetup(true);
                  setIsLoading(false);
                  setInput(userMessage.content);
                  setMessages((prev) =>
                    prev.filter((m) => m.id !== userMessage.id && m.id !== assistantMessage.id),
                  );
                  return;
                }
                if (data.error && !assistantContent) {
                  assistantContent = `${data.message || data.error} (Configure or verify your AI key in Settings → AI Provider.)`;
                  setMessages((prev) =>
                    prev.map((m) =>
                      m.id === assistantMessage.id ? { ...m, content: assistantContent } : m,
                    ),
                  );
                }

                if (data.content) {
                  assistantContent += data.content;
                  setMessages((prev) =>
                    prev.map((m) =>
                      m.id === assistantMessage.id ? { ...m, content: assistantContent } : m,
                    ),
                  );
                }
              } catch {
                // Skip invalid JSON
              }
            }
          }
        }
      }
      if (assistantContent.trim() && (autoSpeakOn || voiceCallOpen)) {
        void speakTutorReply(assistantContent, activeVoiceMode);
      }
    } catch (error) {
      console.error("Chat error:", error);
      setMessages((prev) => [
        ...prev,
        {
          id: (Date.now() + 1).toString(),
          role: "assistant",
          content:
            "Live AI Tutor chat requires signing in and connecting your own AI key in **Settings → AI Provider** (Gemini, OpenRouter, Hugging Face, xAI, or local Ollama). You can still use all course lessons, audio narration, quizzes, the **Scratch Sheet**, and the **Feynman Blank Sheet** inside each lesson unit without an API key.",
          timestamp: new Date(),
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleSuggestion = (s: TutorSuggestion) => {
    setInput(s.prompt);
    textareaRef.current?.focus();
    // Move cursor to end for smooth editing
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        const len = s.prompt.length;
        textareaRef.current.setSelectionRange(len, len);
      }
    });
  };

  const handleDistillToMap = async () => {
    const userMessages = messages.filter((m) => m.role === "user");
    const manualNote = input.trim();
    if (userMessages.length === 0 && !manualNote) {
      toast({
        title: "Nothing to log yet",
        description: "Ask a question, discuss a concept, or type a learning note in the box below first.",
        variant: "destructive",
      });
      return;
    }
    setIsDistilling(true);
    try {
      const res = await apiRequest("POST", "/api/learn/ledger/distill-chat", {
        topicId: topic?.id,
        topicTitle: activeSubject || undefined,
        manualSummary: userMessages.length === 0 ? manualNote : undefined,
        history: messages
          .filter((m) => m.id !== "welcome")
          .map((m) => ({ role: m.role, content: m.content })),
      });
      const data = await res.json();
      const concepts = (data.entries || []).map((e: any) => e.conceptTitle);
      const touched = (data.touchedTopics || []).map((t: any) => ({
        title: t.title,
        masteryPct: t.masteryPct,
      }));
      setDistilledSummary({
        concepts,
        topics: touched,
        matchedUnitsCount: data.matchedUnitsCount || 0,
        xpAwarded: data.xpAwarded || 0,
      });
      if (userMessages.length === 0 && manualNote) {
        setInput("");
      }
      queryClient.invalidateQueries({ queryKey: ["/api/knowledge-graph"] });
      queryClient.invalidateQueries({ queryKey: ["/api/learn/prior-knowledge"] });
      if (topic?.id) {
        queryClient.invalidateQueries({ queryKey: ["/api/learn/topics", topic.id, "prior-knowledge"] });
        queryClient.invalidateQueries({ queryKey: ["/api/lessons", topic.id, "outline"] });
      }
      toast({
        title: `Logged ${concepts.length} concept${concepts.length === 1 ? "" : "s"} to your 3D Map!`,
        description: `+${data.xpAwarded || 15} XP · Reconciled with ${touched.map((t: any) => `${t.title} (${t.masteryPct}%)`).join(", ") || "your knowledge ledger"}.`,
      });
    } catch (err: any) {
      toast({
        title: "Could not log learnings",
        description: err?.message || "Try again in a moment.",
        variant: "destructive",
      });
    } finally {
      setIsDistilling(false);
    }
  };

  return (
    <motion.div
      className="fixed inset-0 z-50 md:inset-auto md:right-0 md:top-0 md:bottom-0 w-full md:w-[430px] lg:w-[490px] max-w-full bg-background border-l border-border shadow-2xl flex flex-col overflow-hidden"
      initial={{ x: "100%" }}
      animate={{ x: 0 }}
      exit={{ x: "100%" }}
      transition={{ type: "spring", stiffness: 300, damping: 30 }}
      data-testid="panel-ai-chat"
    >
      {/* Responsive 2-Row Header — Title & Close pinned cleanly; Controls wrap smoothly on any viewport */}
      <header
        className={cn(
          "border-b border-border bg-gradient-to-b px-4 pt-3.5 pb-3 space-y-2.5 shrink-0",
          meta.headerTint,
        )}
      >
        {/* Row 1: Identity + Subject + Always-visible Close button */}
        <div className="flex items-start justify-between gap-2 min-w-0">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <div
              className={cn(
                "p-2 rounded-xl border shrink-0 mt-0.5",
                mentorMode ? "bg-purple-500/15 border-purple-500/40" : meta.accentBg,
                !mentorMode && meta.accentBorder,
              )}
            >
              {mentorMode ? (
                <Compass className="h-4 w-4 text-purple-400" />
              ) : (
                <Sparkles className={cn("h-4 w-4", meta.accentText)} />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h2 className="font-semibold text-sm leading-tight truncate">
                  {mentorMode
                    ? "Trajectory Mentor"
                    : synthesisTopics
                      ? "Synthesis Quest"
                      : "Agentic Learning Studio"}
                </h2>
                <Badge
                  variant="outline"
                  className={cn(
                    "text-[10px] h-4 px-1.5 font-medium shrink-0",
                    mentorMode
                      ? "border-purple-500/40 text-purple-400"
                      : "border-border/80 text-muted-foreground",
                  )}
                >
                  {mentorMode ? "Career & Frontier Guide" : `${DEPTH_LABELS[depthMode]} Depth`}
                </Badge>
              </div>
              <p
                className="text-xs text-muted-foreground line-clamp-2 mt-0.5 leading-snug"
                title={mentorRoleFocus || (unitTitle ? `${activeSubject} — ${unitTitle}` : activeSubject || undefined)}
              >
                {mentorMode
                  ? mentorRoleFocus
                    ? `Focus: ${mentorRoleFocus}`
                    : "Passions × 3D Knowledge Web × Frontier Markets"
                  : synthesisTopics
                    ? `Topics: ${synthesisTopics}`
                    : unitTitle
                      ? `Lesson: ${unitTitle}`
                      : activeSubject
                        ? activeSubject
                        : "Open-ended learning → synced to 3D Map"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {messages.length > 1 && (
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-muted-foreground hover:text-foreground"
                onClick={handleResetChat}
                title="Start a fresh tutor thread"
                data-testid="button-reset-chat"
              >
                <RotateCcw className="h-4 w-4" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0"
              onClick={onClose}
              aria-label="Close tutor panel"
              data-testid="button-close-chat"
            >
              <X className="h-5 w-5" />
            </Button>
          </div>
        </div>

        {/* Row 2: Clean 3-way Tutor Mode Switcher (hidden in Mentor Mode) + Log to 3D Map */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {!mentorMode ? (
          <div
            className="inline-flex items-center rounded-lg border border-border/80 bg-muted/40 p-0.5 gap-0.5"
            role="tablist"
            aria-label="Tutor mode"
          >
            {(["direct", "socratic", "feynman"] as const).map((m) => {
              const Icon = TUTOR_META[m].icon;
              const active = tutorMode === m;
              return (
                <button
                  key={m}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => selectTutorMode(m)}
                  className={cn(
                    "inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-all whitespace-nowrap",
                    active
                      ? m === "feynman"
                        ? "bg-amber-500/20 text-amber-700 dark:text-amber-300 shadow-sm ring-1 ring-amber-500/40"
                        : m === "socratic"
                        ? "bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 shadow-sm ring-1 ring-indigo-500/40"
                        : "bg-primary text-primary-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                  data-testid={`button-chat-mode-${m}`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{TUTOR_META[m].label}</span>
                </button>
              );
            })}
          </div>
          ) : (
            <span className="text-[11px] text-purple-300/90 font-medium">
              Grounded in your 3D Map, interests &amp; resume
            </span>
          )}

          <div className="flex items-center gap-1.5 flex-wrap">
            {feynmanMode && (
              <button
                type="button"
                onClick={() => setFeynmanGraded((v) => !v)}
                className={cn(
                  "inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border text-[11px] font-semibold transition-colors whitespace-nowrap",
                  feynmanGraded
                    ? "bg-amber-500/20 border-amber-500/60 text-amber-700 dark:text-amber-300"
                    : "bg-background/70 border-border text-muted-foreground hover:text-foreground hover:border-amber-500/40",
                )}
                title="Strict Professor Mode: grades your Feynman explanation harshly and flags every flaw or unstated assumption"
                data-testid="toggle-feynman-grade-me"
              >
                <ShieldAlert className={cn("h-3.5 w-3.5 shrink-0", feynmanGraded ? "text-amber-500" : "text-muted-foreground")} />
                <span>Grade Me: {feynmanGraded ? "ON" : "Off"}</span>
              </button>
            )}

            <Button
              variant={voiceCallOpen ? "default" : "outline"}
              size="sm"
              onClick={() => setVoiceCallOpen((v) => !v)}
              className={cn(
                "h-7 px-2.5 text-xs gap-1 whitespace-nowrap",
                !voiceCallOpen && "border-primary/40 text-primary hover:bg-primary/10",
              )}
              title="Talk hands-free or open a full-duplex WebRTC voice call with this tutor"
              data-testid="button-toggle-voice-tutor"
            >
              <PhoneCall className="h-3.5 w-3.5" />
              <span>{voiceCallOpen ? "Voice On" : "Voice Call"}</span>
            </Button>

            <Button
              variant={autoSpeakOn ? "secondary" : "ghost"}
              size="icon"
              onClick={() => setAutoSpeakOn((v) => !v)}
              className={cn("h-7 w-7", autoSpeakOn && "text-primary")}
              title={autoSpeakOn ? "Auto-speak tutor replies: ON" : "Auto-speak tutor replies: OFF"}
              data-testid="button-toggle-auto-speak-tutor"
            >
              <Volume2 className="h-3.5 w-3.5" />
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={handleDistillToMap}
              disabled={isDistilling}
              className="h-7 px-2.5 text-xs gap-1 border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 whitespace-nowrap"
              title="Distill concepts from this conversation and save them into your 3D Knowledge Web & course ledger"
              data-testid="button-distill-to-3d-map"
            >
              {isDistilling ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <MapPin className="h-3.5 w-3.5" />}
              <span>Log to 3D Map</span>
            </Button>
          </div>
        </div>
      </header>

      {/* Active Teaching Method Explainer Strip */}
      <div className="px-4 py-2 border-b border-border/70 bg-muted/25 text-[11px] text-muted-foreground flex flex-wrap items-center justify-between gap-2 shrink-0">
        <span className="leading-snug flex-1 min-w-[200px]">
          <strong className="text-foreground">
            {tutorMode === "socratic"
              ? "Socratic Method:"
              : tutorMode === "feynman"
              ? feynmanGraded
                ? "Feynman Strict Grader:"
                : "Feynman Technique:"
              : "Direct Q&A:"}
          </strong>{" "}
          {tutorMode === "feynman" && feynmanGraded
            ? "Strict professor mode active — you'll get a blunt letter grade and every undefined term or logical leap called out."
            : meta.summary}
        </span>
        <button
          type="button"
          onClick={() => setShowProviderSetup(true)}
          className="text-[10px] font-medium text-primary hover:underline shrink-0"
          data-testid="button-chat-ai-setup-info"
        >
          AI Key / Setup
        </button>
      </div>

      {/* Live Voice & Full-Duplex WebRTC Tutor Panel */}
      {voiceCallOpen && (
        <VoiceTutorPanel
          tutorMode={activeVoiceMode}
          topicId={topic?.id}
          topicTitle={topic?.title}
          unitTitle={unitTitle}
          roleFocus={mentorRoleFocus}
          isTutorThinking={isLoading}
          onUserTranscript={(transcript) => {
            void handleSend(transcript);
          }}
          onRemoteTranscript={(role, text) => {
            setMessages((prev) => [
              ...prev,
              {
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                role,
                content: text,
                timestamp: new Date(),
              },
            ]);
          }}
          onClose={() => setVoiceCallOpen(false)}
        />
      )}

      {/* Provider Setup Overlay */}
      {showProviderSetup && (
        <div className="absolute inset-0 bg-background/95 z-10 flex flex-col items-center justify-center p-6 text-center overflow-y-auto">
          <div className="p-4 rounded-full bg-primary/10 mb-4">
            <Key className="h-8 w-8 text-primary" />
          </div>
          <h3 className="text-lg font-semibold mb-2">
            {authRequired ? "Sign In & Connect Your AI Key" : "Set Up Live AI Tutor Chat"}
          </h3>
          <p className="text-muted-foreground mb-5 max-w-sm text-sm">
            {authRequired
              ? "All course lessons, audio narration, quizzes, Scratch Sheet, and Feynman Blank Sheet work without an account. For live Socratic or Feynman conversations, sign in and connect your own AI key:"
              : "Course content, Scratch Sheet, and the in-lesson Feynman Blank Sheet are always free. For live Socratic or Feynman chat, connect your own AI provider in Settings:"}
          </p>

          <div className="space-y-2.5 w-full max-w-xs mb-6">
            <div className="flex items-center gap-3 p-2.5 rounded-lg border bg-card">
              <Zap className="h-5 w-5 text-amber-500 shrink-0" />
              <div className="text-left">
                <p className="font-medium text-sm">Your Existing Subscription (OAuth)</p>
                <p className="text-xs text-muted-foreground">ChatGPT Plus/Pro, SuperGrok, Nous Portal, or 1-click OpenRouter</p>
              </div>
            </div>
            <div className="flex items-center gap-3 p-2.5 rounded-lg border bg-card">
              <Zap className="h-5 w-5 text-blue-500 shrink-0" />
              <div className="text-left">
                <p className="font-medium text-sm">Free API Key (No Credit Card)</p>
                <p className="text-xs text-muted-foreground">Google AI Studio (Gemini free tier) or Hugging Face</p>
              </div>
            </div>
            <div className="flex items-center gap-3 p-2.5 rounded-lg border bg-card">
              <Server className="h-5 w-5 text-green-500 shrink-0" />
              <div className="text-left">
                <p className="font-medium text-sm">Local AI (Ollama / LM Studio)</p>
                <p className="text-xs text-muted-foreground">Run privately on your own computer for $0</p>
              </div>
            </div>
            <div className="flex items-center gap-3 p-2.5 rounded-lg border border-emerald-500/40 bg-emerald-500/5">
              <Sparkles className="h-5 w-5 text-emerald-500 shrink-0" />
              <div className="text-left">
                <p className="font-medium text-sm">Optional Prepaid Credits (Zero Setup)</p>
                <p className="text-xs text-muted-foreground">Non-expiring $5+ credit packs in Settings — no API keys or subscription</p>
              </div>
            </div>
          </div>

          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={() => setShowProviderSetup(false)}
              data-testid="button-cancel-setup"
            >
              Back to Chat
            </Button>
            <Button
              onClick={() => {
                onClose();
                setLocation(authRequired ? "/signin" : "/settings");
              }}
              data-testid="button-go-to-settings"
            >
              <Settings className="h-4 w-4 mr-2" />
              {authRequired ? "Sign In / Set Up Key" : "Go to Settings"}
            </Button>
          </div>
        </div>
      )}

      {/* Conversation Stream */}
      <ScrollArea className="flex-1 p-4" ref={scrollRef}>
        <div className="space-y-4">
          {messages.map((message) => (
            <motion.div
              key={message.id}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className={cn(
                "flex gap-2.5",
                message.role === "user" ? "flex-row-reverse" : "flex-row",
              )}
            >
              <Avatar className="h-8 w-8 shrink-0">
                <AvatarFallback
                  className={cn(
                    message.role === "assistant"
                      ? cn(meta.accentBg, meta.accentText)
                      : "bg-muted text-foreground",
                  )}
                >
                  {message.role === "assistant" ? (
                    <Sparkles className="h-4 w-4" />
                  ) : (
                    <User className="h-4 w-4" />
                  )}
                </AvatarFallback>
              </Avatar>

              <div
                className={cn(
                  "max-w-[84%] rounded-2xl px-4 py-2.5 text-sm",
                  message.role === "user"
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted/80 border border-border/50",
                )}
              >
                {message.role === "assistant" ? (
                  <div className="space-y-1.5">
                    <LessonMarkdown
                      text={message.content}
                      className="space-y-2 text-sm break-words [overflow-wrap:anywhere]"
                    />
                    <div className="flex justify-end pt-0.5">
                      <button
                        type="button"
                        onClick={() => void speakTutorReply(message.content, activeVoiceMode)}
                        className="inline-flex items-center gap-1 text-[10px] text-muted-foreground hover:text-primary transition-colors"
                        title={`Listen in ${activeVoiceMode} tutor voice`}
                      >
                        <Volume2 className="h-3 w-3" />
                        <span>Listen</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm whitespace-pre-wrap break-words">{message.content}</p>
                )}
              </div>
            </motion.div>
          ))}

          {isLoading && messages[messages.length - 1]?.role === "user" && (
            <div className="flex gap-2.5">
              <Avatar className="h-8 w-8 shrink-0">
                <AvatarFallback className={cn(meta.accentBg, meta.accentText)}>
                  <Sparkles className="h-4 w-4" />
                </AvatarFallback>
              </Avatar>
              <div className="bg-muted rounded-2xl px-4 py-2.5 flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Thinking in {meta.label} · {DEPTH_LABELS[depthMode]} mode…</span>
              </div>
            </div>
          )}

          {distilledSummary && (
            <div
              className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 space-y-2 text-xs"
              data-testid="card-distilled-summary"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4" />
                  Saved to Unified Knowledge Ledger &amp; 3D Map
                </span>
                <Badge variant="outline" className="border-emerald-500/40 text-emerald-500 text-[10px]">
                  +{distilledSummary.xpAwarded} XP
                </Badge>
              </div>
              <div className="flex flex-wrap gap-1">
                {distilledSummary.concepts.map((c, idx) => (
                  <Badge key={idx} variant="secondary" className="text-[10px]">
                    {c}
                  </Badge>
                ))}
              </div>
              {distilledSummary.topics.length > 0 && (
                <p className="text-[11px] text-muted-foreground">
                  3D Map Nodes updated:{" "}
                  {distilledSummary.topics.map((t) => `${t.title} (${t.masteryPct}% mastery)`).join(", ")}
                  {distilledSummary.matchedUnitsCount > 0
                    ? ` · ${distilledSummary.matchedUnitsCount} course unit(s) pre-credited`
                    : ""}
                </p>
              )}
            </div>
          )}
        </div>
      </ScrollArea>

      {/* Dynamic Depth × Tutor Prompt Starters (always toggleable, tailored to both modes) */}
      <div className="px-4 pt-2 pb-2 border-t border-border/60 bg-muted/15 shrink-0">
        <button
          type="button"
          onClick={() => setShowSuggestionsDrawer((v) => !v)}
          className="w-full flex items-center justify-between text-[11px] text-muted-foreground hover:text-foreground transition-colors"
          data-testid="button-toggle-tutor-suggestions"
        >
          <span className="flex items-center gap-1.5 font-medium">
            <Lightbulb className={cn("h-3.5 w-3.5", meta.accentText)} />
            <span>
              {meta.label} · {DEPTH_LABELS[depthMode]} prompts
            </span>
          </span>
          <span className="inline-flex items-center gap-1 text-[10px]">
            <span>{showSuggestionsDrawer ? "Hide" : "Show"}</span>
            {showSuggestionsDrawer ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5" />
            )}
          </span>
        </button>

        {showSuggestionsDrawer && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 mt-2">
            {dynamicSuggestions.map((s) => (
              <button
                key={s.label}
                type="button"
                onClick={() => handleSuggestion(s)}
                title={s.prompt}
                className={cn(
                  "text-left rounded-lg border px-2.5 py-2 text-xs transition-all group flex flex-col gap-0.5",
                  "bg-background/80 hover:bg-accent/60 border-border/80 hover:border-primary/40",
                )}
                data-testid={`button-suggestion-${s.label.slice(0, 14).toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
              >
                <span className="font-medium text-foreground leading-tight flex items-center justify-between gap-1">
                  <span className="truncate">{s.label}</span>
                  {s.isDraft && (
                    <span className="text-[9px] uppercase tracking-wide px-1 py-0.2 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 shrink-0">
                      Draft
                    </span>
                  )}
                </span>
                <span className="text-[10px] text-muted-foreground line-clamp-1">
                  {s.prompt.trim()}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Composer */}
      <div className="p-3.5 border-t border-border bg-background shrink-0">
        <div className="flex gap-2 items-end">
          <Textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={meta.placeholder}
            className="min-h-[44px] max-h-36 resize-none text-sm"
            rows={1}
            data-testid="input-chat-message"
          />
          <Button
            type="button"
            variant={voiceCallOpen ? "secondary" : "outline"}
            size="icon"
            className="h-11 w-11 shrink-0"
            onClick={() => setVoiceCallOpen((v) => !v)}
            title="Voice input / Hands-free voice call"
            data-testid="button-composer-mic"
          >
            <Mic className="h-4 w-4" />
          </Button>
          <Button
            size="icon"
            className="h-11 w-11 shrink-0"
            onClick={() => handleSend()}
            disabled={!input.trim() || isLoading}
            data-testid="button-send-message"
          >
            {isLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
          </Button>
        </div>
      </div>
    </motion.div>
  );
}
