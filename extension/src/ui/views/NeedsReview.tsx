/**
 * "Needs review" — proposals, with their evidence.
 *
 * ## The sentence is the interface
 *
 * Every row leads with the sentence it was read from, with the date highlighted exactly
 * where the parser found it. That is not decoration. The extractor is reading English
 * and will sometimes be wrong, and the only way a person can check it in two seconds is
 * to see what it read and where. A row that showed only "Prelim 1 · Sep 29, 7:30 PM"
 * would be asking for trust it has not earned.
 *
 * Everything is editable before it is accepted, because a nearly-right proposal is the
 * common case and retyping it from scratch is the fastest way to make someone stop
 * using this.
 */

import { useState } from "react";
import type { ReviewCandidate } from "@/src/review/classify";
import { describeDue, formatDay } from "@/src/lib/time";
import type { Course } from "@/src/types/canvas";
import { MANUAL_TASK_KINDS } from "@/src/types/overlay";
import type { TaskFormValues } from "@/src/lib/manual-tasks";
import { AlertIcon, CheckIcon, CloseIcon, ExternalIcon } from "../icons";
import { Button, SectionLabel } from "../primitives";
import type { ReviewState } from "../useReview";

const SOURCE_LABEL: Record<ReviewCandidate["source"]["kind"], string> = {
  announcement: "Announcement",
  syllabus: "Syllabus",
  page: "Page",
};

const KIND_LABELS: Record<(typeof MANUAL_TASK_KINDS)[number], string> = {
  exam: "Exam",
  quiz: "Quiz",
  assignment: "Assignment",
  other: "Other",
};

const fieldClass =
  "h-7 w-full rounded-md border border-zinc-300 bg-white px-2 text-[11px] outline-none " +
  "focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-900";

/**
 * The source sentence, with the parsed date marked.
 *
 * Split by character offset rather than by matching the date text again: the same words
 * can appear twice in one sentence ("moved from Monday to Monday week"), and
 * re-searching would mark the wrong one — which would be actively misleading, since the
 * whole point is showing *which* date was read.
 */
function Evidence({ candidate }: { candidate: ReviewCandidate }) {
  const { sentence, dateRange } = candidate;
  const before = sentence.slice(0, dateRange.start);
  const date = sentence.slice(dateRange.start, dateRange.end);
  const after = sentence.slice(dateRange.end);

  return (
    <p className="text-[12px] leading-relaxed text-zinc-700 dark:text-zinc-300">
      “{before}
      <mark className="rounded bg-amber-500/25 px-0.5 font-medium text-inherit">
        {date}
      </mark>
      {after}”
    </p>
  );
}

