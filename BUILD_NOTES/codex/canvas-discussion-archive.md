# Archive Canvas discussion posts and replies

The manual bulk preview now includes Canvas discussion topic entries and replies visible to the signed-in account. Each entry gets an additive HTML page with a stable source key. Attached Canvas files use the existing archive planner. A topic whose listing or continuation could not be read gets a warning in the preview even if its visible content can still be saved.

The feature uses the existing guarded GET paginator. It calls the reply endpoint when the entry reports more replies than its inline preview. A refused request keeps earlier archive files and any preview replies the current response supplied. The new requests apply only to the manual bulk preview.

## Verify

Run from extension/:

    npm ci --offline --no-audit --no-fund
    npm test -- tests/discussion-archive.test.ts
    npm run compile
    npm test
    npm run build
    git diff --check

The fixtures exercise real client pagination, saved attachment links and a permission-required response. Use the candidate extension's bulk preview in a signed-in profile before release. Access-restricted topics, undocumented payloads and exhausted pagination stay visible as warnings. Ed Discussion and Gradescope are separate sources.

## Rollback

Revert the merge commit or squashed commit and rebuild the extension. Existing archive files remain on disk.
