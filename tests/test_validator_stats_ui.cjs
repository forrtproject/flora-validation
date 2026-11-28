/* Run with: node tests/test_validator_stats_ui.cjs
 * Validator Stats: the email and contributor columns, the per-column filters, the
 * "Ready to invite" preset and the contributor tick. All requests are intercepted.
 * No web server, database, or remote service runs.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "..");
const KEY = "flora.admin.statsFilters.v1";
const FILES = {
  "/": "index.html", "/app.js": "app.js", "/style.css": "style.css",
  "/adjudication.js": "adjudication.js", "/adjudication.css": "adjudication.css",
};

async function serveFile(route, url) {
  if (url.hostname !== "flora.test") return route.fulfill({ status: 200, body: "" }), true;
  if (!FILES[url.pathname]) return false;
  const type = url.pathname.endsWith(".js") ? "text/javascript" : url.pathname.endsWith(".css") ? "text/css" : "text/html";
  await route.fulfill({ status: 200, contentType: type, body: await fs.readFile(path.join(root, "docs", FILES[url.pathname])) });
  return true;
}

async function until(check, what) {
  for (let i = 0; i < 400; i++) {
    if (await check()) return;
    await new Promise(r => setTimeout(r, 25));
  }
  throw new Error(`timed out waiting for ${what}`);
}

const XSS = '<img src=x onerror="window.__xss=1">@example.org';
const row = (id, handle, fields) => ({
  id, handle, email: `${handle}@example.org`, validator_tier: 0, total_judgements: 30, total_points: 0,
  joined: "2026-01-10", last_login_at: "2026-11-27T09:00:00+00:00", timed_count: 30,
  avg_min: 3.2, median_min: 2.5, min_min: 0.5, max_min: 12, flagged_count: 0, approved_count: 0,
  approved_unflagged_count: 0, flora_contributor: false, flora_contributor_at: null, flora_contributor_by: null,
  ...fields,
});
const VALIDATORS = () => [
  row(1, "nineteen", { approved_count: 21, approved_unflagged_count: 19, flagged_count: 2 }),
  row(2, "twenty", { email: XSS, validator_tier: 1, approved_count: 20, approved_unflagged_count: 20 }),
  row(3, "twentyfive", { email: null, validator_tier: 2, approved_count: 25, approved_unflagged_count: 25 }),
  row(4, "already", { approved_count: 31, approved_unflagged_count: 30, flagged_count: 1, flora_contributor: true,
    flora_contributor_at: "2026-11-20T10:00:00+00:00", flora_contributor_by: "luke" }),
  row(5, "newcomer", { total_judgements: 0, timed_count: 0, avg_min: null, median_min: null, min_min: null,
    max_min: null, last_login_at: null }),
];

async function openAdmin(browser, server, init) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: "en-US" });
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  if (init) await page.addInitScript(init.script, init.arg);
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (await serveFile(route, url)) return;
    const post = route.request().method() === "POST";
    if (url.pathname === "/api/me") return route.fulfill({ json: { kind: "admin", admin: { handle: "Hamid", trusted: true } } });
    if (url.pathname === "/api/leaderboard") return route.fulfill({ json: [] });
    if (url.pathname === "/api/admin/stats") {
      return route.fulfill({ json: { validators: server.validators,
        summary: { total_validators: 5, total_judgements: 120, total_validated: 90, total_review: 4 },
        invite_min_approved_unflagged: 20 } });
    }
    const tick = url.pathname.match(/^\/api\/admin\/validators\/(\d+)\/contributor$/);
    if (post && tick) {
      const body = route.request().postDataJSON();
      server.posts.push({ id: +tick[1], body });
      if (server.fail) return route.fulfill({ status: 500, json: { detail: "The database is unavailable" } });
      const v = server.validators.find(x => x.id === +tick[1]);
      v.flora_contributor = body.contributor;
      v.flora_contributor_at = body.contributor ? (v.flora_contributor_at || "2026-11-28T08:00:00+00:00") : null;
      v.flora_contributor_by = body.contributor ? (v.flora_contributor_by || "Hamid") : null;
      return route.fulfill({ json: { id: v.id, handle: v.handle, flora_contributor: v.flora_contributor,
        flora_contributor_at: v.flora_contributor_at, flora_contributor_by: v.flora_contributor_by } });
    }
    return route.fulfill({ json: { records: [], entries: [], total: 0, validators: [], counts: {} } });
  });
  await page.goto("http://flora.test/");
  await page.locator("#admin-screen").waitFor();
  await page.evaluate(() => document.querySelector("#mobile-warning")?.classList.add("dismissed"));
  return { page, errors };
}

async function openStats(page) {
  await page.locator('.admin-tab-btn[data-tab="stats"]').click();
  await page.locator("#admin-stats-body tr[data-id]").first().waitFor();
}

// signOutAdmin reloads the page, so it is not awaited inside the page.
async function signOut(page) {
  await Promise.all([page.waitForNavigation(), page.evaluate(() => { signOutAdmin(); })]);
  await page.locator("#admin-screen").waitFor();
}

const shownIds = page => page.locator("#admin-stats-body tr[data-id]")
  .evaluateAll(rows => rows.map(r => +r.dataset.id));
const filter = (page, key) => page.locator(`[data-stats-filter="${key}"]`);
const clear = page => page.locator("#admin-stats-clear").click();
const showing = page => page.locator("#admin-stats-showing").innerText();
const readyCount = page => page.locator("#admin-stats-ready-count").innerText();
const box = (page, id) => page.locator(`#admin-stats-body .contributor-toggle[data-id="${id}"]`);

async function mainTests(browser) {
  const server = { validators: VALIDATORS(), posts: [], fail: false };
  const { page, errors } = await openAdmin(browser, server);
  await page.evaluate(key => localStorage.removeItem(key), KEY);
  await openStats(page);
  assert.deepEqual(await shownIds(page), [1, 2, 3, 4, 5]);
  assert.equal(await showing(page), "Showing 5 of 5");
  assert.equal(await readyCount(page), "2");

  // Every row, the header and the filter row have one cell per column.
  const counts = await page.evaluate(() => ({
    head: document.querySelectorAll("#admin-stats-head > th").length,
    filters: document.querySelectorAll("#admin-stats-table .admin-stats-filters > th").length,
    rows: [...document.querySelectorAll("#admin-stats-body tr")].map(r => r.children.length),
  }));
  assert.equal(counts.head, 16);
  assert.equal(counts.filters, counts.head);
  assert.deepEqual(counts.rows, Array(5).fill(counts.head));

  // The email is text, not markup; a missing one is a muted dash.
  const emailCell = id => page.locator(`#admin-stats-body tr[data-id="${id}"] .admin-email-cell`);
  assert.equal(await emailCell(2).innerText(), XSS);
  assert.equal(await page.locator("#admin-stats-body img").count(), 0);
  assert.equal(await page.evaluate(() => window.__xss), undefined);
  assert.equal(await emailCell(3).innerText(), "—");
  assert.equal(await emailCell(3).locator(".admin-email-none").count(), 1);
  assert.equal(await page.locator("#admin-stats-body .validator-name-cell[title]").count(), 0, "the old tooltip is gone");
  assert.equal(await box(page, 4).isChecked(), true);
  assert.equal(await box(page, 4).getAttribute("title"), "Marked by luke on 20 Nov 2026");
  assert.equal(await box(page, 4).getAttribute("aria-label"), "already is a FLoRA contributor");
  assert.equal(await box(page, 1).getAttribute("title"), null);

  // "Ready to invite": 20 or more approved and unflagged, not a contributor yet.
  await filter(page, "handle").fill("nine");
  await page.locator("#admin-stats-ready").click();
  assert.deepEqual(await shownIds(page), [2, 3]);
  assert.equal(await filter(page, "handle").inputValue(), "", "the preset clears the other filters");
  assert.equal(await filter(page, "approved_unflagged").inputValue(), "20");
  assert.equal(await filter(page, "contributor").inputValue(), "no");
  assert.equal(await showing(page), "Showing 2 of 5");
  assert.deepEqual(await page.locator("#admin-stats-body tr td:first-child").allInnerTexts(), ["1", "2"]);

  // Contains, case-insensitive, and the focus stays in the box being typed in.
  await clear(page);
  assert.deepEqual(await shownIds(page), [1, 2, 3, 4, 5]);
  await filter(page, "handle").click();
  await page.keyboard.type("TWEN");
  assert.deepEqual(await shownIds(page), [2, 3]);
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.statsFilter), "handle");
  await clear(page);
  await filter(page, "email").fill("EXAMPLE");
  assert.deepEqual(await shownIds(page), [1, 2, 4, 5]);

  // Numbers: a bare one means at least; an operator says otherwise.
  await clear(page);
  await filter(page, "approved_unflagged").fill("25");
  assert.deepEqual(await shownIds(page), [3, 4]);
  await filter(page, "approved_unflagged").fill("<20");
  assert.deepEqual(await shownIds(page), [1, 5]);
  await filter(page, "approved_unflagged").fill("=20");
  assert.deepEqual(await shownIds(page), [2]);
  await clear(page);
  await filter(page, "flagged").fill("<=0");
  assert.deepEqual(await shownIds(page), [2, 3, 5]);
  await clear(page);
  await filter(page, "avg").fill(">= 3");
  assert.deepEqual(await shownIds(page), [1, 2, 3, 4], "a validator with no timed records matches no number");
  await filter(page, "avg").fill("<");
  assert.deepEqual(await shownIds(page), [1, 2, 3, 4, 5], "a half-typed number filters nothing");
  assert.equal(await filter(page, "avg").getAttribute("aria-invalid"), "true");

  // Selects.
  await clear(page);
  assert.equal(await filter(page, "avg").getAttribute("aria-invalid"), null);
  await filter(page, "contributor").selectOption("yes");
  assert.deepEqual(await shownIds(page), [4]);
  await filter(page, "contributor").selectOption("no");
  assert.deepEqual(await shownIds(page), [1, 2, 3, 5]);
  await filter(page, "tier").selectOption("2");
  assert.deepEqual(await shownIds(page), [3]);

  // Nothing matches: its own message, not "No data yet".
  await clear(page);
  await filter(page, "handle").fill("nobody");
  assert.deepEqual(await shownIds(page), []);
  assert.equal(await page.locator("#admin-stats-nomatch").isVisible(), true);
  assert.equal(await page.locator("#admin-stats-empty").isVisible(), false);
  assert.equal(await showing(page), "Showing 0 of 5");
  await clear(page);
  assert.equal(await page.locator("#admin-stats-nomatch").isVisible(), false);

  // The filters survive a reload.
  await filter(page, "handle").fill("twen");
  await filter(page, "contributor").selectOption("no");
  await page.reload();
  await page.locator("#admin-screen").waitFor();
  await openStats(page);
  assert.equal(await filter(page, "handle").inputValue(), "twen");
  assert.equal(await filter(page, "contributor").inputValue(), "no");
  assert.deepEqual(await shownIds(page), [2, 3]);

  // A tick under the preset saves at once and leaves the row in place to undo.
  await page.locator("#admin-stats-ready").click();
  await box(page, 2).check();
  await until(async () => server.posts.length === 1 && !(await box(page, 2).isDisabled()), "the tick to save");
  assert.deepEqual(server.posts[0], { id: 2, body: { contributor: true } });
  assert.deepEqual(await shownIds(page), [2, 3], "not filtered again after a tick");
  assert.equal(await box(page, 2).isChecked(), true);
  assert.equal(await box(page, 2).getAttribute("title"), "Marked by Hamid on 28 Nov 2026");
  assert.equal(await readyCount(page), "1");
  await box(page, 2).uncheck();
  await until(async () => server.posts.length === 2 && !(await box(page, 2).isDisabled()), "the untick to save");
  assert.deepEqual(server.posts[1], { id: 2, body: { contributor: false } });
  assert.equal(await box(page, 2).getAttribute("title"), null);
  assert.equal(await readyCount(page), "2");

  // A failed save puts the box back and says why.
  server.fail = true;
  await box(page, 3).click();
  await page.locator("#dialog-modal:not(.hidden)").waitFor();
  assert.match(await page.locator("#dialog-message").innerText(), /database is unavailable/);
  assert.equal(await box(page, 3).isChecked(), false);
  assert.equal(await box(page, 3).isDisabled(), false);
  assert.equal(await readyCount(page), "2");
  await page.locator("#dialog-buttons button", { hasText: "OK" }).click();
  server.fail = false;

  // Signing out forgets this admin's filters.
  assert.notEqual(await page.evaluate(key => localStorage.getItem(key), KEY), null);
  await signOut(page);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), KEY), null);
  assert.deepEqual(errors, []);
  await page.close();
}

// Storage that throws for the filters' key (a blocked or full store). Only that key:
// other code in app.js reads localStorage at load and is not what is tested here.
function throwingStorage(key) {
  for (const name of ["getItem", "setItem", "removeItem"]) {
    const original = Storage.prototype[name];
    Storage.prototype[name] = function (k, ...rest) {
      if (k === key) throw new DOMException("blocked", "SecurityError");
      return original.call(this, k, ...rest);
    };
  }
}

async function blockedStorageTests(browser) {
  const server = { validators: VALIDATORS(), posts: [], fail: false };
  const { page, errors } = await openAdmin(browser, server, { script: throwingStorage, arg: KEY });
  await openStats(page);
  assert.deepEqual(await shownIds(page), [1, 2, 3, 4, 5]);
  await filter(page, "handle").fill("twen");
  assert.deepEqual(await shownIds(page), [2, 3]);
  await page.locator("#admin-stats-ready").click();
  assert.deepEqual(await shownIds(page), [2, 3]);
  await signOut(page);
  assert.deepEqual(errors, []);
  await page.close();
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    await mainTests(browser);
    await blockedStorageTests(browser);
    console.log("validator stats UI: ok");
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exit(1);
});
