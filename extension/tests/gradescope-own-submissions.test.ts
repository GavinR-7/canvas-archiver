import { expect, it, vi } from "vitest";
import { discoverOwnSubmissionDownloads } from "@/src/gradescope/own-submissions";

const origin = "https://www.gradescope.com";
const course = "/courses/42";
const submitted = course + "/assignments/17/submissions/1001";
const otherAssignment = course + "/assignments/18/submissions/1002";
const table = (...links: string[]) => '<table id="assignments-student-table"><tbody><tr><td>' +
  links.map((path) => '<a href="' + path + '">Assignment</a>').join("") + '</td></tr></tbody></table>';
const download = (path: string) => '<a href="' + path + '">Download Submission</a>';
const page = (path: string, html: string) => ({ url: origin + path, html });

it("finds a verified student download without fetching the ZIP or extracting grades", async () => {
  const read = vi.fn(async (path: string) => path === course ? page(path,
    table(submitted, submitted, course + "/assignments/17") +
    '<a href="' + otherAssignment + '">Outside student table</a>')
    : page(path, "<p>42 points</p>" + download(submitted + ".zip")));
  const manifest = await discoverOwnSubmissionDownloads(course, read);
  expect(manifest).toEqual({ downloadPaths: [submitted + ".zip"], inspected: 1, unavailable: 0, complete: true, stopReason: null });
  expect(read.mock.calls.map(([path]) => path)).toEqual([course, submitted]);
  expect(JSON.stringify(manifest)).not.toContain("points");
});

it("refuses foreign course links and mismatched downloads and redirects", async () => {
  const read = vi.fn(async (path: string) => path === course ? page(path,
    table(submitted, otherAssignment, "/courses/64/assignments/17/submissions/1001", "https://example.org" + submitted))
    : path === submitted ? page(path, download(otherAssignment + ".zip") + download("https://example.org" + submitted + ".zip"))
      : { url: "https://example.org" + path, html: download(otherAssignment + ".zip") });
  const result = await discoverOwnSubmissionDownloads(course, read);
  expect(result).toMatchObject({ downloadPaths: [], unavailable: 2, complete: false });
  expect(read.mock.calls.map(([path]) => path)).toEqual([course, submitted, otherAssignment]);
});

it("reports an unrecognized account response and never follows sign-in", async () => {
  const read = vi.fn(async () => ({ url: origin + "/login", html: table(submitted) }));
  await expect(discoverOwnSubmissionDownloads(course, read)).resolves.toMatchObject({ complete: false, inspected: 0, unavailable: 1 });
  expect(read).toHaveBeenCalledTimes(1);
  await expect(discoverOwnSubmissionDownloads("https://example.org" + course, read)).rejects.toThrow(/course path/);
  await expect(discoverOwnSubmissionDownloads(course + "\n", read)).rejects.toThrow(/course path/);
  expect(read).toHaveBeenCalledTimes(1);
});

it("stops before exceeding the detail limit", async () => {
  const read = vi.fn(async (path: string) => page(path, path === course ? table(submitted, otherAssignment) : download(path + ".zip")));
  await expect(discoverOwnSubmissionDownloads(course, read, { maxDetails: 1 })).resolves.toMatchObject({
    downloadPaths: [submitted + ".zip"], inspected: 1, complete: false, stopReason: "detail-limit",
  });
  expect(read).toHaveBeenCalledTimes(2);
});

it("returns on timeout when the page reader does not answer", async () => {
  const read = vi.fn(async () => new Promise<{ url: string; html: string }>(() => {}));
  // Keep the test event loop referenced while AbortSignal.timeout runs.
  const alarm = setTimeout(() => {}, 100);
  try {
    await expect(discoverOwnSubmissionDownloads(course, read, { timeoutMs: 10 })).resolves.toMatchObject({
      downloadPaths: [], complete: false, stopReason: "time-limit",
    });
    expect(read).toHaveBeenCalledTimes(1);
  } finally {
    clearTimeout(alarm);
  }
});

it("does not read a page when the caller has already cancelled", async () => {
  const read = vi.fn();
  const controller = new AbortController();
  controller.abort();
  await expect(discoverOwnSubmissionDownloads(course, read, { signal: controller.signal })).resolves.toMatchObject({
    downloadPaths: [], complete: false, stopReason: "cancelled",
  });
  expect(read).not.toHaveBeenCalled();
});
