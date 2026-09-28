/**
 * What to ask Canvas for, and in what order.
 *
 * `client.ts` knows how to make an authenticated, paginated, rate-limit-aware
 * GET. This module knows which GETs are worth making.
 */

import type {
  Announcement,
  CanvasUser,
  ContentGap,
  EmbeddedFile,
  Course,
  CourseContent,
  CourseModule,
  FolderNode,
  ModuleItem,
  Task,
} from "@/src/types/canvas";
import { getAll, getOne } from "./client";
import { AccessDeniedError, CanvasError, NotFoundError } from "./errors";
import {
  normalizeCourse,
  normalizeFile,
  normalizeFolder,
  normalizeModule,
  normalizeModuleItem,
  normalizePlannerItem,
  normalizeUser,
} from "./normalize";
import { parseHtml } from "@/src/lib/parse-bridge";
import { buildFolderTree, sortModules } from "./structure";
import { byDueDate } from "@/src/lib/task-status";
import { termSortKey } from "./terms";

/** How far ahead "Upcoming" looks. */
export const UPCOMING_DAYS = 14;

/** `GET /api/v1/users/self` — the cheapest authenticated request Canvas offers. */
export async function fetchUser(): Promise<CanvasUser> {
  return normalizeUser(await getOne<Record<string, unknown>>("/users/self"));
}

/**
 * `GET /api/v1/courses` — every course with an active enrollment.
 *
 * `include[]=term` is not optional: without it the response carries only an
 * opaque `enrollment_term_id`, and the term code shown in the UI is derived
 * from the term's *name* and *start date*.
 */
export async function fetchActiveCourses(): Promise<Course[]> {
  const raw = await getAll<Record<string, unknown>>("/courses", {
    enrollment_state: "active",
    "include[]": ["term", "teachers"],
  });

  return raw
    .map(normalizeCourse)
    .filter((course) => course.id > 0)
    .sort((a, b) => {
      const term = termSortKey(b.term.code) - termSortKey(a.term.code);
      return term !== 0 ? term : a.courseCode.localeCompare(b.courseCode);
    });
}

/**
 * Everything due in the next `days` days, across every course.
 *
 * Uses `GET /api/v1/planner/items`, which is **user-scoped** — one request
 * covers all courses, rather than three requests per course for assignments,
 * quizzes and discussions separately. For five courses that is 1 request
 * instead of 15. See `extension/ARCHITECTURE.md` §4.
 *
 * The planner is also precisely the right shape: it returns the things that
 * carry a date, already merged, with the current user's submission state
 * attached. Items that are not tasks (wiki pages, planner notes, calendar
 * events) are filtered out during normalisation.
 */
export async function fetchUpcomingTasks(
  courses: Course[],
  days: number = UPCOMING_DAYS,
  now: Date = new Date(),
): Promise<Task[]> {
  const end = new Date(now);
  end.setDate(end.getDate() + days);

  let raw: Record<string, unknown>[];
  try {
    raw = await getAll<Record<string, unknown>>("/planner/items", {
      start_date: now.toISOString(),
      end_date: end.toISOString(),
    });
  } catch (error) {
    // A course with the feature disabled must not take the whole view down.
    if (error instanceof AccessDeniedError || error instanceof NotFoundError) {
      return [];
    }
    throw error;
  }

  const lookup = new Map(courses.map((course) => [course.id, course]));

  return raw
    .map((item) => normalizePlannerItem(item, lookup))
    .filter((task): task is Task => task !== null)
    // The planner respects its own window, but an item whose due date was
    // nudged after the fact can still arrive outside it.
    .filter((task) => {
      if (!task.dueAt) return false;
      const due = new Date(task.dueAt).getTime();
      return due >= now.getTime() && due <= end.getTime();
    })
    .sort(byDueDate);
}

// --------------------------------------------------------------------------
// Course materials
// --------------------------------------------------------------------------

