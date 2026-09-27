/**
 * Gradescope spike — service worker side.
 *
 * Unlike Canvas, Gradescope has no public JSON API. It is a server-rendered
 * Rails app, so anything we read comes out of HTML. Five questions:
 *
 *   A. Does an existing gradescope.com session authenticate a cross-origin
 *      fetch from the extension, the way Canvas's did? (include vs omit, so a
 *      pass actually proves the cookie is doing the work.)
 *   B. Is the course list parseable, and what exactly do the course
 *      shortname / name / term strings look like? Those strings are what any
 *      automatic Canvas mapping would have to match on.
 *   C. Is the assignments table parseable — name, status, released, due, late
 *      due — and are there **machine-readable** date attributes, or only the
 *      display text "Oct 07 at 11:59PM"?
 *   D. Is there any JSON endpoint that would let us skip HTML entirely?
 *   E. How fragile is the parse? Reported as which selectors matched, so a
 *      future Gradescope redesign shows up as named misses rather than silence.
 *
 * Everything is reported as structured data. Nothing is stored.
 */

const ORIGIN = "https://www.gradescope.com";

/** Fetch a page and report enough to judge both auth and structure. */
async function fetchPage(path, credentials) {
  const url = `${ORIGIN}${path}`;
  try {
    const response = await fetch(url, {
      credentials,
      headers: { Accept: "text/html,application/xhtml+xml" },
      redirect: "follow",
    });
    const body = await response.text();

    return {
      ok: response.ok,
      status: response.status,
      finalUrl: response.url,
      redirected: response.redirected,
      contentType: response.headers.get("content-type"),
      // Two independent signals, because a login page can return HTTP 200.
      looksLoggedIn:
        /href="\/courses\/\d+/.test(body) || /js-logout|Log Out|sign_out/i.test(body),
      looksLikeLogin:
        /session\[email\]|id="session_email"|Log In<\/|forgot_password/i.test(body),
      length: body.length,
      body,
      error: null,
    };
  } catch (error) {
    return { ok: false, status: null, error: String(error), body: "" };
  }
}

/** Strip a report down to something safe to render and structured-clone. */
function summarise(page) {
  const { body, ...rest } = page;
  return rest;
}

/**
 * Parse the dashboard's course list.
 *
 * Gradescope renders each course as an anchor wrapping a `.courseBox`. The
 * shortname ("CS 3700") and full name are separate elements, which matters:
 * the shortname is the thing that could match a Canvas `course_code`.
 *
 * Parsing is done with regex rather than DOMParser because a service worker has
 * no DOM. That is itself a finding — see the report.
 */
function parseCourses(html) {
  const courses = [];
  const seen = new Set();

  // Anchor to a course, then pull the labelled spans out of its neighbourhood.
  const blockRe = /<a[^>]+href="\/courses\/(\d+)"[^>]*>([\s\S]{0,900}?)<\/a>/g;
  for (const match of html.matchAll(blockRe)) {
    const id = match[1];
    if (seen.has(id)) continue;
    seen.add(id);

    const block = match[2];
    const pick = (cls) => {
      const m = block.match(
        new RegExp(`class="[^"]*${cls}[^"]*"[^>]*>([\\s\\S]*?)<`, "i"),
      );
      return m ? m[1].replace(/\s+/g, " ").trim() : null;
    };

    courses.push({
      id,
      shortname: pick("courseBox--shortname"),
      name: pick("courseBox--name"),
      term: pick("courseBox--term"),
      totalAssignments: pick("courseBox--assignments"),
    });
  }

  // Terms are rendered as headings above groups of course boxes.
  const terms = [...html.matchAll(/class="[^"]*courseList--term[^"]*"[^>]*>([^<]+)</g)]
    .map((m) => m[1].trim());

  return { courses, terms, selectorHits: {
    courseAnchor: courses.length,
    shortname: courses.filter((c) => c.shortname).length,
    name: courses.filter((c) => c.name).length,
    term: courses.filter((c) => c.term).length,
    termHeadings: terms.length,
  } };
}

/**
 * Parse a course's student assignments table.
 *
 * The decisive question is whether dates carry a machine-readable attribute.
 * Gradescope's submission-time chart has historically rendered
 * `<span class="submissionTimeChart--dueDate" datetime="2026-10-07 23:59:00 -0400">`
 * — an absolute timestamp *with offset*, which would remove all ambiguity. If it
 * is there we use it; if not we are parsing "Oct 07 at 11:59PM" and inferring a
 * year and a timezone, which is far worse. So both are reported.
 */
