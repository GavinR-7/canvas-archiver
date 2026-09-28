/**
 * Recognising *what* a sentence is about, and where it happens.
 *
 * Two jobs, both purely textual:
 *
 * - **Subjects.** `"HW4"`, `"homework 4"` and `"Homework #4"` all canonicalise to
 *   `"Homework 4"`. That canonical form is the whole mechanism behind "is this a change
 *   to something I already have, or a new thing?" — a Canvas assignment called
 *   "Homework 4" and an announcement saying "HW4 is extended" reduce to the same
 *   string, and nothing fuzzier than that is needed or wanted.
 * - **Locations.** `"in Phillips 101"` is worth capturing because an exam's room is
 *   the second thing you need to know about it.
 */

import type { ManualTaskKind } from "@/src/types/overlay";

/**
 * Keywords that make a sentence worth looking at.
 *
 * A date alone is not a candidate — a syllabus is full of dates — and a keyword alone
 * is not either. Requiring both is what keeps "the homeworks will be a good guide" out:
 * it has the keyword and no date, so nothing is proposed.
 */
export const KEYWORD_PATTERN =
  /\b(prelim|midterm|exams?|final|quiz(?:zes)?|due|deadlines?|extend(?:ed|ing|s)?|extension|postponed?|moved?|reschedul(?:ed|ing)|projects?|homework|hw\s*#?\d|labs?|worksheets?|problem\s*set|ps\s*#?\d)\b/i;

/** Subject patterns, in priority order: the most specific naming wins. */
const SUBJECT_PATTERNS: { pattern: RegExp; label: string; kind: ManualTaskKind }[] = [
  // Exams. "Prelim 2", "Midterm 1", "Final Exam", "Exam 3", "Quiz 4".
  { pattern: /\bprelim(?:inary exam)?\s*#?\s*(\d+)?\b/i, label: "Prelim", kind: "exam" },
  { pattern: /\bmidterm(?:\s*exam)?\s*#?\s*(\d+)?\b/i, label: "Midterm", kind: "exam" },
  { pattern: /\bfinal(?:\s*exam)?\s*#?\s*(\d+)?\b/i, label: "Final Exam", kind: "exam" },
  { pattern: /\bexam\s*#?\s*(\d+)?\b/i, label: "Exam", kind: "exam" },
  { pattern: /\bquiz\s*#?\s*(\d+)?\b/i, label: "Quiz", kind: "quiz" },

  // Work. Each has a shorthand form that must reduce to the same label.
  { pattern: /\b(?:hw|homework)\s*#?\s*(\d+)\b/i, label: "Homework", kind: "assignment" },
  { pattern: /\b(?:ps|problem\s*set)\s*#?\s*(\d+)\b/i, label: "Problem Set", kind: "assignment" },
  { pattern: /\blab\s*#?\s*(\d+)\b/i, label: "Lab", kind: "assignment" },
  { pattern: /\bworksheet\s*#?\s*(\d+)\b/i, label: "Worksheet", kind: "assignment" },
  {
    pattern: /\b(?:programming\s+)?project\s*#?\s*(\d+)\b/i,
    label: "Project",
    kind: "assignment",
  },
  { pattern: /\bassignment\s*#?\s*(\d+)\b/i, label: "Assignment", kind: "assignment" },
];

export interface Subject {
  /** Canonical name, e.g. `"Homework 4"` or `"Final Exam"`. */
  name: string;
  kind: ManualTaskKind;
  /** True for exams and quizzes: a dated event rather than a submission. */
  isEvent: boolean;
}

/**
 * The subject a sentence is about, or `null`.
 *
 * The earliest match in the text wins among equally specific patterns, so "HW4 is due
 * before Prelim 1" is about Homework 4 — the thing whose date is changing — rather than
 * the exam it happens to mention.
 */
export function findSubject(text: string): Subject | null {
  let best: { index: number; subject: Subject } | null = null;

  for (const { pattern, label, kind } of SUBJECT_PATTERNS) {
    const match = pattern.exec(text);
    if (!match) continue;

    const number = match[1];
    // "Prelim" with no number is still a subject; "Homework" with no number is not,
    // because the patterns that require a digit are the ones whose bare word is too
    // common to mean anything ("the homeworks will be a good guide").
    const name = number ? `${label} ${number}` : label;

    if (best === null || match.index < best.index) {
      best = {
        index: match.index,
        subject: { name, kind, isEvent: kind === "exam" || kind === "quiz" },
      };
    }
  }

  return best?.subject ?? null;
}

/**
 * Canonical form of an existing task's title, for matching against a subject.
 *
 * Canvas calls it "Homework 4", Gradescope "Worksheet 3: Markov Decision Processes",
 * and an announcement "HW4" — all three reduce to a subject name, which is what makes
 * them comparable. Returns null when a title names nothing recognisable, in which case
 * it simply cannot be matched, which is the safe outcome.
 */
export function subjectOfTitle(title: string): string | null {
  return findSubject(title)?.name ?? null;
}

// --------------------------------------------------------------------------
// Locations
// --------------------------------------------------------------------------

/**
 * Words that look like a building but are not.
 *
 * Without this, "in Prelim 101" would be a room and "in Chapter 4" a building. The
 * pattern below is deliberately anchored on "in"/"at", and this is the second filter.
 */
const NOT_A_BUILDING =
  new RegExp(
    "^(" +
      // Course furniture.
      "prelim|midterm|exam|quiz|homework|hw|lab|worksheet|project|assignment|problem|set|" +
      "chapter|section|week|lecture|part|page|question|figure|table|unit|module|" +
      // Months and weekdays, in full and abbreviated. Without the abbreviations,
      // "Don't forget Prelim 1 on Sep 29." ends in something with the exact shape of
      // a room, and the exam acquires a location of "Sep 29".
      "january|february|march|april|may|june|july|august|september|october|november|december|" +
      "jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|" +
      "monday|tuesday|wednesday|thursday|friday|saturday|sunday|" +
      "mon|tue|tues|wed|weds|thu|thur|thurs|fri|sat|sun" +
      ")$",
    "i",
  );

const BUILDING = String.raw`(?:[A-Z][A-Za-z]{1,14}|[A-Z]{2,5})(?:\s+[A-Z][A-Za-z]{1,14})?`;
const ROOM = String.raw`[A-Z]?\d{1,4}[A-Z]?`;
const PLACE_SUFFIX = String.raw`(?:Hall|Auditorium|Center|Centre|Theatre|Theater|Library|Lab|Laboratory|Building|Arena|Field\s*House)`;

/**
 * Location patterns, in order of how much the sentence tells us.
 *
 * The first two are anchored on "in" or "at", which is strong evidence. The last two are
 * anchored on the **end of the sentence**, because a schedule row writes it as a bare
 * trailing field — `Prelim 1: Thursday, October 8, 7:30 PM, Olin 155` — with no
 * preposition anywhere.
 *
 * The end-anchored forms are only safe because of two things: capitalisation, which
 * rules out "covers chapters 3 to 7", and `NOT_A_BUILDING`, which rules out the far more
 * dangerous "Prelim 1 is on September 29" — where "September 29" has the exact shape of
 * a room.
 */
const LOCATION_PATTERNS: RegExp[] = [
  new RegExp(String.raw`\b(?:in|at)\s+(${BUILDING}\s+${PLACE_SUFFIX})\b`),
  new RegExp(String.raw`\b(?:in|at)\s+(${BUILDING})\s+(${ROOM})\b`),
  new RegExp(String.raw`(${BUILDING}\s+${PLACE_SUFFIX})\s*\.?\s*$`),
  new RegExp(String.raw`(${BUILDING})\s+(${ROOM})\s*\.?\s*$`),
];

/**
 * A room or place named in the sentence, or `null`.
 *
 * Every candidate is checked against `NOT_A_BUILDING` on both the whole building name
 * and its first word, so "in Problem Set 3" and a trailing "September 29" are refused.
 */
export function findLocation(text: string): string | null {
  for (const pattern of LOCATION_PATTERNS) {
    const match = pattern.exec(text);
    if (!match) continue;

    const building = match[1]!;
    const firstWord = building.split(/\s+/)[0]!;
    if (NOT_A_BUILDING.test(building) || NOT_A_BUILDING.test(firstWord)) continue;

    const room = match[2];
    return (room ? `${building} ${room}` : building).replace(/\s+/g, " ");
  }

  return null;
}

/**
 * Sentences describing an alternate sitting rather than the main event.
 *
 * Cornell schedules a conflict exam for students who cannot make the main one, and the
 * announcement gives both times. The alternate is *not* the deadline — it belongs in
 * notes — and it is also usually earlier in the day, so "first time mentioned" alone
 * would not reliably pick the right one.
 */
export const ALTERNATE_PATTERN =
  /\b(alternat\w*|conflict\w*|makeup|make-?up|second sitting|early sitting|if you (?:have|cannot)|unable to attend)\b/i;

/** Phrases that mark a date as the *old* one, so it is not proposed as the new one. */
export const SUPERSEDED_PATTERN =
  /\b(instead of|rather than|was (?:due|scheduled|going to be)|previously|originally|used to be|no longer)\b/i;
