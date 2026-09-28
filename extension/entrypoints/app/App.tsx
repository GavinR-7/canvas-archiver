/**
 * The full-page app.
 *
 * An extension page: an HTML file the extension ships, opened in a normal tab
 * via `chrome.tabs.create({ url: chrome.runtime.getURL("app.html") })`. Same
 * origin and permissions as the side panel, but a full tab's room and a lifetime
 * that does not end when focus moves.
 *
 * Opening it is what marks material as seen — see `lib/seen.ts` for why that
 * belongs here and not in the side panel.
 */

import { useEffect, useState } from "react";
import { DEFAULT_CANVAS_ORIGIN } from "@/src/config/canvas";
import { clearRecord } from "@/src/lib/download-record";
import { sendMessage } from "@/src/lib/messages";
import { clearSnapshot } from "@/src/lib/storage";
import { relativeDistance } from "@/src/lib/time";
import {
  BooksIcon, CalendarIcon, ClockIcon, RefreshIcon, SettingsIcon,
} from "@/src/ui/icons";
import { Button, ErrorBanner, Spinner } from "@/src/ui/primitives";
import { useCourseGroups } from "@/src/ui/useCourseGroups";
import { useDownloadRecord } from "@/src/ui/useDownloadRecord";
import { useNow } from "@/src/ui/useNow";
import { useDownloadJob, useNewItems, useSnapshot } from "@/src/ui/useSnapshot";
import { useTasks } from "@/src/ui/useTasks";
import { useReview } from "@/src/ui/useReview";
import { useTheme } from "@/src/ui/useTheme";
import { CalendarView } from "@/src/ui/views/Calendar";
import { CoursesView } from "@/src/ui/views/Courses";
import { SettingsView } from "@/src/ui/views/Settings";
import { TodayView } from "@/src/ui/views/Today";

type Page = "today" | "courses" | "calendar" | "settings";

const NAV: { id: Page; label: string; Icon: (p: { className?: string }) => React.ReactNode }[] = [
  { id: "today", label: "Today", Icon: ClockIcon },
  { id: "courses", label: "Courses", Icon: BooksIcon },
  { id: "calendar", label: "Calendar", Icon: CalendarIcon },
  { id: "settings", label: "Settings", Icon: SettingsIcon },
];

const TITLES: Record<Page, string> = {
  today: "Today",
  courses: "Courses",
  calendar: "Calendar",
  settings: "Settings",
};

