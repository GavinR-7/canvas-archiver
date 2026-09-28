/**
 * The service worker — the extension's background context.
 *
 * Three properties of MV3 shape everything here:
 *
 * 1. **It is terminated when idle** (~30s) and restarted on the next event.
 *    Module-level variables do not survive that, so anything worth keeping goes
 *    to `chrome.storage`. The one module-level value below is an in-flight
 *    promise used purely to collapse concurrent refreshes within a single
 *    worker lifetime; losing it is harmless.
 * 2. **It has no DOM.** No `window`, no `document`, no `localStorage`.
 * 3. **Its origin is `chrome-extension://`**, so every Canvas call is
 *    cross-origin — which is why `credentials: "include"` and `host_permissions`
 *    both matter. The auth spike confirmed this works; see
 *    `ARCHITECTURE.md § The auth spike`.
 *
 * It owns all fetching, because a popup or panel's JavaScript context is
 * destroyed the moment it closes, taking any in-flight request with it.
 */

import {
  fetchActiveCourses,
  fetchAnnouncements,
  fetchCourseContent,
  fetchUpcomingTasks,
  fetchUser,
} from "@/src/canvas/api";
import { CanvasError, SessionExpiredError } from "@/src/canvas/errors";
import { groupCoursesByTerm } from "@/src/canvas/terms";
import { fetchGradescope } from "@/src/gradescope/api";
import { mergeTasks } from "@/src/gradescope/tasks";
import { cancelJob, dismissJob, readJob, runDownloadJob } from "@/src/lib/downloads";
import { loadLayer } from "@/src/lib/overlay-store";
import { collectReviewSources } from "@/src/review/api";
import { ruleBasedExtractor } from "@/src/review/extract";
import type { RawCandidate, ReviewScan } from "@/src/review/types";
import { closeOffscreenDocument } from "@/src/lib/parse-bridge";
import {
  EMPTY_SNAPSHOT,
  type Request,
  type Snapshot,
  type SnapshotError,
} from "@/src/lib/messages";
import { getLastLooked, markLooked } from "@/src/lib/seen";
import { loadSnapshot, saveSnapshot } from "@/src/lib/storage";
import type { CourseContent } from "@/src/types/canvas";

/** Cached data older than this is refreshed when a surface opens. */
const STALE_AFTER_MS = 10 * 60 * 1000;

/** Background refresh cadence. Also the alarm's name. */
const REFRESH_ALARM = "canvas-archiver-refresh";
const REFRESH_PERIOD_MINUTES = 30;

/**
 * Collapses concurrent refreshes.
 *
 * Opening the side panel and the app together would otherwise fire two
 * identical sets of Canvas requests. Not persisted — it only needs to hold for
 * one worker lifetime.
 */
let inFlight: Promise<Snapshot> | null = null;

function describeError(error: unknown): SnapshotError {
  if (error instanceof SessionExpiredError) {
    return { kind: "session-expired", message: error.message };
  }
  if (error instanceof CanvasError) {
    return { kind: "other", message: error.message };
  }
  if (error instanceof TypeError) {
    // `fetch` rejects with TypeError for network-level failures, including a
    // redirect to a host this extension has no permission for.
    return {
      kind: "network",
      message: "Could not reach Canvas. Check your connection and that you're signed in.",
    };
  }
  return { kind: "other", message: String(error) };
}

/**
 * Fetch everything and cache it.
 *
 * Course *content* is fetched only for the current term. Pulling modules for
 * every course Canvas still calls active would mean dozens of requests for
 * material from years ago, and the current-term filter already decides which
 * courses anyone will look at.
 */
