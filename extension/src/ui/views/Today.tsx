/**
 * Today — everything due, grouped by local calendar day.
 *
 * Overdue is pinned above the day groups rather than left in date order. Work
 * that is already late is the thing you need to see first, and burying it under
 * "Wed, Sep 24" three screens up is how it gets missed.
 */

import { useMemo } from "react";
import { UPCOMING_DAYS } from "@/src/canvas/api";
import { DEFAULT_CANVAS_ORIGIN } from "@/src/config/canvas";
import { byDueDate, taskStatus } from "@/src/lib/task-status";
import { formatTime, localDayKey, relativeDay, relativeDistance } from "@/src/lib/time";
import type { Task } from "@/src/types/canvas";
import { courseColor } from "../CoursesTree";
import { AlertIcon } from "../icons";
import { CourseDot, EmptyState, SectionLabel, StatusBadge } from "../primitives";

function TaskRow({ task, now }: { task: Task; now: Date }) {
  const status = taskStatus(task, now);

  return (
    <li className="flex items-center gap-3 border-b border-zinc-200 py-2.5 last:border-0 dark:border-zinc-800">
      <time
        dateTime={task.dueAt ?? undefined}
        className="w-[70px] shrink-0 text-xs tabular-nums text-zinc-500 dark:text-zinc-400"
      >
        {task.dueAt ? formatTime(task.dueAt) : "—"}
      </time>

      <div className="min-w-0 flex-1">
        <a href={task.htmlUrl} target="_blank" rel="noreferrer"
           className="text-[13.5px] font-medium hover:underline">
          {task.title}
        </a>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
          {/* The dot needs only the id; the label is already denormalised onto
              the task, so no course lookup is required here. */}
          <CourseDot color={courseColor(task.courseId)} />
          {/* The course reads a step louder than the rest of the meta line. */}
          <span className="font-semibold text-zinc-600 dark:text-zinc-300">
            {task.courseCode || task.courseName}
          </span>
          <span className="capitalize">{task.kind}</span>
          {task.pointsPossible !== null && <span>{task.pointsPossible} pts</span>}
        </p>
      </div>

      <div className="flex shrink-0 flex-col items-end gap-1">
        <StatusBadge status={status} />
        {task.dueAt && (
          <span className="text-[11px] tabular-nums text-zinc-400">
            {relativeDistance(task.dueAt, now)}
          </span>
        )}
      </div>
    </li>
  );
}

function DayGroup({
  heading, sub, tasks, now,
}: {
  heading: string; sub?: string; tasks: Task[]; now: Date;
}) {
  return (
    <section className="mt-5">
      <div className="flex items-baseline gap-2 border-b border-zinc-200 pb-1.5 dark:border-zinc-800">
        <h3 className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">{heading}</h3>
        {sub && <span className="text-[11px] text-zinc-400">· {sub}</span>}
        <span className="ml-auto text-[11px] text-zinc-400">{tasks.length}</span>
      </div>
      <ul>
        {tasks.map((task) => (
          <TaskRow key={task.id} task={task} now={now} />
        ))}
      </ul>
    </section>
  );
}

export function TodayView({ tasks, now }: { tasks: Task[]; now: Date }) {
  const { overdue, byDay } = useMemo(() => {
    const sorted = [...tasks].sort(byDueDate);
    const late: Task[] = [];
    const groups = new Map<string, Task[]>();

    for (const task of sorted) {
      const status = taskStatus(task, now);
      if (status === "overdue" || status === "missing") {
        late.push(task);
        continue;
      }
      if (!task.dueAt) continue;
      const key = localDayKey(task.dueAt);
      const bucket = groups.get(key);
      if (bucket) bucket.push(task);
      else groups.set(key, [task]);
    }

    return { overdue: late, byDay: [...groups.entries()] };
  }, [tasks, now]);

  if (tasks.length === 0) {
    return (
      <EmptyState>
        Nothing due in the next {UPCOMING_DAYS} days.
      </EmptyState>
    );
  }

  return (
    <>
      {overdue.length > 0 && (
        <div className="mt-4 rounded-lg border border-red-400/40 bg-red-500/5 p-3">
          <SectionLabel
            right={
              <span className="text-[11px] text-red-700 dark:text-red-300">
                {overdue.length} {overdue.length === 1 ? "item" : "items"}
              </span>
            }
          >
            <span className="flex items-center gap-1.5 text-red-700 dark:text-red-300">
              <AlertIcon className="size-3.5" />
              Overdue
            </span>
          </SectionLabel>
          <ul>
            {overdue.map((task) => (
              <TaskRow key={task.id} task={task} now={now} />
            ))}
          </ul>
        </div>
      )}

      {byDay.map(([key, dayTasks]) => {
        const first = dayTasks[0]?.dueAt;
        return (
          <DayGroup
            key={key}
            heading={first ? relativeDay(first, now) : key}
            sub={first ? new Date(first).toLocaleDateString(undefined, {
              weekday: "short", month: "short", day: "numeric",
            }) : undefined}
            tasks={dayTasks}
            now={now}
          />
        );
      })}

      <p className="mt-8 text-[11px] text-zinc-400">
        Submission status reflects Canvas only. Work handed in through Gradescope,
        Ed or anywhere else is not visible here and will read as unsubmitted.
      </p>
      <p className="sr-only">{DEFAULT_CANVAS_ORIGIN}</p>
    </>
  );
}
