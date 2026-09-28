/**
 * Files hidden inside Canvas page bodies and assignment descriptions.
 *
 * ## The course this exists for
 *
 * ECE 3250's modules contain no File rows at all. Every module item is a *Page*,
 * and the actual PDFs are links inside those pages — "Monograph draft of 20
 * August 2022" pointing at `Monograph_20Aug22.pdf`. The Modules API reports the
 * page and stops there, so the course rendered with no files and, worse, no
 * Download button: the extension correctly showed what Canvas told it, and was
 * useless for that course.
 *
 * ## What a Canvas file link looks like
 *
 * Canvas's rich-content editor marks up an attached file with several attributes,
 * and they are not equally trustworthy:
 *
 * ```html
 * <a class="instructure_file_link instructure_scribd_file"
 *    title="Monograph_20Aug22.pdf"
 *    href="https://canvas.cornell.edu/courses/12345/files/678901?wrap=1"
 *    data-api-endpoint="https://canvas.cornell.edu/api/v1/courses/12345/files/678901"
 *    data-api-returntype="File">Monograph draft of 20 August 2022</a>
 * ```
 *
 * `data-api-endpoint` is the most reliable — it is the canonical API path for the
 * file — but older content, hand-written HTML and pasted links have only an
 * `href`. Both are read, in that order, and either yields the same file id.
 *
 * ## Two rules, both about not making things up
 *
 * - **Only this Canvas host.** A link to a file on another Canvas instance, or to
 *   a Google Drive PDF, is not something this extension can download with the
 *   user's session, and pretending otherwise would produce a download button that
 *   always fails. Off-host links are dropped.
 * - **The link text is the title, the `title` attribute is the filename.** They
 *   differ on purpose in Canvas's markup, and the page's own wording is what the
 *   user is looking for.
 */

import { DEFAULT_CANVAS_ORIGIN } from "@/src/config/canvas";
import type { EmbeddedFile } from "@/src/types/canvas";

export interface FileLinkParse {
  files: EmbeddedFile[];
  hits: {
    anchors: number;
    viaApiEndpoint: number;
    viaHref: number;
    offHost: number;
  };
}

/** `/courses/123/files/456` or `/files/456`, with or without the API prefix. */
const FILE_PATH = /\/(?:api\/v1\/)?(?:courses\/\d+\/)?files\/(\d+)\b/;

/**
 * Extract Canvas file links from a parsed page body.
 *
 * Runs in the offscreen document; see `lib/parse-bridge.ts`. Deduplicated by file
 * id, keeping the first occurrence, because a page that links the same PDF twice
 * should not produce two downloads.
 */
export function parseFileLinks(
  doc: Document,
  canvasOrigin: string = DEFAULT_CANVAS_ORIGIN,
): FileLinkParse {
  const anchors = doc.querySelectorAll("a[href], a[data-api-endpoint]");

  const files: EmbeddedFile[] = [];
  const seen = new Set<number>();
  let viaApiEndpoint = 0;
  let viaHref = 0;
  let offHost = 0;

  for (const anchor of anchors) {
    const apiEndpoint = anchor.getAttribute("data-api-endpoint");
    const href = anchor.getAttribute("href");

    let source: string | null = null;
    let fromApi = false;

    if (apiEndpoint && FILE_PATH.test(apiEndpoint)) {
      source = apiEndpoint;
      fromApi = true;
    } else if (href && FILE_PATH.test(href)) {
      source = href;
    }
    if (!source) continue;

    // Relative hrefs are the common case in page bodies, so resolve against the
    // configured Canvas before deciding whether the link is off-host.
    let resolved: URL;
    try {
      resolved = new URL(source, `${canvasOrigin}/`);
    } catch {
      continue;
    }

    if (resolved.origin !== new URL(canvasOrigin).origin) {
      offHost += 1;
      continue;
    }

    const fileId = Number(FILE_PATH.exec(resolved.pathname)?.[1]);
    if (!Number.isFinite(fileId) || fileId <= 0 || seen.has(fileId)) continue;
    seen.add(fileId);

    if (fromApi) viaApiEndpoint += 1;
    else viaHref += 1;

    const filename = anchor.getAttribute("title");
    const text = (anchor.textContent ?? "").replace(/\s+/g, " ").trim();

    files.push({
      fileId,
      // A link with no text — an image wrapped in an anchor, say — still has a
      // file worth offering, so the filename stands in rather than dropping it.
      title: text || filename || `File ${fileId}`,
      filename: filename || null,
    });
  }

  return {
    files,
    hits: { anchors: anchors.length, viaApiEndpoint, viaHref, offHost },
  };
}
