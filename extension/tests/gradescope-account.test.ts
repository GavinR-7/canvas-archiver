import { afterEach, expect, it, vi } from "vitest";
import { fetchGradescopeFiles, fetchGradescopeTasks } from "@/src/gradescope/api";
import { recognizedCourses } from "@/src/gradescope/parse";

// Structure observed in the account UI. All values in this fixture are synthetic.
const account = '<div id="account-show">' +
  '<div class="courseList"><h2 class="courseList--term">Fall 2026</h2>' +
  '<div class="courseList--coursesForTerm"><a class="courseBox" href="/courses/31415">' +
  '<h3 class="courseBox--shortname">DEMO 1010</h3><div class="courseBox--name">Example Course</div></a></div></div>' +
  '<div class="courseList courseList--inactiveCourses"><h2 class="courseList--term">Spring 2026</h2>' +
  '<div class="courseList--coursesForTerm"><a class="courseBox" href="/courses/27182">' +
  '<h3 class="courseBox--shortname">DEMO 1020</h3><div class="courseBox--name">Another Example</div></a></div></div></div>';
const now = new Date("2026-10-25T12:00:00Z");

afterEach(() => vi.unstubAllGlobals());

it("uses the account heading tags as terms for both sources", async () => {
  const fetch = vi.fn(async (url: string) => new Response(new URL(url).pathname === "/account"
    ? account : '<table id="assignments-student-table"><tbody></tbody></table>'));
  vi.stubGlobal("fetch", fetch);
  const courses = recognizedCourses(account);
  expect(courses.map(({ id, termCode }) => [id, termCode])).toEqual([[31415, "FA26"], [27182, "SP26"]]);
  await expect(fetchGradescopeTasks(7, now)).resolves.toMatchObject({ complete: true, error: null });
  await expect(fetchGradescopeFiles(now)).resolves.toMatchObject({ courses: [{ course: { id: 31415 } }], errors: [] });
  expect(fetch.mock.calls.map(([url]) => new URL(url).pathname)).toEqual(["/account", "/courses/31415", "/account", "/courses/31415"]);
});

it("reports changed markup to the file archive instead of treating it as empty", async () => {
  const fetch = vi.fn(async () => new Response('<div class="courseList"><a href="/courses/31415">Changed card</a></div>'));
  vi.stubGlobal("fetch", fetch);
  const result = await fetchGradescopeFiles(now);
  expect(result.courses).toEqual([]);
  expect(result.errors).toEqual(["Gradescope returned an unrecognized course list."]);
  expect(fetch).toHaveBeenCalledTimes(1);
});
