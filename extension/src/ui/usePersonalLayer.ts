/**
 * React binding for the personal layer.
 *
 * Writes are optimistic: state updates immediately and the storage write follows.
 * Reordering by drag would feel broken with a round-trip in the middle, and a
 * failed write costs the user an arrangement rather than data.
 */

import { useCallback, useEffect, useState } from "react";
import { loadLayer, saveLayer, withPersonalisation } from "@/src/lib/overlay-store";
import { EMPTY_PERSONAL_LAYER, entityKey, type PersonalLayer } from "@/src/types/overlay";

export interface PersonalLayerState {
  layer: PersonalLayer;
  /** False until storage has been read, so the UI does not flash unhidden courses. */
  ready: boolean;
  setCourseHidden: (courseId: number, hidden: boolean) => void;
  /** Persist an explicit course order. Ids not listed keep their Canvas position. */
  setCourseOrder: (courseIds: number[]) => void;
  clearCourseOrder: () => void;
}

export function usePersonalLayer(): PersonalLayerState {
  const [layer, setLayer] = useState<PersonalLayer>(EMPTY_PERSONAL_LAYER);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void loadLayer().then((loaded) => {
      if (cancelled) return;
      setLayer(loaded);
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const setCourseHidden = useCallback(
    (courseId: number, hidden: boolean) => {
      setLayer((current) => {
        const next = withPersonalisation(current, entityKey.course(courseId), { hidden });
        void saveLayer(next).catch(() => {});
        return next;
      });
    },
    [],
  );

  const setCourseOrder = useCallback((courseIds: number[]) => {
    setLayer((current) => {
      let next = current;
      courseIds.forEach((courseId, index) => {
        next = withPersonalisation(next, entityKey.course(courseId), { order: index });
      });
      void saveLayer(next).catch(() => {});
      return next;
    });
  }, []);

  const clearCourseOrder = useCallback(() => {
    setLayer((current) => {
      let next = current;
      for (const key of Object.keys(current.entities)) {
        if (key.startsWith("course:")) {
          next = withPersonalisation(next, key, { order: undefined });
        }
      }
      void saveLayer(next).catch(() => {});
      return next;
    });
  }, []);

  return { layer, ready, setCourseHidden, setCourseOrder, clearCourseOrder };
}
