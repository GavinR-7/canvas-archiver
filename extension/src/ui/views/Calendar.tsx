/**
 * Calendar — deliberately a placeholder.
 *
 * The nav slot exists so the shape of the app is settled before it is filled.
 * It gets its own design pass in a later milestone; a half-built month grid now
 * would be harder to replace than an honest empty state.
 */

export function CalendarView() {
  return (
    <div className="grid min-h-[380px] place-items-center text-center">
      <div>
        <p className="text-xs font-semibold text-zinc-600 dark:text-zinc-300">
          Calendar comes later
        </p>
        <p className="mt-1 max-w-[42ch] text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
          Out of scope for this milestone. The nav slot is here so the shape of
          the app is settled before it is filled.
        </p>
      </div>
    </div>
  );
}
