/**
 * Gradescope HTML → plain data.
 *
 * Pure functions over a `Document`. No network, no `chrome.*`, no dates — they
 * hand back the raw `{ datetime, text }` pairs and `dates.ts` resolves them, so
 * each half can be tested without the other.
 *
 * ## Why a Document and not a regular expression
 *
 * The spike parsed with regular expressions because a service worker has no
 * `DOMParser`, and reported that as a finding rather than a design. Real
 * selectors are the difference between "the class moved into a wrapper div" being
 * invisible and being a parse failure. The DOM comes from an **offscreen
 * document** (see `lib/parse-bridge.ts`); these functions never know that.
 *
 * ## Every selector here was measured, not guessed
 *
 * The spike ran against the real account and reported which selectors matched
 * and how often: `courseAnchor=18 · shortname=18 · name=18 · term=0 ·
 * termHeadings=5`, and `studentTable=1 · rows=5 · named=5 · withStatus=5 ·
 * withDateCells=5 · withMachineReadableDates=5`. The fallbacks below are for the
 * next redesign, not for shapes we are unsure about today.
 *
 * ## `hits` is not diagnostics, it is the failure mode
 *
 * Gradescope is server-rendered Rails with no API. When the markup changes, the
 * honest outcome is "we could not read this", and the dishonest one is an empty
 * list that renders identically to a clear week. Every parse therefore counts
 * what it matched, the caller surfaces those counts, and a redesign shows up as a
 * **named zero** — exactly how `term=0` revealed that a course card carries no
 * term at all.
 */

export interface DateCell {
  /** Gradescope's machine-readable value, e.g. `"2026-09-14 23:59:00 -0400"`. */
  datetime: string | null;
  /** The visible text, e.g. `"Sep 14 at 11:59PM"`. The fallback. */
  text: string;
}

export interface GradescopeCourse {
  /** Gradescope's own id, kept as a string: it is an opaque key, not a number. */
  id: string;
  /** e.g. `"ECE3140/CS3420"`. The only field worth matching on. */
  shortname: string;
  /** e.g. `"ECE 3140 COMBINED Embedded Systems (2026FA)"`. */
  name: string;
  /** From the heading above the card, e.g. `"Fall 2026"`. Empty when unknown. */
  term: string;
}

export interface GradescopeCourseParse {
  courses: GradescopeCourse[];
  /** Term headings in document order, for reporting. */
  terms: string[];
  hits: {
    courseAnchor: number;
    shortname: number;
    name: number;
    term: number;
    termHeadings: number;
  };
}

export interface GradescopeAssignmentRow {
  name: string;
  /** Path to the assignment or submission, relative to the origin. */
  href: string | null;
  /** Gradescope's status text, verbatim: `"Submitted"`, `"No Submission"`. */
  statusText: string;
  scoreText: string | null;
  /** True when the *submission* is marked late — not the assignment's policy. */
  submittedLate: boolean;
  due: DateCell | null;
  /** Gradescope's separate late deadline. Secondary information. */
  lateDue: DateCell | null;
  released: DateCell | null;
}

export interface GradescopeAssignmentParse {
  rows: GradescopeAssignmentRow[];
  hits: {
    studentTable: number;
    rows: number;
    named: number;
    withStatus: number;
    withDueDate: number;
    withMachineReadableDates: number;
  };
}

