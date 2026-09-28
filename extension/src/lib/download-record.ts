/**
 * What has already been downloaded, and whether it is still there.
 *
 * ## The problem this solves
 *
 * Downloading a course twice used to produce a second copy of every file, named
 * `Lecture 11.pdf` and `Lecture 11 (1).pdf`, because `chrome.downloads` resolves
 * a name collision by inventing a new name. After three refreshes a module folder
 * is unusable.
 *
 * ## Two questions, both of which must be answered
 *
 * **Is it unchanged?** Compared on Canvas's `updated_at` for the file, taken from
 * the snapshot the UI already holds. Deliberately not a fresh metadata request:
 * skipping has to be cheaper than downloading, or a re-run of a 200-file course
 * still costs 200 requests to discover it has nothing to do. A refresh updates the
 * snapshot, so a newer Canvas version shows up as a changed timestamp on the next
 * pass and is **overwritten in place** rather than duplicated.
 *
 * **Is it still on disk?** Asked of `chrome.downloads.search`, because the record
 * is not evidence: the user may have deleted the file, emptied a folder, or moved
 * the whole tree. A record without the file is worse than no record, since it
 * suppresses the download that would fix it. Chrome's own `exists` flag is the
 * only honest answer available.
 *
 * Both must pass to skip. Either failing means download.
 */

/** Exported so the UI can watch it for changes written by the service worker. */
export const RECORD_KEY = "downloads.record.v1";

export interface FileRecord {
  fileId: number;
  /** Canvas's `updated_at` when this copy was taken. The change detector. */
  updatedAt: string | null;
  /** Downloads-relative path, e.g. `Canvas/FA26/ECE 3140/Week 4/lab.pdf`. */
  path: string;
  /** Chrome's download id, so its continued existence can be checked. */
  downloadId: number;
  /** When we downloaded it. Display only. */
  at: string;
}

export type DownloadRecord = Record<string, FileRecord>;

export async function loadRecord(): Promise<DownloadRecord> {
  try {
    const stored = await chrome.storage.local.get(RECORD_KEY);
    return (stored[RECORD_KEY] as DownloadRecord | undefined) ?? {};
  } catch {
    // No record degrades to "download it again", which is safe. Throwing here
    // would make a storage hiccup look like a download failure.
    return {};
  }
}

export async function saveFileRecord(entry: FileRecord): Promise<void> {
  try {
    const record = await loadRecord();
    record[String(entry.fileId)] = entry;
    await chrome.storage.local.set({ [RECORD_KEY]: record });
  } catch {
    /* Losing the record costs a redundant download later, nothing more. */
  }
}

export async function clearRecord(): Promise<void> {
  await chrome.storage.local.remove(RECORD_KEY);
}

/**
 * Is the recorded copy still on disk?
 *
 * `chrome.downloads.search` by id returns the item Chrome remembers, including
 * whether the file it wrote is still present. A missing item, an interrupted
 * download or `exists: false` all mean "no".
 */
export async function stillOnDisk(downloadId: number): Promise<boolean> {
  try {
    const [item] = await chrome.downloads.search({ id: downloadId });
    if (!item) return false;
    return item.state === "complete" && item.exists !== false;
  } catch {
    return false;
  }
}

export type SkipDecision =
  | { download: true; reason: "new" | "changed" | "missing-on-disk" | "forced" }
  | { download: false; reason: "already-downloaded"; path: string };

/**
 * Decide whether one file needs downloading.
 *
 * Pure but for the on-disk check, which is injected so the decision can be tested
 * without Chrome. The reasons are returned rather than a bare boolean because the
 * UI states *why* something was skipped, and "already downloaded" and "re-fetching
 * a newer version" are different things to tell someone.
 */
export async function decideDownload(
  file: { fileId: number; updatedAt: string | null },
  record: DownloadRecord,
  options: {
    force?: boolean;
    onDisk?: (downloadId: number) => Promise<boolean>;
  } = {},
): Promise<SkipDecision> {
  if (options.force) return { download: true, reason: "forced" };

  const existing = record[String(file.fileId)];
  if (!existing) return { download: true, reason: "new" };

  // A null `updatedAt` on either side means Canvas withheld it. Treated as
  // changed: unknown is not the same as unchanged, and re-downloading is the
  // cheap mistake.
  if (
    existing.updatedAt === null ||
    file.updatedAt === null ||
    existing.updatedAt !== file.updatedAt
  ) {
    return { download: true, reason: "changed" };
  }

  const check = options.onDisk ?? stillOnDisk;
  if (!(await check(existing.downloadId))) {
    return { download: true, reason: "missing-on-disk" };
  }

  return { download: false, reason: "already-downloaded", path: existing.path };
}
