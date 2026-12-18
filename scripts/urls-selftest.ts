import assert from "node:assert/strict";
import {
  slugifyCourseTitle,
  buildCourseSegment,
  parseCourseIdParam,
  parseUnitIdParam,
  courseUrl,
  unitUrl,
  isCoursePath,
  getRouteShellKey,
} from "../shared/urls";

// 1. Slug generation
assert.equal(slugifyCourseTitle("Quantum Mechanics & Linear Algebra!"), "quantum-mechanics-linear-algebra");
assert.equal(slugifyCourseTitle("Café Crème — naïve"), "cafe-creme-naive");
assert.equal(slugifyCourseTitle(""), "");
assert.equal(slugifyCourseTitle(null), "");
assert.ok(
  slugifyCourseTitle(
    "Maximize usefulness of local GPU inference paired with the Hugging Face platform and open weights",
  ).length <= 48,
);

// 2. Canonical URL builders
assert.equal(buildCourseSegment(42, "Orbital Mechanics"), "42-orbital-mechanics");
assert.equal(buildCourseSegment(42), "42");
assert.equal(courseUrl(42, "Orbital Mechanics"), "/course/42-orbital-mechanics");
assert.equal(courseUrl(42), "/course/42");
assert.equal(unitUrl(42, 108, "Orbital Mechanics"), "/course/42-orbital-mechanics/unit/108");
assert.equal(unitUrl(42, 108), "/course/42/unit/108");

// 3. Parsing course & unit params (both canonical and bare numeric)
assert.equal(parseCourseIdParam("42-orbital-mechanics"), 42);
assert.equal(parseCourseIdParam("42"), 42);
assert.equal(parseCourseIdParam("0"), null);
assert.equal(parseCourseIdParam("-5"), null);
assert.equal(parseCourseIdParam("abc-42"), null);
assert.equal(parseCourseIdParam(null), null);

assert.equal(parseUnitIdParam("108"), 108);
assert.equal(parseUnitIdParam("108-keplers-laws"), 108);
assert.equal(parseUnitIdParam("0"), null);
assert.equal(parseUnitIdParam("nope"), null);

// 4. Course path recognition (canonical + legacy alias)
assert.equal(isCoursePath("/course/42-orbital-mechanics"), true);
assert.equal(isCoursePath("/course/42-orbital-mechanics/unit/108"), true);
assert.equal(isCoursePath("/rabbit-hole"), true);
assert.equal(isCoursePath("/explore"), false);
assert.equal(isCoursePath("/"), false);

// 5. Route shell key stability (prevents RabbitHole unmount across unit switches and slug normalization)
assert.equal(getRouteShellKey("/course/42"), "/course/42");
assert.equal(getRouteShellKey("/course/42-orbital-mechanics"), "/course/42");
assert.equal(getRouteShellKey("/course/42-orbital-mechanics/unit/108"), "/course/42");
assert.equal(getRouteShellKey("/course/42-orbital-mechanics/unit/109"), "/course/42");
assert.notEqual(getRouteShellKey("/course/42-orbital-mechanics"), getRouteShellKey("/course/43-thermodynamics"));
assert.equal(getRouteShellKey("/open-science/bottlenecks"), "/open-science");
assert.equal(getRouteShellKey("/explore"), "/explore");

console.log("urls-selftest: all assertions passed.");
