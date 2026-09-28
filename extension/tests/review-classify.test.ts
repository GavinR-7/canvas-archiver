/**
 * Classifying proposals against what is already tracked.
 *
 * The acceptance case this exists for: the user had **already added Prelim 1 by hand**
 * before the scanner ever ran. Proposing it back to them would be the behaviour that
 * teaches someone to stop reading the review list — and once they stop reading it, the
 * one proposal that mattered goes unread too.
 */

import { describe, expect, it } from "vitest";
import { classifyCandidates } from "@/src/review/classify";
import { ruleBasedExtractor } from "@/src/review/extract";
import type { RawCandidate } from "@/src/review/types";
import { ownTaskToTask } from "@/src/lib/manual-tasks";
import type { Course, Task } from "@/src/types/canvas";
import type { OwnTask } from "@/src/types/overlay";

const NOW = new Date("2026-09-27T16:00:00Z");
const ECE3030 = { id: 30, courseCode: "ECE 3030", name: "Electromagnetics" } as Course;

function candidatesFrom(title: string, text: string, publishedAt: string): RawCandidate[] {
  return ruleBasedExtractor.extract(
    [{
      kind: "announcement",
      courseId: 30,
      title,
      url: "https://canvas.cornell.edu/courses/30/discussion_topics/1",
      publishedAt,
      text,
    }],
    { now: NOW },
  );
}

const PRELIM_CANDIDATES = candidatesFrom(
  "Prelim 1 plans",
  "Prelim 1 will be held on Tuesday, September 29 at 7:30 PM in Phillips 101.",
  "2026-09-24T18:00:00Z",
);

const HW4_CANDIDATES = candidatesFrom(
  "HW4 Extension",
  "HW4 is now due next Wednesday at 11:59pm instead of Monday.",
  "2026-09-25T15:00:00Z",
);

/** A Canvas assignment, as the planner returns one. */
const canvasTask = (title: string, dueAt: string | null, id = "assignment:1"): Task =>
  ({
    id,
    canvasId: 1,
    kind: "assignment",
    source: "canvas",
    title,
    htmlUrl: "https://canvas.cornell.edu/courses/30/assignments/1",
    courseId: 30,
    courseName: "Electromagnetics",
    courseCode: "ECE 3030",
    dueAt,
    unlockAt: null,
    lockAt: null,
    lateDueAt: null,
    allDay: false,
    pointsPossible: 20,
    submissionTypes: [],
    lockedForUser: false,
    submission: null,
  }) as Task;

/** The exam the user entered by hand before the scanner existed. */
const manualPrelim = (dueAt: string | null): Task => {
  const own: OwnTask = {
    id: "own-prelim1",
    title: "Prelim 1",
    dueAt,
    courseId: 30,
    kind: "exam",
    location: "Phillips 101",
    notes: null,
    done: false,
    createdAt: "2026-09-24T20:00:00Z",
    updatedAt: "2026-09-24T20:00:00Z",
  };
  return ownTaskToTask(own, [ECE3030]);
};

const none = new Set<string>();

describe("acceptance: Prelim 1 is already tracked", () => {
  it("is not proposed again when the user has already added it", () => {
    const classified = classifyCandidates(
      PRELIM_CANDIDATES,
      [manualPrelim("2026-09-29T23:30:00.000Z")],
      none,
    );
    expect(classified).toEqual([]);
  });

  /**
   * Matched at day resolution, not to the minute.
   *
   * The user typed 7:30 PM; the announcement says 7:30 PM; but a user who typed 7:00,
   * or left the time blank, means the same exam. Demanding an exact timestamp would
   * hand them their own entry back as a "change".
   */
  it.each([
    ["the same evening", "2026-09-29T23:30:00.000Z"],
    ["a different time that day", "2026-09-29T20:00:00.000Z"],
    ["end of that day, from a blank time field", "2026-09-30T03:59:00.000Z"],
  ])("recognises a manual entry on %s", (_label, dueAt) => {
    expect(classifyCandidates(PRELIM_CANDIDATES, [manualPrelim(dueAt)], none)).toEqual([]);
  });

  it("does propose it when nothing is tracked", () => {
    const [first] = classifyCandidates(PRELIM_CANDIDATES, [], none);
    expect(first?.classification.kind).toBe("new-task");
  });

  it("proposes a change when the tracked date is a different day", () => {
    // The exam moved after the user entered it. That is worth surfacing.
    const [first] = classifyCandidates(
      PRELIM_CANDIDATES,
      [manualPrelim("2026-10-06T23:30:00.000Z")],
      none,
    );
    expect(first?.classification).toMatchObject({
      kind: "date-change",
      taskTitle: "Prelim 1",
      to: "2026-09-29T23:30:00.000Z",
    });
  });
});

