/**
 * Canonical URL nomenclature for SynapseJourney courses, lesson units, and pathways.
 *
 * Shared across client routing, in-app navigation, Share buttons, server SPA allowlist,
 * and MCP tool outputs so every deep link and browser history entry uses one consistent format:
 *
 *   Course outline:  /course/:id-:slug          (also accepts /course/:id)
 *   Lesson unit:     /course/:id-:slug/unit/:unitId
 *   Legacy alias:    /rabbit-hole?topic=:id(&unit=:unitId)  -> redirected in-place to canonical URL
 */

export function slugifyCourseTitle(title?: string | null, maxLen = 48): string {
  if (!title) return "";
  const raw = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!raw) return "";
  if (raw.length <= maxLen) return raw;
  const cut = raw.slice(0, maxLen);
  const lastDash = cut.lastIndexOf("-");
  return (lastDash > 16 ? cut.slice(0, lastDash) : cut).replace(/-+$/, "");
}

export function buildCourseSegment(topicId: number | string, title?: string | null): string {
  const idStr = String(topicId).trim();
  const slug = slugifyCourseTitle(title);
  return slug ? `${idStr}-${slug}` : idStr;
}

/** Extract the numeric topic ID from `"42"` or `"42-orbital-mechanics"`. */
export function parseCourseIdParam(raw?: string | null): number | null {
  if (!raw) return null;
  const match = String(raw).trim().match(/^(\d+)(?:-|$)/);
  if (!match) return null;
  const n = Number.parseInt(match[1], 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Extract the numeric unit ID from `"105"` or `"105-kepler-laws"`. */
export function parseUnitIdParam(raw?: string | null): number | null {
  if (!raw) return null;
  const match = String(raw).trim().match(/^(\d+)(?:-|$)/);
  if (!match) return null;
  const n = Number.parseInt(match[1], 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function courseUrl(topicId: number | string, title?: string | null): string {
  return `/course/${buildCourseSegment(topicId, title)}`;
}

export function unitUrl(
  topicId: number | string,
  unitId: number | string,
  topicTitle?: string | null,
): string {
  return `${courseUrl(topicId, topicTitle)}/unit/${String(unitId).trim()}`;
}

export function isCoursePath(pathname: string): boolean {
  return (
    pathname === "/rabbit-hole" ||
    pathname.startsWith("/rabbit-hole/") ||
    pathname.startsWith("/course/")
  );
}

/**
 * Stable animation/mount key for top-level route transitions.
 * Keeps the same course mounted while switching units or normalizing its slug,
 * and keeps Open Science mounted while switching sub-tabs.
 */
export function getRouteShellKey(pathname: string): string {
  const courseMatch = pathname.match(/^\/course\/([^/]+)/);
  if (courseMatch) {
    const id = parseCourseIdParam(courseMatch[1]);
    return id ? `/course/${id}` : pathname;
  }
  if (pathname === "/open-science" || pathname.startsWith("/open-science/")) {
    return "/open-science";
  }
  return pathname;
}
