/* Run with: node tests/test_flora_exclusions_ui.cjs
 * Excluding a FLoRA record from its editor: the dialog's scopes and live preview (an
 * answer for a scope no longer chosen is dropped), Exclude held back while the
 * preview loads or refuses and until the reason is long enough, the request carrying
 * the records the preview showed, a changed plan refused, and the editor closing on
 * success. Then the Excluded chip and list, and a restore confirmed in place, never
 * in a browser dialog. All requests are intercepted; no server, database, or remote
 * service runs.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");

const XSS = '<img src=x onerror="window.__xss=1">';
const EXCLUSION_ID = "5d1c2d4e-0000-4000-8000-000000000001";

(async () => {
  const root = path.resolve(__dirname, "..");
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("dialog", dialog => { errors.push("dialog: " + dialog.message()); dialog.dismiss(); });
  // Waits for something the intercepted requests record, which the page cannot see.
  const until = async (check, what) => {
    for (let i = 0; i < 100 && !check(); i++) await page.waitForTimeout(50);
    assert(check(), what);
  };

  const previews = [];
  const excludes = [];
  const restores = [];
  let gridLoads = 0;
  let listLoads = 0;
  let excludeStatus = 409;
  let pairDelay = 800;
  const editing = { version: 0, fields: [
    { field: "doi_o", label: "doi_o", group: "Original", long: false, choices: null, value: "10.1/preprint" }],
    history: [], source_edits: [], type_change: null };
  const record = { flora_id: "REPL-000482", export_id: "FLORA-000430", source_display_id: "REPL-000482",
                   source_record_id: "id-1", type: "replication", source: "replications",
                   doi_o: "10.1/preprint", doi_r: "10.1/report", merged_sources: [], editing };
  const pairPreview = {
    scope: "pair", flora_id: "REPL-000482", export_id: "FLORA-000430", refusal: null,
    matches_on: [{ doi_o: "10.1/preprint" + XSS, doi_r: "10.1/report", url_r: null }],
    removes: [{ label: "REPL-000482", flora_id: "REPL-000482", export_id: "FLORA-000430",
                doi_o: "10.1/preprint", doi_r: "10.1/report", url_r: null }],
    warnings: ["It has 2 corrections. They stay in its log and apply again if it is restored."],
    corrections: 2,
    effect: "It leaves the FLoRA tab at once. Download full CSV and the public API change at the next pipeline run.",
  };
  const paperPreview = {
    ...pairPreview, scope: "paper", matches_on: [], removes: [],
    refusal: { code: "other_sources",
               message: "Not from the entry sheets, so not excluded here: VAL-000002 (validated on this website: send it back for review in Entries)." + XSS },
  };
  const exclusions = [
    { exclusion_id: EXCLUSION_ID, scope: "pair", by_script: false, added_by: "luke",
      added_at: "2026-12-07T10:00:00Z", reason: "Its own preprint " + XSS,
      identifiers: [{ doi_o: "10.1/preprint", doi_r: "10.1/report", url_r: null },
                    { doi_o: "10.1/article", doi_r: "10.1/report", url_r: null }],
      records: [{ flora_id: "REPL-000482", export_id: "FLORA-000430" }], matches_now: true, back_in_flora: [] },
    { exclusion_id: "6d1c2d4e-0000-4000-8000-000000000002", scope: "paper", by_script: true,
      added_by: "Hamid", added_at: "2026-12-06T10:00:00Z", reason: "A blog post",
      matches_now: false, back_in_flora: ["REPL-000100"],
      identifiers: [{ doi_o: null, doi_r: null, url_r: "https://osf.io/abc" }],
      records: [{ flora_id: "REPL-000100", export_id: "FLORA-000100" }] },
  ];
  // flora_exclusion_log: who excluded and who restored, kept after the restore.
  const history = [
    { log_id: "l2", action: "restored", flora_id: "REPL-000300", export_id: "FLORA-000300", scope: "pair",
      identifiers: [], reason: "Wrong original", note: "Checked again " + XSS, records: ["REPL-000300"],
      done_by: "ana", done_at: "2026-12-08T10:00:00Z", excluded_by: "luke", excluded_at: "2026-12-05T10:00:00Z" },
    { log_id: "l1", action: "excluded", flora_id: "REPL-000300", export_id: "FLORA-000300", scope: "pair",
      identifiers: [], reason: "Wrong original", note: null, records: ["REPL-000300"],
      done_by: "luke", done_at: "2026-12-05T10:00:00Z", excluded_by: null, excluded_at: null },
  ];

  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname !== "flora.test") return route.fulfill({ status: 200, body: "" });
    const files = { "/": "index.html", "/app.js": "app.js", "/style.css": "style.css", "/favicon.svg": "favicon.svg", "/adjudication.js": "adjudication.js", "/adjudication.css": "adjudication.css" };
    if (files[url.pathname]) {
      const type = url.pathname.endsWith(".js") ? "text/javascript" : url.pathname.endsWith(".css") ? "text/css" : "text/html";
      return route.fulfill({ status: 200, contentType: type, body: await fs.readFile(path.join(root, "docs", files[url.pathname])) });
    }
    if (url.pathname === "/api/admin/flora/REPL-000482/exclude-preview") {
      const scope = url.searchParams.get("scope");
      previews.push(scope);
      if (scope === "pair" && pairDelay) await new Promise(resolve => setTimeout(resolve, pairDelay));
      return route.fulfill({ json: scope === "paper" ? paperPreview : pairPreview });
    }
    if (url.pathname === "/api/admin/flora/REPL-000482/exclude") {
      excludes.push(JSON.parse(request.postData()));
      if (excludeStatus === 409) {
        return route.fulfill({ status: 409, json: { detail: { code: "plan_changed",
          message: "What this would take out of FLoRA has changed since the preview. Open the preview again.",
          removes: ["REPL-000482", "REPL-000483"] } } });
      }
      return route.fulfill({ status: 201, json: { flora_id: "REPL-000482", export_id: "FLORA-000430",
        scope: "pair", removed: ["REPL-000482"], head: "Excluded REPL-000482.", exclusions: [],
        effect: pairPreview.effect } });
    }
    if (url.pathname === "/api/admin/flora/REPL-000482") return route.fulfill({ json: record });
    if (url.pathname === "/api/admin/flora/exclusions") {
      listLoads++;
      return route.fulfill({ json: { exclusions, count: exclusions.length, history } });
    }
    if (url.pathname === `/api/admin/flora/exclusions/${EXCLUSION_ID}/restore`) {
      restores.push(JSON.parse(request.postData()));
      return route.fulfill({ json: { back: ["REPL-000482"], still_excluded_by: [], head: "Restored REPL-000482.",
        effect: "It is back in the FLoRA tab now, and in Download full CSV and the public API at the next pipeline run." } });
    }
    if (url.pathname === "/api/admin/flora") {
      gridLoads++;
      return route.fulfill({ json: {
        records: [{ flora_id: "REPL-000482", export_id: "FLORA-000430", source_display_id: "REPL-000482",
                    type: "replication", source: "replications", doi_o: "10.1/preprint", doi_r: "10.1/report",
                    ref_o: "Ref O", ref_r: "Ref R", outcome: "failed" }],
        total: 1, page: 1, per_page: 50,
        counts: { all_records: 1, replications: 1, reproductions: 0, edited: 0, conflicts: 0,
                  excluded: 2, sources: [], outcomes: [] } } });
    }
    if (url.pathname === "/api/admin/flora/manual/counts") return route.fulfill({ json: { active: 0, withdrawn: 0 } });
    if (url.pathname === "/api/me") return route.fulfill({ json: { kind: "anonymous" } });
    if (url.pathname === "/api/leaderboard") return route.fulfill({ json: [] });
    return route.fulfill({ json: { records: [], sources: [], jobs: [], counts: {}, total: 0, page: 1, per_page: 50 } });
  });

  try {
    await page.goto("http://flora.test/");
    await page.evaluate(() => {
      document.querySelectorAll(".screen").forEach(el => el.classList.add("hidden"));
      document.querySelector("#admin-screen").classList.remove("hidden");
      document.querySelector("#mobile-warning")?.classList.add("dismissed");
      switchAdminTab("flora");
    });

    // The chip counts the exclusions made in this tab.
    await page.locator("#flora-table-body .flora-view-btn").waitFor();
    assert.equal(await page.locator("#ffc-excluded").innerText(), "2");

    // The editor offers the way out.
    await page.locator(".flora-view-btn").click();
    await page.locator("#flora-detail-modal:not(.hidden) #flora-exclude-start").waitFor();
    await page.locator("#flora-exclude-start").click();
    const dialog = page.locator("#dialog-modal:not(.hidden)");
    await dialog.waitFor();
    assert.equal(await page.locator("#dialog-title").innerText(), "Exclude REPL-000482 from FLoRA");
    const submit = page.locator("#dialog-buttons .btn-primary");
    assert.equal(await submit.textContent(), "Exclude");
    assert.equal(await page.locator('input[name="flora-exclude-scope"]:checked').getAttribute("value"), "pair");
    // Held back while the preview loads.
    assert.equal(await submit.isDisabled(), true);
    assert.match(await page.locator("#flora-exclude-preview").innerText(), /Working out/);

    // Switching scope while the pair's answer is on its way: that answer is dropped.
    await page.locator('input[name="flora-exclude-scope"][value="paper"]').check();
    await page.waitForFunction(() => /Not from the entry sheets/.test(document.querySelector("#flora-exclude-preview").textContent));
    await page.waitForTimeout(1000);                    // the slow pair answer has landed by now
    const refused = await page.locator("#flora-exclude-preview").innerText();
    assert.match(refused, /VAL-000002 \(validated on this website: send it back for review in Entries\)/);
    assert.doesNotMatch(refused, /Leaves FLoRA/);
    await page.locator("#flora-exclude-reason").fill("Its own preprint");
    assert.equal(await submit.isDisabled(), true, "a refused preview keeps Exclude off");

    // Back to this pair: the preview names what leaves, what it is matched on, the
    // warnings and when it takes effect.
    pairDelay = 0;
    await page.locator('input[name="flora-exclude-scope"][value="pair"]').check();
    await page.waitForFunction(() => /Leaves FLoRA/.test(document.querySelector("#flora-exclude-preview").textContent));
    const shown = await page.locator("#flora-exclude-preview").innerText();
    assert.match(shown, /REPL-000482\s+CSV FLORA-000430/);
    assert.match(shown, /Matched on[\s\S]*10\.1\/preprint<img src=x onerror="window.__xss=1"> → 10\.1\/report/);
    assert.match(shown, /2 corrections/);
    assert.match(shown, /leaves the FLoRA tab at once[\s\S]*next pipeline run/);
    assert.equal(await submit.isDisabled(), false);
    // The reason: 3 characters at least.
    await page.locator("#flora-exclude-reason").fill("ab");
    assert.equal(await submit.isDisabled(), true);
    await page.locator("#flora-exclude-reason").fill("  Its own preprint  ");
    assert.equal(await submit.isDisabled(), false);
    assert.deepEqual(previews, ["pair", "paper", "pair"]);

    // A plan that changed since the preview is refused with what to do; the editor stays.
    await submit.click();
    await page.waitForFunction(() => /changed since the preview/.test(document.querySelector("#dialog-message")?.textContent || ""));
    assert.deepEqual(excludes[0], { scope: "pair", reason: "Its own preprint", expected_removals: ["REPL-000482"],
      expected_matches: [{ doi_o: "10.1/preprint" + XSS, doi_r: "10.1/report", url_r: null }] });
    await page.locator("#dialog-buttons button", { hasText: "OK" }).click();
    assert.equal(await page.locator("#flora-detail-modal").isHidden(), false);

    // Cancel sends nothing.
    await page.locator("#flora-exclude-start").click();
    await page.waitForFunction(() => /Leaves FLoRA/.test(document.querySelector("#flora-exclude-preview")?.textContent || ""));
    await page.locator("#dialog-buttons button", { hasText: "Cancel" }).click();
    assert.equal(excludes.length, 1);

    // Excluded: the editor closes, the grid reloads, and the toast says when the
    // public data follows.
    excludeStatus = 201;
    const before = gridLoads;
    await page.locator("#flora-exclude-start").click();
    await page.waitForFunction(() => /Leaves FLoRA/.test(document.querySelector("#flora-exclude-preview")?.textContent || ""));
    await page.locator("#flora-exclude-reason").fill("Its own preprint");
    await page.locator("#dialog-buttons .btn-primary").click();
    await page.waitForFunction(() => /Excluded REPL-000482/.test(document.querySelector("#toast")?.textContent || ""));
    assert.match(await page.locator("#toast").innerText(), /left the FLoRA tab; the public data changes at the next pipeline run/);
    assert.equal(excludes.length, 2);
    await page.locator("#flora-detail-modal").waitFor({ state: "hidden" });
    await until(() => gridLoads > before, "the grid reloads");

    // The Excluded chip: the list instead of the grid, one entry per exclusion.
    await page.locator('#flora-filters .admin-filter-btn[data-filter="excluded"]').click();
    await page.locator("#flora-exclusions-list .flora-exclusions-table").waitFor();
    assert.equal(await page.locator("#admin-tab-flora .admin-table-wrap").first().isHidden(), true);
    assert.equal(await page.locator("#flora-exclusions-view").isVisible(), true);
    assert.equal(await page.locator("#flora-exclusions-summary").innerText(), "2 exclusions");
    const rows = page.locator("#flora-exclusions-list tbody tr");
    assert.equal(await rows.count(), 2);
    const first = await rows.nth(0).innerText();
    assert.match(first, /REPL-000482[\s\S]*CSV: FLORA-000430/);
    assert.match(first, /This pair[\s\S]*10\.1\/preprint → 10\.1\/report[\s\S]*10\.1\/article → 10\.1\/report/);
    assert.match(first, /Its own preprint <img src=x/);
    assert.match(first, /luke/);
    const second = await rows.nth(1).innerText();
    assert.match(second, /REPL-000100[\s\S]*added by a script[\s\S]*Whole paper[\s\S]*https:\/\/osf\.io\/abc \(every pair\)/);
    assert.match(second, /No longer excludes REPL-000100: its identifiers changed/);
    assert.doesNotMatch(first, /No longer excludes/);

    // History: every exclude and restore, and on a restore who had excluded it.
    const past = page.locator("#flora-exclusions-history tbody tr");
    assert.equal(await past.count(), 2);
    assert.match(await page.locator("#flora-exclusions-history").innerText(), /^History/);
    const restoredRow = await past.nth(0).innerText();
    assert.match(restoredRow, /ana[\s\S]*Restored[\s\S]*excluded by luke[\s\S]*REPL-000300[\s\S]*CSV: FLORA-000300/);
    assert.match(restoredRow, /Checked again <img src=x[\s\S]*excluded because: Wrong original/);
    assert.match(await past.nth(1).innerText(), /luke[\s\S]*Excluded[\s\S]*This pair[\s\S]*REPL-000300[\s\S]*Wrong original/);

    // Restore asks in place, can be called off, and sends the note.
    await rows.nth(0).locator(".flora-exclusions-restore-start").click();
    const confirm = rows.nth(0).locator(".flora-exclusions-confirm");
    assert.equal(await confirm.isVisible(), true);
    assert.match(await confirm.innerText(), /same FLoRA ID/);
    await confirm.locator(".flora-exclusions-cancel").click();
    assert.equal(await confirm.isHidden(), true);
    assert.equal(restores.length, 0);
    await rows.nth(0).locator(".flora-exclusions-restore-start").click();
    await confirm.locator(".flora-exclusions-note").fill("The original is right after all");
    const loadsBefore = listLoads;
    await confirm.locator(".flora-exclusions-restore").click();
    await page.waitForFunction(() => /Restored REPL-000482/.test(document.querySelector("#toast")?.textContent || ""));
    assert.deepEqual(restores, [{ note: "The original is right after all" }]);
    assert.match(await page.locator("#toast").innerText(), /back in the FLoRA tab now/);
    await until(() => listLoads > loadsBefore, "the list reloads");

    // Back to All: the grid returns and the list goes.
    await page.locator('#flora-filters .admin-filter-btn[data-filter="all"]').click();
    await page.locator("#flora-table-body .flora-view-btn").waitFor();
    assert.equal(await page.locator("#flora-exclusions-view").isHidden(), true);

    // Entering the tab again shows the grid, not a list left open.
    await page.locator('#flora-filters .admin-filter-btn[data-filter="excluded"]').click();
    await page.locator("#flora-exclusions-view:not(.hidden)").waitFor();
    await page.evaluate(() => { switchAdminTab("entries"); switchAdminTab("flora"); });
    await page.locator("#flora-table-body .flora-view-btn").waitFor();
    assert.equal(await page.locator("#flora-exclusions-view").isHidden(), true);

    assert.equal(await page.evaluate(() => window.__xss), undefined);
    assert.deepEqual(errors, []);
    console.log("FLoRA exclusions UI checks passed");
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exit(1);
});
