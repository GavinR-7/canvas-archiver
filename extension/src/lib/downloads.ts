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
 *
 * ## Each file carries its own folder
 *
 * The first version took one folder for a whole job, which meant a course-level
 * download *could not* preserve structure — every file in a course landed in one
 * flat directory, because there was nowhere to put a per-file path. `folder` on
 * each item is the fix, and it is why `Canvas/<term>/<course>/<module>/<file>`
 * falls out of a course download without a second code path.
 */

import { fetchFileDownloadUrl } from "@/src/canvas/api";
import { safeSegment } from "./format";
import {
  decideDownload,
  loadRecord,
  saveFileRecord,
  type DownloadRecord,
} from "./download-record";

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
  /** Files already present and unchanged. Counted, not treated as failures. */
  skipped: number;
  failures: DownloadFailure[];
  state: "running" | "done" | "cancelled";
  startedAt: string;
}

/** One file to fetch, plus where it belongs. */
export interface DownloadRequestItem {
  fileId: number;
  /** Fallback name if Canvas's metadata gives none. */
  title: string;
  /**
   * Folder segments below the course, e.g. `["Week 4", "Lecture Slides"]`.
   *
   * A module name, then a SubHeader inside it. Empty for a file that sits
   * directly under the course.
   */
  folder: string[];
  /** Canvas's `updated_at`, which is how "unchanged" is decided. */
  updatedAt: string | null;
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

export interface PathParts {
  term: string;
  course: string;
  /** Folder segments below the course. */
  folder: string[];
}

/**
 * The folder a set of files lands in, as a Downloads-relative path.
 *
 * Built from folder segments only — never by asking for a path with an empty
 * filename, which is how a literal `file/` segment ended up in a HIST 2369
 * destination: `safeSegment("", "file")` returns its fallback, and the fallback
 * was the word "file".
 */
export function downloadFolder(parts: PathParts): string {
  return [
    "Canvas",
    safeSegment(parts.term, "term"),
    safeSegment(parts.course, "course"),
    ...parts.folder.filter((segment) => segment.trim() !== "").map((segment) =>
      safeSegment(segment, "section"),
    ),
  ].join("/");
}

/**
 * Build a Downloads-relative path for one file.
 *
 * `chrome.downloads` requires a relative path and rejects absolute paths or any
 * `..` segment, so every part is sanitised individually. The shape is
 * `Canvas/<term>/<course>/<module>/[<SubHeader>/]<file>`, which mirrors the way
 * the instructor arranged the course — the same contract the Courses tree holds
 * to on screen.
 *
 * The filename's fallback is `untitled`, not `file`: a generic word that looks
 * like a real name is how a bug hides.
 */
export function downloadPath(parts: PathParts & { filename: string }): string {
  return `${downloadFolder(parts)}/${safeSegment(parts.filename, "untitled")}`;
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
 * Deduplicate a download list, keeping each file's first occurrence.
 *
 * ## The rule, and why this one
 *
 * A Canvas file can appear in two modules — the same syllabus PDF linked from
 * "Week 1" and from "Reference". It is downloaded **once**, into the folder of
 * whichever module comes first in the instructor's order, and the second
 * appearance reports "Already downloaded" naming the path it actually went to.
 *
 * The alternative — a copy in both folders — mirrors Canvas's presentation more
 * literally, and was rejected because the download record is keyed by file id and
 * holds *one* path. Two copies would mean the record describes one of them and
 * silently stops tracking the other, so the "unchanged and still on disk" check
 * would go wrong for a file the user can plainly see. Presentation fidelity is
 * worth less than the record being true.
 *
 * Callers pass items in instructor order — module `position`, then item
 * `position` — which is what makes "first" mean something.
 */
export function dedupeByFirstOccurrence(items: DownloadRequestItem[]): DownloadRequestItem[] {
  const seen = new Set<number>();
  return items.filter((item) => {
    if (seen.has(item.fileId)) return false;
    seen.add(item.fileId);
    return true;
  });
}

/**
 * Download a set of files, reporting progress as it goes.
 *
 * A failure is recorded and the rest continue. One locked file — an instructor
 * restricting a recording is routine — must not abandon the other forty.
 */
export async function runDownloadJob(
  label: string,
  base: { term: string; course: string },
  requested: DownloadRequestItem[],
  options: { force?: boolean } = {},
): Promise<DownloadJob> {
  const items = dedupeByFirstOccurrence(requested);

  // The destination shown is the common root: a course download spans several
  // module folders, and naming one of them would be a lie.
  const job: DownloadJob = {
    id: crypto.randomUUID(),
    label,
    destination: `${downloadFolder({ ...base, folder: [] })}/`,
    total: items.length,
    completed: 0,
    skipped: 0,
    failures: [],
    state: "running",
    startedAt: new Date().toISOString(),
  };
  await writeJob(job);

  const record: DownloadRecord = options.force ? {} : await loadRecord();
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
        const decision = await decideDownload(next, record, { force: options.force });
        if (!decision.download) {
          job.skipped += 1;
          await writeJob({ ...job });
          continue;
        }

        const { url, filename } = await fetchFileDownloadUrl(next.fileId);
        const finalPath = downloadPath({
          ...base,
          folder: next.folder,
          filename: filename || next.title,
        });

        const downloadId = await chrome.downloads.download({
          url,
          filename: finalPath,
          // Overwrite, never "uniquify". A newer version of a file replaces the
          // old one; it does not accumulate a "(1)" beside it.
          conflictAction: "overwrite",
          saveAs: false,
        });
        await awaitCompletion(downloadId);

        await saveFileRecord({
          fileId: next.fileId,
          updatedAt: next.updatedAt,
          path: finalPath,
          downloadId,
          at: new Date().toISOString(),
        });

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
