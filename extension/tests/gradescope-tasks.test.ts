/**
 * Gradescope assignments as Tasks, and deduplication against Canvas.
 *
 * The rows below are the five CS 3700 assignments the spike read from the real
 * account, with a sixth added for the acceptance case (Programming Project 3, due
 * October 7th). Their statuses, dates and hrefs are as reported.
 *
 * The acceptance criteria for this milestone are asserted directly:
 *
 * - Worksheet 3 (due Sep 28, no submission) is upcoming and unsubmitted.
 * - Programming Project 3 (due Oct 7) appears.
 * - Worksheets 1–2 and Projects 1–2 read as submitted.
 * - Worksheet 2 shows that it was late.
 */

import { describe, expect, it } from "vitest";
import { foldTitle, mergeTasks, toTask } from "@/src/gradescope/tasks";
import type { GradescopeAssignmentRow, GradescopeCourse } from "@/src/gradescope/parse";
import { taskStatus } from "@/src/lib/task-status";
import type { Course, Task } from "@/src/types/canvas";

/** Late in the evening of Sunday 27 September 2026, when the spike ran. */
const NOW = new Date("2026-09-27T22:00:00Z");

const CS3700_GS: GradescopeCourse = {
  id: "1367936",
  shortname: "CS3700/CS5700",
  name: "CS 3700 COMBINED Foundations of AI Reasoning and Decision-Making (2026FA)",
  term: "Fall 2026",
};

const CS3700_CANVAS = {
  id: 55,
  courseCode: "CS 3700",
  name: "Foundations of AI Reasoning and Decision-Making",
  term: { id: 1, name: "Fall 2026", startAt: null, endAt: null, code: "FA26" },
} as Course;

function row(
  name: string,
  status: string,
  due: string,
  options: { late?: boolean; lateDue?: string; submissionId?: string } = {},
): GradescopeAssignmentRow {
  return {
    name,
    href: `/courses/1367936/assignments/900/submissions/${options.submissionId ?? "new"}`,
    statusText: status,
    scoreText: null,
    submittedLate: options.late ?? false,
    due: { datetime: due, text: "" },
    lateDue: options.lateDue ? { datetime: options.lateDue, text: "Late Due Date: …" } : null,
    released: null,
  };
}

const ROWS = [
  row("Worksheet 1: Search", "Submitted", "2026-09-14 23:59:00 -0400", {
    submissionId: "426259886",
    lateDue: "2026-12-12 23:59:00 -0500",
  }),
  row("Programming project 1", "Submitted", "2026-09-14 23:59:00 -0400", {
    submissionId: "426326119",
  }),
  row("Programming project 2", "Submitted", "2026-09-23 23:59:00 -0400", {
    submissionId: "429719165",
  }),
  row("Worksheet 2: Game trees", "Submitted", "2026-09-21 23:59:00 -0400", {
    submissionId: "429086126",
    late: true,
  }),
  row("Worksheet 3: Markov Decision Processes", "No Submission", "2026-09-28 23:59:00 -0400"),
  row("Programming project 3", "No Submission", "2026-10-07 23:59:00 -0400"),
];

const tasks = ROWS.map((r) => toTask(r, CS3700_GS, CS3700_CANVAS, NOW));
const find = (title: string) => tasks.find((task) => task.title === title)!;

describe("toTask", () => {
  it("produces an ordinary Task, so no view needs a special case", () => {
    expect(find("Worksheet 3: Markov Decision Processes")).toMatchObject({
      kind: "assignment",
      source: "gradescope",
      courseId: 55,
      courseCode: "CS 3700",
      dueAt: "2026-09-29T03:59:00.000Z",
    });
  });

  it("links to Gradescope, where the work is actually handed in", () => {
    expect(find("Worksheet 1: Search").htmlUrl).toBe(
      "https://www.gradescope.com/courses/1367936/assignments/900/submissions/426259886",
    );
  });

  it("keeps the late deadline separate from the due date", () => {
    const task = find("Worksheet 1: Search");
    expect(task.dueAt).toBe("2026-09-15T03:59:00.000Z");
    // December, and never substituted for the September due date.
    expect(task.lateDueAt).toBe("2026-12-13T04:59:00.000Z");
  });

  it("labels an unmapped course with Gradescope's own shortname", () => {
    // A Gradescope course with no Canvas counterpart still has to be usable.
    const orphan = toTask(ROWS[0]!, CS3700_GS, null, NOW);
    expect(orphan).toMatchObject({ courseId: 0, courseCode: "CS3700/CS5700" });
  });

  it("gives rows without a link a unique id from the title", () => {
    const a = toTask({ ...ROWS[0]!, href: null }, CS3700_GS, null, NOW);
    const b = toTask({ ...ROWS[1]!, href: null }, CS3700_GS, null, NOW);
    expect(a.id).not.toBe(b.id);
  });

  it("does not invent a submission timestamp it was never given", () => {
    // Gradescope's table publishes no submission time. A fabricated one would put a
    // specific, wrong time on the row.
    expect(find("Worksheet 1: Search").submission?.submittedAt).toBeNull();
  });

  it("lets the due date decide when the status text is unrecognised", () => {
    // An unreadable status must never be allowed to claim work was handed in.
    const unknown = toTask(
      { ...ROWS[4]!, statusText: "Something Gradescope Renamed" },
      CS3700_GS, CS3700_CANVAS, NOW,
    );
    expect(taskStatus(unknown, NOW)).toBe("due-soon");
  });
});