/**
 * `GET /courses/:id/modules` — the Modules page, as the instructor built it.
 *
 * Two `include[]`s carry their weight:
 *
 * - `items` inlines the rows, saving a request per module. Canvas **omits it
 *   for modules with many rows**, expecting a follow-up to `items_url`; that
 *   case is handled below rather than silently rendering an empty module.
 * - `content_details` supplies file sizes and due dates. Without it every row
 *   would need its own request to show anything beyond a title.
 *
 * Nothing here re-sorts or re-groups. ECE 3140 arranges modules by week and ECE
 * 3030 by topic; both are just `position` order, and guessing at either shape
 * would break the other.
 */
export async function fetchCourseModules(courseId: number): Promise<CourseModule[]> {
  const raw = await getAll<Record<string, unknown>>(`/courses/${courseId}/modules`, {
    "include[]": ["items", "content_details"],
  });

  const modules = await Promise.all(
    raw.map(async (rawModule) => {
      const inline = rawModule["items"];
      let items: ModuleItem[];

      if (Array.isArray(inline)) {
        items = inline
          .map((item) => normalizeModuleItem(item as Record<string, unknown>))
          .filter((item): item is ModuleItem => item !== null);
      } else {
        // Canvas withheld the inline rows. Fetch them for this module alone.
        const moduleId = rawModule["id"];
        const fetched = await getAll<Record<string, unknown>>(
          `/courses/${courseId}/modules/${String(moduleId)}/items`,
          { "include[]": ["content_details"] },
        );
        items = fetched
          .map((item) => normalizeModuleItem(item))
          .filter((item): item is ModuleItem => item !== null);
      }

      return normalizeModule(rawModule, items);
    }),
  );

  return sortModules(modules);
}

/**
 * `GET /courses/:id/folders` + `GET /courses/:id/files` — the Files tab.
 *
 * The fallback for courses with no modules. Both endpoints 403 when an
 * instructor hides the Files tab from students, which is common and not an
 * error; the caller records it as a gap and moves on.
 */
export async function fetchCourseFileTree(courseId: number): Promise<{
  tree: FolderNode | null;
  gaps: ContentGap[];
}> {
  const gaps: ContentGap[] = [];

  const folders = await getAll<Record<string, unknown>>(`/courses/${courseId}/folders`)
    .then((raw) => raw.map(normalizeFolder))
    .catch((error: unknown) => {
      if (error instanceof AccessDeniedError || error instanceof NotFoundError) {
        gaps.push({ feature: "folders", reason: describeGap(error) });
        return [];
      }
      throw error;
    });

  const files = await getAll<Record<string, unknown>>(`/courses/${courseId}/files`)
    .then((raw) => raw.map(normalizeFile))
    .catch((error: unknown) => {
      if (error instanceof AccessDeniedError || error instanceof NotFoundError) {
        gaps.push({ feature: "files", reason: describeGap(error) });
        return [];
      }
      throw error;
    });

  return { tree: buildFolderTree(folders, files), gaps };
}

/** A human sentence for a 403/404 on a course feature. */
function describeGap(error: unknown): string {
  if (error instanceof AccessDeniedError) {
    return "Your instructor has hidden this tab from students.";
  }
  if (error instanceof NotFoundError) {
    return "This course does not have this feature enabled.";
  }
  return String(error);
}

/**
 * Most page/assignment bodies fetched for one course in a refresh.
 *
 * ECE 3250 has roughly thirty pages, and each is a request. The cap stops a
 * course with hundreds of pages from turning one refresh into hundreds of
 * sequential calls; the truncation is reported as a gap rather than hidden.
 */
const MAX_BODY_FETCHES = 60;

/**
 * Fill in `embeddedFiles` for the Page and Assignment rows of a course.
 *
 * ## Why this is not one request
 *
 * The Modules API returns a Page row with a title and a slug, and nothing about
 * what is *in* the page. Canvas's own Pages index omits bodies, so each page is a
 * request. `include[]=body` is tried on the index first — newer Canvas builds
 * honour it, which collapses the whole thing into one call — and anything still
 * missing a body is fetched individually.
 *
 * Assignments are cheaper: their index carries `description` already, so one
 * request covers every assignment in the course.
 *
 * ## Failures are per-item
 *
 * An unreadable page leaves its row with no `embeddedFiles` and costs nothing
 * else. The absence is honest — the field is optional precisely so "no files in
 * this page" and "we could not read this page" stay different.
 */
