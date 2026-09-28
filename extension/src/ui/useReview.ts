/**
 * The "Needs review" list, and what confirming one does.
 *
 * Classification happens here rather than in the service worker, and that is the whole
 * reason this hook exists: the proposals are frozen in the snapshot, but what they
 * *mean* depends on the live task list. Confirm one and the others reclassify
 * immediately — a second announcement about the same exam stops being a proposal the
 * moment the first is accepted, without waiting half an hour for a refresh.
 */

import { useCallback, useMemo } from "react";
import { classifyCandidates, type ReviewCandidate } from "@/src/review/classify";
import { formToOwnTask, isoToLocal, type TaskFormValues } from "@/src/lib/manual-tasks";
import type { Snapshot } from "@/src/lib/messages";
import { entityKey } from "@/src/types/overlay";
import type { CourseGroupsState } from "./useCourseGroups";
import type { TasksState } from "./useTasks";

export interface ReviewState {
  candidates: ReviewCandidate[];
  count: number;
  /** Turn a proposal into a task, or into a due-date correction. */
  confirm: (candidate: ReviewCandidate, edited: TaskFormValues) => void;
  /** Reject it. Never offered again. */
  dismiss: (candidate: ReviewCandidate) => void;
  /** Form values pre-filled from a proposal, for the editable fields. */
  formValuesFor: (candidate: ReviewCandidate) => TaskFormValues;
}

export function useReview(
  snapshot: Snapshot,
  groups: CourseGroupsState,
  tasks: TasksState,
): ReviewState {
  const { personal } = groups;
  const dismissed = personal.layer.dismissedCandidates;
  const raw = snapshot.reviewCandidates;

  const candidates = useMemo(
    () => classifyCandidates(raw, tasks.all, new Set(dismissed)),
    [raw, tasks.all, dismissed],
  );

  const formValuesFor = useCallback((candidate: ReviewCandidate): TaskFormValues => {
    const { date, time } = isoToLocal(candidate.suggested.dueAt);
    return {
      title: candidate.suggested.title,
      date,
      // An unstated time is left blank rather than shown as 11:59 PM, so the field
      // reads as the open question it is.
      time: candidate.suggested.hasTime ? time : "",
      courseId: candidate.courseId || null,
      kind: candidate.suggested.kind,
      location: candidate.suggested.location ?? "",
      notes: candidate.suggested.notes ?? "",
    };
  }, []);

  const confirm = useCallback(
    (candidate: ReviewCandidate, edited: TaskFormValues) => {
      const classification = candidate.classification;

      /*
       * A change to something already tracked updates *that* task, rather than adding a
       * second one beside it. Which mechanism depends on what the task is:
       *
       * - A manual task is the user's own record; it is edited directly.
       * - A Canvas or Gradescope task cannot be written to — not by this extension, not
       *   ever — so the new date is stored as a personal override on top of the mirror.
       */
      if (classification.kind === "date-change") {
        const dueAt = formToOwnTask(edited).dueAt;
        if (!dueAt) return;

        const manualId = classification.taskId.startsWith("manual:")
          ? classification.taskId.slice("manual:".length)
          : null;

        if (manualId) {
          const existing = personal.layer.ownTasks.find((task) => task.id === manualId);
          if (existing) {
            personal.saveOwnTask({
              ...existing,
              dueAt,
              updatedAt: new Date().toISOString(),
            });
          }
        } else {
          personal.setDueAtOverride(
            entityKey.task(classification.taskId),
            dueAt,
            classification.from,
          );
        }

        // The proposal has been acted on, so it should not come back — the task now
        // matches it, but only until someone edits the date again.
        personal.dismissCandidate(candidate.id);
        return;
      }

      personal.saveOwnTask({
        ...formToOwnTask(edited),
        // Provenance, so six weeks later "why do I think the prelim is on the 29th?"
        // has an answer that points at the sentence.
        provenance: {
          candidateId: candidate.id,
          sourceTitle: candidate.source.title,
          sourceUrl: candidate.source.url,
          sentence: candidate.sentence,
          confirmedAt: new Date().toISOString(),
        },
      });
      personal.dismissCandidate(candidate.id);
    },
    [personal],
  );

  const dismiss = useCallback(
    (candidate: ReviewCandidate) => personal.dismissCandidate(candidate.id),
    [personal],
  );

  return { candidates, count: candidates.length, confirm, dismiss, formValuesFor };
}
