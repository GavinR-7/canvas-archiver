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
import { dedupeByFirstOccurrence, downloadFolder, downloadPath } from "@/src/lib/downloads";
import { formatBytes, safeSegment } from "@/src/lib/format";

describe("downloadPath", () => {
  it("builds Canvas/<term>/<course>/<module>/<file>", () => {
    expect(downloadPath({
      term: "FA26", course: "ECE 3140", folder: ["Week 4"], filename: "lec08.pdf",
    })).toBe("Canvas/FA26/ECE 3140/Week 4/lec08.pdf");
  });

  it("flattens a slash inside a module name instead of nesting deeper", () => {
    // "Week 4 — Serial I/O" is one folder, not "Serial I" containing "O".
    expect(downloadPath({
      term: "FA26", course: "ECE 3140", folder: ["Week 4 — Serial I/O"], filename: "lec08.pdf",
    })).toBe("Canvas/FA26/ECE 3140/Week 4 — Serial I O/lec08.pdf");
  });

  it("omits the module level when a file sits directly under the course", () => {
    expect(downloadPath({ term: "FA26", course: "ECE 3140", folder: [], filename: "a.pdf" }))
      .toBe("Canvas/FA26/ECE 3140/a.pdf");
  });

  it("nests a SubHeader inside its module", () => {
    // ECE 3140's "Lecture Slides:" is a folder, not a filename prefix.
    expect(downloadPath({
      term: "FA26",
      course: "ECE 3140",
      folder: ["Week 4 (Sep 15 & 17)", "Lecture Slides:"],
      filename: "lec08.pdf",
    })).toBe("Canvas/FA26/ECE 3140/Week 4 (Sep 15 & 17)/Lecture Slides/lec08.pdf");
  });

  it("drops empty folder segments rather than creating a nameless directory", () => {
    expect(downloadPath({
      term: "FA26", course: "ECE 3140", folder: ["", "  "], filename: "a.pdf",
    })).toBe("Canvas/FA26/ECE 3140/a.pdf");
  });

  it("strips path separators out of a course name", () => {
    // Otherwise "ECE 3140/Lab" would silently create an extra folder level.
    const path = downloadPath({
      term: "FA26", course: "ECE 3140/Lab", folder: [], filename: "a.pdf",
    });
    expect(path.split("/")).toHaveLength(4);
  });

  it("cannot be made to escape the Downloads folder", () => {
    // chrome.downloads rejects any ".." component outright, so a course or file
    // name that looks like traversal must not survive sanitising.
    const path = downloadPath({
      term: "../..", course: "../etc", folder: [".."], filename: "../../passwd",
    });

    expect(path).not.toContain("..");
    expect(path.startsWith("Canvas/")).toBe(true);
    expect(path.split("/").every((segment) => segment !== "." && segment !== "..")).toBe(true);
  });

  it("removes characters Windows forbids", () => {
    const path = downloadPath({
      term: "FA26", course: 'Q: "why" <now>?', folder: [], filename: "a|b*c.pdf",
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

/**
 * A file in two modules.
 *
 * The rule: downloaded once, into the folder of whichever module comes first in
 * the instructor's order. The alternative — a copy in both folders — mirrors
 * Canvas's presentation more literally and was rejected, because the download
 * record is keyed by file id and holds *one* path. Two copies would mean the
 * record describes one of them and silently stops tracking the other, so the
 * "unchanged and still on disk" check would go wrong for a file plainly visible in
 * the folder. Presentation fidelity is worth less than the record being true.
 */
describe("dedupeByFirstOccurrence", () => {
  const file = (fileId: number, folder: string[]) => ({
    fileId, title: `f${fileId}.pdf`, folder, updatedAt: null,
  });

  it("keeps the first occurrence and drops the later one", () => {
    const deduped = dedupeByFirstOccurrence([
      file(1, ["Week 1"]),
      file(2, ["Week 1"]),
      file(1, ["Reference"]),
    ]);

    expect(deduped).toHaveLength(2);
    // "Week 1" came first in instructor order, so that is where it lands.
    expect(deduped[0]?.folder).toEqual(["Week 1"]);
  });

  it("leaves a list with no repeats untouched", () => {
    const items = [file(1, ["A"]), file(2, ["B"])];
    expect(dedupeByFirstOccurrence(items)).toEqual(items);
  });

  it("is what makes a repeated syllabus link download once", () => {
    const syllabus = file(500, ["Week 1"]);
    const items = Array.from({ length: 5 }, () => syllabus);
    expect(dedupeByFirstOccurrence(items)).toHaveLength(1);
  });
});

/**
 * The destination label, which is where a stray `file/` segment came from.
 *
 * The job's destination used to be built by asking for a *path* with an empty
 * filename. `safeSegment("", "file")` returns its fallback, and the fallback was
 * the word "file" — so a HIST 2369 download reported landing in
 * `…/Week 1 (Aug. 25 & 27)/file/`. Folder paths are now built by a function that
 * has no filename to get wrong.
 */
describe("downloadFolder", () => {
  it("builds a folder with no trailing filename segment", () => {
    expect(downloadFolder({
      term: "FA26", course: "HIST 2369", folder: ["Week 1 (Aug. 25 & 27)"],
    })).toBe("Canvas/FA26/HIST 2369/Week 1 (Aug. 25 & 27)");
  });

  it("never emits the word 'file' as a segment", () => {
    const folder = downloadFolder({ term: "FA26", course: "HIST 2369", folder: [] });
    expect(folder).toBe("Canvas/FA26/HIST 2369");
    expect(folder.split("/")).not.toContain("file");
  });

  it("uses 'untitled' rather than 'file' when a filename is genuinely missing", () => {
    // A generic word that looks like a real name is how a bug hides.
    expect(downloadPath({ term: "FA26", course: "C", folder: [], filename: "" }))
      .toBe("Canvas/FA26/C/untitled");
  });
});
