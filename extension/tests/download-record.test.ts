/**
 * Deciding whether a file needs downloading again.
 *
 * Two questions, and both must be answered — which is the whole content of this
 * module. The record saying "downloaded" is not evidence that the file is there:
 * the user may have deleted it, emptied the folder, or moved the tree. A record
 * without the file is worse than no record, because it suppresses the download
 * that would fix it.
 *
 * `onDisk` is injected so the decision is testable without Chrome; at runtime it
 * is `chrome.downloads.search`, which is the only honest source for the answer.
 */

import { describe, expect, it } from "vitest";
import { decideDownload, type DownloadRecord } from "@/src/lib/download-record";

const PATH = "Canvas/FA26/ECE 3140/Week 4/lec08.pdf";

const record = (updatedAt: string | null = "2026-09-20T00:00:00Z"): DownloadRecord => ({
  "101": { fileId: 101, updatedAt, path: PATH, downloadId: 7, at: "2026-09-21T00:00:00Z" },
});

const present = async () => true;
const gone = async () => false;

describe("decideDownload", () => {
  it("downloads a file it has never seen", async () => {
    expect(await decideDownload({ fileId: 999, updatedAt: null }, {}, { onDisk: present }))
      .toEqual({ download: true, reason: "new" });
  });

  it("skips a file that is unchanged and still on disk", async () => {
    expect(
      await decideDownload(
        { fileId: 101, updatedAt: "2026-09-20T00:00:00Z" },
        record(),
        { onDisk: present },
      ),
    ).toEqual({ download: false, reason: "already-downloaded", path: PATH });
  });

  /**
   * A newer version overwrites; it does not accumulate a "(1)" copy.
   *
   * `chrome.downloads` resolves a name collision by inventing a new name, so
   * without this comparison a re-download produced `lec08.pdf` beside
   * `lec08 (1).pdf` and after three refreshes a module folder was unusable.
   */
  it("downloads again when Canvas has a newer version", async () => {
    expect(
      await decideDownload(
        { fileId: 101, updatedAt: "2026-09-25T00:00:00Z" },
        record(),
        { onDisk: present },
      ),
    ).toEqual({ download: true, reason: "changed" });
  });

  it("downloads again when the file is no longer on disk", async () => {
    expect(
      await decideDownload(
        { fileId: 101, updatedAt: "2026-09-20T00:00:00Z" },
        record(),
        { onDisk: gone },
      ),
    ).toEqual({ download: true, reason: "missing-on-disk" });
  });

  /**
   * Unknown is not the same as unchanged.
   *
   * Canvas withholds `updated_at` for some files. Treating a missing timestamp as
   * "unchanged" would permanently pin the first copy ever downloaded; treating it
   * as changed costs one redundant download, which is the cheap mistake.
   */
  it.each([
    ["the record has no timestamp", null, "2026-09-20T00:00:00Z"],
    ["Canvas gives no timestamp", "2026-09-20T00:00:00Z", null],
    ["neither side has one", null, null],
  ])("re-downloads when %s", async (_label, recorded, incoming) => {
    expect(
      await decideDownload(
        { fileId: 101, updatedAt: incoming },
        record(recorded),
        { onDisk: present },
      ),
    ).toEqual({ download: true, reason: "changed" });
  });

  it("forces a download regardless of the record", async () => {
    // What the "Downloaded" button does when clicked: fetch it again anyway.
    expect(
      await decideDownload(
        { fileId: 101, updatedAt: "2026-09-20T00:00:00Z" },
        record(),
        { force: true, onDisk: present },
      ),
    ).toEqual({ download: true, reason: "forced" });
  });

  it("does not consult the disk when forcing", async () => {
    // A force must not fail because the on-disk check throws or is slow.
    const decision = await decideDownload(
      { fileId: 101, updatedAt: "2026-09-20T00:00:00Z" },
      record(),
      {
        force: true,
        onDisk: () => {
          throw new Error("must not be called");
        },
      },
    );
    expect(decision.download).toBe(true);
  });
});
