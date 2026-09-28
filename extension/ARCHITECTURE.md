# Extension architecture

The product is a Chrome extension. The Python CLI in [`../cli/`](../cli/) is
frozen as the reference implementation — it is not being extended, but its
Canvas knowledge is hard-won and carries over wholesale. This document records
what transfers, what is new, and how the MV3 pieces fit together.

- [What carries over from the CLI](#what-carries-over-from-the-cli)
- [MV3 in the shape this project needs it](#mv3-in-the-shape-this-project-needs-it)
- [The auth spike](#the-auth-spike)
- [Build setup](#build-setup)
- [Credential scoping](#credential-scoping)
- [Data flow](#data-flow)
- [Loading from WSL](#loading-from-wsl)
- [Types](#types)

---

## What carries over from the CLI

Six things were learned the expensive way and should not be rediscovered.

### 1. Pagination is a `Link` header, and the default page size is 10

Canvas paginates every list endpoint with an RFC 5988 `Link` header advertising
`current`, `next`, `prev`, `first` and `last`. Iteration follows `rel="next"`
until it is absent.

```
Link: <https://canvas.cornell.edu/api/v1/courses?page=2&per_page=100>; rel="next",
      <https://canvas.cornell.edu/api/v1/courses?page=9&per_page=100>; rel="last"
```

`per_page=100` is Canvas's maximum and must be passed explicitly — the default
of 10 turns one request into ten.

**New wrinkle in the browser.** `Link` is not a
[CORS-safelisted response header](https://developer.mozilla.org/en-US/docs/Glossary/CORS-safelisted_response_header).
A cross-origin `fetch` can therefore receive the response body and still be
unable to read the header that says where the next page is, unless the server
sends `Access-Control-Expose-Headers`. This does not arise for a same-origin
request. It is one of the things the spike measures, because it determines
whether pagination is even possible from the service worker.

### 2. Canvas signals throttling with 403, not 429

Canvas returns **`403`** with `403 Forbidden (Rate Limit Exceeded)` in the body
— the same status as an ordinary permission denial. A 403 has to be *read*
before it can be classified. Canvas also reports quota in
`X-Rate-Limit-Remaining`, a bucket starting near 700 and decremented by each
request's cost; backing off voluntarily below ~100 is cheaper than being
throttled and retrying.

Retries use exponential backoff with **full jitter**, so concurrent requests do
not all wake and retry in the same instant.

### 3. `calendar_events` needs two requests, not one

`GET /api/v1/calendar_events` is context-scoped: it needs
`context_codes[]=course_<id>` per course, plus `all_events=true` to escape the
default date window. Critically, **assignment due dates come back only with
`type=assignment`, which is a separate request from `type=event`.** Asking for
one and assuming it covers both silently loses every assignment deadline.

### 4. `planner/items` is user-scoped, not course-scoped

`GET /api/v1/planner/items?start_date=…&end_date=…` returns items across every
course at once. One request per run, then split by `course_id` from each item's
`plannable` payload — not one request per course.

### 5. Read-only is enforced structurally, not promised

The CLI exposes no `post`/`put`/`patch`/`delete`, and the single method every
request funnels through asserts `method === "GET"`. The extension keeps this:
there will be one `canvasFetch` helper, it will hard-code `method: "GET"`, and
no configuration will relax it.

A pleasant consequence: Canvas requires an `X-CSRF-Token` header for
cookie-authenticated *writes*. Being GET-only, we never need one — which also
means the extension never needs to read the `_csrf_token` cookie.

### 6. Canvas omits fields as readily as it nulls them

A course outside its availability window arrives with
`access_restricted_by_date: true` and essentially nothing else. `"name": null`
and a missing `name` key both occur. Normalisation happens once, at the
boundary, converting API JSON into the types in `src/types/canvas.ts`, so no
component downstream writes a defensive lookup.

Restricted courses are **flagged, not dropped**, so the UI can explain an
absence rather than silently producing one.

### Also carried: timestamps stay as Canvas sent them

ISO 8601, UTC, `Z` suffix, stored verbatim. Conversion to local time happens at
render. Stored data outlives any one machine's timezone setting.

---

## MV3 in the shape this project needs it

Manifest V3 splits an extension into several isolated contexts that cannot call
each other's functions directly. They pass messages instead. The pieces:

### `manifest.json`

The declaration of everything: which scripts exist, which permissions are
requested, what the toolbar button does. Chrome reads it at install time. There
is no code in it, and getting it wrong usually produces silence rather than an
error.

Two permission fields that are easy to confuse:

- **`permissions`** — capability APIs (`storage`, `scripting`, `tabs`).
- **`host_permissions`** — which *sites* the extension may talk to
  (`https://canvas.cornell.edu/*`). This is what makes an authenticated
  cross-origin fetch possible at all, and it is deliberately narrow here: one
  host, kept configurable in code so other institutions can be added without
  the extension ever asking for `<all_urls>`.

### The service worker (`background.service_worker`)

The extension's background context. In MV3 it is a **service worker**, not the
persistent background page of MV2, which means:

- It is **terminated when idle** (roughly 30s) and restarted on the next event.
  Anything held in a module-level variable is gone after that. State that must
  survive belongs in `chrome.storage`.
- It has **no DOM**. No `window`, no `document`, no `localStorage`.
- Its origin is `chrome-extension://<id>`, so every Canvas call is
  cross-origin.

It is the right home for work that must outlive a popup: fetching, caching,
and — later — scheduled refreshes.

### Content scripts

JavaScript injected into a web page. Two properties matter:

- They run in an **isolated world**: a separate JS heap from the page, so the
  page's variables and the content script's cannot collide or be read across.
- They share the page's **origin** for network purposes. A `fetch` from a
  content script on `canvas.cornell.edu` is same-origin, and carries cookies
  exactly as Canvas's own front-end does.

That second property is why they are a candidate for the auth path at all.

They can be declared statically in the manifest, or injected on demand with
`chrome.scripting.executeScript` — which is what the spike uses, since it needs
to inject only at the moment of measurement.

### The popup (`action.default_popup`)

An ordinary HTML page at a `chrome-extension://` URL, shown when the toolbar
icon is clicked. Its JavaScript context is **created on open and destroyed on
close** — so an in-flight `fetch` started by the popup is cancelled when the
popup closes. That is the reason to delegate work to the service worker even
though the popup has identical origin and permissions.

### Extension pages

Any other HTML page the extension ships, opened in a normal tab via
`chrome.tabs.create({ url: chrome.runtime.getURL("upcoming.html") })`. Same
origin and permissions as the popup, but a full tab's worth of space and a
lifetime that does not end when focus moves. The "Upcoming" view is one of
these.

### How they pass messages

One bus, `chrome.runtime`:

```js
// Popup / content script / extension page — the sender:
const reply = await chrome.runtime.sendMessage({ type: "RUN_SPIKE" });

// Service worker — the receiver:
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "RUN_SPIKE") return false;
  (async () => {
    sendResponse(await doTheWork());
  })();
  return true; // <- keeps the channel open for the async reply
});
```

**That `return true` is the single most common MV3 bug.** Without it, Chrome
closes the message channel as soon as the listener returns, and the async
`sendResponse` lands nowhere. The failure is silent: the sender's promise
resolves to `undefined`, with no error in either console.

Messages are structured-cloned, so only plain data crosses — no functions, no
class instances, no `Response` objects. This is why the spike's probe returns a
flat object of primitives rather than the `Response` it got.

---

## The auth spike

**Question:** when the extension calls `/api/v1`, does the Canvas session
cookie attach — and from which context?

**Why it is not obvious.** Cornell's Canvas sets its cookies with **no
`SameSite` attribute**:

```
set-cookie: _csrf_token=<value>; path=/; secure
```

Chrome's default for a cookie with no `SameSite` is `Lax`, and `Lax` cookies
are **not** sent on cross-site subresource requests — which is what a
`fetch` from `chrome-extension://<id>` to `canvas.cornell.edu` looks like on
its face. Chrome does grant extensions a same-site context for hosts they hold
permissions for, but that behaviour has shifted across Chrome versions and is
not something to build a product on from memory.

A second discovery from probing the login flow: Cornell bounces unauthenticated
requests to **`login.canvas.cornell.edu`**, a *different host* from
`canvas.cornell.edu`:

```
$ curl -sSI https://canvas.cornell.edu/login
HTTP/2 302
location: https://login.canvas.cornell.edu
```

So the extension will hold permission for the API host but deliberately not for
the login host. An expired session therefore does not surface as a clean `401`
— it surfaces as a redirect to a host we cannot read, which is a *good* outcome
(it makes expiry unmistakable) but has to be handled deliberately. This is the
same failure mode as the CLI's D13, arriving by a different route.

**Design.** `spike/` is a throwaway MV3 extension with no build step. It runs
three tests and reports structured results:

| Test | Context | What it settles |
| --- | --- | --- |
| A | Service worker `fetch` | Does a cross-origin extension fetch carry the session cookie? |
| B | Content script in a Canvas tab | Does the same-origin path work? (Expected yes.) |
| C | `Link` header read | Is pagination metadata visible, or stripped by CORS? |

Tests A and B each run **twice** — `credentials: "include"` and
`credentials: "omit"`. A pass with `include` proves nothing on its own; it only
means something if `omit` fails, since otherwise the endpoint might not require
auth at all.

**Why the answer matters.** If A works, the architecture is simple: the service
worker owns all fetching, works with no Canvas tab open, and can refresh in the
background. If only B works, every request must be proxied through a content
script in an open Canvas tab — which means the extension cannot refresh unless
the user happens to have Canvas open, and the design needs an entirely
different story for background refresh.

### Result — measured 2026-09-25

**Test A (service worker fetch) passes.** The architecture is the simple one.

| Test | `credentials` | Outcome |
| --- | --- | --- |
| A. Service worker fetch | `"include"` | **200, authenticated** — returned the signed-in user |
| A. Service worker fetch | `"omit"` | 401 `{"status":"unauthenticated"}` |
| B. Content script fetch | `"include"` | 200, authenticated |
| B. Content script fetch | `"omit"` | 401 |
| C. `Link` header | `"include"` | **Readable**, with all four rels |

Four conclusions:

1. **A cross-origin fetch from `chrome-extension://` does carry the Canvas
   session cookie**, given `host_permissions` for the host. Chrome grants
   extensions a same-site context for hosts they hold permission for, so the
   `SameSite=Lax`-by-default concern does not bite.
2. **`credentials: "include"` is load-bearing, not decorative.** The `"omit"`
   probes returned a clean 401 from the same endpoint in the same context. Since
   `fetch` defaults to `credentials: "same-origin"`, a plain `fetch(url)` from
   the service worker would be silently unauthenticated — reading as "logged
   out" rather than as a bug.
3. **No content-script proxy is needed.** Test B works too, but requiring an
   open Canvas tab would have meant no background refresh. That constraint is
   lifted.
4. **The `Link` header is readable**, so pagination works from the service
   worker. This was a genuine open question: `Link` is not CORS-safelisted, and
   a cross-origin fetch can normally read a body while being denied the header.
   It is visible because a fetch to a host in `host_permissions` is a
   *privileged* extension request, not subject to CORS at all.

`X-Rate-Limit-Remaining` also came back as `700.0`, confirming the bucket size
the client's `RATE_LIMIT_FLOOR` of 100 was written against.

The spike extension is kept in `spike/` as the evidence for these claims.

---

## Build setup

**WXT**, chosen over Vite + CRXJS and over a hand-rolled Vite config.

The deciding factor was maintenance health: CRXJS has stalled before and its
v2 has been in beta a long time, and a build plugin going unmaintained under a
project is an expensive problem to discover late. WXT is actively released and
its service-worker auto-reload removes real friction, which matters more than
usual here because every reload also crosses the WSL→Windows boundary.

The cost is one abstraction between the source and Chrome's documentation. It
is smaller than it looks: `wxt.config.ts` contains the real manifest fields as
a typed object, and the generated result is readable at
`.output/chrome-mv3/manifest.json` — worth looking at, since it is the file
Chrome actually parses.

`host_permissions` is *not* written in `wxt.config.ts`. It is imported from
`src/config/canvas.ts`, which is also what the runtime reads:

```ts
export const CANVAS_ORIGINS = ["https://canvas.cornell.edu"] as const;
export const hostPermissions = CANVAS_ORIGINS.map((o) => `${o}/*`);
```

So adding an institution is a one-line change that updates the manifest and the
client together, and the extension never has to ask for `<all_urls>`.

---

## Data flow

```
  ┌────────────┐  GET_SNAPSHOT / REFRESH   ┌──────────────────┐
  │   popup    │ ─────────────────────────▶│                  │
  └────────────┘ ◀───────── Snapshot ──────│  service worker  │
  ┌────────────┐                           │                  │
  │  upcoming  │ ─────────────────────────▶│  · fetches       │──▶ Canvas /api/v1
  │   (page)   │ ◀───────── Snapshot ──────│  · caches        │
  └────────────┘                           └──────────────────┘
                                                    │
                                            chrome.storage.local
```

Three decisions worth stating:

**One `Snapshot`, not several endpoints.** The UI asks for user, courses and
tasks together. That makes rendering atomic — there is no intermediate state
where courses have arrived but tasks have not, and no loading spinner per
section.

**Errors are a field on the snapshot, not a thrown exception.** Messages are
structured-cloned, and a thrown `Error` crossing `sendMessage` arrives as
`undefined`. Carrying `error` as data also allows the useful case of showing
stale cached data *with* a warning, rather than going blank on a failed
refresh.

**All fetching lives in the service worker.** The popup could fetch — same
origin, same permissions — but a popup's JS context is destroyed when it
closes, cancelling any in-flight request with it. Work started in the worker
survives the popup being dismissed.

### Why `/planner/items` and not three endpoints per course

"Everything due in the next 14 days" could be assembled from
`/courses/:id/assignments`, `/courses/:id/quizzes` and
`/courses/:id/discussion_topics` — three requests per course, so 15 for five
courses.

`GET /api/v1/planner/items?start_date=…&end_date=…` is **user-scoped**: one
request covers every course. It also returns exactly the things that carry a
date, already merged, with the current user's submission state attached. For
this view it is both cheaper and a closer fit.

Two shapes to know about, both handled in `normalize.ts`:

- `plannable_type` includes things that are not tasks — `wiki_page`,
  `planner_note`, `calendar_event`, `assessment_request` — which are dropped.
- **`submissions` is sometimes the boolean `false`**, not an object, for items
  with no submission concept. Coercing that into an object would invent a
  submission that does not exist, so it maps to `null`.

---

## Credential scoping

The CLI learned two rules the hard way. Both carry over, one softened by the
browser and one sharpened by it.

### Credentials only go to the configured Canvas host

`assertCanvasOrigin` runs immediately before the only `fetch` in the extension,
and again on any pagination `next` URL. Scheme, host and port must match;
subdomains are rejected; non-HTTPS is refused except on loopback.

**The browser already blocks the worst version of this attack.** Cookies are
per-origin, so a `next` URL pointing at `evil.com` would *not* carry
`canvas_session` — unlike the Python client, where the bearer header travels
with whatever URL it is handed. CORS would also block reading the response.

Three reasons it is still worth the one comparison per request:

- **The request still fires.** A URL is an exfiltration channel on its own:
  `https://evil.com/?data=…` leaks whatever is in the path whether or not the
  response can be read.
- **Other sites' cookies would be sent.** With `credentials: "include"`, a
  request to a host the user is signed into carries *that* site's session — an
  authenticated third-party action, triggered by Canvas.
- It costs nothing, and the failure mode it prevents is silent.

### The downloader must not send Canvas credentials to a CDN

Not yet built; recorded now, because in the extension the naive version fails
in a *different* way than in the CLI and the right answer is a different API.

Canvas file URLs do not serve bytes: `GET /api/v1/files/:id/download`
302-redirects to a signed S3 URL on an unrelated host. Consequences here:

1. **`fetch` is the wrong tool.** S3 is not in `host_permissions`, so the
   cross-origin request would be subject to CORS and would fail. Adding S3 to
   `host_permissions` to work around that would widen the extension's reach for
   no good reason.
2. **`chrome.downloads.download()` is the right tool.** It hands the URL to the
   browser's own download stack, which follows the redirect, needs no host
   permission, and writes to the user's Downloads folder without the bytes ever
   passing through extension code.
3. **The signed URL is itself a credential.** Its query string authorises
   anyone holding it until it expires. It must never be logged, persisted, or
   written into stored data.
4. **Ask Canvas for the redirect target authenticated; fetch the bytes
   unauthenticated.** Two requests, two credential postures — the same rule as
   the CLI's D15, reached by a different route.

---

## Loading from WSL

Chrome runs on Windows; the source lives in WSL. Chrome loads unpacked
extensions unreliably from `\\wsl.localhost\` UNC paths — it will sometimes
accept the folder and then fail to pick up changed files, which produces
confusing "why didn't my edit apply" sessions.

Builds are therefore staged onto the Windows filesystem:

```bash
cd extension && npm run build:load
# builds, then rsyncs to C:\Users\gavin\canvas-archiver-ext\canvas-archiver
```

`rsync --delete`, so a file removed from source does not linger in the loaded
extension. After each run, hit the reload arrow on `chrome://extensions`.

The spike is staged the same way:

```bash
./dev/sync-to-windows.sh extension/spike
# -> C:\Users\gavin\canvas-archiver-ext\spike
```

---

## Types

`src/types/canvas.ts` defines `Course` and `Task` before any UI consumes them,
because a future scheduler reads `Task` directly.

**`Task` is anything with a due date** — assignments, quizzes and discussions.
Pages, files and announcements never carry one, so they are not tasks. The
scheduling fields (`dueAt`, `unlockAt`, `lockAt`, `pointsPossible`,
`submission`) are first-class, never buried in a rendered description.

`TaskStatus` is **derived, not stored**, because the answer depends on the
current time: an unsubmitted task only becomes "overdue" once its due date has
passed. It is recomputed on read.


---

## Milestone 2 — the app shell and the Courses tree

### Side panel, not a popup

A popup's JavaScript context is destroyed the moment it loses focus, so it
cannot sit open beside Canvas while you work. `chrome.sidePanel` persists until
dismissed. Making the toolbar icon open it requires
`sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` **and** the
absence of `action.default_popup` — a declared popup wins over the panel, so the
popup entrypoint was deleted rather than left in place.

The panel deliberately does **not** advance the "last looked" marker. It exists
to answer *what changed?*, and a panel that cleared its own list on render would
erase the reason you opened it. Only opening the full app marks things seen.

### Mirroring the Modules page

The rule is that the tree shows what Canvas shows, with no interpretation.

Canvas returns a module's rows as a **flat list**. A SubHeader like
`"Lecture Slides:"` is simply another row; the grouping everyone sees on the
Modules page is implied by order alone. `structure.groupModuleItems` reconstructs
it: a new section opens at each SubHeader, rows before the first go in an unnamed
leading section, and `position` is obeyed rather than array order — Canvas does
not promise the array is sorted.

Three decisions inside that function are worth stating:

- **An empty SubHeader is kept.** `"Lecture Slides:"` with nothing under it means
  the slides are not posted yet. Tidying it away would delete information.
- **A leading SubHeader produces no blank section above it.**
- **Nothing is re-bucketed by name.** One course arranges modules by week, another
  by topic (`Course Notes`, `Lecture Slides`, `Texts`, `Discussions`). Any
  week-detection heuristic that suited the first would misrepresent the second,
  and `sortModules` orders by `position` so `"Week 10"` cannot sort before
  `"Week 2"` the way a name sort would.

`include[]=content_details` is requested alongside `include[]=items`, which is
what supplies file sizes and posted dates. Canvas **omits the inline `items`
array for modules with many rows**, expecting a follow-up request to `items_url`;
`fetchCourseModules` handles that per module rather than silently rendering an
empty week.

### The Files fallback

Modules first, because they are what the instructor curated — named, ordered,
with assignments and links alongside the files. The Files tab is the same
material without that structure, so it is used only when a course has no modules
at all. `shape` records which was used and the UI says so, rather than
presenting two different things identically.

Folders whose parent is missing from the payload — permissions can hide an
intermediate folder — are attached to the root instead of dropped, so their files
stay reachable.

### Downloads

The concrete form of D15. `chrome.downloads.download()` receives a freshly
fetched signed URL and the browser performs the transfer. Three consequences:

- No `host_permissions` entry for the CDN. Canvas file URLs redirect to signed
  storage on an unrelated host; `fetch` would be CORS-blocked and would need the
  permission widened.
- The signed URL is fetched at the moment of use and never stored. Its query
  string is a bearer credential.
- A 300 MB recording streams to disk without this extension buffering it.

Paths are `Downloads/Canvas/<term>/<course>/<module>/<file>`, and every segment is
sanitised individually. `chrome.downloads` rejects an absolute path or any `..`
component outright, and Windows rejects a component ending in a dot or space —
so a module genuinely named `"Week 4 — Serial I/O"` is flattened to one folder
rather than nesting, and leading dots are stripped so a traversal-shaped name
cannot survive. Tests cover both.

Job state lives in `chrome.storage.local`, not a module variable, because the
service worker is killed when idle and a long download outlives it. The UI polls
that record, so a restarted worker resumes reporting instead of losing the job.

### Background refresh

`chrome.alarms`, not `setTimeout`. A timer dies with the service worker, which is
killed after ~30 seconds idle, so a 30-minute `setTimeout` would never fire.
Alarms are owned by the browser and wake the worker when due. This is actionable
only because the auth spike proved a background fetch authenticates without an
open Canvas tab.

Course *content* is fetched for the current term only — pulling modules for every
course Canvas still calls active would mean dozens of requests for material from
years ago — and sequentially rather than in parallel, which is the polite thing
to do to a shared university service.

### Permissions, and why each is needed

| Permission | Why |
| --- | --- |
| `storage` | Cached snapshot, theme and term preferences, download job state. `localStorage` is unavailable: the service worker has no DOM. |
| `sidePanel` | Required for `setPanelBehavior`. Without it the action can only open a popup. |
| `downloads` | Required for `downloads.download()`, which is what keeps file bytes out of extension code. |
| `alarms` | The only scheduler that survives the service worker being shut down. |

Absent on purpose: no `tabs` (opening our own page needs no permission), no
`scripting`, no `webRequest`, no `<all_urls>`. Host access is still one origin.

### Light and dark

Tailwind's default `dark:` variant reads `prefers-color-scheme` directly, which
makes a manual override impossible — the OS always wins. A custom variant keyed
to `data-theme` on `<html>` lets `useTheme` set the attribute *from* the media
query while the preference is "system", and set it outright when the user picks a
side. The media listener is attached only while following the system, so an
override is not undone by the OS changing underneath it.

### Where the personal layer attaches

`types/overlay.ts` defines it, `applyOverlay` implements hide / rename / reorder,
and `useCourseGroups` is the single chokepoint every view reads through, so hiding
or reordering a course in one view is the same act everywhere. Three properties of
the Canvas layer make it possible, and all three were true before the UI existed: every entity has a stable
namespaced key (`entityKey.module(88213)`), Canvas data is replaced wholesale on
refresh rather than mutated, and ordering is explicit in `position` rather than
implied by array order. Retrofitting an overlay onto data flattened for display
is the expensive version of this work, which is why the seam exists now.

---

## The Gradescope spike — measured 2026-09-27

Some courses (CS 3700 this term) keep every assignment on Gradescope and leave
the Canvas course empty, so "Today" is missing real work. `spike-gradescope/` is
a standalone unpacked extension — plain JS, no build step — that answered five
questions against the real account. It is kept as evidence, not shipped.

### 17. A direct gradescope.com login is required; an LTI launch is not enough

Measured, both directions:

| Request | Result |
| --- | --- |
| `GET /account`, `credentials: "include"` | 200, `looksLoggedIn` — authenticated |
| `GET /account`, `credentials: "omit"` | 200 **at `/login`** after a redirect |

The same shape as the Canvas spike: the cookie is load-bearing, and the negative
control is what proves it. Note that the unauthenticated case is HTTP **200**,
not 401 — Gradescope serves the login page with a success status. Any liveness
check must therefore inspect the body or the final URL; status alone would report
a healthy session forever. The spike reports `looksLoggedIn` and `looksLikeLogin`
as independent signals for exactly this reason.

This was measured with a normal first-party login in a normal tab. A session
established *only* through the Canvas-embedded Gradescope tab is expected to
fail: an LTI launch renders Gradescope in a third-party iframe, so its cookies
are either blocked or partitioned (CHIPS) under the `canvas.cornell.edu`
top-level site, and a partitioned cookie is not sent on the first-party request
the extension makes. So the user-facing setup requirement is: **be logged into
gradescope.com directly.** The extension must detect the logged-out state and say
so, rather than reporting zero assignments — an empty list is indistinguishable
from a clean week, and that is the failure mode that would cost a deadline.

### 18. Gradescope emits machine-readable dates; the text parser is the fallback

The decisive finding, and the opposite of what was planned for. Every date cell
carries an explicit offset:

```html
<span class="submissionTimeChart--dueDate"
      datetime="2026-09-14 23:59:00 -0400">Sep 14 at 11:59PM</span>
```

5 of 5 rows had `withMachineReadableDates`. So no timezone inference is needed:
the offset is given per date, and the two `-0400` / `-0500` values inside a
*single row* (a September due date beside a December late due date) confirm the
server resolves DST itself. Reading the `EDT` label out of the visible text would
have been wrong for exactly those December dates.

The attribute is **not** ISO 8601 — a space where the `T` belongs, and an offset
without a colon. `new Date()` on that string is implementation-defined, so it is
re-formed explicitly (`2026-09-14T23:59:00-04:00`) before parsing, giving the
same UTC ISO strings Canvas returns and letting Gradescope tasks share every
existing date helper unchanged.

`spike-gradescope/date-parse.ts` — which resolves a missing year to the nearest
candidate, maps `EDT`/`EST` to an IANA zone so the label is decoration, and
corrects the wall-clock-to-instant conversion in two passes — is therefore
demoted to a **fallback** for a row whose `datetime` attribute is missing. Its 22
tests stay: the code path is cheap to keep and expensive to reconstruct, and a
partial Gradescope redesign is the case it exists for.

Two further shapes worth recording:

- **Due and late-due share a class.** Both are `submissionTimeChart--dueDate`;
  they are distinguished by the `Late Due Date:` prefix in the text, with document
  order as a second signal. A late due date is secondary information and must
  never be substituted for `dueAt` — that would silently move a deadline.
- **Submission state has two independent signals.** The status cell
  (`Submitted` / `No Submission`) and the row's href
  (`/submissions/426259886` versus `/submissions/new`). Cross-checking them costs
  nothing and catches a status-label change.

### 19. There is no JSON API, so parsing HTML is the only path

| Probe | Result |
| --- | --- |
| `/account.json` | 404 `{"error":"Not Found"}` |
| `/courses/:id.json` | 500 `{"error":"Internal Server Error"}` |
| `/courses/:id/assignments.json` | 401 `{"warning":"You are not authorized…"}` |

A route exists behind the last two, but not for a student, and a 500 is not an
interface. This is server-rendered Rails HTML and must be treated as one.

The spike parsed with regular expressions because a service worker has no
`DOMParser`, and that is itself a finding: regex over HTML is the fragile option,
and background refresh rules out a content script, which would need a Gradescope
tab open. The remaining choice is an **offscreen document** — a real DOM in a
page the worker creates on demand, needing the `offscreen` permission — or a
bundled pure-JS parser, needing a runtime dependency. Pending the user's call.

Fragility is mitigated rather than denied: every parse reports `selectorHits`
counts, so a redesign surfaces as a named zero (`term=0`, below) instead of an
empty list that reads as "no assignments". Those counts belong in the shipped
code too, surfaced in Settings as "last read N courses, M assignments".

### 20. Host permission: `www.gradescope.com` only

`https://gradescope.com/account` redirects to `https://www.gradescope.com/account`,
so `www` is canonical and the apex is never a *final* URL. Requesting the apex is
therefore avoidable: every URL is canonicalised to `www` before the fetch, and the
manifest names that one origin. The apex entry the spike carried is dropped.

No `cookies` permission: the fetch result *is* the session test, so reading the
cookie jar would add reach without adding information. No `tabs`, no `scripting`.
`activeTab` would not do — a background refresh must work with no Gradescope tab
open. A `url-guard` mirroring the Canvas one asserts the origin on every request,
so the credential-scoping rule of §"Credential scoping" covers the second host by
the same mechanism rather than by a second promise.

### 21. Course mapping keys on the code, not the name; the term is a heading

18 courses parsed, with `selectorHits: courseAnchor=18 · shortname=18 · name=18 ·
term=0 · termHeadings=5`. The named zero is the useful part: **there is no term on
a course card.** Gradescope groups cards under `Fall 2026`, `Spring 2026` …
headings, so a course's term is implied by document position — the same shape of
problem as Canvas's SubHeader grouping, and solved the same way, by walking the
document in order instead of collecting matches.

The names are inconsistent and unusable as a key (`CS 3700 COMBINED Foundations
of AI Reasoning and Decision-Making (2026FA)`, `Introductory Microeconomics Fall
2025`, `Intro Computing: Design and Development`). The shortnames are good, once
normalised for three real variations seen in the data:

| Gradescope shortname | Normalised candidates |
| --- | --- |
| `ECE3140/CS3420` | `ECE3140`, `CS3420` |
| `CS 2110 / ENGRD 2110` | `CS2110`, `ENGRD2110` |
| `Econ 1110-001` | `ECON1110` |

Upper-case, strip spaces, split cross-listings on `/`, drop a `-001` section
suffix — then match any candidate against Canvas's `course_code`, which is
already `ECE 3140`. Cross-listed codes make this a set-intersection, not a string
compare. Term is required as a second key: `MATH2940` could recur.

A manual override stays regardless, stored in the personal layer as an ordinary
entity field on `course:<canvasId>`, because a course can exist on one side only
and no derivation fixes that.


---

## Milestone 3 — Gradescope, downloads that keep their shape, tasks of your own

### 22. HTML is parsed in an offscreen document

The service worker has no `DOMParser` — MV3 workers have no DOM at all — and two
things now need to read HTML: Gradescope's server-rendered pages, and Canvas page
bodies that hide their files in `<a>` tags. Three options, and the discarded ones
say the most:

| Option | Why not |
| --- | --- |
| Regular expressions in the worker | What the spike did, and reported as a finding. Breaks silently. |
| A content script | A real DOM, but only in an open tab — so background refresh cannot use it. |
| A bundled HTML parser | Works, at the cost of a runtime dependency in the path of everything we parse. |

An **offscreen document** is a hidden extension page the worker creates on demand.
Native `DOMParser`, no runtime dependency, and — the reason it is worth a
permission — the parsers become ordinary `(Document) => data` functions that tests
run against any DOM implementation. Reading someone else's markup is fragile; this
is what makes the fragility land on a test instead of on the user.

`happy-dom` is a **dev** dependency for exactly that, and ships in nothing.

Two rules hold the bridge together (`lib/parse-bridge.ts`):

- **Messages are namespaced.** A message the worker sends reaches *every* other
  extension context, so without a `target` check the offscreen page would see the
  side panel's `GET_SNAPSHOT` and race the worker to answer it — intermittently,
  and only when the panel happened to be open.
- **Failures come back as data.** A rejected promise in a message handler reaches
  the sender as `undefined`, indistinguishable from "no listener". A parse failure
  must be distinguishable from an empty page; the whole Gradescope integration
  rests on that difference.

The document is created on demand and closed when a refresh finishes. Only one may
exist per extension, and `createDocument` rejects if one is already being created,
so concurrent parses are collapsed onto one creation promise.

### 23. A failed Gradescope read is never silent

The integration's one safety property, and the reason several pieces are shaped the
way they are.

For a course that keeps everything on Gradescope, a failed read means real
deadlines are missing from a list that still looks complete — and an empty list is
indistinguishable from a clear week. So:

- `fetchGradescope` **never throws** for an expected condition. Signed-out and
  unreadable are *results*, carried as state, because the user has to be told which
  one happened — and because a throw would take the Canvas refresh down with it.
- The snapshot carries `gradescope: GradescopeReport | null` as a field, so
  `"connected"` with no tasks (a genuinely clear fortnight) and `"signed-out"` are
  different states rather than the same empty array.
- Both task surfaces render `GradescopeBanner`, and `wiring.test.ts` reads their
  source to prove it. If the banner is ever dropped from one, that surface starts
  lying by omission.
- A session that dies **mid-refresh** discards the partial list rather than
  reporting it. Half the assignments presented as all of them is the failure this
  decision exists to prevent.

Note the shape of the underlying check: Gradescope serves its login page with HTTP
**200**, so the status code cannot be the session test. The final URL and the body
are.

### 24. Every submitted status names its system

`TaskStatus` gained `submitted-gradescope` rather than a flag on `submitted`.
"Submitted on Canvas" and "Submitted on Gradescope" are claims about different
systems, and the badge must not be able to render the wrong one. A bare
"Submitted" would assert a completeness neither system has: Canvas cannot see
Gradescope, Gradescope cannot see Canvas, and work handed in through Ed is
invisible to both.

Lateness is a **separate badge**, because it is a second independent fact — the
work was handed in, *and* it was late — and Gradescope reports the two separately.

### 25. Deduplication prefers Gradescope, and is deliberately conservative

Matched on normalised title within a mapped course. Gradescope wins, because for a
course that collects through Gradescope the Canvas assignment is a stub with no
submission recorded against it — so Canvas reports "not submitted" for work handed
in weeks ago. Preferring Canvas would make the merged row *less* true than either
source alone. Useful fields from the Canvas twin are carried across (the point
total, which Gradescope's table omits, and the Canvas id), so the merged record
beats both.

Matching is exact after folding case, punctuation and spacing — nothing fuzzier.
Canvas's "Lab 3" and Gradescope's "Lab 3 — UART Driver" are probably the same work,
and a threshold loose enough to merge them also merges "Worksheet 1" with
"Worksheet 11". A missed merge shows one extra row; a wrong merge hides a deadline
behind a status from the wrong system.

A task whose course is unmapped (`courseId: 0`) is never merged: there is nothing
to be confident about.

### 26. Each download item carries its own folder

The bug was structural, not cosmetic. `runDownloadJob` took **one** folder for a
whole job, so a course-level download *could not* preserve structure — there was
nowhere to put a per-file path, and every file in a course landed in one flat
directory. `folder: string[]` on each item is the fix, and
`Canvas/<term>/<course>/<module>/[<SubHeader>/]<file>` then falls out of a course
download with no second code path.

The stray `file/` segment had a related cause: the job's destination label was
built by asking for a *path* with an empty filename, and `safeSegment("", "file")`
returns its fallback — the word "file". Folder paths are now built by
`downloadFolder`, which has no filename to get wrong, and the filename fallback is
`untitled`, because a generic word that looks like a real name is how a bug hides.

### 27. A download record, checked against the disk

Keyed by Canvas file id, holding the version downloaded and where it went. Two
questions, and both must be answered:

- **Is it unchanged?** Compared on Canvas's `updated_at`, taken from the snapshot
  the UI already holds — deliberately not a fresh metadata request, or a re-run of
  a 200-file course would still cost 200 requests to discover it has nothing to do.
  A newer version **overwrites in place**; `chrome.downloads` resolves a collision
  by inventing a name, which is how `lec08 (1).pdf` appeared.
- **Is it still on disk?** Asked of `chrome.downloads.search`, because the record
  is not evidence: the user may have deleted the file or moved the tree. A record
  without the file is worse than no record, since it suppresses the download that
  would fix it.

Unknown is not unchanged: a missing `updated_at` on either side counts as changed,
because re-downloading is the cheap mistake.

### 28. A file in two modules is downloaded once, at its first occurrence

Instructor order decides — module `position`, then item `position` — and the second
appearance shows "Already downloaded", naming the path it actually went to.

The alternative, a copy in both folders, mirrors Canvas's presentation more
literally and was rejected: the record is keyed by file id and holds *one* path, so
two copies would mean the record describes one of them and silently stops tracking
the other. The "unchanged and still on disk" check would then be wrong for a file
plainly visible in the folder. Presentation fidelity is worth less than the record
being true.

### 29. Files linked inside pages are first-class material

ECE 3250's modules contain no File rows at all: every item is a Page, and the PDFs
are links in the page body. The Modules API reports the page and stops, so the
course rendered with no files and no Download button — the extension faithfully
showed what Canvas told it and was useless for that course.

Page bodies and assignment descriptions are now parsed for Canvas file links
(`canvas/page-files.ts`), and the results appear as children of the item that links
them, are counted on its row, are searchable, and are included in module and course
downloads. `data-api-endpoint` is preferred over `href` because it is the canonical
API path; off-host links are dropped, since a Google Drive PDF cannot be downloaded
with this user's session and a button that always fails is worse than no button.

`embeddedFiles` is **optional, not defaulted to empty**, so "this page has no files"
and "we never looked" stay distinguishable.

The cost is managed rather than ignored. `include[]=body` on the Pages index is
tried first, which collapses a course into one request where Canvas honours it.
Where it does not, bodies are fetched individually, capped, and — decisively —
**reused from the previous snapshot**, because this runs every thirty minutes
across every current course and Canvas's rate-limit bucket starts near 700. The
trade is explicit: a page that gains a new file link keeps its previously-found list
until local data is cleared. Worth it, since being throttled costs the whole
refresh rather than one stale page.

### 30. Manual tasks live in the personal layer

An exam is announced in lecture, appears on no Canvas page, and is the most
important date of the term. This extension cannot write to Canvas — by
construction, permanently — so the only place such a date can live is the overlay,
where it survives every refresh and `Clear local data`.

`OwnTask` is presented as an ordinary `Task` with `source: "manual"`, so Today and
the side panel need no special case. Two details are load-bearing:

- **`htmlUrl` is the empty string**, because there is no page for this anywhere.
  Rendering code checks for it and shows text; an `<a href="">` navigates to the
  panel itself.
- **A missing time means 23:59, not midnight.** "The exam is on the 7th" means the
  7th is still ahead of you all day; midnight would mark it overdue for the entire
  day it is due.

The local-wall-clock ↔ ISO-UTC conversion is one tested function rather than
arithmetic at the form. `new Date("2026-10-07T23:59")` with no zone suffix parses as
local time, which is what someone typing into a date field means; and the inverse is
built from local date parts, because slicing an ISO string shows a New York user a
date one day later than the one they entered — and then saves it.

### `useTasks`, and why there is a second chokepoint

Three sources now feed one list. `useTasks` merges them, drops hidden courses and
sorts, and every surface reads it. Same reasoning as `useCourseGroups`: the first
time a filter lived in a function no view called, the bug shipped and was visible
on first open. `wiring.test.ts` checks the chain in two links — every task surface
goes through the hook, and the hook consults `isCourseHidden` — because checking
only one half passes in exactly the case that broke.

## Roadmap, not built

### The announcement / syllabus / exam-schedule scanner

Read announcements, the syllabus page and any exam-schedule page for dates, and
present them as a **"Needs review"** list rather than as tasks. Dates extracted from
prose are guesses, and a guess presented as a deadline is worse than no deadline —
the review step is the whole design. It would produce `OwnTask`s on acceptance,
which is why manual tasks came first.

### Export for AI

Package a course or a single lecture — files plus a generated summary of the course
structure, due dates and exam information — for upload into Claude, ChatGPT or a
Gemini notebook. The per-file download record is the piece it builds on.

### A Grades view

Canvas grades and Gradescope scores in one place. Gradescope's assignments table
already carries a score column; nothing else exists yet.

---

## Milestone 4, Part 1 — the "Needs review" scanner

### 31. Nothing the scanner finds becomes a task on its own

Every date in this pipeline is a **guess about English**. A professor writes "we'll push
HW4 to next Wednesday" and no amount of rule-writing makes that as reliable as a `due_at`
field. A guess presented as a deadline is worse than no deadline: the student stops
checking, and the one time the parse was wrong they miss something.

So a candidate is a *proposal with its evidence attached*, and a human confirms it. The
review step is the design, not a safety net bolted onto it. `wiring.test.ts` enforces the
property structurally — the service worker extracts and stores, and only
`useReview.confirm` writes — because "auto-confirm the high-confidence ones" is a small,
reasonable-looking change that would quietly undo the whole thing.

### 32. A candidate needs a keyword *and* a date

Neither alone. A syllabus is full of dates with no keyword near them, and the stated
acceptance case — "The homeworks will be a good guide" — is a keyword with no date. Both
produce nothing.

The other structural filter matters just as much: **a time with no day may inform a
candidate but may never create one.** "There will be an alternate sitting at 4:30 PM in
CIS 424" parses cleanly against the reference date and would silently invent a deadline
today.

### 33. Three things chrono-node does that had to be handled

Measured against the real sentences rather than assumed:

| Behaviour | Why it matters |
| --- | --- |
| `"now"` parses as a date | "HW4 is *now* due next Wednesday" yields `now`, `next Wednesday at 11:59pm`, and `Monday`. Taking the first proposes today. |
| A bare weekday gets an invented noon | "due Friday" comes back at 12:00, and the `Date` cannot say the hour was assumed — only `isCertain("hour")` can. |
| A bare time resolves against the reference | Silently becomes today at that time. |

`isCertain` is the distinction everything turns on, because chrono fills in every
component of the `Date` it returns. A deadline with no stated time becomes 11:59 PM; an
*event* keeps its day and carries `hasTime: false`, so the UI shows an empty time field
and says the time was not stated.

An earlier version returned no date at all for an untimed exam, reasoning that guessing
when an exam starts is worse than asking. That threw away the day along with the hour, so
"don't forget Prelim 1 on Sep 29" became a dateless proposal that could not be compared
or merged — and it then beat the detailed announcement it was reminding people about.

### 34. Relative dates resolve against the post, not today

"Next Wednesday" in an announcement from three weeks ago is not next Wednesday. Resolving
against *today* would march every relative date in the archive forward every day it went
unread. The syllabus has no useful publication date of its own, so it resolves against
the term's start.

### 35. Sentence splitting is where this silently fails

The failure mode is not a wrong answer, it is **silence**: split a sentence in the wrong
place and the keyword lands in one fragment and the date in another, so nothing is found
and the announcement looks like it mentioned no dates.

`Prelim 1: Tue. Sep. 29, 7:30-9:00 p.m., Phillips 101.` contains four abbreviations, each
ending in a full stop. And an exam schedule is a list or a table whose rows carry no
punctuation at all — so `htmlToText` makes block elements newlines, and a newline ends a
sentence here regardless. Table *cells* separate with a space rather than a newline,
because a row is one statement and breaking at every cell scatters the subject, the date
and the room into four fragments, none of them a candidate.

### 36. Canonical subjects are the whole matching mechanism

`"HW4"`, `"homework 4"` and `"Homework #4"` all reduce to `"Homework 4"`, and so does a
Canvas assignment titled "Homework 4: Waveguides". That shared canonical form is how a
proposal is recognised as a **change to something already tracked** rather than a new
task — and nothing fuzzier is used, because a looser match would apply an extension to
the wrong assignment and silently move its deadline.

### 37. Classification is reactive, not baked into the snapshot

The extractor runs in the service worker and stores raw candidates. Whether a candidate is
a new task, a date change, or already handled depends on the **live** task list, which
changes without a word of the prose changing.

This is what the acceptance case turns on: the user had already added Prelim 1 by hand, so
the proposal is recognised as a match and never shown. Matching is at **day** resolution,
not to the minute — a user who typed 7:00, or left the time blank, means the same exam, and
handing them their own entry back as a "change" over a rounding difference is exactly the
behaviour that teaches someone to stop reading the list.

### 38. Confirming a change writes to the overlay, never to Canvas

A date change on a manual task edits that task. A date change on a Canvas or Gradescope
task becomes a **personal due-date override** on `task:<id>`, applied at read time, with
the original kept on `overriddenFrom` so the row can say *what moved*. Canvas is not
written to — not here, not ever — and a date that quietly disagreed with Canvas for no
visible reason would be indistinguishable from a bug.

### 39. Locations are anchored, because a date has the shape of a room

`Phillips 101` and `September 29` are the same pattern: a capitalised word followed by a
number. The patterns are anchored on "in"/"at" where possible, and the end-anchored
fallback that reads a schedule row's trailing field is only safe because of
`NOT_A_BUILDING` — which lists months and weekdays in full *and* abbreviated, after
"Don't forget Prelim 1 on Sep 29." gave the exam a location of "Sep 29".

### The extractor interface

`Extractor` takes plain text and returns candidates. `ruleBasedExtractor` is one
implementation; a model-backed one satisfies the same interface and could run alongside
rather than instead, since candidates carry `extractor` so two sources of proposal can be
told apart. Everything a model would need is already in `ExtractorSource`, and
classification is deliberately not the extractor's job.

### What is reported, and why

`ReviewScan` carries how many sources were read, how many candidates came out, and what
could not be read — surfaced in Settings. A scanner reading prose will be wrong sometimes,
and the only way to know how often is to know how much it proposed.
