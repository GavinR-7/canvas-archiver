/**
 * Shared presentational pieces.
 *
 * Dumb on purpose: they take data and render it, with no knowledge of Canvas or
 * messaging. Colour is applied here and nowhere else, so the "semantic colour
 * only" rule from the design pass has one place to hold.
 */

import type { ReactNode } from "react";
import type { TaskStatus } from "@/src/types/canvas";
import type { SnapshotError } from "@/src/lib/messages";
import { AlertIcon } from "./icons";

/**
 * Status badge.
 *
 * **Every submitted state names its system.** "Submitted on Canvas" and
 * "Submitted on Gradescope" are different claims about different systems, and a
 * bare "Submitted" would assert a completeness neither one has: Canvas cannot see
 * Gradescope, Gradescope cannot see Canvas, and work handed in through Ed is
 * invisible to both. The labels are long on purpose.
 */
const STATUS: Record<TaskStatus, { label: string; className: string }> = {
  graded:     { label: "Graded",              className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  submitted:  { label: "Submitted on Canvas", className: "bg-sky-500/15 text-sky-700 dark:text-sky-300" },
  "submitted-gradescope": {
    label: "Submitted on Gradescope",
    className: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  },
  missing:    { label: "Missing",             className: "bg-red-500/15 text-red-700 dark:text-red-400" },
  overdue:    { label: "Overdue",             className: "bg-red-500/15 text-red-700 dark:text-red-400" },
  "due-soon": { label: "Due soon",            className: "bg-amber-500/20 text-amber-800 dark:text-amber-300" },
  upcoming:   { label: "Upcoming",            className: "bg-zinc-500/15 text-zinc-600 dark:text-zinc-400" },
  locked:     { label: "Locked",              className: "bg-zinc-500/15 text-zinc-600 dark:text-zinc-400" },
  "no-due-date": { label: "No due date",      className: "bg-zinc-500/15 text-zinc-500 dark:text-zinc-400" },
  done:       { label: "Done",                className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
};

export function StatusBadge({ status }: { status: TaskStatus }) {
  const { label, className } = STATUS[status];
  return (
    <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${className}`}>
      {label}
    </span>
  );
}

/**
 * "Late" marker, shown beside a submitted status.
 *
 * Separate from the status badge rather than folded into it, because it is a
 * second, independent fact: the work *was* handed in, and it was handed in late.
 * A combined "Submitted late" badge would make the two inseparable, and Gradescope
 * reports them separately.
 */
export function LateBadge() {
  return (
    <span className="rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300">
      Late
    </span>
  );
}

/** "New" marker for material added since the last visit. */
export function NewBadge() {
  return (
    <span className="rounded-full bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-indigo-600 dark:text-indigo-300">
      New
    </span>
  );
}

export function CourseDot({ color }: { color: string }) {
  return (
    <span
      aria-hidden
      className="size-[7px] shrink-0 rounded-full"
      style={{ background: color }}
    />
  );
}

type ButtonProps = {
  children: ReactNode;
  onClick?: () => void;
  title?: string;
  disabled?: boolean;
  variant?: "default" | "primary" | "ghost";
  className?: string;
};

export function Button({
  children, onClick, title, disabled, variant = "default", className = "",
}: ButtonProps) {
  const base =
    "inline-flex h-7 items-center justify-center gap-1.5 rounded-md px-2.5 text-xs font-medium " +
    "transition-colors disabled:opacity-50 disabled:pointer-events-none";
  const styles = {
    default:
      "border border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-100 " +
      "dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800",
    primary:
      "bg-indigo-600 text-white hover:bg-indigo-500 dark:bg-indigo-500 dark:hover:bg-indigo-400",
    ghost:
      "text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 " +
      "dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100",
  }[variant];

  return (
    <button type="button" onClick={onClick} title={title} disabled={disabled}
            className={`${base} ${styles} ${className}`}>
      {children}
    </button>
  );
}

/** A link that opens in a new tab, styled as a quiet action. */
export function OpenInCanvas({ href, label = "Open in Canvas" }: { href: string; label?: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      title={label}
      aria-label={label}
      className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] font-medium text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
    >
      {label}
    </a>
  );
}

/**
 * Error banner.
 *
 * A session expiry is an instruction rather than a fault, so it gets amber and a
 * link to sign in instead of red and an apology.
 */
export function ErrorBanner({ error, canvasOrigin }: { error: SnapshotError; canvasOrigin: string }) {
  const expired = error.kind === "session-expired";

  return (
    <div
      role="alert"
      className={`flex gap-2.5 rounded-lg border p-3 text-xs ${
        expired
          ? "border-amber-400/40 bg-amber-500/10 text-amber-900 dark:text-amber-200"
          : "border-red-400/40 bg-red-500/10 text-red-900 dark:text-red-200"
      }`}
    >
      <AlertIcon className="size-4 mt-0.5" />
      <div>
        <p className="font-medium">
          {expired ? "You're signed out of Canvas" : "Couldn't reach Canvas"}
        </p>
        <p className="mt-0.5 opacity-90">{error.message}</p>
        {expired && (
          <a href={canvasOrigin} target="_blank" rel="noreferrer"
             className="mt-1.5 inline-block font-medium underline underline-offset-2">
            Open Canvas and sign in →
          </a>
        )}
      </div>
    </div>
  );
}

/**
 * Gradescope is not readable, and the user needs to know *now*.
 *
 * This banner is the integration's most important piece of UI. Some courses keep
 * every assignment on Gradescope, so a failed read means those deadlines are
 * missing from a list that otherwise looks complete — and an empty list is
 * indistinguishable from a clear week. Failing loudly is the entire point;
 * everything else here is a convenience by comparison.
 */
export function GradescopeBanner({
  state,
  message,
}: {
  state: "signed-out" | "error";
  message: string | null;
}) {
  const signedOut = state === "signed-out";

  return (
    <div
      role="alert"
      className="flex gap-2.5 rounded-lg border border-amber-400/40 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200"
    >
      <AlertIcon className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0">
        <p className="font-medium">
          {signedOut ? "Gradescope disconnected" : "Couldn't read Gradescope"}
        </p>
        <p className="mt-0.5 opacity-90">
          {signedOut
            ? "Assignments that live only on Gradescope are missing from this list."
            : (message ?? "Gradescope did not return a page we could read.")}
        </p>
        <a
          href="https://www.gradescope.com/login"
          target="_blank"
          rel="noreferrer"
          className="mt-1.5 inline-block font-medium underline underline-offset-2"
        >
          {signedOut ? "Log in at gradescope.com →" : "Open Gradescope →"}
        </a>
      </div>
    </div>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 py-6 text-xs text-zinc-500 dark:text-zinc-400">
      <span aria-hidden
            className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
      {label}
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-zinc-300 p-6 text-center text-xs text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
      {children}
    </div>
  );
}

/** Uppercase section label used across both surfaces. */
export function SectionLabel({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-2 flex items-baseline justify-between gap-2">
      <h2 className="text-[11px] font-semibold uppercase tracking-[0.04em] text-zinc-500 dark:text-zinc-400">
        {children}
      </h2>
      {right}
    </div>
  );
}
