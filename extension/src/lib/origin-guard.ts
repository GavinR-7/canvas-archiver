/**
 * One origin check, used by every credentialed request this extension makes.
 *
 * Extracted when Gradescope became a second host. The rule from
 * `ARCHITECTURE.md § Credential scoping` — credentials only ever go to the
 * configured host, checked by scheme, host *and* port — now has to hold for two
 * hosts rather than one, and the wrong way to do that is to write the check
 * twice. A second copy is a second thing to forget to update.
 *
 * The comparison is on `URL.origin`, which normalises the default port away and
 * lower-cases the host, so one equality covers all three components. Subdomains
 * are rejected: an origin is an exact triple, and `evil.gradescope.com` is not
 * `www.gradescope.com`.
 */

/** Hosts allowed to use plain HTTP, so tests can run against a local stub. */
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export class CredentialScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CredentialScopeError";
  }
}

/**
 * Confirm `url` is safe to send a credentialed request to. Returns it unchanged.
 *
 * @param service Named in the error, so a failure says which credential was
 *   about to go where rather than leaving it to be inferred.
 * @throws {CredentialScopeError} if the target is anything but `expectedOrigin`.
 */
export function assertOrigin(
  url: string,
  expectedOrigin: string,
  service: string,
): string {
  let parsed: URL;
  let expected: URL;
  try {
    parsed = new URL(url);
    expected = new URL(expectedOrigin);
  } catch {
    throw new CredentialScopeError(`Refusing to request a malformed URL: ${url}`);
  }

  if (parsed.protocol !== "https:" && !LOOPBACK_HOSTS.has(parsed.hostname)) {
    throw new CredentialScopeError(
      `Refusing to send credentials over ${parsed.protocol}// to ${parsed.hostname}.`,
    );
  }

  if (parsed.origin !== expected.origin) {
    throw new CredentialScopeError(
      `Refusing to send ${service} credentials to ${parsed.origin} — ` +
        `configured ${service} is ${expected.origin}.`,
    );
  }

  return url;
}
