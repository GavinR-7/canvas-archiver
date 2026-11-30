# Canvas Downloads completion and attachment links

Branch: `codex/canvas-downloads-fix`. Base: `aae28fba29b7dff800201611506afa427fbe5a71`.

## VERIFIED

- The previous Downloads-only sink finished the item as soon as Chrome returned a download ID. The new path waits for a matching completed item and uses Chrome’s final size and name. An interruption or missing terminal record reports a failure and leaves no new successful archive result. Chrome documents download initiation and file completion separately. [Chrome Downloads API](https://developer.chrome.com/docs/extensions/reference/api/downloads#method-download)
- Pages with attachments render after the attachment transfers finish. A file saved to the selected archive gets a local link. A failed or separately downloaded attachment keeps an online Canvas link. A Downloads-only page can link to a companion download by its confirmed collision-safe name. This changes archive transfers and summaries, leaving scheduler code outside the branch.

- A page-only resave keeps an already archived attachment link when the current plan and manifest agree on the file version and path and the selected archive still reports the expected byte length. A missing, stale, shortened or unverifiable file keeps its Canvas link. The check uses the archive's existing manifest store and file handle. It does not redownload the unselected file.

### Test output

```text
Base plus identical regression file: npm test -- tests/archive-downloads.test.ts --no-color
Test Files  1 failed (1)
Tests       6 failed (6)
exit 1 (expected)

Initial draft 122b2674: npm test -- --no-color
Test Files  40 passed (40)
Tests       504 passed (504)
exit 0

Initial draft 122b2674 + final page-only regression file:
Test Files  1 failed (1)
Tests       1 failed | 10 passed (11)
exit 1 (expected)

Updated draft: focused test files 4 passed, 62 tests passed

Updated draft: npm test -- --no-color
Test Files  40 passed (40)
Tests       509 passed (509)
exit 0

Candidate: npm run compile
> tsc --noEmit
exit 0

Candidate: npm run build
✔ Finished (Chrome MV3, 2.07 MB)
exit 0

Candidate: git diff --check
exit 0
```

The synthetic fixtures use the real extension runner and archive manifest parser. The directory capability is simulated.

## INFERRED / manual gate

Chrome should behave the same in Gavin’s current profile. The remaining checks are actual file presence, the profile’s configured download directory, and how its archive viewer opens links. A completed download notification proves a transfer finished at that time. The readback checks file length at the confirmed path. It does not recompute the file hash.

### Gavin’s 4½-minute manual check

This is a reconstructed Downloads check. If the earlier stopwatch script is available, use it and attach the same results. Use the isolated candidate build and an existing session. Stop and report a step as blocked if a login appears or if a transfer cannot finish during the observation window.

| Time | What to do | What success looks like |
| --- | --- | --- |
| 0:00–0:30 | Load the draft build using Chrome’s **Load unpacked**, then open **Course browser**. Pick one assignment with an ordinary small attachment. | The extension opens. Record the candidate commit. |
| 0:30–1:30 | Select the assignment HTML and its attachment. Save to a disposable archive subfolder. Open the saved HTML in Chrome and click its attachment. Then save again with only the HTML selected. | The attachment opens locally both times. The archive reports the actual save. |
| 1:30–2:30 | If you have a known file that falls back to Downloads, repeat using that file and its page. Keep the candidate archive separate from browser Downloads. | The archive reports the actual Downloads filename. The saved page keeps the Canvas link instead of pointing at a missing sibling. |
| 2:30–3:30 | If **Save to Downloads instead** appears, choose it for the same small file twice. Check the Chrome-configured Downloads location. | The original remains, the second file has a collision suffix, and the result lists the actual filename. If the assignment page also went to Downloads, its link follows the confirmed sibling. |
| 3:30–4:30 | If a transfer is still in progress and can be safely canceled, cancel it in Chrome. Write down each row’s result. | An interrupted transfer reports failure. Share pass, fail or blocked for each row and the reason. Keep course content, absolute paths and signed URLs private. |

**Owner:** Gavin performs the checks. The Canvas draft owner incorporates the results while the pull request is still draft.
