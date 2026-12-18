import { isCoursePath } from "@shared/urls";

const RETURN_PATH_KEY = "synapse_last_non_course_path";
let lastNonCoursePath = "/";

try {
  const stored = sessionStorage.getItem(RETURN_PATH_KEY);
  if (stored && stored.startsWith("/") && !isCoursePath(stored.split("?")[0])) {
    lastNonCoursePath = stored;
  }
} catch {
  /* sessionStorage unavailable */
}

/**
 * Track the last non-course page visited in-app so clicking the Course Outline's
 * top-left Back button always returns to where the learner came from (Home, Explore,
 * 3D Map, Pathway, Profile, Saved, Open Science) without bouncing back into a unit.
 */
export function recordRouteVisit(pathname: string, search = ""): void {
  if (
    !pathname ||
    isCoursePath(pathname) ||
    pathname.startsWith("/signin") ||
    pathname.startsWith("/signup") ||
    pathname.startsWith("/reset-password")
  ) {
    return;
  }
  const full = `${pathname}${search || ""}`;
  lastNonCoursePath = full;
  try {
    sessionStorage.setItem(RETURN_PATH_KEY, full);
  } catch {
    /* ignore */
  }
}

export function getCourseReturnPath(): string {
  return lastNonCoursePath || "/";
}
