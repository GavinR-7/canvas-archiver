import { afterEach, expect, it, vi } from "vitest";
import { fetchCourseSources } from "@/src/files/api";
import { planCourse } from "@/src/files/plan";

const origin = "https://canvas.cornell.edu";
const topics = "/api/v1/courses/42/discussion_topics";
const entries = topics + "/12/entries";
const replies = entries + "/20/replies";
const course = { id: 42, name: "Example Course", courseCode: "DEMO 1010" };
type FixtureResponse = { body: unknown; status?: number; next?: string };

function mockCanvas(routes: Record<string, FixtureResponse>) {
  const requested: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init: RequestInit) => {
    const url = new URL(input);
    expect(url.origin).toBe(origin);
    expect(init.method).toBe("GET");
    const path = url.pathname + (url.searchParams.has("page") ? "?page=" + url.searchParams.get("page") : "");
    requested.push(path);
    const result = routes[path] ?? { body: path.endsWith("/42") ? {} : [] };
    const headers = new Headers({ "Content-Type": "application/json", "X-Rate-Limit-Remaining": "700" });
    if (result.next) headers.set("Link", '<' + origin + result.next + '>; rel="next"');
    return new Response(JSON.stringify(result.body), { status: result.status ?? 200, headers });
  }));
  return requested;
}

afterEach(() => vi.unstubAllGlobals());

it("adds paginated discussion entries, deduplicated replies and attachment links to the manual archive", async () => {
  const requested = mockCanvas({
    [topics]: { body: [{ id: 12, title: "Example discussion", message: "<p>Original topic</p>" }] },
    [entries]: { body: [{ id: 20, message: "<p>First entry</p>", has_more_replies: true,
      recent_replies: [{ id: 21, message: "Inline reply" }] }], next: entries + "?page=2" },
    [entries + "?page=2"]: { body: [{ id: 25, message: "Second entry" }] },
    [replies]: { body: [{ id: 21, message: "Inline reply" }], next: replies + "?page=2" },
    [replies + "?page=2"]: { body: [{ id: 22, message: "An older reply", attachment: {
      url: origin + "/files/91/download?verifier=SYNTHETIC", "display_name": "Example.pdf",
    } }, { id: 23, deleted: true, message: "Deleted body" }] },
    ["/api/v1/courses/42/files/91"]: { body: { id: 91, display_name: "Example.pdf", url: origin + "/files/91/download" } },
  });
  const sources = await fetchCourseSources(course.id, { includeDiscussionEntries: true });
  const plan = planCourse(course, sources);
  expect(plan.items.map(({ source }) => source)).toEqual(expect.arrayContaining([
    "canvas:discussion/12", "canvas:discussion/12-entry-20", "canvas:discussion/12-entry-25",
    "canvas:discussion/12-entry-21", "canvas:discussion/12-entry-22", "canvas:file/91",
  ]));
  expect(plan.items.filter(({ source }) => source === "canvas:discussion/12-entry-21")).toHaveLength(1);
  expect(plan.items.some(({ source }) => source.endsWith("-entry-23"))).toBe(false);
  const reply = plan.items.find(({ source }) => source.endsWith("-entry-22"))?.content;
  expect(reply).toContain("An older reply");
  expect(reply).toContain('href="Example.pdf"');
  expect(reply).not.toContain("SYNTHETIC");
  expect(plan.discussionWarnings ?? []).toEqual([]);
  expect(requested).toEqual(expect.arrayContaining([entries + "?page=2", replies + "?page=2"]));
});

it("keeps readable posts and preview replies after 403 and identifies partial topics", async () => {
  mockCanvas({
    [topics]: { body: [{ id: 12, title: "Example discussion", message: "Original topic" }, { id: 13, title: "Locked topic", message: "Title still visible" }] },
    [entries]: { body: [{ id: 20, message: "First entry", has_more_replies: true, recent_replies: [{ id: 21, message: "Visible preview" }] }] },
    [replies]: { status: 403, body: { message: "Permission required" } },
    [topics + "/13/entries"]: { status: 403, body: { message: "require_initial_post" } },
  });
  const plan = planCourse(course, await fetchCourseSources(course.id, { includeDiscussionEntries: true }));
  const bySource = new Map(plan.items.map((item) => [item.source, item.content]));
  expect(bySource.get("canvas:discussion/12-entry-21")).toContain("Visible preview");
  expect(bySource.get("canvas:discussion/13")).toContain("Title still visible");
  expect(plan.discussionWarnings).toEqual([
    "Some entries or replies could not be read for Example discussion.",
    "Some entries or replies could not be read for Locked topic.",
  ]);
});

it("reports an unavailable topic list while retaining the other archive sources", async () => {
  mockCanvas({ [topics]: { status: 403, body: { message: "Permission required" } },
    ["/api/v1/courses/42/assignments"]: { body: [{ id: 90, name: "Example assignment" }] } });
  const plan = planCourse(course, await fetchCourseSources(course.id, { includeDiscussionEntries: true }));
  expect(plan.discussionWarnings).toEqual(["The Canvas discussion topic list could not be read."]);
  expect(plan.items.map(({ source }) => source)).toContain("canvas:assignment/90");
});

it("does not expand discussions for callers outside the manual bulk preview", async () => {
  const requested = mockCanvas({ [topics]: { body: [{ id: 12, title: "Example discussion", message: "Topic" }] } });
  const result = await fetchCourseSources(course.id);
  expect(result.documents.map(({ key }) => key)).toContain("12");
  expect(requested).not.toContain(entries);
});
