/**
 * The rule-based extractor.
 *
 * Reads prose, returns proposals. No network, no `chrome.*`, no knowledge of what is
 * already tracked — that comparison lives in `classify.ts`, because it depends on state
 * that changes without the text changing.
 *
 * ## Both halves are required
 *
 * A candidate needs a **keyword** and a **date**. Neither alone is enough, and the
 * acceptance case says why: "The homeworks will be a good guide" has the keyword and no
 * date, so nothing is proposed. A syllabus, conversely, is full of dates with no
 * keyword near them.
 *
 * ## Three things chrono-node does that have to be handled
 *
 * Measured against the real sentences, not assumed:
 *
 * 1. **`"now"` parses as a date.** "HW4 is *now* due next Wednesday" yields three
 *    results: `now`, `next Wednesday at 11:59pm`, and `Monday`. Taking the first would
 *    propose today.
 * 2. **A bare weekday gets an invented noon.** "due Friday" resolves to 12:00, and
 *    nothing in the `Date` says the time was made up — only `knownValues.hour` does. A
 *    deadline with no stated time is 11:59 PM, and an *exam* with no stated time gets no
 *    time at all, because guessing when an exam starts is worse than asking.
 * 3. **A time with no date resolves against the reference.** "at 4:30 PM in CIS 424"
 *    silently becomes today at 4:30. A candidate therefore requires a known day, month
 *    or weekday: a time alone may inform a candidate but may never create one.
 */

import * as chrono from "chrono-node";
import { localDayKey } from "@/src/lib/time";
import type {
  Extractor,
  ExtractorContext,
  ExtractorSource,
  RawCandidate,
  SuggestedTask,
} from "./types";
import {
  ALTERNATE_PATTERN,
  findLocation,
  findSubject,
  KEYWORD_PATTERN,
  SUPERSEDED_PATTERN,
  type Subject,
} from "./subjects";
import { splitSentences } from "./text";

/**
 * A parsed date further than this from its reference is treated as a misparse.
 *
 * A course runs for about fifteen weeks. "Sep 29" read against a reference in
 * September cannot legitimately land in 2028, and when chrono produces something that
 * does, it has misread a version number or a room number.
 */
const MAX_DAYS_FROM_REFERENCE = 300;

