/**
 * Guards against the specific way the term filter failed the first time.
 *
 * `groupCoursesByTerm` was written, unit-tested and green — and called from
 * nowhere. The popup went on rendering the unfiltered list, so a passing suite
 * sat alongside a bug that was visible on first open. Unit tests prove a
 * function works; they say nothing about whether anything uses it.
 *
 * These read the source of the UI entrypoints, which is blunt but catches
 * exactly that: correct code that is not reached.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ENTRYPOINTS = join(import.meta.dirname, "..", "entrypoints");
const UI_DIR = join(import.meta.dirname, "..", "src", "ui");

function filesUnder(dir: string, ext: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...filesUnder(path, ext));
    else if (name.endsWith(ext)) out.push(path);
  }
  return out;
}

// Both trees: the entrypoint shells and the view components they render.
// Scanning only `entrypoints/` let this pass vacuously once the views moved
// into src/ui/views — the exact blind spot these tests exist to close.
const views = [...filesUnder(ENTRYPOINTS, ".tsx"), ...filesUnder(UI_DIR, ".tsx")];

describe("course list wiring", () => {
  it("finds the view files at all", () => {
    // If this ever goes to zero the tests below become vacuously true.
    expect(views.length).toBeGreaterThan(0);
  });

  it.each(views.map((v) => [v.split("/").slice(-2).join("/"), v]))(
    "%s reads allCourses only to hand it to the filter",
    (_label, path) => {
      const lines = readFileSync(path, "utf8").split("\n");

      for (const [index, line] of lines.entries()) {
        if (!line.includes("allCourses")) continue;

        const permitted =
          // Destructuring it off the snapshot is fine...
          /allCourses[,}\s]/.test(line) && line.includes("snapshot")
            ? true
            : // ...and passing it straight into the filter is the point.
              line.includes("useCourseGroups");

        expect(
          permitted,
          `${path}:${index + 1} touches allCourses outside useCourseGroups:\n    ${line.trim()}\n` +
            `  Render groups.visible instead — allCourses still contains terms that ended years ago.`,
        ).toBe(true);
      }
    },
  );

  it("every view that shows courses goes through useCourseGroups", () => {
    const usingCourses = views.filter((path) =>
      readFileSync(path, "utf8").includes("allCourses"),
    );

    expect(usingCourses.length).toBeGreaterThan(0);

    for (const path of usingCourses) {
      expect(
        readFileSync(path, "utf8").includes("useCourseGroups"),
        `${path} reads allCourses but never calls useCourseGroups.`,
      ).toBe(true);
    }
  });

  it("offers a way to reveal the filtered-out terms", () => {
    // "Default to current term" is only acceptable with an escape hatch.
    const hook = readFileSync(join(UI_DIR, "useCourseGroups.ts"), "utf8");
    expect(hook).toContain("setShowOther");

    const anyViewToggles = views.some((path) =>
      readFileSync(path, "utf8").includes("setShowOther"),
    );
    expect(anyViewToggles, "no view exposes the show-other-terms toggle").toBe(true);
  });
});

/**
 * Hiding a course must hide its work everywhere.
 *
 * The failure this guards against is subtle: a course list that respects the
 * overlay while Today and the side panel quietly go on listing that course's
 * assignments, so "hidden" means two different things in two places.
 *
 * The filter now lives in `useTasks` rather than in each surface, so the chain is
 * checked in two links: every task surface goes through the hook, and the hook
 * consults `isCourseHidden`. Both halves are needed — checking only the first
 * would pass if the hook stopped filtering, and checking only the second would
 * pass if no surface called it, which is precisely the bug that shipped once.
 */
describe("hidden courses are hidden everywhere", () => {
  const TASK_SURFACES = [
    join(ENTRYPOINTS, "app", "App.tsx"),
    join(ENTRYPOINTS, "sidepanel", "App.tsx"),
  ];

  it.each(TASK_SURFACES.map((p) => [p.split("/").slice(-2).join("/"), p]))(
    "%s reads tasks through useTasks",
    (_label, path) => {
      const source = readFileSync(path, "utf8");
      expect(
        source.includes("useTasks"),
        `${path} renders tasks but does not go through useTasks, so hidden ` +
          `courses, manual tasks and the due-date sort would each be its own ` +
          `local decision here.`,
      ).toBe(true);
    },
  );

  it("useTasks applies the hidden-course filter", () => {
    const source = readFileSync(join(UI_DIR, "useTasks.ts"), "utf8");
    expect(
      source.includes("isCourseHidden"),
      "useTasks is the only thing filtering tasks, and it no longer consults " +
        "isCourseHidden — a hidden course would show its assignments everywhere.",
    ).toBe(true);
  });

  it("useTasks includes the user's own tasks", () => {
    // Manual tasks live in the personal layer, not the snapshot. If the merge is
    // dropped they vanish silently: the snapshot still renders, just without them.
    const source = readFileSync(join(UI_DIR, "useTasks.ts"), "utf8");
    expect(source).toContain("ownTasks");
  });

  it("no surface renders the unfiltered task list", () => {
    for (const path of TASK_SURFACES) {
      const source = readFileSync(path, "utf8");
      expect(source, `${path} passes snapshot.tasks straight to a view`)
        .not.toMatch(/tasks=\{snapshot\.tasks\}/);
    }
  });
});

