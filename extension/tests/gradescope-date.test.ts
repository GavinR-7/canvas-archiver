/**
 * Gradescope dates → Canvas's ISO-8601 UTC form.
 *
 * Two halves, in order of what actually runs:
 *
 * 1. **`parseDatetimeAttr`**, the primary path. Gradescope publishes an explicit
 *    offset on every date cell, so there is nothing to infer. The only trap is
 *    that the attribute is *not* ISO 8601 and must not be handed to `new Date()`
 *    as-is.
 * 2. **`parseGradescopeDate`**, the fallback, for a cell with no attribute. These
 *    tests were written before the spike ran and are kept: they mark out what
 *    reading display text costs, and they are the reason it is the fallback.
 *
 * Every case has explicit UTC expectations, so the suite is timezone-independent.
 */

import { describe, expect, it } from "vitest";
import {
  parseDatetimeAttr,
  parseGradescopeDate,
  readGradescopeDate,
  wallClockToUtc,
} from "@/src/gradescope/dates";

const OCTOBER = new Date("2026-10-01T12:00:00Z");

describe("wallClockToUtc", () => {
  it("applies the summer offset (EDT, UTC-4)", () => {
    expect(wallClockToUtc(2026, 10, 7, 23, 59, "America/New_York").toISOString())
      .toBe("2026-10-08T03:59:00.000Z");
  });

  it("applies the winter offset (EST, UTC-5) for the same wall clock", () => {
    // The whole reason the zone label cannot be trusted: same "11:59PM", one
    // hour different in UTC, five weeks apart.
    expect(wallClockToUtc(2026, 12, 7, 23, 59, "America/New_York").toISOString())
      .toBe("2026-12-08T04:59:00.000Z");
  });

  it("gets the day of the DST transition right", () => {
    // 1 Nov 2026 is the US fall-back date.
    expect(wallClockToUtc(2026, 11, 1, 23, 59, "America/New_York").toISOString())
      .toBe("2026-11-02T04:59:00.000Z");
    expect(wallClockToUtc(2026, 10, 31, 23, 59, "America/New_York").toISOString())
      .toBe("2026-11-01T03:59:00.000Z");
  });

  it("handles a zone without DST", () => {
    expect(wallClockToUtc(2026, 7, 4, 12, 0, "Pacific/Honolulu").toISOString())
      .toBe("2026-07-04T22:00:00.000Z");
  });
});

describe("parseGradescopeDate", () => {
  it("parses the format the page actually shows", () => {
    expect(parseGradescopeDate("Oct 07 at 11:59PM EDT", { reference: OCTOBER }))
      .toBe("2026-10-08T03:59:00.000Z");
  });

  it("works without a zone label, falling back to the default", () => {
    expect(parseGradescopeDate("Oct 07 at 11:59PM", { reference: OCTOBER }))
      .toBe("2026-10-08T03:59:00.000Z");
  });

  it("resolves EST and EDT to the same zone, letting the date decide the offset", () => {
    // The label is decoration; the IANA zone plus the date is what matters.
    expect(parseGradescopeDate("Dec 07 at 11:59PM EDT", { reference: new Date("2026-12-01T12:00:00Z") }))
      .toBe("2026-12-08T04:59:00.000Z");
    expect(parseGradescopeDate("Dec 07 at 11:59PM EST", { reference: new Date("2026-12-01T12:00:00Z") }))
      .toBe("2026-12-08T04:59:00.000Z");
  });

  it("honours an explicit year when the page supplies one", () => {
    expect(parseGradescopeDate("Oct 07, 2025 at 11:59PM EDT", { reference: OCTOBER }))
      .toBe("2025-10-08T03:59:00.000Z");
  });

  it("picks the nearer year across the new year boundary", () => {
    // A December deadline read in January belongs to the December just gone,
    // not the one eleven months ahead. This is the case a naive
    // "use the current year" would get wrong for a month every year.
    expect(parseGradescopeDate("Dec 18 at 11:59PM", { reference: new Date("2027-01-05T12:00:00Z") }))
      .toBe("2026-12-19T04:59:00.000Z");

    // And a January deadline read in December belongs to the coming January.
    expect(parseGradescopeDate("Jan 20 at 11:59PM", { reference: new Date("2026-12-20T12:00:00Z") }))
      .toBe("2027-01-21T04:59:00.000Z");
  });

  it.each([
    ["Oct 7 at 9:05AM EDT", "2026-10-07T13:05:00.000Z"],
    ["October 07 at 11:59 PM EDT", "2026-10-08T03:59:00.000Z"],
    ["Oct 07 at 12:00AM EDT", "2026-10-07T04:00:00.000Z"],
    ["Oct 07 at 12:00PM EDT", "2026-10-07T16:00:00.000Z"],
  ])("tolerates the variant %s", (text, expected) => {
    expect(parseGradescopeDate(text, { reference: OCTOBER })).toBe(expected);
  });

  it("maps other US zones", () => {
    expect(parseGradescopeDate("Oct 07 at 11:59PM PDT", { reference: OCTOBER }))
      .toBe("2026-10-08T06:59:00.000Z");
  });

  it.each([null, undefined, "", "TBD", "no due date", "Oct at 11:59PM", "Foo 07 at 11:59PM"])(
    "returns null rather than guessing for %s",
    (text) => {
      expect(parseGradescopeDate(text, { reference: OCTOBER })).toBeNull();
    },
  );

  it("rejects an impossible day rather than rolling it over", () => {
    // Date() would happily turn Feb 31 into March 3.
    expect(parseGradescopeDate("Feb 45 at 11:59PM", { reference: OCTOBER })).toBeNull();
  });
});

