/**
 * Tasks the user enters by hand.
 *
 * ## Why these exist
 *
 * An exam is announced in lecture. It appears on no Canvas page, has no planner
 * item, and is the most important date of the term. This extension cannot write to
 * Canvas — by construction, permanently — so the only place such a date can live
 * is the personal layer.
 *
 * ## The conversions here are the whole module
 *
 * A manual task is stored as an `OwnTask` and rendered as a `Task`, so Today and
 * the side panel need no special case for it. Two directions:
 *
 * - `ownTaskToTask` presents one for display.
 * - `formToOwnTask` / `ownTaskToForm` cross the boundary between a **local wall
 *   clock** (what the user typed into a date and a time field) and **ISO UTC**
 *   (what everything is stored and compared as). That conversion is where this
 *   kind of feature usually goes wrong, so it is one function with tests rather
 *   than inline arithmetic at the form.
 */

import type { Course, Task } from "@/src/types/canvas";
import type { ManualTaskKind, OwnTask } from "@/src/types/overlay";

/** What the form holds: strings, exactly as the inputs produce them. */
export interface TaskFormValues {
  title: string;
  /** `"2026-10-07"`, from `<input type="date">`. Empty means no due date. */
  date: string;
  /** `"23:59"`, from `<input type="time">`. Empty means end of that day. */
  time: string;
  courseId: number | null;
  kind: ManualTaskKind;
  location: string;
  notes: string;
}

export const EMPTY_TASK_FORM: TaskFormValues = {
  title: "",
  date: "",
  time: "",
  courseId: null,
  kind: "exam",
  location: "",
  notes: "",
};

/**
 * A local date and time, as an ISO UTC instant.
 *
 * `new Date("2026-10-07T23:59")` — no zone suffix — is specified to parse as
 * **local** time, which is exactly what a user typing into a date field means. The
 * `Z` form would be an hour or five out depending on the season, silently.
 *
 * A missing time becomes 23:59, not midnight: "the exam is on the 7th" means the
 * end of the 7th, and midnight would make it overdue for the whole day it is due.
 */
export function localToIso(date: string, time: string): string | null {
  if (!date) return null;

  const parsed = new Date(`${date}T${time || "23:59"}`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/** The inverse: an ISO instant as the local date and time strings a form needs. */
export function isoToLocal(iso: string | null): { date: string; time: string } {
  if (!iso) return { date: "", time: "" };

  const value = new Date(iso);
  if (Number.isNaN(value.getTime())) return { date: "", time: "" };

  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    // Local parts, not `toISOString().slice(...)`, which would shift the date
    // across midnight for anyone not on UTC.
    date: `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`,
    time: `${pad(value.getHours())}:${pad(value.getMinutes())}`,
  };
}

/** Build or update an `OwnTask` from form values. */
export function formToOwnTask(
  values: TaskFormValues,
  existing?: OwnTask,
): OwnTask {
  const now = new Date().toISOString();

  return {
    id: existing?.id ?? `own-${crypto.randomUUID()}`,
    title: values.title.trim() || "Untitled task",
    dueAt: localToIso(values.date, values.time),
    courseId: values.courseId,
    kind: values.kind,
    // Empty strings become null, so "no location" is one value everywhere rather
    // than two that render differently.
    location: values.location.trim() || null,
    notes: values.notes.trim() || null,
    done: existing?.done ?? false,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
}

export function ownTaskToForm(task: OwnTask): TaskFormValues {
  const { date, time } = isoToLocal(task.dueAt);
  return {
    title: task.title,
    date,
    time,
    courseId: task.courseId,
    kind: task.kind,
    location: task.location ?? "",
    notes: task.notes ?? "",
  };
}

/**
 * Present an `OwnTask` as a `Task`.
 *
 * `htmlUrl` is deliberately empty: there is no page for this anywhere, and a link
 * to nothing is worse than no link. Rendering code checks for it.
 */
export function ownTaskToTask(task: OwnTask, courses: Course[]): Task {
  const course = task.courseId !== null
    ? courses.find((candidate) => candidate.id === task.courseId)
    : undefined;

  return {
    id: `manual:${task.id}`,
    canvasId: 0,
    kind: task.kind,
    source: "manual",
    title: task.title,
    htmlUrl: "",

    courseId: course?.id ?? 0,
    courseName: course?.name ?? "",
    courseCode: course?.courseCode ?? "",

    dueAt: task.dueAt,
    unlockAt: null,
    lockAt: null,
    lateDueAt: null,
    allDay: false,

    pointsPossible: null,
    submissionTypes: [],
    lockedForUser: false,
    submission: null,

    manual: {
      ownTaskId: task.id,
      location: task.location,
      notes: task.notes,
      done: task.done,
    },
  };
}
