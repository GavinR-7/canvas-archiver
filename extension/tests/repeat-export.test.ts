import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EMPTY_SNAPSHOT, type Snapshot } from "@/src/lib/messages";
import type { TaskRead } from "@/src/lib/source-read";
import type { Task } from "@/src/types/canvas";
import { normalizeCourse, normalizePlannerItem } from "@/src/canvas/normalize";
import { buildDueFile, serialize, sameContent } from "@/src/sync/due";

const mocks = vi.hoisted(() => {
  const read = async (): Promise<TaskRead> => ({ tasks: [], complete: true, unavailableCourseIds: [], error: null });
  return {
    canvas: vi.fn(read), gradescope: vi.fn(read), syllabus: vi.fn(read), ed: vi.fn(read),
    files: vi.fn(async (): Promise<{ tasks: Task[]; unreadable: number }> => ({ tasks: [], unreadable: 0 })),
    previous: null as Snapshot | null, data: {} as Record<string, unknown>,
  };
});
vi.mock("@/src/canvas/api", () => ({
  fetchUser: async () => ({ id: 1 }), fetchActiveCourses: async () => [course, course2], fetchUpcomingTasks: mocks.canvas,
}));
vi.mock("@/src/gradescope/api", () => ({ fetchGradescopeTasks: mocks.gradescope }));
vi.mock("@/src/dates/syllabus", () => ({ fetchSyllabusTasks: mocks.syllabus }));
vi.mock("@/src/dates/syllabus-files", () => ({ syllabusFileTasks: mocks.files }));
vi.mock("@/src/ed/api", () => ({ fetchEdTasks: mocks.ed }));
vi.mock("@/src/consent/consent", () => ({ hasConsent: async () => true }));
vi.mock("@/src/feed/settings", () => ({ loadFeed: async () => ({ enabled: false }), minutesUntilHour: () => 1 }));
vi.mock("@/src/lib/storage", () => ({ loadSnapshot: async () => mocks.previous ?? EMPTY_SNAPSHOT, saveSnapshot: async (s: Snapshot) => { mocks.previous = s; } }));

const now = new Date("2026-10-25T12:00:00Z");
const course = normalizeCourse({ id: 1, name: "Fixture One", course_code: "CS 1234" });
const course2 = normalizeCourse({ id: 2, name: "Fixture Two", course_code: "MATH 2210" });
function item(courseId: 1 | 2, id: number, title: string, days: number | null, source: Task["source"] = "canvas"): Task {
  const due = days === null ? null : new Date(now.getTime() + days * 86_400_000).toISOString();
  const courses = new Map([[1, course], [2, course2]]);
  return {
    ...normalizePlannerItem({ course_id: courseId, plannable_id: id, plannable_type: "assignment",
      plannable_date: due, plannable: { id, title, due_at: due } }, courses)!, source,
  };
}
beforeEach(() => {
  vi.resetModules(); vi.resetAllMocks(); vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now);
  const empty = { tasks: [], complete: true, unavailableCourseIds: [], error: null };
  for (const mock of [mocks.canvas, mocks.gradescope, mocks.syllabus, mocks.ed]) mock.mockResolvedValue(empty);
  mocks.files.mockResolvedValue({ tasks: [], unreadable: 0 });
  mocks.previous = null; mocks.data = {};
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

async function refresh() {
  vi.resetModules();
  let listener!: (message: { type: string }, sender: unknown, reply: (snapshot: Snapshot) => void) => boolean;
  vi.stubGlobal("defineBackground", (setup: () => void) => setup());
  vi.stubGlobal("chrome", {
    alarms: { get: async () => ({}), clear: async () => {}, onAlarm: { addListener: vi.fn() } },
    runtime: { onInstalled: { addListener: vi.fn() }, onMessage: { addListener: (fn: typeof listener) => { listener = fn; } } },
    storage: {
      onChanged: { addListener: vi.fn() },
      local: { get: async (key: string) => ({ [key]: mocks.data[key] }), set: async (value: Record<string, unknown>) => { Object.assign(mocks.data, value); } },
    },
  });
  await import("@/entrypoints/background");
  return new Promise<Snapshot>((resolve) => listener({ type: "REFRESH" }, {}, resolve));
}

type Run = { ids: string[]; items: ReturnType<typeof buildDueFile>["items"]; text: string; snapshotTasks: number };
async function exportOnce(): Promise<Run> {
  const snapshot = await refresh();
  const file = buildDueFile(snapshot.tasks, now);
  return { ids: file.items.map((i) => i.id), items: file.items, text: serialize(file), snapshotTasks: snapshot.tasks.length };
}

it("repeat exports of a two-course fixture: stable IDs, no duplicates, only the changed due date differs", async () => {
  const fixture = (a2Days: number) => [
    item(1, 101, "Homework 1", 3), item(1, 102, "Homework 2", a2Days),
    item(2, 201, "Problem Set 1", 4),
    item(2, 201, "Problem Set 1", 4),            // planner returns the same assignment twice
    item(2, 202, "Reading Response", null),       // unknown due date
    item(1, 103, "Lab Report", 6, "syllabus"),    // prose-read, unconfirmed
  ].map((t) => (t.source === "syllabus" ? { ...t, unconfirmed: true } : t));
  const feed = (rows: Task[]) => mocks.canvas.mockResolvedValue({ tasks: rows, complete: true, unavailableCourseIds: [], error: null });

  feed(fixture(5)); const run1 = await exportOnce();
  feed(fixture(5)); const run2 = await exportOnce();
  feed(fixture(7)); const run3 = await exportOnce();

  const unique = (r: Run) => new Set(r.ids).size === r.ids.length;
  const counts = [run1, run2, run3].map((r) => ({ items: r.items.length, unique: new Set(r.ids).size, snapshot: r.snapshotTasks, unknownDate: r.snapshotTasks - r.items.length, unconfirmed: r.items.filter((i) => i.unconfirmed).length }));
  console.log("T2091 per-run", JSON.stringify(counts));
  // the actual difference between run 2 and run 3
  type Change = { id: string; added?: true; from?: { dueAt: string; dueDay: string }; to?: { dueAt: string; dueDay: string } };
  const diff: Change[] = run3.items.flatMap((n): Change[] => { const o = run2.items.find((x) => x.id === n.id); return !o ? [{ id: n.id, added: true }] : JSON.stringify(o) === JSON.stringify(n) ? [] : [{ id: n.id, from: { dueAt: o.dueAt, dueDay: o.dueDay }, to: { dueAt: n.dueAt, dueDay: n.dueDay } }]; });
  console.log("T2091 diff run2->run3", JSON.stringify(diff));

  expect([run1, run2, run3].every(unique)).toBe(true);           // duplicate behaviour: the doubled row collapses
  expect(run1.ids).toEqual(run2.ids);                            // stable IDs across unchanged exports
  expect(run1.text).toBe(run2.text);                             // byte-identical (generatedAt is `now`, fixed)
  expect(sameContent(run1.text, JSON.parse(run2.text))).toBe(true);   // an unchanged export would make no git commit
  expect(sameContent(run2.text, JSON.parse(run3.text))).toBe(false);  // the changed due date would
  expect([...run3.ids].sort()).toEqual([...run2.ids].sort());    // a date change does not mint a new ID (order may change: items sort by due date)
  expect(diff).toHaveLength(1);                                  // exactly one item changed...
  expect(diff[0]).toMatchObject({ id: "assignment:102" });       // ...the one we edited
  expect(run3.items.find((i) => i.id === "assignment:202")).toBeUndefined(); // unknown-date row stays out of due.json
});