/**
 * A Gradescope failure must be visible on both task surfaces.
 *
 * This is the integration's whole safety property. Some courses keep every
 * assignment on Gradescope, so a dead session means real deadlines are missing
 * from a list that still looks complete — and an empty list is indistinguishable
 * from a clear week. If the banner is ever dropped from a surface, that surface
 * starts lying by omission.
 */
describe("a broken Gradescope session is never silent", () => {
  const TASK_SURFACES = [
    join(ENTRYPOINTS, "sidepanel", "App.tsx"),
    join(UI_DIR, "views", "Today.tsx"),
  ];

  it.each(TASK_SURFACES.map((p) => [p.split("/").slice(-2).join("/"), p]))(
    "%s renders the Gradescope banner",
    (_label, path) => {
      const source = readFileSync(path, "utf8");
      expect(
        source.includes("GradescopeBanner"),
        `${path} lists tasks but cannot report a failed Gradescope read, so a ` +
          `signed-out session would show as "nothing due".`,
      ).toBe(true);
    },
  );

  it("checks the signed-out state, not just a generic error", () => {
    // Gradescope serves its login page with HTTP 200, so "signed out" is its own
    // state and needs its own instruction to the user.
    for (const path of TASK_SURFACES) {
      expect(readFileSync(path, "utf8")).toContain("signed-out");
    }
  });
});

/**
 * Nothing from the scanner reaches a task list without a human saying yes.
 *
 * This is the property the whole "Needs review" design rests on, and it is the one worth
 * guarding structurally: a shortcut that auto-confirmed high-confidence candidates would
 * be a small, reasonable-looking change that quietly turns guesses about English into
 * deadlines. The service worker extracts and stores; only `useReview.confirm` writes.
 */
describe("review candidates are never auto-confirmed", () => {
  it("the service worker does not write tasks from the scan", () => {
    const source = readFileSync(join(ENTRYPOINTS, "background.ts"), "utf8");

    expect(source).toContain("ruleBasedExtractor");
    // It may store candidates. It may not create tasks or dismiss on the user's behalf.
    expect(source).not.toContain("saveOwnTask");
    expect(source).not.toContain("dismissCandidate");
  });

  it("only the confirm path creates a task from a candidate", () => {
    const hook = readFileSync(join(UI_DIR, "useReview.ts"), "utf8");
    const confirmIndex = hook.indexOf("const confirm");
    expect(confirmIndex).toBeGreaterThan(-1);
    // Every write happens at or after `confirm`; nothing writes on load or on render.
    expect(hook.indexOf("saveOwnTask")).toBeGreaterThan(confirmIndex);
    expect(hook.indexOf("setDueAtOverride")).toBeGreaterThan(confirmIndex);
  });

  it("classification happens in the UI, against live tasks", () => {
    // Freezing it into the snapshot would mean confirming one proposal left the others
    // stale until the next refresh — including duplicates of the one just accepted.
    const hook = readFileSync(join(UI_DIR, "useReview.ts"), "utf8");
    expect(hook).toContain("classifyCandidates");
    expect(hook).toContain("tasks.all");
  });

  it("both surfaces surface the review count", () => {
    for (const path of [
      join(ENTRYPOINTS, "app", "App.tsx"),
      join(ENTRYPOINTS, "sidepanel", "App.tsx"),
    ]) {
      expect(
        readFileSync(path, "utf8").includes("useReview"),
        `${path} does not report anything waiting to be reviewed.`,
      ).toBe(true);
    }
  });

  it("every proposal shows the sentence it came from", () => {
    // A proposal without its evidence is asking for trust the extractor has not earned.
    const view = readFileSync(join(UI_DIR, "views", "NeedsReview.tsx"), "utf8");
    // The sentence, sliced by the parser's own offsets and marked — not re-matched,
    // which would highlight the wrong date when one appears twice.
    expect(view).toContain("dateRange.start");
    expect(view).toContain("dateRange.end");
    expect(view).toMatch(/<mark/);
  });
});
