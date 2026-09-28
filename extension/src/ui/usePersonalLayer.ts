/**
 * React binding for the personal layer.
 *
 * Writes are optimistic: state updates immediately and the storage write follows.
 * Reordering by drag would feel broken with a round-trip in the middle, and a
 * failed write costs the user an arrangement rather than data.
 */

import { useCallback, useEffect, useState } from "react";
import { loadLayer, saveLayer, withPersonalisation } from "@/src/lib/overlay-store";
import {
  EMPTY_PERSONAL_LAYER,
  entityKey,
  type EntityKey,
  type OwnTask,
  type PersonalLayer,
} from "@/src/types/overlay";

export interface PersonalLayerState {
  layer: PersonalLayer;
  /** False until storage has been read, so the UI does not flash unhidden courses. */
  ready: boolean;
  setCourseHidden: (courseId: number, hidden: boolean) => void;
  /** Persist an explicit course order. Ids not listed keep their Canvas position. */
  setCourseOrder: (courseIds: number[]) => void;
  clearCourseOrder: () => void;
  /**
   * Set or clear the Gradescope course this Canvas course maps to.
   *
   * `undefined` restores automatic matching; `null` asserts "no Gradescope
   * course", which is how a wrong automatic match is silenced.
   */
  setGradescopeCourse: (courseId: number, gradescopeCourseId: string | null | undefined) => void;
  saveOwnTask: (task: OwnTask) => void;
  deleteOwnTask: (ownTaskId: string) => void;
  setOwnTaskDone: (ownTaskId: string, done: boolean) => void;
  /** Reject a review proposal. It is never offered again. */
  dismissCandidate: (candidateId: string) => void;
  /** Offer every dismissed proposal again. */
  clearDismissedCandidates: () => void;
  /** Accept a proposed due date for an existing task, as a personal override. */
  setDueAtOverride: (entity: EntityKey, dueAt: string, from: string | null) => void;
  /** Drop an override, restoring whatever Canvas or Gradescope says. */
  clearDueAtOverride: (entity: EntityKey) => void;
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

  const setGradescopeCourse = useCallback(
    (courseId: number, gradescopeCourseId: string | null | undefined) => {
      setLayer((current) => {
        const next = withPersonalisation(current, entityKey.course(courseId), {
          gradescopeCourseId,
        });
        void saveLayer(next).catch(() => {});
        return next;
      });
    },
    [],
  );

  /** Insert or replace by id, so the same function serves Add and Edit. */
  const saveOwnTask = useCallback((task: OwnTask) => {
    setLayer((current) => {
      const existing = current.ownTasks.findIndex((candidate) => candidate.id === task.id);
      const ownTasks = [...current.ownTasks];
      if (existing === -1) ownTasks.push(task);
      else ownTasks[existing] = task;

      const next = { ...current, ownTasks };
      void saveLayer(next).catch(() => {});
      return next;
    });
  }, []);

  const deleteOwnTask = useCallback((ownTaskId: string) => {
    setLayer((current) => {
      const next = {
        ...current,
        ownTasks: current.ownTasks.filter((task) => task.id !== ownTaskId),
      };
      void saveLayer(next).catch(() => {});
      return next;
    });
  }, []);

  const setOwnTaskDone = useCallback((ownTaskId: string, done: boolean) => {
    setLayer((current) => {
      const next = {
        ...current,
        ownTasks: current.ownTasks.map((task) =>
          task.id === ownTaskId
            ? { ...task, done, updatedAt: new Date().toISOString() }
            : task,
        ),
      };
      void saveLayer(next).catch(() => {});
      return next;
    });
  }, []);

  const dismissCandidate = useCallback((candidateId: string) => {
    setLayer((current) => {
      if (current.dismissedCandidates.includes(candidateId)) return current;
      const next = {
        ...current,
        dismissedCandidates: [...current.dismissedCandidates, candidateId],
      };
      void saveLayer(next).catch(() => {});
      return next;
    });
  }, []);

  const clearDismissedCandidates = useCallback(() => {
    setLayer((current) => {
      const next = { ...current, dismissedCandidates: [] };
      void saveLayer(next).catch(() => {});
      return next;
    });
  }, []);

  const setDueAtOverride = useCallback(
    (entity: EntityKey, dueAt: string, from: string | null) => {
      setLayer((current) => {
        const next = withPersonalisation(current, entity, {
          dueAtOverride: dueAt,
          dueAtOverrideFrom: from,
        });
        void saveLayer(next).catch(() => {});
        return next;
      });
    },
    [],
  );

  const clearDueAtOverride = useCallback((entity: EntityKey) => {
    setLayer((current) => {
      const next = withPersonalisation(current, entity, {
        dueAtOverride: undefined,
        dueAtOverrideFrom: undefined,
      });
      void saveLayer(next).catch(() => {});
      return next;
    });
  }, []);

  return {
    layer,
    ready,
    setCourseHidden,
    setCourseOrder,
    clearCourseOrder,
    setGradescopeCourse,
    saveOwnTask,
    deleteOwnTask,
    setOwnTaskDone,
    dismissCandidate,
    clearDismissedCandidates,
    setDueAtOverride,
    clearDueAtOverride,
  };
}
