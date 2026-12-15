/**
 * Course Knowledge Aids Engine:
 *   1. Instant ($0) Searchable Course Table of Contents (TOC) across all units & section headings
 *   2. Dynamic Course-Scoped Smart Dictionary (instant deterministic baseline + cached AI glossary + highlight-to-define)
 *   3. First Principles Axiom Sheet (instant $0 equation/takeaway spine + cached AI axiomatic distillation)
 *
 * All AI-generated course aids are stored in `topic_knowledge_aids` and shared across
 * learners so they are generated at most once and read free forever.
 */

import { sql } from "drizzle-orm";
import { db } from "./db";
import { generateByokOrPool, hasByokOrCredits, type ProviderConfig } from "./ai-providers";
import type { IStorage } from "./storage";
import { isTechnicalStemSubject } from "@shared/provenance";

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

export interface FirstPrincipleAxiom {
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

export interface FirstPrinciplesSheet {
  summary: string;
  axioms: FirstPrincipleAxiom[];
  crossDomainInvariants: { domain: string; parallel: string }[];
  extractedEquations: { equation: string; unitId: number; unitTitle: string }[];
  source: "auto" | "ai";
  generatedByModel?: string;
  updatedAt: string;
}

let tableEnsured = false;

async function ensureTopicKnowledgeAidsTable(): Promise<void> {
  if (tableEnsured) return;
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS topic_knowledge_aids (
      topic_id INTEGER PRIMARY KEY REFERENCES topics(id) ON DELETE CASCADE,
      first_principles_json JSONB,
      glossary_json JSONB,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  tableEnsured = true;
}

function stripCodeFences(raw: string): string {
  const m = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return (m ? m[1] : raw).trim();
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

/** Extract markdown headings (## / ###) from a concept text */
function extractMarkdownHeadings(markdown: string): string[] {
  const headings: string[] = [];
  const regex = /^#{2,3}\s+(.+)$/gm;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(markdown)) !== null) {
    const clean = match[1].replace(/[*_`]/g, "").trim();
    if (clean.length >= 2 && clean.length <= 120) {
      headings.push(clean);
    }
  }
  return headings;
}

/** Extract LaTeX display equations ($$...$$) from text */
function extractDisplayEquations(text: string): string[] {
  const out: string[] = [];
  const regex = /\$\$([\s\S]{3,280}?)\$\$/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const eq = match[1].trim();
    if (eq && !out.includes(eq)) out.push(eq);
  }
  return out;
}

/** Build deterministic, instant ($0) Table of Contents across all units of a topic */
export function buildCourseToc(
  units: Array<{
    id: number;
    unitIndex: number;
    difficulty: string;
    title: string;
    outline?: string | null;
    contentJson?: any;
  }>,
): TocUnitEntry[] {
  const diffOrder: Record<string, number> = {
    beginner: 0,
    intermediate: 1,
    advanced: 2,
    nextgen: 3,
  };
  const sorted = [...units].sort((a, b) => {
    const da = diffOrder[a.difficulty] ?? 9;
    const db = diffOrder[b.difficulty] ?? 9;
    if (da !== db) return da - db;
    return a.unitIndex - b.unitIndex;
  });

  return sorted.map((u) => {
    const c = (u.contentJson && typeof u.contentJson === "object" ? u.contentJson : null) as Record<string, any> | null;
    const sections: TocSectionItem[] = [];
    const searchParts: string[] = [u.title, u.outline || ""];

    if (c) {
      if (typeof c.concept === "string" && c.concept.trim()) {
        searchParts.push(c.concept);
        const headings = extractMarkdownHeadings(c.concept);
        for (const h of headings) {
          sections.push({
            id: `u${u.id}-h-${slugify(h)}`,
            label: h,
            kind: "heading",
            anchorText: h,
          });
        }
      }
      if (Array.isArray(c.sections)) {
        for (const s of c.sections) {
          if (typeof s?.heading === "string" && s.heading.trim()) {
            sections.push({
              id: `u${u.id}-s-${slugify(s.heading)}`,
              label: s.heading.trim(),
              kind: "heading",
              anchorText: s.heading.trim(),
            });
            searchParts.push(s.heading);
          }
          if (Array.isArray(s?.paragraphs)) searchParts.push(s.paragraphs.join(" "));
          if (Array.isArray(s?.list)) searchParts.push(s.list.join(" "));
        }
      }
      if (typeof c.analogy === "string" && c.analogy.trim()) {
        sections.push({ id: `u${u.id}-analogy`, label: "Analogy / Mental Model", kind: "analogy", anchorText: "Think of it like" });
        searchParts.push(c.analogy);
      }
      if (c.example?.title || c.example?.content) {
        const exTitle = String(c.example.title || "Worked Example").trim();
        sections.push({ id: `u${u.id}-example`, label: `Example: ${exTitle}`, kind: "example", anchorText: exTitle });
        searchParts.push(exTitle, String(c.example.content || ""), String(c.example.code || ""));
      }
      if (typeof c.mermaidDiagram === "string" && c.mermaidDiagram.trim()) {
        sections.push({ id: `u${u.id}-diagram`, label: "Concept Diagram", kind: "diagram", anchorText: "Diagram" });
      }
      if (Array.isArray(c.keyTakeaways) && c.keyTakeaways.length > 0) {
        sections.push({ id: `u${u.id}-takeaways`, label: `Key Takeaways (${c.keyTakeaways.length})`, kind: "takeaways", anchorText: "Key Takeaways" });
        searchParts.push(c.keyTakeaways.join(" "));
      }
      if (typeof c.researchContext === "string" && c.researchContext.trim()) {
        searchParts.push(c.researchContext);
      }
      if (Array.isArray(c.openRoadblocks) && c.openRoadblocks.length > 0) {
        sections.push({
          id: `u${u.id}-roadblocks`,
          label: `Open Frontier Roadblocks (${c.openRoadblocks.length})`,
          kind: "roadblocks",
          anchorText: "Open Roadblocks",
        });
        for (const rb of c.openRoadblocks) {
          searchParts.push(String(rb?.title || ""), String(rb?.description || ""));
        }
      }
    }

    return {
      unitId: u.id,
      unitIndex: u.unitIndex,
      difficulty: u.difficulty,
      title: u.title,
      outline: (u.outline || "").replace(/\s*\[[^\]]+\]\s*$/, "").trim(),
      hasContent: Boolean(c && Object.keys(c).length > 0),
      sections,
      searchableText: searchParts.join(" ").replace(/\s+/g, " ").trim().slice(0, 12000),
    };
  });
}

/** Deterministic ($0) glossary extraction from bold definitions & headings across units */
export function extractDeterministicGlossary(
  topicId: number,
  units: Array<{ id: number; title: string; contentJson?: any }>,
  allTopics: Array<{ id: number; title: string }>,
): SmartDictionaryEntry[] {
  const byTerm = new Map<string, SmartDictionaryEntry>();

  const registerTerm = (term: string, intuition: string, unitId: number, unitTitle: string, formal?: string) => {
    const cleanTerm = term.replace(/[*_`]/g, "").replace(/[:—–-]+$/, "").trim();
    if (cleanTerm.length < 2 || cleanTerm.length > 65) return;
    if (/^(note|tip|warning|example|summary|step \d+|key takeaway|important)$/i.test(cleanTerm)) return;
    const key = cleanTerm.toLowerCase();
    const existing = byTerm.get(key);
    if (existing) {
      if (!existing.unitIds.includes(unitId)) {
        existing.unitIds.push(unitId);
        existing.unitTitles.push(unitTitle);
      }
      return;
    }
    const crossLinks = allTopics
      .filter((t) => t.id !== topicId && t.title.toLowerCase().includes(key) && key.length >= 4)
      .slice(0, 3)
      .map((t) => ({ topicId: t.id, topicTitle: t.title }));

    byTerm.set(key, {
      term: cleanTerm,
      intuition: intuition.trim().slice(0, 260),
      formalDefinition: (formal || intuition).trim().slice(0, 420),
      unitIds: [unitId],
      unitTitles: [unitTitle],
      crossDomainLinks: crossLinks.length > 0 ? crossLinks : undefined,
      source: "auto",
    });
  };

  for (const u of units) {
    const c = u.contentJson as Record<string, any> | null;
    if (!c || typeof c !== "object") continue;

    const textBlobs: string[] = [];
    if (typeof c.concept === "string") textBlobs.push(c.concept);
    if (Array.isArray(c.keyTakeaways)) textBlobs.push(c.keyTakeaways.join("\n"));
    if (typeof c.researchContext === "string") textBlobs.push(c.researchContext);

    const combined = textBlobs.join("\n");

    // Pattern 1: **Term**: explanation OR **Term** — explanation OR **Term** (definition)
    const defRegex = /\*\*([A-Za-z0-9][A-Za-z0-9\s\-/'()+]{1,55}?)\*\*\s*(?:[:—–-]|is\s+defined\s+as|refers\s+to|means)\s+([^\n.!?]{12,240}[.!?]?)/g;
    let m: RegExpExecArray | null;
    while ((m = defRegex.exec(combined)) !== null) {
      registerTerm(m[1], m[2], u.id, u.title);
    }

    // Pattern 2: Key takeaways with "Term: claim" structure
    if (Array.isArray(c.keyTakeaways)) {
      for (const kt of c.keyTakeaways) {
        if (typeof kt !== "string") continue;
        const colonIdx = kt.indexOf(":");
        if (colonIdx > 2 && colonIdx < 48) {
          const left = kt.slice(0, colonIdx).trim();
          const right = kt.slice(colonIdx + 1).trim();
          if (right.length >= 16) {
            registerTerm(left, right, u.id, u.title);
          }
        }
      }
    }
  }

  return Array.from(byTerm.values()).slice(0, 60);
}

/** Deterministic ($0) First Principles Spine extracted from existing equations, takeaways & roadblocks */
export function extractDeterministicFirstPrinciples(
  topicTitle: string,
  units: Array<{ id: number; title: string; difficulty: string; outline?: string | null; contentJson?: any }>,
): FirstPrinciplesSheet {
  const extractedEquations: { equation: string; unitId: number; unitTitle: string }[] = [];
  const axioms: FirstPrincipleAxiom[] = [];

  for (const u of units) {
    const c = u.contentJson as Record<string, any> | null;
    if (!c || typeof c !== "object") continue;

    const eqs = [
      ...(typeof c.concept === "string" ? extractDisplayEquations(c.concept) : []),
      ...(typeof c.example?.content === "string" ? extractDisplayEquations(c.example.content) : []),
    ];
    for (const eq of eqs.slice(0, 3)) {
      extractedEquations.push({ equation: eq, unitId: u.id, unitTitle: u.title });
    }

    const takeaways: string[] = Array.isArray(c.keyTakeaways)
      ? c.keyTakeaways.filter((x: unknown) => typeof x === "string").slice(0, 4)
      : [];
    const roadblocks: string[] = Array.isArray(c.openRoadblocks)
      ? c.openRoadblocks
          .map((rb: any) => (rb?.title ? `${rb.title}: ${rb.description || ""}` : ""))
          .filter(Boolean)
          .slice(0, 3)
      : [];

    if (takeaways.length > 0 || eqs.length > 0 || roadblocks.length > 0) {
      axioms.push({
        id: `auto-u-${u.id}`,
        title: u.title,
        principle: takeaways[0] || (u.outline || `Core invariant from ${u.title}`).replace(/\s*\[[^\]]+\]\s*$/, ""),
        governingEquation: eqs[0],
        generativeConsequences: takeaways.slice(1, 4),
        boundaryConditions: roadblocks,
        unitId: u.id,
        unitTitle: u.title,
      });
    }
  }

  return {
    summary: `Core invariants, equations, and foundational takeaways extracted directly from ${topicTitle}. Click "Distill AI First-Principles Sheet" to synthesize irreducible axioms, limiting cases, and boundary conditions.`,
    axioms: axioms.slice(0, 8),
    crossDomainInvariants: [],
    extractedEquations: extractedEquations.slice(0, 12),
    source: "auto",
    updatedAt: new Date().toISOString(),
  };
}

function attachUnitMatchesToGlossary(
  entries: SmartDictionaryEntry[],
  toc: TocUnitEntry[],
  topicId: number,
  allTopics: Array<{ id: number; title: string }>,
): SmartDictionaryEntry[] {
  return entries.map((entry) => {
    const needle = entry.term.toLowerCase();
    const matchedUnits = toc.filter(
      (u) =>
        u.title.toLowerCase().includes(needle) ||
        u.searchableText.toLowerCase().includes(needle),
    );
    const unitIds =
      matchedUnits.length > 0
        ? matchedUnits.slice(0, 4).map((u) => u.unitId)
        : entry.unitIds || [];
    const unitTitles =
      matchedUnits.length > 0
        ? matchedUnits.slice(0, 4).map((u) => u.title)
        : entry.unitTitles || [];
    const crossLinks =
      entry.crossDomainLinks && entry.crossDomainLinks.length > 0
        ? entry.crossDomainLinks
        : allTopics
            .filter((t) => t.id !== topicId && needle.length >= 4 && t.title.toLowerCase().includes(needle))
            .slice(0, 3)
            .map((t) => ({ topicId: t.id, topicTitle: t.title }));

    return {
      ...entry,
      unitIds,
      unitTitles,
      crossDomainLinks: crossLinks.length > 0 ? crossLinks : undefined,
    };
  });
}

export async function getCourseKnowledgeAids(storage: IStorage, topicId: number) {
  await ensureTopicKnowledgeAidsTable();
  const [topic, units, allTopics, cachedRes] = await Promise.all([
    storage.getTopicById(topicId),
    storage.getLessonUnits(topicId),
    storage.getTopics(),
    db.execute(sql`
      SELECT first_principles_json, glossary_json, updated_at
      FROM topic_knowledge_aids
      WHERE topic_id = ${topicId}
      LIMIT 1
    `),
  ]);

  if (!topic) return null;

  const toc = buildCourseToc(units);
  const row: any = ((cachedRes as any).rows ?? cachedRes)[0];

  const aiGlossary: SmartDictionaryEntry[] = Array.isArray(row?.glossary_json) ? row.glossary_json : [];
  const autoGlossary = extractDeterministicGlossary(topicId, units, allTopics);

  // Merge AI glossary (priority) + deterministic baseline (no duplicates)
  const mergedMap = new Map<string, SmartDictionaryEntry>();
  for (const item of aiGlossary) {
    if (item?.term) mergedMap.set(item.term.toLowerCase(), item);
  }
  for (const item of autoGlossary) {
    const key = item.term.toLowerCase();
    if (!mergedMap.has(key)) mergedMap.set(key, item);
  }

  const glossary = attachUnitMatchesToGlossary(
    Array.from(mergedMap.values()).sort((a, b) => a.term.localeCompare(b.term)),
    toc,
    topicId,
    allTopics,
  );

  const deterministicFp = extractDeterministicFirstPrinciples(topic.title, units);
  const cachedFp: FirstPrinciplesSheet | null =
    row?.first_principles_json && typeof row.first_principles_json === "object"
      ? {
          ...(row.first_principles_json as FirstPrinciplesSheet),
          extractedEquations:
            (row.first_principles_json as FirstPrinciplesSheet).extractedEquations?.length
              ? (row.first_principles_json as FirstPrinciplesSheet).extractedEquations
              : deterministicFp.extractedEquations,
        }
      : null;

  return {
    topicId,
    topicTitle: topic.title,
    toc,
    glossary,
    firstPrinciples: cachedFp || deterministicFp,
    hasAiGlossary: aiGlossary.some((g) => g.source === "ai"),
    hasAiFirstPrinciples: Boolean(cachedFp && cachedFp.source === "ai"),
  };
}

export async function generateAiSmartDictionary(
  storage: IStorage,
  topicId: number,
  userConfig: ProviderConfig,
): Promise<{ glossary: SmartDictionaryEntry[]; modelUsed?: string }> {
  await ensureTopicKnowledgeAidsTable();
  if (!(await hasByokOrCredits(userConfig))) {
    throw new Error("BYOC_REQUIRED: Top up Prepaid Credits or connect an AI provider in Settings to enrich the Smart Dictionary.");
  }

  const [topic, units, allTopics] = await Promise.all([
    storage.getTopicById(topicId),
    storage.getLessonUnits(topicId),
    storage.getTopics(),
  ]);
  if (!topic) throw new Error("Topic not found");

  const toc = buildCourseToc(units);
  const unitDigest = toc
    .slice(0, 16)
    .map((u) => `- [unitId=${u.unitId}] ${u.title}: ${u.outline || u.searchableText.slice(0, 260)}`)
    .join("\n");

  const prompt = `You are building a Course-Scoped Smart Dictionary for "${topic.title}" (${topic.description}).
Extract 14 to 22 of the most important domain-specific terms, concepts, and mathematical symbols a learner MUST master in this course.
Every definition MUST be scoped specifically to "${topic.title}" (not generic dictionary fluff).

COURSE UNITS:
${unitDigest}

Respond with ONLY a valid JSON array:
[
  {
    "term": "Exact term name (e.g. Numerical Aperture)",
    "symbol": "Optional mathematical symbol or short notation (e.g. NA, V, \\\\Delta v)",
    "intuition": "1 crisp plain-English sentence explaining what it really means intuitively",
    "formalDefinition": "1-2 precise technical sentences including units or equation if relevant",
    "sectionHint": "Short title of the course unit where it first appears"
  }
]`;

  const aiRes = await generateByokOrPool([{ role: "user", content: prompt }], userConfig, {
    responseFormat: "json",
    temperature: 0.35,
    maxTokens: 2400,
    creditMode: "quiz_distill",
    creditDescription: `Smart Dictionary: ${topic.title.slice(0, 70)}`,
  });

  const parsed = JSON.parse(stripCodeFences(aiRes.content || "[]"));
  const arr: any[] = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.terms) ? parsed.terms : [];
  const generated: SmartDictionaryEntry[] = arr
    .filter((x) => x && typeof x.term === "string" && x.term.trim().length >= 2)
    .slice(0, 30)
    .map((x) => ({
      term: String(x.term).trim().slice(0, 80),
      symbol: typeof x.symbol === "string" && x.symbol.trim() ? x.symbol.trim().slice(0, 32) : undefined,
      intuition: String(x.intuition || x.formalDefinition || "").trim().slice(0, 300),
      formalDefinition: String(x.formalDefinition || x.intuition || "").trim().slice(0, 500),
      unitIds: [],
      unitTitles: [],
      sectionHint: typeof x.sectionHint === "string" ? x.sectionHint.trim().slice(0, 100) : undefined,
      source: "ai" as const,
    }));

  // Preserve any existing user_lookup terms
  const existingRes: any = await db.execute(sql`
    SELECT glossary_json FROM topic_knowledge_aids WHERE topic_id = ${topicId} LIMIT 1
  `);
  const existingList: SmartDictionaryEntry[] = Array.isArray((existingRes.rows ?? existingRes)[0]?.glossary_json)
    ? (existingRes.rows ?? existingRes)[0].glossary_json
    : [];

  const merged = new Map<string, SmartDictionaryEntry>();
  for (const item of existingList) {
    if (item?.term) merged.set(item.term.toLowerCase(), item);
  }
  for (const item of generated) {
    merged.set(item.term.toLowerCase(), item);
  }

  const finalGlossary = attachUnitMatchesToGlossary(
    Array.from(merged.values()).sort((a, b) => a.term.localeCompare(b.term)),
    toc,
    topicId,
    allTopics,
  );

  await db.execute(sql`
    INSERT INTO topic_knowledge_aids (topic_id, glossary_json, updated_at)
    VALUES (${topicId}, ${JSON.stringify(finalGlossary)}::jsonb, CURRENT_TIMESTAMP)
    ON CONFLICT (topic_id) DO UPDATE
      SET glossary_json = ${JSON.stringify(finalGlossary)}::jsonb,
          updated_at = CURRENT_TIMESTAMP
  `);

  return { glossary: finalGlossary, modelUsed: aiRes.modelUsed };
}

export async function lookupOrCreateGlossaryTerm(
  storage: IStorage,
  topicId: number,
  term: string,
  userConfig: ProviderConfig,
  contextSnippet?: string,
): Promise<{ entry: SmartDictionaryEntry; fromCache: boolean }> {
  await ensureTopicKnowledgeAidsTable();
  const cleanTerm = term.trim().slice(0, 90);
  if (cleanTerm.length < 2) throw new Error("Term must be at least 2 characters");

  const current = await getCourseKnowledgeAids(storage, topicId);
  if (!current) throw new Error("Topic not found");

  const existing = current.glossary.find((g) => g.term.toLowerCase() === cleanTerm.toLowerCase());
  if (existing && existing.source !== "auto") {
    return { entry: existing, fromCache: true };
  }

  if (!(await hasByokOrCredits(userConfig))) {
    if (existing) return { entry: existing, fromCache: true };
    throw new Error("BYOC_REQUIRED: Top up Prepaid Credits or connect an AI provider in Settings to define new terms in context.");
  }

  const [topic, allTopics] = await Promise.all([storage.getTopicById(topicId), storage.getTopics()]);
  if (!topic) throw new Error("Topic not found");

  const prompt = `Define the term "${cleanTerm}" strictly within the context of the course "${topic.title}" (${topic.description}).
${contextSnippet ? `Context sentence from lesson: "${contextSnippet.slice(0, 400)}"` : ""}

Respond with ONLY a valid JSON object:
{
  "term": "${cleanTerm}",
  "symbol": "Optional mathematical symbol or notation if applicable, else empty string",
  "intuition": "1 crisp plain-English sentence explaining what it means intuitively in this field",
  "formalDefinition": "1-2 precise technical sentences (with equation or units if applicable)"
}`;

  const aiRes = await generateByokOrPool([{ role: "user", content: prompt }], userConfig, {
    responseFormat: "json",
    temperature: 0.3,
    maxTokens: 600,
    creditMode: "quiz_distill",
    creditDescription: `Define term: ${cleanTerm.slice(0, 50)}`,
  });

  const parsed = JSON.parse(stripCodeFences(aiRes.content || "{}"));
  const rawEntry: SmartDictionaryEntry = {
    term: String(parsed.term || cleanTerm).trim().slice(0, 90),
    symbol: typeof parsed.symbol === "string" && parsed.symbol.trim() ? parsed.symbol.trim().slice(0, 32) : undefined,
    intuition: String(parsed.intuition || "").trim().slice(0, 320),
    formalDefinition: String(parsed.formalDefinition || parsed.intuition || "").trim().slice(0, 520),
    unitIds: [],
    unitTitles: [],
    source: "user_lookup",
  };

  const [enriched] = attachUnitMatchesToGlossary([rawEntry], current.toc, topicId, allTopics);

  // Persist into topic_knowledge_aids so future readers get it for $0
  const existingRes: any = await db.execute(sql`
    SELECT glossary_json FROM topic_knowledge_aids WHERE topic_id = ${topicId} LIMIT 1
  `);
  const stored: SmartDictionaryEntry[] = Array.isArray((existingRes.rows ?? existingRes)[0]?.glossary_json)
    ? (existingRes.rows ?? existingRes)[0].glossary_json
    : [];
  const filtered = stored.filter((g) => g.term.toLowerCase() !== enriched.term.toLowerCase());
  const nextList = [...filtered, enriched].sort((a, b) => a.term.localeCompare(b.term));

  await db.execute(sql`
    INSERT INTO topic_knowledge_aids (topic_id, glossary_json, updated_at)
    VALUES (${topicId}, ${JSON.stringify(nextList)}::jsonb, CURRENT_TIMESTAMP)
    ON CONFLICT (topic_id) DO UPDATE
      SET glossary_json = ${JSON.stringify(nextList)}::jsonb,
          updated_at = CURRENT_TIMESTAMP
  `);

  return { entry: enriched, fromCache: false };
}

export async function generateAiFirstPrinciplesSheet(
  storage: IStorage,
  topicId: number,
  userConfig: ProviderConfig,
): Promise<{ sheet: FirstPrinciplesSheet; modelUsed?: string }> {
  await ensureTopicKnowledgeAidsTable();
  if (!(await hasByokOrCredits(userConfig))) {
    throw new Error("BYOC_REQUIRED: Top up Prepaid Credits or connect an AI provider in Settings to distill a First-Principles Sheet.");
  }

  const [topic, units] = await Promise.all([
    storage.getTopicById(topicId),
    storage.getLessonUnits(topicId),
  ]);
  if (!topic) throw new Error("Topic not found");

  const toc = buildCourseToc(units);
  const deterministic = extractDeterministicFirstPrinciples(topic.title, units);
  const unitList = toc
    .slice(0, 18)
    .map((u) => `- [unitId=${u.unitId}] ${u.title}: ${u.outline || u.searchableText.slice(0, 220)}`)
    .join("\n");

  const prompt = `You are a Richard Feynman / First-Principles Polymath Distiller for SynapseJourney.
Distill the entire subject "${topic.title}" (${topic.description}) down to its ultra-stripped-down FIRST PRINCIPLES — ONLY the 4 to 6 irreducible philosophies, conservation laws, core equations, and structural invariants that, once truly understood, let a learner re-derive the rest of the field and compound their thinking forever.

COURSE UNITS:
${unitList}

Respond with ONLY a valid JSON object:
{
  "summary": "2 crisp sentences capturing the single deepest mental model of ${topic.title}.",
  "axioms": [
    {
      "id": "axiom-1",
      "title": "Short memorable name of the axiom or law",
      "principle": "1-2 irreducible sentences: the deepest truth that cannot be simplified further.",
      "governingEquation": "Optional LaTeX expression without $$ delimiters (e.g. \\\\nabla \\\\times \\\\mathbf{E} = -\\\\frac{\\\\partial \\\\mathbf{B}}{\\\\partial t}). Omit or empty string if non-mathematical.",
      "symbolGloss": "Brief plain-English meaning + units of each symbol in the equation.",
      "limitingCases": "What happens at the extremes (e.g. as x -> 0 or x -> infinity) that builds physical/structural intuition.",
      "generativeConsequences": [
        "Downstream phenomenon or engineering rule that follows directly from this principle",
        "Second consequence",
        "Third consequence"
      ],
      "boundaryConditions": [
        "Hidden assumption or regime where this principle breaks down (pointing toward deeper theory or SOTA bottlenecks)",
        "Second boundary/failure regime"
      ],
      "unitTitle": "Closest matching course unit title from the list above"
    }
  ],
  "crossDomainInvariants": [
    {
      "domain": "A distant field sharing the exact same structural principle (e.g. Thermodynamics, Control Theory, Economics, Biology)",
      "parallel": "1-2 sentences showing the concrete mathematical or causal isomorphism."
    }
  ]
}`;

  const creditMode = isTechnicalStemSubject(`${topic.title} ${topic.description}`)
    ? "technical_course"
    : "general_course";

  const aiRes = await generateByokOrPool([{ role: "user", content: prompt }], userConfig, {
    responseFormat: "json",
    temperature: 0.4,
    maxTokens: 2800,
    creditMode,
    creditDescription: `First Principles sheet: ${topic.title.slice(0, 65)}`,
  });

  const parsed = JSON.parse(stripCodeFences(aiRes.content || "{}"));
  const rawAxioms: any[] = Array.isArray(parsed.axioms) ? parsed.axioms : [];
  const axioms: FirstPrincipleAxiom[] = rawAxioms.slice(0, 8).map((a, idx) => {
    const ut = typeof a.unitTitle === "string" ? a.unitTitle.trim() : "";
    const matchedUnit = ut
      ? toc.find((u) => u.title.toLowerCase().includes(ut.toLowerCase()) || ut.toLowerCase().includes(u.title.toLowerCase()))
      : undefined;
    return {
      id: typeof a.id === "string" && a.id.trim() ? a.id.trim() : `axiom-${idx + 1}`,
      title: String(a.title || `Principle ${idx + 1}`).trim().slice(0, 120),
      principle: String(a.principle || "").trim().slice(0, 500),
      governingEquation:
        typeof a.governingEquation === "string" && a.governingEquation.trim()
          ? a.governingEquation.trim().replace(/^\$\$|\$\$$/g, "").slice(0, 320)
          : undefined,
      symbolGloss: typeof a.symbolGloss === "string" && a.symbolGloss.trim() ? a.symbolGloss.trim().slice(0, 320) : undefined,
      limitingCases: typeof a.limitingCases === "string" && a.limitingCases.trim() ? a.limitingCases.trim().slice(0, 320) : undefined,
      generativeConsequences: Array.isArray(a.generativeConsequences)
        ? a.generativeConsequences.map((s: any) => String(s).trim()).filter(Boolean).slice(0, 5)
        : [],
      boundaryConditions: Array.isArray(a.boundaryConditions)
        ? a.boundaryConditions.map((s: any) => String(s).trim()).filter(Boolean).slice(0, 4)
        : [],
      unitId: matchedUnit?.unitId,
      unitTitle: matchedUnit?.title || (ut || undefined),
    };
  });

  const sheet: FirstPrinciplesSheet = {
    summary: String(parsed.summary || deterministic.summary).trim().slice(0, 600),
    axioms: axioms.length > 0 ? axioms : deterministic.axioms,
    crossDomainInvariants: Array.isArray(parsed.crossDomainInvariants)
      ? parsed.crossDomainInvariants
          .filter((x: any) => x?.domain && x?.parallel)
          .slice(0, 4)
          .map((x: any) => ({
            domain: String(x.domain).trim().slice(0, 80),
            parallel: String(x.parallel).trim().slice(0, 360),
          }))
      : [],
    extractedEquations: deterministic.extractedEquations,
    source: "ai",
    generatedByModel: aiRes.modelUsed,
    updatedAt: new Date().toISOString(),
  };

  await db.execute(sql`
    INSERT INTO topic_knowledge_aids (topic_id, first_principles_json, updated_at)
    VALUES (${topicId}, ${JSON.stringify(sheet)}::jsonb, CURRENT_TIMESTAMP)
    ON CONFLICT (topic_id) DO UPDATE
      SET first_principles_json = ${JSON.stringify(sheet)}::jsonb,
          updated_at = CURRENT_TIMESTAMP
  `);

  return { sheet, modelUsed: aiRes.modelUsed };
}
