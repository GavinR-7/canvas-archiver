/**
 * Getting one file's bytes from the host, with the ways around a host that
 * will not let an extension page read it.
 *
 * Canvas hands out a download URL that redirects to a file host. A direct
 * `fetch` from the extension can fail there with a bare TypeError (the host
 * sends no CORS headers, or refuses the redirect), which the browser reports
 * the same way as being offline. In order:
 *
 *  1. `fetch` with no credentials: the URL carries its own verifier. Most files.
 *  2. `fetch` with the Canvas session, only toward the Canvas origin (checked).
 *     For a verifier Canvas no longer honours; the host redirect problem remains.
 *  3. The browser's own downloader (`chrome.downloads`), which is not bound by
 *     CORS and sends the user's cookies itself. It can only write below the
 *     Downloads folder, so the file lands at `Downloads/<planned path>` instead
 *     of the chosen folder, and the manifest says so (`method: "downloads"`).
 *
 * 429/502/503/504 are retried a few times with backoff on 1 and 2. Nothing is
 * skipped quietly: a file that still cannot be fetched fails with a message.
 * Pure over injected `fetch`, `download` and `sleep`, so it is tested without a browser.
 */

import { assertCanvasOrigin } from "@/src/canvas/url-guard";
import type { PlannedItem } from "./plan";

export type Method = "fetch" | "fetch-session" | "downloads";

export interface TransferDeps {
  fetch: typeof fetch;
  /** Hands the URL to the browser's downloader and resolves when it has finished; returns the size and where it landed. */
  download: ((url: string, filename: string) => Promise<Downloaded>) | null;
  sleep: (ms: number) => Promise<void>;
  /** Origin the session may be sent to. */
  canvasOrigin?: string;
}

export interface Downloaded {
  size: number;
  /** Path under the Downloads folder the file was actually written to (a name clash gets "(1)" appended, never overwritten). */
  savedTo: string;
}

export type Acquired =
  | { how: "stream"; response: Response; method: "fetch" | "fetch-session" }
  | { how: "downloaded"; size: number; savedTo: string; method: "downloads" };