/** Collapsed text content, or the empty string. */
function text(node: Element | null | undefined): string {
  return (node?.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** Course links are `/courses/1367936` exactly — not `/courses/1/assignments/2`. */
const COURSE_HREF = /^\/courses\/(\d+)\/?$/;

/**
 * Parse the course list from `/account`.
 *
 * The interesting part is the term, because **a course card does not carry one**.
 * Gradescope groups cards under `Fall 2026`, `Spring 2026` … headings, so a
 * course's term is implied by its position in the document — the same shape of
 * problem as Canvas's SubHeaders, and solved the same way. One
 * `querySelectorAll` for headings *and* anchors returns them in document order,
 * so a single walk assigns each card the heading above it. Collecting the two
 * separately and zipping them would silently mis-assign every term the moment
 * Gradescope nests a card one level deeper.
 */
export function parseCourseList(doc: Document): GradescopeCourseParse {
  // Only the measured heading class. A looser selector such as `.pageSubheading`
  // would sweep up "Your Courses" and stamp it on every card as a term, and a
  // *wrong* term is worse than a missing one: it is the mapping's second key.
  // When this stops matching, `hits.termHeadings` goes to zero and the term is
  // recovered from the course name instead — see `mapping.ts`.
  const nodes = doc.querySelectorAll('.courseList--term, a[href^="/courses/"]');

  const courses: GradescopeCourse[] = [];
  const terms: string[] = [];
  const seen = new Set<string>();
  let currentTerm = "";

  for (const node of nodes) {
    const href = node.getAttribute("href");

    if (href === null) {
      // A heading. Anything non-empty becomes the term for the cards below it.
      const heading = text(node);
      if (heading) {
        currentTerm = heading;
        terms.push(heading);
      }
      continue;
    }

    const match = COURSE_HREF.exec(href);
    if (!match) continue;

    const id = match[1]!;
    // A course can be linked twice; the first occurrence has the heading context.
    if (seen.has(id)) continue;
    seen.add(id);

    const shortname = text(node.querySelector(".courseBox--shortname"));
    const name = text(node.querySelector(".courseBox--name"));

    courses.push({
      id,
      shortname,
      // Falling back to the shortname keeps a card with an unexpected inner
      // layout usable for matching instead of dropping it entirely.
      name: name || shortname,
      term: currentTerm,
    });
  }

  return {
    courses,
    terms,
    hits: {
      courseAnchor: courses.length,
      shortname: courses.filter((c) => c.shortname).length,
      name: courses.filter((c) => c.name).length,
      term: courses.filter((c) => c.term).length,
      termHeadings: terms.length,
    },
  };
}

/** `"Late Due Date: Dec 12 at 11:59PM"` — the prefix is the only distinguisher. */
const LATE_DUE_PREFIX = /^\s*late due date\s*:?/i;

/**
 * Does this status cell say the submission was late?
 *
 * Checked on the text *and* the class names, because Gradescope has rendered
 * lateness both ways: as a word in the cell and as a modifier class on a badge
 * inside it. Class names are walked explicitly rather than with a
 * case-insensitive attribute selector, which not every DOM implementation
 * supports — including the one the tests run against.
 */
function looksLate(statusCell: Element, statusText: string): boolean {
  if (/\blate\b/i.test(statusText)) return true;
  if (/late/i.test(statusCell.className)) return true;
  for (const descendant of statusCell.querySelectorAll("*")) {
    if (/late/i.test(descendant.className)) return true;
  }
  return false;
}

function dateCell(element: Element): DateCell {
  return { datetime: element.getAttribute("datetime"), text: text(element) };
}

/**
 * Parse a course's student assignments table.
 *
 * Two shapes in here are worth knowing about, both measured:
 *
 * - **Due and late-due share a class.** Both are `submissionTimeChart--dueDate`;
 *   the only distinguisher is the `Late Due Date:` text prefix. Document order
 *   is used as a tiebreak, never on its own — a row with only a late deadline
 *   would otherwise have it read as *the* deadline, which silently moves it.
 * - **Submission state has two signals.** The status cell, and the href: a
 *   submitted assignment links to `/submissions/426259886` while an unsubmitted
 *   one links to `/submissions/new`. The second is the cross-check that catches
 *   a status label being renamed.
 */
export function parseAssignments(doc: Document): GradescopeAssignmentParse {
  const table =
    doc.querySelector("#assignments-student-table") ??
    doc.querySelector("table.js-assignmentTable") ??
    doc.querySelector("table");

  const rows: GradescopeAssignmentRow[] = [];

  for (const row of table?.querySelectorAll("tbody tr") ?? []) {
    const name =
      text(row.querySelector(".table--primaryLink")) || text(row.querySelector("th"));
    if (!name) continue;

    const link = row.querySelector<HTMLAnchorElement>('a[href*="/assignments/"]');

    /*
     * Two different elements, deliberately.
     *
     * The status *text* is `submissionStatus--text` and holds exactly "Submitted"
     * or "No Submission". The late marker is a **sibling** of it inside the
     * enclosing `submissionStatus` cell, so lateness has to be looked for on the
     * container while the text is read from the inner element. Reading both off
     * one element gets one of them wrong: the narrow one misses the badge, and the
     * wide one turns `statusText` into "Submitted Late".
     *
     * Both stay scoped to this cell. The assignment-level
     * `submissionTimeChart--lateStatus` says "Accepting late submissions", which is
     * a policy and true of work handed in on time — reading lateness from there
     * would mark every row in the course late.
     */
    const statusTextElement = row.querySelector(".submissionStatus--text");
    const statusCell = row.querySelector(".submissionStatus") ?? statusTextElement;

    const statusText = text(statusTextElement ?? statusCell);
    const submittedLate = statusCell !== null && looksLate(statusCell, statusText);

    let due: DateCell | null = null;
    let lateDue: DateCell | null = null;
    let released: DateCell | null = null;

    for (const cell of row.querySelectorAll('[class*="submissionTimeChart--"]')) {
      const className = cell.className;
      if (/releaseDate/.test(className)) {
        released ??= dateCell(cell);
      } else if (/dueDate/.test(className)) {
        const parsed = dateCell(cell);
        if (LATE_DUE_PREFIX.test(parsed.text)) lateDue ??= parsed;
        else due ??= parsed;
      }
    }

    rows.push({
      name,
      href: link?.getAttribute("href") ?? null,
      statusText,
      scoreText: text(row.querySelector(".submissionStatus--score")) || null,
      submittedLate,
      due,
      lateDue,
      released,
    });
  }

  return {
    rows,
    hits: {
      studentTable: table ? 1 : 0,
      rows: rows.length,
      named: rows.filter((r) => r.name).length,
      withStatus: rows.filter((r) => r.statusText).length,
      withDueDate: rows.filter((r) => r.due).length,
      withMachineReadableDates: rows.filter((r) => r.due?.datetime).length,
    },
  };
}
