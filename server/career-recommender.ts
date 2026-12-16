/**
 * Adaptive Career & Frontier Trajectory Recommender Engine
 *
 * Synthesizes a learner's:
 *   - Evolving 3D Knowledge Web & Cross-Functional Knowledge Chemistry
 *   - Stated passions, curiosities, and target horizons (including rapidly advancing
 *     frontiers like Space/Aerospace, AI/Robotics, Photonics/Chips, Biotech, Energy)
 *   - Optional resume / background text
 *
 * Returns personalized role & trajectory discoveries across three horizons:
 *   1. "now"      — Paying roles reachable in 1–6 months
 *   2. "emerging" — Rapidly accelerating hybrid roles (1–3 years)
 *   3. "frontier" — Unconventional / moonshot roles & industries (3–10 years, space, deep tech)
 *
 * Always highlights the "Forever Knowledge" (timeless first principles) alongside
 * near-term market acceleration signals so learners stay resilient as role titles evolve.
 */

import { sql } from "drizzle-orm";
import { db } from "./db";
import type { IStorage } from "./storage";
import { computeKnowledgeChemistry } from "./pathway-architect";
import { generateByokOrPool, hasByokOrCredits, type ProviderConfig } from "./ai-providers";

export type CareerHorizon = "now" | "emerging" | "frontier";

export interface RoleRecommendation {
  id: string;
  title: string;
  industry: string;
  horizon: CareerHorizon;
  matchScore: number; // 0-100
  whyUnexpectedFit: string;
  foreverKnowledgeCore: string[];
  accelerationSignal: string;
  skillGapsToClose: string[];
  jitSprintPrompt: string;
  roadmapTargetGoal: string;
}

export interface CareerRecommendationsPayload {
  headline: string;
  trajectorySummary: string;
  recommendations: RoleRecommendation[];
  source: "ai" | "deterministic";
  generatedByModel?: string;
  generatedAt: string;
}

export interface UserCareerProfileData {
  interests: string[];
  curiositiesText: string;
  targetHorizons: string[];
  resumeFilename: string | null;
  resumeText: string;
  hasResume: boolean;
  recommendations: CareerRecommendationsPayload | null;
  updatedAt: string | null;
}

export const CAREER_HORIZON_OPTIONS = [
  { id: "near_term_paid", label: "Paying Roles (Next 3–12 mo)" },
  { id: "emerging_hybrid", label: "Emerging Hybrid Roles (1–3 yr)" },
  { id: "ai_robotics_compute", label: "AI, Robotics & Silicon" },
  { id: "space_aerospace", label: "Space, Orbital & Aerospace" },
  { id: "biotech_longevity", label: "Biotech, Neuro & Health" },
  { id: "climate_energy", label: "Energy, Grid & Photonics" },
  { id: "independent_builder", label: "Founder / Indie Researcher" },
] as const;

let careerTableEnsured = false;