async function refresh(): Promise<Snapshot> {
  const previous = await loadSnapshot();

  try {
    const [user, allCourses] = await Promise.all([fetchUser(), fetchActiveCourses()]);
    const { current } = groupCoursesByTerm(allCourses, new Date());

    // Tasks need the full course list to label themselves; content and
    // announcements only concern the current term.
    const [tasks, announcements] = await Promise.all([
      fetchUpcomingTasks(allCourses),
      fetchAnnouncements(current),
    ]);

    const content: Record<string, CourseContent> = {};
    // Sequential on purpose. Each course is several requests, and the polite
    // thing on a shared university service is not to open twenty at once.
    for (const course of current) {
      try {
        // The previous content is passed in so page bodies already parsed are not
        // fetched again; see `attachEmbeddedFiles`.
        content[String(course.id)] = await fetchCourseContent(
          course.id,
          previous.content[String(course.id)],
        );
      } catch (error) {
        // One unreadable course must not cost the other three.
        console.warn("[canvas-archiver] content failed for", course.id, error);
      }
    }

    /*
     * Gradescope, after Canvas.
     *
     * Sequenced rather than parallel for a reason beyond politeness: the course
     * mapping needs the Canvas course list to match against. It is also the
     * failure-tolerant half — `fetchGradescope` reports its own state instead of
     * throwing, so a dead Gradescope session cannot take a good Canvas refresh
     * down with it.
     *
     * The personal layer is read here because it holds the manual course-mapping
     * overrides. The worker has no React, but `chrome.storage.local` is the same
     * storage from every context.
     */
    const layer = await loadLayer();
    const gradescope = await fetchGradescope(current, layer, new Date());

    /*
     * The "Needs review" scan.
     *
     * Hidden courses are excluded here rather than filtered out later: reading the
     * prose of a course the user has chosen not to see is work done to produce
     * proposals that would be discarded.
     *
     * Failure is contained the same way Gradescope's is. Nothing here is load-bearing
     * enough to cost someone their Canvas refresh.
     */
    const visible = current.filter(
      (course) => layer.entities[`course:${course.id}`]?.hidden !== true,
    );

    let reviewCandidates: RawCandidate[] = previous.reviewCandidates;
    let reviewScan: ReviewScan | null = previous.reviewScan;

    try {
      const { sources, failed } = await collectReviewSources(visible);
      reviewCandidates = ruleBasedExtractor.extract(sources, { now: new Date() });
      reviewScan = {
        sourcesRead: sources.length,
        failed,
        candidates: reviewCandidates.length,
        scannedAt: new Date().toISOString(),
        extractor: ruleBasedExtractor.name,
      };
    } catch (error) {
      console.warn("[canvas-archiver] review scan failed", error);
    }

    const snapshot: Snapshot = {
      user,
      allCourses,
      tasks: mergeTasks(tasks, gradescope.tasks),
      content,
      announcements,
      lastLookedAt: await getLastLooked(),
      fetchedAt: new Date().toISOString(),
      error: null,
      gradescope: gradescope.report,
      reviewCandidates,
      reviewScan,
    };
    await saveSnapshot(snapshot);
    return snapshot;
  } catch (error) {
    console.warn("[canvas-archiver] refresh failed", error);
    // Keep whatever was cached and attach the error, so the UI can show stale
    // data with a warning rather than going blank.
    const failed: Snapshot = { ...previous, error: describeError(error) };
    await saveSnapshot(failed);
    return failed;
  } finally {
    // The offscreen parser is created on demand and is not worth keeping alive
    // between refreshes half an hour apart — the worker that owns it will have
    // been killed long before then anyway.
    await closeOffscreenDocument();
  }
}

/** Refresh, collapsing concurrent callers onto one set of requests. */
function refreshOnce(): Promise<Snapshot> {
  inFlight ??= refresh().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** Cached data if it is fresh enough, otherwise a refresh. */
async function getSnapshot(): Promise<Snapshot> {
  const cached = await loadSnapshot();

  if (cached.fetchedAt && !cached.error) {
    const age = Date.now() - new Date(cached.fetchedAt).getTime();
    if (age < STALE_AFTER_MS) {
      // `lastLookedAt` changes without a refetch, so it is read fresh.
      return { ...cached, lastLookedAt: await getLastLooked() };
    }
  }

  return refreshOnce();
}

export default defineBackground(() => {
  /**
   * Clicking the toolbar icon opens the side panel rather than a popup.
   *
   * This is the entire reason the `sidePanel` permission is requested. Without
   * it the action can only show a popup, which is destroyed on every blur — no
   * use for a panel meant to stay open beside Canvas.
   */
  chrome.sidePanel
    ?.setPanelBehavior({ openPanelOnActionClick: true })
    .catch((error: unknown) => console.warn("[canvas-archiver] side panel", error));

  /**
   * Background refresh.
   *
   * `chrome.alarms`, not `setTimeout`: a timer dies with the service worker,
   * which is killed after ~30 seconds idle, so a `setTimeout` of 30 minutes
   * would never fire. Alarms are owned by the browser and survive that, waking
   * the worker when they come due.
   */
  chrome.runtime.onInstalled.addListener(() => {
    void chrome.alarms.create(REFRESH_ALARM, {
      periodInMinutes: REFRESH_PERIOD_MINUTES,
      delayInMinutes: 1,
    });
  });
  chrome.runtime.onStartup.addListener(() => {
    void chrome.alarms.create(REFRESH_ALARM, {
      periodInMinutes: REFRESH_PERIOD_MINUTES,
    });
  });
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === REFRESH_ALARM) void refreshOnce();
  });

  /**
   * The message bus.
   *
   * `return true` keeps the channel open for the async `sendResponse`. Omitting
   * it is the single most common MV3 bug, and it fails *silently* — the sender's
   * promise resolves to `undefined` with no error in either console.
   */
  chrome.runtime.onMessage.addListener((message: Request, _sender, sendResponse) => {
    const handle = async (): Promise<unknown> => {
      switch (message?.type) {
        case "GET_SNAPSHOT":
          return getSnapshot();
        case "REFRESH":
          return refreshOnce();
        case "MARK_LOOKED":
          await markLooked();
          return { ok: true };
        case "GET_DOWNLOAD_JOB":
          return readJob();
        case "CANCEL_DOWNLOAD":
          await cancelJob();
          return { ok: true };
        case "DISMISS_DOWNLOAD":
          await dismissJob();
          return { ok: true };
        case "START_DOWNLOAD":
          return runDownloadJob(
            message.label,
            { term: message.term, course: message.course },
            message.items,
            { force: message.force },
          );
        default:
          return undefined;
      }
    };

    if (!message?.type) return false;

    handle()
      .then(sendResponse)
      .catch((error: unknown) => {
        // A handler must always reply. A silent failure here would hang the UI.
        console.warn("[canvas-archiver] handler failed", message.type, error);
        sendResponse(
          message.type === "GET_SNAPSHOT" || message.type === "REFRESH"
            ? { ...EMPTY_SNAPSHOT, error: describeError(error) }
            : null,
        );
      });

    return true;
  });
});
