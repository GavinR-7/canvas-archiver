/**
 * Settings — all local, nothing synced.
 */

import { DEFAULT_CANVAS_ORIGIN } from "@/src/config/canvas";
import type { ThemePreference, ThemeState } from "../useTheme";
import { Button } from "../primitives";
import type { useCourseGroups } from "../useCourseGroups";

function Row({
  label, help, children,
}: {
  label: string; help: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-6 border-b border-zinc-200 py-4 last:border-0 dark:border-zinc-800">
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold">{label}</p>
        <p className="mt-1 max-w-[52ch] text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
          {help}
        </p>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function Toggle({ on, onChange }: { on: boolean; onChange: (value: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className={`relative h-5 w-9 rounded-full transition-colors ${
        on ? "bg-indigo-500" : "bg-zinc-300 dark:bg-zinc-700"
      }`}
    >
      <span
        className={`absolute top-0.5 size-4 rounded-full bg-white transition-transform ${
          on ? "translate-x-[18px]" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}

const THEMES: { value: ThemePreference; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export function SettingsView({
  theme, groups, onClearLocal,
}: {
  theme: ThemeState;
  groups: ReturnType<typeof useCourseGroups>;
  onClearLocal: () => void;
}) {
  return (
    <div className="mt-2 max-w-2xl">
      <Row
        label="Appearance"
        help="Follows your system theme unless you pick a side here."
      >
        <div className="flex gap-0.5 rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-800">
          {THEMES.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-pressed={theme.preference === value}
              onClick={() => theme.setPreference(value)}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                theme.preference === value
                  ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-700 dark:text-zinc-50"
                  : "text-zinc-500 dark:text-zinc-400"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </Row>

      <Row
        label="Show past terms"
        help={
          <>
            Canvas reports old enrolments as active indefinitely — a 2018
            orientation module never stops being “current”. Off by default, so
            courses are filtered to the term that is actually running.
            {groups.basis === "fallback-newest" && (
              <> No term is currently running, so the most recent one is shown.</>
            )}
          </>
        }
      >
        <Toggle on={groups.showOther} onChange={groups.setShowOther} />
      </Row>

      <Row
        label="Background refresh"
        help="Checks Canvas every 30 minutes while Chrome is running, so the side panel is current when you open it. Uses chrome.alarms, which survives the extension's service worker being shut down."
      >
        <span className="text-[11px] text-zinc-400">Always on</span>
      </Row>

      <Row
        label="Download location"
        help={
          <>
            Files go to your Downloads folder, arranged by term, course and
            module. The browser performs the download, so file contents never
            pass through this extension.
          </>
        }
      >
        <code className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
          Downloads/Canvas/…
        </code>
      </Row>

      <Row
        label="Submission status"
        help={
          <>
            Shown as <em>Submitted on Canvas</em>, never just “Submitted”. Canvas
            is the only source: work handed in through Gradescope, Ed or anywhere
            else is invisible here and will still read as unsubmitted.
          </>
        }
      >
        <span className="text-[11px] text-zinc-400">Info</span>
      </Row>

      <Row
        label="Canvas instance"
        help="Set at build time. Only this host is ever contacted, and it is the only site this extension has permission to read."
      >
        <code className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
          {DEFAULT_CANVAS_ORIGIN.replace("https://", "")}
        </code>
      </Row>

      <Row
        label="Clear local data"
        help="Removes the cached snapshot and the “new since you last looked” marker. Does not sign you out of Canvas, and never touches anything in Canvas itself."
      >
        <Button onClick={onClearLocal}>Clear</Button>
      </Row>

      <p className="mt-6 text-[11px] text-zinc-400">
        No account, no backend, no analytics. Everything above is stored in this
        browser profile and goes nowhere else. This extension only ever reads from
        Canvas — it cannot write, by construction.
      </p>
    </div>
  );
}
