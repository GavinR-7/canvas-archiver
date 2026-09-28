/**
 * Matching Gradescope courses to Canvas courses.
 *
 * ## Match on the code, never the name
 *
 * The spike showed why. Gradescope names, as they actually appear:
 *
 * ```
 * CS 3700 COMBINED Foundations of AI Reasoning and Decision-Making (2026FA)
 * Introductory Microeconomics Fall 2025
 * Intro Computing: Design and Development
 * ```
 *
 * No consistent shape, no reliable term, and no substring a Canvas name would
 * share. The shortnames are the usable key, once normalised for three variations
 * that all appear in one real account:
 *
 * | Gradescope shortname   | Candidates              |
 * | ---------------------- | ----------------------- |
 * | `ECE3140/CS3420`       | `ECE3140`, `CS3420`     |
 * | `CS 2110 / ENGRD 2110` | `CS2110`, `ENGRD2110`   |
 * | `Econ 1110-001`        | `ECON1110`              |
 *
 * Cross-listings make this a **set intersection**, not a string comparison: the
 * Gradescope side offers several codes and the Canvas side offers its own, and a
 * match is any overlap.
 *
 * ## The term is a required second key
 *
 * `MATH2940` recurs; a student can retake a course, and an old Gradescope course
 * outlives the Canvas one. Term is taken from the heading above the card, and
 * when that is missing it is recovered from the course *name*, which usually
 * embeds it (`(2026FA)`, `Fall 2025`). Recovery matters because a Gradescope
 * markup change that loses the heading would otherwise silently drop the second
 * key and start matching across years.
 *
 * ## A manual override always wins
 *
 * No derivation fixes a course that exists on one side only, or an instructor
 * who names the Gradescope course something unrecognisable. The override lives in
 * the personal layer on `course:<canvasId>`, and its three states are meaningful:
 * absent means "match automatically", an id means "use this one", and explicit
 * `null` means "this course has no Gradescope counterpart" — which is how a wrong
 * automatic match is silenced without inventing a second flag.
 */

import type { Course } from "@/src/types/canvas";
import { entityKey, personalisationFor, type PersonalLayer } from "@/src/types/overlay";
import type { GradescopeCourse } from "./parse";

/**
 * Course codes a string offers, upper-cased and stripped of spaces.
 *
 * Found by pattern rather than by splitting, which handles every real variation at
 * once: `"CS 2110 / ENGRD 2110"` and `"ECE3140/CS3420"` both yield two codes, and a
 * section suffix simply falls outside the match (`Econ 1110-001` → `ECON1110`).
 *
 * Two exclusions, both load-bearing:
 *
 * - **A term is not a course code.** `"Introductory Microeconomics Fall 2025"`
 *   offers `FALL 2025`, which has the exact shape of a course code — letters then
 *   four digits — and would be matched as one. Season words are refused by name.
 * - **A single letter is not a department.** `"Chem2090 F2024"` must yield
 *   `CHEM2090` and not `F2024`, so at least two letters are required.
 */
const CODE_PATTERN = /\b([A-Z]{2,6})\s?(\d{3,4})\b/g;

/** Words that look like a course code but are a term. */
const SEASON_WORDS = new Set(["FALL", "SPRING", "SUMMER", "WINTER", "FA", "SP", "SU", "WI"]);

export function candidateCodes(raw: string): string[] {
  const out: string[] = [];

  for (const match of raw.toUpperCase().matchAll(CODE_PATTERN)) {
    const [, letters, digits] = match;
    if (SEASON_WORDS.has(letters!)) continue;
    out.push(`${letters}${digits}`);
  }

  return [...new Set(out)];
}

/**
 * A comparable term key, e.g. `"2026FA"`.
 *
 * Accepts the several spellings both systems produce — `"Fall 2026"`,
 * `"2026FA"`, `"FA26"` — and returns the empty string when there is nothing to
 * compare, which callers treat as "unknown", never as a match.
 */
/*
 * Season patterns, in order.
 *
 * Written out rather than assembled from a `\b`-delimited alternation, because the
 * three real spellings each break word boundaries in a different place: `FA25` has
 * no boundary between the season and the year, `2026FA` has none before the season,
 * and `Fall 2026` has both. An earlier version used `\bFA\b` and silently failed
 * on `FA25` — the same class of bug as the `FA25` term-parsing failure in the CLI.
 */
