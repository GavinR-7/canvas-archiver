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
import { filesInCourse, filesInModule } from "@/src/canvas/search";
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
  ChevronIcon,
  DownloadIcon,
  FolderIcon,
  ModuleItemIcon,
} from "./icons";
import { Button, CourseDot, EmptyState, NewBadge, OpenInCanvas } from "./primitives";

/** Deterministic course colour, so a course keeps its dot between sessions. */
const PALETTE = ["#e5484d", "#3e63dd", "#30a46c", "#8e4ec6", "#f76b15", "#0d9488", "#c2185b"];
export function courseColor(courseId: number): string {
  return PALETTE[courseId % PALETTE.length]!;
}

export interface TreeCallbacks {
  /** Download one file. */
  onDownloadFile: (file: { fileId: number; title: string }, course: Course, module: string | null) => void;
  /** Download everything under a module, or a whole course when `module` is null. */
  onDownloadMany: (
    items: { fileId: number; title: string }[],
    course: Course,
    module: string | null,
    label: string,
  ) => void;
  /** Whether something was added since the user last looked. */
  isNew: (at: string | null) => boolean;
  busy: boolean;
}

// --------------------------------------------------------------------------
// Rows
// --------------------------------------------------------------------------

function ItemRow({
  item, course, moduleName, callbacks,
}: {
  item: ModuleItem;
  course: Course;
  moduleName: string | null;
  callbacks: TreeCallbacks;
}) {
  const details = item.details;
  const posted = details?.createdAt ?? details?.updatedAt ?? null;
  const isFile = item.type === "File" && item.contentId !== null;

  return (
    <li
      className="group flex items-center gap-2 rounded py-1 pr-1 hover:bg-zinc-100 dark:hover:bg-zinc-800/60"
      // Canvas's own indent level, 0–5. Rendered rather than flattened, because
      // an instructor who indents a row meant it to look subordinate.
      style={{ paddingLeft: `${8 + item.indent * 14}px` }}
    >
      <span className="text-zinc-400 dark:text-zinc-500">
        <ModuleItemIcon type={item.type} className="size-[15px]" />
      </span>

      <span className="min-w-0 flex-1 truncate text-xs text-zinc-800 dark:text-zinc-200">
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

      <span className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        <OpenInCanvas href={item.htmlUrl} label={isFile ? "Preview" : "Open in Canvas"} />
        {isFile && (
          <Button
            variant="ghost"
            title={`Download ${item.title}`}
            disabled={callbacks.busy}
            onClick={() =>
              callbacks.onDownloadFile(
                { fileId: item.contentId as number, title: item.title },
                course,
                moduleName,
              )
            }
          >
            <DownloadIcon className="size-[14px]" />
          </Button>
        )}
      </span>
    </li>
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
  const files = useMemo(() => filesInModule(module), [module]);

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
          {/* The instructor's own module name, verbatim. */}
          <span className="truncate text-xs font-semibold text-zinc-700 dark:text-zinc-200">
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
            onClick={() => callbacks.onDownloadMany(files, course, module.name, module.name)}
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
                  className="mt-1 mb-0.5 text-[11px] font-semibold uppercase tracking-[0.03em] text-zinc-500 dark:text-zinc-400"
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
                    moduleName={module.name}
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
  file, course, folderName, callbacks,
}: {
  file: CourseFile;
  course: Course;
  folderName: string | null;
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
        <Button
          variant="ghost"
          title={`Download ${file.displayName}`}
          disabled={callbacks.busy}
          onClick={() =>
            callbacks.onDownloadFile({ fileId: file.id, title: file.displayName }, course, folderName)
          }
        >
          <DownloadIcon className="size-[14px]" />
        </Button>
      </span>
    </li>
  );
}

function FolderBlock({
  node, course, callbacks, depth,
}: {
  node: FolderNode;
  course: Course;
  callbacks: TreeCallbacks;
  depth: number;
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
                       folderName={node.folder.name} callbacks={callbacks} />
            ))}
          </ul>
          {node.folders.map((child) => (
            <FolderBlock key={child.folder.id} node={child} course={course}
                         callbacks={callbacks} depth={depth + 1} />
          ))}
        </>
      )}
    </div>
  );
}

// --------------------------------------------------------------------------
// Course card
// --------------------------------------------------------------------------

export function CourseBlock({
  course, content, callbacks, expandedAll,
}: {
  course: Course;
  content: CourseContent | undefined;
  callbacks: TreeCallbacks;
  /** Null means "respect local state"; true/false force open or closed. */
  expandedAll: boolean | null;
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

  return (
    <section className="overflow-hidden rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex items-center gap-2.5 px-3 py-2.5">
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
          <span className="truncate text-[13px] font-semibold">{course.name}</span>
          {course.courseCode && (
            <span className="shrink-0 text-[11px] text-zinc-400">{course.courseCode}</span>
          )}
        </button>

        <span className="hidden shrink-0 text-[11px] text-zinc-400 sm:inline">
          {shapeLabel}{allFiles.length > 0 && ` · ${allFiles.length} files`}
        </span>
        <OpenInCanvas href={course.htmlUrl} />
        {allFiles.length > 0 && (
          <Button
            disabled={callbacks.busy}
            title={`Download all ${allFiles.length} files`}
            onClick={() =>
              callbacks.onDownloadMany(allFiles, course, null, course.courseCode || course.name)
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
