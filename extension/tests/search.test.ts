import { describe, expect, it } from "vitest";
import { filesInCourse, filesInModule, searchMaterials } from "@/src/canvas/search";
import { groupModuleItems } from "@/src/canvas/structure";
import type { Course, CourseContent, ModuleItem } from "@/src/types/canvas";

const course = (id: number, code: string, name: string) =>
  ({ id, courseCode: code, name, term: { code: "FA26" } } as Course);

function item(id: number, position: number, title: string, type: ModuleItem["type"] = "File"): ModuleItem {
  return {
    id, type, title, position, indent: 0,
    htmlUrl: `https://canvas.cornell.edu/items/${id}`,
    contentId: id, pageUrl: null, externalUrl: null, published: true,
    details: { size: 1000, displayName: title, createdAt: "2026-09-20T00:00:00Z",
               updatedAt: null, dueAt: null, unlockAt: null, lockAt: null,
               pointsPossible: null, lockedForUser: false, lockExplanation: null },
  };
}

const ece3140: CourseContent = {
  courseId: 1, shape: "modules", fileTree: null, fetchedAt: "", gaps: [],
  modules: [
    {
      id: 10, name: "Week 4 — Serial I/O", position: 4, published: true,
      state: "unlocked", unlockAt: null, itemCount: 2,
      sections: groupModuleItems([
        item(100, 1, "Lecture Slides:", "SubHeader"),
        item(101, 2, "lec08-uart.pdf"),
        item(102, 3, "Lab 3 — UART Driver", "Assignment"),
      ]),
    },
  ],
};

const ece3030: CourseContent = {
  courseId: 2, shape: "modules", fileTree: null, fetchedAt: "", gaps: [],
  modules: [
    {
      id: 20, name: "Course Notes", position: 1, published: true,
      state: "unlocked", unlockAt: null, itemCount: 2,
      sections: groupModuleItems([
        item(200, 1, "notes-transmission-lines.pdf"),
        item(201, 2, "notes-waveguides.pdf"),
      ]),
    },
  ],
};

const courses = [course(1, "ECE 3140", "Embedded Systems"), course(2, "ECE 3030", "Electromagnetics")];
const content = { "1": ece3140, "2": ece3030 };

describe("searchMaterials", () => {
  it("matches a filename fragment across courses", () => {
    const hits = searchMaterials(courses, content, "uart");
    expect(hits.map((h) => h.title)).toEqual(["lec08-uart.pdf", "Lab 3 — UART Driver"]);
  });

  it("is case-insensitive", () => {
    expect(searchMaterials(courses, content, "UART")).toHaveLength(2);
  });

  it("carries the module and subheader as context", () => {
    const [hit] = searchMaterials(courses, content, "lec08");
    expect(hit?.context).toBe("Week 4 — Serial I/O · Lecture Slides:");
    expect(hit?.courseCode).toBe("ECE 3140");
  });

  it("matches on the module name too", () => {
    const hits = searchMaterials(courses, content, "course notes");
    expect(hits.map((h) => h.title)).toEqual([
      "notes-transmission-lines.pdf", "notes-waveguides.pdf",
    ]);
  });

  it("matches everything in a course when the course code matches", () => {
    expect(searchMaterials(courses, content, "3030")).toHaveLength(2);
  });

  it("returns nothing for a query under two characters", () => {
    // One letter matches most of a course; that is noise, not a search.
    expect(searchMaterials(courses, content, "a")).toEqual([]);
    expect(searchMaterials(courses, content, "")).toEqual([]);
    expect(searchMaterials(courses, content, "   ")).toEqual([]);
  });

  it("never returns a SubHeader as a result", () => {
    // A heading is context for its items, not a thing you can open.
    const hits = searchMaterials(courses, content, "lecture slides");
    expect(hits.every((h) => h.kind !== "SubHeader")).toBe(true);
  });

  it("exposes fileId only for files, so only files offer download", () => {
    const hits = searchMaterials(courses, content, "uart");
    const file = hits.find((h) => h.kind === "File");
    const assignment = hits.find((h) => h.kind === "Assignment");
    expect(file?.fileId).toBe(101);
    expect(assignment?.fileId).toBeNull();
  });

  it("skips courses with no fetched content rather than throwing", () => {
    expect(searchMaterials(courses, {}, "uart")).toEqual([]);
  });
});

