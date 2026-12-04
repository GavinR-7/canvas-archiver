// T-2138 (d): a 403 on one course's resource is a skip with a note, never fatal for the run. Other courses and other
// resources of the same course keep reading, and the skips are listed so the UI can say what is missing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchCourseFiles, fetchCourseSources } from "@/src/files/api";
import { describeSkips, takeSkips } from "@/src/canvas/skips";

const headers = { "Content-Type": "application/json", "X-Rate-Limit-Remaining": "700" };
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers });
// A plain denial: Canvas's 403 body for a disabled feature (not the "Rate Limit Exceeded" body, which is throttling).
const denied = () => new Response(JSON.stringify({ status: "unauthorized", errors: [{ message: "user not authorized to perform that action" }] }), { status: 403, headers });

beforeEach(() => { takeSkips(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("per-course 403 is a skip", () => {
  it("returns an empty list and records what was skipped, instead of throwing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => denied()));
    await expect(fetchCourseFiles(12)).resolves.toEqual([]);
    const skips = takeSkips();
    expect(skips).toEqual([{ status: 403, courseId: 12, resource: "files" }]);
  });

  it("one course's 403 does not stop another course from reading", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("/courses/12/")) return denied();
      return ok([]);
    }));
    await expect(fetchCourseSources(12)).resolves.toBeDefined();
    await expect(fetchCourseSources(13)).resolves.toBeDefined();
    const skips = takeSkips();
    expect(skips.length).toBeGreaterThan(0);
    expect(skips.every((s) => s.courseId === 12)).toBe(true);
  });

  it("a 403 on one resource leaves the course's other resources readable", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("/courses/12/files")) return denied();
      if (url.includes("/courses/12/assignments")) return ok([{ id: 5, name: "HW 1", description: "<p>x</p>" }]);
      return ok([]);
    }));
    const sources = await fetchCourseSources(12);
    expect(JSON.stringify(sources)).toContain("HW 1");
    expect(takeSkips().map((s) => s.resource)).toContain("files");
  });

  it("describes the skips as one note per course, with the course name when known", () => {
    const notes = describeSkips(
      [
        { status: 403, courseId: 12, resource: "files" },
        { status: 403, courseId: 12, resource: "modules" },
        { status: 404, courseId: 12, resource: "files" },
        { status: 403, courseId: 99, resource: "pages" },
      ],
      [{ id: 12, name: "Signals", courseCode: "ECE 3030" }],
    );
    expect(notes).toEqual(["ECE 3030: files, modules (access denied); files (not found)", "Course 99: pages (access denied)"]);
  });
});
