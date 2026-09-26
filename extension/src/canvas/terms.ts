/**
 * Short term codes (`FA25`, `SP26`) from Canvas term data.
 *
 * Direct port of `cli/src/canvas_archiver/terms.py`. Canvas institutions spell
 * one term several ways — `"Fall 2025"`, `"2025FA"`, `"FA25"`, and the
 * catch-all `"Default Term"` — and all of them must collapse to one code.
 *
 * Resolution order: parse the name, then fall back to the month of `startAt`,
 * then `NOTERM`. Pure logic, no I/O.
 */

import type { IsoTimestamp, Term } from "@/src/types/canvas";

export const UNKNOWN_TERM = "NOTERM";

const SEASONS: Record<string, string> = {
  fall: "FA",
  autumn: "FA",
  fa: "FA",
  spring: "SP",
  sp: "SP",
  summer: "SU",
  su: "SU",
  winter: "WI",
  wi: "WI",
  january: "WI",
  jan: "WI",
};

/**
 * Month to season, following Cornell's calendar: January is the winter
 * session, February–May spring, June–July summer, August–December fall.
 */
const MONTH_TO_SEASON: Record<number, string> = {
  1: "WI", 2: "SP", 3: "SP", 4: "SP", 5: "SP", 6: "SU",
  7: "SU", 8: "FA", 9: "FA", 10: "FA", 11: "FA", 12: "FA",
};

// Longest-first, so "fall" is tried before "fa".
const ALTERNATION = Object.keys(SEASONS)
  .sort((a, b) => b.length - a.length)
  .join("|");

// "Fall 2025", "Fall '25", "FA25". No boundary after the season group:
// "FA25" has none between "A" and "2".
const NAME_THEN_YEAR = new RegExp(`\\b(${ALTERNATION})[\\s\\-_/]*'?(\\d{2,4})\\b`, "i");
// "2025FA", "2025 Fall", "26-SP"
const YEAR_THEN_NAME = new RegExp(`\\b(\\d{2,4})[\\s\\-_/]*(${ALTERNATION})\\b`, "i");

const twoDigitYear = (raw: string) => raw.trim().slice(-2).padStart(2, "0");

/** Extract a term code from a Canvas term name, or `null` if unparseable. */
export function termCodeFromName(name: string | null | undefined): string | null {
  if (!name) return null;

  const forward = NAME_THEN_YEAR.exec(name);
  if (forward?.[1] && forward[2]) {
    return `${SEASONS[forward[1].toLowerCase()]}${twoDigitYear(forward[2])}`;
  }

  const backward = YEAR_THEN_NAME.exec(name);
  if (backward?.[1] && backward[2]) {
    return `${SEASONS[backward[2].toLowerCase()]}${twoDigitYear(backward[1])}`;
  }

  return null;
}

/** Derive a term code from a term start date, or `null` if unusable. */
export function termCodeFromDate(startAt: IsoTimestamp | null | undefined): string | null {
  if (!startAt?.trim()) return null;

  const parsed = new Date(startAt);
  if (Number.isNaN(parsed.getTime())) return null;

  // getUTCMonth is 0-based; Canvas timestamps are UTC.
  const season = MONTH_TO_SEASON[parsed.getUTCMonth() + 1];
  if (!season) return null;

  return `${season}${String(parsed.getUTCFullYear() % 100).padStart(2, "0")}`;
}

/** Resolve Canvas term data to a `Term` whose `code` is always usable. */
export function resolveTerm(raw: {
  id?: number | null;
  name?: string | null;
  start_at?: string | null;
  end_at?: string | null;
} | null | undefined): Term {
  const name = raw?.name ?? null;
  const startAt = raw?.start_at ?? null;

  return {
    id: raw?.id ?? null,
    name,
    startAt,
    endAt: raw?.end_at ?? null,
    code: termCodeFromName(name) ?? termCodeFromDate(startAt) ?? UNKNOWN_TERM,
  };
}

/**
 * Chronological sort key, oldest first. `NOTERM` sorts last.
 *
 * Within a year, seasons run winter → spring → summer → fall, matching how an
 * academic year actually goes.
 */
export function termSortKey(code: string): number {
  const order: Record<string, number> = { WI: 0, SP: 1, SU: 2, FA: 3 };
  const match = /^([A-Z]{2})(\d{2})$/.exec(code);
  if (!match?.[1] || !match[2]) return Number.MAX_SAFE_INTEGER;
  return Number(match[2]) * 10 + (order[match[1]] ?? 9);
}

// --------------------------------------------------------------------------
// Which term is a course in, relative to now?
// --------------------------------------------------------------------------

