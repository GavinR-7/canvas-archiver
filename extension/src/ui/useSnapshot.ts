/**
 * React bindings for the service worker.
 *
 * Both surfaces need the same data and the same loading/error handling, so it
 * lives here rather than being written twice.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import type { DownloadJob } from "@/src/lib/downloads";
import { EMPTY_SNAPSHOT, sendMessage, type Snapshot } from "@/src/lib/messages";
import { collectNewItems, type NewItem } from "@/src/lib/seen";
import { groupCoursesByTerm } from "@/src/canvas/terms";

export interface SnapshotState {
  snapshot: Snapshot;
  /** True during the very first load, when there is nothing to show yet. */
  loading: boolean;
  /** True during a refresh that has existing data to fall back on. */
  refreshing: boolean;
  refresh: () => void;
}

export function useSnapshot(): SnapshotState {
  const [snapshot, setSnapshot] = useState<Snapshot>(EMPTY_SNAPSHOT);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const run = useCallback(async (force: boolean) => {
    if (force) setRefreshing(true);
    try {
      setSnapshot(await sendMessage(force ? { type: "REFRESH" } : { type: "GET_SNAPSHOT" }));
    } catch (error) {
      setSnapshot((previous) => ({
        ...previous,
        error: { kind: "other", message: String(error) },
      }));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void run(false);
  }, [run]);

  return {
    snapshot,
    loading,
    refreshing,
    refresh: useCallback(() => void run(true), [run]),
  };
}

/**
 * What is new since the user last opened the app.
 *
 * Derived rather than stored: the cutoff is a timestamp and the data is already
 * in hand, so recomputing is cheaper than keeping a second list in sync.
 */
export function useNewItems(snapshot: Snapshot): { items: NewItem[]; isNew: (at: string | null) => boolean } {
  const { allCourses, content, announcements, lastLookedAt } = snapshot;

  return useMemo(() => {
    const current = groupCoursesByTerm(allCourses, new Date()).current;
    const cutoff = lastLookedAt ? new Date(lastLookedAt).getTime() : null;

    return {
      items: collectNewItems(current, content, announcements, lastLookedAt),
      isNew: (at: string | null) => {
        if (!at || cutoff === null) return false;
        const when = new Date(at).getTime();
        return !Number.isNaN(when) && when > cutoff;
      },
    };
  }, [allCourses, content, announcements, lastLookedAt]);
}

/**
 * The current download job, polled while it runs.
 *
 * Polling rather than a push: job state lives in `chrome.storage.local` so it
 * survives the service worker being killed mid-download, and a poll picks up
 * from the record wherever the worker happens to be. The interval stops as soon
 * as the job finishes.
 */
export function useDownloadJob(): {
  job: DownloadJob | null;
  busy: boolean;
  start: (request: Extract<Parameters<typeof sendMessage>[0], { type: "START_DOWNLOAD" }>) => void;
  cancel: () => void;
  dismiss: () => void;
} {
  const [job, setJob] = useState<DownloadJob | null>(null);

  const poll = useCallback(async () => {
    try {
      setJob(await sendMessage({ type: "GET_DOWNLOAD_JOB" }));
    } catch {
      /* The worker may be restarting; the next tick will catch it. */
    }
  }, []);

  useEffect(() => {
    void poll();
  }, [poll]);

  const running = job?.state === "running";

  useEffect(() => {
    if (!running) return;
    const interval = setInterval(() => void poll(), 700);
    return () => clearInterval(interval);
  }, [running, poll]);

  const start = useCallback(
    (request: Extract<Parameters<typeof sendMessage>[0], { type: "START_DOWNLOAD" }>) => {
      // Optimistically show the panel, then let polling take over.
      setJob({
        id: "pending", label: request.label, destination: "",
        total: request.items.length, completed: 0, skipped: 0, failures: [],
        state: "running", startedAt: new Date().toISOString(),
      });
      void sendMessage(request).then(setJob).catch(() => void poll());
      const interval = setInterval(() => void poll(), 700);
      setTimeout(() => clearInterval(interval), 10 * 60 * 1000);
    },
    [poll],
  );

  const cancel = useCallback(() => {
    void sendMessage({ type: "CANCEL_DOWNLOAD" }).then(() => void poll());
  }, [poll]);

  const dismiss = useCallback(() => {
    setJob(null);
    void sendMessage({ type: "DISMISS_DOWNLOAD" }).catch(() => {});
  }, []);

  return { job, busy: running, start, cancel, dismiss };
}
