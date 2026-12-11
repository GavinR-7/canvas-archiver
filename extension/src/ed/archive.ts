import { parseLinkHeader } from "@/src/canvas/link-header";
import { assertCanvasOrigin } from "@/src/canvas/url-guard";
import { ED_API_ORIGIN } from "@/src/config/ed";
import { hasApiError } from "@/src/lib/source-read";

type Row = Record<string, unknown>;
type Issue = "course-not-listed" | "session-unavailable" | "rate-limited" | "response-unreadable"
  | "pagination-incomplete" | "archive-limit" | "visibility-unknown" | "thread-unreadable";

interface Reply {
  id: number;
  kind: "answer" | "comment";
  text: string;
  endorsed: boolean;
  createdAt: string | null;
  replies: Reply[];
}

interface Thread {
  id: number;
  number: number;
  type: string;
  title: string;
  text: string;
  url: string;
  createdAt: string | null;
  replies: Reply[];
}

export interface EdArchive {
  source: "ed-discussion";
  courseId: number;
  collectedAt: string;
  status: "complete" | "partial";
  issues: Issue[];
  threads: Thread[];
}

const PAGE_SIZE = 30;
const PAGE_LIMIT = 10;
const RESPONSE_LIMIT = 2_000_000;
const ARCHIVE_LIMIT = 10_000_000;
const row = (value: unknown): value is Row => value !== null && typeof value === "object" && !Array.isArray(value);
const id = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const date = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value))
  ? new Date(value).toISOString() : null;
const rows = (value: unknown): Row[] | null => Array.isArray(value) && value.every(row) ? value : null;

class ReadFailure extends Error {
  constructor(readonly issue: Issue) { super(issue); }
}

