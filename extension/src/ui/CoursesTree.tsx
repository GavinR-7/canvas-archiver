/**
 * The Courses tree.
 *
 * The contract: **mirror what the Canvas Modules page shows, exactly.** Module
 * names as the instructor typed them, rows in the instructor's order, SubHeaders
 * rendered as the groupings they visually are. No week-detection, no
 * re-bucketing, no tidying.
 *
 * That constraint is what makes two very different courses both render
 * correctly: one arranged by week with inline "Lecture Slides:" headings, and
 * one arranged by topic with modules called Course Notes, Texts, Discussions.
 * Any heuristic that suited the first would misrepresent the second.
 *
 * Courses with no modules fall back to the Files folder tree, and the header
 * says which shape is being shown rather than pretending they are the same.
 */

import { useMemo, useState } from "react";
import { filesInCourse, filesInModule, type DownloadableFile } from "@/src/canvas/search";
import { formatBytes } from "@/src/lib/format";
import { formatDay } from "@/src/lib/time";
import type {
  Course,
  CourseContent,
  CourseFile,
  CourseModule,
  FolderNode,
  ModuleItem,
} from "@/src/types/canvas";
import {
  CheckIcon,
  ChevronIcon,
  DownloadIcon,
  EyeOffIcon,
  FolderIcon,
  GripIcon,
  ModuleItemIcon,
} from "./icons";
import { Button, CourseDot, EmptyState, NewBadge, OpenInCanvas } from "./primitives";

/** Deterministic course colour, so a course keeps its dot between sessions. */
const PALETTE = ["#e5484d", "#3e63dd", "#30a46c", "#8e4ec6", "#f76b15", "#0d9488", "#c2185b"];
export function courseColor(courseId: number): string {
  return PALETTE[courseId % PALETTE.length]!;
}

export interface TreeCallbacks {
  /**
   * Download a set of files.
   *
   * One callback for one file or four hundred, because each item now carries its
   * own `folder`. The old pair of callbacks existed only because a job had a
   * single folder, which is exactly why a course download could not preserve
   * structure.
   */
  onDownload: (items: DownloadableFile[], course: Course, label: string, force?: boolean) => void;
  /** Whether something was added since the user last looked. */
  isNew: (at: string | null) => boolean;
  /** Where a file already is on disk, or `null` if it is not. */
  downloadedPath: (fileId: number) => string | null;
  busy: boolean;
}

/** Row action for a file: download it, or say it is already here. */
function FileActions({
  file,
  course,
  callbacks,
}: {
  file: DownloadableFile;
  course: Course;
  callbacks: TreeCallbacks;
}) {
  const existing = callbacks.downloadedPath(file.fileId);

  if (existing) {
    return (
      <Button
        variant="ghost"
        // The path is the useful part of "already downloaded" — it answers the
        // question the label provokes, which is "where?".
        title={`Already downloaded to ${existing}. Click to download it again.`}
        disabled={callbacks.busy}
        onClick={() => callbacks.onDownload([file], course, file.title, true)}
      >
        <CheckIcon className="size-[13px] text-emerald-600 dark:text-emerald-400" />
        <span className="hidden sm:inline">Downloaded</span>
      </Button>
    );
  }

  return (
    <Button
      variant="ghost"
      title={`Download ${file.title}`}
      disabled={callbacks.busy}
      onClick={() => callbacks.onDownload([file], course, file.title)}
    >
      <DownloadIcon className="size-[14px]" />
    </Button>
  );
}

// --------------------------------------------------------------------------
// Rows
// --------------------------------------------------------------------------