describe("filesInModule / filesInCourse", () => {
  it("collects only downloadable files, in instructor order", () => {
    expect(filesInModule(ece3140.modules[0]!).map((f) => f.title)).toEqual([
      "lec08-uart.pdf",
    ]);
  });

  /**
   * The acceptance test for a structured course download.
   *
   * A file's folder is module, then SubHeader. This is what makes ECE 3140's
   * "Lecture Slides:" a directory on disk rather than a lost grouping, and it is
   * the piece that was missing: a job used to carry one folder for every file it
   * wrote, so a course download *could not* express this.
   */
  it("gives each file its module and SubHeader as folder segments", () => {
    expect(filesInModule(ece3140.modules[0]!)[0]).toMatchObject({
      fileId: 101,
      folder: ["Week 4 — Serial I/O", "Lecture Slides:"],
    });
  });

  it("drops the module segment when the module itself is what was asked for", () => {
    // Downloading one module must not nest it inside a folder of its own name.
    expect(
      filesInModule(ece3140.modules[0]!, { includeModuleSegment: false })[0]?.folder,
    ).toEqual(["Lecture Slides:"]);
  });

  it("carries updated_at, which is how a repeat download knows to skip", () => {
    // `details.updatedAt` is null in this fixture, so createdAt stands in — the
    // point is that *something* comparable travels with the file.
    expect(filesInModule(ece3140.modules[0]!)[0]?.updatedAt).toBe("2026-09-20T00:00:00Z");
  });

  it("collects across all modules of a course", () => {
    expect(filesInCourse(ece3030).map((f) => f.title)).toEqual([
      "notes-transmission-lines.pdf", "notes-waveguides.pdf",
    ]);
  });

  it("keeps each module's own folder in a whole-course download", () => {
    expect(filesInCourse(ece3030).map((f) => f.folder)).toEqual([
      ["Course Notes"], ["Course Notes"],
    ]);
  });

  it("returns nothing for missing content", () => {
    expect(filesInCourse(undefined)).toEqual([]);
  });
});

/**
 * ECE 3250: every module item is a Page, and the PDFs are links in the page body.
 *
 * Before `embeddedFiles`, this course reported no files at all and offered no
 * Download button — the extension faithfully showed what the Modules API said and
 * was useless for it.
 */
describe("files embedded in pages", () => {
  const page = (id: number, title: string, files: { fileId: number; title: string; filename: string | null }[]) => {
    const row = item(id, id, title, "Page");
    row.pageUrl = title.toLowerCase().replace(/\s+/g, "-");
    row.embeddedFiles = files;
    return row;
  };

  const ece3250: CourseContent = {
    courseId: 3, shape: "modules", fileTree: null, fetchedAt: "", gaps: [],
    modules: [
      {
        id: 30, name: "Unit 2 — Monographs", position: 2, published: true,
        state: "unlocked", unlockAt: null, itemCount: 2,
        sections: groupModuleItems([
          page(300, "Monograph draft of 20 August 2022", [
            { fileId: 900, title: "Monograph draft of 20 August 2022", filename: "Monograph_20Aug22.pdf" },
          ]),
          page(301, "Reading list", []),
        ]),
      },
    ],
  };

  it("offers the linked file for download, named by its filename", () => {
    expect(filesInCourse(ece3250)).toEqual([
      {
        fileId: 900,
        title: "Monograph_20Aug22.pdf",
        folder: ["Unit 2 — Monographs"],
        updatedAt: null,
      },
    ]);
  });

  it("makes the linked file searchable, with the page as its context", () => {
    const hits = searchMaterials(
      [course(3, "ECE 3250", "Mathematics of Signal and System Design")],
      { "3": ece3250 },
      "monograph_20aug",
    );
    expect(hits.map((h) => ({ title: h.title, fileId: h.fileId }))).toEqual([
      { title: "Monograph_20Aug22.pdf", fileId: 900 },
    ]);
    expect(hits[0]?.context).toBe(
      "Unit 2 — Monographs · Monograph draft of 20 August 2022",
    );
  });

  it("a page with no linked files contributes nothing", () => {
    // `embeddedFiles: []` records that the body *was* read and held no files —
    // distinct from the field being absent, which means we never looked.
    expect(filesInCourse(ece3250).filter((f) => f.fileId === 301)).toEqual([]);
  });
});
