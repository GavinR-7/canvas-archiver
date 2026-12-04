# Canvas and Gradescope source readers

Gradescope's signed-in account page uses an h2 with the courseList--term class. A synthetic fixture with that structure reproduces the lost term codes. The file and deadline paths now share account and term recognition. An unfamiliar response reports an error so an empty file list cannot be mistaken for success.

Canvas recognizes announcement rows as non-task content and accepts decimal string task and course IDs. When another planner entry cannot be read, recognized deadlines still reach the local view. The partial snapshot keeps cached rows and blocks replacement of the remote deadline feed.

## Verification

Four new tests failed on main at aae28fba29b7dff800201611506afa427fbe5a71 before the repair.

Run from extension/:

    npm ci --offline --no-audit --no-fund
    npm test -- tests/gradescope-account.test.ts tests/recognized-source.test.ts
    npm run compile
    npm test
    npm run build
    git diff --check

The branch has synthetic data only. It does not establish whether the installed extension's /account request receives the same HTML as the signed-in dashboard. Verify refresh and archive preview in Chrome before release. Canvas attachment failures and archival coverage of Ed Discussion are separate.

## Rollback

Revert the merge commit or the squashed commit on the release branch and rebuild the packaged extension. There is no data migration.
