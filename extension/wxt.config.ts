import { defineConfig } from "wxt";
import tailwindcss from "@tailwindcss/vite";
import { hostPermissions } from "./src/config/canvas";
import { gradescopeHostPermissions } from "./src/config/gradescope";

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
     * - `offscreen` — required to create the hidden page that parses HTML. The
     *                 service worker has no `DOMParser`, and both Gradescope's
     *                 server-rendered pages and Canvas page bodies have to be read
     *                 with selectors. The alternatives were a content script,
     *                 which needs an open tab and so cannot serve a background
     *                 refresh, or a bundled HTML parser, which is a runtime
     *                 dependency in the path of everything we parse.
     *
     * Note what is absent: no `tabs` (opening our own page needs no permission),
     * no `webRequest`, no `<all_urls>`, no `scripting`, and no `cookies` — the
     * result of a fetch *is* the session test, so reading the cookie jar would add
     * reach without adding information.
     */
    permissions: ["storage", "sidePanel", "downloads", "alarms", "offscreen"],
    /**
     * Two origins, both exact.
     *
     * Gradescope is `www.gradescope.com` only. The apex redirects there — measured
     * — so every URL is canonicalised to `www` before the fetch and the apex is
     * never a request target, which is why it needs no permission of its own.
     */
    host_permissions: [...hostPermissions, ...gradescopeHostPermissions],
    action: {
      default_title: "Canvas Archiver",
    },
  },
});
