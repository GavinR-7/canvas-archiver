import { defineConfig } from "wxt";
import tailwindcss from "@tailwindcss/vite";
import { hostPermissions } from "./src/config/canvas";

/**
 * WXT generates `manifest.json` from this object plus the files in
 * `entrypoints/`. The generated result is readable at
 * `.output/chrome-mv3/manifest.json` — worth looking at while learning MV3,
 * since it is the file Chrome actually reads.
 */
export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  srcDir: ".",
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: {
    name: "Canvas Archiver",
    description:
      "See everything due across your Canvas courses, browse and download course material. Local-first: no account, no backend, nothing leaves your browser.",
    /**
     * Four capability permissions, each load-bearing:
     *
     * - `storage`   — the cached snapshot, the theme and term preferences, and
     *                 download job state. `localStorage` is not an option: the
     *                 MV3 service worker has no DOM.
     * - `sidePanel` — required to call `sidePanel.setPanelBehavior`, which is
     *                 what makes the toolbar icon open the panel. Without it the
     *                 action can only show a popup, and a popup is destroyed on
     *                 blur — useless for something meant to sit beside Canvas.
     * - `downloads` — required for `downloads.download()`. Per D15 the browser
     *                 performs the transfer, following Canvas's redirect to
     *                 signed storage itself, so file bytes never pass through
     *                 extension code and no host permission for the CDN is
     *                 needed.
     * - `alarms`    — required for background refresh. `setTimeout` cannot do
     *                 this: the service worker is killed after ~30s idle and a
     *                 pending timer dies with it. Alarms are owned by the
     *                 browser and wake the worker when they come due.
     *
     * Note what is absent: no `tabs` (opening our own page needs no permission),
     * no `webRequest`, no `<all_urls>`, no `scripting`.
     */
    permissions: ["storage", "sidePanel", "downloads", "alarms"],
    host_permissions: hostPermissions,
    action: {
      default_title: "Canvas Archiver",
    },
  },
});
