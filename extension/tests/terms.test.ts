import { describe, expect, it } from "vitest";
import type { Term } from "@/src/types/canvas";
import {
  UNKNOWN_TERM,
  classifyTerm,
  currentTermCode,
  groupCoursesByTerm,
  resolveTerm,
  termCodeFromDate,
  termCodeFromName,
  termSortKey,
} from "@/src/canvas/terms";

describe("termCodeFromName", () => {
  it.each([
    ["Fall 2025", "FA25"],
    ["fall 2025", "FA25"],
    ["Spring 2026", "SP26"],
    ["Summer 2025", "SU25"],
    ["Winter 2026", "WI26"],
    ["Autumn 2025", "FA25"],
    ["January 2026", "WI26"],
    ["2025FA", "FA25"],
    ["2025 Fall", "FA25"],
    ["2026-SP", "SP26"],
    ["FA25", "FA25"],
    ["SP-26", "SP26"],
    ["Fall '25", "FA25"],
    ["2025 Fall Semester (Ithaca)", "FA25"],
  ])("parses %s as %s", (name, expected) => {
    expect(termCodeFromName(name)).toBe(expected);
  });

  it.each([null, undefined, "", "   ", "Default Term", "Sandbox"])(
    "returns null for %s",
    (name) => {
      expect(termCodeFromName(name)).toBeNull();
    },
  );
});

describe("termCodeFromDate", () => {
  it.each([
    ["2025-08-25T04:00:00Z", "FA25"],
    ["2026-01-21T04:00:00Z", "WI26"],
    ["2026-02-02T04:00:00Z", "SP26"],
    ["2025-06-01T04:00:00Z", "SU25"],
  ])("maps %s to %s", (startAt, expected) => {
    expect(termCodeFromDate(startAt)).toBe(expected);
  });

  it.each([null, undefined, "", "not-a-date"])("returns null for %s", (value) => {
    expect(termCodeFromDate(value)).toBeNull();
  });
});

describe("resolveTerm", () => {
  it("prefers the name over the start date", () => {
    const term = resolveTerm({ id: 7, name: "Fall 2025", start_at: "2026-02-01T00:00:00Z" });
    expect(term.code).toBe("FA25");
    expect(term.id).toBe(7);
  });

  it("falls back to the start date when the name is unparseable", () => {
    expect(resolveTerm({ name: "Default Term", start_at: "2026-01-21T04:00:00Z" }).code)
      .toBe("WI26");
  });

  it("falls back to NOTERM", () => {
    expect(resolveTerm({ name: "Default Term" }).code).toBe(UNKNOWN_TERM);
    expect(resolveTerm(null).code).toBe(UNKNOWN_TERM);
  });
});

describe("termSortKey", () => {
  it("orders chronologically with NOTERM last", () => {
    const codes = ["FA25", "SP26", "WI26", "SU25", UNKNOWN_TERM, "FA24"];
    expect([...codes].sort((a, b) => termSortKey(a) - termSortKey(b))).toEqual([
      "FA24", "SU25", "FA25", "WI26", "SP26", UNKNOWN_TERM,
    ]);
  });
});

describe("currentTermCode", () => {
  it.each([
    [new Date(2026, 8, 26), "FA26"], // late September
    [new Date(2026, 0, 15), "WI26"], // January session
    [new Date(2026, 2, 3), "SP26"],  // March
    [new Date(2026, 5, 20), "SU26"], // June
  ])("maps %s to %s", (now, expected) => {
    expect(currentTermCode(now)).toBe(expected);
  });
});

/**
 * Term classification.
 *
 * The cases that matter are the ones where the term *name* is useless, because
 * that is the situation the first version got wrong: it derived everything from
 * a regex over free text and had no answer when the text did not parse.
 */
