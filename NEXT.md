# NEXT

Public roadmap for the Chrome extension (`extension/`). The Python CLI in `cli/` is frozen.

## Principles for every change

- Local-first. No backend, no account, no telemetry. Anything that leaves the machine is opt-in and uses the user's own credentials.
- Read-only toward Canvas, Gradescope and Ed. GET only, origin-checked.
- Each change ships with unit tests on the pure logic, `npm run compile && npm test && npm run build` green, and an honest note on what was not verified against a live account.
- `Task` is the shared contract (`extension/src/types/canvas.ts`). A new source adds a `TaskSource`, not a new list.

## Where it stands

Built and unit-tested (523 tests): popup, Upcoming (Canvas, Gradescope, Ed, syllabus and manual exam dates), incremental course-file archive with per-course manifests, course browser, optional due-date sync to a GitHub repo, week schedule, and course chat (keyword Find mode, or your own Anthropic key). Details are in [`README.md`](README.md) and [`docs/V2_SPEC.md`](docs/V2_SPEC.md).

## Next up

1. **Verify on a live account:** Gradescope parser (fixtures are reconstructed, not captured), Ed endpoints, syllabus date extractor, chat model call. Replace the reconstructed Gradescope fixture with a redacted capture.
2. **Grades view:** per-course current grade and per-assignment scores, with a what-if calculator across Canvas and Gradescope in one place, computed locally.
3. **Chat over files:** PDFs and slides are not read yet; chat covers Canvas text only. Measure answer correctness on a small hand-written question set and publish the number.
4. **Other schools:** the Canvas origin is one config value; making it user-selectable needs optional host permissions.
5. **Demo assets:** a short screen recording from synthetic data, and CI with a test badge.
6. **Chrome Web Store:** listing is drafted in `docs/STORE_LISTING.md`; publication is not decided.