async function ensureCareerProfilesTable(): Promise<void> {
  if (careerTableEnsured) return;
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS user_career_profiles (
      user_id VARCHAR PRIMARY KEY,
      interests TEXT[] NOT NULL DEFAULT '{}'::text[],
      curiosities_text TEXT,
      target_horizons TEXT[] NOT NULL DEFAULT '{}'::text[],
      resume_filename TEXT,
      resume_text TEXT,
      recommendations_json JSONB,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  careerTableEnsured = true;
}

function stripCodeFences(raw: string): string {
  const m = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return (m ? m[1] : raw).trim();
}

export async function getUserCareerProfile(userId: string): Promise<UserCareerProfileData> {
  await ensureCareerProfilesTable();
  const res: any = await db.execute(sql`
    SELECT interests, curiosities_text, target_horizons, resume_filename, resume_text, recommendations_json, updated_at
    FROM user_career_profiles
    WHERE user_id = ${userId}
    LIMIT 1
  `);
  const row = (res.rows ?? res)[0];
  if (!row) {
    return {
      interests: [],
      curiositiesText: "",
      targetHorizons: ["near_term_paid", "emerging_hybrid"],
      resumeFilename: null,
      resumeText: "",
      hasResume: false,
      recommendations: null,
      updatedAt: null,
    };
  }
  const resumeText = typeof row.resume_text === "string" ? row.resume_text : "";
  return {
    interests: Array.isArray(row.interests) ? row.interests.map(String) : [],
    curiositiesText: typeof row.curiosities_text === "string" ? row.curiosities_text : "",
    targetHorizons: Array.isArray(row.target_horizons) ? row.target_horizons.map(String) : [],
    resumeFilename: row.resume_filename ? String(row.resume_filename) : null,
    resumeText,
    hasResume: resumeText.trim().length > 0,
    recommendations:
      row.recommendations_json && typeof row.recommendations_json === "object"
        ? (row.recommendations_json as CareerRecommendationsPayload)
        : null,
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
  };
}

export async function saveUserCareerProfile(
  userId: string,
  updates: {
    interests?: string[];
    curiositiesText?: string;
    targetHorizons?: string[];
    resumeFilename?: string | null;
    resumeText?: string | null;
  },
): Promise<UserCareerProfileData> {
  await ensureCareerProfilesTable();
  const existing = await getUserCareerProfile(userId);

  const interests = (updates.interests ?? existing.interests)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2)
    .slice(0, 24);
  const curiositiesText = (updates.curiositiesText ?? existing.curiositiesText).trim().slice(0, 4000);
  const targetHorizons = (updates.targetHorizons ?? existing.targetHorizons)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 12);
  const resumeFilename =
    updates.resumeFilename !== undefined
      ? updates.resumeFilename
        ? updates.resumeFilename.trim().slice(0, 160)
        : null
      : existing.resumeFilename;
  const resumeText =
    updates.resumeText !== undefined
      ? (updates.resumeText || "").trim().slice(0, 25000)
      : existing.resumeText;

  await db.execute(sql`
    INSERT INTO user_career_profiles (
      user_id, interests, curiosities_text, target_horizons, resume_filename, resume_text, updated_at
    ) VALUES (
      ${userId},
      ${interests},
      ${curiositiesText},
      ${targetHorizons},
      ${resumeFilename},
      ${resumeText},
      CURRENT_TIMESTAMP
    )
    ON CONFLICT (user_id) DO UPDATE
      SET interests = ${interests},
          curiosities_text = ${curiositiesText},
          target_horizons = ${targetHorizons},
          resume_filename = ${resumeFilename},
          resume_text = ${resumeText},
          updated_at = CURRENT_TIMESTAMP
  `);

  return getUserCareerProfile(userId);
}

