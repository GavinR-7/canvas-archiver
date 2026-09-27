/**
 * Search across every material in every current course.
 *
 * Pure logic. Matching is deliberately simple — case-insensitive substring over
 * the title, the module or folder it sits in, and the course code — because the
 * thing a student actually types is a fragment of a filename they half
 * remember. Fuzzy scoring would rank "Lecture 2" above "Lecture 12" for the
 * query "12", which is worse than useless in a list of numbered slides.
 *
 * Results keep their Canvas context so a hit can be shown as
 * "ECE 3140 · Week 5 · Lecture 11 — DMA.pdf" rather than a bare filename.
 */

import type { Course, CourseContent, CourseFile, ModuleItem } from "@/src/types/canvas";

export interface SearchHit {
  key: string;
  title: string;
  /** Canvas's type name for a module row, or `"File"` for a Files-tab hit. */
  kind: ModuleItem["type"];
  courseId: number;
  courseCode: string;
  /** Module name, or folder path for Files-tab results. */
  context: string;
  htmlUrl: string;
  /** Present for files, so a hit can be downloaded directly from the results. */
  fileId: number | null;
  size: number | null;
  postedAt: string | null;
}

/** Normalised haystack: lower-cased, whitespace collapsed. */
function fold(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function matches(needle: string, ...haystacks: (string | null | undefined)[]): boolean {
  return haystacks.some((hay) => hay && fold(hay).includes(needle));
}

/**
 * Find materials matching `query`.
 *
 * An empty or one-character query returns nothing: a single letter matches most
 * of a course and the result is noise, not a search.
 */
export function searchMaterials(
  courses: Course[],
  content: Record<string, CourseContent>,
  query: string,
  limit = 100,
): SearchHit[] {
  const needle = fold(query);
  if (needle.length < 2) return [];

  const hits: SearchHit[] = [];

  for (const course of courses) {
    const courseContent = content[String(course.id)];
    if (!courseContent) continue;

    const courseCode = course.courseCode || course.name;
    const courseMatches = matches(needle, courseCode, course.name);

    for (const module of courseContent.modules) {
      for (const section of module.sections) {
        // A subheader is context for its items, not a result of its own.
        const context = section.header
          ? `${module.name} · ${section.header.title}`
          : module.name;

        for (const item of section.items) {
          if (
            !matches(needle, item.title, item.details?.displayName, module.name, section.header?.title) &&
            !courseMatches
          ) {
            continue;
          }

          hits.push({
            key: `item:${item.id}`,
            title: item.title,
            kind: item.type,
            courseId: course.id,
            courseCode,
            context,
            htmlUrl: item.htmlUrl,
            fileId: item.type === "File" ? item.contentId : null,
            size: item.details?.size ?? null,
            postedAt: item.details?.createdAt ?? item.details?.updatedAt ?? null,
          });
        }
      }
    }

    // Files-tab courses have no modules; walk the folder tree instead.
    if (courseContent.fileTree) {
      const walk = (node: NonNullable<CourseContent["fileTree"]>, path: string) => {
        for (const file of node.files) {
          if (!matches(needle, file.displayName, file.filename, path) && !courseMatches) continue;
          hits.push(fileHit(file, course.id, courseCode, path || "Files"));
        }
        for (const child of node.folders) {
          walk(child, path ? `${path} · ${child.folder.name}` : child.folder.name);
        }
      };
      walk(courseContent.fileTree, "");
    }
  }

  return hits.slice(0, limit);
}

function fileHit(
  file: CourseFile,
  courseId: number,
  courseCode: string,
  context: string,
): SearchHit {
  return {
    key: `file:${file.id}`,
    title: file.displayName,
    kind: "File",
    courseId,
    courseCode,
    context,
    htmlUrl: file.htmlUrl,
    fileId: file.id,
    size: file.size,
    postedAt: file.createdAt ?? file.updatedAt,
  };
}

/** Every downloadable file under a module, in instructor order. */
export function filesInModule(module: CourseContent["modules"][number]) {
  return module.sections
    .flatMap((section) => section.items)
    .filter((item) => item.type === "File" && item.contentId !== null)
    .map((item) => ({ fileId: item.contentId as number, title: item.title }));
}

/** Every downloadable file in a course, from whichever shape it has. */
export function filesInCourse(content: CourseContent | undefined) {
  if (!content) return [];
  if (content.shape === "modules") {
    return content.modules.flatMap(filesInModule);
  }
  const out: { fileId: number; title: string }[] = [];
  const walk = (node: NonNullable<CourseContent["fileTree"]>) => {
    out.push(...node.files.map((f) => ({ fileId: f.id, title: f.displayName })));
    node.folders.forEach(walk);
  };
  if (content.fileTree) walk(content.fileTree);
  return out;
}
