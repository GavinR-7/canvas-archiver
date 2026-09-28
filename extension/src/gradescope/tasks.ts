/**
 * Gradescope assignments as ordinary `Task`s, and deduplication against Canvas.
 *
 * The whole point of the conversion is that **Today and the side panel need no
 * special cases**. A Gradescope assignment is a thing with a title, a course and
 * a due date, which is what a `Task` is. Anything Gradescope-specific goes in the
 * optional `gradescope` field, and `source` carries the one distinction the UI
 * genuinely must respect: which system's submission state is being reported.
 */

import { gradescopeUrl } from "@/src/config/gradescope";
import type { Course, Task, TaskSubmission } from "@/src/types/canvas";
import { readGradescopeDate } from "./dates";
import type { GradescopeAssignmentRow, GradescopeCourse } from "./parse";

/**
 * Gradescope's status text → a Canvas-shaped submission.
 *
 * Mapped rather than passed through, so `taskStatus` has one vocabulary to reason
 * about. An unrecognised status becomes `"unknown"` and lets the due date decide,
 * which is the safe direction: a status we cannot read must not be allowed to
 * claim that work was handed in.
 */
function submissionFor(row: GradescopeAssignmentRow): TaskSubmission | null {
  const status = row.statusText.toLowerCase();
  const scored = /\d\s*\/\s*\d/.test(row.scoreText ?? "");

  const workflowState: TaskSubmission["workflowState"] =
    /graded/.test(status) || scored ? "graded"
    : /no submission|not submitted|missing/.test(status) ? "unsubmitted"
    : /submitted|complete/.test(status) ? "submitted"
    : "unknown";

  if (workflowState === "unknown" && row.statusText === "") return null;

  return {
    workflowState,
    // Gradescope's table does not publish a submission timestamp, and inventing
    // one would put a false time on a row. Its absence is the honest record.
    submittedAt: null,
    gradedAt: null,
    attempt: null,
    score: null,
    grade: row.scoreText,
    late: row.submittedLate,
    missing: workflowState === "unsubmitted" && /missing/.test(status),
    excused: false,
  };
}

/** The assignment id out of `/courses/1367936/assignments/8473481/submissions/…`. */
function assignmentIdFrom(href: string | null): string | null {
  return /\/assignments\/(\d+)/.exec(href ?? "")?.[1] ?? null;
}

/**
 * Convert one parsed row into a `Task`.
 *
 * `course` is the matched Canvas course, or `null` for a Gradescope course with no
 * Canvas counterpart — which is a real case and must still produce usable tasks,
 * labelled with Gradescope's own shortname rather than "Unknown course".
 */
export function toTask(
  row: GradescopeAssignmentRow,
  gradescopeCourse: GradescopeCourse,
  course: Course | null,
  now: Date,
): Task {
  const assignmentId = assignmentIdFrom(row.href);

  return {
    // Namespaced by Gradescope course id as well as assignment id, so a row with
    // no link (which yields no assignment id) still gets a stable, unique key
    // from its title rather than colliding with another course's row.
    id: `gradescope:${gradescopeCourse.id}:${assignmentId ?? row.name}`,
    // Gradescope assignments have no Canvas id. Zero rather than a fabricated
    // one; deduplication fills it in when a Canvas twin is found.
    canvasId: 0,
    kind: "assignment",
    source: "gradescope",
    title: row.name,
    htmlUrl: gradescopeUrl(row.href ?? `/courses/${gradescopeCourse.id}`),

    courseId: course?.id ?? 0,
    courseName: course?.name ?? gradescopeCourse.name,
    courseCode: course?.courseCode || gradescopeCourse.shortname,

    dueAt: readGradescopeDate(row.due, now),
    unlockAt: readGradescopeDate(row.released, now),
    lockAt: null,
    lateDueAt: readGradescopeDate(row.lateDue, now),
    allDay: false,

    // Not published in the assignments table. A Canvas twin can supply it.
    pointsPossible: null,
    submissionTypes: [],
    lockedForUser: false,

    submission: submissionFor(row),

    gradescope: {
      courseId: gradescopeCourse.id,
      statusText: row.statusText,
      submittedLate: row.submittedLate,
    },
  };
}

/**
 * Normalised title, for matching the same work across two systems.
 *
 * Deliberately conservative: case, punctuation and spacing are ignored, and
 * nothing else. Fuzzy matching was considered and rejected — Canvas's "Lab 3" and
 * Gradescope's "Lab 3 — UART Driver" are *probably* the same thing, and a
 * threshold loose enough to catch that also merges "Worksheet 1" with "Worksheet
 * 11". A missed merge shows one extra row; a wrong merge hides a deadline behind
 * a status from the wrong system.
 */
export function foldTitle(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/**
 * Merge Canvas and Gradescope tasks, preferring Gradescope where both describe
 * the same work.
 *
 * Gradescope wins because it holds the truer record: for a course that collects
 * through Gradescope, Canvas's assignment is a stub with no submission against it,
 * so Canvas would report "not submitted" for work that was handed in weeks ago.
 *
 * Useful fields from the Canvas twin are carried across rather than discarded —
 * the point total, which Gradescope's table omits, and the Canvas id, so the row
 * stays traceable to both systems. The result is a better record than either
 * source alone.
 *
 * Matching is per course: two courses may each have a "Homework 1", and a task
 * whose course is unmapped (`courseId: 0`) is never merged, because there is
 * nothing to be confident about.
 */
export function mergeTasks(canvasTasks: Task[], gradescopeTasks: Task[]): Task[] {
  const canvasByKey = new Map<string, Task>();
  for (const task of canvasTasks) {
    canvasByKey.set(`${task.courseId}|${foldTitle(task.title)}`, task);
  }

  const supersededCanvasIds = new Set<string>();
  const merged: Task[] = [];

  for (const task of gradescopeTasks) {
    const key = `${task.courseId}|${foldTitle(task.title)}`;
    const twin = task.courseId !== 0 ? canvasByKey.get(key) : undefined;

    if (!twin) {
      merged.push(task);
      continue;
    }

    supersededCanvasIds.add(twin.id);
    merged.push({
      ...task,
      canvasId: twin.canvasId,
      pointsPossible: task.pointsPossible ?? twin.pointsPossible,
      // Canvas's own lock is real even when Gradescope collects the work.
      lockedForUser: twin.lockedForUser || task.lockedForUser,
    });
  }

  return [
    ...canvasTasks.filter((task) => !supersededCanvasIds.has(task.id)),
    ...merged,
  ];
}