function CandidateRow({
  candidate,
  courses,
  review,
}: {
  candidate: ReviewCandidate;
  courses: Course[];
  review: ReviewState;
}) {
  const [values, setValues] = useState<TaskFormValues>(() =>
    review.formValuesFor(candidate),
  );
  const [open, setOpen] = useState(false);

  const set = <K extends keyof TaskFormValues>(key: K, value: TaskFormValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }));

  const change = candidate.classification.kind === "date-change"
    ? candidate.classification
    : null;

  return (
    <li className="border-b border-zinc-200 py-3 last:border-0 dark:border-zinc-800">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-[13px] font-semibold">{values.title}</span>

            {change ? (
              /*
               * A change says what moves and where from. "Homework 4: Sep 28 → Sep 30"
               * is checkable at a glance; "Homework 4 · Sep 30" is not, and quietly
               * moving a deadline is the worst thing this feature could do.
               */
              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-medium text-amber-800 dark:text-amber-300">
                {change.from ? formatDay(change.from) : "no date"} → {formatDay(change.to)}
              </span>
            ) : (
              <span className="rounded-full bg-indigo-500/15 px-2 py-0.5 text-[10.5px] font-medium text-indigo-700 dark:text-indigo-300">
                New {KIND_LABELS[values.kind].toLowerCase()}
              </span>
            )}

            {!candidate.suggested.hasTime && (
              <span className="text-[10.5px] text-zinc-400">no time stated</span>
            )}
          </div>

          <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
            {courses.find((course) => course.id === candidate.courseId)?.courseCode ??
              "No course"}
            {values.date && ` · ${describeDue(candidate.suggested.dueAt, new Date())}`}
            {values.location && ` · ${values.location}`}
          </p>

          <div className="mt-2">
            <Evidence candidate={candidate} />
            <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[10.5px] text-zinc-400">
              <span>
                {SOURCE_LABEL[candidate.source.kind]} · {candidate.source.title}
                {candidate.source.publishedAt &&
                  ` · ${formatDay(candidate.source.publishedAt)}`}
              </span>
              {candidate.source.url && (
                <a
                  href={candidate.source.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium underline underline-offset-2 hover:text-zinc-600 dark:hover:text-zinc-200"
                >
                  <ExternalIcon className="size-3" />
                  Open in Canvas
                </a>
              )}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button variant="primary" onClick={() => review.confirm(candidate, values)}>
            <CheckIcon className="size-[13px]" />
            {change ? "Apply" : "Add"}
          </Button>
          <Button variant="ghost" title="Never show this again"
                  onClick={() => review.dismiss(candidate)}>
            <CloseIcon className="size-[14px]" />
          </Button>
        </div>
      </div>

      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="mt-2 text-[10.5px] font-medium text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
      >
        {open ? "Hide details" : "Edit before adding"}
      </button>

      {open && (
        <div className="mt-2 grid gap-2 rounded-md bg-zinc-50 p-3 sm:grid-cols-2 dark:bg-zinc-900/60">
          <label className="sm:col-span-2">
            <span className="mb-1 block text-[10.5px] font-semibold text-zinc-500">Title</span>
            <input className={fieldClass} value={values.title}
                   onChange={(event) => set("title", event.target.value)} />
          </label>

          <label>
            <span className="mb-1 block text-[10.5px] font-semibold text-zinc-500">Type</span>
            <select className={fieldClass} value={values.kind}
                    onChange={(event) => set("kind", event.target.value as TaskFormValues["kind"])}>
              {MANUAL_TASK_KINDS.map((kind) => (
                <option key={kind} value={kind}>{KIND_LABELS[kind]}</option>
              ))}
            </select>
          </label>

          <label>
            <span className="mb-1 block text-[10.5px] font-semibold text-zinc-500">Course</span>
            <select
              className={fieldClass}
              value={values.courseId ?? ""}
              onChange={(event) =>
                set("courseId", event.target.value === "" ? null : Number(event.target.value))
              }
            >
              <option value="">No course</option>
              {courses.map((course) => (
                <option key={course.id} value={course.id}>
                  {course.courseCode || course.name}
                </option>
              ))}
            </select>
          </label>

          <label>
            <span className="mb-1 block text-[10.5px] font-semibold text-zinc-500">Date</span>
            <input type="date" className={fieldClass} value={values.date}
                   onChange={(event) => set("date", event.target.value)} />
          </label>

          <label>
            <span className="mb-1 block text-[10.5px] font-semibold text-zinc-500">Time</span>
            <input type="time" className={fieldClass} value={values.time}
                   onChange={(event) => set("time", event.target.value)} />
          </label>

          <label className="sm:col-span-2">
            <span className="mb-1 block text-[10.5px] font-semibold text-zinc-500">Location</span>
            <input className={fieldClass} value={values.location}
                   onChange={(event) => set("location", event.target.value)} />
          </label>

          <label className="sm:col-span-2">
            <span className="mb-1 block text-[10.5px] font-semibold text-zinc-500">Notes</span>
            <textarea rows={2} className={`${fieldClass} h-auto resize-y py-1.5`}
                      value={values.notes}
                      onChange={(event) => set("notes", event.target.value)} />
          </label>
        </div>
      )}
    </li>
  );
}

export function NeedsReview({
  review,
  courses,
}: {
  review: ReviewState;
  courses: Course[];
}) {
  const [collapsed, setCollapsed] = useState(false);

  if (review.count === 0) return null;

  return (
    <section className="mt-4 rounded-lg border border-amber-400/40 bg-amber-500/5 p-3">
      <SectionLabel
        right={
          <button
            type="button"
            onClick={() => setCollapsed(!collapsed)}
            className="text-[11px] font-medium text-amber-800 hover:underline dark:text-amber-300"
          >
            {collapsed ? `Show ${review.count}` : "Hide"}
          </button>
        }
      >
        <span className="flex items-center gap-1.5 text-amber-800 dark:text-amber-300">
          <AlertIcon className="size-3.5" />
          Needs review · {review.count}
        </span>
      </SectionLabel>

      {!collapsed && (
        <>
          <p className="mb-1 max-w-[70ch] text-[11px] leading-relaxed text-zinc-600 dark:text-zinc-400">
            Dates found in announcements, syllabi and schedule pages. These are read from
            prose, so they are guesses — nothing is added until you confirm it.
          </p>
          <ul>
            {review.candidates.map((candidate) => (
              <CandidateRow
                key={candidate.id}
                candidate={candidate}
                courses={courses}
                review={review}
              />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
