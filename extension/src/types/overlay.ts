/**
 * The personal layer.
 *
 * Canvas data is a read-only mirror: it is fetched, normalised and never
 * edited. Anything the user wants to change about it — hiding a module,
 * renaming an item, reordering, their own notes and tasks — lives in a separate
 * overlay keyed by a stable entity id, and is merged over the mirror at read
 * time.
 *
 * Keeping the two apart is what makes both possible at once. A refresh can
 * replace the entire Canvas mirror without touching a single user edit, and a
 * user edit can never corrupt or diverge from what Canvas actually said.
 *
 * The editing UI is not built yet (out of scope for Milestone 2). These types
 * and the storage shape exist now so the data model does not have to be
 * retrofitted later.
 */

import type { IsoTimestamp } from "./canvas";

/** Kinds a user may pick when entering a task by hand. */
export const MANUAL_TASK_KINDS = ["exam", "quiz", "assignment", "other"] as const;
export type ManualTaskKind = (typeof MANUAL_TASK_KINDS)[number];

/**
 * A stable, type-qualified key for anything personalisable.
 *
 * Type-qualified because Canvas ids are only unique within a type: a module and
 * an assignment can both be 4821993. `"module:4821993"` and
 * `"assignment:4821993"` cannot collide.
 */
export type EntityKey =
  | `course:${number}`
  | `module:${number}`
  | `item:${number}`
  | `file:${number}`
  | `task:${string}`;

export const entityKey = {
  course: (id: number) => `course:${id}` as EntityKey,
  module: (id: number) => `module:${id}` as EntityKey,
  /** Module *item* id, not the id of the content it points at. */
  item: (id: number) => `item:${id}` as EntityKey,
  file: (id: number) => `file:${id}` as EntityKey,
  task: (id: string) => `task:${id}` as EntityKey,
};

/** User edits applied over one Canvas entity. All fields optional. */
export interface Personalisation {
  /** Hidden from the user's own views. Still archived; never deleted. */
  hidden?: boolean;
  /** Replaces the Canvas title in the UI. The original is always kept. */
  displayName?: string;
  /** Manual sort position within its parent, overriding Canvas order. */
  order?: number;
  note?: string;
  pinned?: boolean;
  /** Colour override for a course dot. */
  color?: string;
  /**
   * Which Gradescope course this Canvas course corresponds to.
   *
   * Three distinct states, and the difference matters. `undefined` means "match
   * it automatically", which is the default and what almost every course wants.
   * A string id is a manual override. Explicit `null` means "this course has no
   * Gradescope counterpart" — a real answer, and the only way to silence a wrong
   * automatic match without inventing a second flag.
   */
  gradescopeCourseId?: string | null;
  /**
   * A due date the user has accepted from a "Needs review" proposal.
   *
   * Applied over the Canvas value at read time — never written back, because this
   * extension cannot write to Canvas and never will. It exists because the case is
   * real and common: an instructor announces "HW4 is extended to Wednesday" and does
   * not update the assignment, so Canvas keeps reporting the old deadline. The overlay
   * is the only honest place to record that the announcement is the truth.
   */
  dueAtOverride?: IsoTimestamp;
  /** What the source said before the override, so the change can be explained. */
  dueAtOverrideFrom?: IsoTimestamp | null;
}

/**
 * A task the user created, with no Canvas counterpart.
 *
 * The obvious case is an exam: Cornell announces one in lecture, it exists on no
 * Canvas page, and it is the most important date of the term. Canvas cannot be
 * told about it — this extension never writes — so it lives here.
 *
 * Stored in the personal layer, which means it survives `Clear local data` and
 * every refresh: the Canvas mirror is disposable, this is not.
 */
export interface OwnTask {
  id: string;
  title: string;
  /** Stored as ISO UTC, exactly like Canvas's, so one code path renders both. */
  dueAt: IsoTimestamp | null;
  /** Optional association with a Canvas course, for the colour and the label. */
  courseId: number | null;
  kind: ManualTaskKind;
  /** Where it happens — a lecture hall, a Zoom link. Optional and free text. */
  location: string | null;
  notes: string | null;
  done: boolean;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
  /** Present when this task was confirmed from a "Needs review" proposal. */
  provenance?: TaskProvenance;
}

/** A task kind is only editable when it is one of the manual ones. */
export function isManualTaskKind(value: string): value is ManualTaskKind {
  return (MANUAL_TASK_KINDS as readonly string[]).includes(value);
}

/**
 * Where a manual task came from, when it came from a review proposal.
 *
 * Kept so a confirmed task can still be traced to the sentence that produced it. Six
 * weeks later, "why do I think the prelim is on the 29th?" has an answer, and if the
 * extractor misread something the evidence is right there rather than lost.
 */
export interface TaskProvenance {
  candidateId: string;
  sourceTitle: string;
  sourceUrl: string;
  /** The sentence it was read from, verbatim. */
  sentence: string;
  confirmedAt: IsoTimestamp;
}

export interface PersonalLayer {
  schemaVersion: 1;
  entities: Record<string, Personalisation>;
  ownTasks: OwnTask[];
  /**
   * Review candidates the user has rejected, by id.
   *
   * Never proposed again — that is what the stable candidate id exists to make possible.
   * A scanner that re-proposes something you have already said no to is one you stop
   * reading, and then it has cost you the proposal that mattered.
   */
  dismissedCandidates: string[];
}

export const EMPTY_PERSONAL_LAYER: PersonalLayer = {
  schemaVersion: 1,
  entities: {},
  ownTasks: [],
  dismissedCandidates: [],
};

/** Read the overlay for one entity. Absent means "no edits", not an error. */
export function personalisationFor(
  layer: PersonalLayer,
  key: EntityKey,
): Personalisation {
  return layer.entities[key] ?? {};
}

/**
 * Apply the overlay to a list of Canvas entities.
 *
 * Hidden entries are dropped, `displayName` wins over the Canvas title, and
 * `order` — when present on any member — re-sorts. Entries without an explicit
 * order keep their Canvas position, after the explicitly-ordered ones.
 */
export function applyOverlay<T extends { title: string }>(
  items: T[],
  keyOf: (item: T) => EntityKey,
  layer: PersonalLayer,
): T[] {
  const decorated = items
    .map((item, index) => ({ item, index, p: personalisationFor(layer, keyOf(item)) }))
    .filter(({ p }) => p.hidden !== true);

  decorated.sort((a, b) => {
    const orderA = a.p.order ?? Number.MAX_SAFE_INTEGER;
    const orderB = b.p.order ?? Number.MAX_SAFE_INTEGER;
    return orderA !== orderB ? orderA - orderB : a.index - b.index;
  });

  return decorated.map(({ item, p }) =>
    p.displayName ? { ...item, title: p.displayName } : item,
  );
}
