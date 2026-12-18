/**
 * Phase 9 — Adaptive Learning routes
 * Continue continuum, goals, prefs, timeline, course plans
 */
import type { Express, Response } from "express";
import { z } from "zod";
import { scoreCourse, blockingIssues, normalizeTitle, findDuplicateTitle } from "../content-quality";
import { isAdminEmail } from "../auth/localAuth";
import { storage } from "../storage";
import { isAuthenticated, optionalAuth } from "../replit_integrations/auth";
import { generateLessonOutline } from "./ai";
import { providerConfigFromProfile, hasByokOrCredits } from "../ai-providers";
import { indexTopicToFlywheel, indexUnitToFlywheel } from "../embeddings";
import { hasUsableCreditBalance } from "../credits-router";
import { db } from "../db";
import { sql } from "drizzle-orm";
import {
  CURRENT_GENERATOR_VERSION,
  inferDomainVolatility,
  computeNextRefreshDue,
  isTechnicalStemSubject,
} from "@shared/provenance";
import { courseUrl } from "@shared/urls";

function mapCreditOrByokError(err: any): { status: number; code: string; message: string } | null {
  const msg = err?.message || String(err);
  if (msg.includes("INSUFFICIENT_CREDITS")) {
    return { status: 402, code: "INSUFFICIENT_CREDITS", message: msg };
  }
  if (msg.includes("BYOC_REQUIRED")) {
    return {
      status: 402,
      code: "BYOC_REQUIRED",
      message:
        "Top up Synapse Prepaid Credits, connect a subscription, or add API keys in Settings — or author with Hermes Agent via Personal Access Token.",
    };
  }
  if (msg.includes("CREDITS_RATE_LIMITED")) {
    return { status: 429, code: "CREDITS_RATE_LIMITED", message: msg };
  }
  if (msg.includes("PLATFORM_CREDITS_UPSTREAM_EXHAUSTED") || msg.includes("CREDITS_NOT_CONFIGURED")) {
    return { status: 503, code: "PLATFORM_CREDITS_UPSTREAM_EXHAUSTED", message: msg };
  }
  if (msg.includes("CREDITS_PRICE_GUARD")) {
    return { status: 503, code: "CREDITS_PRICE_GUARD", message: msg };
  }
  if (msg.includes("COURSE_PLAN_FAILED")) {
    return { status: 502, code: "COURSE_PLAN_FAILED", message: msg.replace(/^COURSE_PLAN_FAILED:\s*/i, "") };
  }
  return null;
}

const depthModes = ["survey", "standard", "deep", "speed_run", "first_principles", "goal"] as const;
const tutorModes = ["direct", "socratic", "feynman"] as const;
const contentViews = ["full", "skim"] as const;

const globalPrefsSchema = z.object({
  defaultDepthMode: z.enum(["survey", "standard", "deep", "speed_run", "first_principles"]).optional(),
  preferredTutorMode: z.enum(tutorModes).optional(),
  defaultContentView: z.enum(contentViews).optional(),
});

const topicPrefsSchema = z.object({
  depthMode: z.enum(["survey", "standard", "deep", "speed_run", "first_principles"]).optional(),
  tutorMode: z.enum(tutorModes).optional(),
  contentView: z.enum(contentViews).optional(),
  paceMode: z.enum(["fast_track", "balanced", "rigorous"]).optional(),
  interestFocus: z.string().max(240).nullable().optional(),
  technicalLevel: z.enum(["beginner", "intermediate", "advanced", "expert"]).nullable().optional(),
  audioPreloadMode: z.enum(["off", "lookahead_2", "full_course"]).optional(),
});

const goalSchema = z.object({
  goalText: z.string().min(5).max(6000),
  topicTitle: z.string().min(2).max(120).optional(),
  categoryId: z.number().int().positive().optional(),
  courseLength: z.enum(["quick", "standard", "deep"]).optional(),
  technicalLevel: z.enum(["beginner", "intermediate", "advanced", "expert"]).optional(),
  /** Force the agent-context section on/off; defaults to the isTechnicalGoal heuristic */
  includeAgentContext: z.boolean().optional(),
  /** Optional Job Description / Role Prep mode inside JIT */
  rolePrepMode: z.enum(["interview", "new_role"]).optional(),
  jobDescription: z.string().max(6000).optional(),
  /** Course shape; defaults to rapid_bootstrap for goals */
  archetype: z
    .enum(["rapid_bootstrap", "focused_skill", "foundation", "deep_dive", "frontier_survey", "cross_domain", "case_studio", "first_principles"])
    .optional(),
});