/** Deterministic zero-cost fallback recommendations grounded in the user's interests, horizons & 3D Web */
function buildDeterministicRecommendations(
  profile: UserCareerProfileData,
  chemistryTitle: string,
  topDomains: string[],
): CareerRecommendationsPayload {
  const blob = `${profile.interests.join(" ")} ${profile.curiositiesText} ${profile.targetHorizons.join(" ")} ${topDomains.join(" ")} ${profile.resumeText.slice(0, 2000)}`.toLowerCase();

  const catalog: Array<RoleRecommendation & { keywords: string[] }> = [
    {
      id: "applied-ai-systems",
      title: "Applied AI Systems & Evaluation Architect",
      industry: "AI Infrastructure & Product Engineering",
      horizon: "now",
      matchScore: 86,
      whyUnexpectedFit:
        "Combines hands-on software/systems thinking with rigorous scientific evaluation — companies desperately need builders who understand model failure modes, latency/cost economics, and real-world workflows.",
      foreverKnowledgeCore: ["Probability & Statistics", "Systems Architecture & Queuing", "Experimental Design & Evals"],
      accelerationSignal: "Shift from prompt demos to autonomous agent reliability, local/hybrid inference, and verifiable domain benchmarks.",
      skillGapsToClose: ["LLM evaluation harnesses", "Inference cost/latency profiling", "Agentic tool orchestration"],
      jitSprintPrompt: "Prepare for an Applied AI Systems & Evaluation Architect role: agent reliability, eval harnesses, and inference cost optimization",
      roadmapTargetGoal: "Applied AI Systems & Evaluation Architect",
      keywords: ["ai", "software", "code", "agent", "data", "ml", "python", "compute", "near_term_paid"],
    },
    {
      id: "orbital-autonomy",
      title: "Orbital Flight Dynamics & Autonomous Constellation Engineer",
      industry: "Space & Aerospace Systems",
      horizon: "frontier",
      matchScore: 88,
      whyUnexpectedFit:
        "Space is rapidly becoming a software-and-physics hybrid industry. Curious polymaths who pair physics/math intuition with modern simulation and autonomy code are rare and heavily recruited.",
      foreverKnowledgeCore: ["Classical & Orbital Mechanics", "Linear Algebra & State Estimation (Kalman Filters)", "Control Theory"],
      accelerationSignal: "Reusable launch cadence and mega-constellations are driving massive demand for autonomous rendezvous, optical inter-satellite links, and in-space servicing.",
      skillGapsToClose: ["Orbital propagation & J2 perturbation", "Attitude determination & control (ADCS)", "Guidance navigation & control simulation"],
      jitSprintPrompt: "Build foundational fluency for an Orbital Flight Dynamics & Autonomous Constellation Engineer role",
      roadmapTargetGoal: "Orbital Flight Dynamics & Autonomous Space Systems Engineer",
      keywords: ["space", "orbital", "aerospace", "physics", "robotics", "control", "space_aerospace", "satellite", "math"],
    },
    {
      id: "photonics-silicon",
      title: "Silicon Photonics & Co-Packaged Optics Systems Engineer",
      industry: "Next-Gen Compute Hardware & Optical Networking",
      horizon: "emerging",
      matchScore: 84,
      whyUnexpectedFit:
        "AI data centers are hitting the copper interconnect wall. Bridging electromagnetism/optics with compute architecture places you directly at the next hardware bottleneck.",
      foreverKnowledgeCore: ["Electrodynamics & Waveguides", "Signals & Systems", "Computer Architecture & PPA"],
      accelerationSignal: "Co-packaged optical interconnects and optical I/O are moving from lab demos into hyperscale AI clusters over the next 24–36 months.",
      skillGapsToClose: ["Waveguide mode analysis & dispersion", "Optical link budgets", "Thermal & packaging trade-offs"],
      jitSprintPrompt: "Ramp up on Silicon Photonics & Optical Interconnects for AI clusters",
      roadmapTargetGoal: "Silicon Photonics & Optical Compute Systems Engineer",
      keywords: ["optic", "photonic", "chip", "silicon", "hardware", "physics", "electronics", "ai_robotics_compute", "climate_energy"],
    },
    {
      id: "grid-flexibility-architect",
      title: "Distributed Energy & Grid-Scale Storage Optimization Engineer",
      industry: "Energy Transition & Industrial Compute",
      horizon: "emerging",
      matchScore: 82,
      whyUnexpectedFit:
        "Modern grids are turning into real-time distributed optimization problems where thermodynamics, power electronics, markets, and ML forecasting collide.",
      foreverKnowledgeCore: ["Thermodynamics & Energy Balances", "Control Systems", "Convex Optimization & Markets"],
      accelerationSignal: "AI data center load growth + battery storage deployment are creating entirely new roles in virtual power plants and real-time grid dispatch.",
      skillGapsToClose: ["Power flow fundamentals", "Battery degradation & dispatch optimization", "Energy market pricing mechanics"],
      jitSprintPrompt: "Prepare for a Distributed Energy & Grid Storage Optimization Engineer role",
      roadmapTargetGoal: "Distributed Energy & Grid Optimization Architect",
      keywords: ["energy", "grid", "climate", "battery", "economics", "optimization", "climate_energy", "engineering"],
    },
    {
      id: "computational-bio-designer",
      title: "Computational Biology & Programmable Therapeutics Technologist",
      industry: "Biotech & AI-Driven Life Sciences",
      horizon: "frontier",
      matchScore: 81,
      whyUnexpectedFit:
        "Biology is becoming an engineering discipline powered by foundation models for proteins and cells — bringing computational modeling + first-principles chemistry opens unconventional high-impact paths.",
      foreverKnowledgeCore: ["Molecular Biology & Biochemistry", "Statistical Mechanics & Diffusion", "Machine Learning for Sequences/Graphs"],
      accelerationSignal: "De novo protein design, lab automation, and closed-loop wet-lab/dry-lab experimentation are compressing discovery timelines.",
      skillGapsToClose: ["Protein structure & folding representations", "Biological assay readout analysis", "Generative bio-modeling workflows"],
      jitSprintPrompt: "Bridge into Computational Biology & AI-Driven Protein Design",
      roadmapTargetGoal: "Computational Biology & Programmable Therapeutics Engineer",
      keywords: ["bio", "health", "chem", "medicine", "neuro", "longevity", "biotech_longevity", "science"],
    },
    {
      id: "technical-product-strategist",
      title: "Technical Venture Strategist & Deep-Tech Product Architect",
      industry: "Cross-Functional Tech & Frontier Ventures",
      horizon: "now",
      matchScore: 85,
      whyUnexpectedFit:
        "Polymaths who can read both a physics/architecture spec AND a unit-economics / DCF model bridge the exact gap between frontier R&D teams and viable businesses.",
      foreverKnowledgeCore: ["First-Principles Problem Framing", "Unit Economics & Capital Allocation", "Systems & Product Design"],
      accelerationSignal: "Small AI-leveraged teams now ship products that once required 50-person organizations, rewarding broad cross-disciplinary generalists.",
      skillGapsToClose: ["Technical moat & cost-curve analysis", "Customer discovery & pricing models", "Rapid prototype-to-production scoping"],
      jitSprintPrompt: "Prepare for a Technical Venture Strategist & Deep-Tech Product Architect role",
      roadmapTargetGoal: "Alt-MBA: Deep-Tech Product Architect & Venture Strategist",
      keywords: ["business", "finance", "strategy", "founder", "product", "independent_builder", "near_term_paid", "emerging_hybrid"],
    },
  ];

  const scored = catalog
    .map((item) => {
      const hits = item.keywords.filter((kw) => blob.includes(kw)).length;
      return {
        ...item,
        matchScore: Math.min(97, Math.max(72, item.matchScore + hits * 3 - 4)),
      };
    })
    .sort((a, b) => b.matchScore - a.matchScore)
    .slice(0, 6)
    .map(({ keywords: _kw, ...rest }) => rest);

  return {
    headline: `Trajectory Map for ${chemistryTitle || "an Evolving Polymath"}`,
    trajectorySummary:
      "Roles and titles shift rapidly, but first-principles foundations compound forever. Connect BYOC/BYOS or Prepaid Credits and refresh to synthesize deeply personalized roles directly from your resume, curiosities, and 3D Knowledge Web.",
    recommendations: scored,
    source: "deterministic",
    generatedAt: new Date().toISOString(),
  };
}