describe("classifyTerm", () => {
  const now = new Date(2026, 8, 26); // Sat 26 Sep 2026

  const term = (over: Partial<Term> = {}): Term => ({
    id: null, name: null, startAt: null, endAt: null, code: UNKNOWN_TERM, ...over,
  });

  it("retires a term that has ended, whatever its name says", () => {
    // The reported bug: SU18 orientation showing as current.
    expect(classifyTerm(
      term({ name: "Summer 2018", code: "SU18",
             startAt: "2018-06-01T00:00:00Z", endAt: "2018-08-15T00:00:00Z" }), now,
    )).toBe("past");
  });

  it("retires an ended term even when the name is unparseable", () => {
    // Dates beat names -- this is the whole point of the reordering.
    expect(classifyTerm(
      term({ name: "Default Term", endAt: "2018-08-15T00:00:00Z" }), now,
    )).toBe("past");
  });

  it("accepts a term whose window brackets now", () => {
    expect(classifyTerm(
      term({ name: "Fall 2026", code: "FA26",
             startAt: "2026-08-24T00:00:00Z", endAt: "2026-12-20T00:00:00Z" }), now,
    )).toBe("current");
  });

  it("accepts a running term even if the code parsed wrongly", () => {
    // e.g. "2026-2027 Fall" mis-parses to FA27; the dates are still right.
    expect(classifyTerm(
      term({ name: "2026-2027 Fall", code: "FA27",
             startAt: "2026-08-24T00:00:00Z", endAt: "2026-12-20T00:00:00Z" }), now,
    )).toBe("current");
  });

  it("defers a term that has not started", () => {
    expect(classifyTerm(
      term({ code: "SP27", startAt: "2027-01-20T00:00:00Z" }), now,
    )).toBe("future");
  });

  it("treats an open-ended started term as still running", () => {
    expect(classifyTerm(term({ startAt: "2026-08-24T00:00:00Z" }), now)).toBe("current");
  });

  it("falls back to the code when there are no dates at all", () => {
    expect(classifyTerm(term({ code: "FA26" }), now)).toBe("current");
    expect(classifyTerm(term({ code: "SU18" }), now)).toBe("past");
    expect(classifyTerm(term({ code: "SP27" }), now)).toBe("future");
  });

  it("says unknown rather than guessing", () => {
    expect(classifyTerm(term({ name: "Default Term" }), now)).toBe("unknown");
  });

  it("ignores an unparseable date rather than throwing", () => {
    expect(classifyTerm(term({ code: "FA26", endAt: "not-a-date" }), now)).toBe("current");
  });
});

describe("groupCoursesByTerm", () => {
  const now = new Date(2026, 8, 26);

  const course = (id: number, over: Partial<Term> = {}) => ({
    id,
    term: { id: null, name: null, startAt: null, endAt: null, code: UNKNOWN_TERM, ...over } as Term,
  });

  const fall26 = { name: "Fall 2026", code: "FA26",
                   startAt: "2026-08-24T00:00:00Z", endAt: "2026-12-20T00:00:00Z" };
  const summer18 = { name: "Summer 2018", code: "SU18",
                     startAt: "2018-06-01T00:00:00Z", endAt: "2018-08-15T00:00:00Z" };

  it("keeps only the running term, retiring old orientation modules", () => {
    const { current, other, basis } = groupCoursesByTerm(
      [course(1, fall26), course(2, summer18), course(3, fall26), course(4, summer18)],
      now,
    );

    expect(current.map((c) => c.id)).toEqual([1, 3]);
    expect(other.map((c) => c.id)).toEqual([2, 4]);
    expect(basis).toBe("term-dates");
  });

  it("never returns an empty current list when courses exist", () => {
    // The failure mode worth guarding: a filter that hides everything looks
    // identical to a broken extension.
    const { current, basis } = groupCoursesByTerm(
      [course(1, summer18), course(2, { code: "SP19" })], now,
    );

    expect(current.length).toBeGreaterThan(0);
    expect(basis).toBe("fallback-newest");
  });

  it("promotes the newest term during a between-terms break", () => {
    const { current } = groupCoursesByTerm(
      [course(1, { code: "SP26" }), course(2, { code: "SU26" })],
      new Date(2026, 11, 28), // late December, nothing running
    );
    expect(current.map((c) => c.id)).toEqual([2]);
  });

  it("prefers a nameable term over an unknown one when falling back", () => {
    const { current } = groupCoursesByTerm(
      [course(1, {}), course(2, { code: "SP19" })], now,
    );
    expect(current.map((c) => c.id)).toEqual([2]);
  });

  it("orders other terms newest first", () => {
    const { other } = groupCoursesByTerm(
      [course(1, fall26), course(2, { code: "SU18" }), course(3, { code: "SP24" })],
      now,
    );
    expect(other.map((c) => c.term.code)).toEqual(["SP24", "SU18"]);
  });

  it("reports basis empty for no courses", () => {
    expect(groupCoursesByTerm([], now)).toEqual({ current: [], other: [], basis: "empty" });
  });
});
