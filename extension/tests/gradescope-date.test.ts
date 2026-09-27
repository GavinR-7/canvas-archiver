/**
 * Spike: converting Gradescope's displayed dates to Canvas's ISO-8601 UTC form.
 *
 * These tests are the evidence for the claim that it *can* be done reliably —
 * and they also mark out where it cannot. Every case is built with explicit UTC
 * expectations so the suite is timezone-independent.
 */

import { describe, expect, it } from "vitest";
import {
  parseGradescopeDate,
  wallClockToUtc,
} from "@/spike-gradescope/date-parse";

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
