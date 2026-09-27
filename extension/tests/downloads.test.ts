/**
 * Download paths.
 *
 * `chrome.downloads` rejects an absolute path or any `..` segment outright, and
 * Windows rejects a component ending in a dot or space. A path that trips either
 * fails the whole download, so every segment is sanitised — and a real course
 * name like "ECE 3140: Embedded Systems / Lab" contains two characters that
 * would do it.
 */

import { describe, expect, it } from "vitest";
import { downloadPath } from "@/src/lib/downloads";
import { formatBytes, safeSegment } from "@/src/lib/format";

describe("downloadPath", () => {
  it("builds Canvas/<term>/<course>/<module>/<file>", () => {
    expect(downloadPath({
      term: "FA26", course: "ECE 3140", module: "Week 4", filename: "lec08.pdf",
    })).toBe("Canvas/FA26/ECE 3140/Week 4/lec08.pdf");
  });

  it("flattens a slash inside a module name instead of nesting deeper", () => {
    // "Week 4 — Serial I/O" is one folder, not "Serial I" containing "O".
    expect(downloadPath({
      term: "FA26", course: "ECE 3140", module: "Week 4 — Serial I/O", filename: "lec08.pdf",
    })).toBe("Canvas/FA26/ECE 3140/Week 4 — Serial I O/lec08.pdf");
  });

  it("omits the module level for a whole-course download", () => {
    expect(downloadPath({ term: "FA26", course: "ECE 3140", module: null, filename: "a.pdf" }))
      .toBe("Canvas/FA26/ECE 3140/a.pdf");
  });

  it("strips path separators out of a course name", () => {
    // Otherwise "ECE 3140/Lab" would silently create an extra folder level.
    const path = downloadPath({
      term: "FA26", course: "ECE 3140/Lab", module: null, filename: "a.pdf",
    });
    expect(path.split("/")).toHaveLength(4);
  });

  it("cannot be made to escape the Downloads folder", () => {
    // chrome.downloads rejects any ".." component outright, so a course or file
    // name that looks like traversal must not survive sanitising.
    const path = downloadPath({
      term: "../..", course: "../etc", module: "..", filename: "../../passwd",
    });

    expect(path).not.toContain("..");
    expect(path.startsWith("Canvas/")).toBe(true);
    expect(path.split("/").every((segment) => segment !== "." && segment !== "..")).toBe(true);
  });

  it("removes characters Windows forbids", () => {
    const path = downloadPath({
      term: "FA26", course: 'Q: "why" <now>?', module: null, filename: "a|b*c.pdf",
    });
    expect(path).not.toMatch(/[<>:"|?*\\]/);
  });
});

describe("safeSegment", () => {
  it("falls back when a name sanitises to nothing", () => {
    expect(safeSegment("///", "course")).toBe("course");
    expect(safeSegment("", "file")).toBe("file");
  });

  it("drops trailing dots and spaces, which Windows rejects", () => {
    expect(safeSegment("Week 4. ")).toBe("Week 4");
  });

  it("caps length so a long title cannot blow the path limit", () => {
    expect(safeSegment("x".repeat(300)).length).toBeLessThanOrEqual(80);
  });

  it("keeps accents and dashes intact", () => {
    expect(safeSegment("Résumé — final")).toBe("Résumé — final");
  });
});

describe("formatBytes", () => {
  it.each([
    [null, ""],
    [0, "0 B"],
    [999, "999 B"],
    [1000, "1.0 KB"],
    [2_400_000, "2.4 MB"],
    [15_000_000, "15 MB"],
  ])("formats %s as %s", (bytes, expected) => {
    expect(formatBytes(bytes)).toBe(expected);
  });

  it("returns empty rather than NaN for nonsense", () => {
    expect(formatBytes(Number.NaN)).toBe("");
    expect(formatBytes(-1)).toBe("");
  });
});
