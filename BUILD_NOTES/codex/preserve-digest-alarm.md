# Preserve the extension’s recurring alarms

## VERIFIED

- Remote main at this branch point: `aae28fba29b7dff800201611506afa427fbe5a71`.
- The previous startup unconditionally cleared and recreated the feed and archive alarms. The refresh alarm already checked for its presence, but a missing refresh alarm started a new interval. Tests against the unchanged base returned **4 failed**. In the restart fixtures, the old archive instant moved 15 seconds on restart and 45 minutes after an expired checkpoint.
- The worker now adopts an existing matching alarm without rescheduling it. It saves an absolute scheduled time with its cadence, restores a missing alarm to that instant, and advances an expired instant by whole periods. Changing the archive destination or courses keeps its cadence. An actual interval/hour change replaces it, and opting out removes the matching alarm and checkpoint. The refresh alarm uses the same reconciliation.
- A rejected native alarm replacement retains the pending new time. An independent review regression proved the old hour was silently reused (1 failed, 4 filtered); the fixed worker completes the replacement after restart.
- The tests reopen the worker with existing alarms and simulate a full browser restart with the alarm store empty and site-local storage intact.
- Installed Chromium, an unpacked test build, and a fresh offline browser profile verified worker stop/start, full browser restart, and full restart after removing all three Chrome alarm entries. Each preserved the three exact scheduled times. No personal browser profile, accounts, extension pages with real data, or network services were used.

```text
Base:  Test Files 1 failed (1)  |  Tests 4 failed (4)
Fixed: Test Files 40 passed (40)  |  Tests 503 passed (503)
npm run compile: tsc --noEmit, exit 0
npm run build: Chrome MV3, exit 0
PASS Chrome reported a stopped then running worker, all three scheduledTime values unchanged.
PASS full browser close/reopen with same synthetic profile, all three scheduledTime values unchanged.
PASS full browser close/reopen with alarms removed, all three restored exactly from persisted checkpoints.
git diff --check: exit 0
```

## INFERRED

The recovered cadence depends on Chrome preserving the extension's local storage. A fresh installation with neither an alarm nor a saved checkpoint establishes its initial cadence. If the saved instant passed while no alarm existed, recovery moves to the next scheduled occurrence. Browser sleep behavior, daylight-saving changes to a repeating 24-hour alarm, and the timing of an actual coursework sync need separate evidence. [Chrome alarms documentation](https://developer.chrome.com/docs/extensions/reference/api/alarms#persistence)
