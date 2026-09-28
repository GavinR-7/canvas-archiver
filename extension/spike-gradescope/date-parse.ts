/**
 * Spike output, not integration code — and, since the spike ran, the *fallback*
 * path rather than the primary one.
 *
 * The spike measured what this file was written to cope without: every date cell
 * Gradescope rendered carried `datetime="2026-09-14 23:59:00 -0400"`, an explicit
 * per-date offset. That is read directly and re-formed as ISO, so none of the
 * inference below runs against today's Gradescope. This is kept for a row whose
 * attribute is missing, because the reasoning is cheap to keep and expensive to
 * reconstruct under a deadline.
 *
 * Converting Gradescope's displayed due dates into the same ISO-8601 UTC form
 * Canvas gives us. Three problems make the display text harder than it looks:
 *
 * 1. **No year.** The page shows `"Oct 07 at 11:59PM"`. A term straddles the new
 *    year — a Fall course's final can be due in January — so "assume the current
 *    year" is wrong for part of every year. Resolved by anchoring to a reference
 *    date and choosing the candidate year whose result lands nearest it.
 *
 * 2. **The zone is an abbreviation, not an offset.** `"EDT"` is a display label.
 *    Abbreviations are ambiguous worldwide (`CST` is US Central *and* China
 *    Standard), and they flip across a DST boundary, so `"EDT"` in the page on
 *    October 7th becomes `"EST"` on November 7th. Rather than trust the label we
 *    map it to an **IANA zone** and let `Intl` resolve the offset for that
 *    specific date, which gets DST right by construction.
 *
 * 3. **Wall clock to instant needs the zone's offset at that instant**, which
 *    itself depends on the answer. Handled with the standard two-pass
 *    correction in `wallClockToUtc`.
 *
 * All of which is why the spike checks for a machine-readable `datetime`
 * attribute first. If Gradescope supplies one, none of this runs.
 */

/** Display abbreviations mapped to IANA zones. Deliberately US-only for now. */
const ZONE_FOR_ABBREVIATION: Record<string, string> = {
  EST: "America/New_York", EDT: "America/New_York",
  CST: "America/Chicago",  CDT: "America/Chicago",
  MST: "America/Denver",   MDT: "America/Denver",
  PST: "America/Los_Angeles", PDT: "America/Los_Angeles",
  AKST: "America/Anchorage", AKDT: "America/Anchorage",
  HST: "Pacific/Honolulu",
  UTC: "UTC", GMT: "UTC",
};

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

/** `"Oct 07 at 11:59PM"`, with an optional year and an optional zone label. */
const PATTERN =
  /([A-Za-z]{3,9})\s+(\d{1,2})(?:,\s*(\d{4}))?\s*(?:at\s*)?(\d{1,2}):(\d{2})\s*([AaPp])\.?[Mm]\.?\s*([A-Z]{2,4})?/;

/** The zone's offset from UTC, in ms, at a given instant. */
function offsetAt(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hour12: false,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(utcMs));

  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  // `hour12: false` can render midnight as 24; normalise it.
  const hour = get("hour") % 24;

  const asIfUtc = Date.UTC(
    get("year"), get("month") - 1, get("day"), hour, get("minute"), get("second"),
  );
  return asIfUtc - utcMs;
}

/**
 * A wall-clock time in `timeZone`, as a UTC instant.
 *
 * Two passes: guess using the offset at the naive instant, then re-measure at
 * the corrected one. A single pass is wrong for a few hours either side of every
 * DST transition, which is precisely where a November deadline falls.
 */
export function wallClockToUtc(
  year: number, month: number, day: number,
  hour: number, minute: number, timeZone: string,
): Date {
  const naive = Date.UTC(year, month - 1, day, hour, minute);
  const first = offsetAt(naive, timeZone);
  let instant = naive - first;

  const second = offsetAt(instant, timeZone);
  if (second !== first) instant = naive - second;

  return new Date(instant);
}

export interface ParseOptions {
  /**
   * Date the page was read. Used only to pick a year when the text omits one.
   */
  reference: Date;
  /** Fallback zone when the text carries no abbreviation. */
  defaultTimeZone?: string;
}

/**
 * Parse a Gradescope due-date string into an ISO-8601 UTC timestamp.
 *
 * Returns `null` rather than guessing when the text does not match — a wrong
 * deadline is worse than a missing one.
 */
export function parseGradescopeDate(
  text: string | null | undefined,
  { reference, defaultTimeZone = "America/New_York" }: ParseOptions,
): string | null {
  if (!text) return null;

  const match = PATTERN.exec(text.replace(/ /g, " "));
  if (!match) return null;

  const month = MONTHS[match[1]!.slice(0, 3).toLowerCase()];
  if (!month) return null;

  const day = Number(match[2]);
  const explicitYear = match[3] ? Number(match[3]) : null;
  let hour = Number(match[4]) % 12;
  const minute = Number(match[5]);
  if (match[6]!.toLowerCase() === "p") hour += 12;

  const zone = match[7] ? ZONE_FOR_ABBREVIATION[match[7]] ?? defaultTimeZone : defaultTimeZone;

  if (day < 1 || day > 31 || minute > 59) return null;

  if (explicitYear !== null) {
    return wallClockToUtc(explicitYear, month, day, hour, minute, zone).toISOString();
  }

  /*
   * No year in the text. Try the reference year and its neighbours, and take
   * whichever lands closest to the reference date. A December due date read in
   * January resolves to the December just gone, not the one eleven months away.
   */
  const referenceYear = reference.getUTCFullYear();
  const candidates = [referenceYear - 1, referenceYear, referenceYear + 1]
    .map((year) => wallClockToUtc(year, month, day, hour, minute, zone))
    .filter((date) => !Number.isNaN(date.getTime()));

  if (candidates.length === 0) return null;

  const best = candidates.reduce((closest, candidate) =>
    Math.abs(candidate.getTime() - reference.getTime()) <
    Math.abs(closest.getTime() - reference.getTime())
      ? candidate
      : closest,
  );

  return best.toISOString();
}