function ItemRow({
  item, course, folder, callbacks,
}: {
  item: ModuleItem;
  course: Course;
  /** Folder segments this row's files belong in: module, then any SubHeader. */
  folder: string[];
  callbacks: TreeCallbacks;
}) {
  const details = item.details;
  const posted = details?.createdAt ?? details?.updatedAt ?? null;
  const isFile = item.type === "File" && item.contentId !== null;
  const embedded = item.embeddedFiles ?? [];

  return (
    <>
    <li
      className="group flex items-center gap-2 rounded py-1 pr-1 hover:bg-zinc-100 dark:hover:bg-zinc-800/60"
      // Canvas's own indent level, 0–5. Rendered rather than flattened, because
      // an instructor who indents a row meant it to look subordinate.
      style={{ paddingLeft: `${8 + item.indent * 14}px` }}
    >
      <span className="text-zinc-400 dark:text-zinc-500">
        <ModuleItemIcon type={item.type} className="size-[15px]" />
      </span>

      {/* Item: the quietest level. Regular weight, secondary colour. */}
      <span className="min-w-0 flex-1 truncate text-[12.5px] text-zinc-700 dark:text-zinc-300">
        {item.title}
      </span>

      {callbacks.isNew(posted) && <NewBadge />}

      {details?.lockedForUser && (
        <span className="text-[11px] text-zinc-400" title={details.lockExplanation ?? "Locked"}>
          locked
        </span>
      )}

      {posted && (
        <span className="hidden shrink-0 text-[11px] tabular-nums text-zinc-400 sm:inline">
          {formatDay(posted)}
        </span>
      )}
      {details?.size != null && (
        <span className="w-16 shrink-0 text-right text-[11px] tabular-nums text-zinc-400">
          {formatBytes(details.size)}
        </span>
      )}

      {/*
        A count of files hiding inside the row. ECE 3250's pages each hold one or
        two PDFs, and without this the row looks like a page with nothing in it.
      */}
      {embedded.length > 0 && (
        <span className="shrink-0 text-[11px] text-zinc-400">
          {embedded.length} {embedded.length === 1 ? "file" : "files"}
        </span>
      )}

      <span className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        <OpenInCanvas href={item.htmlUrl} label={isFile ? "Preview" : "Open in Canvas"} />
        {isFile && (
          <FileActions
            file={{
              fileId: item.contentId as number,
              title: details?.displayName || item.title,
              folder,
              updatedAt: details?.updatedAt ?? details?.createdAt ?? null,
            }}
            course={course}
            callbacks={callbacks}
          />
        )}
      </span>
    </li>

    {/*
      Files linked from inside the page body, shown as children of the page they
      came from. Nested rather than flattened into the module, because the page is
      how the instructor grouped them and that grouping is the only context these
      files have.
    */}
    {embedded.map((file) => (
      <li
        key={`${item.id}-${file.fileId}`}
        className="group flex items-center gap-2 rounded py-1 pr-1 hover:bg-zinc-100 dark:hover:bg-zinc-800/60"
        style={{ paddingLeft: `${8 + (item.indent + 1) * 14}px` }}
      >
        <span className="text-zinc-400 dark:text-zinc-500">
          <ModuleItemIcon type="File" className="size-[15px]" />
        </span>
        <span className="min-w-0 flex-1 truncate text-[12.5px] text-zinc-600 dark:text-zinc-400">
          {file.filename || file.title}
        </span>
        <span className="hidden shrink-0 text-[10.5px] text-zinc-400 sm:inline">
          in this page
        </span>
        <span className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          <FileActions
            file={{
              fileId: file.fileId,
              title: file.filename || file.title,
              folder,
              updatedAt: details?.updatedAt ?? null,
            }}
            course={course}
            callbacks={callbacks}
          />
        </span>
      </li>
    ))}
    </>
  );
}

