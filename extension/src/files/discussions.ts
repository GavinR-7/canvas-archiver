import { getAll } from "@/src/canvas/client";
import { SessionExpiredError } from "@/src/canvas/errors";
import { CredentialScopeError } from "@/src/canvas/url-guard";
import { DEFAULT_CANVAS_ORIGIN } from "@/src/config/canvas";
import { hasApiError } from "@/src/lib/source-read";
import { attachmentIds, imageOnlyIds } from "./attachments";
import type { CanvasDocument } from "./plan";

type Raw = Record<string, unknown>;
type Row = Raw & { id: number };
type RowRead = { rows: Row[]; complete: boolean };

const isRecord = (value: unknown): value is Raw => !!value && typeof value === "object" && !Array.isArray(value);
const validId = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const text = (value: unknown) => typeof value === "string" ? value : null;

function checkedRows(raw: unknown[]): RowRead {
  const rows = raw.filter((value): value is Row => isRecord(value) && validId(value["id"]) && !hasApiError(value));
  return { rows, complete: rows.length === raw.length };
}

/** Keep other archive sources available while showing a failed discussion read. */
export async function readDiscussionRows(path: string): Promise<RowRead> {
  try {
    return checkedRows(await getAll<unknown>(path));
  } catch (error) {
    if (error instanceof SessionExpiredError || error instanceof CredentialScopeError) throw error;
    return { rows: [], complete: false };
  }
}

function attachmentFileId(value: unknown): number | null {
  if (!isRecord(value)) return null;
  if (validId(value["id"])) return value["id"];
  const rawUrl = text(value["url"]);
  if (!rawUrl) return null;
  try {
    const url = new URL(rawUrl, DEFAULT_CANVAS_ORIGIN);
    if (url.origin !== DEFAULT_CANVAS_ORIGIN) return null;
    const id = Number(/\/files\/(\d+)(?:\/|$)/.exec(url.pathname)?.[1]);
    return validId(id) ? id : null;
  } catch {
    return null;
  }
}

export async function fetchDiscussionEntries(courseId: number, topic: CanvasDocument): Promise<{
  documents: CanvasDocument[];
  complete: boolean;
}> {
  const topicPath = "/courses/" + courseId + "/discussion_topics/" + topic.key;
  const entriesPath = topicPath + "/entries";
  const entries = await readDiscussionRows(entriesPath);
  const documents = new Map<number, CanvasDocument>();
  let complete = entries.complete;

  const add = (row: Row, parentId?: number) => {
    const id = row.id;
    if (row["deleted"] === true) {
      documents.delete(id);
      return;
    }
    const message = text(row["message"]);
    if (message === null) complete = false;
    const legacy = Array.isArray(row["attachments"]) ? row["attachments"] : [];
    const explicit = row["attachment"] == null ? legacy : [...legacy, row["attachment"]];
    const ids = new Set(explicit.map(attachmentFileId));
    if (ids.delete(null)) complete = false;
    if (message === null && !ids.size) return;
    const html = (message ?? "") + [...ids].map((fileId) =>
      '<p><a href="' + DEFAULT_CANVAS_ORIGIN + '/courses/' + courseId + '/files/' + fileId + '">Attachment ' + fileId + '</a></p>').join("");
    const label = parentId === undefined ? "Entry " + id : "Reply " + id + " to entry " + parentId;
    documents.set(id, {
      kind: "discussion",
      key: topic.key + "-entry-" + id,
      title: label + " – " + topic.title,
      html,
      modifiedAt: text(row["updated_at"]) ?? text(row["created_at"]),
      htmlUrl: topic.htmlUrl ?? DEFAULT_CANVAS_ORIGIN + topicPath,
      attachmentIds: attachmentIds(null, html),
      imageOnlyIds: imageOnlyIds(null, html),
    });
  };

  for (const entry of entries.rows) {
    const id = entry.id;
    add(entry);
    const recent = entry["recent_replies"];
    const hasMore = entry["has_more_replies"];
    const preview = Array.isArray(recent) ? checkedRows(recent) : { rows: [], complete: recent == null };
    if (!preview.complete || (hasMore !== undefined && typeof hasMore !== "boolean")) complete = false;
    if (hasMore === true || (hasMore !== false && preview.rows.length >= 10)) {
      const replies = await readDiscussionRows(entriesPath + "/" + id + "/replies");
      if (!replies.complete) {
        complete = false;
        for (const row of preview.rows) add(row, id);
      }
      for (const row of replies.rows) add(row, id);
    } else {
      for (const row of preview.rows) add(row, id);
    }
  }
  return { documents: [...documents.values()], complete };
}
