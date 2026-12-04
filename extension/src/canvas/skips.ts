/**
 * What a refresh skipped (T-2138). A 403 or 404 on one course's resource is not an error for the run: the reader
 * returns empty for it and carries on. Without a record, though, "skipped" and "nothing there" look identical, so the
 * skip is noted here and surfaced as a partial-source note instead of a red error banner.
 *
 * Module-level on purpose: the readers are plain async functions in the background worker, and one refresh runs at a
 * time. `takeSkips()` returns and clears, so each refresh reports only its own skips.
 */
import { AccessDeniedError, NotFoundError } from "./errors";

export interface Skip {
  status: 403 | 404;
  /** Null when the denied URL is not course-scoped (a user-level resource). */
  courseId: number | null;
  /** The resource segment: "files", "modules", "pages", "syllabus"… */
  resource: string;
}

const skips: Skip[] = [];

/** Pull course id and resource out of an API URL or path. */
function classify(url: string): { courseId: number | null; resource: string } {
  const match = /\/courses\/(\d+)(?:\/([a-z_]+))?/.exec(url);
  if (match) return { courseId: Number(match[1]), resource: match[2] ?? "syllabus" };
  const announce = /context_codes(?:\[\]|%5B%5D)=course_(\d+)/.exec(url);
  if (announce) return { courseId: Number(announce[1]), resource: "announcements" };
  const tail = /\/api\/v1\/([a-z_]+)/.exec(url);
  return { courseId: null, resource: tail?.[1] ?? "resource" };
}

/**
 * True (and the skip recorded) when `error` is a per-resource denial or absence that the caller may step past.
 * Anything else, including a session expiry, returns false and must be rethrown.
 */
export function skippable(error: unknown): boolean {
  if (!(error instanceof AccessDeniedError || error instanceof NotFoundError)) return false;
  const url = error.url ?? "";
  const { courseId, resource } = classify(url);
  const status = error instanceof AccessDeniedError ? 403 : 404;
  if (!skips.some((s) => s.status === status && s.courseId === courseId && s.resource === resource)) {
    skips.push({ status, courseId, resource });
  }
  return true;
}

/** Return everything skipped since the last call, and clear it. */
export function takeSkips(): Skip[] {
  return skips.splice(0, skips.length);
}

/**
 * One note per course, with the reason kept apart: "ECE 3030: files, modules (access denied); syllabus (not found)".
 * A 404 is a missing resource, not a refusal, so it is never worded as a denial.
 */
export function describeSkips(
  list: Skip[],
  courses: { id: number; name: string; courseCode: string }[],
): string[] {
  const byCourse = new Map<number | null, { 403: Set<string>; 404: Set<string> }>();
  for (const s of list) {
    const entry = byCourse.get(s.courseId) ?? { 403: new Set<string>(), 404: new Set<string>() };
    entry[s.status].add(s.resource);
    byCourse.set(s.courseId, entry);
  }
  return [...byCourse].map(([id, entry]) => {
    const course = courses.find((c) => c.id === id);
    const label = id === null ? "Canvas" : course ? course.courseCode || course.name : `Course ${id}`;
    const parts: string[] = [];
    if (entry[403].size) parts.push(`${[...entry[403]].join(", ")} (access denied)`);
    if (entry[404].size) parts.push(`${[...entry[404]].join(", ")} (not found)`);
    return `${label}: ${parts.join("; ")}`;
  });
}
