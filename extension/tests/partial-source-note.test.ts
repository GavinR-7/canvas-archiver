// T-2138 (f): a source that could not be read is a partial-source note listing what was skipped, not a red error banner.
// Only a signed-out session keeps its own amber "sign in" prompt.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { EMPTY_SNAPSHOT } from "@/src/lib/messages";
import Popup from "@/entrypoints/popup/App";
import Upcoming from "@/entrypoints/upcoming/App";

const state = vi.hoisted(() => ({ snapshot: {} as unknown }));
vi.mock("@/src/ui/useSnapshot", () => ({ useSnapshot: () => ({ snapshot: state.snapshot, loading: false, refreshing: false, refresh: () => {} }) }));
vi.mock("@/src/ui/useNow", () => ({ useNow: () => new Date("2026-10-25T12:00:00Z") }));

const strip = (html: string) => html.replace(/<[^>]+>/g, "");

describe("partial-source note", () => {
  const partial = {
    ...EMPTY_SNAPSHOT,
    error: { kind: "other" as const, message: "Canvas returned an unreadable planner collection." },
    gradescopeError: { kind: "network" as const, message: "Gradescope page layout changed." },
    skipped: ["ECE 3030: files, modules (access denied)", "Course 99: pages (not found)"],
  };

  it.each([["popup", Popup], ["upcoming", Upcoming]] as const)("%s lists what was skipped and shows no red banner", (_name, Page) => {
    state.snapshot = partial;
    const html = renderToStaticMarkup(createElement(Page));
    const text = strip(html);
    expect(text).toContain("Some sources were skipped");
    expect(text).toContain("ECE 3030: files, modules (access denied)");
    expect(text).toContain("Course 99: pages (not found)");
    expect(text).toContain("Gradescope page layout changed.");
    expect(text).not.toContain("Couldn't reach");
    expect(html).not.toMatch(/red-\d/);
  });

  it("a signed-out session still gets the sign-in prompt", () => {
    state.snapshot = { ...EMPTY_SNAPSHOT, error: { kind: "session-expired" as const, message: "Signed out." } };
    expect(strip(renderToStaticMarkup(createElement(Popup)))).toContain("Open Canvas and sign in");
  });

  it("nothing skipped and no errors renders no note", () => {
    state.snapshot = { ...EMPTY_SNAPSHOT };
    expect(strip(renderToStaticMarkup(createElement(Popup)))).not.toContain("Some sources were skipped");
  });
});
