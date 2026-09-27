/**
 * Downloads, via `chrome.downloads`.
 *
 * This is the concrete form of D15. File bytes never pass through extension
 * code: we ask Canvas for a live signed URL, hand that URL to the browser's own
 * download stack, and the browser writes the file. Three consequences, all
 * good:
 *
 * - **No host permission for the CDN.** Canvas file URLs redirect to signed
 *   storage on an unrelated host. `fetch` would be CORS-blocked and would need
 *   `host_permissions` widened; `chrome.downloads` follows the redirect itself.
 * - **The signed URL is short-lived and never stored.** It is fetched at the
 *   moment of use and dropped. Its query string is a bearer credential, so it
 *   does not reach storage or a log line.
 * - **Large files do not sit in memory.** A 300 MB lecture recording streams to
 *   disk without this extension buffering it.
 *
 * Job state lives in `chrome.storage.local` rather than a module variable,
 * because the MV3 service worker is killed when idle and a long download
 * outlives it. The UI polls that state; a restarted worker picks up where the
 * record left off instead of losing the job.
 */

import { fetchFileDownloadUrl } from "@/src/canvas/api";
import { safeSegment } from "./format";

const JOB_KEY = "downloads.job";

/** Concurrent downloads. Modest on purpose: this is someone's home connection. */
const CONCURRENCY = 3;

export interface DownloadFailure {
  name: string;
  reason: string;
}

export interface DownloadJob {
  id: string;
  /** What is being downloaded, e.g. `"Week 5 — Interrupts"`. */
  label: string;
  /** Where it lands, shown to the user rather than left to be discovered. */
  destination: string;
  total: number;
  completed: number;
  failures: DownloadFailure[];
  state: "running" | "done" | "cancelled";
  startedAt: string;
}

/** One file to fetch, plus where it belongs. */
export interface DownloadRequestItem {
  fileId: number;
  /** Fallback name if Canvas's metadata gives none. */
  title: string;
}

export async function readJob(): Promise<DownloadJob | null> {
  try {
    const stored = await chrome.storage.local.get(JOB_KEY);
    return (stored[JOB_KEY] as DownloadJob | undefined) ?? null;
  } catch {
    return null;
  }
}

async function writeJob(job: DownloadJob | null): Promise<void> {
  try {
    if (job) await chrome.storage.local.set({ [JOB_KEY]: job });
    else await chrome.storage.local.remove(JOB_KEY);
  } catch {
    /* Losing the progress record is survivable; the download is not affected. */
  }
}

export async function cancelJob(): Promise<void> {
  const job = await readJob();
  if (job) await writeJob({ ...job, state: "cancelled" });
}

/**
 * Forget the job record, which is what dismissing the panel does.
 *
 * Distinct from cancelling: cancel stops work in progress, dismiss clears a
 * finished result. Failures are only ever removed this way — they persist until
 * the user has acknowledged them, rather than disappearing on a timer.
 */
export async function dismissJob(): Promise<void> {
  await writeJob(null);
}

/**
 * Build a Downloads-relative path.
 *
 * `chrome.downloads` requires a relative path and rejects absolute paths or any
 * `..` segment, so every part is sanitised individually. The shape is
 * `Canvas/<term>/<course>/<module>/<file>`, which keeps a term's material
 * together without the user choosing anything.
 */
export function downloadPath(parts: {
  term: string;
  course: string;
  module?: string | null;
  filename: string;
}): string {
  const segments = [
    "Canvas",
    safeSegment(parts.term, "term"),
    safeSegment(parts.course, "course"),
    ...(parts.module ? [safeSegment(parts.module, "module")] : []),
    safeSegment(parts.filename, "file"),
  ];
  return segments.join("/");
}

/** Resolve once `downloadId` finishes, or reject with Chrome's reason. */
function awaitCompletion(downloadId: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onChanged = (delta: chrome.downloads.DownloadDelta) => {
      if (delta.id !== downloadId) return;

      if (delta.state?.current === "complete") {
        chrome.downloads.onChanged.removeListener(onChanged);
        resolve();
      } else if (delta.state?.current === "interrupted") {
        chrome.downloads.onChanged.removeListener(onChanged);
        reject(new Error(delta.error?.current ?? "Download interrupted"));
      }
    };
    chrome.downloads.onChanged.addListener(onChanged);
  });
}

/**
 * Download a set of files into one folder, reporting progress as it goes.
 *
 * A failure is recorded and the rest continue. One locked file — an instructor
 * restricting a recording is routine — must not abandon the other forty.
 */
export async function runDownloadJob(
  label: string,
  pathParts: Omit<Parameters<typeof downloadPath>[0], "filename">,
  items: DownloadRequestItem[],
): Promise<DownloadJob> {
  const job: DownloadJob = {
    id: crypto.randomUUID(),
    label,
    destination: downloadPath({ ...pathParts, filename: "" }).replace(/\/$/, "") + "/",
    total: items.length,
    completed: 0,
    failures: [],
    state: "running",
    startedAt: new Date().toISOString(),
  };
  await writeJob(job);

  const queue = [...items];

  const worker = async (): Promise<void> => {
    for (;;) {
      const next = queue.shift();
      if (!next) return;

      // Re-read rather than trusting the closure: cancellation is written by
      // another context entirely.
      const current = await readJob();
      if (current?.id !== job.id || current.state === "cancelled") return;

      try {
        const { url, filename } = await fetchFileDownloadUrl(next.fileId);
        const downloadId = await chrome.downloads.download({
          url,
          filename: downloadPath({ ...pathParts, filename: filename || next.title }),
          conflictAction: "overwrite",
          saveAs: false,
        });
        await awaitCompletion(downloadId);
        job.completed += 1;
      } catch (error) {
        job.failures.push({
          name: next.title,
          reason: error instanceof Error ? error.message : String(error),
        });
      }

      await writeJob({ ...job });
    }
  };

  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  const finished = await readJob();
  const final: DownloadJob = {
    ...job,
    state: finished?.state === "cancelled" ? "cancelled" : "done",
  };
  await writeJob(final);
  return final;
}
