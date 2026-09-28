/**
 * Gathering the prose to scan.
 *
 * Three sources, all Canvas, all read-only:
 *
 * - **Announcements.** Where a date change is actually communicated. The list endpoint
 *   already returns `message`, so the bodies come free with a request the refresh makes
 *   anyway.
 * - **The syllabus.** One request per course, and often the only place exam dates appear.
 * - **Pages whose titles suggest a schedule.** Filtered by title, because fetching every
 *   page of every course to read its prose is a lot of requests for a low hit rate — and
 *   a page called "Lecture 12 notes" is not where deadlines live.
 *
 * Ed Discussion is out of scope: a different service, a different session, and not
 * something this extension has permission to read.
 */

import { getAll, getOne } from "@/src/canvas/client";
import { AccessDeniedError, NotFoundError } from "@/src/canvas/errors";
import { parseHtml } from "@/src/lib/parse-bridge";
import type { Course } from "@/src/types/canvas";
import type { ExtractorSource } from "./types";

/**
 * Page titles worth reading.
 *
 * Deliberately narrow. Widening this is the easy way to multiply requests and false
 * positives at the same time — a syllabus-shaped page is where dates are stated once
 * and authoritatively, and everything else repeats them worse.
 */
const SCHEDULE_TITLE = /\b(exam|prelim|midterm|final|schedule|syllabus|logistics|calendar|important dates)\b/i;

/** Most schedule-ish pages read per course. A bound, not a target. */
const MAX_PAGES_PER_COURSE = 6;

export interface ReviewSources {
  sources: ExtractorSource[];
  /** Titles of things that could not be read, for honest reporting. */
  failed: string[];
}

/** HTML → plain text, in the offscreen document. Empty string on failure. */
async function toText(html: string | null | undefined): Promise<string> {
  if (!html || html.trim() === "") return "";
  try {
    return (await parseHtml("html-to-text", html)).text;
  } catch {
    return "";
  }
}

/**
 * Collect every piece of prose worth scanning for the given courses.
 *
 * Never throws for an unreadable course. A hidden syllabus or a 403 on Pages is routine
 * — an instructor's setting, not a fault — and taking the whole scan down over one would
 * lose the announcements that were readable.
 */
export async function collectReviewSources(courses: Course[]): Promise<ReviewSources> {
  const sources: ExtractorSource[] = [];
  const failed: string[] = [];

  if (courses.length === 0) return { sources, failed };

  // --- Announcements: one request covers every course. ---------------------
  try {
    const raw = await getAll<Record<string, unknown>>("/announcements", {
      "context_codes[]": courses.map((course) => `course_${course.id}`),
    });

    for (const item of raw) {
      const contextCode = typeof item["context_code"] === "string" ? item["context_code"] : "";
      const courseId = Number(contextCode.replace("course_", "")) || 0;
      if (!courses.some((course) => course.id === courseId)) continue;

      const title = typeof item["title"] === "string" ? item["title"] : "Announcement";
      const text = await toText(item["message"] as string | undefined);
      if (!text) continue;

      sources.push({
        kind: "announcement",
        courseId,
        title,
        url: typeof item["html_url"] === "string" ? item["html_url"] : "",
        publishedAt:
          (typeof item["posted_at"] === "string" ? item["posted_at"] : null) ??
          (typeof item["created_at"] === "string" ? item["created_at"] : null),
        text,
      });
    }
  } catch (error) {
    if (!(error instanceof AccessDeniedError || error instanceof NotFoundError)) {
      failed.push("Announcements");
    }
  }

  // --- Syllabus and schedule pages: per course. ----------------------------
  for (const course of courses) {
    try {
      const detail = await getOne<Record<string, unknown>>(`/courses/${course.id}`, {
        "include[]": ["syllabus_body", "term"],
      });

      const text = await toText(detail["syllabus_body"] as string | undefined);
      if (text) {
        sources.push({
          kind: "syllabus",
          courseId: course.id,
          title: `${course.courseCode || course.name} syllabus`,
          url: `${course.htmlUrl}/assignments/syllabus`,
          /*
           * The term's start date, not today.
           *
           * A syllabus is written once and never republished, so it has no useful
           * publication date of its own — and resolving "Friday" against today would
           * move every relative date in it forward every day it went unread.
           */
          publishedAt: course.term.startAt,
          text,
        });
      }
    } catch (error) {
      if (!(error instanceof AccessDeniedError || error instanceof NotFoundError)) {
        failed.push(`${course.courseCode || course.name} syllabus`);
      }
    }

    try {
      const pages = await getAll<Record<string, unknown>>(`/courses/${course.id}/pages`, {
        "include[]": ["body"],
      });

      const interesting = pages
        .filter((page) => SCHEDULE_TITLE.test(String(page["title"] ?? "")))
        .slice(0, MAX_PAGES_PER_COURSE);

      for (const page of interesting) {
        const slug = typeof page["url"] === "string" ? page["url"] : null;
        let body = typeof page["body"] === "string" ? page["body"] : null;

        // The index does not carry bodies on every Canvas build; fetch the few that
        // matter individually when it does not.
        if (!body && slug) {
          const full = await getOne<Record<string, unknown>>(
            `/courses/${course.id}/pages/${encodeURIComponent(slug)}`,
          );
          body = typeof full["body"] === "string" ? full["body"] : null;
        }

        const text = await toText(body);
        if (!text) continue;

        sources.push({
          kind: "page",
          courseId: course.id,
          title: String(page["title"] ?? "Page"),
          url:
            typeof page["html_url"] === "string"
              ? page["html_url"]
              : `${course.htmlUrl}/pages/${slug ?? ""}`,
          publishedAt:
            (typeof page["updated_at"] === "string" ? page["updated_at"] : null) ??
            (typeof page["created_at"] === "string" ? page["created_at"] : null),
          text,
        });
      }
    } catch (error) {
      if (!(error instanceof AccessDeniedError || error instanceof NotFoundError)) {
        failed.push(`${course.courseCode || course.name} pages`);
      }
    }
  }

  return { sources, failed };
}
