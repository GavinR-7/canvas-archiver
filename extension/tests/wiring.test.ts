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
 * assignments, so "hidden" means two different things in two places. Both task
 * surfaces have to consult `isCourseHidden`.
 */
describe("hidden courses are hidden everywhere", () => {
  const TASK_SURFACES = [
    join(ENTRYPOINTS, "app", "App.tsx"),
    join(ENTRYPOINTS, "sidepanel", "App.tsx"),
  ];

  it.each(TASK_SURFACES.map((p) => [p.split("/").slice(-2).join("/"), p]))(
    "%s filters tasks through isCourseHidden",
    (_label, path) => {
      const source = readFileSync(path, "utf8");
      expect(
        source.includes("isCourseHidden"),
        `${path} renders tasks but never consults isCourseHidden, so a hidden ` +
          `course would still show its assignments here.`,
      ).toBe(true);
    },
  );

  it("does not pass the unfiltered task list straight to a view", () => {
    const source = readFileSync(join(ENTRYPOINTS, "app", "App.tsx"), "utf8");
    expect(source).not.toMatch(/tasks=\{snapshot\.tasks\}/);
  });
});
