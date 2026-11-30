import { afterEach, expect, it, vi } from "vitest";

const minute = 60_000;
const day = 24 * 60 * minute;
const now = Date.UTC(2026, 10, 30, 6);
type Alarm = { name: string; scheduledTime: number; periodInMinutes?: number };
type Changes = Record<string, chrome.storage.StorageChange>;

function browser(time: number, values: Map<string, unknown>, alarms = new Map<string, Alarm>()) {
  let onChange = (_changes: Changes, _area: string) => {};
  vi.spyOn(Date, "now").mockReturnValue(time);
  vi.stubGlobal("defineBackground", (setup: () => void) => setup());
  const clear = vi.fn(async (name: string) => alarms.delete(name));
  const create = vi.fn(async (name: string, info: chrome.alarms.AlarmCreateInfo) => {
    alarms.set(name, { name, scheduledTime: info.when ?? time + (info.delayInMinutes ?? 0) * minute, periodInMinutes: info.periodInMinutes });
  });
  vi.stubGlobal("chrome", {
    alarms: { get: async (name: string) => alarms.get(name), clear, create, onAlarm: { addListener: vi.fn() } },
    runtime: { onInstalled: { addListener: vi.fn() }, onMessage: { addListener: vi.fn() } },
    storage: {
      local: {
        get: async (key: string) => ({ [key]: values.get(key) }),
        set: async (entries: Record<string, unknown>) => { for (const [key, v] of Object.entries(entries)) values.set(key, v); },
        remove: async (key: string) => { values.delete(key); },
      },
      onChanged: { addListener: (fn: typeof onChange) => { onChange = fn; } },
    },
  });
  return { alarms, values, clear, create, change(key: string, value: unknown) {
    const oldValue = values.get(key);
    values.set(key, value);
    onChange({ [key]: { oldValue, newValue: value } }, "local");
  } };
}

const enabled = () => new Map<string, unknown>([
  ["feed.settings", { enabled: true, hour: 18 }],
  ["archive.schedule", { frequency: "daily", location: "folder", courseIds: null }],
]);

async function startWorker() {
  vi.resetModules();
  await import("@/entrypoints/background");
  await new Promise(resolve => setTimeout(resolve, 0));
}

async function firstBoot() {
  const first = browser(now, enabled());
  await startWorker();
  await vi.waitFor(() => expect(first.alarms.size).toBe(3));
  return first;
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("preserves all scheduled times when the worker restarts with existing alarms", async () => {
  const first = await firstBoot();
  const original = structuredClone(first.alarms);
  const restart = browser(now + 15_000, first.values, first.alarms);
  await startWorker();
  expect(restart.alarms).toEqual(original);
  expect(restart.clear).not.toHaveBeenCalled();
  expect(restart.create).not.toHaveBeenCalled();
});

it("restores missing alarms to the same instants after a browser restart", async () => {
  const first = await firstBoot();
  const original = structuredClone(first.alarms);
  const restart = browser(now + 15_000, first.values);
  await startWorker();
  await vi.waitFor(() => expect(restart.alarms.size).toBe(3));
  expect(restart.alarms).toEqual(original);
});

it("recovers the original cadence if the saved archive time elapsed while the browser was closed", async () => {
  const first = await firstBoot();
  const prior = first.alarms.get("archive-schedule")!;
  const restart = browser(prior.scheduledTime + 45 * minute, first.values);
  await startWorker();
  expect(restart.alarms.get("archive-schedule")?.scheduledTime).toBe(prior.scheduledTime + day);
});

it("preserves cadence for destination-only edits, reschedules frequency edits and keeps off disabled", async () => {
  const first = await firstBoot();
  const prior = first.alarms.get("archive-schedule");
  first.create.mockClear();
  first.change("archive.schedule", { frequency: "daily", location: "downloads", courseIds: [1] });
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(first.create).not.toHaveBeenCalled();
  expect(first.alarms.get("archive-schedule")).toEqual(prior);
  first.change("archive.schedule", { frequency: "weekly", location: "downloads", courseIds: [1] });
  await vi.waitFor(() => expect(first.alarms.get("archive-schedule")?.periodInMinutes).toBe(7 * 24 * 60));
  first.change("archive.schedule", { frequency: "off", location: "downloads", courseIds: [1] });
  await vi.waitFor(() => expect(first.alarms.has("archive-schedule")).toBe(false));
  const restart = browser(now + 15_000, first.values);
  await startWorker();
  expect(restart.alarms.has("archive-schedule")).toBe(false);
});

it("completes a feed hour change interrupted after saving the intent and before replacing the alarm", async () => {
  const first = await firstBoot();
  const prior = first.alarms.get("nightly-feed")!;
  const consoleSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  first.create.mockRejectedValueOnce(new Error("synthetic restart before native replacement"));
  first.change("feed.settings", { enabled: true, hour: 20 });
  await vi.waitFor(() => expect(consoleSpy).toHaveBeenCalled());
  const intent = first.values.get("alarm.checkpoint.nightly-feed") as { scheduledTime: number };
  expect(intent?.scheduledTime).not.toBe(prior.scheduledTime);
  expect(first.alarms.get("nightly-feed")).toEqual(prior);
  const restart = browser(now + 15_000, first.values, first.alarms);
  await startWorker();
  expect(restart.alarms.get("nightly-feed")?.scheduledTime).toBe(intent.scheduledTime);
});
