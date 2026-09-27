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
    expect(filesInModule(ece3140.modules[0]!)).toEqual([
      { fileId: 101, title: "lec08-uart.pdf" },
    ]);
  });

  it("collects across all modules of a course", () => {
    expect(filesInCourse(ece3030).map((f) => f.title)).toEqual([
      "notes-transmission-lines.pdf", "notes-waveguides.pdf",
    ]);
  });

  it("returns nothing for missing content", () => {
    expect(filesInCourse(undefined)).toEqual([]);
  });
});
