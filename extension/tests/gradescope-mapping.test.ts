/**
 * Matching Gradescope courses to Canvas courses.
 *
 * Every shortname in these tests is one the spike reported from the real account,
 * which is why the awkward ones are here: a cross-listing with no spaces
 * (`ECE3140/CS3420`), one with spaces around the slash (`CS 2110 / ENGRD 2110`),
 * and one carrying a section suffix (`Econ 1110-001`).
 */

import { describe, expect, it } from "vitest";
import {
  candidateCodes,
  gradescopeTermKey,
  matchCourses,
  termKey,
} from "@/src/gradescope/mapping";
import type { GradescopeCourse } from "@/src/gradescope/parse";
import type { Course } from "@/src/types/canvas";
import { EMPTY_PERSONAL_LAYER, type PersonalLayer } from "@/src/types/overlay";

const canvas = (id: number, code: string, termCode = "FA26"): Course =>
  ({
    id,
    courseCode: code,
    name: code,
    term: { id: 1, name: null, startAt: null, endAt: null, code: termCode },
  } as Course);

const gs = (id: string, shortname: string, term = "Fall 2026"): GradescopeCourse => ({
  id,
  shortname,
  name: `${shortname} something`,
  term,
});

const withOverride = (
  courseId: number,
  gradescopeCourseId: string | null,
): PersonalLayer => ({
  ...EMPTY_PERSONAL_LAYER,
  entities: { [`course:${courseId}`]: { gradescopeCourseId } },
});

describe("candidateCodes", () => {
  it.each([
    ["ECE3140/CS3420", ["ECE3140", "CS3420"]],
    ["CS 2110 / ENGRD 2110", ["CS2110", "ENGRD2110"]],
    ["Econ 1110-001", ["ECON1110"]],
    ["MATH2940", ["MATH2940"]],
    ["ECE 2300", ["ECE2300"]],
    ["ENGRD2100/ECE2100", ["ENGRD2100", "ECE2100"]],
  ])("normalises %s", (raw, expected) => {
    expect(candidateCodes(raw)).toEqual(expected);
  });

  it("discards anything without both letters and digits", () => {
    // "Chem2090 F2024" would otherwise offer "F2024" as a course code, which could
    // coincidentally match nothing useful and everything badly.
    expect(candidateCodes("Intro Computing: Design and Development")).toEqual([]);
    expect(candidateCodes("Fall 2025")).toEqual([]);
  });

  it("does not repeat a code listed twice", () => {
    expect(candidateCodes("CS 3700 / CS3700")).toEqual(["CS3700"]);
  });
});

describe("termKey", () => {
  it.each([
    ["Fall 2026", "2026FA"],
    ["2026FA", "2026FA"],
    ["FA26", "2026FA"],
    ["Spring 2026", "2026SP"],
    ["2025FA", "2025FA"],
    ["Summer 2018", "2018SU"],
  ])("reads %s as %s", (raw, expected) => {
    expect(termKey(raw)).toBe(expected);
  });

  it("returns empty rather than guessing", () => {
    // An empty key is treated as "unknown" by the matcher, never as a match.
    expect(termKey("")).toBe("");
    expect(termKey("Introductory Microeconomics")).toBe("");
  });

  it("recovers a term embedded in a course name", () => {
    // The fallback for when Gradescope's heading markup changes and
    // `hits.termHeadings` goes to zero.
    expect(gradescopeTermKey({ ...gs("1", "ECON1110", ""), name: "Micro Fall 2025" }))
      .toBe("2025FA");
    expect(gradescopeTermKey({ ...gs("1", "CS3700", ""), name: "CS 3700 COMBINED (2026FA)" }))
      .toBe("2026FA");
  });
});

