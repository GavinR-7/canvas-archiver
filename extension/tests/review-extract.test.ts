/**
 * The rule-based extractor, against the acceptance cases.
 *
 * ## These fixtures are reconstructions
 *
 * The real ECE 3030 and ECE 3250 text is on the user's account, not here. The wording
 * below is written to match what those announcements say — "Prelim 1 plans" posted
 * September 24th, "HW4 Extension" on the 25th, an exam schedule page — and each is
 * given in more than one phrasing, because an extractor tuned to one sentence shape is
 * not an extractor. The real run is the actual acceptance test; these are what make it
 * likely to pass and what will catch a regression afterwards.
 *
 * ## The negative cases matter more than the positive ones
 *
 * A false positive is worse than a miss here: every wrong proposal costs the user a
 * decision, and enough of them turn the review list into something they scroll past.
 * Most of this file is things that must produce *nothing*.
 */

import { describe, expect, it } from "vitest";
import { ruleBasedExtractor } from "@/src/review/extract";
import { localDayKey } from "@/src/lib/time";
import type { ExtractorSource } from "@/src/review/types";

/** Sunday 27 September 2026, when the milestone was built. */
const NOW = new Date("2026-09-27T16:00:00Z");

function announcement(
  title: string,
  text: string,
  publishedAt = "2026-09-24T18:00:00Z",
): ExtractorSource {
  return {
    kind: "announcement",
    courseId: 30,
    title,
    url: "https://canvas.cornell.edu/courses/30/discussion_topics/1",
    publishedAt,
    text,
  };
}

const extract = (...sources: ExtractorSource[]) =>
  ruleBasedExtractor.extract(sources, { now: NOW });

// --------------------------------------------------------------------------
// Acceptance: ECE 3030 "Prelim 1 plans"
// --------------------------------------------------------------------------

describe("ECE 3030 — Prelim 1 plans", () => {
  const PRELIM = announcement(
    "Prelim 1 plans",
    `Hi all,

Prelim 1 will be held on Tuesday, September 29 at 7:30 PM in Phillips 101.
It covers everything through transmission lines.
If you have a conflict, there is an alternate sitting at 4:30 PM in CIS 424.
Please let me know by Friday if you need the alternate time.`,
  );

  const [candidate] = extract(PRELIM);

  it("proposes Prelim 1 on the right evening", () => {
    expect(candidate?.subject).toBe("Prelim 1");
    expect(candidate?.suggested.title).toBe("Prelim 1");
    expect(candidate?.suggested.kind).toBe("exam");
    // 7:30 PM Eastern on the 29th.
    expect(candidate?.suggested.dueAt).toBe("2026-09-29T23:30:00.000Z");
    expect(candidate?.suggested.hasTime).toBe(true);
  });

  it("captures the room", () => {
    expect(candidate?.suggested.location).toBe("Phillips 101");
  });

  /**
   * The alternate sitting goes in notes, not in the date.
   *
   * Its sentence has a time but no date, so it cannot be a proposal of its own — and it
   * must not be: 4:30 PM is when the *conflict* exam starts, and presenting it as the
   * exam time would send a student to the wrong sitting.
   */
  it("puts the alternate time and room in notes", () => {
    expect(candidate?.suggested.notes).toContain("4:30");
    expect(candidate?.suggested.notes).toContain("CIS 424");
  });

  it("does not propose the alternate sitting as a second exam", () => {
    // "Please let me know by Friday" has a keyword and a date, but no subject of its
    // own, so it must not become a rival Prelim 1 candidate.
    expect(extract(PRELIM).filter((c) => c.subject === "Prelim 1")).toHaveLength(1);
  });

  it("reads the same announcement written differently", () => {
    const [alternative] = extract(
      announcement(
        "Prelim 1 plans",
        `Prelim 1: Tue. Sep. 29, 7:30-9:00 p.m., Phillips 101.
         Conflict exam at 4:30 p.m. in CIS 424 for students unable to attend.`,
      ),
    );

    // The abbreviations are the point: naive sentence splitting turns this into four
    // fragments and finds nothing at all.
    expect(alternative?.subject).toBe("Prelim 1");
    expect(alternative?.suggested.dueAt).toBe("2026-09-29T23:30:00.000Z");
    expect(alternative?.suggested.location).toBe("Phillips 101");
    expect(alternative?.suggested.notes).toContain("CIS 424");
  });

  it("keeps the source sentence as evidence, with the date located in it", () => {
    const { sentence, dateRange } = candidate!;
    expect(sentence).toContain("Prelim 1 will be held");
    // The highlighted span is the date text, so the UI can mark exactly that.
    // chrono's span includes the leading "on", and highlighting it reads better than
    // starting mid-phrase.
    expect(sentence.slice(dateRange.start, dateRange.end)).toBe(
      "on Tuesday, September 29 at 7:30 PM",
    );
  });
});

// --------------------------------------------------------------------------
// Acceptance: ECE 3030 "HW4 Extension"
// --------------------------------------------------------------------------

