/**
 * The one way to read tasks for display.
 *
 * Three sources now feed one list — Canvas, Gradescope, and tasks the user typed
 * in — and this is where they become one. It exists for the same reason
 * `useCourseGroups` does: the first time a filter lived in a function that no view
 * called, the bug shipped and was visible on first open. A single chokepoint every
 * surface goes through cannot be bypassed by accident.
 *
 * What it does, in order:
 *
 * 1. **Drops hidden courses.** A hidden course hides its work everywhere, or
 *    "hidden" means two different things in two places.
 * 2. **Adds manual tasks**, which live in the personal layer rather than the
 *    snapshot, because they are the user's own data and survive `Clear local data`.
 * 3. **Sorts by due date**, so callers never have to.
 *
 * Canvas/Gradescope deduplication happens earlier, in the service worker, because
 * it belongs with the data rather than the display; see `gradescope/tasks.ts`.
 */

import { useMemo } from "react";
import { ownTaskToTask } from "@/src/lib/manual-tasks";
import type { Snapshot } from "@/src/lib/messages";
import { byDueDate, taskStatus } from "@/src/lib/task-status";
import type { Task } from "@/src/types/canvas";
import { entityKey, personalisationFor, type PersonalLayer } from "@/src/types/overlay";
import type { CourseGroupsState } from "./useCourseGroups";

/**
 * Apply a personal due-date override, if one has been accepted for this task.
 *
 * The overlay pattern again: Canvas is a read-only mirror, and a correction the user
 * confirmed from an announcement sits on top of it rather than in it. The original is
 * kept on `overriddenFrom`, because a date that quietly disagrees with Canvas would be
 * indistinguishable from a bug.
 */
function withOverride(task: Task, layer: PersonalLayer): Task {
  const personal = personalisationFor(layer, entityKey.task(task.id));
  if (!personal.dueAtOverride) return task;

  return {
    ...task,
    dueAt: personal.dueAtOverride,
    overriddenFrom: personal.dueAtOverrideFrom ?? task.dueAt,
  };
}

export interface TasksState {
  /** Everything visible, sorted by due date. */
  all: Task[];
  /** Overdue and missing, which Today pins above everything else. */
  late: Task[];
  /** Due from now on, which is what a forward-looking list shows. */
  upcoming: Task[];
  /**
   * Already handed in, and already past.
   *
   * Only Gradescope produces these: Canvas's planner is asked for the future, so
   * nothing of its own lands here. Kept because "did my Gradescope submission
   * register?" is a real question, and answering it needs the row to still exist.
   */
  recentlyDone: Task[];
  /** Needs attention now: overdue, missing or due within 48 hours. */
  attentionCount: number;
}

export function useTasks(
  snapshot: Snapshot,
  groups: CourseGroupsState,
  now: Date,
): TasksState {
  /*
   * Destructured to stable values rather than depending on `groups`.
   *
   * `useCourseGroups` returns a fresh object every render, so a dependency on it
   * would make this memo miss every time. `current` and `isCourseHidden` are both
   * memoised there, and `ownTasks` is a stored array — so this recomputes when the
   * data changes and not merely when React re-renders.
   */
  const { current, isCourseHidden } = groups;
  const layer = groups.personal.layer;
  const ownTasks = layer.ownTasks;
  const entities = layer.entities;

  return useMemo(() => {
    const manual = ownTasks.map((task) => ownTaskToTask(task, current));

    const all = [...snapshot.tasks, ...manual]
      .map((task) => withOverride(task, layer))
      .filter((task) => !isCourseHidden(task.courseId))
      .sort(byDueDate);

    const late: Task[] = [];
    const upcoming: Task[] = [];
    const recentlyDone: Task[] = [];

    for (const task of all) {
      const status = taskStatus(task, now);

      if (status === "overdue" || status === "missing") {
        late.push(task);
      } else if (task.dueAt && new Date(task.dueAt).getTime() < now.getTime()) {
        // Past, but not late — so it is done, or it was ticked off. Out of the
        // forward view; kept for the record.
        recentlyDone.push(task);
      } else if (task.dueAt) {
        upcoming.push(task);
      }
    }

    const attentionCount = all.filter((task) => {
      const status = taskStatus(task, now);
      return status === "overdue" || status === "missing" || status === "due-soon";
    }).length;

    return { all, late, upcoming, recentlyDone, attentionCount };
    // `entities` rather than `layer`: a dismissed review candidate must not re-sort
    // the task list.
  }, [snapshot.tasks, ownTasks, entities, current, isCourseHidden, now, layer]);
}