function parseAssignments(html) {
  const rows = [];

  // Each assignment is a <tr> in the student table.
  const tableMatch = html.match(
    /id="assignments-student-table"[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/,
  );
  const tbody = tableMatch ? tableMatch[1] : html;

  for (const rowMatch of tbody.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const row = rowMatch[1];

    const name =
      row.match(/class="[^"]*table--primaryLink[^"]*"[^>]*>(?:<a[^>]*>)?([^<]+)/)?.[1] ??
      row.match(/<th[^>]*>\s*(?:<a[^>]*>)?([^<]+)/)?.[1] ??
      null;
    if (!name) continue;

    const href = row.match(/href="(\/courses\/\d+\/assignments\/\d+[^"]*)"/)?.[1] ?? null;

    const status =
      row.match(/class="[^"]*submissionStatus--text[^"]*"[^>]*>([^<]*)/)?.[1] ??
      row.match(/class="[^"]*submissionStatus[^"]*"[^>]*>([^<]*)/)?.[1] ??
      null;

    const score = row.match(/class="[^"]*submissionStatus--score[^"]*"[^>]*>([\s\S]*?)<\//)?.[1];

    // Every date-ish element, with BOTH its attributes and its text, so we can
    // see which form is actually available.
    const dateCells = [...row.matchAll(
      /class="([^"]*submissionTimeChart--[^"]*)"([^>]*)>([^<]*)/g,
    )].map((m) => ({
      cls: m[1].trim(),
      attrs: m[2].trim().slice(0, 200),
      text: m[3].replace(/\s+/g, " ").trim(),
    }));

    // Anything at all that looks like an ISO timestamp anywhere in the row.
    const isoLike = [...row.matchAll(/(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}\s*[+-]\d{4}?)/g)]
      .map((m) => m[1]);

    rows.push({
      name: name.replace(/\s+/g, " ").trim(),
      href,
      status: status ? status.replace(/\s+/g, " ").trim() : null,
      score: score ? score.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() : null,
      dateCells,
      isoLike,
    });
  }

  return {
    rows,
    selectorHits: {
      studentTable: tableMatch ? 1 : 0,
      rows: rows.length,
      named: rows.filter((r) => r.name).length,
      withStatus: rows.filter((r) => r.status).length,
      withDateCells: rows.filter((r) => r.dateCells.length > 0).length,
      withMachineReadableDates: rows.filter((r) => r.isoLike.length > 0).length,
    },
  };
}

/** D: is there a JSON route that would let us skip HTML entirely? */
async function probeJson(coursePath) {
  const candidates = [
    "/account.json",
    `${coursePath}.json`,
    `${coursePath}/assignments.json`,
  ];

  const results = [];
  for (const path of candidates) {
    try {
      const response = await fetch(`${ORIGIN}${path}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      const text = await response.text();
      let parsed = null;
      try { parsed = JSON.parse(text); } catch { /* not JSON */ }
      results.push({
        path,
        status: response.status,
        isJson: parsed !== null,
        contentType: response.headers.get("content-type"),
        preview: text.slice(0, 120),
      });
    } catch (error) {
      results.push({ path, status: null, error: String(error) });
    }
  }
  return results;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "RUN_GS_SPIKE") return false;

  (async () => {
    const report = { ranAt: new Date().toISOString(), tests: [] };

    // --- A: auth ---------------------------------------------------------
    const withCreds = await fetchPage("/account", "include");
    const withoutCreds = await fetchPage("/account", "omit");

    report.tests.push({
      name: "A. Session authentication",
      detail: "Cross-origin fetch from the extension, include vs omit.",
      results: [summarise(withCreds), summarise(withoutCreds)],
    });

    // --- B: course list --------------------------------------------------
    const courseParse = withCreds.ok ? parseCourses(withCreds.body) : { courses: [], terms: [], selectorHits: {} };
    report.tests.push({
      name: "B. Course list",
      detail: "Shortname / name / term, which is what a Canvas mapping must match on.",
      courses: courseParse.courses,
      terms: courseParse.terms,
      selectorHits: courseParse.selectorHits,
    });

    // --- C: assignments table -------------------------------------------
    const first = courseParse.courses[0];
    if (first) {
      const coursePath = `/courses/${first.id}`;
      const page = await fetchPage(coursePath, "include");
      const parsed = page.ok ? parseAssignments(page.body) : { rows: [], selectorHits: {} };

      report.tests.push({
        name: "C. Assignments table",
        detail: `Parsed ${coursePath} (${first.shortname ?? first.id}).`,
        page: summarise(page),
        rows: parsed.rows.slice(0, 12),
        rowCount: parsed.rows.length,
        selectorHits: parsed.selectorHits,
      });

      // --- D: JSON routes ----------------------------------------------
      report.tests.push({
        name: "D. JSON endpoints",
        detail: "Would let us skip HTML parsing entirely.",
        results: await probeJson(coursePath),
      });
    } else {
      report.tests.push({
        name: "C. Assignments table",
        detail: "Skipped — no course found to open.",
        rows: [], rowCount: 0, selectorHits: {},
      });
    }

    // --- E: apex host redirect ------------------------------------------
    let apex = null;
    try {
      const response = await fetch("https://gradescope.com/account", {
        credentials: "include", redirect: "follow",
      });
      apex = { status: response.status, finalUrl: response.url, redirected: response.redirected };
    } catch (error) {
      apex = { error: String(error) };
    }
    report.tests.push({
      name: "E. Host canonicalisation",
      detail: "Does the apex domain redirect to www? Decides the host permission.",
      results: [apex],
    });

    sendResponse(report);
  })();

  return true; // keep the channel open for the async reply
});
