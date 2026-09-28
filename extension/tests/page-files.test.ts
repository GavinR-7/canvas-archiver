/**
 * @vitest-environment happy-dom
 *
 * Finding Canvas files linked inside page bodies.
 *
 * ECE 3250 is the course this exists for: every module item is a Page, and the
 * PDFs are links in the page body. The markup below is Canvas's rich-content
 * editor output, including the awkward parts — a `data-api-endpoint` that differs
 * from the `href`, a `title` attribute that differs from the link text, and links
 * to things that are not Canvas files at all.
 */

import { describe, expect, it } from "vitest";
import { parseFileLinks } from "@/src/canvas/page-files";

const CANVAS = "https://canvas.cornell.edu";

function doc(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

/** How Canvas marks up an attached file in a page body. */
const ECE3250_PAGE = `
<p>Please read the following before Thursday.</p>
<p>
  <a class="instructure_file_link instructure_scribd_file"
     title="Monograph_20Aug22.pdf"
     href="${CANVAS}/courses/12345/files/678901?wrap=1"
     data-api-endpoint="${CANVAS}/api/v1/courses/12345/files/678901"
     data-api-returntype="File">Monograph draft of 20 August 2022</a>
</p>
<p>
  <a class="instructure_file_link"
     title="errata.pdf"
     href="/courses/12345/files/678902/download?download_frd=1"
     data-api-endpoint="${CANVAS}/api/v1/courses/12345/files/678902"
     data-api-returntype="File">Errata</a>
</p>
`;

describe("parseFileLinks", () => {
  it("finds the linked files with their ids", () => {
    const { files } = parseFileLinks(doc(ECE3250_PAGE), CANVAS);
    expect(files.map((f) => f.fileId)).toEqual([678901, 678902]);
  });

  /**
   * The link text and the `title` attribute are different things, deliberately.
   *
   * The page says "Monograph draft of 20 August 2022", which is what the student is
   * looking for; the file is called `Monograph_20Aug22.pdf`, which is what should
   * land on disk. Collapsing them would lose one of the two.
   */
  it("keeps the page's wording and the filename separately", () => {
    const [first] = parseFileLinks(doc(ECE3250_PAGE), CANVAS).files;
    expect(first).toEqual({
      fileId: 678901,
      title: "Monograph draft of 20 August 2022",
      filename: "Monograph_20Aug22.pdf",
    });
  });

  it("reads a relative href", () => {
    // Page bodies usually contain root-relative links, not absolute ones.
    const { files } = parseFileLinks(
      doc(`<a href="/courses/1/files/42">Notes</a>`),
      CANVAS,
    );
    expect(files.map((f) => f.fileId)).toEqual([42]);
  });

  it("reads a bare /files/:id link", () => {
    const { files } = parseFileLinks(doc(`<a href="/files/99/download">x</a>`), CANVAS);
    expect(files.map((f) => f.fileId)).toEqual([99]);
  });

  /**
   * Off-host links are dropped.
   *
   * A Google Drive PDF or a file on another Canvas instance cannot be downloaded
   * with this user's session, so offering a download button for it would produce
   * one that always fails.
   */
  it("ignores files on another host", () => {
    const { files, hits } = parseFileLinks(
      doc(`<a href="https://drive.google.com/courses/1/files/7">Elsewhere</a>
           <a href="https://canvas.other.edu/courses/1/files/8">Another Canvas</a>`),
      CANVAS,
    );
    expect(files).toEqual([]);
    expect(hits.offHost).toBe(2);
  });

  it("ignores links that are not files", () => {
    const { files } = parseFileLinks(
      doc(`<a href="${CANVAS}/courses/1/assignments/2">Lab 3</a>
           <a href="${CANVAS}/courses/1/pages/syllabus">Syllabus</a>
           <a href="https://example.com">Somewhere</a>`),
      CANVAS,
    );
    expect(files).toEqual([]);
  });

  it("does not offer the same file twice", () => {
    // A page that links the same PDF at the top and the bottom should not produce
    // two downloads of it.
    const { files } = parseFileLinks(
      doc(`<a href="/courses/1/files/5">Top</a><a href="/courses/1/files/5">Bottom</a>`),
      CANVAS,
    );
    expect(files).toHaveLength(1);
    expect(files[0]?.title).toBe("Top");
  });

  it("falls back to the filename, then the id, when a link has no text", () => {
    // An image wrapped in an anchor still points at a file worth offering.
    const { files } = parseFileLinks(
      doc(`<a href="/courses/1/files/5" title="slides.pdf"><img src="x"></a>
           <a href="/courses/1/files/6"></a>`),
      CANVAS,
    );
    expect(files.map((f) => f.title)).toEqual(["slides.pdf", "File 6"]);
  });

  it("prefers data-api-endpoint over a rewritten href", () => {
    const { files, hits } = parseFileLinks(
      doc(`<a href="/courses/1/files/111?wrap=1"
              data-api-endpoint="${CANVAS}/api/v1/courses/1/files/111">x</a>`),
      CANVAS,
    );
    expect(files.map((f) => f.fileId)).toEqual([111]);
    expect(hits.viaApiEndpoint).toBe(1);
    expect(hits.viaHref).toBe(0);
  });

  it("reports counts, so an empty result can be told from a failed parse", () => {
    const { hits } = parseFileLinks(doc(ECE3250_PAGE), CANVAS);
    expect(hits).toMatchObject({ viaApiEndpoint: 2, viaHref: 0, offHost: 0 });
  });

  it("returns nothing for an empty body rather than throwing", () => {
    expect(parseFileLinks(doc(""), CANVAS).files).toEqual([]);
  });
});