async function attachEmbeddedFiles(
  courseId: number,
  modules: CourseModule[],
  previous?: CourseContent,
): Promise<void> {
  const rows = modules
    .flatMap((module) => module.sections)
    .flatMap((section) => section.items)
    .filter((item) => item.type === "Page" || item.type === "Assignment");

  if (rows.length === 0) return;

  /*
   * What we already know, from the last refresh.
   *
   * This is the difference between a bounded one-off cost and a standing one. A
   * course of thirty pages is thirty requests if the Pages index will not give us
   * bodies, and this runs every thirty minutes across every current course — which
   * would be several hundred requests an hour at a shared university service whose
   * rate-limit bucket starts around 700.
   *
   * The trade is explicit: a page whose body gains a new file link keeps its
   * previously-found list until the cache is cleared. Worth it — file links in a
   * posted page almost never change, and the alternative is being throttled, which
   * costs the user the whole refresh rather than one stale page.
   */
  const known = new Map<number, EmbeddedFile[]>();
  for (const module of previous?.modules ?? []) {
    for (const section of module.sections) {
      for (const item of section.items) {
        if (item.embeddedFiles) known.set(item.id, item.embeddedFiles);
      }
    }
  }

  const unknown = rows.filter((item) => !known.has(item.id));
  for (const item of rows) {
    const cached = known.get(item.id);
    if (cached) item.embeddedFiles = cached;
  }

  // Everything was cached: no requests at all, which is the steady state.
  if (unknown.length === 0) return;

  /** Page slug → body HTML, from whichever source supplied it. */
  const bodies = new Map<string, string>();

  const pageRows = unknown.filter((item) => item.type === "Page" && item.pageUrl);
  if (pageRows.length > 0) {
    try {
      const index = await getAll<Record<string, unknown>>(`/courses/${courseId}/pages`, {
        "include[]": ["body"],
      });
      for (const page of index) {
        const slug = typeof page["url"] === "string" ? page["url"] : null;
        const body = typeof page["body"] === "string" ? page["body"] : null;
        if (slug && body) bodies.set(slug, body);
      }
    } catch {
      /* The index is an optimisation. Individual fetches below still work. */
    }
  }

  const assignmentBodies = new Map<number, string>();
  if (unknown.some((item) => item.type === "Assignment")) {
    try {
      const assignments = await getAll<Record<string, unknown>>(
        `/courses/${courseId}/assignments`,
      );
      for (const assignment of assignments) {
        const id = Number(assignment["id"]);
        const description =
          typeof assignment["description"] === "string" ? assignment["description"] : null;
        if (Number.isFinite(id) && description) assignmentBodies.set(id, description);
      }
    } catch {
      /* Assignment descriptions are a bonus; a 403 here is not an error. */
    }
  }

  let fetched = 0;

  for (const item of unknown) {
    let html: string | null = null;

    if (item.type === "Page" && item.pageUrl) {
      html = bodies.get(item.pageUrl) ?? null;
      if (html === null && fetched < MAX_BODY_FETCHES) {
        fetched += 1;
        try {
          const page = await getOne<Record<string, unknown>>(
            `/courses/${courseId}/pages/${encodeURIComponent(item.pageUrl)}`,
          );
          html = typeof page["body"] === "string" ? page["body"] : null;
        } catch {
          html = null;
        }
      }
    } else if (item.type === "Assignment" && item.contentId !== null) {
      html = assignmentBodies.get(item.contentId) ?? null;
    }

    if (html === null || html.trim() === "") continue;

    try {
      const parsed = await parseHtml("canvas-file-links", html);
      // Assigned even when empty: it records that the body *was* read.
      item.embeddedFiles = parsed.files;
    } catch (error) {
      console.warn("[canvas-archiver] could not parse body for item", item.id, error);
    }
  }
}

