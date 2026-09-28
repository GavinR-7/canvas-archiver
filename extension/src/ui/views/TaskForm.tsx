/**
 * Add or edit a task by hand.
 *
 * One form for both, because they are the same operation with a different
 * starting point — and a separate "edit" form is how the two drift apart.
 *
 * Kept deliberately plain: native `<input type="date">` and `<input type="time">`
 * rather than a date picker component. They are keyboard-accessible, they respect
 * the user's locale and 12/24-hour preference for free, and they produce exactly
 * the two strings `localToIso` is written to consume.
 */

import { useEffect, useRef, useState } from "react";
import {
  EMPTY_TASK_FORM,
  formToOwnTask,
  ownTaskToForm,
  type TaskFormValues,
} from "@/src/lib/manual-tasks";
import type { Course } from "@/src/types/canvas";
import { MANUAL_TASK_KINDS, type OwnTask } from "@/src/types/overlay";
import { Button } from "../primitives";

const KIND_LABELS: Record<(typeof MANUAL_TASK_KINDS)[number], string> = {
  exam: "Exam",
  quiz: "Quiz",
  assignment: "Assignment",
  other: "Other",
};

const fieldClass =
  "h-8 w-full rounded-md border border-zinc-300 bg-white px-2 text-xs outline-none " +
  "placeholder:text-zinc-400 focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-900";

function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] font-semibold text-zinc-600 dark:text-zinc-300">
        {label}
      </span>
      {children}
      {hint && <span className="mt-1 block text-[10.5px] text-zinc-400">{hint}</span>}
    </label>
  );
}

export function TaskForm({
  courses,
  editing,
  onSave,
  onCancel,
  onDelete,
}: {
  courses: Course[];
  /** The task being edited, or `undefined` when adding. */
  editing?: OwnTask;
  onSave: (task: OwnTask) => void;
  onCancel: () => void;
  onDelete?: (ownTaskId: string) => void;
}) {
  const [values, setValues] = useState<TaskFormValues>(() =>
    editing ? ownTaskToForm(editing) : EMPTY_TASK_FORM,
  );
  const titleRef = useRef<HTMLInputElement>(null);

  // Focus on open: this panel appears in response to a deliberate click, so the
  // next thing the user wants to do is type.
  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  const set = <K extends keyof TaskFormValues>(key: K, value: TaskFormValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }));

  const submit = () => {
    if (values.title.trim() === "") {
      titleRef.current?.focus();
      return;
    }
    onSave(formToOwnTask(values, editing));
  };

  return (
    <section
      className="mt-4 rounded-lg border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-900/50"
      // Enter submits, Escape cancels — the two things a keyboard user expects of
      // a small form, and neither is free outside a real <form>.
      onKeyDown={(event) => {
        if (event.key === "Escape") onCancel();
        if (event.key === "Enter" && event.target instanceof HTMLInputElement) submit();
      }}
    >
      <h3 className="mb-3 text-[13px] font-semibold">
        {editing ? "Edit task" : "Add a task"}
      </h3>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field label="Title">
            <input
              ref={titleRef}
              type="text"
              value={values.title}
              onChange={(event) => set("title", event.target.value)}
              placeholder="Prelim 2"
              className={fieldClass}
            />
          </Field>
        </div>

        <Field label="Type">
          <select
            value={values.kind}
            onChange={(event) =>
              set("kind", event.target.value as TaskFormValues["kind"])
            }
            className={fieldClass}
          >
            {MANUAL_TASK_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {KIND_LABELS[kind]}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Course">
          <select
            value={values.courseId ?? ""}
            onChange={(event) =>
              set("courseId", event.target.value === "" ? null : Number(event.target.value))
            }
            className={fieldClass}
          >
            <option value="">No course</option>
            {courses.map((course) => (
              <option key={course.id} value={course.id}>
                {course.courseCode || course.name}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Date">
          <input
            type="date"
            value={values.date}
            onChange={(event) => set("date", event.target.value)}
            className={fieldClass}
          />
        </Field>

        <Field label="Time" hint="Left empty, this is treated as 11:59 PM.">
          <input
            type="time"
            value={values.time}
            onChange={(event) => set("time", event.target.value)}
            className={fieldClass}
          />
        </Field>

        <Field label="Location">
          <input
            type="text"
            value={values.location}
            onChange={(event) => set("location", event.target.value)}
            placeholder="Statler Auditorium"
            className={fieldClass}
          />
        </Field>

        <div className="sm:col-span-2">
          <Field label="Notes">
            <textarea
              value={values.notes}
              onChange={(event) => set("notes", event.target.value)}
              rows={2}
              placeholder="Covers lectures 9–16. One page of notes allowed."
              className={`${fieldClass} h-auto resize-y py-1.5`}
            />
          </Field>
        </div>
      </div>

      <div className="mt-4 flex items-center gap-2">
        <Button variant="primary" onClick={submit}>
          {editing ? "Save changes" : "Add task"}
        </Button>
        <Button onClick={onCancel}>Cancel</Button>

        {editing && onDelete && (
          <button
            type="button"
            onClick={() => onDelete(editing.id)}
            className="ml-auto h-7 rounded-md px-2.5 text-xs font-medium text-red-600 hover:bg-red-500/10 dark:text-red-400"
          >
            Delete
          </button>
        )}
      </div>

      <p className="mt-3 text-[10.5px] text-zinc-400">
        Stored on this machine only. Canvas is never written to — this task exists
        here and nowhere else, and it survives “Clear local data”.
      </p>
    </section>
  );
}
