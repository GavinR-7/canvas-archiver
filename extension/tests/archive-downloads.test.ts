import { afterEach, describe, expect, it, vi } from "vitest";
import { subsetPlan } from "@/src/files/browse";
import { archiveLayout } from "@/src/files/layout";
import { hashText } from "@/src/files/manifest";
import { planCourse } from "@/src/files/plan";
import { runArchive, type FileSink } from "@/src/files/runner";
import { downloadsSink, folderManifestStore } from "@/src/files/sinks";
import { browserDownload } from "@/src/files/transfer";

const attachmentUrl = "https://canvas.cornell.edu/courses/7/files/101?wrap=1";
const downloadUrl = "https://canvas.cornell.edu/files/101/download?verifier=fixture";
const course = { id: 7, name: "Fixture", courseCode: "TEST 1000" };

const fixture = (modifiedAt = "t1", href = attachmentUrl, paragraph = "Read") => planCourse(course, {
  documents: [{
    kind: "assignment",
    key: "1",
    title: "Exercise",
    modifiedAt: "t1",
    htmlUrl: "https://canvas.cornell.edu/courses/7/assignments/1",
    html: '<p>' + paragraph + ' <a href="' + href + '">attachment</a>.</p>',
    attachmentIds: [101],
  }],
  folders: [], modules: [], files: [{
    id: 101, filename: "attachment.pdf", displayName: "attachment.pdf",
    url: downloadUrl, updatedAt: modifiedAt, size: 5, locked: false, folderId: null,
  }],
});

function mockDownloads() {
  const listeners = new Set<(delta: chrome.downloads.DownloadDelta) => void>();
  const download = vi.fn(async () => 28);
  const erase = vi.fn(async () => [28]);
  const search = vi.fn(async (): Promise<Partial<chrome.downloads.DownloadItem>[]> => [
    { id: 28, state: "in_progress", fileSize: -1 },
  ]);
  vi.stubGlobal("chrome", {
    runtime: {},
    downloads: {
      download, erase, search,
      onChanged: {
        addListener: (listener: (delta: chrome.downloads.DownloadDelta) => void) => listeners.add(listener),
        removeListener: (listener: (delta: chrome.downloads.DownloadDelta) => void) => listeners.delete(listener),
      },
    },
  });
  return {
    download, erase, search, listeners,
    emit: (delta: chrome.downloads.DownloadDelta) => listeners.forEach(listener => listener(delta)),
  };
}