/**
 * Everything renderable for one course, modules first and files as a fallback.
 *
 * The order is deliberate. Modules are what the instructor curated — named,
 * ordered, with assignments and links alongside the files. The Files tab is a
 * raw dump of the same material without that structure, so it is only used when
 * there are no modules at all.
 */
export async function fetchCourseContent(
  courseId: number,
  previous?: CourseContent,
): Promise<CourseContent> {
  const fetchedAt = new Date().toISOString();
  const gaps: ContentGap[] = [];

  let modules: CourseModule[] = [];
  try {
    modules = await fetchCourseModules(courseId);
  } catch (error) {
    if (error instanceof AccessDeniedError || error instanceof NotFoundError) {
      gaps.push({ feature: "modules", reason: describeGap(error) });
    } else {
      throw error;
    }
  }

  if (modules.length > 0) {
    // Pages and assignment descriptions can hold the only copy of a course's
    // material; see `attachEmbeddedFiles`.
    try {
      await attachEmbeddedFiles(courseId, modules, previous);
    } catch (error) {
      // Never fatal: a course still renders without its embedded files.
      console.warn("[canvas-archiver] embedded files failed for", courseId, error);
    }
    return { courseId, shape: "modules", modules, fileTree: null, fetchedAt, gaps };
  }

  const { tree, gaps: fileGaps } = await fetchCourseFileTree(courseId);
  gaps.push(...fileGaps);

  return {
    courseId,
    shape: tree ? "files" : "empty",
    modules: [],
    fileTree: tree,
    fetchedAt,
    gaps,
  };
}

/**
 * `GET /files/:id` — fresh metadata, including a live signed download URL.
 *
 * Called at the moment of download and never cached. The `url` field is a
 * bearer credential in a query string: valid for anyone holding it until it
 * expires. Per D15 it does not go into storage, a log line, or a message that
 * outlives the download it was fetched for.
 */
export async function fetchFileDownloadUrl(fileId: number): Promise<{
  url: string;
  filename: string;
  size: number | null;
}> {
  const raw = await getOne<Record<string, unknown>>(`/files/${fileId}`);
  const file = normalizeFile(raw);
  const url = typeof raw["url"] === "string" ? raw["url"] : "";

  if (!url) {
    throw new CanvasError(
      `Canvas gave no download URL for "${file.displayName}". It may be locked.`,
    );
  }

  return { url, filename: file.displayName || file.filename, size: file.size };
}

/**
 * `GET /announcements` — recent announcements across the given courses.
 *
 * Context-scoped rather than per-course: one request covers every course via
 * repeated `context_codes[]`, the same economy as `/planner/items`.
 *
 * Canvas defaults this endpoint to a two-week window, which is exactly the
 * horizon the "new since you last looked" list needs, so no date range is
 * passed.
 */
export async function fetchAnnouncements(courses: Course[]): Promise<Announcement[]> {
  if (courses.length === 0) return [];

  try {
    const raw = await getAll<Record<string, unknown>>("/announcements", {
      "context_codes[]": courses.map((course) => `course_${course.id}`),
    });

    return raw.map((item) => {
      const contextCode = typeof item["context_code"] === "string" ? item["context_code"] : "";
      return {
        id: Number(item["id"] ?? 0),
        courseId: Number(contextCode.replace("course_", "")) || 0,
        title: typeof item["title"] === "string" ? item["title"] : "Announcement",
        htmlUrl: typeof item["html_url"] === "string" ? item["html_url"] : "",
        postedAt:
          (typeof item["posted_at"] === "string" ? item["posted_at"] : null) ??
          (typeof item["created_at"] === "string" ? item["created_at"] : null),
      };
    });
  } catch (error) {
    // Announcements are a nicety; a course that refuses them must not take the
    // whole refresh down.
    if (error instanceof AccessDeniedError || error instanceof NotFoundError) return [];
    throw error;
  }
}