async function boundedJson(response: Response): Promise<unknown> {
  if (Number(response.headers.get("content-length")) > RESPONSE_LIMIT) throw new ReadFailure("archive-limit");
  if (!response.body) throw new ReadFailure("response-unreadable");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return JSON.parse(text + decoder.decode()) as unknown;
      bytes += chunk.value.byteLength;
      if (bytes > RESPONSE_LIMIT) throw new ReadFailure("archive-limit");
      text += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function get(path: string, fetcher: typeof fetch, signal: AbortSignal) {
  const url = assertCanvasOrigin(ED_API_ORIGIN + path, ED_API_ORIGIN);
  const response = await fetcher(url, {
    method: "GET", credentials: "include", redirect: "error", cache: "no-store",
    headers: { Accept: "application/json" }, signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
  });
  if (response.status === 401 || response.status === 403) throw new ReadFailure("session-unavailable");
  if (response.status === 429) throw new ReadFailure("rate-limited");
  if (!response.ok) throw new ReadFailure("response-unreadable");
  const raw = await boundedJson(response);
  if (!row(raw) || hasApiError(raw)) throw new ReadFailure("response-unreadable");
  return { raw, nextLink: Boolean(parseLinkHeader(response.headers.get("link")).next) };
}

// Ed content is XML-like. Export inert text, retaining code/equation text and dropping
// embedded media and link attributes. Never use the source string as HTML.
const entities: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'", nbsp: " " };

function contentText(markup: string) {
  return markup.replace(/<(script|style|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<mention\b[^>]*>[\s\S]*?<\/mention>/gi, "[mention omitted]")
    .replace(/<\/(?:p|paragraph|heading|li|list-item|pre|snippet|math)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(lt|gt|amp|quot|apos|nbsp);/g, (original, entity: string) => entities[entity] ?? original)
    .replace(/\n{3,}/g, "\n\n").trim();
}

function visibility(item: Row, issues: Set<Issue>) {
  if (item["is_private"] === true || item["deleted_at"] ||
    (typeof item["approved_status"] === "string" && item["approved_status"] !== "approved")) return false;
  if (item["is_private"] === false) return true;
  issues.add("visibility-unknown");
  return false;
}

function doc(item: Row) {
  const markup = item["content"] ?? item["document"];
  return typeof markup === "string" ? contentText(markup) : null;
}

function parseThread(value: unknown, courseId: number, listed: Row, issues: Set<Issue>): Thread | null {
  if (!row(value) || value["id"] !== listed["id"] || value["number"] !== listed["number"] || value["course_id"] !== courseId ||
    !id(value["id"]) || !id(value["number"]) || typeof value["title"] !== "string" || typeof value["type"] !== "string") {
    throw new ReadFailure("thread-unreadable");
  }
  if (!visibility(value, issues)) return null;
  const text = doc(value);
  if (text === null) throw new ReadFailure("thread-unreadable");
  const ids = new Set<number>();
  const replies = (items: unknown, kind: Reply["kind"], depth: number): Reply[] => {
    const valid = rows(items);
    if (!valid) {
      issues.add("thread-unreadable");
      return [];
    }
    if (depth > 12 && valid.length) {
      issues.add("archive-limit");
      return [];
    }
    const replies: Reply[] = [];
    for (const item of valid) {
      if (!visibility(item, issues)) continue;
      const replyId = item["id"];
      const replyText = doc(item);
      if (!id(replyId) || ids.has(replyId) || item["course_id"] !== courseId ||
        item["thread_id"] !== value["id"] || replyText === null) {
        issues.add("thread-unreadable");
        continue;
      }
      if (ids.size >= 200) {
        issues.add("archive-limit");
        break;
      }
      ids.add(replyId);
      replies.push({
        id: replyId, kind, text: replyText, endorsed: item["is_endorsed"] === true,
        createdAt: date(item["created_at"]), replies: repliesFrom(item["comments"], depth),
      });
    }
    return replies;
  };
  const repliesFrom = (items: unknown, depth: number) => replies(items, "comment", depth + 1);
  return {
    id: value["id"], number: value["number"], type: value["type"], title: value["title"], text,
    url: "https://edstem.org/us/courses/" + courseId + "/discussion/" + value["number"],
    createdAt: date(value["created_at"]),
    replies: [...replies(value["answers"], "answer", 0), ...replies(value["comments"], "comment", 0)],
  };
}

/** Explicit user-selected course only. This is never scheduled or called by the deadline reader. */
export async function collectEdArchive(courseId: number, { fetcher = fetch, now = () => new Date() } = {}): Promise<EdArchive> {
  const issues = new Set<Issue>();
  const threads: Thread[] = [];
  const collectedAt = now().toISOString();
  const timeout = AbortSignal.timeout(120_000);
  let totalBytes = 0;
  const seen = new Set<number>();
  const issueFor = (error: unknown): Issue => error instanceof ReadFailure ? error.issue : "response-unreadable";
  try {
    if (!id(courseId)) throw new ReadFailure("course-not-listed");
    const account = await get("/api/user", fetcher, timeout);
    const courses = rows(account.raw["courses"]);
    if (!courses || account.nextLink) throw new ReadFailure("response-unreadable");
    if (!courses.some((entry) => row(entry["course"]) && entry["course"]["id"] === courseId)) {
      throw new ReadFailure("course-not-listed");
    }

    const listPath = "/api/courses/" + courseId + "/threads";
    let offset = 0;
    for (let page = 0; page < PAGE_LIMIT; page++) {
      const { raw, nextLink } = await get(listPath + "?sort=new&limit=" + PAGE_SIZE + "&offset=" + offset, fetcher, timeout);
      const items = rows(raw["threads"]);
      if (!items || items.length > PAGE_SIZE || (Object.hasOwn(raw, "has_more") && typeof raw["has_more"] !== "boolean")) {
        throw new ReadFailure("pagination-incomplete");
      }
      for (const item of items) {
        const threadId = item["id"];
        if (!id(threadId) || !id(item["number"]) || item["course_id"] !== courseId) {
          issues.add("thread-unreadable");
          continue;
        }
        if (seen.has(threadId)) throw new ReadFailure("pagination-incomplete");
        seen.add(threadId);
        if (!visibility(item, issues)) continue;
        try {
          const detail = await get(listPath + "/" + item["number"], fetcher, timeout);
          if (detail.nextLink) issues.add("thread-unreadable");
          const thread = parseThread(detail.raw["thread"], courseId, item, issues);
          if (!thread) continue;
          totalBytes += new TextEncoder().encode(JSON.stringify(thread)).byteLength;
          if (totalBytes > ARCHIVE_LIMIT) throw new ReadFailure("archive-limit");
          threads.push(thread);
        } catch (error) {
          const issue = issueFor(error);
          if (issue === "session-unavailable" || issue === "rate-limited" || issue === "archive-limit" || timeout.aborted) throw error;
          issues.add("thread-unreadable");
        }
      }
      if (nextLink || ["next", "next_page", "nextPage", "pagination"].some((key) => raw[key] != null && raw[key] !== false)) {
        throw new ReadFailure("pagination-incomplete");
      }
      const expectedTotal = raw["total"] ?? raw["total_count"] ?? raw["totalCount"];
      if (expectedTotal !== undefined && (typeof expectedTotal !== "number" || !Number.isSafeInteger(expectedTotal) ||
        expectedTotal < seen.size)) throw new ReadFailure("pagination-incomplete");
      const more = raw["has_more"] === true || items.length === PAGE_SIZE ||
        (typeof expectedTotal === "number" && expectedTotal > seen.size);
      if (!more) break;
      if (!items.length || page + 1 === PAGE_LIMIT) throw new ReadFailure("pagination-incomplete");
      offset += items.length;
    }
  } catch (error) {
    issues.add(issueFor(error));
  }
  return { source: "ed-discussion", courseId, collectedAt, threads, issues: [...issues],
    status: issues.size ? "partial" : "complete" };
}
