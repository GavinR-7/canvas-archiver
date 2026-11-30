const MINUTE_MS = 60_000;

interface Schedule {
  cadence: string;
  periodInMinutes: number;
  initialTime: (now: number) => number;
}

interface Checkpoint {
  cadence: string;
  scheduledTime: number;
  pending?: true;
}

function validTime(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= Number.MAX_SAFE_INTEGER;
}

function readCheckpoint(value: unknown): Checkpoint | undefined {
  if (!value || typeof value !== "object") return;
  const record = value as Partial<Checkpoint>;
  if (typeof record.cadence !== "string" || !validTime(record.scheduledTime)) return;
  return { cadence: record.cadence, scheduledTime: record.scheduledTime, ...(record.pending === true ? {pending:true} : {}) };
}

/** Move an expired occurrence forward on its original cadence. */
function nextOccurrence(at: number, now: number, periodMs: number): number {
  if (at > now) return at;
  return at + (Math.floor((now - at) / periodMs) + 1) * periodMs;
}

/** Serialize startup and settings changes for this alarm within the worker. */
export function recurringAlarm(name: string, getSchedule: () => Promise<Schedule | null>) {
  const key = "alarm.checkpoint." + name;
  let queued = Promise.resolve();
  async function reconcile() {
    const schedule = await getSchedule();
    const existing = await chrome.alarms.get(name);
    const stored = readCheckpoint((await chrome.storage.local.get(key))[key]);

    if (schedule === null) {
      if (existing) await chrome.alarms.clear(name);
      if (stored) await chrome.storage.local.remove(key);
      return;
    }

    // An older installation can adopt its existing alarm on first startup.
    // Once recorded, a changed cadence is a deliberate reset.
    const matching = stored?.cadence === schedule.cadence;
    const now = Date.now();
    if (existing?.periodInMinutes === schedule.periodInMinutes && (matching || !stored) &&
        validTime(existing.scheduledTime) && (!stored?.pending || stored.scheduledTime === existing.scheduledTime)) {
      if (!matching || stored.pending || stored.scheduledTime !== existing.scheduledTime) {
        await chrome.storage.local.set({ [key]: { cadence: schedule.cadence, scheduledTime: existing.scheduledTime } satisfies Checkpoint });
      }
      return;
    }

    const periodMs = schedule.periodInMinutes * MINUTE_MS;
    const when = matching ? nextOccurrence(stored.scheduledTime, now, periodMs) : schedule.initialTime(now);
    // A previously installed alarm can have the same period but a different
    // hour. Keep the new intent pending until Chrome accepts its replacement.
    const checkpoint = { cadence: schedule.cadence, scheduledTime: when };
    await chrome.storage.local.set({ [key]: { ...checkpoint, pending: true } satisfies Checkpoint });
    await chrome.alarms.create(name, { when, periodInMinutes: schedule.periodInMinutes });
    await chrome.storage.local.set({ [key]: checkpoint });
  }

  return () => {
    queued = queued.then(reconcile).catch((error: unknown) => {
      console.warn("[canvas-archiver] could not reconcile " + name, error);
    });
    return queued;
  };
}
