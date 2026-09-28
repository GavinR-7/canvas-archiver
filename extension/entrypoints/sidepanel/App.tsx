/**
 * The side panel.
 *
 * Chrome's side panel rather than a popup, for one decisive reason: a popup is
 * destroyed the moment it loses focus, so it cannot sit open beside Canvas while
 * you work. The panel persists until dismissed.
 *
 * It answers two questions at a glance — what is due, and what changed — and
 * hands off to the full app for everything else. It deliberately does *not*
 * advance the "last looked" marker: a panel that cleared its own list on render
 * would erase the reason you opened it.
 */

import { DEFAULT_CANVAS_ORIGIN } from "@/src/config/canvas";
import { taskStatus } from "@/src/lib/task-status";
import { describeDue, formatTime, localDayKey, relativeDay } from "@/src/lib/time";
import { useTasks } from "@/src/ui/useTasks";
import { useReview } from "@/src/ui/useReview";
import type { Task } from "@/src/types/canvas";
import { courseColor } from "@/src/ui/CoursesTree";
import {
  AlertIcon, ExternalIcon, FileIcon, MegaphoneIcon, PageIcon, RefreshIcon,
} from "@/src/ui/icons";
import {
  Button, CourseDot, EmptyState, ErrorBanner, GradescopeBanner, LateBadge,
  SectionLabel, Spinner, StatusBadge,
} from "@/src/ui/primitives";
import { useCourseGroups } from "@/src/ui/useCourseGroups";
import { useNow } from "@/src/ui/useNow";
import { useNewItems, useSnapshot } from "@/src/ui/useSnapshot";
import type { NewItemKind } from "@/src/lib/seen";

/** The panel's horizon. Shorter than the app's 14 days — this is a glance. */
const PANEL_DAYS = 7;

function openApp() {
  void chrome.tabs.create({ url: chrome.runtime.getURL("app.html") });
}

const KIND_ICON: Record<NewItemKind, (p: { className?: string }) => React.ReactNode> = {
  file: FileIcon,
  page: PageIcon,
  assignment: PageIcon,
  module: PageIcon,
  announcement: MegaphoneIcon,
};