/** chrono text that never denotes a deadline, however confidently it parses. */
const JUNK_DATE_TEXT = /^(now|today's|currently|recently|soon|the time)$/i;

interface DateHit {
  date: Date;
  text: string;
  index: number;
  hasTime: boolean;
  hasDay: boolean;
}

/** Every usable date in one sentence, in text order. */
function findDates(sentence: string, reference: Date): DateHit[] {
  const results = chrono.parse(sentence, reference, { forwardDate: true });

  return results
    .map((result): DateHit | null => {
      const text = result.text.trim();

      if (JUNK_DATE_TEXT.test(text)) return null;
      // A bare number is a chapter or a room, not a date.
      if (/^\d+$/.test(text)) return null;

      /*
       * `isCertain` is the distinction the whole thing turns on.
       *
       * chrono fills in every component of the `Date` it returns, so the object cannot
       * tell you whether a value was *read* or *assumed* — "due Friday" comes back at
       * 12:00 with nothing to say noon was invented. Only `isCertain` knows, and the
       * difference decides whether a deadline is 11:59 PM and whether a bare time may
       * create a proposal at all.
       */
      const hasDay =
        result.start.isCertain("day") ||
        result.start.isCertain("month") ||
        result.start.isCertain("weekday");
      const date = result.start.date();

      const daysAway = Math.abs(date.getTime() - reference.getTime()) / 86_400_000;
      if (daysAway > MAX_DAYS_FROM_REFERENCE) return null;

      return {
        date,
        text,
        index: result.index,
        hasTime: result.start.isCertain("hour"),
        hasDay,
      };
    })
    .filter((hit): hit is DateHit => hit !== null);
}

/**
 * Which of a sentence's dates is the one being proposed.
 *
 * "HW4 is now due next Wednesday at 11:59pm instead of Monday" contains the new date
 * and the old one. Two rules resolve it: a date introduced by "instead of" or
 * "previously" is the old one and is skipped, and among the rest the most specific wins
 * — a weekday with a time beats a bare weekday.
 */
function chooseDate(sentence: string, hits: DateHit[]): DateHit | null {
  const usable = hits.filter((hit) => {
    if (!hit.hasDay) return false;
    // Look at the words immediately before this date.
    const preceding = sentence.slice(Math.max(0, hit.index - 40), hit.index);
    return !SUPERSEDED_PATTERN.test(preceding);
  });

  if (usable.length === 0) return null;

  return usable.reduce((best, hit) => {
    if (hit.hasTime !== best.hasTime) return hit.hasTime ? hit : best;
    // Equally specific: the one mentioned first is the one being announced.
    return hit.index < best.index ? hit : best;
  });
}

/** A deadline with no stated time is the end of that day, in local time. */
function endOfLocalDay(date: Date): Date {
  const out = new Date(date);
  out.setHours(23, 59, 0, 0);
  return out;
}

function buildSuggestion(
  subject: Subject | null,
  hit: DateHit,
  sentence: string,
): SuggestedTask {
  /*
   * The day is always kept; the *time* is what may be unknown.
   *
   * An earlier version returned no date at all for an exam with no stated hour, on the
   * reasoning that guessing when an exam starts is worse than asking. That threw away
   * the day along with the hour — so "don't forget Prelim 1 on Sep 29" became a
   * dateless proposal that could not be compared, merged or sorted, and it beat the
   * detailed announcement it was reminding people about.
   *
   * So: an unstated time becomes 11:59 PM, which is right for a deadline and a
   * placeholder for an event, and `hasTime` carries the distinction. The UI shows an
   * empty time field and says the time was not stated, which is the honest version of
   * "we do not know" — and it is still editable before anything is confirmed.
   */
  const dueAt = hit.hasTime ? hit.date : endOfLocalDay(hit.date);

  return {
    title: subject?.name ?? sentence.slice(0, 60).trim(),
    kind: subject?.kind ?? "other",
    dueAt: dueAt.toISOString(),
    hasTime: hit.hasTime,
    location: findLocation(sentence),
    notes: null,
  };
}

/**
 * A stable id, so dismissing something dismisses it for good.
 *
 * Deliberately built from the *day* rather than the timestamp: a later improvement to
 * time handling should not resurrect a proposal the user has already rejected. The
 * sentence is included because it is the evidence — a different sentence about the same
 * event is a different proposal, and worth showing once.
 */
function candidateId(
  source: ExtractorSource,
  sentence: string,
  date: Date | null,
): string {
  const fingerprint = [
    source.courseId,
    source.url,
    sentence.toLowerCase().replace(/[^a-z0-9]+/g, ""),
    date ? localDayKey(date) : "nodate",
  ].join("|");

  // A short, stable, non-cryptographic digest. Collisions across one course's
  // announcements are not a realistic concern, and the cost of one would be a
  // dismissal shared by two proposals.
  let hash = 0x811c9dc5;
  for (let index = 0; index < fingerprint.length; index += 1) {
    hash ^= fingerprint.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `rc_${(hash >>> 0).toString(36)}`;
}

/**
 * Fold repeated mentions of one event into a single candidate.
 *
 * Two shapes of repetition, and they need opposite treatment:
 *
 * - **The same event on the same day**, mentioned twice (an announcement and the exam
 *   schedule page). One candidate; prefer the one with a stated time and a location.
 * - **The same event on different days** — a postponement. The *newest source wins*,
 *   and the date it replaces goes into notes, because "Prelim 2 moved to Nov 5" three
 *   days after "Prelim 2 is Oct 29" is not two exams.
 */
function mergeCandidates(candidates: RawCandidate[]): RawCandidate[] {
  const bySubject = new Map<string, RawCandidate[]>();
  const noSubject: RawCandidate[] = [];

  for (const candidate of candidates) {
    if (!candidate.subject) {
      noSubject.push(candidate);
      continue;
    }
    const key = `${candidate.courseId}|${candidate.subject}`;
    const bucket = bySubject.get(key);
    if (bucket) bucket.push(candidate);
    else bySubject.set(key, [candidate]);
  }

  const merged: RawCandidate[] = [];

  for (const group of bySubject.values()) {
    const published = (candidate: RawCandidate) =>
      candidate.source.publishedAt ? new Date(candidate.source.publishedAt).getTime() : 0;

    /*
     * Recency decides the *day*; detail decides everything else.
     *
     * Two rules are at work and conflating them gets one of the cases wrong. Recency
     * must win on the date, or a postponement is overruled by the announcement it
     * replaced. Detail must win on the time and room, or a one-line reminder ("don't
     * forget Prelim 1 on Sep 29") strips the room off the announcement that gave it.
     */
    // The newest candidate *that names a day*. A mention with no date cannot overrule
    // one that has a date, however recently it was posted.
    const dated = group.filter((candidate) => candidate.suggested.dueAt !== null);
    const newestDated = dated.reduce<RawCandidate | null>(
      (best, candidate) =>
        best === null || published(candidate) > published(best) ? candidate : best,
      null,
    );
    const authoritativeDay = newestDated
      ? localDayKey(newestDated.suggested.dueAt!)
      : null;

    const onThatDay =
      authoritativeDay === null
        ? group
        : group.filter(
            (candidate) =>
              candidate.suggested.dueAt !== null &&
              localDayKey(candidate.suggested.dueAt) === authoritativeDay,
          );

    const score = (c: RawCandidate) =>
      (c.suggested.hasTime ? 2 : 0) + (c.suggested.location ? 1 : 0);

    const winner = (onThatDay.length > 0 ? onThatDay : group).reduce((best, candidate) =>
      score(candidate) > score(best) ? candidate : best,
    );

    const superseded = dated.filter(
      (candidate) =>
        authoritativeDay !== null &&
        localDayKey(candidate.suggested.dueAt!) !== authoritativeDay,
    );

    merged.push(
      superseded.length === 0
        ? winner
        : {
            ...winner,
            suggested: {
              ...winner.suggested,
              notes: joinNotes(
                winner.suggested.notes,
                `Previously ${[
                  ...new Set(superseded.map((c) => formatDay(c.suggested.dueAt!))),
                ].join(", ")}.`,
              ),
            },
          },
    );
  }

  return [...merged, ...noSubject];
}

function joinNotes(existing: string | null, addition: string): string {
  return existing ? `${existing}\n${addition}` : addition;
}

/** `"Sep 29"`, for a note. Local time, like everything the user sees. */
function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** A time and place mentioned as an alternate sitting. */
function alternateDetail(sentence: string, reference: Date): string | null {
  if (!ALTERNATE_PATTERN.test(sentence)) return null;

  const hits = findDates(sentence, reference);
  const time = hits.find((hit) => hit.hasTime);
  if (!time) return null;

  const location = findLocation(sentence);
  const clock = time.date.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });

  return `Alternate sitting: ${clock}${location ? `, ${location}` : ""}.`;
}

