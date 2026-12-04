import { describe, expect, it, vi } from "vitest";
import { collectEdArchive } from "@/src/ed/archive";

const summary = (id: number, number: number, extra = {}) => ({
  id, number, course_id: 7, is_private: false, type: "question", ...extra,
});
const detail = (identity = summary(18, 2), extra = {}) => ({
  thread: { ...identity, title: "Study question", content: "<document><paragraph>Formula &lt; x</paragraph><math>e^x</math></document>",
    answers: [], comments: [], ...extra },
  users: [{ name: "Unexported identity", id: 999 }],
});
const reply = (id: number, content: string, extra = {}) => ({
  id, is_private: false, thread_id: 18, course_id: 7, content, comments: [], ...extra,
});
const json = (data: unknown, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json", ...headers } });

function stub(read: (path: string, url: URL) => Response) {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const target = new URL(String(url));
    expect(target.origin).toBe("https://us.edstem.org");
    expect(init).toMatchObject({ method: "GET", credentials: "include", redirect: "error" });
    expect(new Headers(init?.headers).has("Authorization")).toBe(false);
    return target.pathname === "/api/user"
      ? json({ courses: [{ course: { id: 7, code: "FIX 100" } }], user: { email: "unexported@example.org" } })
      : read(target.pathname, target);
  });
}

describe("Ed manual archive collector", () => {
  it("paginates, preserves local citations, and captures nested class-visible answers without account metadata", async () => {
    const fetcher = stub((path, url) => {
      if (path.endsWith("/threads") && url.searchParams.get("offset") === "0") {
        return json({ threads: [summary(19, 3, { is_private: true }), summary(18, 2)], has_more: true });
      }
      if (path.endsWith("/threads") && url.searchParams.get("offset") === "2") {
        return json({ threads: [summary(17, 1)], has_more: false });
      }
      if (path.endsWith("/threads/2")) return json(detail(summary(18, 2), {
        answers: [
          reply(32, "<paragraph>Answer <link href='https://example.org/?secret=omit'>reading</link></paragraph>", {
            is_endorsed: true, comments: [
              reply(33, "<paragraph>Follow-up</paragraph>"),
              reply(34, "private reply", { is_private: true }),
            ],
          }),
        ],
      }));
      if (path.endsWith("/threads/1")) return json(detail(summary(17, 1)));
      throw new Error(path);
    });
    const result = await collectEdArchive(7, { fetcher, now: () => new Date("2026-12-04T20:00:00Z") });
    expect(result).toMatchObject({ source: "ed-discussion", status: "complete", courseId: 7,
      collectedAt: "2026-12-04T20:00:00.000Z" });
    expect(result.threads).toHaveLength(2);
    expect(result.threads[0]).toMatchObject({
      number: 2, url: "https://edstem.org/us/courses/7/discussion/2", text: "Formula < x\ne^x",
      replies: [{ id: 32, kind: "answer", text: "Answer reading", endorsed: true,
        replies: [{ id: 33, kind: "comment", text: "Follow-up" }] }],
    });
    expect(JSON.stringify(result)).not.toMatch(/private reply|Unexported|example.org|secret/);
  });

  it("does not enumerate threads for a course outside the user's memberships", async () => {
    const fetcher = stub(() => { throw new Error("unexpected thread request"); });
    const result = await collectEdArchive(8, { fetcher });
    expect(result).toMatchObject({ status: "partial", issues: ["course-not-listed"], threads: [] });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("refuses unsafe header continuation and keeps earlier valid course data", async () => {
    const fetcher = stub((path) => path.endsWith("/threads")
      ? json({ threads: [summary(18, 2)] }, { link: '<https://unrelated.example/page>; rel="next"' })
      : json(detail()));
    const result = await collectEdArchive(7, { fetcher });
    expect(result).toMatchObject({ status: "partial", issues: ["pagination-incomplete"] });
    expect(result.threads).toHaveLength(1);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("marks repeated offsets partial and does not fetch the same detail twice", async () => {
    const fetcher = stub((path) => path.endsWith("/threads")
      ? json({ threads: [summary(18, 2)], has_more: true }) : json(detail()));
    const result = await collectEdArchive(7, { fetcher });
    expect(result).toMatchObject({ status: "partial", issues: ["pagination-incomplete"] });
    expect(result.threads).toHaveLength(1);
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it("does not trust course identity in a detail or visibility in a reply", async () => {
    const fetcher = stub((path) => {
      if (path.endsWith("/threads")) return json({ threads: [summary(18, 2), summary(17, 1)] });
      if (path.endsWith("/threads/2")) return json(detail(summary(18, 2, { course_id: 9 })));
      return json(detail(summary(17, 1), { answers: [reply(34, "undocumented visibility", {
        is_private: undefined, thread_id: 17,
      })] }));
    });
    const result = await collectEdArchive(7, { fetcher });
    expect(result).toMatchObject({ status: "partial", issues: ["thread-unreadable", "visibility-unknown"] });
    expect(result.threads.map((t) => t.number)).toEqual([1]);
    expect(result.threads[0]?.replies).toEqual([]);
  });

  it("surfaces authentication expiry and rejects oversized response bodies", async () => {
    const expired = vi.fn<typeof fetch>().mockResolvedValue(new Response("", { status: 401 }));
    expect(await collectEdArchive(7, { fetcher: expired })).toMatchObject({ status: "partial", issues: ["session-unavailable"] });
    expect(await collectEdArchive(7, { fetcher: stub(() => new Response("x".repeat(2_100_000))) }))
      .toMatchObject({ status: "partial", issues: ["archive-limit"] });
  });
});
