/**
 * Gradescope failures, as distinct types.
 *
 * `GradescopeSignedOutError` is the one that matters. Gradescope serves its login
 * page with **HTTP 200** — measured — so a client that only checks the status
 * code reports a healthy session forever and the UI shows an empty, confident
 * "nothing due". That failure is silent, plausible and costs a deadline, which is
 * why it gets its own type and its own banner rather than being folded into a
 * generic error.
 */

export class GradescopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GradescopeError";
  }
}

export class GradescopeSignedOutError extends GradescopeError {
  constructor(
    message = "You're not signed in to Gradescope. Open gradescope.com and log in.",
  ) {
    super(message);
    this.name = "GradescopeSignedOutError";
  }
}
