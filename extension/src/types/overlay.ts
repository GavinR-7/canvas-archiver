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

import type { IsoTimestamp, TaskKind } from "./canvas";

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
}

/** A task the user created, with no Canvas counterpart. */
export interface OwnTask {
  id: string;
  title: string;
  dueAt: IsoTimestamp | null;
  /** Optional association with a Canvas course. */
  courseId: number | null;
  /** Mirrors Canvas task kinds so both can share one list. */
  kind: TaskKind | "note";
  done: boolean;
  createdAt: IsoTimestamp;
}

export interface PersonalLayer {
  schemaVersion: 1;
  entities: Record<string, Personalisation>;
  ownTasks: OwnTask[];
}

export const EMPTY_PERSONAL_LAYER: PersonalLayer = {
  schemaVersion: 1,
  entities: {},
  ownTasks: [],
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
