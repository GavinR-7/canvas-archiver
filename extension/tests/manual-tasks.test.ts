/**
 * Tasks the user enters by hand.
 *
 * The interesting part is the boundary between a **local wall clock** — what
 * someone types into a date and a time field — and **ISO UTC**, which is how
 * everything is stored and compared. Getting that wrong produces an exam an hour
 * out, or on the wrong day, and only for users in some timezones.
 *
 * `TZ` is set per test where the conversion depends on it, so these assertions
 * hold wherever the suite runs.
 */

import { afterEach, describe, expect, it } from "vitest";
import {
  EMPTY_TASK_FORM,
  formToOwnTask,
  isoToLocal,
  localToIso,
  ownTaskToForm,
  ownTaskToTask,
} from "@/src/lib/manual-tasks";
import { taskStatus } from "@/src/lib/task-status";
import type { Course } from "@/src/types/canvas";
import type { OwnTask } from "@/src/types/overlay";

const originalTz = process.env.TZ;
afterEach(() => {
  process.env.TZ = originalTz;
});

describe("localToIso", () => {
  /**
   * The conversion is local, not UTC.
   *
   * `new Date("2026-10-07T23:59")` — with no zone suffix — is specified to parse as
   * local time, which is what a user typing into a date field means. Appending `Z`
   * instead would silently move the deadline by the offset, in the direction that
   * makes an exam appear on the wrong day for anyone west of Greenwich.
   */
  it("reads the date and time as local", () => {
    process.env.TZ = "America/New_York";
    expect(localToIso("2026-10-07", "23:59")).toBe("2026-10-08T03:59:00.000Z");
  });

  it("gives the same wall clock a different instant in a different zone", () => {
    process.env.TZ = "UTC";
    expect(localToIso("2026-10-07", "23:59")).toBe("2026-10-07T23:59:00.000Z");
  });

  /**
   * A missing time means the end of the day, not the start.
   *
   * "The exam is on the 7th" means the 7th is still ahead of you all day. Midnight
   * would mark it overdue for the entire day it is due — the most annoying possible
   * default.
   */
  it("defaults a missing time to 11:59 PM", () => {
    process.env.TZ = "UTC";
    expect(localToIso("2026-10-07", "")).toBe("2026-10-07T23:59:00.000Z");
  });

  it("returns null with no date, because a task need not have one", () => {
    expect(localToIso("", "23:59")).toBeNull();
    expect(localToIso("", "")).toBeNull();
  });

  it("returns null rather than an Invalid Date for nonsense", () => {
    expect(localToIso("not-a-date", "99:99")).toBeNull();
  });
});

describe("isoToLocal", () => {
  it("round-trips through the form", () => {
    process.env.TZ = "America/New_York";
    const iso = localToIso("2026-10-07", "23:59");
    expect(isoToLocal(iso)).toEqual({ date: "2026-10-07", time: "23:59" });
  });

  /**
   * Built from local date parts, not from `toISOString().slice(...)`.
   *
   * An 11:59 PM deadline in New York is 03:59 the *next day* in UTC, so slicing the
   * ISO string would show the user a date one day later than the one they entered —
   * and editing the task would then save that wrong date.
   */
  it("does not shift the date across midnight", () => {
    process.env.TZ = "America/New_York";
    expect(isoToLocal("2026-10-08T03:59:00.000Z")).toEqual({
      date: "2026-10-07",
      time: "23:59",
    });
  });

  it("returns empty fields for no date", () => {
    expect(isoToLocal(null)).toEqual({ date: "", time: "" });
    expect(isoToLocal("nonsense")).toEqual({ date: "", time: "" });
  });
});

