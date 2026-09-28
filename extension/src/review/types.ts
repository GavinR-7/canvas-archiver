/**
 * "Needs review" — dates found in prose, offered for confirmation.
 *
 * ## Why nothing here becomes a task on its own
 *
 * Every date in this pipeline is a **guess about English**. A professor writes "we'll
 * push HW4 to next Wednesday" in an announcement, and no amount of rule-writing makes
 * that as reliable as a `due_at` field. A guess presented as a deadline is worse than
 * no deadline: the student stops checking, and the one time the parse was wrong they
 * miss something. So a candidate is a *proposal* with its evidence attached, and a
 * human confirms it. The review step is the design, not a safety net bolted on.
 *
 * ## The interface exists so an AI extractor can replace this one
 *
 * `Extractor` takes plain text and returns candidates. The rule-based implementation
 * in `extract.ts` is one of possibly several: a model-backed extractor would satisfy
 * the same interface, and could run alongside rather than instead — candidates carry
 * `extractor` so two sources of proposal can be told apart, compared, or merged.
 *
 * Everything the model would need is already in `ExtractorSource`, and everything the
 * UI needs is in `RawCandidate`. Classification against existing tasks is *not* the
 * extractor's job (see `classify.ts`), because it depends on live state that changes
 * without the text changing.
 */

import type { IsoTimestamp } from "@/src/types/canvas";
import type { ManualTaskKind } from "@/src/types/overlay";

/** Where a piece of prose came from. */
export type SourceKind = "announcement" | "syllabus" | "page";

export interface ExtractorSource {
  kind: SourceKind;
  courseId: number;
  /** The announcement or page title. Shown to the user as provenance. */
  title: string;
  /** Canvas URL of the announcement or page. */
  url: string;
  /**
   * When it was posted — the reference for relative dates.
   *
   * Load-bearing. "Next Wednesday" in an announcement from three weeks ago is not
   * next Wednesday, and resolving against *today* would move every relative date in
   * the archive forward every day it went unread.
   */
  publishedAt: IsoTimestamp | null;
  /** Plain text, with block boundaries already turned into newlines. */
  text: string;
}

/** The fields a candidate proposes, all editable before confirmation. */
export interface SuggestedTask {
  title: string;
  kind: ManualTaskKind;
  /** ISO UTC. Null when a date was found but no time — the user fills it in. */
  dueAt: IsoTimestamp | null;
  /** True when the text actually stated a time, rather than one being assumed. */
  hasTime: boolean;
  location: string | null;
  notes: string | null;
}

/**
 * One proposal, before it is compared against what is already tracked.
 *
 * `subject` is the canonical reference this sentence is about — `"Homework 4"` for
 * both "HW4" and "homework 4" — and is what makes a change to an existing task
 * recognisable. Null when the sentence names no recognisable piece of work, which is
 * the normal case for an exam announcement.
 */
export interface RawCandidate {
  /**
   * Stable across refreshes, so a dismissal sticks.
   *
   * Built from the course, the source URL, the sentence and the resolved day — not
   * from the time, so a re-parse that corrects a time does not resurrect something
   * the user has already dismissed.
   */
  id: string;
  courseId: number;
  suggested: SuggestedTask;
  /** Canonical name of the work referred to, e.g. `"Homework 4"`. */
  subject: string | null;
  /** The sentence this came from, verbatim. The evidence. */
  sentence: string;
  /** Character range of the date text inside `sentence`, for highlighting. */
  dateRange: { start: number; end: number };
  source: {
    kind: SourceKind;
    title: string;
    url: string;
    publishedAt: IsoTimestamp | null;
  };
  /** Which extractor produced this. */
  extractor: string;
}

export interface ExtractorContext {
  /** Fallback reference date for a source with no publication date. */
  now: Date;
}

export interface Extractor {
  readonly name: string;
  extract(sources: ExtractorSource[], context: ExtractorContext): RawCandidate[];
}

/**
 * What the scan found, for reporting.
 *
 * Counts are surfaced in Settings rather than kept for debugging. A scanner that
 * reads prose will be wrong sometimes, and the only way to know how often is to
 * know how much it proposed.
 */
export interface ReviewScan {
  sourcesRead: number;
  /** Sources that could not be read, by title. */
  failed: string[];
  candidates: number;
  scannedAt: IsoTimestamp;
  extractor: string;
}