/** Strip anything URL-shaped from text that may reach the screen, the manifest or a log: a signed address carries its secret in the query. */
export function scrubUrls(text: string): string {
  return text
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S*/gi, "[address removed]")
    .replace(/[?&](verifier|token|access_token|signature|sig|key|jwt|download_frd)=[^\s&"')]*/gi, "[removed]")
    .replace(/\?[^\s"')]*=[^\s"')]*/g, "[removed]");
}

const RETRY_STATUSES = new Set([429, 502, 503, 504]);
export const MAX_ATTEMPTS = 4;
const BACKOFF_MS = 400;

const label = (system: PlannedItem["session"]) => (system === "gradescope" ? "Gradescope" : "Canvas");

/** One request with bounded retries on throttle and gateway errors. A network failure is thrown, not retried. */
async function attempt(deps: TransferDeps, url: string, init: RequestInit): Promise<Response> {
  for (let n = 1; ; n++) {
    const response = await deps.fetch(url, init);
    if (!RETRY_STATUSES.has(response.status) || n >= MAX_ATTEMPTS) return response;
    await response.body?.cancel().catch(() => undefined);
    await deps.sleep(BACKOFF_MS * 2 ** (n - 1) * (0.75 + Math.random() * 0.5));
  }
}

const MAX_IMAGE_HOPS = 4;

/**
 * An embedded image. Its address comes from file metadata, not from the page, so it is held to the page's own rule:
 * Canvas origin only. An off-origin address is refused before any request, redirects are read one hop at a time and
 * an off-origin hop is refused, and neither the session nor the browser downloader is ever used.
 * A browser hides the target of a cross-origin redirect (`opaqueredirect`); Canvas chose that hop from an address
 * on its own origin, so it is followed once more without credentials.
 */
async function acquireCanvasImage(item: PlannedItem, deps: TransferDeps): Promise<Acquired> {
  let url = item.url as string;
  try {
    assertCanvasOrigin(url, deps.canvasOrigin);
  } catch {
    throw new Error("image unavailable: it is not hosted on Canvas");
  }
  let status = 0;
  for (let hop = 0; hop < MAX_IMAGE_HOPS; hop++) {
    let response = await attempt(deps, url, { credentials: "omit", redirect: "manual" });
    if (response.type === "opaqueredirect") response = await attempt(deps, url, { credentials: "omit", redirect: "follow" });
    const location = response.status >= 300 && response.status < 400 ? response.headers.get("location") : null;
    if (location) {
      const next = new URL(location, url).toString();
      try {
        assertCanvasOrigin(next, deps.canvasOrigin);
      } catch {
        throw new Error("image unavailable: Canvas sent it to another host");
      }
      url = next;
      continue;
    }
    if (response.ok && response.body) return { how: "stream", response, method: "fetch" };
    status = response.status;
    break;
  }
  throw new Error(`image unavailable: Canvas answered ${status || "no usable response"}`);
}

/**
 * Fetch a Canvas file. Throws only when every route failed; the message names
 * what was tried and never carries the signed URL.
 */
export async function acquireCanvasFile(item: PlannedItem, deps: TransferDeps, allowDownloads: boolean): Promise<Acquired> {
  if (item.imageOnly) return acquireCanvasImage(item, deps);
  const url = item.url as string;
  let blocked = false;
  let status = 0;

  try {
    const response = await attempt(deps, url, { credentials: "omit", redirect: "follow" });
    if (response.ok && response.body) return { how: "stream", response, method: "fetch" };
    status = response.status;
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    blocked = true;
  }

  let sessionOrigin = false;
  try {
    assertCanvasOrigin(url, deps.canvasOrigin);
    sessionOrigin = true;
  } catch {
    // Not the Canvas origin: the session must not go there.
  }
  if (sessionOrigin) {
    try {
      const response = await attempt(deps, url, { method: "GET", credentials: "include", redirect: "follow" });
      if (response.ok && response.body) return { how: "stream", response, method: "fetch-session" };
      status = response.status;
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      blocked = true;
    }
  }

  if (allowDownloads && deps.download) {
    try {
      const got = await deps.download(url, item.path.join("/"));
      return { how: "downloaded", size: got.size, savedTo: got.savedTo, method: "downloads" };
    } catch (error) {
      const why = scrubUrls(error instanceof Error ? error.message : String(error));
      throw new Error(`${blocked ? "blocked" : `${label(item.session)} answered ${status}`}: the browser download also failed (${why})`);
    }
  }
  throw new Error(
    blocked
      ? "blocked: the file host did not allow the browser to read this file"
      : `${label(item.session)} answered ${status || "no usable response"}`,
  );
}

/** Match the planned directory to the final Chrome path without relying on the name of the Downloads root. */
export function downloadsRelative(absolute: string | undefined, planned: string): string | undefined {
  if (!absolute) return undefined;
  const expected = planned.split("/");
  const actual = absolute.replace(/\\/g, "/").split("/").slice(-expected.length);
  if (actual.length !== expected.length || !actual.at(-1) ||
      !expected.slice(0, -1).every((part, index) => part === actual[index])) return undefined;
  return actual.join("/");
}

/**
 * The real downloader: wait for a completed Chrome download and read back the
 * final name and size. A name clash is renamed. Remove only the download's
 * history entry, which may contain a signed URL.
 */
export function browserDownload(timeoutMs = 10 * 60_000): (url: string, filename: string) => Promise<Downloaded> {
  return (url, filename) =>
    new Promise<Downloaded>((resolve, reject) => {
      let id: number | undefined;
      let settled = false;
      const erase = (downloadId: number) => {
        void chrome.downloads.erase({ id: downloadId }).catch(() => undefined);
      };
      const clean = () => {
        settled = true;
        clearTimeout(timer);
        chrome.downloads.onChanged.removeListener(listener);
        if (id !== undefined) erase(id);
      };
      const fail = (message: unknown) => {
        if (settled) return;
        clean();
        const text = message instanceof Error ? message.message : String(message);
        reject(new Error(scrubUrls(text)));
      };
      const inspect = async (downloadId: number, terminalEvent: boolean) => {
        const [item] = await chrome.downloads.search({ id: downloadId });
        if (settled) return;
        if (item?.id === downloadId && item.state === "interrupted") {
          fail(item.error ?? "interrupted");
          return;
        }
        if (item?.id === downloadId && item.state === "complete") {
          const savedTo = downloadsRelative(item.filename, filename);
          if (!savedTo || !Number.isSafeInteger(item.fileSize) || item.fileSize < 0) {
            fail("completed download's path or size could not be confirmed");
            return;
          }
          clean();
          resolve({ size: item.fileSize, savedTo });
        } else if (terminalEvent) {
          fail("completed download could not be confirmed");
        }
      };
      const listener = (delta: chrome.downloads.DownloadDelta) => {
        if (delta.id !== id) return;
        if (delta.state?.current === "interrupted" || delta.error?.current) fail(delta.error?.current ?? "interrupted");
        else if (delta.state?.current === "complete") void inspect(delta.id, true).catch(fail);
      };
      const timer = setTimeout(() => fail("timed out"), timeoutMs);
      chrome.downloads.onChanged.addListener(listener);
      chrome.downloads
        .download({ url, filename, conflictAction: "uniquify" })
        .then((started) => {
          if (started === undefined) return fail(chrome.runtime.lastError?.message ?? "did not start");
          if (settled) return erase(started);
          id = started;
          // It may have finished before we knew its id.
          return inspect(started, false);
        })
        .catch(fail);
    });
}
