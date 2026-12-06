/* Run with: node tests/test_outcome_review_ui.cjs
 * All requests are intercepted; no server, database, or remote service runs.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");

(async () => {
  const root = path.resolve(__dirname, "..");
  const browser = await chromium.launch({ headless: true, channel: "chrome" });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(10_000);
  const errors = [];
  const submissions = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.hostname !== "flora.test") return route.fulfill({ status: 200, body: "" });
    const files = { "/": "index.html", "/app.js": "app.js", "/style.css": "style.css", "/favicon.svg": "favicon.svg", "/adjudication.js": "adjudication.js", "/adjudication.css": "adjudication.css" };
    if (files[url.pathname]) {
      const type = url.pathname.endsWith(".js") ? "text/javascript" : url.pathname.endsWith(".css") ? "text/css" : "text/html";
      return route.fulfill({ status: 200, contentType: type, body: await fs.readFile(path.join(root, "docs", files[url.pathname])) });
    }
    if (url.pathname === "/api/judge") {
      submissions.push(route.request().postDataJSON());
      return route.fulfill({ status: 200, json: { points_earned: 1 } });
    }
    if (url.pathname === "/api/me") return route.fulfill({ status: 200, json: { kind: "anonymous" } });
    if (url.pathname === "/api/leaderboard") return route.fulfill({ status: 200, json: [] });
    if (url.pathname === "/api/next-pairs") return route.fulfill({ status: 200, json: { pairs: [] } });
    return route.fulfill({ status: 200, json: { records: [], points: 0, rank: 1 } });
  });
  const pair = {
    pair_id: "draft-review", record_id: "draft-review", queue_id: 1,
    type: "replication", outcome: "failed", title_r: "A validation study",
    title_o: "The original study", doi_r: "10.1234/replication", doi_o: "10.1234/original",
    abstract_r: "The analysis supports the original effect. The initial extraction was wrong.",
    outcome_phrase: "The initial extraction was wrong.",
    outcome_computation: null, outcome_robustness: null,
  };
  const showPair = data => page.evaluate(p => {
    document.querySelectorAll(".screen").forEach(el => el.classList.add("hidden"));
    document.querySelector("#game-screen").classList.remove("hidden");
    document.querySelector("#mobile-warning")?.classList.add("dismissed");
    state.coder = { coder_id: 1, handle: "Test validator" };
    state.assignment = null;
    state.mode = p.mode || "normal";
    _showActivePair(p);
  }, data);
  const restore = async (draft, changedPair) => {
    await page.evaluate(value => localStorage.setItem("flora.draft.draft-review", JSON.stringify(value)), draft);
    await page.reload();
    await showPair({ ...changedPair, resumed: true });
  };

  try {
    await page.goto("http://flora.test/");
    await page.clock.install();
    await showPair(pair);
    await page.locator('[data-type="replication"]').click();
    await page.locator('[data-original="correct"]').click();
    await page.locator('[data-outcome="wrong"]').click();
    await page.locator("#edit-quote-btn").click();
    await page.locator("#outcome-quote-edit").fill("The analysis supports the original effect.");
    await page.locator("#edit-quote-btn").click();
    await page.locator('[data-correct-outcome="successful"]').click();
    await page.locator("#note-toggle-btn").click();
    await page.locator("#pair-card .comment").fill("Keep this reasoning after reload.");
    assert.equal(await page.locator("#submit-btn").isEnabled(), true);
    await page.clock.fastForward(10_001);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("flora.draft.draft-review")));
    assert.equal(saved.shown_record.type, "replication");
    assert.equal(saved.shown_record.outcome, "failed");
    assert.equal(saved.corrected_outcome, "successful");

    // Unchanged records preserve the correction and its original shown value
    // through a real reload, and the actual submission retains that intent.
    await restore(saved, pair);
    assert.equal(await page.locator("#submit-btn").isEnabled(), true);
    assert.match(await page.locator('[data-correct-outcome="successful"]').getAttribute("class"), /selected/);
    await page.clock.fastForward(18_000);
    const submitted = page.waitForRequest(request => new URL(request.url()).pathname === "/api/judge");
    await page.locator("#submit-btn").click();
    const payload = (await submitted).postDataJSON();
    assert.equal(payload.outcome_check, "incorrect");
    assert.equal(payload.corrected_outcome, "successful");
    assert.equal(payload.additional_checks.shown_outcome, "failed");
    assert.equal(payload.corrected_outcome_quote, saved.edited_outcome_quote);

    // A refreshed successful extraction must not convert the old correction
    // into agreement, even though the saved improved quote makes it submittable.
    await restore(saved, { ...pair, outcome: "successful" });
    assert.equal(await page.locator("#submit-btn").isDisabled(), true);
    assert.equal(await page.locator("#gate-3 .choice.selected").count(), 0);
    assert.equal(await page.locator("#pair-card .comment").inputValue(), saved.comment);
    assert.match(await page.locator("#outcome-quote-text").textContent(), /supports the original effect/);
    assert.equal(await page.evaluate(() => state.judgement.outcome), null);
    await page.evaluate(() => submitJudgement());
    assert.equal(submissions.length, 1, "Stale draft cannot silently submit a refreshed baseline");

    // The access report bypasses judgement gates, but unchecking it must never
    // revive stale answers that were present before the report was selected.
    await restore({ ...saved, no_access: true }, { ...pair, mode: "hard", outcome: "successful" });
    assert.equal(await page.locator("#no-access-cb").isChecked(), true);
    assert.equal(await page.locator("#submit-btn").isEnabled(), true);
    await page.locator("#no-access-cb").evaluate(checkbox => {
      checkbox.checked = false;
      checkbox.dispatchEvent(new Event("change"));
    });
    assert.equal(await page.locator("#submit-btn").isDisabled(), true);
    assert.equal(await page.evaluate(() => state.judgement.outcome), null);
    assert.equal(await page.locator("#pair-card .comment").inputValue(), saved.comment);
    assert.match(await page.locator("#outcome-quote-text").textContent(), /supports the original effect/);
    await page.evaluate(() => submitJudgement());
    assert.equal(submissions.length, 1, "Unchecking an access report cannot revive stale answers");

    // Old deployments did not persist a shown baseline. Those drafts need the
    // same conservative re-review, while preserving the validator's text.
    const legacy = { ...saved };
    delete legacy.shown_record;
    await restore(legacy, { ...pair, outcome: "successful" });
    assert.equal(await page.locator("#submit-btn").isDisabled(), true);
    assert.equal(await page.locator("#gate-1 .choice.selected").count(), 0);
    assert.equal(await page.locator("#pair-card .comment").inputValue(), saved.comment);

    // Type changes require an explicit new type judgement even if the flat
    // outcome string itself did not change.
    await restore(saved, { ...pair, type: "reproduction" });
    assert.equal(await page.locator("#submit-btn").isDisabled(), true);
    assert.equal(await page.locator("#gate-1 .choice.selected").count(), 0);

    // Where a replication's edited quote is from. The picker sits under the saved
    // edit, never beside the open editor, and suggests what the server would detect:
    // leaving or picking that suggestion sends no source, so the abstract check runs.
    const IN_ABSTRACT = "The analysis supports the original effect.";
    const NOT_IN_ABSTRACT = "A sentence the discussion section adds.";
    const sourceRow = page.locator("#outcome-quote-source-row");
    const sourceSel = page.locator("#outcome-quote-source");
    const payloadNow = () => page.evaluate(() => _buildJudgePayload(state.currentPair, state.judgement));
    const sourceLabel = () => sourceSel.evaluate(s => s.selectedOptions[0].textContent);
    const editQuote = async text => {
      await page.locator("#edit-quote-btn").click();
      assert.equal(await sourceRow.isVisible(), false, "No source picker beside the open editor");
      await page.locator("#outcome-quote-edit").fill(text);
      await page.locator("#edit-quote-btn").click();
    };
    const freshPair = async () => {
      await page.evaluate(() => localStorage.clear());
      await page.reload();
      await showPair(pair);
      await page.locator('[data-type="replication"]').click();
      await page.locator('[data-original="correct"]').click();
    };
    await freshPair();
    assert.equal(await sourceRow.isVisible(), false, "No source picker for the quote as extracted");
    await page.locator("[data-quote-fix]").click();
    assert.equal(await page.locator("#outcome-quote-edit").isVisible(), true);
    assert.equal(await sourceRow.isVisible(), false);
    await page.locator("#outcome-quote-edit").fill(IN_ABSTRACT);
    await page.locator("#edit-quote-btn").click();
    assert.equal(await sourceRow.isVisible(), true, "Saving the better quote shows where it is from");
    assert.equal(await sourceLabel(), "Abstract (suggested)");
    await editQuote(NOT_IN_ABSTRACT);
    assert.equal(await sourceLabel(), "Full text (suggested)");
    let sent = await payloadNow();
    assert.equal(sent.corrected_outcome_quote, NOT_IN_ABSTRACT);
    assert.equal(sent.corrected_out_quote_source, null, "An untouched suggestion claims nothing");
    assert.equal(sent.additional_checks.quote_not_in_abstract, true);
    await sourceSel.selectOption("discussion");
    assert.equal(await sourceLabel(), "Discussion");
    sent = await payloadNow();
    assert.equal(sent.corrected_out_quote_source, "discussion");
    assert.equal(sent.additional_checks?.quote_not_in_abstract, undefined,
      "A quote its validator placed outside the abstract is not flagged as missing from it");
    await sourceSel.selectOption("full_text");
    sent = await payloadNow();
    assert.equal(sent.corrected_out_quote_source, null, "Picking the suggestion is leaving it");
    assert.equal(sent.additional_checks.quote_not_in_abstract, true);
    assert.equal(await sourceLabel(), "Full text (suggested)");

    // A reverted quote takes its source with it.
    await sourceSel.selectOption("discussion");
    await editQuote(pair.outcome_phrase);
    assert.equal(await sourceRow.isVisible(), false);
    assert.equal(await page.evaluate(() => state.judgement.edited_out_quote_source), null);
    assert.equal((await payloadNow()).corrected_out_quote_source, null);

    // A reproduction sends neither the replication quote nor its source.
    await editQuote(NOT_IN_ABSTRACT);
    await sourceSel.selectOption("discussion");
    await page.locator("#gate-1 .gate-header-row").click();
    await page.locator('[data-type="reproduction"]').click();
    sent = await payloadNow();
    assert.equal(sent.corrected_outcome_quote, null);
    assert.equal(sent.corrected_out_quote_source, null);

    // A resumed draft shows the source it was saved with, and sends it.
    await freshPair();
    await page.locator("[data-quote-fix]").click();
    await page.locator("#outcome-quote-edit").fill(NOT_IN_ABSTRACT);
    await page.locator("#edit-quote-btn").click();
    await sourceSel.selectOption("discussion");
    await page.clock.fastForward(10_001);
    const withSource = await page.evaluate(() => JSON.parse(localStorage.getItem("flora.draft.draft-review")));
    assert.equal(withSource.edited_out_quote_source, "discussion");
    await restore(withSource, pair);
    assert.equal(await sourceSel.inputValue(), "discussion");
    assert.doesNotMatch(await sourceRow.getAttribute("class"), /hidden/);
    await page.clock.fastForward(18_000);
    const submittedWithSource = page.waitForRequest(request => new URL(request.url()).pathname === "/api/judge");
    await page.locator("#submit-btn").click();
    const sentWithSource = (await submittedWithSource).postDataJSON();
    assert.equal(sentWithSource.corrected_outcome_quote, NOT_IN_ABSTRACT);
    assert.equal(sentWithSource.corrected_out_quote_source, "discussion");
    assert.equal(sentWithSource.additional_checks?.quote_not_in_abstract, undefined);

    // Each reproduction axis asks the same of its own edited quote. Until it is edited
    // the axis shows the extracted source, read-only, and offers no picker, so a
    // source on its own can never be sent.
    const reproPair = {
      ...pair, type: "reproduction", outcome: "computationally reproducible, robust",
      outcome_computation: "computationally reproducible", outcome_robustness: "robust",
      outcome_computational_quote: "The code ran as published.", out_quote_computational_source: "results",
      outcome_robustness_quote: "The conclusion held.", out_quote_robust_source: "discussion",
    };
    const axisRow = key => page.locator(`#repro-quote-source-row-${key}`);
    const axisSel = key => page.locator(`#repro-quote-source-${key}`);
    const axisShown = key => page.locator(`#repro-extracted-source-${key}`);
    const axisLabel = key => axisSel(key).evaluate(s => s.selectedOptions[0].textContent);
    const editAxis = async (key, text) => {
      await page.locator(`[data-repro-quote-edit="${key}"]`).click();
      assert.equal(await axisRow(key).isVisible(), false, "No source picker beside the open axis editor");
      assert.equal(await axisShown(key).isVisible(), false);
      await page.locator(`#repro-quote-edit-${key}`).fill(text);
      await page.locator(`[data-repro-quote-edit="${key}"]`).click();
    };
    const freshRepro = async () => {
      await page.evaluate(() => localStorage.clear());
      await page.reload();
      await showPair(reproPair);
      await page.locator('[data-type="reproduction"]').click();
      await page.locator('[data-original="correct"]').click();
    };
    await freshRepro();
    for (const [key, shownLabel] of [["comp", /From Results/i], ["robust", /From Discussion/i]]) {
      assert.equal(await axisRow(key).isVisible(), false, "No source picker for an axis quote as extracted");
      assert.equal(await axisSel(key).locator("option").count(), 0);
      assert.match(await axisShown(key).textContent(), shownLabel);
      assert.equal(await axisShown(key).isVisible(), true);
    }
    sent = await payloadNow();
    assert.equal(sent.corrected_computational_source, null);
    assert.equal(sent.corrected_robustness_source, null);

    // The suggestion follows the axis quote, and each axis is its own.
    await editAxis("comp", IN_ABSTRACT);
    assert.equal(await axisRow("comp").isVisible(), true, "Saving an edited axis quote asks where it is from");
    assert.equal(await axisShown("comp").isVisible(), false);
    assert.equal(await axisLabel("comp"), "Abstract (suggested)");
    assert.equal(await axisRow("robust").isVisible(), false);
    assert.equal(await axisShown("robust").isVisible(), true);
    await editAxis("comp", NOT_IN_ABSTRACT);
    assert.equal(await axisLabel("comp"), "Full text (suggested)");
    sent = await payloadNow();
    assert.equal(sent.corrected_computational_quote, NOT_IN_ABSTRACT);
    assert.equal(sent.corrected_computational_source, null, "An untouched axis suggestion claims nothing");
    await axisSel("comp").selectOption("discussion");
    assert.equal(await axisLabel("comp"), "Discussion");
    assert.equal((await payloadNow()).corrected_computational_source, "discussion");
    await axisSel("comp").selectOption("full_text");
    assert.equal((await payloadNow()).corrected_computational_source, null, "Picking the suggestion is leaving it");
    assert.equal(await axisLabel("comp"), "Full text (suggested)");

    // A saved abstract redraws the suggestion against itself.
    await page.locator("#edit-abstract-btn").click();
    await page.locator("#abstract-edit").fill(`${reproPair.abstract_r} ${NOT_IN_ABSTRACT}`);
    await page.locator("#edit-abstract-btn").click();
    assert.equal(await axisLabel("comp"), "Abstract (suggested)");

    // Reverting the axis quote, or emptying it, takes its source with it.
    await axisSel("comp").selectOption("discussion");
    await editAxis("comp", reproPair.outcome_computational_quote);
    assert.equal(await axisRow("comp").isVisible(), false);
    assert.equal(await axisShown("comp").isVisible(), true, "The extracted quote shows its source again");
    assert.equal(await page.evaluate(() => state.judgement.edited_computational_source), null);
    assert.equal((await payloadNow()).corrected_computational_source, null);
    await editAxis("robust", NOT_IN_ABSTRACT);
    await axisSel("robust").selectOption("results");
    await editAxis("robust", "");
    assert.equal(await axisRow("robust").isVisible(), false);
    assert.equal(await axisShown("robust").isVisible(), false, "No source for a quote that is not shown");
    assert.equal(await page.evaluate(() => state.judgement.edited_robustness_source), null);
    assert.equal((await payloadNow()).corrected_robustness_source, null);

    // A resumed draft shows the axis source it was saved with, and sends it.
    await freshRepro();
    await editAxis("robust", NOT_IN_ABSTRACT);
    await axisSel("robust").selectOption("conclusions");
    await page.clock.fastForward(10_001);
    const axisDraft = await page.evaluate(() => JSON.parse(localStorage.getItem("flora.draft.draft-review")));
    assert.equal(axisDraft.edited_robustness_source, "conclusions");
    await restore(axisDraft, reproPair);
    assert.equal(await axisRow("robust").isVisible(), true);
    assert.equal(await axisSel("robust").inputValue(), "conclusions");
    assert.equal(await axisShown("robust").isVisible(), false);
    assert.equal(await axisShown("comp").isVisible(), true);
    sent = await payloadNow();
    assert.equal(sent.corrected_robustness_quote, NOT_IN_ABSTRACT);
    assert.equal(sent.corrected_robustness_source, "conclusions");
    // An older draft holding a source with no edited quote sends none, and offers none.
    await restore({ ...axisDraft, edited_robustness_quote: null }, reproPair);
    assert.equal(await axisRow("robust").isVisible(), false);
    assert.equal((await payloadNow()).corrected_robustness_source, null, "A source alone is no change");

    const raw = {
      record_id: "assignment-review", type: "replication", outcome: "failed",
      title_o: "Raw original", doi_o: "10.1234/raw-original", title_r: "Raw replication title",
      url_r: "https://example.test/raw", abstract_r: "Raw abstract", outcome_quote: "Raw quote",
      outcome_computation: "technical failure", outcome_robustness: "robustness challenges",
      validation_status: "validated", validator_2: null,
    };
    const shown = {
      type: "reproduction", outcome: "cannot_be_determined",
      title_o: "Shown original", doi_o: "10.1234/shown-original", title_r: "Shown study title",
      url_r: "https://example.test/shown", abstract_r: "Shown abstract", outcome_quote: "Shown quote",
      outcome_computation: "computationally reproducible", outcome_robustness: "robust",
      outcome_computational_quote: "Shown computation evidence", out_quote_computational_source: "results",
      outcome_robustness_quote: "Shown robustness evidence", out_quote_robust_source: "discussion",
    };
    const judgement = {
      is_assignment: true, shown_record: shown, validator_name: "Reviewer",
      type_check: "correct", original_check: "correct", outcome_check: "correct",
      corrected_outcome_computation: "computationally reproducible", corrected_outcome_robustness: "robust",
      corrected_title_r: "Improved study title", corrected_abstract: "Improved abstract",
      corrected_url_r: "https://example.test/improved",
    };
    const review = record => page.evaluate(rec => {
      clearInterval(_draftInterval);
      document.querySelectorAll(".screen").forEach(el => el.classList.add("hidden"));
      document.querySelector("#admin-screen").classList.remove("hidden");
      document.querySelector("#admin-detail-modal").classList.remove("hidden");
      renderAdminDetail({ record: rec });
    }, record);
    await review({ ...raw, validator_1: judgement });
    const card = page.locator("#admin-detail-body .admin-val-card").first();
    const text = await card.textContent();
    assert.match(text, /Type\s*reproduction\s*✓ Reviewer agreed/);
    assert.match(text, /Shown original/);
    assert.match(text, /Shown study title/);
    assert.match(text, /Shown abstract/);
    assert.match(text, /https:\/\/example\.test\/shown/);
    assert.match(text, /Shown computation evidence/);
    assert.match(text, /Shown robustness evidence/);
    assert.doesNotMatch(text, /Raw original|Raw replication title|Raw abstract|Raw quote/);
    assert.equal(await card.locator(".admin-axis-review").count(), 2);
    assert.match(await card.locator(".admin-axis-review").first().textContent(), /✓ Reviewer agreed/);
    assert.doesNotMatch(text, /technical failure|robustness challenges/i);

    await review({ ...raw, validator_1: {
      ...judgement, corrected_computational_quote: "", corrected_computational_source: "",
      corrected_robustness_quote: "", corrected_robustness_source: "",
    } });
    assert.doesNotMatch(await card.textContent(), /Shown computation evidence|Shown robustness evidence/);
    assert.equal(await card.locator(".chk-axis-evidence").count(), 0, "Explicitly cleared evidence does not fall back to the shown quote");

    // Corrections, quote edit classification and “was” values also use the
    // assignment snapshot, including a deliberately cleared original DOI.
    await review({ ...raw, validator_1: {
      ...judgement, shown_record: { ...shown, type: "replication", outcome: "successful", doi_o: "" },
      original_check: "incorrect", corrected_title_o: "A further original correction",
      corrected_doi_o: "10.1234/new-original", outcome_check: "incorrect", corrected_outcome: "failed",
      corrected_outcome_quote: "Shown quote!",
    } });
    const correctionText = await card.textContent();
    assert.match(correctionText, /was\s*Successful/i);
    assert.match(correctionText, /Shown original/);
    assert.doesNotMatch(correctionText, /10\.1234\/raw-original|10\.1234\/shown-original/);
    assert.equal(await card.locator(".admin-axis-review").count(), 0, "Replication cards do not show leftover reproduction axes");

    // Reverse direction: the raw record is reproduction, but the assignment
    // agreed with an effective replication and should show no reproduction axes.
    await review({ ...raw, type: "reproduction", validator_1: {
      ...judgement, shown_record: { ...shown, type: "replication", outcome: "successful" },
      corrected_outcome_quote: "Shown quote!",
    } });
    const reversed = await card.textContent();
    assert.match(reversed, /Type\s*replication\s*✓ Reviewer agreed/);
    assert.match(reversed, /Outcome\s*Successful\s*✓ Reviewer agreed/i);
    assert.match(reversed, /touched up the quote's punctuation/);
    assert.doesNotMatch(reversed, /improved the quote/);
    assert.equal(await card.locator(".admin-axis-review").count(), 0);

    // The admin card says where the validator's edited quote is from, and so does
    // the resolve form of a record whose final quote is that edit (an assignment).
    const placed = {
      ...judgement, shown_record: { ...shown, type: "replication", outcome: "failed" },
      corrected_outcome_quote: NOT_IN_ABSTRACT, corrected_out_quote_source: "discussion",
    };
    await review({ ...raw, validator_1: placed });
    assert.match(await card.locator(".hd-axis-source").textContent(), /Discussion/);
    await review({ ...raw, validator_1: { ...placed, corrected_out_quote_source: null } });
    assert.equal(await card.locator(".hd-axis-source").count(), 0);
    await review({ ...raw, validation_status: "need_review", validator_1: placed,
                   final_outcome_quote: NOT_IN_ABSTRACT, final_out_quote_source: "discussion",
                   out_quote_source: "abstract" });
    assert.equal(await page.locator("#ar-quote-source").inputValue(), "discussion");
    // A need_review record with no final quote yet: the form proposes the validator's
    // quote, and their source comes with it, marked chosen so resolving sends it.
    await review({ ...raw, validation_status: "need_review", validator_1: placed,
                   out_quote_source: "abstract" });
    assert.equal(await page.locator("#ar-quote").inputValue(), NOT_IN_ABSTRACT);
    assert.equal(await page.locator("#ar-quote-source").inputValue(), "discussion");
    assert.equal(await page.locator("#ar-quote-source").getAttribute("data-chosen"), "1");
    // The longest edit wins, and a shorter edit's source is never borrowed for it.
    const longer = { ...placed, corrected_outcome_quote: NOT_IN_ABSTRACT + " Both samples were small.",
                     corrected_out_quote_source: null };
    await review({ ...raw, validation_status: "need_review", validator_1: placed, validator_2: longer,
                   out_quote_source: "abstract" });
    assert.equal(await page.locator("#ar-quote").inputValue(), longer.corrected_outcome_quote);
    assert.equal(await page.locator("#ar-quote-source").getAttribute("data-chosen"), null);
    assert.notEqual(await page.locator("#ar-quote-source").inputValue(), "discussion");

    // A validator's axis quote with no source left the suggestion, so the form proposes
    // it, against the abstract the form shows (here the validator's edited one).
    const axisReview = { ...raw, type: "reproduction", validation_status: "need_review" };
    const axisJudgement = { ...judgement,
      corrected_computational_quote: NOT_IN_ABSTRACT, corrected_computational_source: null,
      corrected_robustness_quote: "Improved abstract", corrected_robustness_source: null };
    await review({ ...axisReview, validator_1: axisJudgement });
    assert.equal(await page.locator("#ar-abstract-r").inputValue(), "Improved abstract");
    assert.equal(await page.locator("#ar-computational-quote").inputValue(), NOT_IN_ABSTRACT);
    assert.equal(await page.locator("#ar-computational-source").inputValue(), "full_text");
    assert.equal(await page.locator("#ar-robustness-source").inputValue(), "abstract");
    // Their own source comes with their quote, and a stored final source wins.
    await review({ ...axisReview, final_computational_source: "conclusions",
                   validator_1: { ...axisJudgement, corrected_robustness_source: "discussion" } });
    assert.equal(await page.locator("#ar-computational-source").inputValue(), "conclusions");
    assert.equal(await page.locator("#ar-robustness-source").inputValue(), "discussion");

    // Legacy summaries retain the raw-record fallback.
    const oldJudgement = { ...judgement };
    delete oldJudgement.shown_record;
    await review({ ...raw, validator_1: oldJudgement });
    assert.match(await card.textContent(), /Type\s*replication\s*✓ Reviewer agreed/);
    assert.match(await card.textContent(), /Raw original/);
    assert.deepEqual(errors, []);
    console.log("Outcome review browser checks passed: persisted draft resume, stale/unknown/type baselines, submission intent, the edited quote's and each axis quote's source, assignment audit baselines and legacy fallback.");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
