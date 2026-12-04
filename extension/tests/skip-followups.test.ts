// T-2165 follow-ups to T-2138: (1) files fetched by id route a 403/404 through the skip note, (2) a whole failed refresh
// is not worded as "Partial results", (3) a 404 is "not found", never a denial.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchMissingFiles } from "@/src/files/api";
import { describeSkips, takeSkips } from "@/src/canvas/skips";
import { ErrorBanner, PartialSourceNote } from "@/src/ui/components";

const headers = { "Content-Type": "application/json", "X-Rate-Limit-Remaining": "700" };
const denied = () => new Response(JSON.stringify({ status: "unauthorized", errors: [{ message: "user not authorized to perform that action" }] }), { status: 403, headers });
const missing = () => new Response(JSON.stringify({ errors: [{ message: "The specified resource does not exist." }] }), { status: 404, headers });
const strip = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'");

beforeEach(() => { takeSkips(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("(1) fetchMissingFiles records refusals", () => {
  it("a 403 on a file id is unresolved AND appears as one skip for that course", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => denied()));
    const read = await fetchMissingFiles(12, [101, 102]);
    expect(read.files).toEqual([]);
    expect(read.unresolved).toEqual([101, 102]);
    // Two ids, two paths each, but one note: attributed to the course, not to "Canvas".
    expect(takeSkips()).toEqual([{ status: 403, courseId: 12, resource: "files" }]);
  });

  it("a 404 on a file id is recorded as a 404", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => missing()));
    const read = await fetchMissingFiles(12, [101]);
    expect(read.unresolved).toEqual([101]);
    expect(takeSkips()).toEqual([{ status: 404, courseId: 12, resource: "files" }]);
  });

  it("a file that resolves on the second path records nothing", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      url.includes("/courses/12/files/") ? denied()
        : new Response(JSON.stringify({ id: 101, display_name: "a.pdf", filename: "a.pdf", url: "https://canvas.cornell.edu/files/101/download", size: 1, "content-type": "application/pdf", folder_id: 1 }), { status: 200, headers })));
    const read = await fetchMissingFiles(12, [101]);
    expect(read.unresolved).toEqual([]);
    expect(takeSkips()).toEqual([]);
  });

  it("a session expiry is still fatal, not a skip", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 401, headers })));
    await expect(fetchMissingFiles(12, [101])).rejects.toThrow();
    expect(takeSkips()).toEqual([]);
  });
});

describe("(2) ErrorBanner heading", () => {
  const error = { kind: "network" as const, message: "Could not reach Canvas." };

  it("a whole failed Canvas refresh is not called partial", () => {
    const text = strip(renderToStaticMarkup(createElement(ErrorBanner, { error, canvasOrigin: "https://canvas.cornell.edu" })));
    expect(text).toContain("Couldn't refresh Canvas");
    expect(text).not.toContain("Partial results");
  });

  it("a failed side source while the rest is current is partial", () => {
    const text = strip(renderToStaticMarkup(createElement(ErrorBanner, { error, canvasOrigin: "https://www.gradescope.com", service: "Gradescope", partial: true })));
    expect(text).toContain("Partial results: couldn't read Gradescope");
  });
});

describe("(3) a 404 is not a denial", () => {
  it("describeSkips words each status separately", () => {
    const [note] = describeSkips(
      [{ status: 403, courseId: 12, resource: "files" }, { status: 404, courseId: 12, resource: "pages" }],
      [{ id: 12, name: "Signals", courseCode: "ECE 3030" }],
    );
    expect(note).toBe("ECE 3030: files (access denied); pages (not found)");
  });

  it("a note with only a 404 never says denied, refused or did not let", () => {
    const line = describeSkips([{ status: 404, courseId: 12, resource: "pages" }], [])[0] ?? "";
    const text = strip(renderToStaticMarkup(createElement(PartialSourceNote, { skipped: [line] })));
    expect(line).toContain("(not found)");
    expect(line).not.toMatch(/denied|refused/i);
    expect(text).not.toMatch(/did not let/i);
  });
});
