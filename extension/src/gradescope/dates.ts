/**
 * Gradescope dates → the same ISO-8601 UTC strings Canvas returns.
 *
 * Two paths, and the order matters.
 *
 * **The primary path is `parseDatetimeAttr`.** The spike measured every date
 * cell on the assignments table carrying an explicit offset:
 *
 * ```html
 * <span class="submissionTimeChart--dueDate"
 *       datetime="2026-09-14 23:59:00 -0400">Sep 14 at 11:59PM</span>
 * ```
 *
 * That is a complete, unambiguous instant. No year to infer, no zone to resolve,
 * no DST to get right — the server did all of it. One row even carried `-0400`
 * for its September due date beside `-0500` for its December late deadline,
 * which is the proof: reading the visible `EDT` label would have been an hour
 * wrong for the December one.
 *
 * **The fallback is `parseGradescopeDate`**, which reads the display text. It
 * runs only for a cell with no `datetime` attribute. Everything below it exists
 * for that case, and the three problems it solves are why trusting display text
 * is a last resort rather than a shortcut.
 *
 * Both return `null` rather than guessing. A wrong deadline is worse than a
 * missing one.
 */

/**
 * Parse Gradescope's `datetime` attribute into an ISO-8601 UTC string.
 *
 * The attribute is **not** ISO 8601, which is the one trap here: a space where
 * the `T` belongs, and an offset with no colon. `new Date()` on that string is
 * implementation-defined — Chrome happens to accept it, other engines reject it,
 * and a test run under Node would not tell us which. So it is re-formed
 * explicitly rather than handed to the Date parser as-is.
 *
 * Accepts a trailing `Z` or an offset in `±HHMM`, `±HH:MM` or `±HH` form, and
 * tolerates a real `T` separator in case Gradescope ever emits one.
 */
const DATETIME_ATTR =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?\s*(Z|[+-]\d{2}:?\d{2}|[+-]\d{2})$/;

export function parseDatetimeAttr(value: string | null | undefined): string | null {
  if (!value) return null;

  const match = DATETIME_ATTR.exec(value.trim());
  if (!match) return null;

  const [, year, month, day, hour, minute, second, zone] = match;

  // Normalise the offset to the `±HH:MM` form the Date parser is specified for.
  let offset = zone!;
  if (offset !== "Z") {
    const sign = offset[0]!;
    const digits = offset.slice(1).replace(":", "");
    offset = `${sign}${digits.slice(0, 2)}:${digits.length > 2 ? digits.slice(2) : "00"}`;
  }

  const date = new Date(
    `${year}-${month}-${day}T${hour}:${minute}:${second ?? "00"}${offset}`,
  );
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * The best timestamp available from one Gradescope date cell.
 *
 * Attribute first, display text second. Exposed as one function so a caller
 * cannot accidentally use only the fragile half.
 */
export function readGradescopeDate(
  cell: { datetime: string | null; text: string | null } | null | undefined,
  reference: Date,
): string | null {
  if (!cell) return null;
  return parseDatetimeAttr(cell.datetime) ?? parseGradescopeDate(cell.text, { reference });
}

// --------------------------------------------------------------------------
// Fallback: parsing the display text
// --------------------------------------------------------------------------

/*
 * Three problems make the display text harder than it looks, and each is a real
 * bug someone would otherwise ship:
 *
 * 1. **No year.** The page shows `"Oct 07 at 11:59PM"`. A term straddles the new
 *    year — a Fall course's final can be due in January — so "assume the current
 *    year" is wrong for part of every year. Resolved by anchoring to a reference
 *    date and choosing the candidate year whose result lands nearest it.
 *
 * 2. **The zone is an abbreviation, not an offset.** `"EDT"` is a display label.
 *    Abbreviations are ambiguous worldwide (`CST` is US Central *and* China
 *    Standard) and they flip across a DST boundary, so `"EDT"` on October 7th
 *    becomes `"EST"` on November 7th. Rather than trust the label, it is mapped
 *    to an **IANA zone** and `Intl` resolves the offset for that specific date.
 *
 * 3. **Wall clock to instant needs the zone's offset at that instant**, which
 *    itself depends on the answer. Handled with a two-pass correction below.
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
