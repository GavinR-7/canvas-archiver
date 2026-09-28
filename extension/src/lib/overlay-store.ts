/**
 * Persistence for the personal layer.
 *
 * This is the first thing in the project that stores a user's *own* data rather
 * than a cache of Canvas's. Two consequences:
 *
 * - **It is never discarded.** `clearSnapshot` wipes the Canvas cache because it
 *   can always be refetched; the overlay cannot, so it lives under its own key
 *   and survives that.
 * - **It is migrated, not reset.** An unrecognised `schemaVersion` returns the
 *   empty layer rather than throwing, so a future format change degrades to
 *   "your arrangement is gone" instead of "the extension is broken". The version
 *   is checked so a migration has somewhere to hook in.
 */

import {
  EMPTY_PERSONAL_LAYER,
  type PersonalLayer,
  type Personalisation,
} from "@/src/types/overlay";

const LAYER_KEY = "personal.layer.v1";

export async function loadLayer(): Promise<PersonalLayer> {
  try {
    const stored = await chrome.storage.local.get(LAYER_KEY);
    const layer = stored[LAYER_KEY] as PersonalLayer | undefined;
    if (!layer || layer.schemaVersion !== 1) return EMPTY_PERSONAL_LAYER;
    return {
      schemaVersion: 1,
      entities: layer.entities ?? {},
      ownTasks: layer.ownTasks ?? [],
      // Defaulted rather than required, so a layer stored before the review scanner
      // existed loads without a migration step.
      dismissedCandidates: layer.dismissedCandidates ?? [],
    };
  } catch {
    return EMPTY_PERSONAL_LAYER;
  }
}

export async function saveLayer(layer: PersonalLayer): Promise<void> {
  await chrome.storage.local.set({ [LAYER_KEY]: layer });
}

/**
 * Merge edits into one entity's personalisation.
 *
 * Keys whose personalisation becomes empty are deleted rather than left as `{}`,
 * so unhiding a course and then reordering does not accumulate dead entries for
 * every course ever touched.
 */
export function withPersonalisation(
  layer: PersonalLayer,
  key: string,
  patch: Personalisation,
): PersonalLayer {
  const merged: Personalisation = { ...layer.entities[key], ...patch };

  for (const [field, value] of Object.entries(merged)) {
    if (value === undefined || value === false) {
      delete merged[field as keyof Personalisation];
    }
  }

  const entities = { ...layer.entities };
  if (Object.keys(merged).length === 0) delete entities[key];
  else entities[key] = merged;

  return { ...layer, entities };
}
