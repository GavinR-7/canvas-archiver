/**
 * The message protocol between extension surfaces.
 *
 * MV3 contexts — side panel, app tab, service worker — are isolated and cannot
 * call each other's functions. They exchange messages over `chrome.runtime`,
 * and those messages are **structured-cloned**, so only plain data crosses: no
 * functions, no class instances, no `Response` objects, no `Error`s.
 *
 * Requests and their replies are paired by a mapped type, so a surface that
 * asks for a download job cannot accidentally treat the answer as a snapshot.
 */

import type { DownloadJob, DownloadRequestItem } from "./downloads";
import type { GradescopeReport } from "@/src/gradescope/api";
import type { RawCandidate, ReviewScan } from "@/src/review/types";
import type { Announcement, CanvasUser, Course, CourseContent, Task } from "@/src/types/canvas";

export type SnapshotErrorKind = "session-expired" | "network" | "other";

export interface SnapshotError {
  kind: SnapshotErrorKind;
  message: string;
}

/**
 * Everything the UI needs, in one object.
 *
 * A single snapshot rather than several endpoints keeps rendering atomic: there
 * is no state where courses have loaded but tasks have not.
 *
 * `error` is a field rather than a thrown exception because an error must
 * survive the structured clone — a thrown `Error` crossing `sendMessage` arrives
 * as `undefined`. Carrying it as data also allows the useful case of showing
 * stale cached content *with* a warning instead of going blank.
 */
export interface Snapshot {
  user: CanvasUser | null;
  /**
   * Every course Canvas reports, unfiltered — including terms that ended years
   * ago, which Canvas still calls `active`.
   *
   * Named `allCourses` rather than `courses` on purpose. Views must read it
   * through `useCourseGroups`, which applies the current-term filter; a field
   * called `courses` invited rendering it directly, and that is exactly the bug
   * that shipped once already. The awkward name is the guardrail.
   */
  allCourses: Course[];
  tasks: Task[];
  /** Module/file structure per current course, keyed by course id as a string. */
  content: Record<string, CourseContent>;
  announcements: Announcement[];
  /** When the app was last opened, which is what "new since" compares against. */
  lastLookedAt: string | null;
  /** When this data was fetched from Canvas. ISO 8601 UTC. */
  fetchedAt: string | null;
  error: SnapshotError | null;
  /**
   * How the Gradescope read went, always present.
   *
   * A field rather than an absence, because the states must be distinguishable:
   * `"signed-out"` has to produce a banner, and `"connected"` with no tasks is a
   * genuinely clear fortnight. If those two collapsed into "no Gradescope tasks"
   * the integration would fail exactly the way it exists to prevent — silently.
   */
  gradescope: GradescopeReport | null;
  /**
   * Dates found in prose, before they are compared against what is tracked.
   *
   * Raw on purpose. Classification depends on the live task list — which changes when
   * the user adds an exam by hand, without a word of the prose changing — so it happens
   * in the UI rather than being frozen into the snapshot here.
   */
  reviewCandidates: RawCandidate[];
  reviewScan: ReviewScan | null;
}

export const EMPTY_SNAPSHOT: Snapshot = {
  user: null,
  allCourses: [],
  tasks: [],
  content: {},
  announcements: [],
  lastLookedAt: null,
  fetchedAt: null,
  error: null,
  gradescope: null,
  reviewCandidates: [],
  reviewScan: null,
};

/** Everything a surface can ask the service worker to do. */
export type Request =
  /** Cached data if fresh, otherwise a fetch. */
  | { type: "GET_SNAPSHOT" }
  /** Re-fetch from Canvas regardless of cache. */
  | { type: "REFRESH" }
  /** Record that the user has seen what is new. Sent when the app opens. */
  | { type: "MARK_LOOKED" }
  | {
      type: "START_DOWNLOAD";
      label: string;
      term: string;
      course: string;
      /**
       * Each item carries its own folder, which is what lets one job write into
       * several module directories. A single job-wide folder made a structured
       * course download impossible to express.
       */
      items: DownloadRequestItem[];
      /** Re-download even what the record says is already on disk. */
      force?: boolean;
    }
  | { type: "GET_DOWNLOAD_JOB" }
  | { type: "CANCEL_DOWNLOAD" }
  /** Clear a finished job record. Cancel stops work; dismiss clears a result. */
  | { type: "DISMISS_DOWNLOAD" };

/** The reply type for each request. */
export type ReplyFor<T extends Request> = T extends
  | { type: "GET_SNAPSHOT" }
  | { type: "REFRESH" }
  ? Snapshot
  : T extends { type: "GET_DOWNLOAD_JOB" } | { type: "START_DOWNLOAD" }
    ? DownloadJob | null
    : T extends
        | { type: "MARK_LOOKED" }
        | { type: "CANCEL_DOWNLOAD" }
        | { type: "DISMISS_DOWNLOAD" }
      ? { ok: true }
      : never;

/** Typed wrapper around `chrome.runtime.sendMessage`. */
export async function sendMessage<T extends Request>(request: T): Promise<ReplyFor<T>> {
  const reply = (await chrome.runtime.sendMessage(request)) as ReplyFor<T> | undefined;

  // A listener that forgets `return true` resolves to undefined rather than
  // erroring, so this guard turns the most common MV3 bug into a real message.
  if (reply === undefined) {
    throw new Error(
      "The extension's background worker did not reply. Try reloading the extension.",
    );
  }
  return reply;
}