export function registerLearnRoutes(app: Express) {
  // ── Continue learning continuum ───────────────────────────────────────────
  app.get("/api/learn/continue", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const limit = Math.min(parseInt(String(req.query.limit || "8"), 10) || 8, 20);
      const items = await storage.getContinueLearning(userId, limit);
      res.json(items);
    } catch (error) {
      console.error("Error fetching continue learning:", error);
      res.status(500).json({ error: "Failed to fetch continue learning" });
    }
  });

  // Library: goals + Hermes-authored + in-progress (no need to have opened a unit)
  app.get("/api/learn/my-courses", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const limit = Math.min(parseInt(String(req.query.limit || "40"), 10) || 40, 100);
      const items = await storage.getMyCourses(userId, limit);
      res.json(items);
    } catch (error) {
      console.error("Error fetching my courses:", error);
      res.status(500).json({ error: "Failed to fetch my courses" });
    }
  });

  // Remove a course from the user's library (goals/custom/Hermes/progress).
  // Deletes per-user artifacts; deletes the shared topic only if nobody else uses it.
  app.delete("/api/learn/my-courses/:topicId", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const topicId = parseInt(req.params.topicId, 10);
      if (Number.isNaN(topicId) || topicId <= 0) return res.status(400).json({ error: "Invalid topicId" });
      const result = await storage.removeCourseForUser(userId, topicId);
      res.json({ ok: true, ...result });
    } catch (error) {
      console.error("Error removing course:", error);
      res.status(500).json({ error: "Failed to remove course" });
    }
  });

  // ── Global learning prefs (profile) ───────────────────────────────────────
  app.get("/api/learn/prefs", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const profile = await storage.getUserProfile(userId);
      res.json({
        defaultDepthMode: profile?.defaultDepthMode || "standard",
        preferredTutorMode: profile?.preferredTutorMode || "direct",
        defaultContentView: profile?.defaultContentView || "full",
        allowTestOut: profile?.allowTestOut ?? false,
        technicalLevel: profile?.technicalLevel || "beginner",
      });
    } catch (error) {
      console.error("Error fetching learning prefs:", error);
      res.status(500).json({ error: "Failed to fetch learning prefs" });
    }
  });

  app.put("/api/learn/prefs", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const parsed = globalPrefsSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid prefs", details: parsed.error.flatten() });
      }
      const profile = await storage.createOrUpdateUserProfile(userId, parsed.data);
      res.json({
        defaultDepthMode: profile.defaultDepthMode || "standard",
        preferredTutorMode: profile.preferredTutorMode || "direct",
        defaultContentView: profile.defaultContentView || "full",
      });
    } catch (error) {
      console.error("Error updating learning prefs:", error);
      res.status(500).json({ error: "Failed to update learning prefs" });
    }
  });

  // ── Per-topic prefs ───────────────────────────────────────────────────────
  app.get("/api/learn/topics/:topicId/prefs", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const topicId = parseInt(req.params.topicId, 10);
      if (Number.isNaN(topicId)) return res.status(400).json({ error: "Invalid topicId" });

      const profile = await storage.getUserProfile(userId);
      const topicPrefs = await storage.getTopicLearningPrefs(userId, topicId);

      res.json({
        depthMode: topicPrefs?.depthMode || profile?.defaultDepthMode || "standard",
        tutorMode: topicPrefs?.tutorMode || profile?.preferredTutorMode || "direct",
        contentView: topicPrefs?.contentView || profile?.defaultContentView || "full",
        paceMode: topicPrefs?.paceMode || "balanced",
        interestFocus: topicPrefs?.interestFocus || "",
        technicalLevel: topicPrefs?.technicalLevel ?? null,
        audioPreloadMode: topicPrefs?.audioPreloadMode || "off",
        isTopicOverride: !!topicPrefs,
      });
    } catch (error) {
      console.error("Error fetching topic prefs:", error);
      res.status(500).json({ error: "Failed to fetch topic prefs" });
    }
  });

  app.put("/api/learn/topics/:topicId/prefs", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const topicId = parseInt(req.params.topicId, 10);
      if (Number.isNaN(topicId)) return res.status(400).json({ error: "Invalid topicId" });

      const parsed = topicPrefsSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid prefs", details: parsed.error.flatten() });
      }

      const topic = await storage.getTopicById(topicId);
      if (!topic) return res.status(404).json({ error: "Topic not found" });

      const prefs = await storage.upsertTopicLearningPrefs(userId, topicId, parsed.data);
      await storage.recordTimelineEvent({
        userId,
        topicId,
        eventType: "mode_changed",
        metadata: parsed.data,
      });
      res.json(prefs);
    } catch (error) {
      console.error("Error updating topic prefs:", error);
      res.status(500).json({ error: "Failed to update topic prefs" });
    }
  });

  // ── Course plan + OER ─────────────────────────────────────────────────────
  app.get("/api/topics/:topicId/course-plan", async (req: any, res: Response) => {
    try {
      const topicId = parseInt(req.params.topicId, 10);
      if (Number.isNaN(topicId)) return res.status(400).json({ error: "Invalid topicId" });
      const plan = await storage.getLatestCoursePlan(topicId);
      if (!plan) return res.status(404).json({ error: "No course plan found" });
      res.json(plan);
    } catch (error) {
      console.error("Error fetching course plan:", error);
      res.status(500).json({ error: "Failed to fetch course plan" });
    }
  });

  // ── Whole-Course Export Payload (for 1-click Word Monograph .doc download) ─
  app.get("/api/learn/topics/:topicId/export", optionalAuth, async (req: any, res: Response) => {
    try {
      const topicId = parseInt(req.params.topicId, 10);
      if (Number.isNaN(topicId) || topicId <= 0) {
        return res.status(400).json({ error: "Invalid topicId" });
      }
      const topic = await storage.getTopicById(topicId);
      if (!topic) return res.status(404).json({ error: "Topic not found" });

      const userId: string | undefined = req.user?.claims?.sub;
      const isAdmin = isAdminEmail(req.user?.claims?.email);
      if (!topic.published && !isAdmin && topic.ownerUserId !== userId) {
        return res.status(403).json({ error: "Course is private" });
      }

      const [units, coursePlan] = await Promise.all([
        storage.getLessonUnits(topicId),
        storage.getLatestCoursePlan(topicId).catch(() => undefined),
      ]);

      const diffOrder: Record<string, number> = {
        beginner: 0,
        intermediate: 1,
        advanced: 2,
        nextgen: 3,
      };
      const sortedUnits = [...units].sort((a, b) => {
        const da = diffOrder[a.difficulty] ?? 9;
        const dbDiff = diffOrder[b.difficulty] ?? 9;
        if (da !== dbDiff) return da - dbDiff;
        return a.unitIndex - b.unitIndex;
      });

      res.json({
        topic,
        coursePlan: coursePlan?.planJson || null,
        units: sortedUnits.map((u) => ({
          id: u.id,
          title: u.title,
          difficulty: u.difficulty,
          unitIndex: u.unitIndex,
          outline: u.outline,
          contentJson: u.contentJson,
        })),
      });
    } catch (error) {
      console.error("Error exporting course:", error);
      res.status(500).json({ error: "Failed to export course" });
    }
  });

  // ── Timeline ──────────────────────────────────────────────────────────────
  app.get("/api/learn/timeline", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const limit = Math.min(parseInt(String(req.query.limit || "50"), 10) || 50, 200);
      const events = await storage.getUserTimeline(userId, limit);
      res.json(events);
    } catch (error) {
      console.error("Error fetching timeline:", error);
      res.status(500).json({ error: "Failed to fetch timeline" });
    }
  });

  // ── Goals ─────────────────────────────────────────────────────────────────
  app.get("/api/learn/goals", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const status = typeof req.query.status === "string" ? req.query.status : undefined;
      const goals = await storage.getUserLearningGoals(userId, status);
      res.json(goals);
    } catch (error) {
      console.error("Error fetching goals:", error);
      res.status(500).json({ error: "Failed to fetch goals" });
    }
  });

  app.post("/api/learn/goal", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const parsed = goalSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid goal", details: parsed.error.flatten() });
      }

      const { goalText, topicTitle, categoryId, courseLength, technicalLevel, includeAgentContext, rolePrepMode, jobDescription, archetype } = parsed.data;

      // Derive a short topic title from the goal or role prep if not provided
      const baseTitle =
        topicTitle ||
        (goalText.length > 80 ? goalText.slice(0, 77) + "…" : goalText).replace(/^I want to /i, "").replace(/^Learn /i, "");
      const title =
        rolePrepMode === "interview" && !topicTitle
          ? `Interview Sprint: ${baseTitle}`.slice(0, 110)
          : rolePrepMode === "new_role" && !topicTitle
            ? `First 30 Days: ${baseTitle}`.slice(0, 110)
            : baseTitle;

      const jdExcerpt = jobDescription?.trim() ? `\n\nPASTED JOB DESCRIPTION / ROLE REQUIREMENTS:\n${jobDescription.trim().slice(0, 4500)}` : "";
      const roleLensInstruction =
        rolePrepMode === "interview"
          ? "ROLE PREP LENS — INTERVIEW SPRINT: Focus strictly on high-signal interview questions, architectural/domain mental models, technical/case drills, failure modes interviewers probe, and smart questions to ask the panel. Skip skills the learner already mastered on their 3D Knowledge Web."
          : rolePrepMode === "new_role"
            ? "ROLE PREP LENS — FIRST 30 DAYS ON THE JOB: Focus on practical day-one workflows, core domain jargon/acronyms from the JD, architecture patterns, key metrics, and common early-tenure pitfalls. Skip concepts the learner already knows."
            : "";

      const effectiveGoalPrompt = [goalText.trim(), roleLensInstruction, jdExcerpt].filter(Boolean).join("\n");
      const description = rolePrepMode
        ? `${rolePrepMode === "interview" ? "Interview prep sprint" : "New-role ramp-up"}: ${goalText.slice(0, 220)}`
        : `Goal-oriented path: ${goalText.slice(0, 240)}`;

      // BYOC: learner's Settings keys first (xAI / Gemini / OpenRouter / HF / Ollama / LM Studio), then platform pool
      const profile = await storage.getUserProfile(userId);
      const userConfig = providerConfigFromProfile(profile);

      // Fail BEFORE writing anything: a 402 after createTopic used to leave an orphan topic
      // in the shared catalog (visible to every user) with zero units.
      if (!(await hasByokOrCredits(userConfig))) {
        return res.status(402).json({
          error: "BYOC_REQUIRED",
          message:
            "Platform free AI is disabled. Top up optional Prepaid Credits, connect a subscription, or add API keys in Settings — or author this goal with Hermes Agent via Personal Access Token.",
        });
      }

      // Prefer an existing topic with similar title when possible
      let topic = (await storage.getTopics()).find(
        (t) => t.title.toLowerCase() === title.toLowerCase()
      );

      let createdTopicId: number | null = null;
      if (!topic) {
        topic = await storage.createTopic({
          title: title.charAt(0).toUpperCase() + title.slice(1),
          description,
          categoryId: categoryId || null,
          difficulty: "beginner",
        } as any);
        createdTopicId = topic.id;
      }

      // Agent Playbook: on when explicitly requested, or when the goal looks technical
      const { isTechnicalGoal } = await import("../course-planner");
      const wantAgentContext = includeAgentContext ?? isTechnicalGoal(goalText);

      // Ensure units exist — generate goal-intent outline if empty
      let units = await storage.getLessonUnits(topic.id);
      if (units.length === 0) {
        try {
          units = await generateLessonOutline(topic.id, topic.title, description, {
            learningIntent: "goal",
            goalDescription: effectiveGoalPrompt,
            courseLength: courseLength || "quick", // goals default to tight paths
            technicalLevel: technicalLevel || "intermediate",
            includeAgentContext: wantAgentContext,
            createdByUserId: userId,
            userConfig,
            archetype,
          });
        } catch (genErr: any) {
          const msg = genErr?.message || String(genErr);
          // Roll back a topic we just created: a failed generation must not leave an
          // empty course behind in the shared catalog.
          if (createdTopicId) {
            try {
              await storage.deleteEmptyTopic(createdTopicId);
              createdTopicId = null;
            } catch (cleanupErr) {
              console.error("[learn/goal] failed to roll back topic", createdTopicId, cleanupErr);
            }
          }
          const mapped = mapCreditOrByokError(genErr);
          if (mapped) {
            return res.status(mapped.status).json({ error: mapped.code, message: mapped.message });
          }
          throw genErr;
        }
      }

      const plan = await storage.getLatestCoursePlan(topic.id);
      const milestones = units.slice(0, 8).map((u) => ({
        title: u.title,
        unitId: u.id,
        done: false,
      }));

      const goal = await storage.createLearningGoal({
        userId,
        goalText,
        topicId: topic.id,
        status: "active",
        planJson: plan?.planJson || null,
        milestones,
      });

      await storage.recordTimelineEvent({
        userId,
        topicId: topic.id,
        eventType: "goal_set",
        metadata: { goalId: goal.id, goalText },
      });

      await storage.upsertTopicLearningPrefs(userId, topic.id, {
        depthMode: "standard",
        contentView: "full",
        tutorMode: "direct",
        ...(technicalLevel ? { technicalLevel } : {}),
      });

      // Ensure topic appears in user's 3D map & index into vector/3D flywheel
      await storage.upsertProgress({ userId, topicId: topic.id, status: "learning", mastery: 0 });
      indexTopicToFlywheel(storage, topic.id, {
        recommendedOER: (plan?.planJson as any)?.recommendedOER,
      }).catch(() => {});

      res.status(201).json({
        goal,
        topic,
        units,
        coursePlan: plan || null,
        nextUnit: units[0] || null,
        compute: {
          byoc: !!profile && !!(profile.xaiKey || profile.geminiKey || profile.openRouterKey || profile.huggingFaceToken || profile.ollamaUrl || profile.lmStudioUrl || profile.customOpenaiUrl),
          credits: profile?.preferredAiProvider === "synapse_credits",
          preferredProvider: profile?.preferredAiProvider || null,
        },
      });
    } catch (error: any) {
      console.error("Error creating learning goal:", error);
      res.status(500).json({
        error: "Failed to create learning goal",
        message: error?.message || String(error),
      });
    }
  });

  app.patch("/api/learn/goals/:id", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const id = parseInt(req.params.id, 10);
      if (Number.isNaN(id)) return res.status(400).json({ error: "Invalid id" });

      const body = z.object({
        status: z.enum(["active", "completed", "abandoned"]).optional(),
        milestones: z.any().optional(),
      }).safeParse(req.body);
      if (!body.success) return res.status(400).json({ error: "Invalid body" });

      const updates: any = { ...body.data };
      if (body.data.status === "completed") {
        updates.completedAt = new Date();
      }

      const updated = await storage.updateLearningGoal(id, userId, updates);
      if (!updated) return res.status(404).json({ error: "Goal not found" });
      res.json(updated);
    } catch (error) {
      console.error("Error updating goal:", error);
      res.status(500).json({ error: "Failed to update goal" });
    }
  });

  // ── Resume touch + section mark ───────────────────────────────────────────
  app.post("/api/learn/resume", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const schema = z.object({
        topicId: z.number().int().positive(),
        unitId: z.number().int().positive(),
        lastSection: z.string().max(64).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid body", details: parsed.error.flatten() });
      }

      await storage.startLesson(userId, parsed.data.unitId);
      if (parsed.data.lastSection) {
        await storage.updateLessonSection(userId, parsed.data.unitId, parsed.data.lastSection);
      }
      await storage.recordTimelineEvent({
        userId,
        topicId: parsed.data.topicId,
        eventType: "resumed",
        metadata: { unitId: parsed.data.unitId, lastSection: parsed.data.lastSection },
      });
      res.json({ ok: true });
    } catch (error) {
      console.error("Error recording resume:", error);
      res.status(500).json({ error: "Failed to record resume" });
    }
  });

  // ── Safe intent re-plan (never wipes progress) ────────────────────────────
  // Changes presentation + optionally APPENDs units for deep mode.
  // Never deletes lesson units or progress rows.
  app.post("/api/learn/topics/:topicId/replan", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const topicId = parseInt(req.params.topicId, 10);
      if (Number.isNaN(topicId)) return res.status(400).json({ error: "Invalid topicId" });

      const body = z.object({
        learningIntent: z.enum(["survey", "standard", "deep", "speed_run", "goal"]),
        goalDescription: z.string().max(500).optional(),
        expandUnits: z.boolean().optional().default(true),
      }).safeParse(req.body);
      if (!body.success) {
        return res.status(400).json({ error: "Invalid body", details: body.error.flatten() });
      }

      const topic = await storage.getTopicById(topicId);
      if (!topic) return res.status(404).json({ error: "Topic not found" });

      const { learningIntent, goalDescription, expandUnits } = body.data;
      const profile = await storage.getUserProfile(userId);
      const userConfig = providerConfigFromProfile(profile);
      const { planCourseWithAI } = await import("../course-planner");

      let plan;
      try {
        plan = await planCourseWithAI(
          topic.title,
          topic.description || goalDescription || `Learning ${topic.title}`,
          { learningIntent, goalDescription, userConfig }
        );
      } catch (replanErr: any) {
        const mapped = mapCreditOrByokError(replanErr);
        if (mapped) {
          return res.status(mapped.status).json({ error: mapped.code, message: mapped.message });
        }
        throw replanErr;
      }

      await storage.saveCoursePlan({
        topicId,
        learningIntent,
        goalDescription: goalDescription || null,
        planJson: plan as any,
        createdByUserId: userId,
        version: 1,
      });

      // Presentation prefs — never delete progress; only speed_run defaults to skim (quiz-first)
      const contentView = learningIntent === "speed_run" ? "skim" : "full";

      const prefs = await storage.upsertTopicLearningPrefs(userId, topicId, {
        depthMode: learningIntent === "goal" ? "speed_run" : learningIntent,
        contentView,
      });

      let addedUnits: any[] = [];
      const existing = await storage.getLessonUnits(topicId);

      // Soft expand: only for deep/standard and only if expandUnits — append titles that don't exist yet
      if (expandUnits && (learningIntent === "deep" || learningIntent === "standard") && plan.units?.length) {
        const existingTitles = new Set(existing.map((u) => u.title.toLowerCase().trim()));
        const byDiffIndex: Record<string, number> = {};
        for (const u of existing) {
          byDiffIndex[u.difficulty] = Math.max(byDiffIndex[u.difficulty] ?? -1, u.unitIndex);
        }

        for (const pu of plan.units) {
          const key = pu.title.toLowerCase().trim();
          if (existingTitles.has(key)) continue;
          // skip if a very similar title exists (substring)
          const similar = Array.from(existingTitles).some(
            (t) => t.includes(key) || key.includes(t)
          );
          if (similar) continue;

          const nextIndex = (byDiffIndex[pu.difficulty] ?? -1) + 1;
          byDiffIndex[pu.difficulty] = nextIndex;
          const created = await storage.createLessonUnit({
            topicId,
            difficulty: pu.difficulty,
            contentType: plan.contentType,
            unitIndex: nextIndex,
            title: pu.title,
            outline: `${pu.outline}${pu.tierName ? ` [${pu.tierName}]` : ""} (added via ${learningIntent} replan)`,
          });
          addedUnits.push(created);
          existingTitles.add(key);
        }
      }

      // Presentation filter (client uses this to hide tiers without deleting)
      const presentation = {
        learningIntent,
        contentView,
        quizFirst: learningIntent === "speed_run" || learningIntent === "goal",
        // speed_run/survey: still show all units but prefer lower tiers first; never hide completed
        preferDifficulties:
          learningIntent === "speed_run" || learningIntent === "goal"
            ? ["beginner", "intermediate"]
            : learningIntent === "survey"
            ? ["beginner", "intermediate", "advanced"]
            : ["beginner", "intermediate", "advanced", "nextgen"],
        softCapUnits:
          learningIntent === "speed_run" ? 8 : learningIntent === "survey" ? 12 : null,
      };

      await storage.recordTimelineEvent({
        userId,
        topicId,
        eventType: "mode_changed",
        metadata: {
          learningIntent,
          replan: true,
          addedUnits: addedUnits.length,
          preservedProgress: true,
        },
      });

      const units = await storage.getLessonUnits(topicId);
      res.json({
        plan,
        prefs,
        presentation,
        units,
        addedUnitCount: addedUnits.length,
        preservedProgress: true,
        message:
          addedUnits.length > 0
            ? `Reshaped for ${learningIntent}: added ${addedUnits.length} new units. Your progress is intact.`
            : `Switched to ${learningIntent} mode. Your progress is intact — no units were removed.`,
      });
    } catch (error) {
      console.error("Error re-planning topic:", error);
      res.status(500).json({ error: "Failed to re-plan topic" });
    }
  });

  // ── Goal milestone toggle ─────────────────────────────────────────────────
  app.post("/api/learn/goals/:id/milestones/:index", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const id = parseInt(req.params.id, 10);
      const index = parseInt(req.params.index, 10);
      if (Number.isNaN(id) || Number.isNaN(index) || index < 0) {
        return res.status(400).json({ error: "Invalid id/index" });
      }
      const done = req.body?.done !== false;

      const goals = await storage.getUserLearningGoals(userId);
      const goal = goals.find((g) => g.id === id);
      if (!goal) return res.status(404).json({ error: "Goal not found" });

      const milestones = Array.isArray(goal.milestones) ? [...(goal.milestones as any[])] : [];
      if (!milestones[index]) return res.status(404).json({ error: "Milestone not found" });
      milestones[index] = { ...milestones[index], done };

      const allDone = milestones.length > 0 && milestones.every((m: any) => m.done);
      const updated = await storage.updateLearningGoal(id, userId, {
        milestones,
        ...(allDone ? { status: "completed", completedAt: new Date() } : {}),
      } as any);

      res.json({ goal: updated, allDone });
    } catch (error) {
      console.error("Error updating milestone:", error);
      res.status(500).json({ error: "Failed to update milestone" });
    }
  });

  // Active goal for a topic
  app.get("/api/learn/topics/:topicId/goal", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const topicId = parseInt(req.params.topicId, 10);
      if (Number.isNaN(topicId)) return res.status(400).json({ error: "Invalid topicId" });
      const goals = await storage.getUserLearningGoals(userId, "active");
      const goal = goals.find((g) => g.topicId === topicId) || null;
      res.json({ goal });
    } catch (error) {
      console.error("Error fetching topic goal:", error);
      res.status(500).json({ error: "Failed to fetch goal" });
    }
  });

  // Course posters CRUD helpers
  app.get("/api/learn/posters", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const posters = await storage.getUserCoursePosters(userId);
      res.json(posters);
    } catch (error) {
      console.error("Error listing posters:", error);
      res.status(500).json({ error: "Failed to list posters" });
    }
  });

  app.get("/api/learn/topics/:topicId/poster", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const topicId = parseInt(req.params.topicId, 10);
      if (Number.isNaN(topicId)) return res.status(400).json({ error: "Invalid topicId" });
      const poster = await storage.getCoursePoster(userId, topicId);
      if (!poster) return res.status(404).json({ error: "No poster yet" });
      res.json(poster);
    } catch (error) {
      console.error("Error fetching poster:", error);
      res.status(500).json({ error: "Failed to fetch poster" });
    }
  });

  // ── Personal access tokens (Hermes BYOC bridge) ───────────────────────────
  app.get("/api/learn/tokens", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const tokens = await storage.listUserAccessTokens(userId);
      res.json(tokens.map((t) => ({
        id: t.id,
        name: t.name,
        tokenPrefix: t.tokenPrefix,
        lastUsedAt: t.lastUsedAt,
        createdAt: t.createdAt,
      })));
    } catch (error) {
      console.error("Error listing tokens:", error);
      res.status(500).json({ error: "Failed to list tokens" });
    }
  });

  app.post("/api/learn/tokens", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const name = (req.body?.name || "Hermes").toString().slice(0, 64);
      const crypto = await import("crypto");
      const raw = `sj_${crypto.randomBytes(24).toString("base64url")}`;
      const tokenHash = crypto.createHash("sha256").update(raw).digest("hex");
      const tokenPrefix = raw.slice(0, 12);

      const row = await storage.createUserAccessToken({
        userId,
        name,
        tokenPrefix,
        tokenHash,
      });

      // Return full token ONCE
      res.status(201).json({
        id: row.id,
        name: row.name,
        token: raw,
        tokenPrefix,
        createdAt: row.createdAt,
        message: "Copy this token now — it will not be shown again. Use: Authorization: Bearer <token>",
      });
    } catch (error) {
      console.error("Error creating token:", error);
      res.status(500).json({ error: "Failed to create token" });
    }
  });

  app.delete("/api/learn/tokens/:id", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const id = parseInt(req.params.id, 10);
      if (Number.isNaN(id)) return res.status(400).json({ error: "Invalid id" });
      const ok = await storage.revokeUserAccessToken(id, userId);
      if (!ok) return res.status(404).json({ error: "Token not found" });
      res.json({ ok: true });
    } catch (error) {
      console.error("Error revoking token:", error);
      res.status(500).json({ error: "Failed to revoke token" });
    }
  });

  /**
   * Hermes / external agent course ingest — NO server-side AI.
   * Author content with Hermes (your Grok/Gemini/etc subscription compute), then upload.
   */
  app.post("/api/learn/ingest", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const schema = z.object({
        goalText: z.string().min(3).max(1000).optional(),
        topicId: z.number().int().positive().optional(), // deepen this existing course instead of creating by title
        topic: z.object({
          title: z.string().min(2).max(200),
          description: z.string().max(2000).optional(),
          categoryId: z.number().int().positive().optional().nullable(),
          difficulty: z.enum(["beginner", "intermediate", "advanced", "nextgen"]).optional(),
        }),
        learningIntent: z.enum(["survey", "standard", "deep", "speed_run", "goal"]).optional(),
        /** Course shape (see shared/course-archetypes.ts) — persisted with the plan. */
        archetype: z
          .enum(["rapid_bootstrap", "focused_skill", "foundation", "deep_dive", "frontier_survey", "cross_domain"])
          .optional(),
        plan: z.object({
          contentType: z.string().optional(),
          scope: z.string().optional(),
          rationale: z.string().optional(),
          recommendedOER: z.array(z.object({
            name: z.string(),
            url: z.string(),
            reason: z.string().optional(),
          })).optional(),
          prerequisiteLadder: z.array(z.any()).optional(),
          units: z.array(z.object({
            title: z.string(),
            outline: z.string().optional(),
            difficulty: z.enum(["beginner", "intermediate", "advanced", "nextgen"]).optional(),
            tierName: z.string().optional(),
          })).optional(),
        }).optional(),
        units: z.array(z.object({
          title: z.string().min(1).max(200),
          difficulty: z.enum(["beginner", "intermediate", "advanced", "nextgen"]).default("beginner"),
          outline: z.string().max(4000).optional(),
          unitIndex: z.number().int().min(0).optional(),
          contentJson: z.any().optional(), // full lesson content if authored offline
        })).min(1).max(80),
        createGoal: z.boolean().optional().default(true),
        source: z.string().max(64).optional(), // e.g. "hermes"
        modelUsed: z.string().max(120).optional(), // e.g. "google/gemini-4-neon"
      });

      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid ingest payload", details: parsed.error.flatten() });
      }

      const body = parsed.data;
      const title = body.topic.title;

      // ── Quality gate ──────────────────────────────────────────────────────
      // Blocks the template junk that filled the seeded corpus: repeated quiz
      // stems, placeholder/search-page resources, thin prose, missing examples.
      const archetype = body.archetype ?? "focused_skill";
      const quality = scoreCourse(
        body.units.map((u) => ({ title: u.title, contentJson: u.contentJson })),
        archetype,
      );
      const blocking = blockingIssues(quality);
      const isAdmin = isAdminEmail(req.user?.claims?.email);
      const force = Boolean((req.body as any)?.force) && isAdmin;
      if (blocking.length > 0 && !force) {
        return res.status(422).json({
          error: "Content quality gate failed",
          hint: "Fix the flagged units, or (admins only) resend with force: true.",
          quality,
        });
      }

      // ── Duplicate gate ────────────────────────────────────────────────────
      // Same subject under a new title splits the corpus. An unpublished twin is
      // treated as the canonical row to refresh; a published one must be extended
      // through the topicId (modular add-on) rail instead of forked.
      const normalizedTitle = normalizeTitle(title);
      // Optional topicId: deepen an EXISTING course (append new units) instead of
      // creating/matching by title. This is the "agent gives guided expansions"
      // rail — Hermes can extend any course the user is taking.
      let topic;
      if (body.topicId) {
        topic = await storage.getTopicById(body.topicId);
        if (!topic) {
          return res.status(404).json({ error: `topicId ${body.topicId} not found` });
        }
      } else {
        topic = (await storage.getTopics()).find((t) => t.title.toLowerCase() === title.toLowerCase());
      }
      if (!topic) {
        // Published-course dedupe: a re-titled copy of an existing course is refused, not
        // forked. Niche/JIT variants extend the core course via topicId instead.
        const publishedCourses = (await storage.getVisibleTopics(null)).map((t) => ({ id: t.id, title: t.title }));
        const dup = findDuplicateTitle(title, publishedCourses);
        if (dup) {
          return res.status(409).json({
            error: "A published course already covers this subject",
            existingTopicId: dup.id,
            existingTitle: dup.title,
            similarity: Number(dup.score.toFixed(2)),
            hint: "Extend the existing course with topicId (modular add-on), or give this course a genuinely different scope.",
          });
        }
        const twin = await storage.findTopicByNormalizedTitle(normalizedTitle);
        if (twin) {
          if (twin.published) {
            return res.status(409).json({
              error: "A published course with this subject already exists",
              existingTopicId: twin.id,
              hint: "Append a modular add-on instead: resend with topicId set to the existing course.",
            });
          }
          topic = twin; // an unpublished twin is the canonical row to refresh
        }
      }
      if (!topic) {
        topic = await storage.createTopic({
          title,
          description: body.topic.description || body.goalText || `Hermes-authored course: ${title}`,
          categoryId: body.topic.categoryId || null,
          difficulty: body.topic.difficulty || "beginner",
          normalizedTitle,
          ownerUserId: userId,
          kind: (req.body as any)?.kind === "jit" ? "jit" : (req.body as any)?.kind === "niche" ? "niche" : "core",
          published: false,
        } as any);
      }

      // Create units (skip exact title matches already present)
      const existing = await storage.getLessonUnits(topic.id);
      const existingTitles = new Set(existing.map((u) => u.title.toLowerCase().trim()));
      const createdUnits: any[] = [];
      const byDiffIndex: Record<string, number> = {};
      for (const u of existing) {
        byDiffIndex[u.difficulty] = Math.max(byDiffIndex[u.difficulty] ?? -1, u.unitIndex);
      }

      for (let i = 0; i < body.units.length; i++) {
        const u = body.units[i];
        const key = u.title.toLowerCase().trim();
        if (existingTitles.has(key)) {
          const match = existing.find((e) => e.title.toLowerCase().trim() === key);
          if (match && u.contentJson && !match.contentJson) {
            await storage.updateLessonContent(match.id, u.contentJson);
          }
          continue;
        }
        const difficulty = u.difficulty || "beginner";
        const nextIndex = u.unitIndex ?? ((byDiffIndex[difficulty] ?? -1) + 1);
        byDiffIndex[difficulty] = nextIndex;
        const created = await storage.createLessonUnit({
          topicId: topic.id,
          difficulty,
          contentType: body.plan?.contentType || "standard",
          unitIndex: nextIndex,
          title: u.title,
          outline: u.outline || null,
        });
        if (u.contentJson) {
          await storage.updateLessonContent(created.id, u.contentJson);
          indexUnitToFlywheel(storage, created.id, topic.id, u.contentJson, userId).catch(() => {});
        }
        if (body.modelUsed || body.source) {
          await db.execute(sql`
            UPDATE lesson_units
            SET generated_by_model = COALESCE(${body.modelUsed || null}, generated_by_model),
                generated_by_provider = COALESCE(${body.source || "hermes_mcp"}, generated_by_provider),
                generator_version = ${CURRENT_GENERATOR_VERSION}
            WHERE id = ${created.id}
          `).catch(() => {});
        }
        createdUnits.push(created);
        existingTitles.add(key);
      }

      // Stamp topic provenance & freshness cadence for periodic recursive upkeep
      const nowDate = new Date();
      const volatility = inferDomainVolatility(topic.title, topic.description);
      const nextDue = computeNextRefreshDue(nowDate, volatility);
      await db.execute(sql`
        UPDATE topics
        SET generated_by_model = COALESCE(${body.modelUsed || null}, generated_by_model),
            generated_by_provider = COALESCE(${body.source || "hermes_mcp"}, generated_by_provider),
            generator_version = ${CURRENT_GENERATOR_VERSION},
            content_updated_at = ${nowDate},
            volatility = ${volatility},
            next_refresh_due_at = ${nextDue}
        WHERE id = ${topic.id}
      `).catch(() => {});

      if (body.plan) {
        await storage.saveCoursePlan({
          topicId: topic.id,
          learningIntent: body.learningIntent || (body.goalText ? "goal" : "standard"),
          goalDescription: body.goalText || null,
          planJson: {
            ...body.plan,
            ...(body.archetype ? { archetype: body.archetype } : {}),
            units: body.units.map((u) => ({
              title: u.title,
              outline: u.outline || "",
              difficulty: u.difficulty || "beginner",
            })),
            source: body.source || "ingest",
          } as any,
          createdByUserId: userId,
          version: 1,
        });
      }

      await storage.updateTopicQuality(topic.id, quality.score, quality, {
        reviewed: quality.grade === "ok" && !force,
      });
      if (force) {
        await storage.setTopicGovernance(topic.id, { published: Boolean((req.body as any)?.publish) });
      }

      // Depth comes from the declared intent; goalText alone must not force skim mode
      // (an ingested fundamentals course with a goal still needs full sections).
      const ingestDepth =
        body.learningIntent === "goal" || (!body.learningIntent && body.goalText)
          ? "speed_run"
          : body.learningIntent || "standard";
      await storage.upsertTopicLearningPrefs(userId, topic.id, {
        depthMode: ingestDepth,
        contentView: ingestDepth === "speed_run" ? "skim" : "full",
      });

      let goal = null;
      const allUnits = await storage.getLessonUnits(topic.id);
      if (body.createGoal && body.goalText) {
        goal = await storage.createLearningGoal({
          userId,
          goalText: body.goalText,
          topicId: topic.id,
          status: "active",
          planJson: body.plan || null,
          milestones: allUnits.slice(0, 8).map((u) => ({ title: u.title, unitId: u.id, done: false })),
        });
        await storage.recordTimelineEvent({
          userId,
          topicId: topic.id,
          eventType: "goal_set",
          metadata: { goalId: goal.id, source: body.source || "ingest", hermes: true },
        });
      } else {
        await storage.recordTimelineEvent({
          userId,
          topicId: topic.id,
          eventType: "started",
          metadata: { source: body.source || "ingest", addedUnits: createdUnits.length },
        });
      }

      // Ensure ingested course is tracked on user's 3D map and indexed into vector/3D flywheel
      await storage.upsertProgress({ userId, topicId: topic.id, status: "learning", mastery: 0 });
      indexTopicToFlywheel(storage, topic.id, {
        recommendedOER: body.plan?.recommendedOER,
      }).catch(() => {});

      res.status(201).json({
        topic,
        courseUrl: courseUrl(topic.id, topic.title),
        unitsCreated: createdUnits.length,
        unitsTotal: allUnits.length,
        goal,
        message: "Ingested without platform AI — content authored externally (Hermes/BYOC).",
      });
    } catch (error: any) {
      console.error("Error ingesting course:", error);
      res.status(500).json({ error: "Failed to ingest course", message: error?.message || String(error) });
    }
  });

  // ── Custom course: any subject, chosen length + level ───────────────────
  const customCourseSchema = z.object({
    subject: z.string().min(3).max(200),
    courseLength: z.enum(["quick", "standard", "deep"]).default("standard"),
    technicalLevel: z.enum(["beginner", "intermediate", "advanced", "expert"]).optional(),
    learningIntent: z.enum(["survey", "standard", "deep", "speed_run", "first_principles"]).default("standard"),
    categoryId: z.number().int().positive().optional(),
    interestFocus: z.string().max(240).optional(),
    archetype: z
      .enum(["rapid_bootstrap", "focused_skill", "foundation", "deep_dive", "frontier_survey", "cross_domain", "case_studio", "first_principles"])
      .optional(),
  });

  app.post("/api/learn/custom-course", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const parsed = customCourseSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid request", details: parsed.error.flatten() });
      }
      const { subject, courseLength, technicalLevel, learningIntent, categoryId, interestFocus, archetype } = parsed.data;

      const profile = await storage.getUserProfile(userId);
      const userConfig = providerConfigFromProfile(profile);

      // Fail before writing anything (see /api/learn/goal): no orphan topics on 402.
      if (!(await hasByokOrCredits(userConfig))) {
        return res.status(402).json({
          error: "BYOC_REQUIRED",
          message:
            "Platform free AI is disabled. Top up optional Prepaid Credits, connect a subscription, or add API keys in Settings — or author this course with Hermes Agent and upload via Personal Access Token.",
        });
      }

      // Reuse an existing topic with the same title if present
      let topic = (await storage.getTopics()).find(
        (t) => t.title.toLowerCase() === subject.trim().toLowerCase()
      );
      let createdTopicId: number | null = null;
      if (!topic) {
        topic = await storage.createTopic({
          title: subject.trim(),
          description: `Custom course on ${subject.trim()} (${courseLength}${technicalLevel ? `, ${technicalLevel}` : ""})`,
          categoryId: categoryId || null,
          difficulty: "beginner",
        } as any);
        createdTopicId = topic.id;
      }

      let units = await storage.getLessonUnits(topic.id);
      if (units.length === 0) {
        try {
          units = await generateLessonOutline(topic.id, topic.title, topic.description || "", {
            learningIntent: learningIntent === "first_principles" ? "deep" : learningIntent,
            courseLength,
            technicalLevel,
            createdByUserId: userId,
            userConfig,
            archetype: archetype || (learningIntent === "first_principles" ? "first_principles" : undefined),
            interestFocus,
          });
        } catch (genErr: any) {
          const msg = genErr?.message || String(genErr);
          if (createdTopicId) {
            try {
              await storage.deleteEmptyTopic(createdTopicId);
              createdTopicId = null;
            } catch (cleanupErr) {
              console.error("[learn/custom-course] failed to roll back topic", createdTopicId, cleanupErr);
            }
          }
          const mapped = mapCreditOrByokError(genErr);
          if (mapped) {
            return res.status(mapped.status).json({ error: mapped.code, message: mapped.message });
          }
          throw genErr;
        }
      }

      await storage.upsertTopicLearningPrefs(userId, topic.id, {
        depthMode: learningIntent === "speed_run" ? "speed_run" : learningIntent,
        contentView: "full",
        interestFocus: interestFocus || null,
        ...(technicalLevel ? { technicalLevel } : {}),
      });
      await storage.recordTimelineEvent({
        userId,
        topicId: topic.id,
        eventType: "started",
        metadata: { source: "custom-course", courseLength, technicalLevel },
      });

      const plan = await storage.getLatestCoursePlan(topic.id);
      await storage.upsertProgress({ userId, topicId: topic.id, status: "learning", mastery: 0 });
      indexTopicToFlywheel(storage, topic.id, {
        recommendedOER: (plan?.planJson as any)?.recommendedOER,
      }).catch(() => {});
      res.status(201).json({ topic, units, coursePlan: plan || null, nextUnit: units[0] || null });
    } catch (error: any) {
      console.error("Error creating custom course:", error);
      res.status(500).json({ error: "Failed to create custom course", message: error?.message || String(error) });
    }
  });

  // ── Explore: 10 personalized subject suggestions ────────────────────────
  app.post("/api/learn/explore", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const profile = await storage.getUserProfile(userId);
      const userConfig = providerConfigFromProfile(profile);

      // Gather context for personalization
      const goals = await storage.getUserLearningGoals(userId);
      const enabledCatIds = await storage.getEnabledCategories(userId).catch(() => [] as number[]);
      const allCats = await storage.getCategories().catch(() => [] as any[]);
      const goalTitles = goals.slice(0, 5).map((g: any) => g.goalText);
      const catNames = allCats
        .filter((c: any) => enabledCatIds.includes(c.id))
        .map((c: any) => c.name)
        .filter(Boolean)
        .slice(0, 10);
      const techLevel = profile?.technicalLevel || "intermediate";

      const prompt = `You are a learning curator for an AI-enhanced learning platform.

Learner context:
- Technical level: ${techLevel}
- Active goals: ${goalTitles.length > 0 ? goalTitles.join("; ") : "(none yet)"}
- Favorite categories: ${catNames.length > 0 ? catNames.join(", ") : "(no preference set — mix broadly)"}

Suggest exactly 10 subjects this learner is likely to find fascinating and useful RIGHT NOW.
Mix: 3 adjacent to their stated goals/categories, 3 cross-disciplinary bridges (connect two of their interests in an unexpected way), 2 practical skills with immediate payoff, 2 wild-card topics outside their bubble that genuinely expand perspective.
Calibrate to their technical level — not too basic, not overwhelming.

Respond with ONLY a JSON array of 10 objects:
[{"title": "Subject name (concise)", "hook": "One sentence: why this is worth their time", "category": "Broad area", "difficulty": "beginner|intermediate|advanced"}]`;

      let suggestions: { title: string; hook: string; category: string; difficulty: string }[] = [];
      try {
        const { generateByokOrPool } = await import("../ai-providers");
        const result = await generateByokOrPool(
          [{ role: "user", content: prompt }],
          userConfig,
          {
            responseFormat: "json",
            temperature: 0.9,
            maxTokens: 3072,
            creditMode: "general_course",
            creditDescription: "Explore personalized topic suggestions",
          }
        );
        const raw = result.content || "[]";
        const fenceMatch = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
        const parsed = JSON.parse(fenceMatch ? fenceMatch[1].trim() : raw.trim());
        if (Array.isArray(parsed)) {
          suggestions = parsed
            .filter((s: any) => s && typeof s.title === "string")
            .slice(0, 10)
            .map((s: any) => ({
              title: String(s.title).slice(0, 120),
              hook: String(s.hook || "").slice(0, 200),
              category: String(s.category || "General").slice(0, 60),
              difficulty: ["beginner", "intermediate", "advanced"].includes(s.difficulty) ? s.difficulty : "intermediate",
            }));
        }
      } catch (err: any) {
        const msg = err?.message || String(err);
        if (msg.includes("BYOC_REQUIRED")) {
          return res.status(402).json({
            error: "BYOC_REQUIRED",
            message: "Add an AI key in Settings (or LM Studio URL) to get personalized subject suggestions.",
          });
        }
        console.warn("[Explore] AI suggestions failed, using fallback:", msg);
      }

      // Fallback when AI unavailable/failed: category-derived generic suggestions
      if (suggestions.length === 0) {
        const fallback = [
          { title: "How large language models actually work", hook: "Demystify the tools you use every day.", category: "AI", difficulty: "intermediate" },
          { title: "Systems thinking for complex problems", hook: "A mental toolkit that transfers to every field.", category: "Thinking", difficulty: "beginner" },
          { title: "The science of learning itself", hook: "Learn faster forever — spaced repetition, retrieval, interleaving.", category: "Meta-learning", difficulty: "beginner" },
          { title: "Personal knowledge management", hook: "Build a second brain that compounds.", category: "Productivity", difficulty: "beginner" },
          { title: "Statistics intuition", hook: "Spot bad arguments and make better bets.", category: "Math", difficulty: "intermediate" },
          { title: "Design fundamentals for non-designers", hook: "Make everything you ship look intentional.", category: "Design", difficulty: "beginner" },
          { title: "The economics of attention", hook: "Understand the market you're living in.", category: "Economics", difficulty: "intermediate" },
          { title: "Energy systems and the grid", hook: "The invisible infrastructure behind modern life.", category: "Engineering", difficulty: "intermediate" },
          { title: "Writing clearly", hook: "The highest-leverage professional skill.", category: "Communication", difficulty: "beginner" },
          { title: "Astrobiology: life in the universe", hook: "The biggest open question there is.", category: "Science", difficulty: "beginner" },
        ];
        suggestions = fallback;
      }

      res.json({ suggestions, personalized: catNames.length > 0 || goalTitles.length > 0 });
    } catch (error: any) {
      console.error("Error generating explore suggestions:", error);
      res.status(500).json({ error: "Failed to generate suggestions", message: error?.message || String(error) });
    }
  });

  // ── Fusion: combine 2+ topics/subjects into a cross-domain course ───────
  const fusionSchema = z.object({
    topicIds: z.array(z.number().int().positive()).max(6).optional(),
    freeTexts: z.array(z.string().min(2).max(120)).max(6).optional(),
    courseLength: z.enum(["quick", "standard", "deep"]).default("standard"),
    technicalLevel: z.enum(["beginner", "intermediate", "advanced", "expert"]).optional(),
  }).refine(
    (d) => ((d.topicIds?.length || 0) + (d.freeTexts?.length || 0)) >= 2,
    { message: "Fusion needs at least 2 inputs (topics and/or free-text subjects)" }
  );

  app.post("/api/learn/fuse", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const parsed = fusionSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid fusion request", details: parsed.error.flatten() });
      }
      const { topicIds = [], freeTexts = [], courseLength, technicalLevel } = parsed.data;

      const profile = await storage.getUserProfile(userId);
      const userConfig = providerConfigFromProfile(profile);

      // Resolve topic titles
      const inputNames: string[] = [];
      for (const id of topicIds) {
        const t = await storage.getTopicById(id);
        if (t) inputNames.push(t.title);
      }
      inputNames.push(...freeTexts.map((s) => s.trim()));

      if (inputNames.length < 2) {
        return res.status(400).json({ error: "Need at least 2 valid inputs to fuse" });
      }

      let fusion;
      try {
        const { planFusionCourse } = await import("../course-planner");
        fusion = await planFusionCourse(inputNames, { courseLength, technicalLevel, userConfig });
      } catch (err: any) {
        const mapped = mapCreditOrByokError(err);
        if (mapped) {
          return res.status(mapped.status).json({ error: mapped.code, message: mapped.message });
        }
        throw err;
      }

      // Create the fused topic + units
      const topic = await storage.createTopic({
        title: fusion.fusedTitle,
        description: fusion.rationale || `Fusion of: ${inputNames.join(", ")}`,
        categoryId: null,
        difficulty: "beginner",
      } as any);

      const createdUnits = [];
      for (let i = 0; i < fusion.units.length; i++) {
        const u = fusion.units[i];
        const created = await storage.createLessonUnit({
          topicId: topic.id,
          difficulty: u.difficulty,
          contentType: fusion.contentType,
          unitIndex: i,
          title: u.title,
          outline: u.outline + (u.tierName ? ` [${u.tierName}]` : ""),
        });
        createdUnits.push(created);
      }

      // Capstone project as a final always-unlocked unit with full detail
      const capstoneUnit = await storage.createLessonUnit({
        topicId: topic.id,
        difficulty: "beginner",
        contentType: fusion.contentType,
        unitIndex: createdUnits.length,
        title: `Capstone: ${fusion.capstoneProject.title}`,
        outline: "The project that fuses everything — build it with your agent alongside the course.",
        contentJson: {
          sections: [
            {
              heading: "Why this project",
              paragraphs: [fusion.capstoneProject.description],
            },
            ...(fusion.crossLinks.length > 0
              ? [{
                  heading: "Cross-domain insights",
                  list: fusion.crossLinks.map((c) => `${c.domains.join(" × ")}: ${c.insight}`),
                }]
              : []),
            {
              heading: "Build milestones",
              list: fusion.capstoneProject.milestones,
            },
            ...(fusion.researchAngles.length > 0
              ? [{
                  heading: "Frontier research angles",
                  list: fusion.researchAngles.map((r) => `${r.title} — ${r.whyInteresting}${r.url ? ` (${r.url})` : ""}`),
                }]
              : []),
          ],
        } as any,
      });
      createdUnits.push(capstoneUnit);

      await storage.saveCoursePlan({
        topicId: topic.id,
        learningIntent: "standard",
        goalDescription: `Fusion of: ${inputNames.join(", ")}`,
        planJson: {
          fusion: true,
          inputs: inputNames,
          rationale: fusion.rationale,
          capstoneProject: fusion.capstoneProject,
          crossLinks: fusion.crossLinks,
          researchAngles: fusion.researchAngles,
          tiers: fusion.tiers,
          units: fusion.units,
          recommendedOER: fusion.recommendedOER,
        } as any,
        createdByUserId: userId,
        version: 1,
      });

      await storage.upsertTopicLearningPrefs(userId, topic.id, { depthMode: "standard", contentView: "full" });
      await storage.recordTimelineEvent({
        userId,
        topicId: topic.id,
        eventType: "started",
        metadata: { source: "fusion", inputs: inputNames, courseLength, technicalLevel },
      });

      // Ensure fused course appears on user's 3D map, links to source topics, and indexes OER
      await storage.upsertProgress({ userId, topicId: topic.id, status: "learning", mastery: 0 });
      for (const srcId of topicIds) {
        if (srcId !== topic.id) {
          await storage.createConnection({
            fromTopicId: srcId,
            toTopicId: topic.id,
            connectionType: "fused-into",
            strength: 9,
          }).catch(() => {});
        }
      }
      indexTopicToFlywheel(storage, topic.id, {
        recommendedOER: fusion.recommendedOER,
      }).catch(() => {});

      res.status(201).json({
        topic,
        units: createdUnits,
        fusion: {
          inputs: inputNames,
          rationale: fusion.rationale,
          capstoneProject: fusion.capstoneProject,
          crossLinks: fusion.crossLinks,
          researchAngles: fusion.researchAngles,
        },
        nextUnit: createdUnits[0] || null,
      });
    } catch (error: any) {
      console.error("Error fusing course:", error);
      res.status(500).json({ error: "Failed to fuse course", message: error?.message || String(error) });
    }
  });

  // ── Unified Knowledge Ledger & Prior Progress Continuity ──────────────────

  // Inspect prior & scattered learnings for a topic or subject query across all 3 streams
  app.get("/api/learn/prior-knowledge", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const topicId = req.query.topicId ? parseInt(String(req.query.topicId), 10) : undefined;
      const query = typeof req.query.query === "string" ? req.query.query : undefined;
      const { getPriorKnowledgeForTopic } = await import("../knowledge-ledger");
      const report = await getPriorKnowledgeForTopic(storage, userId, {
        topicId: topicId && !Number.isNaN(topicId) ? topicId : undefined,
        query,
      });
      res.json(report);
    } catch (error: any) {
      console.error("Error fetching prior knowledge:", error);
      res.status(500).json({ error: "Failed to fetch prior knowledge" });
    }
  });

  app.get("/api/learn/topics/:topicId/prior-knowledge", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const topicId = parseInt(req.params.topicId, 10);
      if (Number.isNaN(topicId) || topicId <= 0) {
        return res.status(400).json({ error: "Invalid topicId" });
      }
      const { getPriorKnowledgeForTopic } = await import("../knowledge-ledger");
      const report = await getPriorKnowledgeForTopic(storage, userId, { topicId });
      res.json(report);
    } catch (error: any) {
      console.error("Error fetching topic prior knowledge:", error);
      res.status(500).json({ error: "Failed to fetch topic prior knowledge" });
    }
  });

  // Apply prior/scattered progress to mark matching units in a linear course as completed
  app.post("/api/learn/topics/:topicId/apply-prior", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const topicId = parseInt(req.params.topicId, 10);
      if (Number.isNaN(topicId) || topicId <= 0) {
        return res.status(400).json({ error: "Invalid topicId" });
      }
      const targetUnitId = req.body?.unitId ? Number(req.body.unitId) : null;
      const { getPriorKnowledgeForTopic } = await import("../knowledge-ledger");
      const report = await getPriorKnowledgeForTopic(storage, userId, { topicId });

      const unitsToCredit = report.unitCoverage.filter((u) => {
        if (targetUnitId) return u.unitId === targetUnitId && !u.completedDirectly;
        return u.priorCovered && !u.completedDirectly;
      });

      const creditedIds: number[] = [];
      for (const u of unitsToCredit) {
        await storage.completeLesson(userId, u.unitId, 90);
        creditedIds.push(u.unitId);
      }

      const updatedReport = await getPriorKnowledgeForTopic(storage, userId, { topicId });
      res.json({
        ok: true,
        creditedUnitIds: creditedIds,
        recommendedStartUnitId: updatedReport.recommendedStartUnitId,
        effectiveMasteryPct: updatedReport.effectiveMasteryPct,
      });
    } catch (error: any) {
      console.error("Error applying prior progress:", error);
      res.status(500).json({ error: "Failed to apply prior progress" });
    }
  });

  // Log 1+ learned concepts directly into the Unified Knowledge Ledger (from JIT, Linear, Agent Chat, or MCP)
  const ledgerPostSchema = z.object({
    concepts: z
      .array(
        z.object({
          conceptTitle: z.string().min(2).max(160),
          summary: z.string().min(3).max(1200),
          stream: z.enum(["jit", "linear", "agent_chat", "mcp_agent"]).default("agent_chat"),
          depthLevel: z.enum(["intro", "core", "advanced", "frontier"]).default("core"),
          confidence: z.number().int().min(10).max(100).optional(),
          topicId: z.number().int().positive().nullable().optional(),
          topicTitle: z.string().max(120).nullable().optional(),
          tags: z.array(z.string().max(40)).max(12).optional(),
          createMapNodeIfMissing: z.boolean().optional(),
        }),
      )
      .min(1)
      .max(25),
  });

  app.post("/api/learn/ledger", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const parsed = ledgerPostSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid ledger payload", details: parsed.error.flatten() });
      }
      const { logAndReconcileKnowledge } = await import("../knowledge-ledger");
      const result = await logAndReconcileKnowledge(storage, userId, parsed.data.concepts);
      const xpAwarded = result.entries.length * 15;
      if (xpAwarded > 0) {
        await storage.addXp(userId, xpAwarded).catch(() => {});
      }
      await storage.recordTimelineEvent({
        userId,
        topicId: result.touchedTopics[0]?.topicId ?? null,
        eventType: "agent_learned",
        metadata: {
          conceptsLogged: result.entries.map((e) => e.conceptTitle),
          matchedUnitsCount: result.matchedUnitsCount,
          touchedTopics: result.touchedTopics,
        },
      });
      res.status(201).json({ ...result, xpAwarded });
    } catch (error: any) {
      console.error("Error logging knowledge ledger:", error);
      res.status(500).json({ error: "Failed to log knowledge ledger" });
    }
  });

  // Distill an open-ended Agentic Learning Conversation into the user's 3D Knowledge Web & Ledger
  const distillChatSchema = z.object({
    topicId: z.number().int().positive().optional(),
    topicTitle: z.string().max(120).optional(),
    manualSummary: z.string().max(1000).optional(),
    history: z
      .array(
        z.object({
          role: z.enum(["user", "assistant"]),
          content: z.string(),
        }),
      )
      .default([]),
  });

  app.post("/api/learn/ledger/distill-chat", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const parsed = distillChatSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid request", details: parsed.error.flatten() });
      }
      const { topicId, topicTitle, manualSummary, history } = parsed.data;
      const userTurns = history.filter((m) => m.role === "user" && m.content.trim().length > 0);
      if (userTurns.length === 0 && !manualSummary?.trim()) {
        return res.status(400).json({ error: "Send at least one message or summary before logging to your 3D map." });
      }

      const topic = topicId ? await storage.getTopicById(topicId) : undefined;
      const effectiveTopicTitle = topic?.title || topicTitle || undefined;

      let extracted: {
        conceptTitle: string;
        summary: string;
        depthLevel: "intro" | "core" | "advanced" | "frontier";
        topicTitle?: string;
        confidence: number;
        tags: string[];
      }[] = [];

      // Try BYOC or Prepaid Credits extraction when configured; fall back to deterministic distillation
      const profile = await storage.getUserProfile(userId);
      const userConfig = providerConfigFromProfile(profile);
      if ((await hasByokOrCredits(userConfig)) && history.length > 0) {
        try {
          const { generateByokOrPool } = await import("../ai-providers");
          const transcript = history
            .slice(-12)
            .map((m) => `${m.role.toUpperCase()}: ${m.content.slice(0, 800)}`)
            .join("\n\n");
          const prompt = `You are a knowledge-graph distiller for SynapseJourney.
Extract 1 to 4 concrete, atomic concepts or skills the learner just explored or learned in this conversation.
${effectiveTopicTitle ? `Context Topic: "${effectiveTopicTitle}"` : "Infer the canonical academic/technical topic for each concept."}
${manualSummary ? `Learner note: "${manualSummary}"` : ""}

TRANSCRIPT:
${transcript}

Respond with ONLY a JSON array of 1-4 objects:
[
  {
    "conceptTitle": "Specific concept name (3-8 words)",
    "summary": "1-2 sentences summarizing the key mechanism or insight learned",
    "depthLevel": "intro|core|advanced|frontier",
    "topicTitle": "Canonical parent field/topic name (e.g. Orbital Mechanics, Databases, Calculus)",
    "confidence": 85,
    "tags": ["keyword1", "keyword2", "keyword3"]
  }
]`;
          const aiRes = await generateByokOrPool([{ role: "user", content: prompt }], userConfig, {
            responseFormat: "json",
            temperature: 0.4,
            maxTokens: 1024,
            creditMode: "quiz_distill",
            creditDescription: "3D Map chat distillation",
          });
          const raw = aiRes.content || "[]";
          const fenceMatch = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
          const arr = JSON.parse(fenceMatch ? fenceMatch[1].trim() : raw.trim());
          if (Array.isArray(arr)) {
            extracted = arr
              .filter((x: any) => x && typeof x.conceptTitle === "string")
              .slice(0, 4)
              .map((x: any) => ({
                conceptTitle: String(x.conceptTitle).slice(0, 140),
                summary: String(x.summary || x.conceptTitle).slice(0, 600),
                depthLevel: ["intro", "core", "advanced", "frontier"].includes(x.depthLevel)
                  ? x.depthLevel
                  : "core",
                topicTitle: String(x.topicTitle || effectiveTopicTitle || x.conceptTitle).slice(0, 100),
                confidence: Number(x.confidence) || 85,
                tags: Array.isArray(x.tags) ? x.tags.map((t: any) => String(t).slice(0, 32)).slice(0, 6) : [],
              }));
          }
        } catch (aiErr) {
          console.warn("[DistillChat] AI extraction failed, using deterministic fallback:", aiErr);
        }
      }

      // Deterministic fallback so logging scattered learnings always succeeds even without BYOC
      if (extracted.length === 0) {
        if (manualSummary?.trim()) {
          const title = manualSummary.trim().split(/[.!?\n]/)[0].slice(0, 90);
          extracted.push({
            conceptTitle: title,
            summary: manualSummary.trim().slice(0, 600),
            depthLevel: "core",
            topicTitle: effectiveTopicTitle || title,
            confidence: 85,
            tags: [],
          });
        } else {
          const recentPairs: { q: string; a: string }[] = [];
          for (let i = 0; i < history.length; i++) {
            if (history[i].role === "user") {
              const nextA = history.slice(i + 1).find((m) => m.role === "assistant")?.content || "";
              recentPairs.push({ q: history[i].content, a: nextA });
            }
          }
          for (const pair of recentPairs.slice(-3)) {
            const cleanQ = pair.q.replace(/^(explain|what is|how does|teach me|help me with)\s+/i, "").trim();
            const conceptTitle = cleanQ.split(/[.!?\n]/)[0].slice(0, 90) || (effectiveTopicTitle ?? "Agent Exploration");
            const firstSentenceA = pair.a
              .replace(/[#*`]/g, "")
              .split(/(?<=[.!?])\s+/)
              .slice(0, 2)
              .join(" ")
              .slice(0, 400);
            extracted.push({
              conceptTitle,
              summary: firstSentenceA || pair.q.slice(0, 300),
              depthLevel: "core",
              topicTitle: effectiveTopicTitle || conceptTitle,
              confidence: 80,
              tags: [],
            });
          }
        }
      }

      const { logAndReconcileKnowledge } = await import("../knowledge-ledger");
      const result = await logAndReconcileKnowledge(
        storage,
        userId,
        extracted.map((item) => ({
          ...item,
          stream: "agent_chat" as const,
          topicId: topicId ?? null,
          createMapNodeIfMissing: true,
        })),
      );

      const xpAwarded = result.entries.length * 15;
      if (xpAwarded > 0) {
        await storage.addXp(userId, xpAwarded).catch(() => {});
      }
      await storage.recordTimelineEvent({
        userId,
        topicId: result.touchedTopics[0]?.topicId ?? topicId ?? null,
        eventType: "agent_learned",
        metadata: {
          stream: "agent_chat",
          conceptsLogged: result.entries.map((e) => e.conceptTitle),
          touchedTopics: result.touchedTopics,
        },
      });

      res.status(201).json({
        ...result,
        xpAwarded,
      });
    } catch (error: any) {
      console.error("Error distilling chat to ledger:", error);
      res.status(500).json({ error: "Failed to distill chat into knowledge ledger" });
    }
  });

  // Navigate Breadth or Depth from any unit or linear course
  const navigateBranchSchema = z.object({
    unitId: z.number().int().positive().optional(),
    direction: z.enum(["depth", "breadth"]),
    interestFocus: z.string().max(240).optional(),
    paceMode: z.enum(["fast_track", "balanced", "rigorous"]).optional(),
    technicalLevel: z.enum(["beginner", "intermediate", "advanced", "expert"]).nullable().optional(),
  });

  app.post("/api/learn/topics/:topicId/navigate", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const topicId = parseInt(req.params.topicId, 10);
      if (Number.isNaN(topicId) || topicId <= 0) {
        return res.status(400).json({ error: "Invalid topicId" });
      }
      const parsed = navigateBranchSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid navigation request", details: parsed.error.flatten() });
      }
      const { unitId, direction, interestFocus, paceMode, technicalLevel } = parsed.data;
      const topic = await storage.getTopicById(topicId);
      if (!topic) return res.status(404).json({ error: "Topic not found" });

      if (interestFocus !== undefined || paceMode !== undefined || technicalLevel !== undefined) {
        await storage.upsertTopicLearningPrefs(userId, topicId, {
          ...(interestFocus !== undefined ? { interestFocus } : {}),
          ...(paceMode !== undefined ? { paceMode } : {}),
          ...(technicalLevel !== undefined ? { technicalLevel } : {}),
        });
      }

      const anchorUnit = unitId ? await storage.getLessonUnit(unitId) : undefined;
      const prefs = await storage.getTopicLearningPrefs(userId, topicId);
      const effectiveFocus = interestFocus ?? prefs?.interestFocus ?? "";
      const effectiveTechLevel = technicalLevel !== undefined ? technicalLevel : (prefs?.technicalLevel ?? null);

      const profile = await storage.getUserProfile(userId);
      const userConfig = providerConfigFromProfile(profile);
      if (!(await hasByokOrCredits(userConfig))) {
        return res.status(402).json({
          error: "BYOC_REQUIRED",
          message:
            "Top up Prepaid Credits or connect your own AI provider in Settings to generate dynamic Breadth/Depth branches in the browser, or ask Hermes Agent to append units via topicId=" +
            topicId,
          hermesCommand: `Extend Synapse topicId=${topicId} ("${topic.title}") with a ${direction} branch${anchorUnit ? ` on "${anchorUnit.title}"` : ""}${effectiveFocus ? ` focused on "${effectiveFocus}"` : ""}.`,
        });
      }

      const existingUnits = await storage.getLessonUnits(topicId);
      const existingTitles = new Set(existingUnits.map((u) => u.title.toLowerCase().trim()));
      const { generateByokOrPool } = await import("../ai-providers");

      const prompt = `You are designing a ${direction === "depth" ? "DEPTH-FIRST DEEP DIVE" : "BREADTH-FIRST LATERAL BRIDGE"} expansion inside the course "${topic.title}".
${anchorUnit ? `Anchor Unit: "${anchorUnit.title}" (${anchorUnit.outline || ""})` : `Course Description: ${topic.description}`}
${effectiveFocus ? `Learner Specific Interest / Application Focus: "${effectiveFocus}"` : ""}
${effectiveTechLevel ? `Learner Technical Level in THIS topic: "${effectiveTechLevel}" — calibrate formal rigor, vocabulary, and prerequisites specifically to this level.` : "Learner Technical Level in THIS topic: Adaptive (calibrate naturally from the anchor unit and course progression)."}
Learner Pace Preference: ${paceMode || prefs?.paceMode || "balanced"}

Existing units in this course (do NOT duplicate titles):
${existingUnits.map((u) => `- ${u.title}`).join("\n")}

Task:
${
  direction === "depth"
    ? "Design 2 sequential deeper units that unpack the underlying mechanism, mathematical/formal derivation, internal architecture, or failure modes of the Anchor Unit (tailored to the learner's interest focus if set)."
    : "Design 2 lateral breadth units that connect the Anchor Unit to adjacent subfields, cross-industry applications, or alternative paradigms (tailored to the learner's interest focus if set)."
}

Respond with ONLY a JSON array of 2 objects:
[
  {
    "title": "Specific Unit Title",
    "outline": "1-2 sentences describing what this unit covers",
    "difficulty": "${direction === "depth" ? "advanced" : anchorUnit?.difficulty || "intermediate"}",
    "tierLabel": "${direction === "depth" ? "Depth Branch" : "Breadth Bridge"}"
  }
]`;

      const navCreditMode = isTechnicalStemSubject(`${topic.title} ${effectiveFocus}`)
        ? "technical_course"
        : "general_course";
      const aiRes = await generateByokOrPool([{ role: "user", content: prompt }], userConfig, {
        responseFormat: "json",
        temperature: 0.65,
        maxTokens: 3072,
        creditMode: navCreditMode,
        creditDescription: `${direction === "depth" ? "Depth branch" : "Breadth bridge"}: ${topic.title.slice(0, 60)}`,
      });
      const raw = aiRes.content || "[]";
      const fenceMatch = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
      const planned = JSON.parse(fenceMatch ? fenceMatch[1].trim() : raw.trim());

      const createdUnits = [];
      if (Array.isArray(planned)) {
        for (const item of planned.slice(0, 2)) {
          if (!item?.title) continue;
          const cleanTitle = String(item.title).trim();
          if (existingTitles.has(cleanTitle.toLowerCase())) continue;
          const diff = ["beginner", "intermediate", "advanced", "nextgen"].includes(item.difficulty)
            ? item.difficulty
            : direction === "depth"
            ? "advanced"
            : "intermediate";
          const sameDiff = existingUnits.filter((u) => u.difficulty === diff);
          const nextIdx = sameDiff.length + createdUnits.length;
          const label = item.tierLabel || (direction === "depth" ? "Depth Branch" : "Breadth Bridge");
          const created = await storage.createLessonUnit({
            topicId,
            difficulty: diff,
            contentType: "balanced",
            unitIndex: nextIdx,
            title: cleanTitle,
            outline: `${String(item.outline || cleanTitle).trim()} [${label}]`,
          });
          createdUnits.push(created);
          existingTitles.add(cleanTitle.toLowerCase());
        }
      }

      await storage.recordTimelineEvent({
        userId,
        topicId,
        eventType: "mode_changed",
        metadata: {
          action: `navigate_${direction}`,
          anchorUnitId: anchorUnit?.id ?? null,
          interestFocus: effectiveFocus || null,
          addedUnits: createdUnits.map((u) => u.title),
        },
      });

      res.status(201).json({
        ok: true,
        direction,
        createdUnits,
        firstNewUnit: createdUnits[0] || null,
      });
    } catch (error: any) {
      const mapped = mapCreditOrByokError(error);
      if (mapped) {
        return res.status(mapped.status).json({ error: mapped.code, message: mapped.message });
      }
      console.error("Error navigating breadth/depth:", error);
      res.status(500).json({ error: "Failed to navigate branch", message: error?.message || String(error) });
    }
  });

  // ── Role, Industry & Classical Mastery Roadmap Architect + Timeline ────────

  const architectPathwaySchema = z.object({
    targetGoal: z.string().min(3).max(200),
    trackType: z
      .enum(["role_career", "industry_frontier", "classical_science", "alt_degree_mba"])
      .default("role_career"),
    priorBackground: z.string().max(600).optional(),
    dailyMinutes: z.number().int().min(15).max(480).default(60),
    customBlocks: z
      .array(
        z.object({
          existingTopicId: z.number().int().positive().nullable().optional(),
          title: z.string().min(2).max(160),
          description: z.string().min(4).max(600),
          phaseLabel: z.string().min(2).max(120),
          impactTier: z.enum(["foundation", "core", "high_impact", "frontier"]).default("core"),
          impactScore: z.number().int().min(1).max(100).default(85),
          estimatedHours: z.number().int().min(1).max(200).default(10),
          isRequired: z.boolean().optional(),
          whyItMatters: z.string().max(500),
          prerequisiteIndices: z.array(z.number().int().min(0)).optional(),
          units: z
            .array(
              z.object({
                title: z.string(),
                outline: z.string(),
                difficulty: z.enum(["beginner", "intermediate", "advanced", "nextgen"]),
                tierLabel: z.string().optional(),
              }),
            )
            .optional(),
        }),
      )
      .optional(),
  });

  app.post("/api/pathways/architect", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const parsed = architectPathwaySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid roadmap request", details: parsed.error.flatten() });
      }
      const profile = await storage.getUserProfile(userId);
      const userConfig = providerConfigFromProfile(profile);

      const { architectMasteryRoadmap } = await import("../pathway-architect");
      const result = await architectMasteryRoadmap(storage, userId, {
        ...parsed.data,
        userConfig,
      });

      await storage.recordTimelineEvent({
        userId,
        topicId: result.timeline.nodesSequential[0]?.topicId ?? null,
        eventType: "goal_set",
        metadata: {
          action: "pathway_architected",
          pathwayId: result.pathway.id,
          pathwayName: result.pathway.name,
          trackType: parsed.data.trackType,
          createdTopicsCount: result.createdTopicsCount,
          reusedTopicsCount: result.reusedTopicsCount,
        },
      });

      res.status(201).json(result);
    } catch (error: any) {
      console.error("Error architecting pathway:", error);
      res.status(500).json({ error: "Failed to architect pathway", message: error?.message || String(error) });
    }
  });

  app.get("/api/pathways/:id/timeline", async (req: any, res: Response) => {
    try {
      const pathwayId = parseInt(req.params.id, 10);
      if (Number.isNaN(pathwayId) || pathwayId <= 0) {
        return res.status(400).json({ error: "Invalid pathwayId" });
      }
      const userId = req.user?.claims?.sub ?? null;
      const dailyMinutes = req.query.dailyMinutes ? parseInt(String(req.query.dailyMinutes), 10) : 60;
      const rawPace = String(req.query.paceMode || "balanced");
      const paceMode =
        rawPace === "fast_track" || rawPace === "rigorous" ? rawPace : ("balanced" as const);

      const { computePathwayTimeline } = await import("../pathway-architect");
      const report = await computePathwayTimeline(storage, userId, pathwayId, {
        dailyMinutes: !Number.isNaN(dailyMinutes) ? dailyMinutes : 60,
        paceMode,
      });
      res.json(report);
    } catch (error: any) {
      console.error("Error computing pathway timeline:", error);
      res.status(404).json({ error: error?.message || "Failed to compute pathway timeline" });
    }
  });

  // 5-Minute Diagnostic Placement Check & Competency Calibration for a Pathway
  const calibrateSchema = z.object({
    calibratedBlocks: z
      .array(
        z.object({
          topicId: z.number().int().positive(),
          masteryPct: z.number().int().min(0).max(100),
          note: z.string().max(300).optional(),
        }),
      )
      .min(1)
      .max(30),
    dailyMinutes: z.number().int().min(15).max(480).optional(),
    paceMode: z.enum(["fast_track", "balanced", "rigorous"]).optional(),
  });

  app.post("/api/pathways/:id/calibrate", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const pathwayId = parseInt(req.params.id, 10);
      if (Number.isNaN(pathwayId) || pathwayId <= 0) {
        return res.status(400).json({ error: "Invalid pathwayId" });
      }
      const parsed = calibrateSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid calibration payload", details: parsed.error.flatten() });
      }

      const { calibratePathwayPlacement } = await import("../pathway-architect");
      const result = await calibratePathwayPlacement(storage, userId, pathwayId, parsed.data);

      await storage.recordTimelineEvent({
        userId,
        topicId: parsed.data.calibratedBlocks[0]?.topicId ?? null,
        eventType: "diagnostic_calibrated",
        metadata: {
          pathwayId,
          calibratedCount: result.calibratedCount,
          priorSavedHours: result.timeline.priorSavedHours,
        },
      });

      res.json(result);
    } catch (error: any) {
      console.error("Error calibrating pathway placement:", error);
      res.status(500).json({ error: "Failed to calibrate placement" });
    }
  });

  // Spaced Retrieval Interleaving across earlier foundational blocks of a Pathway
  app.get("/api/pathways/:id/interleaved-review", async (req: any, res: Response) => {
    try {
      const pathwayId = parseInt(req.params.id, 10);
      if (Number.isNaN(pathwayId) || pathwayId <= 0) {
        return res.status(400).json({ error: "Invalid pathwayId" });
      }
      const userId = req.user?.claims?.sub ?? null;
      const { getInterleavedPathwayReview } = await import("../pathway-architect");
      const review = await getInterleavedPathwayReview(storage, userId, pathwayId);
      res.json(review);
    } catch (error: any) {
      console.error("Error fetching interleaved review:", error);
      res.status(500).json({ error: "Failed to fetch interleaved review" });
    }
  });

  // Cross-Functional "Knowledge Chemistry" Signature
  app.get("/api/learn/knowledge-chemistry", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const { computeKnowledgeChemistry } = await import("../pathway-architect");
      const chemistry = await computeKnowledgeChemistry(storage, userId);
      res.json(chemistry);
    } catch (error: any) {
      console.error("Error computing knowledge chemistry:", error);
      res.status(500).json({ error: "Failed to compute knowledge chemistry" });
    }
  });

  // Proof-of-Work Portfolio Artifacts
  app.get("/api/learn/portfolio-artifacts", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const pathwayId = req.query.pathwayId ? parseInt(String(req.query.pathwayId), 10) : undefined;
      const topicId = req.query.topicId ? parseInt(String(req.query.topicId), 10) : undefined;
      const { getPortfolioArtifacts } = await import("../pathway-architect");
      const items = await getPortfolioArtifacts(userId, {
        pathwayId: pathwayId && !Number.isNaN(pathwayId) ? pathwayId : undefined,
        topicId: topicId && !Number.isNaN(topicId) ? topicId : undefined,
      });
      res.json(items);
    } catch (error: any) {
      console.error("Error fetching portfolio artifacts:", error);
      res.status(500).json({ error: "Failed to fetch portfolio artifacts" });
    }
  });

  const createArtifactSchema = z.object({
    pathwayId: z.number().int().positive().nullable().optional(),
    topicId: z.number().int().positive().nullable().optional(),
    unitId: z.number().int().positive().nullable().optional(),
    title: z.string().min(3).max(200),
    artifactType: z
      .enum(["architecture_memo", "code_simulation", "financial_case_model", "derivation_proof", "sota_hypothesis"])
      .default("architecture_memo"),
    summary: z.string().min(10).max(2400),
    artifactUrl: z.string().max(400).nullable().optional(),
    metricsJson: z.any().optional(),
  });

  app.post("/api/learn/portfolio-artifacts", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const parsed = createArtifactSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid artifact payload", details: parsed.error.flatten() });
      }
      const { createPortfolioArtifact } = await import("../pathway-architect");
      const created = await createPortfolioArtifact(userId, parsed.data);
      await storage.addXp(userId, 25).catch(() => {});
      await storage.recordTimelineEvent({
        userId,
        topicId: created.topicId ?? null,
        eventType: "artifact_published",
        metadata: {
          artifactId: created.id,
          title: created.title,
          artifactType: created.artifactType,
          pathwayId: created.pathwayId,
        },
      });
      res.status(201).json({ artifact: created, xpAwarded: 25 });
    } catch (error: any) {
      console.error("Error creating portfolio artifact:", error);
      res.status(500).json({ error: "Failed to create portfolio artifact" });
    }
  });

  // ── Course Knowledge Aids: Searchable TOC, Smart Dictionary & First Principles ──
  app.get("/api/learn/topics/:topicId/aids", optionalAuth, async (req: any, res: Response) => {
    try {
      const topicId = parseInt(req.params.topicId, 10);
      if (Number.isNaN(topicId) || topicId <= 0) {
        return res.status(400).json({ error: "Invalid topicId" });
      }
      const { getCourseKnowledgeAids } = await import("../course-aids");
      const aids = await getCourseKnowledgeAids(storage, topicId);
      if (!aids) return res.status(404).json({ error: "Topic not found" });
      res.json(aids);
    } catch (error: any) {
      console.error("Error loading course knowledge aids:", error);
      res.status(500).json({ error: "Failed to load course knowledge aids" });
    }
  });

  app.post("/api/learn/topics/:topicId/glossary/generate", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const topicId = parseInt(req.params.topicId, 10);
      if (Number.isNaN(topicId) || topicId <= 0) {
        return res.status(400).json({ error: "Invalid topicId" });
      }
      const profile = await storage.getUserProfile(userId);
      const userConfig = providerConfigFromProfile(profile);
      const { generateAiSmartDictionary } = await import("../course-aids");
      const result = await generateAiSmartDictionary(storage, topicId, userConfig);
      res.json(result);
    } catch (error: any) {
      const msg = error?.message || String(error);
      if (msg.includes("BYOC_REQUIRED") || msg.includes("INSUFFICIENT_CREDITS")) {
        return res.status(402).json({ error: "BYOC_REQUIRED", message: msg });
      }
      console.error("Error generating Smart Dictionary:", error);
      res.status(500).json({ error: msg || "Failed to generate Smart Dictionary" });
    }
  });

  app.post("/api/learn/topics/:topicId/glossary/lookup", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const topicId = parseInt(req.params.topicId, 10);
      if (Number.isNaN(topicId) || topicId <= 0) {
        return res.status(400).json({ error: "Invalid topicId" });
      }
      const parsed = z
        .object({
          term: z.string().min(2).max(90),
          contextSnippet: z.string().max(500).optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid lookup term" });
      }
      const profile = await storage.getUserProfile(userId);
      const userConfig = providerConfigFromProfile(profile);
      const { lookupOrCreateGlossaryTerm } = await import("../course-aids");
      const result = await lookupOrCreateGlossaryTerm(
        storage,
        topicId,
        parsed.data.term,
        userConfig,
        parsed.data.contextSnippet,
      );
      res.json(result);
    } catch (error: any) {
      const msg = error?.message || String(error);
      if (msg.includes("BYOC_REQUIRED") || msg.includes("INSUFFICIENT_CREDITS")) {
        return res.status(402).json({ error: "BYOC_REQUIRED", message: msg });
      }
      console.error("Error looking up Smart Dictionary term:", error);
      res.status(500).json({ error: msg || "Failed to define term" });
    }
  });

  app.post("/api/learn/topics/:topicId/first-principles/generate", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const topicId = parseInt(req.params.topicId, 10);
      if (Number.isNaN(topicId) || topicId <= 0) {
        return res.status(400).json({ error: "Invalid topicId" });
      }
      const profile = await storage.getUserProfile(userId);
      const userConfig = providerConfigFromProfile(profile);
      const { generateAiFirstPrinciplesSheet } = await import("../course-aids");
      const result = await generateAiFirstPrinciplesSheet(storage, topicId, userConfig);
      res.json(result);
    } catch (error: any) {
      const msg = error?.message || String(error);
      if (msg.includes("BYOC_REQUIRED") || msg.includes("INSUFFICIENT_CREDITS")) {
        return res.status(402).json({ error: "BYOC_REQUIRED", message: msg });
      }
      console.error("Error generating First Principles sheet:", error);
      res.status(500).json({ error: msg || "Failed to distill First Principles sheet" });
    }
  });

  // ── Adaptive Career & Frontier Role Trajectory Recommender ────────────────
  app.get("/api/learn/career-profile", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const { getUserCareerProfile, CAREER_HORIZON_OPTIONS } = await import("../career-recommender");
      const profile = await getUserCareerProfile(userId);
      res.json({ profile, horizonOptions: CAREER_HORIZON_OPTIONS });
    } catch (error: any) {
      console.error("Error fetching career profile:", error);
      res.status(500).json({ error: "Failed to fetch career profile" });
    }
  });

  app.put("/api/learn/career-profile", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const parsed = z
        .object({
          interests: z.array(z.string().min(1).max(80)).max(24).optional(),
          curiositiesText: z.string().max(4000).optional(),
          targetHorizons: z.array(z.string().min(1).max(60)).max(12).optional(),
          resumeFilename: z.string().max(160).nullable().optional(),
          resumeText: z.string().max(25000).nullable().optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid career profile payload", details: parsed.error.flatten() });
      }
      const { saveUserCareerProfile, CAREER_HORIZON_OPTIONS } = await import("../career-recommender");
      const profile = await saveUserCareerProfile(userId, parsed.data);
      res.json({ profile, horizonOptions: CAREER_HORIZON_OPTIONS });
    } catch (error: any) {
      console.error("Error saving career profile:", error);
      res.status(500).json({ error: "Failed to save career profile" });
    }
  });

  app.post("/api/learn/career-recommendations", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const profile = await storage.getUserProfile(userId);
      const userConfig = providerConfigFromProfile(profile);
      const { generateCareerRecommendations } = await import("../career-recommender");
      const recommendations = await generateCareerRecommendations(storage, userId, userConfig);
      res.json({ recommendations });
    } catch (error: any) {
      const msg = error?.message || String(error);
      if (msg.includes("BYOC_REQUIRED") || msg.includes("INSUFFICIENT_CREDITS")) {
        return res.status(402).json({ error: "BYOC_REQUIRED", message: msg });
      }
      console.error("Error generating career recommendations:", error);
      res.status(500).json({ error: msg || "Failed to generate role recommendations" });
    }
  });
}
