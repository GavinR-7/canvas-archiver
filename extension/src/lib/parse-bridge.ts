/**
 * HTML parsing, in the one context that has a DOM.
 *
 * ## Why this exists
 *
 * The service worker has no `DOMParser` — MV3 workers have no DOM at all — and
 * two things in this extension need to parse HTML: Gradescope's server-rendered
 * pages, and Canvas page bodies that hide their files in `<a>` tags. The spike
 * did it with regular expressions and reported that as a finding, not a design.
 *
 * Three ways out, and why this one:
 *
 * - **A content script** would give a real DOM, but only in an open tab. Background
 *   refresh has to work with no Gradescope tab in the browser, so this is out.
 * - **A bundled HTML parser** would work in the worker, at the cost of a runtime
 *   dependency in the hot path of everything we parse.
 * - **An offscreen document** is a real hidden extension page the worker creates
 *   on demand. Native `DOMParser`, no runtime dependency, and the parsing code is
 *   ordinary DOM code that tests can run against any DOM implementation.
 *
 * That last point is the reason it is worth a permission: the parsers are pure
 * `(Document) => data` functions, so the fragility of reading someone else's HTML
 * is pinned by tests instead of discovered in production.
 *
 * ## The two rules of this bridge
 *
 * 1. **Messages are namespaced.** A message the worker sends reaches *every* other
 *    extension context, so the offscreen document would otherwise see the side
 *    panel's `GET_SNAPSHOT` and race to answer it. Every message here carries
 *    `target: "offscreen-parser"`, and both listeners ignore what is not theirs.
 * 2. **Only plain data crosses.** Messages are structured-cloned, so a `Document`
 *    cannot be returned. The offscreen document parses *and* extracts, and hands
 *    back the finished plain-object result.
 */

import type { FileLinkParse } from "@/src/canvas/page-files";
import type { GradescopeAssignmentParse, GradescopeCourseParse } from "@/src/gradescope/parse";

/** The offscreen document's path in the built extension. */
const OFFSCREEN_PATH = "offscreen.html";

export const PARSE_TARGET = "offscreen-parser" as const;

export type ParseKind =
  | "gradescope-courses"
  | "gradescope-assignments"
  | "canvas-file-links"
  /** Announcement and page bodies, flattened to prose for the review scanner. */
  | "html-to-text";

export interface ParseRequest {
  target: typeof PARSE_TARGET;
  kind: ParseKind;
  html: string;
}

/** Results, paired with their request kind so a caller cannot mix them up. */
export interface ParseResultFor {
  "gradescope-courses": GradescopeCourseParse;
  "gradescope-assignments": GradescopeAssignmentParse;
  "canvas-file-links": FileLinkParse;
  "html-to-text": { text: string };
}

/** The offscreen document replies with data or an explanation, never a throw. */
export type ParseReply<K extends ParseKind> =
  | { ok: true; data: ParseResultFor[K] }
  | { ok: false; error: string };

/**
 * Collapses concurrent creation.
 *
 * Only one offscreen document may exist per extension, and `createDocument`
 * rejects if one is already being created. A refresh parses a course list and
 * several assignment tables in quick succession, so without this the second
 * parse would race the first into that error.
 */
let creating: Promise<void> | null = null;

async function ensureOffscreenDocument(): Promise<void> {
  const existing = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT" as chrome.runtime.ContextType],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)],
  });
  if (existing.length > 0) return;

  creating ??= chrome.offscreen
    .createDocument({
      url: OFFSCREEN_PATH,
      reasons: ["DOM_PARSER" as chrome.offscreen.Reason],
      justification:
        "Parse Gradescope's server-rendered HTML and Canvas page bodies with a real DOM. " +
        "The service worker has no DOMParser, and regex parsing of someone else's markup " +
        "fails silently.",
    })
    .finally(() => {
      creating = null;
    });

  await creating;
}

/**
 * Parse `html` in the offscreen document.
 *
 * @throws {Error} if the document cannot be created or the parse failed, so a
 *   caller cannot mistake a parse failure for an empty result.
 */
export async function parseHtml<K extends ParseKind>(
  kind: K,
  html: string,
): Promise<ParseResultFor[K]> {
  await ensureOffscreenDocument();

  const request: ParseRequest = { target: PARSE_TARGET, kind, html };
  const reply = (await chrome.runtime.sendMessage(request)) as ParseReply<K> | undefined;

  if (reply === undefined) {
    throw new Error(
      "The offscreen parser did not reply. The extension may need reloading.",
    );
  }
  if (!reply.ok) throw new Error(reply.error);

  return reply.data;
}

/**
 * Shut the offscreen document down.
 *
 * Called when a refresh finishes. Keeping a hidden page alive for the next one in
 * thirty minutes costs memory for no benefit, and the service worker it belongs
 * to will have been killed long before then anyway.
 */
export async function closeOffscreenDocument(): Promise<void> {
  try {
    const existing = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT" as chrome.runtime.ContextType],
      documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)],
    });
    if (existing.length > 0) await chrome.offscreen.closeDocument();
  } catch {
    /* Already gone, or never created. Either way there is nothing to do. */
  }
}