// --------------------------------------------------------------------------
// The primary path
// --------------------------------------------------------------------------

describe("parseDatetimeAttr", () => {
  it("reads Gradescope's attribute form", () => {
    expect(parseDatetimeAttr("2026-09-14 23:59:00 -0400")).toBe("2026-09-15T03:59:00.000Z");
  });

  /**
   * The row that proves the offset must come from the data.
   *
   * One real assignment carried a September due date at `-0400` beside its December
   * late deadline at `-0500`. Reading the visible "EDT" label would have put the
   * December one an hour wrong — and December is exactly when a final is due.
   */
  it("honours the offset given, across a DST boundary", () => {
    expect(parseDatetimeAttr("2026-09-14 23:59:00 -0400")).toBe("2026-09-15T03:59:00.000Z");
    expect(parseDatetimeAttr("2026-12-12 23:59:00 -0500")).toBe("2026-12-13T04:59:00.000Z");
  });

  it("accepts the offset and separator variations a server might emit", () => {
    // `±HH:MM`, a real `T`, a `Z`, and a seconds-less value all mean something
    // unambiguous, so all are read rather than rejected.
    expect(parseDatetimeAttr("2026-09-14 23:59:00 -04:00")).toBe("2026-09-15T03:59:00.000Z");
    expect(parseDatetimeAttr("2026-09-14T23:59:00-0400")).toBe("2026-09-15T03:59:00.000Z");
    expect(parseDatetimeAttr("2026-09-14 23:59:00 Z")).toBe("2026-09-14T23:59:00.000Z");
    expect(parseDatetimeAttr("2026-09-14 23:59 -0400")).toBe("2026-09-15T03:59:00.000Z");
  });

  /**
   * A value with no offset is refused.
   *
   * This is the one that matters. `new Date("2026-09-14 23:59:00")` succeeds in
   * Chrome, interpreting it as *local* time — so a naive implementation would
   * silently produce a deadline that is right on the developer's machine and wrong
   * on a user's. Refusing sends it to the text fallback instead, which at least
   * reasons about the zone explicitly.
   */
  it("refuses a value with no offset rather than assuming one", () => {
    expect(parseDatetimeAttr("2026-09-14 23:59:00")).toBeNull();
  });

  it("returns null for absent or unparseable values", () => {
    expect(parseDatetimeAttr(null)).toBeNull();
    expect(parseDatetimeAttr("")).toBeNull();
    expect(parseDatetimeAttr("Sep 14 at 11:59PM")).toBeNull();
    expect(parseDatetimeAttr("2026-13-45 99:99:00 -0400")).toBeNull();
  });
});

describe("readGradescopeDate", () => {
  const reference = new Date("2026-09-20T12:00:00Z");

  it("prefers the attribute over the text", () => {
    // Contradictory on purpose: the attribute wins, and the text is ignored.
    expect(
      readGradescopeDate(
        { datetime: "2026-09-14 23:59:00 -0400", text: "Jan 01 at 9:00AM" },
        reference,
      ),
    ).toBe("2026-09-15T03:59:00.000Z");
  });

  it("falls back to the text when there is no attribute", () => {
    expect(readGradescopeDate({ datetime: null, text: "Sep 14 at 11:59PM" }, reference))
      .toBe("2026-09-15T03:59:00.000Z");
  });

  it("returns null for a missing cell, which is a normal state", () => {
    expect(readGradescopeDate(null, reference)).toBeNull();
    expect(readGradescopeDate({ datetime: null, text: "" }, reference)).toBeNull();
  });
});
