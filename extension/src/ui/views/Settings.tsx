/**
 * Settings — all local, nothing synced.
 */

import { DEFAULT_CANVAS_ORIGIN } from "@/src/config/canvas";
import { GRADESCOPE_ORIGIN } from "@/src/config/gradescope";
import type { GradescopeReport } from "@/src/gradescope/api";
import type { ReviewScan } from "@/src/review/types";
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

/**
 * The Gradescope course mapping.
 *
 * Automatic matching leads — the spike showed Gradescope's shortnames are good
 * enough for it — and this is the escape hatch, which has to exist because no
 * derivation fixes a course that exists on one side only.
 *
 * Each row states **how** its pairing was arrived at. "Matched by code and term"
 * and "matched by code alone" are different levels of confidence, and a tool that
 * presented them identically would be hiding the one the user should check.
 */
function GradescopeMapping({
  groups, gradescope,
}: {
  groups: ReturnType<typeof useCourseGroups>;
  gradescope: GradescopeReport;
}) {
  const matchById = new Map(gradescope.matches.map((m) => [m.canvasCourseId, m]));

  const BASIS_LABEL = {
    manual: "Set by you",
    "code-and-term": "Matched by code and term",
    "code-only": "Matched by code only — worth checking",
  } as const;

  return (
    <div className="space-y-2">
      {groups.visible.map((course) => {
        const match = matchById.get(course.id);
        const override = groups.personal.layer.entities[`course:${course.id}`]
          ?.gradescopeCourseId;

        return (
          <div key={course.id} className="flex items-center gap-2">
            <span className="w-28 shrink-0 truncate text-[11px] font-semibold">
              {course.courseCode || course.name}
            </span>
            <select
              value={override === null ? "none" : (match?.gradescopeCourseId ?? "")}
              onChange={(event) => {
                const value = event.target.value;
                groups.personal.setGradescopeCourse(
                  course.id,
                  // "" restores automatic matching, which is `undefined` — not
                  // `null`, which would mean "there is deliberately no match".
                  value === "" ? undefined : value === "none" ? null : value,
                );
              }}
              className="h-7 min-w-0 flex-1 rounded-md border border-zinc-300 bg-white px-1.5 text-[11px] dark:border-zinc-700 dark:bg-zinc-900"
            >
              <option value="">Match automatically</option>
              <option value="none">No Gradescope course</option>
              {gradescope.courses.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.shortname || candidate.name}
                  {candidate.term && ` · ${candidate.term}`}
                </option>
              ))}
            </select>
            <span className="w-44 shrink-0 text-right text-[10.5px] text-zinc-400">
              {override === null
                ? "Ignored"
                : match
                  ? BASIS_LABEL[match.basis]
                  : "No match found"}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function SettingsView({
  theme, groups, gradescope, reviewScan, onClearLocal, onClearDownloadRecord,
}: {
  theme: ThemeState;
  groups: ReturnType<typeof useCourseGroups>;
  gradescope: GradescopeReport | null;
  reviewScan: ReviewScan | null;
  onClearLocal: () => void;
  onClearDownloadRecord: () => void;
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
            Always named: <em>Submitted on Canvas</em> or{" "}
            <em>Submitted on Gradescope</em>, never a bare “Submitted”. Neither
            system can see the other, so an unqualified label would claim more than
            either one knows. Work handed in through Ed or by email is invisible to
            both and will still read as unsubmitted.
          </>
        }
      >
        <span className="text-[11px] text-zinc-400">Info</span>
      </Row>

      <Row
        label="Gradescope"
        help={
          <>
            Some courses keep every assignment on Gradescope and leave the Canvas
            course empty, so those deadlines are invisible to Canvas. This reads
            them with the session already in your browser — which means you have to
            be logged in to{" "}
            <code className="font-mono">gradescope.com</code> directly, not only
            through the Gradescope tab inside Canvas.
            {gradescope?.state === "connected" && (
              <>
                {" "}Last read {gradescope.hits.coursesRead ?? 0} courses and{" "}
                {gradescope.hits.assignments ?? 0} assignments
                {gradescope.hits.assignments
                  ? `, ${gradescope.hits.machineReadableDates ?? 0} of them with exact due times`
                  : ""}
                .
              </>
            )}
          </>
        }
      >
        {gradescope === null ? (
          <span className="text-[11px] text-zinc-400">Not checked yet</span>
        ) : gradescope.state === "connected" ? (
          <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
            Connected
          </span>
        ) : (
          <a
            href={`${GRADESCOPE_ORIGIN}/login`}
            target="_blank"
            rel="noreferrer"
            className="text-[11px] font-medium text-amber-700 underline underline-offset-2 dark:text-amber-300"
          >
            {gradescope.state === "signed-out" ? "Log in" : "Retry"}
          </a>
        )}
      </Row>

      {gradescope?.state === "connected" && gradescope.courses.length > 0 && (
        <div className="border-b border-zinc-200 py-4 dark:border-zinc-800">
          <p className="text-xs font-semibold">Gradescope course mapping</p>
          <p className="mt-1 mb-3 max-w-[52ch] text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
            Matched on course code and term. Override any row that is wrong — the
            choice is stored locally and always wins over the automatic match.
          </p>
          <GradescopeMapping groups={groups} gradescope={gradescope} />
        </div>
      )}

      <Row
        label="Canvas instance"
        help="Set at build time. Only this host is ever contacted, and it is the only site this extension has permission to read."
      >
        <code className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
          {DEFAULT_CANVAS_ORIGIN.replace("https://", "")}
        </code>
      </Row>

      <Row
        label="Needs review"
        help={
          <>
            Announcements, syllabi and schedule pages are read for dates that Canvas does
            not carry as real deadlines — an exam announced in a post, an extension that
            never made it onto the assignment. Nothing is added automatically: these are
            guesses about English, and a guess presented as a deadline is worse than no
            deadline.
            {reviewScan && (
              <>
                {" "}Last scan read {reviewScan.sourcesRead}{" "}
                {reviewScan.sourcesRead === 1 ? "source" : "sources"} and proposed{" "}
                {reviewScan.candidates}.
                {reviewScan.failed.length > 0 &&
                  ` Could not read: ${reviewScan.failed.join(", ")}.`}
              </>
            )}
          </>
        }
      >
        <span className="text-[11px] text-zinc-400">
          {reviewScan ? reviewScan.extractor : "Not scanned yet"}
        </span>
      </Row>

      <Row
        label="Dismissed proposals"
        help={
          <>
            Proposals you have rejected are never shown again. Clearing this offers them
            all back — useful if something was dismissed by mistake, or after the scanner
            has been improved.
          </>
        }
      >
        <Button
          onClick={groups.personal.clearDismissedCandidates}
          disabled={groups.personal.layer.dismissedCandidates.length === 0}
        >
          Clear {groups.personal.layer.dismissedCandidates.length || ""}
        </Button>
      </Row>

      <Row
        label="Downloaded files"
        help={
          <>
            A record of every file downloaded — its Canvas version and where it
            landed — so a repeat download skips what is unchanged instead of
            creating “(1)” copies. Clearing it does not delete any files; it only
            forgets that they were downloaded, so the next run fetches them again.
          </>
        }
      >
        <Button onClick={onClearDownloadRecord}>Forget</Button>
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