/**
 * The term code for the current date, e.g. `"FA26"` in late September 2026.
 *
 * Uses *local* month and year, unlike {@link termCodeFromDate}, which reads UTC
 * because it parses Canvas's UTC term timestamps. The two only disagree within
 * a few hours of a month boundary, but "what term is it for me right now" is a
 * local question.
 */
export function currentTermCode(now: Date): string {
  const season = MONTH_TO_SEASON[now.getMonth() + 1];
  if (!season) return UNKNOWN_TERM;
  return `${season}${String(now.getFullYear() % 100).padStart(2, "0")}`;
}

/** Where a course's term sits relative to now. */
export type TermPosition = "current" | "past" | "future" | "unknown";

/** A parsed timestamp, or `null` if absent or unparseable. */
function timeOf(value: IsoTimestamp | null): number | null {
  if (!value) return null;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? null : parsed;
}

/**
 * Classify one term relative to `now`.
 *
 * **Dates first, name second.** This ordering is the important part. An earlier
 * version keyed entirely off the parsed term *code*, which is derived from a
 * free-text name that each institution writes differently — so the whole filter
 * rested on a regex matching strings that had never been observed. Canvas
 * supplies `start_at` and `end_at` on the term object, and those are structured
 * data rather than prose.
 *
 * Order:
 *
 * 1. `end_at` in the past → **past**. The strongest available signal, and the
 *    one that retires a 2018 orientation module regardless of how its term is
 *    spelled.
 * 2. `start_at` in the future → **future**.
 * 3. Both dates present and bracketing now → **current**.
 * 4. No usable dates → fall back to comparing the derived code against
 *    {@link currentTermCode}: equal is current, otherwise older/newer decides
 *    past or future.
 * 5. No dates *and* no parseable code → **unknown**. Not guessed at.
 */
export function classifyTerm(term: Term, now: Date): TermPosition {
  const at = now.getTime();
  const start = timeOf(term.startAt);
  const end = timeOf(term.endAt);

  if (end !== null && end < at) return "past";
  if (start !== null && start > at) return "future";
  if (start !== null && end !== null) return "current";

  // One date, or none. A term that started and has no end is still running.
  if (start !== null && end === null) return "current";

  if (term.code === UNKNOWN_TERM) return "unknown";

  const wanted = currentTermCode(now);
  if (term.code === wanted) return "current";
  return termSortKey(term.code) < termSortKey(wanted) ? "past" : "future";
}

export interface CourseGroups<T> {
  /** Courses in the term that is running now. */
  current: T[];
  /** Everything else, newest term first. */
  other: T[];
  /**
   * How `current` was decided, for display and for diagnosing a wrong answer.
   *
   * `"term-dates"` and `"term-code"` mean the classification was confident.
   * `"fallback-newest"` means nothing classified as current and the newest term
   * present was promoted — which is right during a between-terms break, and is
   * also the signal to look at when the filter picks the wrong set.
   */
  basis: "term-dates" | "term-code" | "fallback-newest" | "empty";
}

/**
 * Split courses into the current term and everything else.
 *
 * Canvas reports old enrolments as `active` indefinitely — a 2018 orientation
 * module never stops being "active" — so enrolment state is not a usable
 * default for a course list. Term is.
 *
 * When nothing classifies as current, the newest term present is promoted
 * rather than returning an empty list. Two reasons: between terms the calendar
 * says summer while the only enrolments are for the coming autumn, and a
 * failure to classify should degrade to "shows something, labelled oddly"
 * rather than "shows nothing, looks broken".
 */
export function groupCoursesByTerm<T extends { term: Term }>(
  courses: T[],
  now: Date,
): CourseGroups<T> {
  if (courses.length === 0) return { current: [], other: [], basis: "empty" };

  const positions = new Map<T, TermPosition>(
    courses.map((course) => [course, classifyTerm(course.term, now)]),
  );

  const newestFirst = (a: T, b: T) =>
    termSortKey(b.term.code) - termSortKey(a.term.code);

  let current = courses.filter((c) => positions.get(c) === "current");
  let basis: CourseGroups<T>["basis"] = current.some((c) => c.term.startAt || c.term.endAt)
    ? "term-dates"
    : "term-code";

  if (current.length === 0) {
    // Promote the newest term present, preferring one we could name at all.
    const ranked = [...courses].sort(newestFirst);
    const best = ranked.find((c) => c.term.code !== UNKNOWN_TERM) ?? ranked[0];
    const target = best?.term.code;
    current = courses.filter((c) => c.term.code === target);
    basis = "fallback-newest";
  }

  const currentSet = new Set(current);
  return {
    current: [...current],
    other: courses.filter((c) => !currentSet.has(c)).sort(newestFirst),
    basis,
  };
}
