/**
 * What to ask Gradescope for, and in what order.
 *
 * `client.ts` knows how to fetch a page; `parse.ts` knows how to read one. This
 * module decides which pages are worth fetching, and it is deliberately stingy:
 * Gradescope is a shared service with no API and no rate-limit header to tell us
 * how close we are to annoying it, so requests are sequential and bounded.
 *
 * ## The window looks backwards as well as forwards
 *
 * Canvas's planner is asked for `now → now + 14 days`, because that is what
 * "upcoming" means. Gradescope's table is a whole term at once, and past work is
 * worth keeping for two weeks back for one reason: **a missed Gradescope deadline
 * is invisible in Canvas**, which is the entire problem this integration exists to
 * fix. Recently submitted work stays too, so "did my submission register?" has an
 * answer.
 */

import type { Course, Task } from "@/src/types/canvas";
import type { PersonalLayer } from "@/src/types/overlay";
import { parseHtml } from "@/src/lib/parse-bridge";
import { byDueDate } from "@/src/lib/task-status";
import { fetchGradescopePage } from "./client";
import { GradescopeSignedOutError } from "./errors";
import { matchCourses, type CourseMatch } from "./mapping";
import type { GradescopeCourse } from "./parse";
import { toTask } from "./tasks";

/** How far ahead Gradescope tasks are kept. Matches Canvas's planner window. */
export const GRADESCOPE_AHEAD_DAYS = 14;

/** How far back. See the module docstring: a missed deadline must not vanish. */
export const GRADESCOPE_BEHIND_DAYS = 14;

/**
 * Most courses whose assignment tables are fetched in one refresh.
 *
 * A bound, not a target. Five current courses is the real case; this stops a
 * pathological account from issuing fifty sequential requests to a service that
 * has not agreed to any of this.
 */
const MAX_COURSE_FETCHES = 8;

export type GradescopeState = "connected" | "signed-out" | "error";

export interface GradescopeReport {
  state: GradescopeState;
  /** Every Gradescope course, so Settings can offer the manual override. */
  courses: GradescopeCourse[];
  matches: CourseMatch[];
  /** Courses whose assignment table could not be read, by Gradescope id. */
  failed: string[];
  /** What was matched, so a markup change surfaces as a named zero. */
  hits: Record<string, number>;
  message: string | null;
  fetchedAt: string;
}

export interface GradescopeFetch {
  tasks: Task[];
  report: GradescopeReport;
}

function emptyReport(
  state: GradescopeState,
  message: string | null,
): GradescopeReport {
  return {
    state,
    courses: [],
    matches: [],
    failed: [],
    hits: {},
    message,
    fetchedAt: new Date().toISOString(),
  };
}

/**
 * Read everything due on Gradescope.
 *
 * Never throws for an expected condition. A signed-out session and an unreadable
 * page are both *results*, reported as state, because the caller has to tell the
 * user which one happened — and because a thrown error here would take the whole
 * Canvas refresh down with it.
 */
export async function fetchGradescope(
  canvasCourses: Course[],
  layer: PersonalLayer,
  now: Date = new Date(),
): Promise<GradescopeFetch> {
  let courseListHtml: string;
  try {
    courseListHtml = (await fetchGradescopePage("/account")).html;
  } catch (error) {
    if (error instanceof GradescopeSignedOutError) {
      return { tasks: [], report: emptyReport("signed-out", error.message) };
    }
    return {
      tasks: [],
      report: emptyReport(
        "error",
        error instanceof Error ? error.message : String(error),
      ),
    };
  }

  let courseList;
  try {
    courseList = await parseHtml("gradescope-courses", courseListHtml);
  } catch (error) {
    // A parse failure is not an empty Gradescope. Saying so is the whole point.
    return {
      tasks: [],
      report: emptyReport(
        "error",
        `Could not read your Gradescope course list. ${
          error instanceof Error ? error.message : String(error)
        }`,
      ),
    };
  }

  const matches = matchCourses(canvasCourses, courseList.courses, layer);
  const byId = new Map(courseList.courses.map((course) => [course.id, course]));
  const canvasById = new Map(canvasCourses.map((course) => [course.id, course]));

  /*
   * Which courses to open.
   *
   * Matched ones, obviously. Plus unmatched courses under the *first* term
   * heading: Gradescope lists terms newest first, and a course that exists only
   * on Gradescope — no Canvas counterpart at all — would otherwise be permanently
   * unreachable, which is the same silent gap in a different place.
   */
  const newestTerm = courseList.terms[0] ?? "";
  const matchedIds = new Set(matches.map((m) => m.gradescopeCourseId));
  const alsoFetch = courseList.courses.filter(
    (course) => !matchedIds.has(course.id) && newestTerm !== "" && course.term === newestTerm,
  );

  const toFetch = [
    ...matches.map((m) => ({ gradescope: byId.get(m.gradescopeCourseId)!, match: m })),
    ...alsoFetch.map((course) => ({ gradescope: course, match: null })),
  ]
    .filter((entry) => entry.gradescope !== undefined)
    .slice(0, MAX_COURSE_FETCHES);

  const tasks: Task[] = [];
  const failed: string[] = [];
  const hits: Record<string, number> = {
    courses: courseList.hits.courseAnchor,
    termHeadings: courseList.hits.termHeadings,
    coursesRead: 0,
    assignments: 0,
    machineReadableDates: 0,
  };

  const earliest = now.getTime() - GRADESCOPE_BEHIND_DAYS * 86_400_000;
  const latest = now.getTime() + GRADESCOPE_AHEAD_DAYS * 86_400_000;

  // Sequential on purpose, the same courtesy the Canvas content fetch observes.
  for (const { gradescope, match } of toFetch) {
    try {
      const page = await fetchGradescopePage(`/courses/${gradescope.id}`);
      const parsed = await parseHtml("gradescope-assignments", page.html);

      hits.coursesRead! += 1;
      hits.assignments! += parsed.hits.rows;
      hits.machineReadableDates! += parsed.hits.withMachineReadableDates;

      const course = match ? (canvasById.get(match.canvasCourseId) ?? null) : null;

      for (const row of parsed.rows) {
        const task = toTask(row, gradescope, course, now);
        if (!task.dueAt) continue;
        const due = new Date(task.dueAt).getTime();
        if (due < earliest || due > latest) continue;
        tasks.push(task);
      }
    } catch (error) {
      if (error instanceof GradescopeSignedOutError) {
        // The session died mid-refresh. Stop, and report it as what it is rather
        // than returning a partial list that reads as "not much due".
        return {
          tasks: [],
          report: emptyReport("signed-out", error.message),
        };
      }
      failed.push(gradescope.id);
      console.warn("[canvas-archiver] gradescope course failed", gradescope.id, error);
    }
  }

  return {
    tasks: tasks.sort(byDueDate),
    report: {
      state: "connected",
      courses: courseList.courses,
      matches,
      failed,
      hits,
      message:
        failed.length > 0
          ? `${failed.length} Gradescope course${failed.length === 1 ? "" : "s"} could not be read.`
          : null,
      fetchedAt: new Date().toISOString(),
    },
  };
}