export async function generateCareerRecommendations(
  storage: IStorage,
  userId: string,
  userConfig: ProviderConfig,
): Promise<CareerRecommendationsPayload> {
  await ensureCareerProfilesTable();

  const [careerProfile, chemistry, myCourses, userProfile] = await Promise.all([
    getUserCareerProfile(userId),
    computeKnowledgeChemistry(storage, userId).catch(() => null),
    storage.getMyCourses(userId, 25).catch(() => []),
    storage.getUserProfile(userId).catch(() => undefined),
  ]);

  const topDomains = (chemistry?.domainComposition || []).map((d) => d.domain);
  const chemistryTitle = chemistry?.signatureTitle || "Cross-Disciplinary Builder";

  // Deterministic zero-cost path when no AI provider or credits are available
  if (!(await hasByokOrCredits(userConfig))) {
    const det = buildDeterministicRecommendations(careerProfile, chemistryTitle, topDomains);
    await db.execute(sql`
      INSERT INTO user_career_profiles (user_id, recommendations_json, updated_at)
      VALUES (${userId}, ${JSON.stringify(det)}::jsonb, CURRENT_TIMESTAMP)
      ON CONFLICT (user_id) DO UPDATE
        SET recommendations_json = ${JSON.stringify(det)}::jsonb,
            updated_at = CURRENT_TIMESTAMP
    `);
    return det;
  }

  const courseSummary = myCourses
    .slice(0, 15)
    .map((c: any) => `- ${c.topic?.title || "Topic"} (${c.progress?.mastery ?? 0}% mastery)`)
    .join("\n");

  const horizonLabels = careerProfile.targetHorizons
    .map((id) => CAREER_HORIZON_OPTIONS.find((h) => h.id === id)?.label || id)
    .join(", ");

  const prompt = `You are a Frontier Career & Polymath Trajectory Advisor for SynapseJourney.
The global economy and technology landscape are accelerating rapidly (AI, robotics, space/orbital systems, energy/grid, photonics, biotech, autonomous organizations). Job titles change every 2–3 years, while "forever knowledge" (first principles in math, physics, systems, economics, design, biology) compounds across decades.

Analyze this learner's complete signal profile and surface 6 NON-OBVIOUS, high-alignment roles, industries, or trajectories — including roles they may have NEVER heard of that sit at the intersection of their unique curiosities, past experience, and 3D Knowledge Web.

LEARNER SIGNAL PROFILE:
- Prior Experience Areas: ${(userProfile?.priorExperience || []).join(", ") || "(not specified)"}
${userProfile?.ageRange && userProfile.ageRange !== "none" ? `- Optional Age Range Context: ${userProfile.ageRange}\n` : ""}- Knowledge Chemistry Signature: ${chemistryTitle} (${chemistry?.collaborationSuperpower || ""})
- Active/Mastered Domains: ${topDomains.join(", ") || "(just getting started)"}
- Rare Intersections Observed: ${(chemistry?.rareIntersections || []).map((r) => r.bridge).join("; ") || "(emerging)"}
- Active Courses:
${courseSummary || "(none yet)"}
- Stated Interests & Passions: ${careerProfile.interests.join(", ") || "(not yet specified)"}
- Curiosities & Problems That Excite Them: ${careerProfile.curiositiesText || "(not yet specified)"}
- Target Horizons: ${horizonLabels || "Near-term paying roles, Emerging hybrid roles, Frontier trajectories"}
${careerProfile.resumeText ? `- Resume / Background Excerpt:\n${careerProfile.resumeText.slice(0, 5000)}` : "- Resume: (not provided)"}

Include a balanced mix across all 3 horizons:
- 2 roles with horizon="now" (concrete paying roles reachable in 1–6 months)
- 2 roles with horizon="emerging" (fast-growing hybrid roles accelerating over the next 1–3 years)
- 2 roles with horizon="frontier" (unconventional or moonshot 3–10 year trajectories — e.g., space/orbital, frontier deep tech, novel cross-domain synthesis)

Respond with ONLY a valid JSON object:
{
  "headline": "Short inspiring 1-line summary of their unique trajectory intersection",
  "trajectorySummary": "2-3 sentences synthesizing how their curiosities + past background connect to durable 'forever knowledge' and accelerating near/long-term markets.",
  "recommendations": [
    {
      "id": "slug-id",
      "title": "Specific Role or Trajectory Title",
      "industry": "Industry / Frontier Sector",
      "horizon": "now|emerging|frontier",
      "matchScore": 92,
      "whyUnexpectedFit": "2 crisp sentences explaining why they might not have considered this role yet and how it directly leverages their specific interests/knowledge/resume.",
      "foreverKnowledgeCore": ["Timeless first-principle foundation 1", "Foundation 2", "Foundation 3"],
      "accelerationSignal": "1 concrete sentence on why this space/role is accelerating right now (2026+ curve).",
      "skillGapsToClose": ["Concrete gap 1", "Concrete gap 2", "Concrete gap 3"],
      "jitSprintPrompt": "A concrete 1-sentence JIT course prompt to start prepping for this role today",
      "roadmapTargetGoal": "Concise target role title for the multi-course Mastery Roadmap Architect"
    }
  ]
}`;

  const aiRes = await generateByokOrPool([{ role: "user", content: prompt }], userConfig, {
    responseFormat: "json",
    temperature: 0.7,
    maxTokens: 3200,
    creditMode: "general_course",
    creditDescription: "Career & Frontier Role Recommendations",
  });

  const parsed = JSON.parse(stripCodeFences(aiRes.content || "{}"));
  const rawRecs: any[] = Array.isArray(parsed.recommendations) ? parsed.recommendations : [];
  const recommendations: RoleRecommendation[] = rawRecs.slice(0, 8).map((r, idx) => {
    const horizon: CareerHorizon =
      r.horizon === "now" || r.horizon === "emerging" || r.horizon === "frontier"
        ? r.horizon
        : idx < 2
          ? "now"
          : idx < 4
            ? "emerging"
            : "frontier";
    const title = String(r.title || `Trajectory ${idx + 1}`).trim().slice(0, 120);
    return {
      id: typeof r.id === "string" && r.id.trim() ? r.id.trim().slice(0, 60) : `rec-${idx + 1}`,
      title,
      industry: String(r.industry || "Emerging Technology").trim().slice(0, 100),
      horizon,
      matchScore: Math.min(99, Math.max(60, Number(r.matchScore) || 85)),
      whyUnexpectedFit: String(r.whyUnexpectedFit || "").trim().slice(0, 420),
      foreverKnowledgeCore: Array.isArray(r.foreverKnowledgeCore)
        ? r.foreverKnowledgeCore.map((s: any) => String(s).trim()).filter(Boolean).slice(0, 5)
        : [],
      accelerationSignal: String(r.accelerationSignal || "").trim().slice(0, 320),
      skillGapsToClose: Array.isArray(r.skillGapsToClose)
        ? r.skillGapsToClose.map((s: any) => String(s).trim()).filter(Boolean).slice(0, 5)
        : [],
      jitSprintPrompt:
        String(r.jitSprintPrompt || `Prepare for a ${title} role: core mechanics, interview problems, and day-one playbook`)
          .trim()
          .slice(0, 400),
      roadmapTargetGoal: String(r.roadmapTargetGoal || title).trim().slice(0, 140),
    };
  });

  const payload: CareerRecommendationsPayload = {
    headline: String(parsed.headline || `Trajectory Map for ${chemistryTitle}`).trim().slice(0, 180),
    trajectorySummary: String(parsed.trajectorySummary || "").trim().slice(0, 700),
    recommendations:
      recommendations.length > 0
        ? recommendations
        : buildDeterministicRecommendations(careerProfile, chemistryTitle, topDomains).recommendations,
    source: "ai",
    generatedByModel: aiRes.modelUsed,
    generatedAt: new Date().toISOString(),
  };

  await db.execute(sql`
    INSERT INTO user_career_profiles (user_id, recommendations_json, updated_at)
    VALUES (${userId}, ${JSON.stringify(payload)}::jsonb, CURRENT_TIMESTAMP)
    ON CONFLICT (user_id) DO UPDATE
      SET recommendations_json = ${JSON.stringify(payload)}::jsonb,
          updated_at = CURRENT_TIMESTAMP
  `);

  return payload;
}