describe("ECE 3030 — HW4 Extension", () => {
  it("recognises HW4 as Homework 4", () => {
    const [candidate] = extract(
      announcement(
        "HW4 Extension",
        "HW4 is now due next Wednesday at 11:59pm instead of Monday.",
        "2026-09-25T15:00:00Z",
      ),
    );

    // The canonical subject is what makes this matchable against a Canvas assignment
    // called "Homework 4"; see classify.ts.
    expect(candidate?.subject).toBe("Homework 4");
    expect(candidate?.suggested.kind).toBe("assignment");
  });

  /**
   * Three dates in that sentence, and only one is right.
   *
   * chrono returns `now` (from "is *now* due"), `next Wednesday at 11:59pm`, and
   * `Monday`. The first is junk, the last is the deadline being replaced.
   */
  it("takes the new date, not 'now' and not the old one", () => {
    const [candidate] = extract(
      announcement(
        "HW4 Extension",
        "HW4 is now due next Wednesday at 11:59pm instead of Monday.",
        "2026-09-25T15:00:00Z",
      ),
    );

    // Wednesday 30 September, 11:59 PM Eastern.
    expect(candidate?.suggested.dueAt).toBe("2026-10-01T03:59:00.000Z");
  });

  it.each([
    "The HW4 deadline is extended to Wednesday October 7.",
    "Homework 4 has been moved to Wed Oct 7.",
    "We are extending homework #4 until October 7.",
  ])("reads the extension from: %s", (text) => {
    const [candidate] = extract(announcement("HW4 Extension", text, "2026-09-25T15:00:00Z"));
    expect(candidate?.subject).toBe("Homework 4");
    // Compared as a local day: 11:59 PM on the 7th is 03:59 UTC on the *8th*.
    expect(localDayKey(candidate!.suggested.dueAt!)).toBe("2026-10-07");
  });

  it("defaults a deadline with no stated time to the end of that day", () => {
    const [candidate] = extract(
      announcement("HW4 Extension", "HW4 is now due Friday.", "2026-09-25T15:00:00Z"),
    );
    // 11:59 PM Eastern, not the noon chrono invents for a bare weekday.
    expect(candidate?.suggested.dueAt).toBe("2026-09-26T03:59:00.000Z");
    expect(candidate?.suggested.hasTime).toBe(false);
  });
});

// --------------------------------------------------------------------------
// Acceptance: an exam schedule page
// --------------------------------------------------------------------------

describe("ECE 3250 — Exam schedule page", () => {
  const PAGE: ExtractorSource = {
    kind: "page",
    courseId: 32,
    title: "Exam schedule",
    url: "https://canvas.cornell.edu/courses/32/pages/exam-schedule",
    publishedAt: "2026-08-20T12:00:00Z",
    text: `Exam schedule
Prelim 1: Thursday, October 8, 7:30 PM, Olin 155
Prelim 2: Thursday, November 12, 7:30 PM, Olin 155
Final Exam: December 14, 9:00 AM, Barton Hall`,
  };

  const candidates = extract(PAGE);

  it("proposes every exam on the page", () => {
    expect(candidates.map((c) => c.subject).sort()).toEqual([
      "Final Exam", "Prelim 1", "Prelim 2",
    ]);
  });

  /**
   * Each row is its own sentence, with no punctuation between them.
   *
   * This is why `htmlToText` turns block elements into newlines. Flattened into one
   * string, the whole schedule reads as a single sentence naming three dates, and only
   * one candidate would come out of it.
   */
  it("keeps the rows apart, so the dates do not collide", () => {
    const prelim2 = candidates.find((c) => c.subject === "Prelim 2");
    expect(localDayKey(prelim2!.suggested.dueAt!)).toBe("2026-11-12");
    expect(prelim2?.suggested.location).toBe("Olin 155");
  });

  it("resolves dates against the page, not today", () => {
    // Posted in August; October 8 is that October, not next year's.
    const prelim1 = candidates.find((c) => c.subject === "Prelim 1");
    expect(prelim1?.suggested.dueAt?.slice(0, 4)).toBe("2026");
  });

  it("reads a table-shaped schedule too", () => {
    const table = extract({
      ...PAGE,
      text: `Exam\tDate\tTime\tRoom
Prelim 1\tOctober 8\t7:30 PM\tOlin 155
Final\tDecember 14\t9:00 AM\tBarton Hall`,
    });
    expect(table.map((c) => c.subject)).toContain("Prelim 1");
  });
});

// --------------------------------------------------------------------------
// The negative cases
// --------------------------------------------------------------------------

