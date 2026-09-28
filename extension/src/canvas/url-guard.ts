/**
 * Credentials only ever go to the configured Canvas host.
 *
 * The extension follows URLs that Canvas chooses: the `Link` header's `next`
 * is an absolute URL supplied by the server. A compromised or misconfigured
 * Canvas could point it anywhere, and `getAll` would follow it.
 *
 * ## How much does the browser already protect us?
 *
 * More than the CLI, but not enough to skip the check.
 *
 * - **Cookies are per-origin.** A fetch to `evil.com` would *not* carry the
 *   `canvas_session` cookie, so the Canvas credential itself cannot leak this
 *   way. This is the big difference from the Python client, where the bearer
 *   header travels with whatever URL it is given.
 * - **CORS would block reading the response**, since `host_permissions` covers
 *   only Canvas and Gradescope.
 *
 * What remains, and why this module exists anyway:
 *
 * - **The request still fires.** A URL is a channel: `https://evil.com/?x=…`
 *   exfiltrates whatever is in the path, response unread.
 * - **Other sites' cookies would be sent.** With `credentials: "include"`, a
 *   request to a host the user is logged into carries *that* site's session —
 *   an authenticated action on a third party, triggered by Canvas.
 * - **Defence in depth is nearly free here.** One comparison per request.
 *
 * The comparison itself lives in `lib/origin-guard.ts`, shared with Gradescope.
 * This module keeps the Canvas-specific default and the Canvas error type.
 */

import { CanvasError } from "./errors";
import { DEFAULT_CANVAS_ORIGIN } from "@/src/config/canvas";
import { assertOrigin } from "@/src/lib/origin-guard";

/**
 * A scope violation, in the Canvas error family.
 *
 * Deliberately a `CanvasError`: the client and `api.ts` both discriminate on
 * that family, and a scope failure must be caught by the same handling as any
 * other refusal to talk to Canvas.
 */
export class CredentialScopeError extends CanvasError {
  constructor(message: string) {
    super(message);
    this.name = "CredentialScopeError";
  }
}

/**
 * Confirm `url` is safe to send a credentialed request to. Returns it.
 *
 * @throws {CredentialScopeError} if the target is anything but Canvas.
 */
export function assertCanvasOrigin(
  url: string,
  expectedOrigin: string = DEFAULT_CANVAS_ORIGIN,
): string {
  try {
    return assertOrigin(url, expectedOrigin, "Canvas");
  } catch (error) {
    throw new CredentialScopeError(
      error instanceof Error
        ? `${error.message} This can happen if a pagination link points ` +
          `off-host, which a healthy Canvas does not do.`
        : String(error),
    );
  }
}
