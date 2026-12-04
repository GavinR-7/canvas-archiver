# Discover a student's own Gradescope submission ZIP links

The helper in extension/src/gradescope/own-submissions.ts accepts one explicitly selected course, a caller-supplied page reader, and optional lower limits. Its defaults are 30 inspected submission pages and a 30-second total deadline.

Provide a reader that uses the student's authorized Gradescope session for GET requests to the supplied same-origin paths. Return the page URL and HTML without following a sign-in redirect. The helper checks the student assignment table, course membership, and the exact Download Submission link on each detail page. Supply an AbortSignal to cancel.

Relative downloadPaths in the return value belong in the student's private context. Keep identifiers out of logs. A partial result includes a generic count or stop reason. The helper never downloads archives, interprets grade fields, writes files, signs in, or changes a portal resource. It has no caller in the shipped extension.

## Verify

From extension/:

    npm ci --offline --no-audit --no-fund
    npm test -- tests/gradescope-own-submissions.test.ts
    npm run compile
    npm test
    git diff --check

The fixture IDs and page bodies are synthetic. A real student page was inspected separately to verify the link structure. This library has not been exercised in a signed-in browser.

## Rollback

Revert the resulting commit. There is no data migration.
