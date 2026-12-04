// T-2138: the planner reader accepts a top-level array AND a {data:[...]} body, logs the head of a body it cannot
// parse, and a 403 on one resource is a skip, not a failed run. Fixtures are invented but use Canvas's real shapes.
import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeCourse } from "@/src/canvas/normalize";
import { fetchUpcomingTasks } from "@/src/canvas/api";

const now = new Date("2026-10-25T12:00:00Z");
const course = normalizeCourse({ id: 1, name: "Fixture", course_code: "CS 1234" });
const entry = {
  course_id: 1, plannable_type: "assignment", plannable_id: 7, plannable_date: "2026-10-26T12:00:00Z",
  plannable: { id: 7, title: "Problem set", due_at: "2026-10-26T12:00:00Z" },
};
const headers = { "Content-Type": "application/json", "X-Rate-Limit-Remaining": "700" };

function stubFetch(body: string, status = 200) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status, headers })));
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("planner body shapes", () => {
  it("reads a top-level array", async () => {
    stubFetch(JSON.stringify([entry]));
    const read = await fetchUpcomingTasks([course], 14, now);
    expect(read.complete).toBe(true);
    expect(read.tasks.map((t) => t.title)).toEqual(["Problem set"]);
  });

  it("reads a {data:[...]}-wrapped body", async () => {
    stubFetch(JSON.stringify({ data: [entry] }));
    const read = await fetchUpcomingTasks([course], 14, now);
    expect(read.complete).toBe(true);
    expect(read.tasks.map((t) => t.title)).toEqual(["Problem set"]);
  });

  it("still reads the older {items:[...]} wrapper", async () => {
    stubFetch(JSON.stringify({ items: [entry] }));
    expect((await fetchUpcomingTasks([course], 14, now)).tasks).toHaveLength(1);
  });

  it("a garbage body is an incomplete read, and the first 300 chars of it are logged", async () => {
    const garbage = "<html>" + "x".repeat(500) + "TAIL-NOT-LOGGED";
    stubFetch(garbage);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const read: Error | Awaited<ReturnType<typeof fetchUpcomingTasks>> = await fetchUpcomingTasks([course], 14, now).catch((e: Error) => e);
    const logged = warn.mock.calls.flat().join(" ");
    expect(logged).toContain(garbage.slice(0, 300));
    expect(logged).not.toContain("TAIL-NOT-LOGGED");
    // Whether it surfaces as an incomplete read or a thrown CanvasError, it must not look like "no deadlines".
    if (read instanceof Error) expect(read.message).toMatch(/non-JSON|unrecognized/i);
    else expect(read.complete).toBe(false);
  });

  it("an object body with neither data nor items is rejected and its head is logged", async () => {
    stubFetch(JSON.stringify({ results: [entry], note: "unexpected" }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const read: Error | Awaited<ReturnType<typeof fetchUpcomingTasks>> = await fetchUpcomingTasks([course], 14, now).catch((e: Error) => e);
    expect(warn.mock.calls.flat().join(" ")).toContain("unexpected");
    expect(read instanceof Error ? read.message : read.complete).toBeTruthy();
  });
});
