/**
 * @vitest-environment happy-dom
 *
 * Parsing Gradescope's HTML.
 *
 * ## Why these fixtures look like this
 *
 * The markup below is built from what the spike actually reported against the real
 * account — the same class names, the same nesting, the same `datetime` attributes,
 * and the same awkward bits: a course card with **no term on it**, two date cells
 * that **share the class `submissionTimeChart--dueDate`**, and an assignment-level
 * "Accepting late submissions" note that must not be mistaken for a late
 * submission.
 *
 * Gradescope has no API and no contract with us, so these tests are the contract.
 * When Gradescope redesigns, one of them fails with a name — which is the entire
 * reason parsing happens against a DOM in an offscreen document rather than with
 * regular expressions in the service worker.
 *
 * `happy-dom` provides the `Document` here; at runtime it is the offscreen page's
 * native `DOMParser`. Both take the same code, which is the point of the split.
 */

import { describe, expect, it } from "vitest";
import { parseAssignments, parseCourseList } from "@/src/gradescope/parse";

function doc(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

// --------------------------------------------------------------------------
// Course list
// --------------------------------------------------------------------------

/** Two terms, five courses, shaped as `/account` renders them. */
const COURSE_LIST = `
<div class="courseList">
  <h2 class="courseList--term">Fall 2026</h2>
  <div class="courseList--coursesForTerm">
    <a class="courseBox" href="/courses/1367936">
      <h3 class="courseBox--shortname">CS3700/CS5700</h3>
      <div class="courseBox--name">CS 3700 COMBINED Foundations of AI Reasoning and Decision-Making (2026FA)</div>
      <div class="courseBox--assignments">5 assignments</div>
    </a>
    <a class="courseBox" href="/courses/1347757">
      <h3 class="courseBox--shortname">ECE3140/CS3420</h3>
      <div class="courseBox--name">ECE 3140 COMBINED Embedded Systems (2026FA)</div>
    </a>
  </div>
  <h2 class="courseList--term">Spring 2026</h2>
  <div class="courseList--coursesForTerm">
    <a class="courseBox" href="/courses/1195601">
      <h3 class="courseBox--shortname">CS 2110 / ENGRD 2110</h3>
      <div class="courseBox--name">Object-Oriented Programming and Data Structures (2026SP)</div>
    </a>
    <a class="courseBox" href="/courses/1234000">
      <h3 class="courseBox--shortname">MATH2940</h3>
      <div class="courseBox--name">MATH 2940 Linear Algebra for Engineers (2026SP)</div>
    </a>
  </div>
</div>
`;

describe("parseCourseList", () => {
  it("reads every course with its shortname and name", () => {
    const { courses } = parseCourseList(doc(COURSE_LIST));

    expect(courses).toHaveLength(4);
    expect(courses[0]).toEqual({
      id: "1367936",
      shortname: "CS3700/CS5700",
      name: "CS 3700 COMBINED Foundations of AI Reasoning and Decision-Making (2026FA)",
      term: "Fall 2026",
    });
  });

  /**
   * The finding that shaped this parser.
   *
   * A course card carries no term — the spike measured `term=0` against 18 cards.
   * The term is the heading *above* the card, so it can only be recovered by
   * walking the document in order. Collecting headings and cards separately and
   * pairing them up would mis-assign every term the moment Gradescope nests a card
   * one level deeper.
   */
  it("takes each course's term from the heading above it", () => {
    const { courses, terms } = parseCourseList(doc(COURSE_LIST));

    expect(terms).toEqual(["Fall 2026", "Spring 2026"]);
    expect(courses.map((c) => c.term)).toEqual([
      "Fall 2026", "Fall 2026", "Spring 2026", "Spring 2026",
    ]);
  });

  it("does not treat a link to an assignment as a course", () => {
    const { courses } = parseCourseList(
      doc(`<a href="/courses/12/assignments/34">Homework 1</a>
           <a class="courseBox" href="/courses/12">
             <h3 class="courseBox--shortname">CS 1110</h3>
           </a>`),
    );
    expect(courses.map((c) => c.id)).toEqual(["12"]);
  });

  it("counts a course once even when it is linked twice", () => {
    const { courses } = parseCourseList(
      doc(`<h2 class="courseList--term">Fall 2026</h2>
           <a class="courseBox" href="/courses/7"><h3 class="courseBox--shortname">A 1000</h3></a>
           <a href="/courses/7">Go to course</a>`),
    );
    expect(courses).toHaveLength(1);
    // The first occurrence is kept, because that is the one with the heading
    // context above it.
    expect(courses[0]?.term).toBe("Fall 2026");
  });

  it("keeps a card whose inner layout is unrecognised, using the shortname", () => {
    // Degrading to a usable-for-matching record beats dropping the course.
    const { courses } = parseCourseList(
      doc(`<a class="courseBox" href="/courses/9"><h3 class="courseBox--shortname">PHYS 2214</h3></a>`),
    );
    expect(courses[0]).toMatchObject({ shortname: "PHYS 2214", name: "PHYS 2214" });
  });

  it("reports what it matched, so a redesign is a named zero", () => {
    const { hits } = parseCourseList(doc(COURSE_LIST));
    expect(hits).toEqual({
      courseAnchor: 4, shortname: 4, name: 4, term: 4, termHeadings: 2,
    });
  });

  it("reports zeroes rather than throwing on a page it cannot read", () => {
    const { courses, hits } = parseCourseList(doc("<p>Something else entirely</p>"));
    expect(courses).toEqual([]);
    expect(hits.courseAnchor).toBe(0);
  });
});

// --------------------------------------------------------------------------
// Assignments
// --------------------------------------------------------------------------

/**
 * One row of the student assignments table, verbatim in shape.
 *
 * Note `submissionTimeChart--lateStatus`: "Accepting late submissions" is a policy
 * that is true of work handed in on time. Reading lateness from anywhere but the
 * submission's own status cell would mark every row in this course late.
 */
function row({
  name,
  href,
  status,
  late = false,
  score = "",
  due = '2026-09-14 23:59:00 -0400',
  lateDue = '2026-12-12 23:59:00 -0500',
}: {
  name: string;
  href: string;
  status: string;
  late?: boolean;
  score?: string;
  due?: string | null;
  lateDue?: string | null;
}): string {
  return `
  <tr>
    <th class="table--primaryLink"><a href="${href}">${name}</a></th>
    <td class="submissionStatus">
      <div class="submissionStatus--text">${status}</div>
      ${late ? '<span class="submissionStatus--late">Late</span>' : ""}
      ${score ? `<div class="submissionStatus--score">${score}</div>` : ""}
    </td>
    <td>
      <div class="submissionTimeChart--dueDetails"></div>
      <div class="submissionTimeChart--lateStatus">Accepting late submissions</div>
      <div class="submissionTimeChart--timeRemaining">Closes in 2 months</div>
      <span class="submissionTimeChart--releaseDate" datetime="2026-08-26 08:00:00 -0400">Aug 26 at 8:00AM</span>
      ${due ? `<span class="submissionTimeChart--dueDate" datetime="${due}">Sep 14 at 11:59PM</span>` : ""}
      ${lateDue ? `<span class="submissionTimeChart--dueDate" datetime="${lateDue}">Late Due Date: Dec 12 at 11:59PM</span>` : ""}
    </td>
  </tr>`;
}

const table = (rows: string) =>
  `<table id="assignments-student-table"><tbody>${rows}</tbody></table>`;

const CS3700 = table(
  row({
    name: "Worksheet 1: Search",
    href: "/courses/1367936/assignments/8473481/submissions/426259886",
    status: "Submitted",
  }) +
  row({
    name: "Worksheet 2: Game trees",
    href: "/courses/1367936/assignments/8599852/submissions/429086126",
    status: "Submitted",
    late: true,
  }) +
  row({
    name: "Worksheet 3: Markov Decision Processes",
    href: "/courses/1367936/assignments/8599865/submissions/new",
    status: "No Submission",
  }),
);

describe("parseAssignments", () => {
  it("reads every row's name, status and link", () => {
    const { rows } = parseAssignments(doc(CS3700));

    expect(rows.map((r) => [r.name, r.statusText])).toEqual([
      ["Worksheet 1: Search", "Submitted"],
      // "Submitted", not "Submitted Late": the badge is a sibling element, and
      // lateness is reported on `submittedLate` rather than smuggled into the text.
      ["Worksheet 2: Game trees", "Submitted"],
      ["Worksheet 3: Markov Decision Processes", "No Submission"],
    ]);
    expect(rows[0]?.href).toBe(
      "/courses/1367936/assignments/8473481/submissions/426259886",
    );
  });

  /**
   * The decisive finding: dates carry an explicit offset.
   *
   * Every date cell the spike saw had one, which removes the year inference, the
   * timezone-abbreviation mapping and the DST correction entirely. The text is
   * kept as the fallback, not the source.
   */
  it("keeps the machine-readable datetime attribute, not just the text", () => {
    const [first] = parseAssignments(doc(CS3700)).rows;

    expect(first?.due).toEqual({
      datetime: "2026-09-14 23:59:00 -0400",
      text: "Sep 14 at 11:59PM",
    });
  });

  /**
   * Due and late-due share a CSS class; only the text prefix distinguishes them.
   *
   * Getting this wrong in the other direction is the dangerous one: reading the
   * late deadline as *the* deadline moves a September due date to December.
   */
  it("separates the due date from the late due date by its text prefix", () => {
    const [first] = parseAssignments(doc(CS3700)).rows;

    expect(first?.due?.datetime).toBe("2026-09-14 23:59:00 -0400");
    expect(first?.lateDue?.datetime).toBe("2026-12-12 23:59:00 -0500");
  });

  it("does not promote a late deadline to the due date when the due date is absent", () => {
    const { rows } = parseAssignments(
      doc(table(row({ name: "X", href: "/a/1", status: "Submitted", due: null }))),
    );
    expect(rows[0]?.due).toBeNull();
    expect(rows[0]?.lateDue?.datetime).toBe("2026-12-12 23:59:00 -0500");
  });

  it("marks a late submission late, and an on-time one not", () => {
    const { rows } = parseAssignments(doc(CS3700));
    expect(rows.map((r) => r.submittedLate)).toEqual([false, true, false]);
  });

  it("does not read the course's late-submission policy as a late submission", () => {
    // Every row here says "Accepting late submissions" in its time chart. If that
    // leaked into the check, all three would be marked late.
    const { rows } = parseAssignments(doc(CS3700));
    expect(rows.filter((r) => r.submittedLate)).toHaveLength(1);
  });

  it("skips a row with no name, such as a header row", () => {
    const { rows } = parseAssignments(
      doc(table(`<tr><td>&nbsp;</td></tr>` + row({ name: "Real", href: "/a/1", status: "Submitted" }))),
    );
    expect(rows.map((r) => r.name)).toEqual(["Real"]);
  });

  it("reports what it matched", () => {
    const { hits } = parseAssignments(doc(CS3700));
    expect(hits).toEqual({
      studentTable: 1,
      rows: 3,
      named: 3,
      withStatus: 3,
      withDueDate: 3,
      withMachineReadableDates: 3,
    });
  });

  it("reports studentTable: 0 when the table id changes", () => {
    // The named zero that tells us a redesign happened, rather than an empty list
    // that reads as "no assignments".
    const { hits } = parseAssignments(doc(`<p>No table here</p>`));
    expect(hits.studentTable).toBe(0);
    expect(hits.rows).toBe(0);
  });
});