export const ruleBasedExtractor: Extractor = {
  name: "rules-v1",

  extract(sources: ExtractorSource[], context: ExtractorContext): RawCandidate[] {
    const all: RawCandidate[] = [];

    for (const source of sources) {
      const reference = source.publishedAt ? new Date(source.publishedAt) : context.now;
      if (Number.isNaN(reference.getTime())) continue;

      const sentences = splitSentences(source.text);

      // The title is scanned as a sentence too. "Prelim 1 plans" and "HW4 Extension"
      // name the subject without repeating it in the body, and an exam schedule page's
      // heading is often the only place the word "exam" appears.
      const titled = [source.title, ...sentences];

      const found: RawCandidate[] = [];

      for (const sentence of sentences) {
        if (!KEYWORD_PATTERN.test(sentence)) continue;

        const hits = findDates(sentence, reference);
        const hit = chooseDate(sentence, hits);
        if (!hit) continue;

        // The subject may be named in this sentence or only in the title.
        const subject = findSubject(sentence) ?? findSubject(source.title);

        found.push({
          id: candidateId(source, sentence, hit.date),
          courseId: source.courseId,
          suggested: buildSuggestion(subject, hit, sentence),
          subject: subject?.name ?? null,
          sentence,
          dateRange: { start: hit.index, end: hit.index + hit.text.length },
          source: {
            kind: source.kind,
            title: source.title,
            url: source.url,
            publishedAt: source.publishedAt,
          },
          extractor: this.name,
        });
      }

      /*
       * Alternate sittings, harvested from the surrounding prose.
       *
       * The sentence naming one is usually not a candidate itself — "there will be an
       * alternate sitting at 4:30 PM in CIS 424" has a time but no date, and a time
       * alone may not create a proposal. It is still the second thing you need to know
       * about the exam, so it is attached to the nearest preceding event candidate.
       */
      for (const sentence of titled) {
        const detail = alternateDetail(sentence, reference);
        if (!detail) continue;

        const position = titled.indexOf(sentence);
        const target =
          [...found]
            .filter((candidate) => candidate.suggested.kind === "exam" ||
                                   candidate.suggested.kind === "quiz")
            .reverse()
            .find((candidate) => titled.indexOf(candidate.sentence) < position) ??
          found.find((candidate) => candidate.suggested.kind === "exam");

        if (target) {
          target.suggested = {
            ...target.suggested,
            notes: joinNotes(target.suggested.notes, detail),
          };
        }
      }

      all.push(...found);
    }

    return mergeCandidates(all);
  },
};
