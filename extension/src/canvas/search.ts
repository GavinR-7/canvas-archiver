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
import type { DownloadRequestItem } from "@/src/lib/downloads";

/** What a download needs to know about one file. */
export type DownloadableFile = DownloadRequestItem;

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

        // Files linked from inside a page or assignment body are materials too,
        // and in a course like ECE 3250 they are the *only* materials. Searching
        // the visible rows alone would find nothing there.
        for (const item of section.items) {
          for (const embedded of item.embeddedFiles ?? []) {
            if (
              !matches(needle, embedded.title, embedded.filename, item.title, module.name) &&
              !courseMatches
            ) {
              continue;
            }

            hits.push({
              key: `embedded:${item.id}:${embedded.fileId}`,
              title: embedded.filename || embedded.title,
              kind: "File",
              courseId: course.id,
              courseCode,
              // The page is named as the context, because that is where the user
              // will look for it in Canvas.
              context: `${context} · ${item.title}`,
              htmlUrl: item.htmlUrl,
              fileId: embedded.fileId,
              size: null,
              postedAt: item.details?.createdAt ?? item.details?.updatedAt ?? null,
            });
          }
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

/**
 * Every downloadable file under a module, in instructor order, each carrying the
 * folder it belongs in.
 *
 * `folder` is the reason a course-level download can preserve structure at all.
 * The first segment is the module, the second a SubHeader inside it, so a file
 * lands in `…/<course>/Week 4/Lecture Slides/` exactly as the Modules page shows
 * it — and `relativeTo` lets a module download drop the module segment, since the
 * user asked for that module and not for a folder named after it inside itself.
 *
 * Includes files that are only *linked* from a Page or an Assignment description.
 * ECE 3250's modules contain no File rows at all — every item is a Page whose PDFs
 * are links in the body — so without `item.embeddedFiles` that course offers
 * nothing to download, which is what it did before.
 */
export function filesInModule(
  module: CourseContent["modules"][number],
  options: { includeModuleSegment?: boolean } = {},
): DownloadableFile[] {
  const includeModule = options.includeModuleSegment !== false;
  const out: DownloadableFile[] = [];

  for (const section of module.sections) {
    const folder = [
      ...(includeModule ? [module.name] : []),
      ...(section.header ? [section.header.title] : []),
    ];

    for (const item of section.items) {
      if (item.type === "File" && item.contentId !== null) {
        out.push({
          fileId: item.contentId,
          title: item.details?.displayName || item.title,
          folder,
          updatedAt: item.details?.updatedAt ?? item.details?.createdAt ?? null,
        });
      }

      // Files linked inside a page body or assignment description. They belong
      // beside the item that links them, not in a folder of their own: the page
      // is the presentation, the file is the material.
      for (const embedded of item.embeddedFiles ?? []) {
        out.push({
          fileId: embedded.fileId,
          title: embedded.filename || embedded.title,
          folder,
          updatedAt: item.details?.updatedAt ?? null,
        });
      }
    }
  }

  return out;
}

/**
 * Every downloadable file in a course, from whichever shape it has.
 *
 * Modules in instructor order, so `dedupeByFirstOccurrence` resolves a file that
 * appears twice to the earlier module — see `lib/downloads.ts` for that rule.
 */
export function filesInCourse(content: CourseContent | undefined): DownloadableFile[] {
  if (!content) return [];

  if (content.shape === "modules") {
    return content.modules.flatMap((module) => filesInModule(module));
  }

  const out: DownloadableFile[] = [];
  const walk = (node: NonNullable<CourseContent["fileTree"]>, folder: string[]) => {
    out.push(
      ...node.files.map((file) => ({
        fileId: file.id,
        title: file.displayName,
        folder,
        updatedAt: file.updatedAt ?? file.createdAt,
      })),
    );
    // The root folder's own name ("course files") is dropped: it is Canvas's
    // internal container, not something the instructor arranged.
    for (const child of node.folders) {
      walk(child, [...folder, child.folder.name]);
    }
  };
  if (content.fileTree) walk(content.fileTree, []);
  return out;
}