describe("formToOwnTask", () => {
  it("builds a task from the form", () => {
    process.env.TZ = "UTC";
    const task = formToOwnTask({
      ...EMPTY_TASK_FORM,
      title: "Prelim 2",
      date: "2026-10-07",
      time: "19:30",
      courseId: 55,
      kind: "exam",
      location: "Statler Auditorium",
      notes: "Covers lectures 9–16.",
    });

    expect(task).toMatchObject({
      title: "Prelim 2",
      dueAt: "2026-10-07T19:30:00.000Z",
      courseId: 55,
      kind: "exam",
      location: "Statler Auditorium",
      notes: "Covers lectures 9–16.",
      done: false,
    });
    expect(task.id).toMatch(/^own-/);
  });

  it("collapses blank optional fields to null", () => {
    // So "no location" is one value everywhere rather than two that render
    // differently.
    const task = formToOwnTask({ ...EMPTY_TASK_FORM, title: "X", location: "  ", notes: "" });
    expect(task.location).toBeNull();
    expect(task.notes).toBeNull();
  });

  it("never produces an untitled-looking empty title", () => {
    expect(formToOwnTask({ ...EMPTY_TASK_FORM, title: "   " }).title).toBe("Untitled task");
  });

  it("keeps the id, creation time and done state when editing", () => {
    const existing: OwnTask = {
      id: "own-abc", title: "Prelim 2", dueAt: null, courseId: null, kind: "exam",
      location: null, notes: null, done: true,
      createdAt: "2026-09-01T00:00:00Z", updatedAt: "2026-09-01T00:00:00Z",
    };

    const edited = formToOwnTask({ ...ownTaskToForm(existing), title: "Prelim 2 (moved)" }, existing);

    expect(edited.id).toBe("own-abc");
    expect(edited.createdAt).toBe("2026-09-01T00:00:00Z");
    // Ticking a task off must survive an unrelated edit to its title.
    expect(edited.done).toBe(true);
    expect(edited.updatedAt).not.toBe("2026-09-01T00:00:00Z");
  });
});

describe("ownTaskToTask", () => {
  const courses = [
    { id: 55, courseCode: "CS 3700", name: "Foundations of AI" } as Course,
  ];

  const exam: OwnTask = {
    id: "own-abc",
    title: "Prelim 2",
    dueAt: "2026-10-07T23:30:00.000Z",
    courseId: 55,
    kind: "exam",
    location: "Statler Auditorium",
    notes: "One page of notes allowed.",
    done: false,
    createdAt: "2026-09-01T00:00:00Z",
    updatedAt: "2026-09-01T00:00:00Z",
  };

  it("presents as an ordinary Task, so Today needs no special case", () => {
    expect(ownTaskToTask(exam, courses)).toMatchObject({
      id: "manual:own-abc",
      kind: "exam",
      source: "manual",
      courseId: 55,
      courseCode: "CS 3700",
      dueAt: "2026-10-07T23:30:00.000Z",
    });
  });

  /**
   * No URL, on purpose.
   *
   * There is no page for this anywhere — Canvas was never told, and never will be.
   * A link to nothing is worse than no link, so rendering code checks for the empty
   * string and shows text instead.
   */
  it("has no link, because there is nowhere to go", () => {
    expect(ownTaskToTask(exam, courses).htmlUrl).toBe("");
  });

  it("carries the location and notes for display", () => {
    expect(ownTaskToTask(exam, courses).manual).toEqual({
      ownTaskId: "own-abc",
      location: "Statler Auditorium",
      notes: "One page of notes allowed.",
      done: false,
    });
  });

  it("survives a course that no longer exists", () => {
    // A dropped course must not take the user's own exam entry with it.
    const task = ownTaskToTask(exam, []);
    expect(task.courseId).toBe(0);
    expect(task.courseCode).toBe("");
  });

  it("works with no course at all", () => {
    const task = ownTaskToTask({ ...exam, courseId: null }, courses);
    expect(task.courseId).toBe(0);
  });

  describe("status", () => {
    const now = new Date("2026-10-01T12:00:00Z");

    it("is upcoming before its date", () => {
      expect(taskStatus(ownTaskToTask(exam, courses), now)).toBe("upcoming");
    });

    it("is overdue after it, if not ticked off", () => {
      const past = { ...exam, dueAt: "2026-09-20T12:00:00Z" };
      expect(taskStatus(ownTaskToTask(past, courses), now)).toBe("overdue");
    });

    /**
     * Done wins over the clock.
     *
     * It is the user's own assertion about their own task, and nothing derived
     * should override it — a sat exam is not "overdue".
     */
    it("is done once ticked off, even in the past", () => {
      const sat = { ...exam, dueAt: "2026-09-20T12:00:00Z", done: true };
      expect(taskStatus(ownTaskToTask(sat, courses), now)).toBe("done");
    });

    it("has no due date when none was given", () => {
      expect(taskStatus(ownTaskToTask({ ...exam, dueAt: null }, courses), now))
        .toBe("no-due-date");
    });
  });
});