export default function App() {
  const { snapshot, loading, refreshing, refresh } = useSnapshot();
  const now = useNow();
  const { items: newItems } = useNewItems(snapshot);
  // The panel reads the personal layer too, so a hidden course is hidden here as
  // well. Anything else would make "hidden" mean one thing in the app and
  // another in the panel.
  const groups = useCourseGroups(snapshot.allCourses, now);
  // The same chokepoint the app uses, so Canvas, Gradescope and manual tasks all
  // appear here without the panel knowing there are three sources.
  const tasks = useTasks(snapshot, groups, now);
  const review = useReview(snapshot, groups, tasks);

  const horizon = now.getTime() + PANEL_DAYS * 86_400_000;
  const due = tasks.upcoming.filter(
    (task) => task.dueAt !== null && new Date(task.dueAt).getTime() <= horizon,
  );

  // Group by local day, preserving due order.
  const byDay = new Map<string, Task[]>();
  for (const task of due) {
    if (!task.dueAt) continue;
    const key = localDayKey(task.dueAt);
    const bucket = byDay.get(key);
    if (bucket) bucket.push(task);
    else byDay.set(key, [task]);
  }

  return (
    <div className="flex min-h-screen flex-col bg-white text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <header className="flex items-center gap-2 border-b border-zinc-200 px-3.5 py-3 dark:border-zinc-800">
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-semibold">
            {snapshot.user ? snapshot.user.name : "Not signed in"}
          </p>
          <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
            {DEFAULT_CANVAS_ORIGIN.replace("https://", "")}
            {snapshot.fetchedAt && ` · synced ${relativeDay(snapshot.fetchedAt, now).toLowerCase()}`}
          </p>
        </div>
        <Button variant="ghost" onClick={refresh} disabled={refreshing} title="Refresh">
          <RefreshIcon className={`size-[14px] ${refreshing ? "animate-spin" : ""}`} />
        </Button>
      </header>

      <div className="flex-1 overflow-auto">
        {snapshot.error && (
          <div className="p-3.5 pb-0">
            <ErrorBanner error={snapshot.error} canvasOrigin={DEFAULT_CANVAS_ORIGIN} />
          </div>
        )}

        {/*
          Never show zero Gradescope tasks silently. For a course that collects
          everything through Gradescope, a dead session means this list is missing
          real deadlines while looking complete.
        */}
        {snapshot.gradescope &&
          (snapshot.gradescope.state === "signed-out" ||
            snapshot.gradescope.state === "error") && (
            <div className="p-3.5 pb-0">
              <GradescopeBanner
                state={snapshot.gradescope.state}
                message={snapshot.gradescope.message}
              />
            </div>
          )}

        {loading ? (
          <div className="px-3.5"><Spinner label="Loading…" /></div>
        ) : (
          <>
            {/*
              A count and a way in, not the list itself.
              
              Reviewing a proposal means reading a sentence and editing four fields, and
              a 320px panel is the wrong place for that — so the panel reports that there
              is something to do and the app is where it gets done.
            */}
            {review.count > 0 && (
              <button
                type="button"
                onClick={openApp}
                className="mx-3.5 mt-3.5 flex w-[calc(100%-1.75rem)] items-center gap-2 rounded-md border border-amber-400/40 bg-amber-500/10 px-2.5 py-2 text-left text-[11px] text-amber-900 hover:bg-amber-500/15 dark:text-amber-200"
              >
                <AlertIcon className="size-3.5 shrink-0" />
                <span>
                  <strong>{review.count}</strong>{" "}
                  {review.count === 1 ? "date needs" : "dates need"} review
                </span>
                <span className="ml-auto font-medium underline underline-offset-2">Open</span>
              </button>
            )}

            <section className="px-3.5 pt-3.5">
              <SectionLabel right={<span className="text-[11px] text-zinc-400">{due.length}</span>}>
                Next {PANEL_DAYS} days
              </SectionLabel>

              {due.length === 0 ? (
                <EmptyState>Nothing due this week.</EmptyState>
              ) : (
                [...byDay.entries()].map(([key, dayTasks]) => (
                  <div key={key}>
                    <p className="mt-2.5 mb-1 text-[11px] font-semibold text-zinc-600 dark:text-zinc-300">
                      {dayTasks[0]?.dueAt ? relativeDay(dayTasks[0].dueAt, now) : key}
                    </p>
                    {dayTasks.map((task) => {
                      const status = taskStatus(task, now);
                      // A manual task has no page anywhere, so the row is a div.
                      // An <a> with an empty href navigates to the panel itself.
                      const Row = task.htmlUrl ? "a" : "div";
                      return (
                        <Row
                          key={task.id}
                          {...(task.htmlUrl
                            ? { href: task.htmlUrl, target: "_blank", rel: "noreferrer" }
                            : {})}
                          className="-mx-2 flex items-start gap-2.5 rounded-md px-2 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800/60"
                        >
                          <time
                            dateTime={task.dueAt ?? undefined}
                            className="w-[58px] shrink-0 pt-px text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400"
                          >
                            {task.dueAt ? formatTime(task.dueAt) : "—"}
                          </time>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium">{task.title}</span>
                            <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                              <CourseDot color={courseColor(task.courseId)} />
                              <span className="font-semibold text-zinc-600 dark:text-zinc-300">
                                {task.courseCode || task.courseName || "No course"}
                              </span>
                              {task.pointsPossible !== null && ` · ${task.pointsPossible} pts`}
                              {task.manual?.location && ` · ${task.manual.location}`}
                            </span>
                          </span>
                          <span className="flex shrink-0 items-center gap-1">
                            {task.submission?.late && <LateBadge />}
                            {status !== "upcoming" && status !== "no-due-date" && (
                              <StatusBadge status={status} />
                            )}
                          </span>
                        </Row>
                      );
                    })}
                  </div>
                ))
              )}
            </section>

            <section className="mt-4 border-t border-zinc-200 px-3.5 pt-3.5 dark:border-zinc-800">
              <SectionLabel right={<span className="text-[11px] text-zinc-400">{newItems.length}</span>}>
                New since you last looked
              </SectionLabel>

              {newItems.length === 0 ? (
                <EmptyState>
                  {snapshot.lastLookedAt
                    ? "Nothing new."
                    : "Open the app once and changes after that will show up here."}
                </EmptyState>
              ) : (
                newItems.map((item) => {
                  const Icon = KIND_ICON[item.kind];
                  return (
                    <a
                      key={item.key}
                      href={item.htmlUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="-mx-2 flex items-start gap-2.5 rounded-md px-2 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800/60"
                    >
                      <span className="pt-px text-indigo-500 dark:text-indigo-400">
                        <Icon className="size-[14px]" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs">{item.title}</span>
                        <span className="block truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                          {item.courseCode} · {item.context} · {relativeDay(item.at, now)}
                        </span>
                      </span>
                    </a>
                  );
                })
              )}
            </section>

            {tasks.late.length > 0 && (
              <p className="mx-3.5 mt-4 flex items-start gap-2 rounded-md bg-red-500/5 p-2.5 text-[11px] text-red-700 dark:text-red-300">
                <AlertIcon className="mt-px size-3.5" />
                <span>
                  <strong>{tasks.late.length}</strong>{" "}
                  {tasks.late.length === 1 ? "item is" : "items are"} overdue
                  {tasks.late[0]?.dueAt && <> · {describeDue(tasks.late[0].dueAt, now)}</>}
                </span>
              </p>
            )}
          </>
        )}
      </div>

      <footer className="border-t border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-900/50">
        <Button variant="primary" onClick={openApp} className="w-full">
          <ExternalIcon className="size-[14px]" />
          Open app
        </Button>
      </footer>
    </div>
  );
}
