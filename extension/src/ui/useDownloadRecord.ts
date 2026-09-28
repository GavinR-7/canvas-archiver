/**
 * What is already on disk, live.
 *
 * The record is written by the service worker and read here, in a different
 * context — so it is watched rather than fetched once. `chrome.storage.onChanged`
 * fires in every extension context, which is what makes a download completing in
 * the background turn a row's button into "Re-download" without a reload.
 *
 * No message needed: `chrome.storage.local` is the same storage from every
 * context, and a read is cheaper than a round trip through the worker.
 */

import { useCallback, useEffect, useState } from "react";
import { loadRecord, RECORD_KEY, type DownloadRecord } from "@/src/lib/download-record";

export interface DownloadRecordState {
  /** True once storage has been read, so a row does not flash the wrong state. */
  ready: boolean;
  /** Has this file been downloaded, and where did it go? */
  pathFor: (fileId: number) => string | null;
}

export function useDownloadRecord(): DownloadRecordState {
  const [record, setRecord] = useState<DownloadRecord>({});
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;

    void loadRecord().then((loaded) => {
      if (cancelled) return;
      setRecord(loaded);
      setReady(true);
    });

    const onChanged = (
      changes: Record<string, chrome.storage.StorageChange>,
      area: string,
    ) => {
      if (area !== "local" || !(RECORD_KEY in changes)) return;
      setRecord((changes[RECORD_KEY]!.newValue as DownloadRecord | undefined) ?? {});
    };

    chrome.storage.onChanged.addListener(onChanged);
    return () => {
      cancelled = true;
      chrome.storage.onChanged.removeListener(onChanged);
    };
  }, []);

  return {
    ready,
    pathFor: useCallback(
      (fileId: number) => record[String(fileId)]?.path ?? null,
      [record],
    ),
  };
}
