/**
 * Splitting prose into sentences.
 *
 * Detection is sentence-level, so this decides what a candidate's evidence is. Two
 * things make it more than `split(". ")`:
 *
 * 1. **Abbreviations end in a full stop.** `"Prelim 1 is Tue. Sep. 29 at 7:30 p.m. in
 *    Phillips 101"` contains four of them, and naive splitting shreds the one sentence
 *    that matters into fragments with the keyword in one and the date in another — so
 *    nothing is found at all. That is the failure mode: not a wrong answer, silence.
 * 2. **Block structure is a boundary.** An exam schedule is a list or a table, whose
 *    rows carry no punctuation. `htmlToText` turns each block into its own line, and a
 *    newline ends a sentence here even without a full stop.
 */

/**
 * Abbreviations whose trailing dot never ends a sentence.
 *
 * Lower-cased and compared without the dot. Weekdays and months are here because a
 * date is exactly what these sentences contain.
 */
const ABBREVIATIONS = new Set([
  // Days and months, in the forms Canvas announcements actually use.
  "mon", "tue", "tues", "wed", "weds", "thu", "thur", "thurs", "fri", "sat", "sun",
  "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
  // Times.
  "a.m", "p.m", "am", "pm",
  // Titles and academic shorthand.
  "prof", "dr", "mr", "mrs", "ms", "sr", "jr", "st",
  "no", "vs", "e.g", "i.e", "etc", "approx", "ch", "sec", "fig", "eq", "pp", "pt",
  "hw", "ps", "tba", "tbd",
]);

/** The word immediately before a full stop, lower-cased and dot-trimmed. */
function wordBefore(text: string, dotIndex: number): string {
  let start = dotIndex;
  while (start > 0 && /[A-Za-z.]/.test(text[start - 1]!)) start -= 1;
  return text.slice(start, dotIndex).toLowerCase().replace(/^\.+/, "");
}

/**
 * Split text into sentences.
 *
 * A boundary is a `.`, `!` or `?` followed by whitespace and something that starts a
 * new sentence — or a line break, which is authoritative regardless of punctuation.
 * Single initials (`"J. Smith"`) and the abbreviations above do not end a sentence.
 */
export function splitSentences(text: string): string[] {
  const normalised = text.replace(/\r\n?/g, "\n").replace(/[   ]/g, " ");
  const out: string[] = [];
  let start = 0;

  for (let index = 0; index < normalised.length; index += 1) {
    const char = normalised[index]!;

    if (char === "\n") {
      const line = normalised.slice(start, index).trim();
      if (line) out.push(line);
      start = index + 1;
      continue;
    }

    if (char !== "." && char !== "!" && char !== "?") continue;

    // A boundary needs whitespace after it; "7:30" and "10/9" are not boundaries.
    const after = normalised.slice(index + 1);
    if (!/^\s/.test(after)) continue;

    if (char === ".") {
      const before = wordBefore(normalised, index);
      // A single letter is an initial, not a sentence end.
      if (before.length === 1 || ABBREVIATIONS.has(before)) continue;
      // A number before the dot is usually a list marker or a decimal.
      if (/\d$/.test(before)) continue;
      // Only capitals, digits and quotes start a new sentence.
      if (!/^\s+["'“(]?[A-Z0-9]/.test(after)) continue;
    }

    const sentence = normalised.slice(start, index + 1).trim();
    if (sentence) out.push(sentence);
    start = index + 1;
  }

  const tail = normalised.slice(start).trim();
  if (tail) out.push(tail);

  // Collapse internal whitespace so a sentence shown to the user reads as one line.
  return out.map((sentence) => sentence.replace(/\s+/g, " ")).filter((s) => s.length > 1);
}

/**
 * HTML → text, preserving block boundaries as newlines.
 *
 * Runs in the offscreen document, where there is a real DOM. Block elements and list
 * items become their own lines, because an exam schedule is usually a table or a list
 * and its rows are sentences with no punctuation between them — flattened into one
 * string they would read as a single sentence naming six different dates.
 *
 * `<script>` and `<style>` contents are dropped: they are not prose, and a stray
 * `Date()` in a script is exactly the kind of thing a date parser would seize on.
 */
const BLOCK_ELEMENTS =
  "p, div, li, tr, br, h1, h2, h3, h4, h5, h6, section, article, blockquote, pre";

/**
 * Cells separate with a space, not a newline.
 *
 * A schedule table's row is one statement — `Prelim 1 | October 8 | 7:30 PM | Olin 155`
 * — and breaking at every cell would scatter the subject, the date and the room into
 * four sentences, none of which is a candidate. But they still need *a* separator, or
 * `textContent` runs them together into "Prelim 1October 8".
 */
const CELL_ELEMENTS = "td, th";

export function htmlToText(doc: Document): { text: string } {
  for (const node of doc.querySelectorAll("script, style, noscript")) {
    node.remove();
  }

  for (const node of doc.querySelectorAll(CELL_ELEMENTS)) {
    node.insertAdjacentText("afterend", " ");
  }

  // A marker rather than a newline, because `textContent` would swallow one inserted
  // as text into an element that is itself inline.
  for (const node of doc.querySelectorAll(BLOCK_ELEMENTS)) {
    node.insertAdjacentText("afterend", "\n");
  }

  const raw = doc.body?.textContent ?? doc.documentElement?.textContent ?? "";

  return {
    text: raw
      .replace(/[   ]/g, " ")
      // Collapse runs of blank lines, and trim each line.
      .split("\n")
      .map((line) => line.replace(/[ \t]+/g, " ").trim())
      .filter((line) => line !== "")
      .join("\n"),
  };
}
