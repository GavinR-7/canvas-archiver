const runButton = document.getElementById("run");
const out = document.getElementById("out");

const esc = (v) => String(v ?? "").replace(/[&<>"']/g,
  (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function hits(obj) {
  const entries = Object.entries(obj ?? {});
  if (entries.length === 0) return "";
  return `<div class="hits">selectors matched: ${entries
    .map(([k, v]) => `${esc(k)}=<b class="${v ? "yes" : "no"}">${esc(v)}</b>`)
    .join(" · ")}</div>`;
}

function authRow(r) {
  const authed = r.ok && r.looksLoggedIn && !r.looksLikeLogin;
  return `<div style="margin:6px 0">
    <span class="verdict ${authed ? "yes" : "no"}">${authed ? "AUTHED" : "NOT AUTHED"}</span>
    — HTTP ${esc(r.status)}${r.redirected ? " (redirected)" : ""}
    <pre>final: ${esc(r.finalUrl)}
content-type: ${esc(r.contentType)}
bytes: ${esc(r.length)}
looksLoggedIn: ${esc(r.looksLoggedIn)}   looksLikeLogin: ${esc(r.looksLikeLogin)}${
      r.error ? `\nerror: ${esc(r.error)}` : ""}</pre>
  </div>`;
}

function render(report) {
  out.innerHTML = report.tests.map((t) => {
    let body = `<p class="detail">${esc(t.detail)}</p>`;

    if (t.name.startsWith("A")) {
      body += t.results.map(authRow).join("");
    }

    if (t.courses) {
      body += `<table><tr><th>id</th><th>shortname</th><th>name</th><th>term</th></tr>` +
        t.courses.map((c) => `<tr><td>${esc(c.id)}</td><td><b>${esc(c.shortname)}</b></td>
          <td>${esc(c.name)}</td><td>${esc(c.term)}</td></tr>`).join("") + `</table>`;
      if (t.terms?.length) body += `<pre>term headings: ${esc(t.terms.join(" | "))}</pre>`;
    }

    if (t.rows) {
      body += `<div class="hits">${esc(t.rowCount)} row(s) parsed</div>`;
      body += t.rows.map((r) => `<pre>${esc(r.name)}
  status: ${esc(r.status)}    score: ${esc(r.score)}
  href:   ${esc(r.href)}
  dates:  ${r.dateCells.map((d) => `\n    [${esc(d.cls)}] text="${esc(d.text)}" attrs="${esc(d.attrs)}"`).join("")}
  iso-like in row: ${esc(JSON.stringify(r.isoLike))}</pre>`).join("");
    }

    if (t.results && !t.name.startsWith("A")) {
      body += `<pre>${esc(JSON.stringify(t.results, null, 1))}</pre>`;
    }

    body += hits(t.selectorHits);
    if (t.page) body += authRow(t.page);

    return `<section class="test"><h2>${esc(t.name)}</h2>${body}</section>`;
  }).join("");
}

runButton.addEventListener("click", async () => {
  runButton.disabled = true;
  runButton.textContent = "Running…";
  out.textContent = "";
  try {
    const report = await chrome.runtime.sendMessage({ type: "RUN_GS_SPIKE" });
    render(report);
    console.log("[gs-spike] full report", report);
  } catch (error) {
    out.innerHTML = `<pre>${esc(error)}</pre>`;
  } finally {
    runButton.disabled = false;
    runButton.textContent = "Run spike again";
  }
});