export default function App() {
  const { snapshot, loading, refreshing, refresh } = useSnapshot();
  const now = useNow();
  const theme = useTheme();
  const downloads = useDownloadJob();
  const record = useDownloadRecord();
  const { isNew } = useNewItems(snapshot);
  const groups = useCourseGroups(snapshot.allCourses, now);
  /**
   * Every task, from all three sources, filtered and sorted once.
   *
   * Hiding a course hides its work everywhere, not just in the course list — a
   * hidden course that still contributed items to Today would make "hidden" mean
   * two different things in two places. `useTasks` is where that holds.
   */
  const tasks = useTasks(snapshot, groups, now);
  const review = useReview(snapshot, groups, tasks);

  const [page, setPage] = useState<Page>(() => {
    const hash = window.location.hash.replace("#", "");
    return (["today", "courses", "calendar", "settings"] as const).includes(hash as Page)
      ? (hash as Page)
      : "today";
  });

  // Keep the hash in step, so a reload lands on the same view.
  useEffect(() => {
    window.location.hash = page;
  }, [page]);

  /**
   * Mark everything seen, once, on open.
   *
   * Deliberately after the first render rather than before: the "new" badges in
   * this session are computed from the snapshot already in hand, so advancing
   * the marker now clears them for *next* time without blanking the view you
   * just opened to look at.
   */
  useEffect(() => {
    void sendMessage({ type: "MARK_LOOKED" }).catch(() => {});
  }, []);

  const subtitle =
    page === "today"
      ? now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })
      : page === "courses"
        ? `${groups.current[0]?.term.name ?? groups.current[0]?.term.code ?? ""} · ${groups.visible.length} courses`
        : page === "settings"
          ? "Stored locally · nothing syncs"
          : "Not built yet";

  return (
    <div className="min-h-screen bg-white text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <div className="grid min-h-screen grid-cols-[208px_1fr]">
        <nav className="flex flex-col gap-0.5 border-r border-zinc-200 bg-zinc-50 p-2 dark:border-zinc-800 dark:bg-zinc-900/50">
          <div className="flex items-center gap-2 px-2 pt-1.5 pb-3">
            <span aria-hidden className="size-2 rounded-full bg-indigo-500" />
            <span className="text-[13px] font-semibold tracking-[-0.01em]">Canvas Archiver</span>
          </div>

          {NAV.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setPage(id)}
              aria-current={page === id ? "page" : undefined}
              className={`flex items-center gap-2.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
                page === id
                  ? "bg-zinc-200 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-50"
                  : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
              }`}
            >
              <Icon className="size-[15px]" />
              {label}
              {id === "today" && review.count > 0 && (
                <span
                  className="ml-auto rounded-full bg-amber-500/20 px-1.5 text-[10.5px] font-semibold text-amber-800 dark:text-amber-300"
                  title={`${review.count} to review`}
                >
                  {review.count}
                </span>
              )}
              {id === "today" && review.count === 0 && tasks.attentionCount > 0 && (
                <span className="ml-auto text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                  {tasks.attentionCount}
                </span>
              )}
              {id === "courses" && (
                <span className="ml-auto text-[11px] text-zinc-400">{groups.visible.length}</span>
              )}
            </button>
          ))}

          <div className="mt-auto px-2 pb-1 text-[11px] leading-relaxed text-zinc-400">
            {snapshot.fetchedAt ? `Synced ${relativeDistance(snapshot.fetchedAt, now)}` : "Not synced"}
            <br />
            Everything stays on this machine.
          </div>
        </nav>

        <main className="min-w-0 overflow-auto">
          <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-zinc-200 bg-white/90 px-6 py-3.5 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/90">
            <div className="min-w-0">
              <h1 className="text-base font-semibold tracking-[-0.011em]">{TITLES[page]}</h1>
              <p className="mt-0.5 truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                {subtitle}
              </p>
            </div>
            <div className="ml-auto flex items-center gap-2">
              {snapshot.user && (
                <span className="hidden text-[11px] text-zinc-500 sm:inline dark:text-zinc-400">
                  {snapshot.user.name}
                </span>
              )}
              <Button variant="ghost" onClick={refresh} disabled={refreshing}>
                <RefreshIcon className={`size-[14px] ${refreshing ? "animate-spin" : ""}`} />
                {refreshing ? "Refreshing…" : "Refresh"}
              </Button>
            </div>
          </header>

          <div className="px-6 pb-16">
            {snapshot.error && (
              <div className="mt-4">
                <ErrorBanner error={snapshot.error} canvasOrigin={DEFAULT_CANVAS_ORIGIN} />
              </div>
            )}

            {loading ? (
              <Spinner label="Loading your courses…" />
            ) : page === "today" ? (
              <TodayView
                tasks={tasks}
                groups={groups}
                gradescope={snapshot.gradescope}
                review={review}
                now={now}
              />
            ) : page === "courses" ? (
              <CoursesView
                snapshot={snapshot}
                groups={groups}
                downloads={downloads}
                record={record}
                isNew={isNew}
              />
            ) : page === "calendar" ? (
              <CalendarView />
            ) : (
              <SettingsView
                theme={theme}
                groups={groups}
                gradescope={snapshot.gradescope}
                reviewScan={snapshot.reviewScan}
                onClearLocal={() => {
                  void clearSnapshot().then(refresh);
                }}
                onClearDownloadRecord={() => {
                  void clearRecord();
                }}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
