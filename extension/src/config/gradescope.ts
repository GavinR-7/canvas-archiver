/**
 * Which Gradescope this build talks to, and why it is one origin.
 *
 * ## Why Gradescope at all
 *
 * Some courses keep every assignment on Gradescope and leave the Canvas course
 * empty — CS 3700 this term. Canvas's planner therefore reports nothing due, and
 * a tool that only reads Canvas is confidently wrong about the week. That is a
 * worse failure than not knowing.
 *
 * ## One origin, `www`
 *
 * The spike measured `https://gradescope.com/account` redirecting to
 * `https://www.gradescope.com/account`. So `www` is canonical and the apex is
 * never a *final* URL: requesting the apex is avoidable entirely, which is why
 * the manifest names one origin rather than two. Every URL is canonicalised
 * through `gradescopeUrl` before a fetch, so nothing can reach the apex by
 * accident and need a permission we did not ask for.
 *
 * Note what is **not** here: no `cookies` permission. The fetch result is itself
 * the session test — an unauthenticated request lands on `/login` — so reading
 * the cookie jar would add reach without adding information.
 */

/** The only Gradescope origin this extension ever contacts. */
export const GRADESCOPE_ORIGIN = "https://www.gradescope.com";

/** Match patterns for the manifest's `host_permissions`. */
export const gradescopeHostPermissions: string[] = [`${GRADESCOPE_ORIGIN}/*`];

/**
 * Absolute, canonical Gradescope URL for a path or relative href.
 *
 * Gradescope's own markup uses root-relative hrefs (`/courses/1367936`), and the
 * apex form appears in a redirect. Both are normalised here so the origin guard
 * has one shape to check.
 */
export function gradescopeUrl(pathOrUrl: string): string {
  const resolved = new URL(pathOrUrl, `${GRADESCOPE_ORIGIN}/`);
  if (resolved.hostname === "gradescope.com") resolved.hostname = "www.gradescope.com";
  return resolved.toString();
}
