/** Small display helpers shared across views. */

/**
 * Human byte size, e.g. `"2.4 MB"`.
 *
 * Uses SI units because that is what Canvas reports and what a file manager on
 * Windows shows for the same file, so the two agree.
 */
export function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1000) return `${bytes} B`;

  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/** Filesystem-safe path segment for a download folder or file name. */
export function safeSegment(raw: string, fallback = "untitled"): string {
  const cleaned = raw
    .normalize("NFC")
    // Characters Windows forbids outright, plus path separators.
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    // Windows rejects trailing dots and spaces on a path component.
    .replace(/[. ]+$/, "")
    // Leading dots are stripped too, which is what kills "..": path separators
    // have already become spaces above, so "../etc" arrives here as ".. etc"
    // and would otherwise stay a traversal-shaped component.
    .replace(/^[. ]+/, "");

  return (cleaned || fallback).slice(0, 80);
}
