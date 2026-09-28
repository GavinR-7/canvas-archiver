/**
 * Comparing a proposal against what is already tracked.
 *
 * Separate from extraction on purpose. The text does not change between refreshes but
 * the task list does — the user adds an exam by hand, Canvas publishes an assignment,
 * a Gradescope submission lands — and every one of those changes what a proposal
 * *means* without changing a word of the prose it came from. Keeping this pure and
 * reactive means confirming a task reclassifies the rest immediately, rather than at
 * the next refresh.
 *
 * Three outcomes, and the difference between them is the feature:
 *
 * | Outcome | When | What Confirm does |
 * | --- | --- | --- |
 * | `new-task` | nothing tracked matches | creates a manual task |
 * | `date-change` | a match exists, on a different date | overrides that task's due date |
 * | `already-tracked` | a match exists, same date | nothing — it is not shown |
 *
 * The third is the one the acceptance case turns on: the user had already added Prelim 1
 * by hand, and a scanner that proposed it again would be teaching them to ignore it.
 */

import { localDayKey } from "@/src/lib/time";
import { subjectOfTitle } from "./subjects";
import type { RawCandidate } from "./types";
import type { Task } from "@/src/types/canvas";

export type Classification =
  | { kind: "new-task" }
  | {
      kind: "date-change";
      taskId: string;
      taskTitle: string;
      /** The date currently shown for that task. */
      from: string | null;
      /** The date the prose proposes. */
      to: string;
    }
  | { kind: "already-tracked"; taskId: string; taskTitle: string };

export interface ReviewCandidate extends RawCandidate {
  classification: Classification;
}

/**
 * Does this task match this subject?
 *
 * Canonical subject names on both sides, so "HW4" in an announcement matches a Canvas
 * assignment called "Homework 4" and a Gradescope row called "Homework 4 — Timers".
 * Nothing looser: a title that reduces to no subject cannot be matched, which is the
 * safe failure.
 */
function findMatch(candidate: RawCandidate, tasks: Task[]): Task | null {
  if (!candidate.subject) return null;

  const matches = tasks.filter((task) => {
    if (task.courseId !== candidate.courseId) return false;
    return subjectOfTitle(task.title) === candidate.subject;
  });

  if (matches.length === 0) return null;
  if (matches.length === 1) return matches[0]!;

  /*
   * More than one task reduces to the same subject — a Canvas assignment and its
   * Gradescope twin that deduplication did not merge, say. Prefer the one whose due
   * date is closest to the proposal, because that is the one the sentence is most
   * likely about, and a manual task over a fetched one, because the user made it.
   */
  const target = candidate.suggested.dueAt
    ? new Date(candidate.suggested.dueAt).getTime()
    : null;

  return [...matches].sort((a, b) => {
    if (a.source === "manual" && b.source !== "manual") return -1;
    if (b.source === "manual" && a.source !== "manual") return 1;
    if (target === null) return 0;
    const distance = (task: Task) =>
      task.dueAt ? Math.abs(new Date(task.dueAt).getTime() - target) : Number.MAX_SAFE_INTEGER;
    return distance(a) - distance(b);
  })[0]!;
}

/**
 * Is the proposal saying the same thing the task already says?
 *
 * Compared at **day** resolution, not to the minute. An announcement saying "Prelim 1
 * is Tuesday at 7:30" and a manual entry of 7:30 PM that day are the same event; so are
 * "the 29th" and "the 29th at 7:30", where one simply knows the time and the other does
 * not. Demanding an exact timestamp would re-propose the user's own entry back at them
 * over a rounding difference.
 */
function sameDay(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  return localDayKey(a) === localDayKey(b);
}

/**
 * Classify raw candidates and drop the ones already dealt with.
 *
 * Dismissed ids never come back — that is the promise the stable id exists to keep.
 * `already-tracked` candidates are filtered out here rather than rendered in a muted
 * state, because a review list that shows things needing no review stops being read.
 */
export function classifyCandidates(
  candidates: RawCandidate[],
  tasks: Task[],
  dismissed: ReadonlySet<string>,
): ReviewCandidate[] {
  const out: ReviewCandidate[] = [];

  for (const candidate of candidates) {
    if (dismissed.has(candidate.id)) continue;

    const match = findMatch(candidate, tasks);

    if (!match) {
      out.push({ ...candidate, classification: { kind: "new-task" } });
      continue;
    }

    if (sameDay(match.dueAt, candidate.suggested.dueAt)) {
      // Already tracked, on the right day. Nothing to review.
      continue;
    }

    if (!candidate.suggested.dueAt) {
      // A matched task and no proposed date is nothing to act on either.
      continue;
    }

    out.push({
      ...candidate,
      classification: {
        kind: "date-change",
        taskId: match.id,
        taskTitle: match.title,
        from: match.dueAt,
        to: candidate.suggested.dueAt,
      },
    });
  }

  // Soonest first, so the thing that matters most is at the top.
  return out.sort((a, b) => {
    const at = a.suggested.dueAt ? new Date(a.suggested.dueAt).getTime() : Number.MAX_SAFE_INTEGER;
    const bt = b.suggested.dueAt ? new Date(b.suggested.dueAt).getTime() : Number.MAX_SAFE_INTEGER;
    return at - bt;
  });
}