function mockFolder() {
  const disk = new Map<string, string>();
  let downloadedElsewhere = true;
  let failed = false;
  const sink: FileSink = {
    keepsRecords: true,
    size: async path => disk.get(path.join("/"))?.length ?? null,
    readText: async path => disk.get(path.join("/")) ?? null,
    writeText: async (path, text) => { disk.set(path.join("/"), text); },
    save: async item => {
      if (item.url && failed) throw new Error("fixture interrupted");
      if (item.url && downloadedElsewhere) return { size: 5, sha256: null, method: "downloads", savedTo: "Cornell/TEST 1000/Assignments/attachment (1).pdf" };
      const bytes = item.content ?? "bytes";
      disk.set(item.path.join("/"), bytes);
      return { size: bytes.length, sha256: hashText(bytes) };
    },
  };
  return {
    sink, store: folderManifestStore(sink),
    page: () => [...disk.entries()].find(([path]) => path.endsWith("Exercise.html"))?.[1] ?? "",
    saveLocally: () => { downloadedElsewhere = false; },
    interrupt: () => { failed = true; },
    removeAttachment: () => {
      for (const path of disk.keys()) if (path.endsWith("attachment.pdf")) disk.delete(path);
    },
    shortenAttachment: () => {
      for (const path of disk.keys()) if (path.endsWith("attachment.pdf")) disk.set(path, "cut");
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("archive attachment delivery", () => {
  it("waits for Chrome to report a completed Downloads-only save", async () => {
    const chrome = mockDownloads();
    const attachment = fixture().items.find(item => item.url)!;
    const pending = downloadsSink().save(attachment);
    // Observe rejection before allowing the simulated browser to respond.
    const expected = expect(pending).rejects.toThrow("NETWORK_FAILED");
    await Promise.resolve();
    await Promise.resolve();
    chrome.emit({ id: 28, state: { current: "interrupted" }, error: { current: "NETWORK_FAILED" } });
    await expected;
    expect(chrome.listeners.size).toBe(0);
  });

  it("uses confirmed names and sizes once Chrome reports completion", async () => {
    const chrome = mockDownloads();
    const attachment = fixture().items.find(item => item.url)!;
    const pending = downloadsSink().save(attachment);
    await Promise.resolve();
    await Promise.resolve();
    chrome.search.mockResolvedValue([{ id: 28, state: "complete", fileSize: 7,
      filename: "/mnt/archive-fixtures/" + attachment.path.slice(0, -1).join("/") + "/attachment (1).pdf" }]);
    chrome.emit({ id: 28, state: { current: "complete" } });
    await expect(pending).resolves.toMatchObject({ size: 7, method: "downloads", savedTo: attachment.path.slice(0,-1).join("/") + "/attachment (1).pdf" });
  });

  it("refuses unconfirmed metadata even when it saw a completion notification", async () => {
    const chrome = mockDownloads();
    const pending = browserDownload(200)(downloadUrl, "Cornell/attachment.pdf");
    const expected = expect(pending).rejects.toThrow("could not be confirmed");
    await Promise.resolve();
    await Promise.resolve();
    chrome.search.mockResolvedValue([]);
    chrome.emit({ id: 28, state: { current: "complete" } });
    await expected;
    expect(chrome.listeners.size).toBe(0);
  });

  it("keeps the original attachment link when the file went to Downloads, then rewrites when a new revision is saved locally", async () => {
    const folder = mockFolder();
    const first = await runArchive([fixture()], archiveLayout, folder.sink, folder.store);
    expect(first).toMatchObject({ saved: 2, viaDownloads: 1 });
    expect(folder.page()).toContain('href="' + attachmentUrl + '"');
    expect(folder.page()).not.toContain('href="attachment.pdf"');

    folder.saveLocally();
    await runArchive([fixture("t2")], archiveLayout, folder.sink, folder.store);
    expect(folder.page()).toContain('href="attachment.pdf"');
  });

  it("retains its original link if saving the attachment fails", async () => {
    const folder = mockFolder();
    folder.interrupt();
    const result = await runArchive([fixture("t1", "/courses/7/files/101?wrap=1")], archiveLayout, folder.sink, folder.store);
    expect(result).toMatchObject({ saved: 1, failed: 1, viaDownloads: 0 });
    expect(folder.page()).toContain('href="' + attachmentUrl + '"');
    expect(folder.page()).not.toContain('href="attachment.pdf"');
  });

  it("links a Downloads-only page to the confirmed duplicate filename", async () => {
    const plan = fixture();
    let html = "";
    const sink: FileSink = {
      ...mockFolder().sink,
      keepsRecords: false,
      save: async item => {
        if (item.content !== null) html = item.content;
        const savedTo = item.url
          ? [...item.path.slice(0, -1), "attachment (1).pdf"].join("/")
          : item.path.join("/");
        return { size: item.size, sha256: null, method: "downloads", savedTo };
      },
    };
    expect(await runArchive([plan], archiveLayout, sink, null)).toMatchObject({ saved: 2, viaDownloads: 2 });
    expect(html).toContain('href="attachment%20(1).pdf"');
    expect(html).not.toContain('href="attachment.pdf"');
  });

  it.each(["verified", "missing", "shortened", "outdated", "Downloads-only"] as const)(
    "uses the correct attachment link after resaving only the page when the old result is %s",
    async state => {
      const archive = mockFolder();
      archive.saveLocally();
      await runArchive([fixture()], archiveLayout, archive.sink, archive.store);
      expect(archive.page()).toContain('href="attachment.pdf"');

      if (state === "missing") archive.removeAttachment();
      if (state === "shortened") archive.shortenAttachment();
      const plan = fixture(state === "outdated" ? "t2" : "t1", attachmentUrl, "Updated instructions:");
      const pageOnly = subsetPlan(plan, new Set(["canvas:assignment/1"]));
      const sink = state === "Downloads-only" ? { ...archive.sink, keepsRecords: false } : archive.sink;
      const result = await runArchive([pageOnly], archiveLayout, sink, archive.store);

      expect(result).toMatchObject({ saved: 1, failed: 0 });
      expect(archive.page()).toContain("Updated instructions:");
      if (state === "verified") {
        expect(archive.page()).toContain('href="attachment.pdf"');
      } else {
        expect(archive.page()).toContain('href="' + attachmentUrl + '"');
        expect(archive.page()).not.toContain('href="attachment.pdf"');
      }
    },
  );
});
