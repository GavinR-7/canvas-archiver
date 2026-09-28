/**
 * Courses — the tree, search, and bulk download.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { searchMaterials } from "@/src/canvas/search";
import { formatBytes } from "@/src/lib/format";
import { formatDay } from "@/src/lib/time";
import type { Course } from "@/src/types/canvas";
import type { Snapshot } from "@/src/lib/messages";
import { CourseBlock, courseColor, type TreeCallbacks } from "../CoursesTree";
import {
  CloseIcon, CollapseIcon, DownloadIcon, ExpandIcon, EyeIcon, ModuleItemIcon, SearchIcon,
} from "../icons";
import { Button, CourseDot, EmptyState, OpenInCanvas, SectionLabel } from "../primitives";
import type { useCourseGroups } from "../useCourseGroups";
import type { useDownloadJob } from "../useSnapshot";
import type { DownloadRecordState } from "../useDownloadRecord";

/**
 * Progress panel.
 *
 * The destination is shown rather than left to be discovered. Files land in a
 * folder the user did not choose, and finding out where afterwards is worse
 * than being told up front.
 */
/** Seconds a clean finish stays on screen before it collapses itself. */
const AUTO_DISMISS_MS = 4000;

function DownloadPanel({
  job, onCancel, onDismiss,
}: {
  job: NonNullable<ReturnType<typeof useDownloadJob>["job"]>;
  onCancel: () => void;
  onDismiss: () => void;
}) {
  const pct = job.total === 0 ? 0 : Math.round((job.completed / job.total) * 100);
  const running = job.state === "running";
  const hasFailures = job.failures.length > 0;

  /**
   * Auto-collapse a clean finish, but never one with failures.
   *
   * A panel that vanished on a timer would take the list of what did *not*
   * download with it — the one part of the report worth reading. Failures stay
   * until dismissed by hand.
   */
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;

  useEffect(() => {
    if (running || hasFailures || job.state === "cancelled") return;
    const timer = setTimeout(() => dismissRef.current(), AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [running, hasFailures, job.state, job.id]);

  return (
    <div className="mt-3 rounded-lg border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-900/60">
      <div className="flex items-center gap-2 text-xs">
        <DownloadIcon className="size-4 text-indigo-500" />
        <span className="font-medium">
          {running ? "Downloading" : job.state === "cancelled" ? "Cancelled" : "Finished"}
          {" — "}{job.label}
        </span>
        <span className="ml-auto tabular-nums text-zinc-500">
          {job.completed} of {job.total}
          {/*
            Skipped files are reported, never silent. A course download that
            finishes instantly having written nothing looks broken unless it says
            why — "24 already downloaded" is the difference between a no-op and a
            bug.
          */}
          {job.skipped > 0 && ` · ${job.skipped} already downloaded`}
        </span>
        {running && <Button variant="ghost" onClick={onCancel}>Cancel</Button>}
        <Button variant="ghost" onClick={onDismiss} title="Dismiss">
          <CloseIcon className="size-[14px]" />
        </Button>
      </div>

      <div className="mt-2 h-1 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
        <div className="h-full rounded-full bg-indigo-500 transition-[width]" style={{ width: `${pct}%` }} />
      </div>

      {hasFailures && (
        <ul className="mt-2 space-y-0.5">
          {job.failures.slice(0, 4).map((failure) => (
            <li key={failure.name} className="text-[11px] text-red-600 dark:text-red-400">
              {failure.name} — {failure.reason}
            </li>
          ))}
          {job.failures.length > 4 && (
            <li className="text-[11px] text-zinc-500">
              …and {job.failures.length - 4} more
            </li>
          )}
        </ul>
      )}

      {job.destination && (
        <p className="mt-2 font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
          {job.destination}
        </p>
      )}
      {hasFailures && !running && (
        <p className="mt-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
          This stays until you dismiss it, so the failures do not scroll away.
        </p>
      )}
    </div>
  );
}

export function CoursesView({
  snapshot, groups, downloads, record, isNew,
}: {
  snapshot: Snapshot;
  groups: ReturnType<typeof useCourseGroups>;
  downloads: ReturnType<typeof useDownloadJob>;
  record: DownloadRecordState;
  isNew: (at: string | null) => boolean;
}) {
  const [query, setQuery] = useState("");
  /** Null means each course keeps its own state; true/false forces all. */
  const [expandAll, setExpandAll] = useState<boolean | null>(null);
  const [dragId, setDragId] = useState<number | null>(null);
  const [overId, setOverId] = useState<number | null>(null);

  /** Commit a reordering expressed as "move this course to this index". */
  const move = (courseId: number, toIndex: number) => {
    const ids = groups.visible.map((course) => course.id);
    const from = ids.indexOf(courseId);
    if (from === -1) return;
    const clamped = Math.max(0, Math.min(ids.length - 1, toIndex));
    if (clamped === from) return;
    ids.splice(clamped, 0, ...ids.splice(from, 1));
    groups.reorder(ids);
  };

  const results = useMemo(
    () => searchMaterials(groups.current, snapshot.content, query),
    [groups.current, snapshot.content, query],
  );

  const termOf = (course: Course) => course.term.code;

  const callbacks: TreeCallbacks = {
    busy: downloads.busy,
    isNew,
    downloadedPath: record.pathFor,
    // One callback for every download. The term and course are the only parts the
    // view supplies; the folder below them travels with each item.
    onDownload: (items, course, label, force) =>
      downloads.start({
        type: "START_DOWNLOAD",
        label,
        term: termOf(course),
        course: course.courseCode || course.name,
        items,
        force,
      }),
  };

  const searching = query.trim().length >= 2;

  return (
    <>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-zinc-400" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search all materials in current courses…"
            className="h-8 w-full rounded-md border border-zinc-300 bg-white pl-8 pr-2 text-xs outline-none placeholder:text-zinc-400 focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-900"
          />
        </div>
        <Button variant="ghost" onClick={() => setExpandAll(true)}>
          <ExpandIcon className="size-[14px]" /> Expand all
        </Button>
        <Button variant="ghost" onClick={() => setExpandAll(false)}>
          <CollapseIcon className="size-[14px]" /> Collapse all
        </Button>
      </div>

      {downloads.job && (
        <DownloadPanel
          job={downloads.job}
          onCancel={downloads.cancel}
          onDismiss={downloads.dismiss}
        />
      )}

      {searching ? (
        <div className="mt-4">
          <SectionLabel right={<span className="text-[11px] text-zinc-400">{results.length}</span>}>
            Results for “{query.trim()}”
          </SectionLabel>

          {results.length === 0 ? (
            <EmptyState>Nothing matches. Only current-term courses are searched.</EmptyState>
          ) : (
            <ul className="overflow-hidden rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
              {results.map((hit) => (
                <li key={hit.key}
                    className="group flex items-center gap-2.5 border-b border-zinc-200 px-3 py-2 last:border-0 dark:border-zinc-800">
                  <span className="text-zinc-400"><ModuleItemIcon type={hit.kind} className="size-[15px]" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium">{hit.title}</p>
                    <p className="flex items-center gap-1.5 truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                      <CourseDot color={courseColor(hit.courseId)} />
                      {hit.courseCode} · {hit.context}
                    </p>
                  </div>
                  {hit.postedAt && (
                    <span className="hidden shrink-0 text-[11px] tabular-nums text-zinc-400 sm:inline">
                      {formatDay(hit.postedAt)}
                    </span>
                  )}
                  {hit.size !== null && (
                    <span className="w-16 shrink-0 text-right text-[11px] tabular-nums text-zinc-400">
                      {formatBytes(hit.size)}
                    </span>
                  )}
                  <OpenInCanvas href={hit.htmlUrl} label={hit.fileId ? "Preview" : "Open"} />
                  {hit.fileId !== null && (
                    <Button
                      variant="ghost"
                      disabled={downloads.busy}
                      title={`Download ${hit.title}`}
                      onClick={() => {
                        const course = groups.current.find((c) => c.id === hit.courseId);
                        if (course) {
                          callbacks.onDownload(
                            [{
                              fileId: hit.fileId as number,
                              title: hit.title,
                              // A hit downloaded from search results keeps the
                              // context it was found in, so it lands where it
                              // would have from the tree.
                              folder: hit.context.split(" · ").slice(0, 2),
                              updatedAt: hit.postedAt,
                            }],
                            course,
                            hit.title,
                          );
                        }
                      }}
                    >
                      <DownloadIcon className="size-[14px]" />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="mt-4 space-y-2">
          {groups.visible.length === 0 ? (
            <EmptyState>No courses found.</EmptyState>
          ) : (
            groups.visible.map((course, index) => (
              <CourseBlock
                key={course.id}
                course={course}
                content={snapshot.content[String(course.id)]}
                callbacks={callbacks}
                expandedAll={expandAll}
                chrome={{
                  onHide: () => groups.setCourseHidden(course.id, true),
                  drag: {
                    isDragging: dragId === course.id,
                    isTarget: overId === course.id && dragId !== course.id,
                    position: `Position ${index + 1} of ${groups.visible.length}`,
                    onDragStart: () => setDragId(course.id),
                    onDragOver: (event) => {
                      // Without preventDefault the drop never fires.
                      event.preventDefault();
                      setOverId(course.id);
                    },
                    onDrop: () => {
                      if (dragId !== null) move(dragId, index);
                      setDragId(null);
                      setOverId(null);
                    },
                    onDragEnd: () => {
                      setDragId(null);
                      setOverId(null);
                    },
                    onMove: (direction) => move(course.id, index + direction),
                  },
                }}
              />
            ))
          )}

          {groups.hasCustomOrder && (
            <button
              type="button"
              onClick={groups.resetOrder}
              className="w-full rounded-md px-2 py-2 text-left text-xs text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            >
              Reset to Canvas order
            </button>
          )}

          {groups.hidden.length > 0 && (
            <section className="mt-5">
              <SectionLabel
                right={<span className="text-[11px] text-zinc-400">{groups.hidden.length}</span>}
              >
                Hidden courses
              </SectionLabel>
              <p className="mb-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                Hidden here and in Today and the side panel. Still in Canvas — this
                only changes your own view.
              </p>
              <ul className="overflow-hidden rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
                {groups.hidden.map((course) => (
                  <li key={course.id}
                      className="flex items-center gap-2.5 border-b border-zinc-200 px-3 py-2 last:border-0 dark:border-zinc-800">
                    <CourseDot color={courseColor(course.id)} />
                    <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-zinc-500 dark:text-zinc-400">
                      {course.name}
                    </span>
                    {course.courseCode && (
                      <span className="shrink-0 text-[11px] text-zinc-400">{course.courseCode}</span>
                    )}
                    <Button variant="ghost" onClick={() => groups.setCourseHidden(course.id, false)}>
                      <EyeIcon className="size-[14px]" /> Restore
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {groups.other.length > 0 && (
            <button
              type="button"
              onClick={() => groups.setShowOther(!groups.showOther)}
              className="w-full rounded-md px-2 py-2 text-left text-xs text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            >
              {groups.showOther
                ? `Hide ${groups.other.length} from past terms`
                : `Show ${groups.other.length} from past terms`}
            </button>
          )}
        </div>
      )}
    </>
  );
}