describe("acceptance: HW4 is a change, not a new task", () => {
  it("matches HW4 to a Canvas assignment called Homework 4", () => {
    const [first] = classifyCandidates(
      HW4_CANDIDATES,
      [canvasTask("Homework 4", "2026-09-29T03:59:00.000Z")],
      none,
    );

    expect(first?.classification).toMatchObject({
      kind: "date-change",
      taskId: "assignment:1",
      taskTitle: "Homework 4",
      from: "2026-09-29T03:59:00.000Z",
      to: "2026-10-01T03:59:00.000Z",
    });
  });

  it.each([
    "Homework 4",
    "Homework 4: Waveguides",
    "HW 4",
    "hw4",
  ])("matches a task titled %s", (title) => {
    const [first] = classifyCandidates(
      HW4_CANDIDATES,
      [canvasTask(title, "2026-09-29T03:59:00.000Z")],
      none,
    );
    expect(first?.classification.kind).toBe("date-change");
  });

  it("does not match a different homework", () => {
    const [first] = classifyCandidates(
      HW4_CANDIDATES,
      [canvasTask("Homework 5", "2026-09-29T03:59:00.000Z")],
      none,
    );
    // No match at all, so this is a proposal for something new rather than a change to
    // the wrong assignment — which would silently move HW5's deadline.
    expect(first?.classification.kind).toBe("new-task");
  });

  it("does not match across courses", () => {
    const otherCourse = { ...canvasTask("Homework 4", "2026-09-29T03:59:00.000Z"), courseId: 31 };
    const [first] = classifyCandidates(HW4_CANDIDATES, [otherCourse], none);
    expect(first?.classification.kind).toBe("new-task");
  });

  it("prefers the manual task when a subject matches two things", () => {
    // A Canvas assignment and the user's own entry for the same work. The user's own
    // is the one they will expect to see change.
    const manual = ownTaskToTask(
      {
        id: "own-hw4", title: "Homework 4", dueAt: "2026-09-29T03:59:00.000Z",
        courseId: 30, kind: "assignment", location: null, notes: null, done: false,
        createdAt: "", updatedAt: "",
      },
      [ECE3030],
    );

    const [first] = classifyCandidates(
      HW4_CANDIDATES,
      [canvasTask("Homework 4", "2026-09-29T03:59:00.000Z"), manual],
      none,
    );
    expect(first?.classification).toMatchObject({ taskId: "manual:own-hw4" });
  });
});

describe("dismissal", () => {
  it("never proposes a dismissed candidate again", () => {
    const dismissed = new Set(PRELIM_CANDIDATES.map((c) => c.id));
    expect(classifyCandidates(PRELIM_CANDIDATES, [], dismissed)).toEqual([]);
  });

  it("does not dismiss anything else", () => {
    const dismissed = new Set(["rc_somethingelse"]);
    expect(classifyCandidates(PRELIM_CANDIDATES, [], dismissed)).toHaveLength(1);
  });
});

describe("ordering", () => {
  it("puts the soonest proposal first", () => {
    const later = candidatesFrom(
      "Prelim 2", "Prelim 2 is on November 5.", "2026-09-25T12:00:00Z",
    );
    const sooner = candidatesFrom(
      "HW4 Extension", "HW4 is due Wednesday.", "2026-09-25T12:00:00Z",
    );

    const classified = classifyCandidates([...later, ...sooner], [], none);
    expect(classified.map((c) => c.subject)).toEqual(["Homework 4", "Prelim 2"]);
  });
});
