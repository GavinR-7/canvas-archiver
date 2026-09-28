/**
 * Today — everything due, grouped by local calendar day.
 *
 * Overdue is pinned above the day groups rather than left in date order. Work
 * that is already late is the thing you need to see first, and burying it under
 * "Wed, Sep 24" three screens up is how it gets missed.
 *
 * Three sources appear here without distinction — Canvas, Gradescope and tasks
 * the user typed in — because a deadline is a deadline. The only place the source
 * shows is the status badge, where it must: "Submitted on Canvas" and "Submitted
 * on Gradescope" are different claims and neither may be shortened.
 */

import { useState } from "react";
import { UPCOMING_DAYS } from "@/src/canvas/api";
import { DEFAULT_CANVAS_ORIGIN } from "@/src/config/canvas";
import { formatTime, localDayKey, dayHeading, relativeDistance } from "@/src/lib/time";
import type { Task } from "@/src/types/canvas";
import type { OwnTask } from "@/src/types/overlay";
import { taskStatus } from "@/src/lib/task-status";
import { courseColor } from "../CoursesTree";
import { AlertIcon, PlusIcon } from "../icons";
import {
  Button,
  CourseDot,
  EmptyState,
  GradescopeBanner,
  LateBadge,
  SectionLabel,
  StatusBadge,
} from "../primitives";
import type { CourseGroupsState } from "../useCourseGroups";
import type { TasksState } from "../useTasks";
import { TaskForm } from "./TaskForm";
import { NeedsReview } from "./NeedsReview";
import type { GradescopeReport } from "@/src/gradescope/api";
import type { ReviewState } from "../useReview";