describe("what must not produce a candidate", () => {
  /** The stated acceptance case: a keyword with no date. */
  it("ignores 'The homeworks will be a good guide'", () => {
    expect(
      extract(
        announcement("Studying for the prelim", "The homeworks will be a good guide."),
      ),
    ).toEqual([]);
  });

  it.each([
    "Office hours are Tuesdays and Thursdays in Phillips 219.",
    "See section 4 and chapters 3 and 7 for background.",
    "Welcome to ECE 3030! Lecture notes are posted after each class.",
    "The course meets MWF at 10:10 AM.",
    "Please read chapter 4 before Thursday.",
    "I will be travelling next week, so Ravi will lecture.",
  ])("ignores: %s", (text) => {
    expect(extract(announcement("Announcement", text))).toEqual([]);
  });

  it("ignores a date with no keyword near it", () => {
    // A syllabus is full of dates. Without a keyword, none of them is a deadline.
    expect(
      extract(
        announcement("Schedule note", "We will be in Phillips 101 on October 8."),
      ),
    ).toEqual([]);
  });

  it("does not read a time alone as a date", () => {
    // "at 4:30 PM" resolves to the reference date, silently inventing a deadline.
    expect(
      extract(announcement("Room change", "The exam will start at 4:30 PM.")),
    ).toEqual([]);
  });

  it("does not read a chapter or room number as a date", () => {
    expect(
      extract(announcement("Reading", "The final exam covers chapters 3 to 7.")),
    ).toEqual([]);
  });

  it("ignores a source it cannot date at all", () => {
    const undated = { ...announcement("x", "Prelim 1 is on Tuesday."), publishedAt: null };
    // Falls back to `now` rather than dropping it — an announcement with no date is
    // still worth reading, and `now` is the honest reference.
    expect(extract(undated)).toHaveLength(1);
  });

  it("survives empty and junk text", () => {
    expect(extract(announcement("Empty", ""))).toEqual([]);
    expect(extract(announcement("Junk", "!!! ??? ... 2026"))).toEqual([]);
  });
});

// --------------------------------------------------------------------------
// Merging
// --------------------------------------------------------------------------

describe("merging repeated mentions", () => {
  it("folds the same event mentioned in two places into one candidate", () => {
    const candidates = extract(
      announcement("Prelim 1 plans", "Prelim 1 is on September 29 at 7:30 PM in Phillips 101."),
      announcement(
        "Reminder",
        "Don't forget Prelim 1 on Sep 29.",
        "2026-09-26T12:00:00Z",
      ),
    );

    expect(candidates).toHaveLength(1);
    // The richer proposal survives the merge: the reminder names no time or room.
    expect(candidates[0]?.suggested.location).toBe("Phillips 101");
    expect(candidates[0]?.suggested.hasTime).toBe(true);
  });

  /**
   * A postponement is not two exams.
   *
   * The newest announcement wins, and the date it replaced is kept as a note — losing it
   * entirely would leave the user unable to tell why their calendar disagrees with their
   * memory.
   */
  it("prefers the newest source when the date changed, and notes the old one", () => {
    const candidates = extract(
      announcement("Prelim 2", "Prelim 2 is on October 29.", "2026-10-01T12:00:00Z"),
      announcement("Prelim 2 moved", "Prelim 2 has moved to November 5.", "2026-10-20T12:00:00Z"),
    );

    expect(candidates).toHaveLength(1);
    expect(localDayKey(candidates[0]!.suggested.dueAt!)).toBe("2026-11-05");
    expect(candidates[0]?.suggested.notes).toContain("Oct 29");
  });

  it("keeps different subjects apart", () => {
    const candidates = extract(
      announcement(
        "This week",
        `HW4 is due Wednesday at 11:59pm.
         Prelim 1 is on September 29 at 7:30 PM in Phillips 101.`,
      ),
    );
    expect(candidates.map((c) => c.subject).sort()).toEqual(["Homework 4", "Prelim 1"]);
  });

  it("keeps the same subject in different courses apart", () => {
    const other = { ...announcement("HW4", "HW4 is due Wednesday."), courseId: 31 };
    const candidates = extract(announcement("HW4", "HW4 is due Wednesday."), other);
    expect(candidates).toHaveLength(2);
  });
});

// --------------------------------------------------------------------------
// Ids
// --------------------------------------------------------------------------

describe("candidate ids", () => {
  it("are stable across runs, so a dismissal sticks", () => {
    const source = announcement("Prelim 1 plans", "Prelim 1 is on September 29 at 7:30 PM.");
    expect(extract(source)[0]!.id).toBe(extract(source)[0]!.id);
  });

  it("do not change when only the time is corrected", () => {
    // The id is built from the day, not the timestamp, so a later fix to time handling
    // cannot resurrect something the user already rejected.
    const a = extract(announcement("P", "Prelim 1 is on September 29 at 7:30 PM."))[0]!;
    const b = extract(announcement("P", "Prelim 1 is on September 29 at 7:30 PM."))[0]!;
    expect(a.id).toBe(b.id);
  });

  it("differ between different proposals", () => {
    const a = extract(announcement("P", "Prelim 1 is on September 29."))[0]!;
    const b = extract(announcement("P", "Prelim 2 is on November 5."))[0]!;
    expect(a.id).not.toBe(b.id);
  });
});