function ModuleBlock({
  module, course, callbacks, expanded, onToggle,
}: {
  module: CourseModule;
  course: Course;
  callbacks: TreeCallbacks;
  expanded: boolean;
  onToggle: () => void;
}) {
  // `includeModuleSegment: false` — the user asked for *this* module, so its files
  // go straight into the course folder's module directory rather than into a
  // folder named after the module inside itself.
  const files = useMemo(
    () => filesInModule(module, { includeModuleSegment: false }),
    [module],
  );

  return (
    <div className="border-t border-zinc-200 first:border-t-0 dark:border-zinc-800">
      <div className="flex items-center gap-2 px-3 py-1.5">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <span className={`text-zinc-400 transition-transform ${expanded ? "rotate-90" : ""}`}>
            <ChevronIcon className="size-3.5" />
          </span>
          {/*
            Module: the middle level. The instructor's own name, verbatim.
            13px/600 against the course's 15px/700 and the item's 12.5px/400 —
            three distinct steps, so depth reads without indentation alone.
          */}
          <span className="truncate text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
            {module.name}
          </span>
          <span className="shrink-0 text-[11px] text-zinc-400">{module.itemCount}</span>
          {module.state === "locked" && (
            <span className="shrink-0 text-[11px] text-zinc-400">locked</span>
          )}
        </button>

        {files.length > 0 && (
          <Button
            variant="ghost"
            title={`Download ${files.length} file(s) from ${module.name}`}
            disabled={callbacks.busy}
            onClick={() =>
              callbacks.onDownload(
                files.map((file) => ({ ...file, folder: [module.name, ...file.folder] })),
                course,
                module.name,
              )
            }
          >
            <DownloadIcon className="size-[14px]" />
          </Button>
        )}
      </div>

      {expanded && (
        <div className="pb-2">
          {module.sections.length === 0 && (
            <p className="px-3 pb-1 pl-9 text-[11px] text-zinc-400">No items.</p>
          )}
          {module.sections.map((section, index) => (
            <div key={section.header?.id ?? `lead-${index}`}>
              {/*
                A SubHeader is a grouping label, not a link and not a row with
                actions — which is exactly how Canvas renders it.
              */}
              {section.header && (
                <h4
                  className="mt-1.5 mb-0.5 text-[10.5px] font-semibold uppercase tracking-[0.045em] text-zinc-500 dark:text-zinc-400"
                  style={{ paddingLeft: `${22 + section.header.indent * 14}px` }}
                >
                  {section.header.title}
                </h4>
              )}
              <ul className="ml-[22px] border-l border-zinc-200 dark:border-zinc-800">
                {section.items.map((item) => (
                  <ItemRow
                    key={item.id}
                    item={item}
                    course={course}
                    folder={[
                      module.name,
                      // A SubHeader becomes a subfolder, which is what makes
                      // ECE 3140's "Lecture Slides:" a directory rather than a
                      // prefix on forty filenames.
                      ...(section.header ? [section.header.title] : []),
                    ]}
                    callbacks={callbacks}
                  />
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// --------------------------------------------------------------------------
// Files fallback
// --------------------------------------------------------------------------

function FileRow({
  file, course, folder, callbacks,
}: {
  file: CourseFile;
  course: Course;
  /** Folder segments, mirroring the Files-tab path this file sits at. */
  folder: string[];
  callbacks: TreeCallbacks;
}) {
  const posted = file.createdAt ?? file.updatedAt;

  return (
    <li className="group flex items-center gap-2 rounded py-1 pr-1 pl-2 hover:bg-zinc-100 dark:hover:bg-zinc-800/60">
      <span className="text-zinc-400 dark:text-zinc-500">
        <ModuleItemIcon type="File" className="size-[15px]" />
      </span>
      <span className="min-w-0 flex-1 truncate text-xs text-zinc-800 dark:text-zinc-200">
        {file.displayName}
      </span>
      {callbacks.isNew(posted) && <NewBadge />}
      {file.locked && <span className="text-[11px] text-zinc-400">locked</span>}
      {posted && (
        <span className="hidden shrink-0 text-[11px] tabular-nums text-zinc-400 sm:inline">
          {formatDay(posted)}
        </span>
      )}
      <span className="w-16 shrink-0 text-right text-[11px] tabular-nums text-zinc-400">
        {formatBytes(file.size)}
      </span>
      <span className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        <OpenInCanvas href={file.htmlUrl} label="Preview" />
        <FileActions
          file={{
            fileId: file.id,
            title: file.displayName,
            folder,
            updatedAt: file.updatedAt ?? file.createdAt,
          }}
          course={course}
          callbacks={callbacks}
        />
      </span>
    </li>
  );
}

function FolderBlock({
  node, course, callbacks, depth, path = [],
}: {
  node: FolderNode;
  course: Course;
  callbacks: TreeCallbacks;
  depth: number;
  /** Folder names from the root down to this node, excluding the root itself. */
  path?: string[];
}) {
  const [open, setOpen] = useState(depth === 0);

  return (
    <div style={{ paddingLeft: depth === 0 ? 0 : 14 }}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-3 py-1.5 text-left"
      >
        <span className={`text-zinc-400 transition-transform ${open ? "rotate-90" : ""}`}>
          <ChevronIcon className="size-3.5" />
        </span>
        <FolderIcon className="size-[15px] text-zinc-400" />
        <span className="truncate text-xs font-semibold text-zinc-700 dark:text-zinc-200">
          {node.folder.name}
        </span>
        <span className="text-[11px] text-zinc-400">{node.files.length}</span>
      </button>

      {open && (
        <>
          <ul className="ml-[30px] border-l border-zinc-200 dark:border-zinc-800">
            {node.files.map((file) => (
              <FileRow key={file.id} file={file} course={course}
                       folder={path} callbacks={callbacks} />
            ))}
          </ul>
          {node.folders.map((child) => (
            <FolderBlock key={child.folder.id} node={child} course={course}
                         callbacks={callbacks} depth={depth + 1}
                         path={[...path, child.folder.name]} />
          ))}
        </>
      )}
    </div>
  );
}

// --------------------------------------------------------------------------
// Course card
// --------------------------------------------------------------------------

export interface CourseBlockChrome {
  /** Drag handlers, when the list is reorderable. */
  drag?: {
    onDragStart: () => void;
    onDragOver: (event: React.DragEvent) => void;
    onDrop: () => void;
    onDragEnd: () => void;
    /** Keyboard equivalent, because drag alone is not accessible. */
    onMove: (direction: -1 | 1) => void;
    isDragging: boolean;
    isTarget: boolean;
    position: string;
  };
  onHide?: () => void;
}

export function CourseBlock({
  course, content, callbacks, expandedAll, chrome: courseChrome,
}: {
  course: Course;
  content: CourseContent | undefined;
  callbacks: TreeCallbacks;
  /** Null means "respect local state"; true/false force open or closed. */
  expandedAll: boolean | null;
  chrome?: CourseBlockChrome;
}) {
  const [openLocal, setOpenLocal] = useState(false);
  const [openModules, setOpenModules] = useState<Record<number, boolean>>({});

  const open = expandedAll ?? openLocal;
  const allFiles = useMemo(() => filesInCourse(content), [content]);

  const shapeLabel =
    content === undefined ? "not loaded"
    : content.shape === "modules" ? `${content.modules.length} modules`
    : content.shape === "files" ? "no modules · Files tab"
    : "no material";

  const drag = courseChrome?.drag;

  return (
    <section
      draggable={drag !== undefined}
      onDragStart={drag?.onDragStart}
      onDragOver={drag?.onDragOver}
      onDrop={drag?.onDrop}
      onDragEnd={drag?.onDragEnd}
      className={`overflow-hidden rounded-lg border bg-white transition-[opacity,box-shadow] dark:bg-zinc-900 ${
        drag?.isDragging ? "opacity-40" : ""
      } ${
        drag?.isTarget
          ? "border-indigo-400 shadow-[0_0_0_1px_var(--color-indigo-400)] dark:border-indigo-500"
          : "border-zinc-200 dark:border-zinc-800"
      }`}
    >
      <div className="group/head flex items-center gap-2 px-3 py-2.5">
        {drag && (
          <span
            role="button"
            tabIndex={0}
            aria-label={`Reorder ${course.name}. ${drag.position}. Use arrow up and down.`}
            title="Drag to reorder, or focus and use ↑ / ↓"
            onKeyDown={(event) => {
              // Keyboard reordering is not a nicety: a drag-only list is
              // unusable without a pointer.
              if (event.key === "ArrowUp") { event.preventDefault(); drag.onMove(-1); }
              if (event.key === "ArrowDown") { event.preventDefault(); drag.onMove(1); }
            }}
            className="cursor-grab rounded p-0.5 text-zinc-300 opacity-0 transition-opacity hover:text-zinc-500 focus:opacity-100 focus:outline-2 focus:outline-indigo-500 group-hover/head:opacity-100 dark:text-zinc-600 dark:hover:text-zinc-400"
          >
            <GripIcon className="size-4" />
          </span>
        )}
        <button
          type="button"
          onClick={() => setOpenLocal(!open)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
        >
          <span className={`text-zinc-400 transition-transform ${open ? "rotate-90" : ""}`}>
            <ChevronIcon className="size-3.5" />
          </span>
          <CourseDot color={courseColor(course.id)} />
          {/*
            Course: the loudest level. 15px/700 with tight tracking, so the eye
            lands on it first in a page of three nested lists.
          */}
          <span className="truncate text-[15px] font-bold tracking-[-0.012em]">
            {course.name}
          </span>
          {course.courseCode && (
            <span className="shrink-0 text-[11px] font-medium text-zinc-400">
              {course.courseCode}
            </span>
          )}
        </button>

        <span className="hidden shrink-0 text-[11px] text-zinc-400 sm:inline">
          {shapeLabel}{allFiles.length > 0 && ` · ${allFiles.length} files`}
        </span>
        <OpenInCanvas href={course.htmlUrl} />
        {courseChrome?.onHide && (
          <Button variant="ghost" title={`Hide ${course.name}`} onClick={courseChrome.onHide}>
            <EyeOffIcon className="size-[14px]" />
          </Button>
        )}
        {allFiles.length > 0 && (
          <Button
            disabled={callbacks.busy}
            // Each file already carries its module and SubHeader, so this one
            // button reproduces the whole course structure on disk.
            title={`Download all ${allFiles.length} files, keeping the module structure`}
            onClick={() =>
              callbacks.onDownload(allFiles, course, course.courseCode || course.name)
            }
          >
            <DownloadIcon className="size-[14px]" />
            Download
          </Button>
        )}
      </div>

      {open && (
        <div className="border-t border-zinc-200 dark:border-zinc-800">
          {content === undefined && (
            <p className="px-3 py-3 text-xs text-zinc-500">Not loaded yet — try Refresh.</p>
          )}

          {content?.gaps.map((gap) => (
            <p key={gap.feature}
               className="border-b border-zinc-200 px-3 py-2 text-[11px] text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
              <strong className="font-medium capitalize">{gap.feature}</strong>: {gap.reason}
            </p>
          ))}

          {content?.shape === "modules" &&
            content.modules.map((module) => (
              <ModuleBlock
                key={module.id}
                module={module}
                course={course}
                callbacks={callbacks}
                expanded={expandedAll ?? (openModules[module.id] ?? false)}
                onToggle={() =>
                  setOpenModules((prev) => ({ ...prev, [module.id]: !(prev[module.id] ?? false) }))
                }
              />
            ))}

          {content?.shape === "files" && content.fileTree && (
            <FolderBlock node={content.fileTree} course={course} callbacks={callbacks} depth={0} />
          )}

          {content?.shape === "empty" && (
            <div className="p-3">
              <EmptyState>
                No modules or files are visible to you in this course.
              </EmptyState>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