function TaskRow({
  task,
  now,
  onEdit,
  onToggleDone,
}: {
  task: Task;
  now: Date;
  onEdit?: (ownTaskId: string) => void;
  onToggleDone?: (ownTaskId: string, done: boolean) => void;
}) {
  const status = taskStatus(task, now);
  const manual = task.manual;

  return (
    <li className="group flex items-center gap-3 border-b border-zinc-200 py-2.5 last:border-0 dark:border-zinc-800">
      <time
        dateTime={task.dueAt ?? undefined}
        className="w-[70px] shrink-0 text-xs tabular-nums text-zinc-500 dark:text-zinc-400"
      >
        {task.dueAt ? formatTime(task.dueAt) : "—"}
      </time>

      <div className="min-w-0 flex-1">
        {/* A manual task has no page anywhere, so it is text rather than a dead link. */}
        {task.htmlUrl ? (
          <a href={task.htmlUrl} target="_blank" rel="noreferrer"
             className="text-[13.5px] font-medium hover:underline">
            {task.title}
          </a>
        ) : (
          <span className={`text-[13.5px] font-medium ${manual?.done ? "line-through opacity-60" : ""}`}>
            {task.title}
          </span>
        )}

        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
          {/* The dot needs only the id; the label is already denormalised onto
              the task, so no course lookup is required here. */}
          <CourseDot color={courseColor(task.courseId)} />
          {/* The course reads a step louder than the rest of the meta line. */}
          <span className="font-semibold text-zinc-600 dark:text-zinc-300">
            {task.courseCode || task.courseName || "No course"}
          </span>
          <span className="capitalize">{task.kind}</span>
          {task.pointsPossible !== null && <span>{task.pointsPossible} pts</span>}
          {manual?.location && <span>{manual.location}</span>}
          {task.source === "manual" && <span className="text-zinc-400">added by you</span>}
          {/*
            A late deadline is secondary information, rendered as such. It is never
            substituted for the due date — doing that would silently move the
            deadline, which is worse than not showing it at all.
          */}
          {/*
            An overridden date disagrees with Canvas on purpose. Saying so is what keeps
            it from looking like a bug.
          */}
          {task.overriddenFrom && (
            <span className="text-amber-700 dark:text-amber-400">
              moved from {new Date(task.overriddenFrom).toLocaleDateString(undefined, {
                month: "short",
                day: "numeric",
              })}
            </span>
          )}
          {task.lateDueAt && (
            <span className="text-zinc-400">
              late until {new Date(task.lateDueAt).toLocaleDateString(undefined, {
                month: "short",
                day: "numeric",
              })}
            </span>
          )}
        </p>

        {manual?.notes && (
          <p className="mt-1 max-w-[70ch] text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
            {manual.notes}
          </p>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {manual && onToggleDone && (
          <label className="flex items-center gap-1.5 text-[11px] text-zinc-500 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 dark:text-zinc-400">
            <input
              type="checkbox"
              checked={manual.done}
              onChange={(event) => onToggleDone(manual.ownTaskId, event.target.checked)}
              className="size-3.5 accent-indigo-500"
            />
            Done
          </label>
        )}
        {manual && onEdit && (
          <Button
            variant="ghost"
            className="opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"
            onClick={() => onEdit(manual.ownTaskId)}
          >
            Edit
          </Button>
        )}

        <div className="flex flex-col items-end gap-1">
          <div className="flex items-center gap-1">
            {task.submission?.late && <LateBadge />}
            <StatusBadge status={status} />
          </div>
          {task.dueAt && (
            <span className="text-[11px] tabular-nums text-zinc-400">
              {relativeDistance(task.dueAt, now)}
            </span>
          )}
        </div>
      </div>
    </li>
  );
}

function DayGroup({
  heading, sub, tasks, now, rowProps,
}: {
  heading: string;
  sub: string | null;
  tasks: Task[];
  now: Date;
  rowProps: Pick<Parameters<typeof TaskRow>[0], "onEdit" | "onToggleDone">;
}) {
  return (
    <section className="mt-5">
      <div className="flex items-baseline gap-2 border-b border-zinc-200 pb-1.5 dark:border-zinc-800">
        <h3 className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">{heading}</h3>
        {/* Omitted when it would repeat the heading — see `dayHeading`. */}
        {sub && <span className="text-[11px] text-zinc-400">· {sub}</span>}
        <span className="ml-auto text-[11px] text-zinc-400">{tasks.length}</span>
      </div>
      <ul>
        {tasks.map((task) => (
          <TaskRow key={task.id} task={task} now={now} {...rowProps} />
        ))}
      </ul>
    </section>
  );
}

/** Group tasks by local calendar day, preserving due order. */
function byDay(tasks: Task[]): [string, Task[]][] {
  const groups = new Map<string, Task[]>();
  for (const task of tasks) {
    if (!task.dueAt) continue;
    const key = localDayKey(task.dueAt);
    const bucket = groups.get(key);
    if (bucket) bucket.push(task);
    else groups.set(key, [task]);
  }
  return [...groups.entries()];
}

export function TodayView({
  tasks,
  groups,
  gradescope,
  review,
  now,
}: {
  tasks: TasksState;
  groups: CourseGroupsState;
  gradescope: GradescopeReport | null;
  review: ReviewState;
  now: Date;
}) {
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);

  const { personal } = groups;
  const editing: OwnTask | undefined = personal.layer.ownTasks.find(
    (task) => task.id === editingId,
  );

  const rowProps = {
    onEdit: (ownTaskId: string) => {
      setAdding(false);
      setEditingId(ownTaskId);
    },
    onToggleDone: personal.setOwnTaskDone,
  };

  const closeForm = () => {
    setAdding(false);
    setEditingId(null);
  };

  return (
    <>
      {/*
        The banner comes before everything. A Gradescope session that has died
        means deadlines are missing from a list that otherwise looks complete, and
        an incomplete list nobody is warned about is the failure this integration
        exists to prevent.
      */}
      {gradescope && (gradescope.state === "signed-out" || gradescope.state === "error") && (
        <div className="mt-4">
          <GradescopeBanner state={gradescope.state} message={gradescope.message} />
        </div>
      )}

      {/*
        Above everything, including the add button.
        
        A proposal is only useful before the date passes, and a review list below two
        screens of tasks is a review list nobody reads.
      */}
      <NeedsReview review={review} courses={groups.visible} />

      <div className="mt-4 flex items-center gap-2">
        <Button onClick={() => { setEditingId(null); setAdding(!adding); }}>
          <PlusIcon className="size-[14px] " />
          Add task
        </Button>
        <p className="text-[11px] text-zinc-400">
          Exams and anything else Canvas does not know about.
        </p>
      </div>

      {(adding || editing) && (
        <TaskForm
          courses={groups.visible}
          editing={editing}
          onSave={(task) => {
            personal.saveOwnTask(task);
            closeForm();
          }}
          onCancel={closeForm}
          onDelete={(ownTaskId) => {
            personal.deleteOwnTask(ownTaskId);
            closeForm();
          }}
        />
      )}

      {tasks.all.length === 0 ? (
        <div className="mt-4">
          <EmptyState>Nothing due in the next {UPCOMING_DAYS} days.</EmptyState>
        </div>
      ) : (
        <>
          {tasks.late.length > 0 && (
            <div className="mt-4 rounded-lg border border-red-400/40 bg-red-500/5 p-3">
              <SectionLabel
                right={
                  <span className="text-[11px] text-red-700 dark:text-red-300">
                    {tasks.late.length} {tasks.late.length === 1 ? "item" : "items"}
                  </span>
                }
              >
                <span className="flex items-center gap-1.5 text-red-700 dark:text-red-300">
                  <AlertIcon className="size-3.5" />
                  Overdue
                </span>
              </SectionLabel>
              <ul>
                {tasks.late.map((task) => (
                  <TaskRow key={task.id} task={task} now={now} {...rowProps} />
                ))}
              </ul>
            </div>
          )}

          {byDay(tasks.upcoming).map(([key, dayTasks]) => {
            const first = dayTasks[0]?.dueAt;
            const { heading, sub } = first
              ? dayHeading(first, now)
              : { heading: key, sub: null };
            return (
              <DayGroup
                key={key}
                heading={heading}
                sub={sub}
                tasks={dayTasks}
                now={now}
                rowProps={rowProps}
              />
            );
          })}

          {/*
            Past and handed in. Collapsed, below everything, and only ever
            populated by Gradescope — Canvas's planner is asked for the future.
            It answers one question: did my submission actually register?
          */}
          {tasks.recentlyDone.length > 0 && (
            <section className="mt-8">
              <button
                type="button"
                onClick={() => setShowDone(!showDone)}
                aria-expanded={showDone}
                className="text-[11px] font-semibold uppercase tracking-[0.04em] text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
              >
                {showDone ? "Hide" : "Show"} recently handed in ({tasks.recentlyDone.length})
              </button>
              {showDone && (
                <ul className="mt-1">
                  {tasks.recentlyDone.map((task) => (
                    <TaskRow key={task.id} task={task} now={now} {...rowProps} />
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}

      <p className="mt-8 max-w-[70ch] text-[11px] leading-relaxed text-zinc-400">
        Submission status names the system it came from, because neither system can
        see the other. Work handed in through Ed or by email is invisible to both
        and will read as unsubmitted.
      </p>
      <p className="sr-only">{DEFAULT_CANVAS_ORIGIN}</p>
    </>
  );
}
