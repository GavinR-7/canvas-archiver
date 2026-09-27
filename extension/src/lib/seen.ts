/**
 * "New since you last looked."
 *
 * Canvas has no notion of what this user has already seen, so it is tracked
 * locally: one timestamp for the last time the app was opened, and anything
 * Canvas created or updated after it counts as new.
 *
 * The timestamp advances when the **app** is opened, not when the side panel is.
 * The side panel exists to answer "what changed?" at a glance, and a panel that
 * cleared its own list the instant it rendered would be useless — you would see
 * the badge, open it, and watch the reason disappear.
 */

import type { Announcement, CourseContent, Course, ModuleItem } from "@/src/types/canvas";

const LAST_LOOKED_KEY = "seen.lastLookedAt";

/** Anything newer than this is "new". `null` on a first run. */
export async function getLastLooked(): Promise<string | null> {
  try {
    const stored = await chrome.storage.local.get(LAST_LOOKED_KEY);
    const value = stored[LAST_LOOKED_KEY];
    return typeof value === "string" ? value : null;
  } catch {
    return null;
  }
}

/** Record that the user has now looked. Called when the full app opens. */
export async function markLooked(at: Date = new Date()): Promise<void> {
  try {
    await chrome.storage.local.set({ [LAST_LOOKED_KEY]: at.toISOString() });
  } catch {
    /* A preference that fails to persist is not worth an error. */
  }
}

export type NewItemKind = "file" | "module" | "announcement" | "page" | "assignment";

export interface NewItem {
  key: string;
  kind: NewItemKind;
  title: string;
  courseCode: string;
  /** Module name, folder, or "announcement" — where it turned up. */
  context: string;
  at: string;
  htmlUrl: string;
}

/** The timestamp that decides novelty: when Canvas created or last changed it. */
function itemTimestamp(item: ModuleItem): string | null {
  return item.details?.createdAt ?? item.details?.updatedAt ?? null;
}

const KIND_FOR_ITEM: Partial<Record<ModuleItem["type"], NewItemKind>> = {
  File: "file",
  Page: "page",
  Assignment: "assignment",
};

/**
 * Everything that appeared since `since`, newest first.
 *
 * A `null` `since` returns nothing rather than everything. On a first run every
 * item in every course is technically new, and a list of four hundred entries
 * communicates less than an empty one.
 */
export function collectNewItems(
  courses: Course[],
  content: Record<string, CourseContent>,
  announcements: Announcement[],
  since: string | null,
  limit = 25,
): NewItem[] {
  if (!since) return [];
  const cutoff = new Date(since).getTime();
  if (Number.isNaN(cutoff)) return [];

  const byId = new Map(courses.map((course) => [course.id, course]));
  const label = (courseId: number) => {
    const course = byId.get(courseId);
    return course?.courseCode || course?.name || "";
  };

  const found: NewItem[] = [];

  for (const course of courses) {
    const courseContent = content[String(course.id)];
    if (!courseContent) continue;

    for (const module of courseContent.modules) {
      // A module created after the cutoff is itself news — a new week or topic
      // appearing is the single most useful thing to surface.
      for (const section of module.sections) {
        for (const item of section.items) {
          const kind = KIND_FOR_ITEM[item.type];
          const at = itemTimestamp(item);
          if (!kind || !at) continue;
          if (new Date(at).getTime() <= cutoff) continue;

          found.push({
            key: `item:${item.id}`,
            kind,
            title: item.title,
            courseCode: label(course.id),
            context: module.name,
            at,
            htmlUrl: item.htmlUrl,
          });
        }
      }
    }

    for (const file of courseContent.fileTree ? flattenFiles(courseContent) : []) {
      const at = file.createdAt ?? file.updatedAt;
      if (!at || new Date(at).getTime() <= cutoff) continue;
      found.push({
        key: `file:${file.id}`,
        kind: "file",
        title: file.displayName,
        courseCode: label(course.id),
        context: "Files",
        at,
        htmlUrl: file.htmlUrl,
      });
    }
  }

  for (const announcement of announcements) {
    if (!announcement.postedAt) continue;
    if (new Date(announcement.postedAt).getTime() <= cutoff) continue;
    found.push({
      key: `announcement:${announcement.id}`,
      kind: "announcement",
      title: announcement.title,
      courseCode: label(announcement.courseId),
      context: "Announcement",
      at: announcement.postedAt,
      htmlUrl: announcement.htmlUrl,
    });
  }

  return found
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
    .slice(0, limit);
}

function flattenFiles(content: CourseContent) {
  const out: NonNullable<CourseContent["fileTree"]>["files"] = [];
  const walk = (node: NonNullable<CourseContent["fileTree"]>) => {
    out.push(...node.files);
    node.folders.forEach(walk);
  };
  if (content.fileTree) walk(content.fileTree);
  return out;
}
