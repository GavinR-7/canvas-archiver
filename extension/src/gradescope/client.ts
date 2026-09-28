/**
 * The Gradescope client. One `fetch`, read-only, one origin.
 *
 * Everything here was measured by the spike rather than assumed:
 *
 * - **`credentials: "include"` is load-bearing.** With it, `/account` returns the
 *   real page; with `"omit"` the same request lands on `/login`. The browser's
 *   default for a cross-origin fetch is `same-origin`, which from a
 *   `chrome-extension://` page means no cookie at all — so omitting this flag
 *   fails in the most confusing possible way, by looking like a logged-out user.
 * - **A logged-out response is HTTP 200.** Gradescope serves the login page with
 *   a success status, so the status code cannot be the session check. The final
 *   URL and the body are.
 * - **There is no JSON API.** `/account.json` 404s, `/courses/:id.json` 500s and
 *   `/courses/:id/assignments.json` 401s for a student. HTML is the interface.
 *
 * GET is hard-coded with no parameter to override it, the same structural rule as
 * the Canvas client: this extension reads, and there is no code path that could
 * submit an assignment or change a grade even by mistake.
 */

import { GRADESCOPE_ORIGIN, gradescopeUrl } from "@/src/config/gradescope";
import { assertOrigin } from "@/src/lib/origin-guard";
import { GradescopeError, GradescopeSignedOutError } from "./errors";

/** Retries for transient server errors. Gradescope is not ours to hammer. */
const MAX_RETRIES = 2;
const BACKOFF_BASE_MS = 600;

const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Does this response look like the sign-in page?
 *
 * Three independent signals, because any one of them can change. The final URL
 * is the strongest — an unauthenticated request is redirected to `/login` — and
 * the body markers cover the case where Gradescope renders the form in place.
 */
function looksSignedOut(finalUrl: string, body: string): boolean {
  if (/\/login\b|\/auth\b/.test(new URL(finalUrl).pathname)) return true;

  const head = body.slice(0, 4000);
  if (/name="session\[email\]"/i.test(head)) return true;
  if (/action="\/login"/i.test(head)) return true;

  return false;
}

export interface GradescopePage {
  html: string;
  finalUrl: string;
}

/**
 * Fetch one Gradescope page as HTML.
 *
 * @throws {GradescopeSignedOutError} when the response is the login page.
 * @throws {GradescopeError} for anything else that is not a readable page.
 */
export async function fetchGradescopePage(pathOrUrl: string): Promise<GradescopePage> {
  // Canonicalise to `www` *before* the guard, so the apex form Gradescope uses
  // in redirects never becomes a request to an origin we have no permission for.
  const url = assertOrigin(gradescopeUrl(pathOrUrl), GRADESCOPE_ORIGIN, "Gradescope");

  let lastError: unknown = null;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    if (attempt > 0) await sleep(BACKOFF_BASE_MS * 2 ** (attempt - 1));

    let response: Response;
    try {
      response = await fetch(url, {
        method: "GET",
        credentials: "include",
        headers: { Accept: "text/html" },
        redirect: "follow",
      });
    } catch (error) {
      // A network-level failure, including a redirect to a host we hold no
      // permission for. Worth one retry, not a crash.
      lastError = error;
      continue;
    }

    // The guard again, on where we actually ended up: `redirect: "follow"` means
    // the server chose this URL, and a server-chosen URL is not trusted input.
    assertOrigin(response.url, GRADESCOPE_ORIGIN, "Gradescope");

    const body = await response.text();

    if (looksSignedOut(response.url, body)) throw new GradescopeSignedOutError();

    if (response.ok) return { html: body, finalUrl: response.url };

    if (RETRYABLE_STATUSES.has(response.status)) {
      lastError = new GradescopeError(
        `Gradescope returned ${response.status} for ${new URL(url).pathname}.`,
      );
      continue;
    }

    throw new GradescopeError(
      `Gradescope returned ${response.status} for ${new URL(url).pathname}.`,
    );
  }

  throw lastError instanceof Error
    ? lastError
    : new GradescopeError(`Could not reach Gradescope (${String(lastError)}).`);
}