describe("matchCourses", () => {
  it("matches a cross-listed Gradescope course by either of its codes", () => {
    const matches = matchCourses(
      [canvas(1, "ECE 3140")],
      [gs("1347757", "ECE3140/CS3420")],
      EMPTY_PERSONAL_LAYER,
    );

    expect(matches).toEqual([
      { canvasCourseId: 1, gradescopeCourseId: "1347757", basis: "code-and-term" },
    ]);
  });

  it("matches the Canvas side of a cross-listing too", () => {
    // Canvas may name the course CS 3420 while Gradescope leads with ECE 3140.
    const matches = matchCourses(
      [canvas(1, "CS 3420")],
      [gs("1347757", "ECE3140/CS3420")],
      EMPTY_PERSONAL_LAYER,
    );
    expect(matches[0]?.gradescopeCourseId).toBe("1347757");
  });

  /**
   * The term is a required second key.
   *
   * `MATH2940` recurs: a student can retake a course, and an old Gradescope course
   * outlives its Canvas counterpart. Without the term, the wrong year's assignments
   * appear in Today with no way to tell.
   */
  it("prefers the course from the matching term", () => {
    const matches = matchCourses(
      [canvas(1, "MATH 2940", "SP26")],
      [gs("old", "MATH2940", "Spring 2025"), gs("new", "MATH2940", "Spring 2026")],
      EMPTY_PERSONAL_LAYER,
    );

    expect(matches).toEqual([
      { canvasCourseId: 1, gradescopeCourseId: "new", basis: "code-and-term" },
    ]);
  });

  it("refuses a course whose term contradicts", () => {
    expect(
      matchCourses(
        [canvas(1, "MATH 2940", "SP26")],
        [gs("old", "MATH2940", "Spring 2025")],
        EMPTY_PERSONAL_LAYER,
      ),
    ).toEqual([]);
  });

  it("still matches on the code alone when a term is unreadable, and says so", () => {
    // Better than nothing, but reported as lower confidence so the UI can flag it.
    const matches = matchCourses(
      [canvas(1, "ECE 2300", "")],
      [gs("1102425", "ECE 2300", "")],
      EMPTY_PERSONAL_LAYER,
    );

    expect(matches).toEqual([
      { canvasCourseId: 1, gradescopeCourseId: "1102425", basis: "code-only" },
    ]);
  });

  it("never gives one Gradescope course to two Canvas courses", () => {
    // Otherwise every assignment in it would appear twice in Today.
    const matches = matchCourses(
      [canvas(1, "ECE 3140"), canvas(2, "CS 3420")],
      [gs("1347757", "ECE3140/CS3420")],
      EMPTY_PERSONAL_LAYER,
    );
    expect(matches).toHaveLength(1);
  });

  it("lets a term-confirmed match win a contested course over a code-only one", () => {
    const matches = matchCourses(
      // The first course has no readable term, the second matches exactly.
      [canvas(1, "MATH 2940", ""), canvas(2, "MATH 2940", "SP26")],
      [gs("only", "MATH2940", "Spring 2026")],
      EMPTY_PERSONAL_LAYER,
    );

    expect(matches).toEqual([
      { canvasCourseId: 2, gradescopeCourseId: "only", basis: "code-and-term" },
    ]);
  });

  it("does not match a course whose name offers no code", () => {
    expect(
      matchCourses(
        [canvas(1, "")],
        [gs("1", "CS3700")],
        EMPTY_PERSONAL_LAYER,
      ),
    ).toEqual([]);
  });

  describe("overrides", () => {
    it("wins over the automatic match", () => {
      const matches = matchCourses(
        [canvas(1, "ECE 3140")],
        [gs("1347757", "ECE3140/CS3420"), gs("9999", "SOMETHING1000")],
        withOverride(1, "9999"),
      );

      expect(matches).toEqual([
        { canvasCourseId: 1, gradescopeCourseId: "9999", basis: "manual" },
      ]);
    });

    /**
     * Explicit `null` means "this course has no Gradescope counterpart".
     *
     * Distinct from the field being absent, which means "match it automatically".
     * Without the distinction there is no way to silence a wrong automatic match
     * short of inventing a second flag.
     */
    it("null suppresses matching entirely", () => {
      expect(
        matchCourses(
          [canvas(1, "ECE 3140")],
          [gs("1347757", "ECE3140/CS3420")],
          withOverride(1, null),
        ),
      ).toEqual([]);
    });

    it("does not silently fall back when the overridden course is gone", () => {
      // The user said which course this is. Guessing a different one would be
      // worse than reporting no match, which the UI can then show.
      expect(
        matchCourses(
          [canvas(1, "ECE 3140")],
          [gs("1347757", "ECE3140/CS3420")],
          withOverride(1, "a-course-that-no-longer-exists"),
        ),
      ).toEqual([]);
    });

    it("frees an overridden course from being auto-matched elsewhere", () => {
      const matches = matchCourses(
        [canvas(1, "ECE 3140"), canvas(2, "CS 3700")],
        [gs("a", "ECE3140"), gs("b", "CS3700")],
        withOverride(2, "a"),
      );

      // Course 2 claimed "a" by hand, so course 1 must not also get it.
      expect(matches.filter((m) => m.gradescopeCourseId === "a")).toHaveLength(1);
      expect(matches.find((m) => m.canvasCourseId === 2)?.basis).toBe("manual");
    });
  });
});