describe("acceptance: CS 3700 as the spike read it", () => {
  it("Worksheet 3 is due tomorrow and unsubmitted", () => {
    const task = find("Worksheet 3: Markov Decision Processes");
    expect(task.dueAt).toBe("2026-09-29T03:59:00.000Z");
    expect(taskStatus(task, NOW)).toBe("due-soon");
  });

  it("Programming project 3 appears, due October 7th", () => {
    expect(find("Programming project 3").dueAt).toBe("2026-10-08T03:59:00.000Z");
  });

  it.each([
    "Worksheet 1: Search",
    "Worksheet 2: Game trees",
    "Programming project 1",
    "Programming project 2",
  ])("%s reads as submitted on Gradescope", (title) => {
    // Not "submitted" — the badge must name the system, because Canvas has no
    // record of any of these.
    expect(taskStatus(find(title), NOW)).toBe("submitted-gradescope");
  });

  it("Worksheet 2 shows that it was late", () => {
    expect(find("Worksheet 2: Game trees").submission?.late).toBe(true);
    // And the others do not.
    expect(find("Worksheet 1: Search").submission?.late).toBe(false);
  });
});

// --------------------------------------------------------------------------
// Deduplication
// --------------------------------------------------------------------------

const canvasTask = (overrides: Partial<Task> = {}): Task => ({
  id: "assignment:4821993",
  canvasId: 4821993,
  kind: "assignment",
  source: "canvas",
  title: "Worksheet 3: Markov Decision Processes",
  htmlUrl: "https://canvas.cornell.edu/courses/55/assignments/4821993",
  courseId: 55,
  courseName: "Foundations of AI",
  courseCode: "CS 3700",
  dueAt: "2026-09-29T03:59:00.000Z",
  unlockAt: null,
  lockAt: null,
  lateDueAt: null,
  allDay: false,
  pointsPossible: 20,
  submissionTypes: ["online_upload"],
  lockedForUser: false,
  submission: null,
  ...overrides,
});

describe("mergeTasks", () => {
  const gradescopeTask = find("Worksheet 3: Markov Decision Processes");

  it("keeps one row when both systems list the same work", () => {
    const merged = mergeTasks([canvasTask()], [gradescopeTask]);
    expect(merged).toHaveLength(1);
  });

  /**
   * Gradescope wins, and this is why.
   *
   * For a course that collects through Gradescope, the Canvas assignment is a stub
   * with no submission recorded against it — so Canvas reports "not submitted" for
   * work handed in weeks ago. Preferring Canvas would make the merged row *less*
   * true than either source alone.
   */
  it("prefers the Gradescope record, which holds the truer submission state", () => {
    const submitted = toTask(
      row("Worksheet 3: Markov Decision Processes", "Submitted", "2026-09-28 23:59:00 -0400", {
        submissionId: "1",
      }),
      CS3700_GS, CS3700_CANVAS, NOW,
    );

    const [merged] = mergeTasks([canvasTask()], [submitted]);
    expect(merged?.source).toBe("gradescope");
    expect(taskStatus(merged!, NOW)).toBe("submitted-gradescope");
  });

  it("carries across what only Canvas knows", () => {
    // Gradescope's table has no point total, and the Canvas id keeps the row
    // traceable to both systems. The merged record beats either source alone.
    const [merged] = mergeTasks([canvasTask()], [gradescopeTask]);
    expect(merged).toMatchObject({ pointsPossible: 20, canvasId: 4821993 });
  });

  it("matches across punctuation and case differences", () => {
    const canvas = canvasTask({ title: "worksheet 3 — markov decision processes" });
    expect(mergeTasks([canvas], [gradescopeTask])).toHaveLength(1);
  });

  /**
   * Deliberately conservative.
   *
   * "Lab 3" and "Lab 3 — UART Driver" are probably the same work, and a threshold
   * loose enough to merge them also merges "Worksheet 1" with "Worksheet 11". A
   * missed merge shows one extra row; a wrong merge hides a deadline behind a
   * status from the wrong system.
   */
  it("does not merge titles that merely resemble each other", () => {
    const canvas = canvasTask({ title: "Worksheet 3" });
    expect(mergeTasks([canvas], [gradescopeTask])).toHaveLength(2);
  });

  it("never merges across courses", () => {
    const otherCourse = canvasTask({ courseId: 99, id: "assignment:99" });
    expect(mergeTasks([otherCourse], [gradescopeTask])).toHaveLength(2);
  });

  it("never merges a task whose course is unmapped", () => {
    // `courseId: 0` means we do not know which course this is, so there is nothing
    // to be confident about.
    const orphan = toTask(ROWS[4]!, CS3700_GS, null, NOW);
    expect(mergeTasks([canvasTask()], [orphan])).toHaveLength(2);
  });

  it("keeps Canvas tasks that Gradescope says nothing about", () => {
    const unrelated = canvasTask({ id: "assignment:1", title: "Prelim 1 reflection" });
    const merged = mergeTasks([canvasTask(), unrelated], [gradescopeTask]);
    expect(merged.map((t) => t.title)).toContain("Prelim 1 reflection");
    expect(merged).toHaveLength(2);
  });

  it("passes Gradescope tasks through when Canvas has nothing at all", () => {
    expect(mergeTasks([], tasks)).toHaveLength(tasks.length);
  });
});

describe("foldTitle", () => {
  it("ignores case, punctuation and spacing", () => {
    expect(foldTitle("Worksheet 3: Markov Decision Processes")).toBe(
      foldTitle("worksheet 3 — markov  decision processes"),
    );
  });

  it("keeps digits, so 1 and 11 stay different", () => {
    expect(foldTitle("Worksheet 1")).not.toBe(foldTitle("Worksheet 11"));
  });
});
