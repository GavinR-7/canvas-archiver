/**
 * Module structure.
 *
 * The two fixtures below are the acceptance cases in miniature: one course
 * arranged by week with inline "Lecture Slides:" subheaders, one arranged by
 * topic with no subheaders at all. Any heuristic that suited one would
 * misrepresent the other, which is why there is no heuristic — only `position`.
 */

import { describe, expect, it } from "vitest";
import { buildFolderTree, countFiles, flattenTree, groupModuleItems, sortModules } from "@/src/canvas/structure";
import type { CourseFile, CourseFolder, CourseModule, ModuleItem } from "@/src/types/canvas";

function item(over: Partial<ModuleItem> & { id: number; position: number }): ModuleItem {
  return {
    type: "File", title: `Item ${over.id}`, indent: 0,
    htmlUrl: "https://canvas.cornell.edu/x", contentId: over.id,
    pageUrl: null, externalUrl: null, published: true, details: null,
    ...over,
  };
}

describe("groupModuleItems", () => {
  it("returns one unnamed section for a module with no subheaders", () => {
    // ECE 3030's shape: topic modules, flat lists inside.
    const sections = groupModuleItems([
      item({ id: 1, position: 1, title: "Notes 1.pdf" }),
      item({ id: 2, position: 2, title: "Notes 2.pdf" }),
    ]);

    expect(sections).toHaveLength(1);
    expect(sections[0]!.header).toBeNull();
    expect(sections[0]!.items.map((i) => i.title)).toEqual(["Notes 1.pdf", "Notes 2.pdf"]);
  });

  it("starts a new section at each subheader", () => {
    // ECE 3140's shape: a week module with inline headings.
    const sections = groupModuleItems([
      item({ id: 1, position: 1, type: "Page", title: "Overview" }),
      item({ id: 2, position: 2, type: "SubHeader", title: "Lecture Slides:" }),
      item({ id: 3, position: 3, title: "lec08-uart.pdf" }),
      item({ id: 4, position: 4, title: "lec09-spi.pdf" }),
      item({ id: 5, position: 5, type: "SubHeader", title: "Lab:" }),
      item({ id: 6, position: 6, type: "Assignment", title: "Lab 3" }),
    ]);

    expect(sections.map((s) => s.header?.title ?? null)).toEqual([
      null, "Lecture Slides:", "Lab:",
    ]);
    expect(sections[1]!.items.map((i) => i.title)).toEqual(["lec08-uart.pdf", "lec09-spi.pdf"]);
    expect(sections[2]!.items.map((i) => i.title)).toEqual(["Lab 3"]);
  });

  it("does not emit a blank leading section when a module opens with a subheader", () => {
    const sections = groupModuleItems([
      item({ id: 1, position: 1, type: "SubHeader", title: "Readings:" }),
      item({ id: 2, position: 2, title: "chapter-1.pdf" }),
    ]);

    expect(sections).toHaveLength(1);
    expect(sections[0]!.header?.title).toBe("Readings:");
  });

  it("keeps an empty subheader, because an empty heading is information", () => {
    // "Lecture Slides:" with nothing under it means slides are not posted yet.
    const sections = groupModuleItems([
      item({ id: 1, position: 1, type: "SubHeader", title: "Lecture Slides:" }),
    ]);

    expect(sections).toHaveLength(1);
    expect(sections[0]!.items).toEqual([]);
  });

  it("obeys position rather than array order", () => {
    // Canvas does not promise the array is sorted.
    const sections = groupModuleItems([
      item({ id: 3, position: 3, title: "third" }),
      item({ id: 1, position: 1, title: "first" }),
      item({ id: 2, position: 2, title: "second" }),
    ]);

    expect(sections[0]!.items.map((i) => i.title)).toEqual(["first", "second", "third"]);
  });

  it("preserves every item type, including external links and tools", () => {
    const sections = groupModuleItems([
      item({ id: 1, position: 1, type: "File" }),
      item({ id: 2, position: 2, type: "Page" }),
      item({ id: 3, position: 3, type: "Assignment" }),
      item({ id: 4, position: 4, type: "Quiz" }),
      item({ id: 5, position: 5, type: "Discussion" }),
      item({ id: 6, position: 6, type: "ExternalUrl" }),
      item({ id: 7, position: 7, type: "ExternalTool" }),
    ]);

    expect(sections[0]!.items.map((i) => i.type)).toEqual([
      "File", "Page", "Assignment", "Quiz", "Discussion", "ExternalUrl", "ExternalTool",
    ]);
  });

  it("handles an empty module", () => {
    expect(groupModuleItems([])).toEqual([]);
  });
});

describe("sortModules", () => {
  it("orders by position, not by name", () => {
    // Crucially: "Week 10" must not sort before "Week 2".
    const modules = [
      { id: 3, name: "Week 10", position: 10 },
      { id: 1, name: "Week 2", position: 2 },
      { id: 2, name: "Week 9", position: 9 },
    ] as CourseModule[];

    expect(sortModules(modules).map((m) => m.name)).toEqual(["Week 2", "Week 9", "Week 10"]);
  });

  it("leaves topic-named modules in the instructor's order", () => {
    const modules = [
      { id: 1, name: "Course Notes", position: 1 },
      { id: 2, name: "Lecture Slides", position: 2 },
      { id: 3, name: "Texts", position: 3 },
      { id: 4, name: "Discussions", position: 4 },
    ] as CourseModule[];

    expect(sortModules(modules).map((m) => m.name)).toEqual([
      "Course Notes", "Lecture Slides", "Texts", "Discussions",
    ]);
  });
});

describe("buildFolderTree", () => {
  const folder = (id: number, name: string, parent: number | null, full: string): CourseFolder =>
    ({ id, name, fullName: full, parentFolderId: parent });
  const file = (id: number, name: string, folderId: number): CourseFile =>
    ({
      id, displayName: name, filename: name, contentType: "application/pdf",
      size: 100, createdAt: null, updatedAt: null,
      htmlUrl: "", folderId, locked: false,
    });

  it("nests folders under their parent and attaches files", () => {
    const tree = buildFolderTree(
      [
        folder(1, "course files", null, "course files"),
        folder(2, "lectures", 1, "course files/lectures"),
        folder(3, "psets", 1, "course files/psets"),
      ],
      [file(10, "a.pdf", 2), file(11, "b.pdf", 3), file(12, "syllabus.pdf", 1)],
    );

    expect(tree?.folder.name).toBe("course files");
    expect(tree?.files.map((f) => f.displayName)).toEqual(["syllabus.pdf"]);
    expect(tree?.folders.map((f) => f.folder.name)).toEqual(["lectures", "psets"]);
    expect(countFiles(tree)).toBe(3);
  });

  it("attaches an orphan to the root rather than dropping its files", () => {
    // Permissions can hide an intermediate folder; its children must survive.
    const tree = buildFolderTree(
      [folder(1, "course files", null, "course files"), folder(9, "hidden-child", 99, "?/hidden-child")],
      [file(10, "kept.pdf", 9)],
    );

    expect(flattenTree(tree).map((f) => f.displayName)).toEqual(["kept.pdf"]);
  });

  it("returns null when there are no folders at all", () => {
    expect(buildFolderTree([], [])).toBeNull();
  });

  it("copes with no explicit root by taking the shallowest folder", () => {
    const tree = buildFolderTree(
      [folder(2, "lectures", 1, "course files/lectures")],
      [file(10, "a.pdf", 2)],
    );
    expect(tree?.folder.name).toBe("lectures");
  });
});
