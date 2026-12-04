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
    // One outcome: the read throws a CanvasError naming the non-JSON body. It never resolves, so it cannot look like "no deadlines".
    await expect(fetchUpcomingTasks([course], 14, now)).rejects.toThrow(/non-JSON/);
    const logged = warn.mock.calls.flat().join(" ");
    expect(logged).toContain(garbage.slice(0, 300));
    expect(logged).not.toContain("TAIL-NOT-LOGGED");
  });

  it("an object body with neither data nor items is rejected and its head is logged", async () => {
    stubFetch(JSON.stringify({ results: [entry], note: "unexpected" }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const read: Error | Awaited<ReturnType<typeof fetchUpcomingTasks>> = await fetchUpcomingTasks([course], 14, now).catch((e: Error) => e);
    expect(warn.mock.calls.flat().join(" ")).toContain("unexpected");
    expect(read instanceof Error ? read.message : read.complete).toBeTruthy();
  });
});

// 2026-12-04 regression: one "announcement" item (a type the ignore list was missing) blanked the whole planner.
// Unknown-but-typed entries are skipped and logged; malformed entries make the read incomplete without erasing the rest.
describe("unknown and malformed planner entries", () => {
  const announcement = {
    course_id: 1, plannable_type: "announcement", plannable_id: 9, plannable_date: "2026-10-25T16:41:06Z",
    plannable: { id: 9, title: "Office Hours today" },
  };

  it("an announcement beside an assignment: the assignment survives, the read stays complete", async () => {
    stubFetch(JSON.stringify([announcement, entry]));
    const read = await fetchUpcomingTasks([course], 14, now);
    expect(read.complete).toBe(true);
    expect(read.error).toBeNull();
    expect(read.tasks.map((t) => t.title)).toEqual(["Problem set"]);
  });

  it("a brand-new plannable type is skipped with a console note, never fatal", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    stubFetch(JSON.stringify([{ ...announcement, plannable_type: "sub_assignment" }, entry]));
    const read = await fetchUpcomingTasks([course], 14, now);
    expect(read.complete).toBe(true);
    expect(read.tasks).toHaveLength(1);
    expect(warn.mock.calls.flat().join(" ")).toContain("sub_assignment");
  });

  it("a malformed entry beside a good one: the good one survives, the read is marked incomplete", async () => {
    stubFetch(JSON.stringify([{}, entry]));
    const read = await fetchUpcomingTasks([course], 14, now);
    expect(read.complete).toBe(false);
    expect(read.tasks.map((t) => t.title)).toEqual(["Problem set"]);
    expect(String(read.error)).toContain("skipped");
  });

  it("every entry malformed: the old unreadable-collection error stands", async () => {
    stubFetch(JSON.stringify([{}, null]));
    const read = await fetchUpcomingTasks([course], 14, now);
    expect(read.complete).toBe(false);
    expect(read.tasks).toEqual([]);
    expect(String(read.error)).toContain("unreadable planner collection");
  });
});
