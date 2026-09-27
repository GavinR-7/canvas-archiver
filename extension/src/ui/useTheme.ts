/**
 * Light/dark, following the system by default with a manual override.
 *
 * The resolved theme is written to `data-theme` on `<html>`, which is what the
 * `dark:` variant reads (see `assets/tailwind.css`). Doing it through an
 * attribute rather than the media query is what makes an override possible at
 * all — a CSS media query cannot be overridden from JavaScript.
 *
 * The preference is persisted, and the system listener stays attached while the
 * preference is "system" so switching the OS theme takes effect immediately
 * rather than at next open.
 */

import { useCallback, useEffect, useState } from "react";

export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

const THEME_KEY = "prefs.theme";
const QUERY = "(prefers-color-scheme: dark)";

function systemTheme(): ResolvedTheme {
  return window.matchMedia(QUERY).matches ? "dark" : "light";
}

/**
 * Apply a theme before React mounts, to avoid a flash of the wrong one.
 *
 * Called from each entrypoint's `main.tsx`. Reading the preference is async, so
 * this sets the system value synchronously and the hook corrects it a tick
 * later if the user has chosen otherwise.
 */
export function applyInitialTheme(): void {
  document.documentElement.dataset.theme = systemTheme();
}

export interface ThemeState {
  preference: ThemePreference;
  resolved: ResolvedTheme;
  setPreference: (value: ThemePreference) => void;
}

export function useTheme(): ThemeState {
  const [preference, setPreferenceState] = useState<ThemePreference>("system");
  const [resolved, setResolved] = useState<ResolvedTheme>(() => systemTheme());

  // Load the stored preference once.
  useEffect(() => {
    let cancelled = false;
    chrome.storage.local
      .get(THEME_KEY)
      .then((stored) => {
        const value = stored[THEME_KEY];
        if (!cancelled && (value === "light" || value === "dark" || value === "system")) {
          setPreferenceState(value);
        }
      })
      .catch(() => {
        /* Storage unavailable: follow the system. */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Resolve preference + system into the attribute.
  useEffect(() => {
    const media = window.matchMedia(QUERY);

    const apply = () => {
      const next: ResolvedTheme = preference === "system" ? systemTheme() : preference;
      setResolved(next);
      document.documentElement.dataset.theme = next;
    };

    apply();
    if (preference !== "system") return;

    // Only listen while following the system, so an override is not undone by
    // the OS changing underneath it.
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [preference]);

  const setPreference = useCallback((value: ThemePreference) => {
    setPreferenceState(value);
    void chrome.storage.local.set({ [THEME_KEY]: value }).catch(() => {});
  }, []);

  return { preference, resolved, setPreference };
}
