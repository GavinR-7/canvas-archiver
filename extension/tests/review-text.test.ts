/**
 * @vitest-environment happy-dom
 *
 * Turning a Canvas announcement into sentences.
 *
 * This is upstream of everything else in the scanner, and its failure mode is the quiet
 * one. A sentence split in the wrong place puts the keyword in one fragment and the date
 * in another, and since a candidate needs both, the result is not a wrong answer — it is
 * *nothing found at all*, which looks exactly like an announcement that mentioned no
 * dates.
 */

import { describe, expect, it } from "vitest";
import { htmlToText, splitSentences } from "@/src/review/text";

function doc(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

describe("splitSentences", () => {
  it("splits on sentence-ending punctuation", () => {
    expect(splitSentences("Prelim 1 is Tuesday. Bring a calculator. Good luck!")).toEqual([
      "Prelim 1 is Tuesday.",
      "Bring a calculator.",
      "Good luck!",
    ]);
  });

  /**
   * The case the whole module exists for.
   *
   * Four abbreviations in one sentence, each ending in a full stop. Split naively, the
   * keyword ("Prelim") and the date ("Sep. 29") land in different fragments and the
   * announcement yields nothing.
   */
  it("does not split inside abbreviated dates and times", () => {
    expect(
      splitSentences("Prelim 1: Tue. Sep. 29, 7:30-9:00 p.m., Phillips 101."),
    ).toEqual(["Prelim 1: Tue. Sep. 29, 7:30-9:00 p.m., Phillips 101."]);
  });

  it.each([
    ["Prof. Molnar will proctor on Tuesday.", 1],
    ["See ch. 4 and sec. 2 before Friday.", 1],
    ["Contact J. Smith for conflicts.", 1],
    ["Submit by 11:59 p.m. on Wednesday.", 1],
    ["Version 2.1 of the handout is posted.", 1],
  ])("keeps %s as one sentence", (text, count) => {
    expect(splitSentences(text)).toHaveLength(count);
  });

  /**
   * A line break ends a sentence even with no punctuation.
   *
   * An exam schedule is a list or a table, and its rows carry no full stops. Without
   * this, three exam dates read as one sentence and only one candidate comes out.
   */
  it("treats each line as its own sentence", () => {
    expect(
      splitSentences("Prelim 1: October 8\nPrelim 2: November 12\nFinal: December 14"),
    ).toEqual([
      "Prelim 1: October 8",
      "Prelim 2: November 12",
      "Final: December 14",
    ]);
  });

  it("collapses internal whitespace so a sentence reads as one line", () => {
    expect(splitSentences("Prelim 1   is\t on   Tuesday.")).toEqual([
      "Prelim 1 is on Tuesday.",
    ]);
  });

  it("drops empty and trivial fragments", () => {
    expect(splitSentences("")).toEqual([]);
    expect(splitSentences("\n\n   \n")).toEqual([]);
    expect(splitSentences("A. B. C.")).toEqual(["A. B. C."]);
  });

  it("keeps a trailing sentence with no final punctuation", () => {
    expect(splitSentences("First one. Second with no stop")).toEqual([
      "First one.",
      "Second with no stop",
    ]);
  });
});

describe("htmlToText", () => {
  it("turns paragraphs into separate lines", () => {
    const { text } = htmlToText(
      doc("<p>Prelim 1 is Tuesday.</p><p>Bring a calculator.</p>"),
    );
    expect(text.split("\n")).toEqual(["Prelim 1 is Tuesday.", "Bring a calculator."]);
  });

  it("gives each list item its own line", () => {
    const { text } = htmlToText(
      doc("<ul><li>Prelim 1: October 8</li><li>Prelim 2: November 12</li></ul>"),
    );
    expect(text.split("\n")).toEqual(["Prelim 1: October 8", "Prelim 2: November 12"]);
  });

  it("gives each table row its own line", () => {
    // An exam schedule is usually a table. Flattened, its rows read as one sentence
    // naming three different dates.
    const { text } = htmlToText(
      doc(`<table><tr><td>Prelim 1</td><td>Oct 8</td></tr>
                  <tr><td>Prelim 2</td><td>Nov 12</td></tr></table>`),
    );
    expect(text.split("\n")).toHaveLength(2);
    expect(text).toContain("Prelim 1");
    expect(text).toContain("Nov 12");
  });

  it("drops script and style contents", () => {
    // Not prose, and a date parser will happily seize on whatever is in there.
    const { text } = htmlToText(
      doc("<p>Prelim 1 is Tuesday.</p><script>var d = new Date(2020, 1, 1);</script>"),
    );
    expect(text).toBe("Prelim 1 is Tuesday.");
  });

  it("preserves a line break as a boundary", () => {
    const { text } = htmlToText(doc("Prelim 1 is Tuesday<br>Bring a calculator"));
    expect(text.split("\n")).toEqual(["Prelim 1 is Tuesday", "Bring a calculator"]);
  });

  it("collapses blank lines and non-breaking spaces", () => {
    const { text } = htmlToText(doc("<p>&nbsp;</p><p>Prelim&nbsp;1</p><p></p>"));
    expect(text).toBe("Prelim 1");
  });

  it("returns an empty string for an empty body", () => {
    expect(htmlToText(doc("")).text).toBe("");
  });
});
