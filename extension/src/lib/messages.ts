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

import type { DownloadJob } from "./downloads";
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
      module: string | null;
      items: { fileId: number; title: string }[];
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
