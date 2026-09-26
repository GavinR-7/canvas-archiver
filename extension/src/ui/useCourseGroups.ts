/**
 * The one way to read courses for display.
 *
 * Canvas reports old enrolments as `active` forever, so the raw course list is
 * not what anyone wants to render — a 2018 orientation module sits in it
 * permanently. Every surface therefore goes through this hook rather than
 * through `snapshot.allCourses`.
 *
 * That field is named `allCourses` deliberately. The first version of this
 * filter existed, was unit-tested, and was wired to nothing: the popup went on
 * rendering `snapshot.courses` and the bug survived a release. A field called
 * `courses` is too easy to reach for and render. Now the obvious name does not
 * exist, so a view that bypasses the filter fails to compile instead of
 * quietly showing 2018.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { groupCoursesByTerm, type CourseGroups } from "@/src/canvas/terms";
import type { Course } from "@/src/types/canvas";

/** Where the "show other terms" preference lives. */
const SHOW_OTHER_KEY = "prefs.showOtherTerms";

export interface CourseGroupsState extends CourseGroups<Course> {
  /** Current term, plus the others when the toggle is on. What to render. */
  visible: Course[];
  showOther: boolean;
  setShowOther: (value: boolean) => void;
}

/**
 * Group courses by term and remember whether the user wants the old ones.
 *
 * The preference is persisted because a popup's context is destroyed every time
 * it closes; component state alone would reset the toggle on each open.
 */
export function useCourseGroups(courses: Course[], now: Date): CourseGroupsState {
  const [showOther, setShowOtherState] = useState(false);

  useEffect(() => {
    let cancelled = false;
    chrome.storage.local
      .get(SHOW_OTHER_KEY)
      .then((stored) => {
        if (!cancelled) setShowOtherState(stored[SHOW_OTHER_KEY] === true);
      })
      .catch(() => {
        /* Storage unavailable: default to hiding old terms. */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const setShowOther = useCallback((value: boolean) => {
    setShowOtherState(value);
    void chrome.storage.local.set({ [SHOW_OTHER_KEY]: value }).catch(() => {
      /* A preference that fails to persist is not worth an error. */
    });
  }, []);

  // Depends on `now` so a term rolling over mid-session re-partitions, the same
  // reason the due-date groupings do.
  const groups = useMemo(() => groupCoursesByTerm(courses, now), [courses, now]);

  return {
    ...groups,
    visible: showOther ? [...groups.current, ...groups.other] : groups.current,
    showOther,
    setShowOther,
  };
}
