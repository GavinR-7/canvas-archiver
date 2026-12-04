import { GRADESCOPE_ORIGIN } from "@/src/config/gradescope";

type Page = { html: string; url: string };
type ReadPage = (path: string, signal: AbortSignal) => Promise<Page>;
type StopReason = "cancelled" | "time-limit" | "detail-limit";

const COURSE_PATH = /^\/courses\/[1-9]\d*$/;
const SUBMISSION_PATH = /^\/courses\/[1-9]\d*\/assignments\/[1-9]\d*\/submissions\/[1-9]\d*$/;
const MAX_DETAILS = 30;
const MAX_TIME_MS = 30_000;
const MAX_HTML_CHARS = 2_000_000;

function attribute(attributes: string, name: string): string | null {
  const parts = new RegExp("(?:^|\\s)" + name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')", "i").exec(attributes);
  return parts?.[1] ?? parts?.[2] ?? null;
}

function inertMarkup(html: string) {
  return html.replace(/<!--[\s\S]*?-->|<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
}

/** Accept canonical relative paths or their same-origin absolute forms. */
function gradescopePath(href: string | null): string | null {
  if (!href) return null;
  const path = href.startsWith(GRADESCOPE_ORIGIN + "/") ? href.slice(GRADESCOPE_ORIGIN.length) : href;
  if (!path.startsWith("/") || path.startsWith("//") || /[\\%?#\s]/.test(path)) return null;
  const url = new URL(path, GRADESCOPE_ORIGIN);
  return url.origin === GRADESCOPE_ORIGIN && url.pathname === path ? path : null;
}

function submissionPaths(html: string, course: string): string[] | null {
  const tables = [...html.matchAll(/<table\b([^>]*)>([\s\S]*?)<\/table\s*>/gi)]
    .filter((match) => attribute(match[1] ?? "", "id") === "assignments-student-table");
  if (tables.length !== 1) return null;
  const paths = new Set<string>();
  for (const [, attributes] of (tables[0]?.[2] ?? "").matchAll(/<a\b([^>]*)>/gi)) {
    const path = gradescopePath(attribute(attributes ?? "", "href"));
    if (path && SUBMISSION_PATH.test(path) && path.startsWith(course + "/assignments/")) paths.add(path);
  }
  return [...paths];
}

function confirmsDownload(html: string, expected: string): boolean {
  for (const [, attributes = "", body = ""] of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    if (gradescopePath(attribute(attributes, "href")) !== expected) continue;
    const visible = body.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    if ([visible, attribute(attributes, "aria-label")].some((name) => name?.toLowerCase() === "download submission")) return true;
  }
  return false;
}

async function readBounded(readPage: ReadPage, path: string, signal: AbortSignal): Promise<string | null> {
  if (signal.aborted) return null;
  const page = await new Promise<Page | null>((resolve) => {
    const aborted = () => resolve(null);
    signal.addEventListener("abort", aborted, { once: true });
    void Promise.resolve().then(() => signal.aborted ? null : readPage(path, signal))
      .then(resolve, () => resolve(null))
      .finally(() => signal.removeEventListener("abort", aborted));
  });
  if (signal.aborted || page?.url !== GRADESCOPE_ORIGIN + path || typeof page.html !== "string" || page.html.length > MAX_HTML_CHARS) return null;
  return inertMarkup(page.html);
}

/**
 * Discover ZIP links for one explicitly selected course. A caller must supply
 * a read-only student-session page reader. The returned relative paths belong
 * in a private manifest and should not be logged. No ZIP is fetched here.
 */
export async function discoverOwnSubmissionDownloads(
  course: string,
  readPage: ReadPage,
  { signal, maxDetails = MAX_DETAILS, timeoutMs = MAX_TIME_MS }: {
    signal?: AbortSignal;
    maxDetails?: number;
    timeoutMs?: number;
  } = {},
) {
  if (!COURSE_PATH.test(course) || gradescopePath(course) !== course) throw new Error("Expected a relative Gradescope course path.");
  if (!Number.isInteger(maxDetails) || maxDetails < 1 || maxDetails > MAX_DETAILS ||
      !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIME_MS) {
    throw new RangeError("Submission discovery limits are out of range.");
  }
  const deadline = AbortSignal.timeout(timeoutMs);
  const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const downloadPaths: string[] = [];
  let inspected = 0;
  let unavailable = 0;
  const result = (stopReason: StopReason | null = null) => ({
    downloadPaths, inspected, unavailable, complete: unavailable === 0 && stopReason === null, stopReason,
  });
  const stop = (): StopReason => signal?.aborted ? "cancelled" : "time-limit";
  const list = await readBounded(readPage, course, active);
  if (active.aborted) return result(stop());

  const paths = list === null ? null : submissionPaths(list, course);
  if (paths === null) {
    unavailable++;
    return result();
  }
  for (const path of paths.slice(0, maxDetails)) {
    const details = await readBounded(readPage, path, active);
    if (active.aborted) return result(stop());
    inspected++;
    const expected = path + ".zip";
    if (details !== null && confirmsDownload(details, expected)) downloadPaths.push(expected);
    else unavailable++;
  }
  return result(paths.length > maxDetails ? "detail-limit" : null);
}
