/**
 * The one way to read courses for display.
 *
 * Two filters stack here, and keeping them in one place is the point:
 *
 * 1. **Term.** Canvas reports old enrolments as `active` forever, so the raw
 *    list permanently contains a 2018 orientation module.
 * 2. **The personal layer.** Courses the user hid, and the order they chose.
 *
 * Every surface goes through this hook rather than through `snapshot.allCourses`.
 * That field is named awkwardly on purpose: the first version of the term filter
 * existed, was unit-tested, and was wired to nothing, because a field called
 * `courses` was too easy to reach for and render. A view that bypasses this hook
 * now fails to compile.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { groupCoursesByTerm, type CourseGroups } from "@/src/canvas/terms";
import type { Course } from "@/src/types/canvas";
import { entityKey, personalisationFor } from "@/src/types/overlay";
import { usePersonalLayer, type PersonalLayerState } from "./usePersonalLayer";

/** Where the "show other terms" preference lives. */
const SHOW_OTHER_KEY = "prefs.showOtherTerms";

export interface CourseGroupsState extends CourseGroups<Course> {
  /** Current term, minus hidden, in the user's order. This is what to render. */
  visible: Course[];
  /** Current-term courses the user has hidden, so they can be restored. */
  hidden: Course[];
  showOther: boolean;
  setShowOther: (value: boolean) => void;

  setCourseHidden: (courseId: number, hidden: boolean) => void;
  /** Persist the order of `visible` after a drag. */
  reorder: (courseIds: number[]) => void;
  /** Whether an explicit order has been set, so the UI can offer to reset it. */
  hasCustomOrder: boolean;
  resetOrder: () => void;
  /** For filtering tasks: a hidden course hides its work everywhere. */
  isCourseHidden: (courseId: number) => boolean;
  /** False until the overlay has loaded, to avoid flashing hidden courses. */
  ready: boolean;
  /**
   * The personal layer itself, for the parts of it that are not about courses —
   * manual tasks and the Gradescope mapping.
   *
   * Exposed through this hook rather than called separately because
   * `usePersonalLayer` holds state: two instances would drift apart, and a manual
   * task added in one would be invisible to the other until a reload.
   */
  personal: PersonalLayerState;
}

export function useCourseGroups(courses: Course[], now: Date): CourseGroupsState {
  const [showOther, setShowOtherState] = useState(false);
  const personal = usePersonalLayer();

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
    void chrome.storage.local.set({ [SHOW_OTHER_KEY]: value }).catch(() => {});
  }, []);

  // Depends on `now` so a term rolling over mid-session re-partitions, the same
  // reason the due-date groupings do.
  const groups = useMemo(() => groupCoursesByTerm(courses, now), [courses, now]);

  const { entities } = personal.layer;

  const { visible, hidden, hasCustomOrder } = useMemo(() => {
    const shownHere = showOther ? [...groups.current, ...groups.other] : groups.current;

    const shown: Course[] = [];
    const hiddenCourses: Course[] = [];
    let ordered = false;

    for (const course of shownHere) {
      const p = personalisationFor(personal.layer, entityKey.course(course.id));
      if (p.order !== undefined) ordered = true;
      if (p.hidden) hiddenCourses.push(course);
      else shown.push(course);
    }

    // An explicit order wins; anything without one keeps its Canvas position
    // *after* the ordered ones. A course newly appearing in Canvas therefore
    // shows up rather than vanishing because its siblings were reordered.
    shown.sort((a, b) => {
      const orderA = personalisationFor(personal.layer, entityKey.course(a.id)).order;
      const orderB = personalisationFor(personal.layer, entityKey.course(b.id)).order;
      if (orderA !== undefined && orderB !== undefined) return orderA - orderB;
      if (orderA !== undefined) return -1;
      if (orderB !== undefined) return 1;
      return 0;
    });

    return { visible: shown, hidden: hiddenCourses, hasCustomOrder: ordered };
    // `entities` rather than the whole layer: own-task edits must not reshuffle
    // the course list.
  }, [groups, showOther, entities, personal.layer]);

  const isCourseHidden = useCallback(
    (courseId: number) =>
      personalisationFor(personal.layer, entityKey.course(courseId)).hidden === true,
    [personal.layer],
  );

  return {
    ...groups,
    visible,
    hidden,
    showOther,
    setShowOther,
    setCourseHidden: personal.setCourseHidden,
    reorder: personal.setCourseOrder,
    hasCustomOrder,
    resetOrder: personal.clearCourseOrder,
    isCourseHidden,
    ready: personal.ready,
    personal,
  };
}
