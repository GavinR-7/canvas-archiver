/**
 * The personal layer.
 *
 * This is the first user-owned data in the project, so the tests lean on what
 * must not happen: an edit must not be lost by a refresh, a reorder must not
 * make a newly-appearing course vanish, and unhiding must not leave debris
 * behind.
 */

import { describe, expect, it } from "vitest";
import { withPersonalisation } from "@/src/lib/overlay-store";
import {
  EMPTY_PERSONAL_LAYER,
  applyOverlay,
  entityKey,
  personalisationFor,
  type PersonalLayer,
} from "@/src/types/overlay";

describe("entityKey", () => {
  it("namespaces by kind, so ids from different tables cannot collide", () => {
    // A module and an assignment can both be 4821993.
    expect(entityKey.module(4821993)).toBe("module:4821993");
    expect(entityKey.item(4821993)).toBe("item:4821993");
    expect(entityKey.module(1)).not.toBe(entityKey.course(1));
  });
});

describe("withPersonalisation", () => {
  it("merges rather than replaces", () => {
    let layer = withPersonalisation(EMPTY_PERSONAL_LAYER, "course:1", { order: 2 });
    layer = withPersonalisation(layer, "course:1", { hidden: true });

    expect(personalisationFor(layer, "course:1")).toEqual({ order: 2, hidden: true });
  });

  it("deletes the entry when the last edit is removed", () => {
    // Otherwise every course ever hidden leaves an empty {} behind forever.
    let layer = withPersonalisation(EMPTY_PERSONAL_LAYER, "course:1", { hidden: true });
    expect(Object.keys(layer.entities)).toEqual(["course:1"]);

    layer = withPersonalisation(layer, "course:1", { hidden: false });
    expect(layer.entities).toEqual({});
  });

  it("keeps other edits when one is cleared", () => {
    let layer = withPersonalisation(EMPTY_PERSONAL_LAYER, "course:1", { order: 0, hidden: true });
    layer = withPersonalisation(layer, "course:1", { hidden: false });

    expect(personalisationFor(layer, "course:1")).toEqual({ order: 0 });
  });

  it("does not mutate the layer it was given", () => {
    const before = withPersonalisation(EMPTY_PERSONAL_LAYER, "course:1", { hidden: true });
    const snapshot = JSON.stringify(before);
    withPersonalisation(before, "course:2", { hidden: true });

    expect(JSON.stringify(before)).toBe(snapshot);
  });

  it("reports no edits for an untouched entity rather than throwing", () => {
    expect(personalisationFor(EMPTY_PERSONAL_LAYER, "course:999")).toEqual({});
  });
});

describe("applyOverlay", () => {
  const items = [
    { id: 1, title: "Alpha" },
    { id: 2, title: "Beta" },
    { id: 3, title: "Gamma" },
  ];
  const keyOf = (item: { id: number }) => entityKey.course(item.id);

  const layerWith = (entities: PersonalLayer["entities"]): PersonalLayer => ({
    schemaVersion: 1, entities, ownTasks: [], dismissedCandidates: [],
  });

  it("is identity when there are no edits", () => {
    expect(applyOverlay(items, keyOf, EMPTY_PERSONAL_LAYER)).toEqual(items);
  });

  it("drops hidden entries", () => {
    const result = applyOverlay(items, keyOf, layerWith({ "course:2": { hidden: true } }));
    expect(result.map((i) => i.title)).toEqual(["Alpha", "Gamma"]);
  });

  it("applies a rename but keeps the entry", () => {
    const result = applyOverlay(items, keyOf, layerWith({ "course:1": { displayName: "Renamed" } }));
    expect(result[0]!.title).toBe("Renamed");
  });

  it("re-sorts by explicit order", () => {
    const result = applyOverlay(items, keyOf, layerWith({
      "course:3": { order: 0 }, "course:1": { order: 1 }, "course:2": { order: 2 },
    }));
    expect(result.map((i) => i.title)).toEqual(["Gamma", "Alpha", "Beta"]);
  });

  it("puts un-ordered entries after ordered ones, keeping their Canvas order", () => {
    // The important property: a course that appears in Canvas *after* the user
    // reordered must still show up, not vanish for lacking an order.
    const result = applyOverlay(items, keyOf, layerWith({ "course:3": { order: 0 } }));
    expect(result.map((i) => i.title)).toEqual(["Gamma", "Alpha", "Beta"]);
  });

  it("survives an order that refers to entities no longer present", () => {
    const result = applyOverlay(items, keyOf, layerWith({
      "course:99": { order: 0 }, "course:2": { order: 1 },
    }));
    expect(result.map((i) => i.title)).toEqual(["Beta", "Alpha", "Gamma"]);
  });
});
