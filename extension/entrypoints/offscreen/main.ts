/**
 * The offscreen parser.
 *
 * A hidden extension page whose entire job is to turn HTML into plain data using
 * a real DOM. The service worker creates it on demand and closes it when a
 * refresh finishes; see `lib/parse-bridge.ts` for why it exists at all.
 *
 * Two things to know about the listener:
 *
 * 1. **It answers only its own messages.** A message the worker sends reaches
 *    every extension context, so without the `target` check this page would see
 *    the side panel's `GET_SNAPSHOT` and race the worker to answer it —
 *    intermittently, and only when the panel happened to be open.
 * 2. **It never throws across the boundary.** A rejected promise in a message
 *    handler reaches the sender as `undefined`, which is indistinguishable from
 *    "no listener". Failures come back as `{ ok: false, error }` so the caller can
 *    tell a broken parse from an empty page — the distinction the whole Gradescope
 *    integration rests on.
 */

import { parseFileLinks } from "@/src/canvas/page-files";
import { htmlToText } from "@/src/review/text";
import { parseAssignments, parseCourseList } from "@/src/gradescope/parse";
import { PARSE_TARGET, type ParseRequest } from "@/src/lib/parse-bridge";

/**
 * `DOMParser` rather than assigning to `innerHTML`.
 *
 * The parsed document is inert: scripts do not run, `<img>` and `<iframe>` src
 * attributes are not fetched. Putting someone else's HTML into this live page
 * would execute it in a context holding this extension's permissions.
 */
function parse(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

function run(request: ParseRequest): unknown {
  const doc = parse(request.html);

  switch (request.kind) {
    case "gradescope-courses":
      return parseCourseList(doc);
    case "gradescope-assignments":
      return parseAssignments(doc);
    case "canvas-file-links":
      return parseFileLinks(doc);
    case "html-to-text":
      return htmlToText(doc);
  }
}

chrome.runtime.onMessage.addListener(
  (message: ParseRequest, _sender, sendResponse) => {
    // Not ours. Returning false leaves the message to whoever it was for.
    if (message?.target !== PARSE_TARGET) return false;

    try {
      sendResponse({ ok: true, data: run(message) });
    } catch (error) {
      sendResponse({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    // Synchronous: the reply is already sent, so the channel need not stay open.
    return false;
  },
);