const SEASON_PATTERNS: [RegExp, string][] = [
  [/\bFALL\b/, "FA"], [/\bSPRING\b/, "SP"], [/\bSUMMER\b/, "SU"], [/\bWINTER\b/, "WI"],
  // `FA25`
  [/\bFA\d{2}\b/, "FA"], [/\bSP\d{2}\b/, "SP"], [/\bSU\d{2}\b/, "SU"], [/\bWI\d{2}\b/, "WI"],
  // `2026FA`
  [/\d{4}FA\b/, "FA"], [/\d{4}SP\b/, "SP"], [/\d{4}SU\b/, "SU"], [/\d{4}WI\b/, "WI"],
  // `FA 2026`
  [/\bFA\b/, "FA"], [/\bSP\b/, "SP"], [/\bSU\b/, "SU"], [/\bWI\b/, "WI"],
];

export function termKey(raw: string): string {
  const value = raw.toUpperCase();

  const season = SEASON_PATTERNS.find(([pattern]) => pattern.test(value))?.[1] ?? "";

  const fullYear = /(19|20)\d{2}/.exec(value)?.[0];
  // `FA25` — a two-digit year attached to the season.
  const shortYear = /\b(?:FA|SP|SU|WI)(\d{2})\b/.exec(value)?.[1];

  const year = fullYear ?? (shortYear ? `20${shortYear}` : "");
  if (!season || !year) return "";
  return `${year}${season}`;
}

/** The term of a Gradescope course: its heading, else recovered from its name. */
export function gradescopeTermKey(course: GradescopeCourse): string {
  return termKey(course.term) || termKey(course.name);
}

export interface CourseMatch {
  canvasCourseId: number;
  gradescopeCourseId: string;
  /** How the pair was arrived at, which the UI states rather than implies. */
  basis: "manual" | "code-and-term" | "code-only";
}

/**
 * Pair Canvas courses with Gradescope ones.
 *
 * Overrides first, then code + term, then code alone. The last tier exists
 * because a term can be unreadable on either side, and a code match with no
 * contradicting term is still far better than nothing — but it is reported as
 * `code-only` so the UI can say so and offer the override.
 *
 * A Gradescope course is used at most once: two Canvas courses cannot both claim
 * it, which would double every assignment in Today.
 */
export function matchCourses(
  canvasCourses: Course[],
  gradescopeCourses: GradescopeCourse[],
  layer: PersonalLayer,
): CourseMatch[] {
  const matches: CourseMatch[] = [];
  const claimed = new Set<string>();
  const byId = new Map(gradescopeCourses.map((course) => [course.id, course]));

  const pending: Course[] = [];

  for (const course of canvasCourses) {
    const override = personalisationFor(layer, entityKey.course(course.id)).gradescopeCourseId;

    if (override === null) continue; // Explicitly "no Gradescope course".
    if (override !== undefined) {
      // An override is honoured even if that course is no longer in the list:
      // the user said so, and silently falling back to a guess would be worse.
      if (byId.has(override)) {
        matches.push({
          canvasCourseId: course.id,
          gradescopeCourseId: override,
          basis: "manual",
        });
        claimed.add(override);
      }
      continue;
    }

    pending.push(course);
  }

  // Two passes over the remainder, so a term-confirmed match always wins a
  // contested Gradescope course over a code-only one.
  for (const requireTerm of [true, false]) {
    for (const course of pending) {
      if (matches.some((m) => m.canvasCourseId === course.id)) continue;

      const canvasCodes = candidateCodes(course.courseCode || course.name);
      if (canvasCodes.length === 0) continue;
      const canvasTerm = termKey(course.term.code) || termKey(course.term.name ?? "");

      const found = gradescopeCourses.find((candidate) => {
        if (claimed.has(candidate.id)) return false;
        if (!candidateCodes(candidate.shortname).some((code) => canvasCodes.includes(code))) {
          return false;
        }
        const candidateTerm = gradescopeTermKey(candidate);
        if (requireTerm) return canvasTerm !== "" && candidateTerm === canvasTerm;
        // Without the term requirement, a *contradicting* term still disqualifies.
        return candidateTerm === "" || canvasTerm === "" || candidateTerm === canvasTerm;
      });

      if (found) {
        matches.push({
          canvasCourseId: course.id,
          gradescopeCourseId: found.id,
          basis: requireTerm ? "code-and-term" : "code-only",
        });
        claimed.add(found.id);
      }
    }
  }

  return matches;
}
