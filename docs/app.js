const state = {
  coder: null,
  currentPair: null,
  judgement: blankJudgement(),
  mode: "normal",          // "normal" | "hard"
  assignment: null,        // record_id when validating an assignment, else null
  onboardingPairs: [],
  onboardingIdx: 0,
  onboardingResults: [],
};

const NO_OUTCOME = "not_applicable";   // consensus_engine.NO_OUTCOME

function blankJudgement() {
  return {
    type: null,
    original: null,
    outcome: null,
    corrected_outcome: null,
    // Reproductions are reviewed on two independent axes, each with its own
    // evidence. The backend derives the flat summary only after both are resolved.
    repro_computation: null,
    repro_robustness: null,
    repro_computation_check: null,
    repro_robustness_check: null,
    edited_computational_quote: null,
    edited_computational_source: null,
    edited_robustness_quote: null,
    edited_robustness_source: null,
    corrected_doi_o: null,
    corrected_study_o: null,
    corrected_study_r: null,
    corrected_url_r: null,
    doi_r_published: null,     // preprint replications: DOI of the published article
    comment: "",
    edited_abstract: null,
    edited_outcome_quote: null,
    // Where the validator says their edited replication quote is from. null leaves
    // it to the server, which checks the quote against the abstract.
    edited_out_quote_source: null,
    // "Right outcome, better quote": the category is right, the quote is not.
    // outcome stays "correct"; this only asks for the improved quote.
    outcome_quote_fix: false,
    no_access: false,          // hard mode: "I cannot access this article"
    // "This study has more than one original": the other originals the validator
    // suggests, [{doi_or_url, title, study, note}]. Older drafts lack both fields.
    has_extra_originals: false,
    extra_originals: [],
  };
}

const $ = (sel) => document.querySelector(sel);

// Close an overlay when its backdrop is clicked: a click that started there too.
// A press inside the panel that is released on the backdrop — dragging to select
// the text of a title field, say — also delivers its click to the backdrop, and
// closed the panel mid-edit (reloading the entry list behind the admin panel, so
// it looked as if the whole site had reloaded).
function onBackdropClick(overlay, close) {
  if (!overlay) return;
  let pressedOnBackdrop = false;
  overlay.addEventListener("pointerdown", (e) => { pressedOnBackdrop = e.target === overlay; });
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay && pressedOnBackdrop) close(e);
    pressedOnBackdrop = false;
  });
}
// Pollers skip their ticks in a background tab: nobody is looking, and every
// tick is a database query billed as egress. A poller that skipped one records
// it here, and the visibilitychange catch-up beside startMaintenanceSystem()
// re-runs exactly those once the tab is shown again.
const _pageHidden = () => document.visibilityState === "hidden";
// What a `not_validation` type means, wherever a person reads it. "Not a
// replication" read as if reproductions were rejected too, and "neither type" as
// if a paper that calls itself a replication could not be left out. Both types
// belong in FLoRA; a record is left out when it does not meet FLoRA's inclusion
// criteria, whatever the paper calls itself.
const NOT_IN_FLORA_LABEL = "does not meet FLoRA inclusion criteria";
const _missedWhileHidden = new Set();
const STORAGE = {
  CODER: "flora.coder",
  CODERS: "flora.coders",
  JUDGEMENTS: "flora.judgements",
};

let API_MODE = "online"; // "online" | "static"
// Declared here, not beside the admin code far below: startup() restores an
// admin session and would otherwise touch these before their `let` is
// evaluated, which is a temporal-dead-zone error waiting to happen.
let _adminHandle  = null;
let _adminTrusted = false;
let STATIC_DATA = null;  // {normal: [...], hard: [...], onboarding: [...]}
let _chipTimer = null;

async function detectMode() {
  try {
    const r = await fetch("./api/leaderboard", { method: "GET" });
    if (r.ok) {
      API_MODE = "online";
      return;
    }
  } catch {}
  API_MODE = "static";
  const [normal, hard, onb] = await Promise.all([
    fetch("./pairs.json").then((r) => r.json()),
    fetch("./hard_pairs.json").then((r) => r.json()).catch(() => []),
    fetch("./onboarding.json").then((r) => r.json()).catch(() => ({ pairs: [] })),
  ]);
  STATIC_DATA = { normal, hard, onboarding: onb.pairs || onb };
}

async function api(path, method = "GET", body = null) {
  if (API_MODE === "static") return staticApi(path, method, body);
  const opts = { method, headers: { "Content-Type": "application/json" } };
  if (body) opts.body = JSON.stringify(body);

  const res = await fetch("/api" + path, opts);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    let msg = res.statusText || `Server error (HTTP ${res.status})`;
    if (err.detail) {
      if (Array.isArray(err.detail)) {
        msg = err.detail.map((e) => e.msg || JSON.stringify(e)).join("; ");
      } else if (typeof err.detail === "object") {
        msg = err.detail.message || err.detail.detail || JSON.stringify(err.detail);
      } else {
        msg = String(err.detail);
      }
    }
    const httpErr = new Error(msg);
    httpErr.status = res.status;
    httpErr.detail = err.detail;
    throw httpErr;
  }
  return res.json();
}

function hideToast() {
  const t = $("#toast");
  t.classList.remove("show");
}

/* ---------- Static (localStorage) backend ---------- */
function readJSON(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch { return fallback; }
}
function writeJSON(key, val) { localStorage.setItem(key, JSON.stringify(val)); }

function pointsForStatic(req) {
  if (req.type_judgement === "skip") return 0;
  if (req.hard_mode) {
    let p = 25;
    if (req.comment && req.comment.trim()) p += 3;
    return p;
  }
  if (req.type_judgement === "not_validation") return 10;
  let p = 10;
  if (req.original_judgement) p += 5;
  if (req.outcome_judgement) p += 5;
  if (req.comment && req.comment.trim()) p += 3;
  if ((req.edited_abstract && req.edited_abstract.trim()) ||
      (req.edited_outcome_quote && req.edited_outcome_quote.trim())) p += 2;
  return p;
}

function staticRank(points) {
  const totals = {};
  readJSON(STORAGE.JUDGEMENTS, []).forEach((j) => {
    if (j.type_judgement === "skip") return;
    totals[j.coder_id] = (totals[j.coder_id] || 0) + j.points;
  });
  return 1 + Object.values(totals).filter((p) => p > points).length;
}

// Who the demo is signed in as. The real app gets this from the session cookie.
let _staticCoderId = Number(localStorage.getItem("flora.staticCoder")) || null;

async function staticApi(path, method, body) {
  const url = new URL("http://x" + path);
  const route = url.pathname;
  const params = url.searchParams;
  const coders = readJSON(STORAGE.CODERS, {});

  if (route === "/login") {
    const email = (body.email || "").trim().toLowerCase();
    const handle = (body.handle || "").trim();
    const key = email;
    if (!key || !handle) throw new Error("Handle and email or code required");
    if (coders[key] && coders[key].handle !== handle) {
      const method = email ? "email" : "code";
      throw new Error(`This ${method} is already linked to handle '${coders[key].handle}'.`);
    }
    if (!coders[key]) {
      const id = Date.now() + Math.floor(Math.random() * 1000);
      coders[key] = { coder_id: id, code: null, email: email || null, handle, onboarded: false, last_seen_update: 0 };
      writeJSON(STORAGE.CODERS, coders);
    }
    // The live app derives identity from a session cookie and no longer sends
    // coder_id. The demo has no server, so it remembers who signed in here and
    // answers from that instead of from the request.
    _staticCoderId = coders[key].coder_id;
    localStorage.setItem("flora.staticCoder", String(_staticCoderId));
    return { ...coders[key], update_version: 1, last_seen_update: coders[key].last_seen_update ?? 0 };
  }

  if (route === "/onboarding") {
    return { pairs: STATIC_DATA.onboarding };
  }

  if (route === "/onboarding/complete") {
    const cid = _staticCoderId;
    for (const k of Object.keys(coders)) {
      if (coders[k].coder_id === cid) {
        coders[k].onboarded = true;
        coders[k].last_seen_update = 1; // treated as up-to-date after onboarding
      }
    }
    writeJSON(STORAGE.CODERS, coders);
    return { onboarded: true };
  }

  if (route === "/update-seen") {
    const cid = _staticCoderId;
    for (const k of Object.keys(coders)) {
      if (coders[k].coder_id === cid) coders[k].last_seen_update = 1;
    }
    writeJSON(STORAGE.CODERS, coders);
    return { ok: true };
  }

  if (route === "/next-pair") {
    const cid = _staticCoderId;
    const mode = params.get("mode") || "normal";
    const pool = mode === "hard" ? STATIC_DATA.hard : STATIC_DATA.normal;
    const judgements = readJSON(STORAGE.JUDGEMENTS, []);
    const judged = new Set(judgements.filter((j) => j.coder_id === cid).map((j) => j.pair_id));
    const remaining = pool.filter((p) => !judged.has(p.pair_id));
    const total = pool.length;
    const done = pool.length - remaining.length;
    if (!remaining.length) return { pair: null, done, total };
    const pair = remaining[Math.floor(Math.random() * remaining.length)];
    return { pair, judge_count: 0, done, total };
  }

  if (route === "/judge") {
    const judgements = readJSON(STORAGE.JUDGEMENTS, []);
    if (judgements.find((j) => j.coder_id === _staticCoderId && j.pair_id === body.pair_id)) {
      throw new Error("Already judged this pair");
    }
    const points = pointsForStatic(body);
    judgements.push({
      ...(state.currentPair || {}),
      ...body,
      points,
      created_at: new Date().toISOString(),
    });
    writeJSON(STORAGE.JUDGEMENTS, judgements);
    const totalPts = judgements
      .filter((j) => j.coder_id === _staticCoderId && j.type_judgement !== "skip")
      .reduce((a, b) => a + b.points, 0);
    return { points_earned: points, total_points: totalPts, rank: staticRank(totalPts) };
  }

  if (route === "/skip") {
    if (body.reason_code === "submission_failed") {
      throw new Error("submission_failed is not a public skip reason");
    }
    const pairId = body.pair_id || (
      body.record_id && body.record_id !== "undefined" ? body.record_id : null
    );
    if (!pairId) throw new Error("Static skip requires a pair_id");
    const judgements = readJSON(STORAGE.JUDGEMENTS, []);
    judgements.push({
      coder_id: _staticCoderId,
      pair_id: pairId,
      type_judgement: "skip",
      reason_code: body.reason_code || "prefer_another",
      comment: body.comment || null,
      points: 0,
      created_at: new Date().toISOString(),
    });
    writeJSON(STORAGE.JUDGEMENTS, judgements);
    return { skipped: true, reason_recorded: true };
  }

  if (route === "/submission-failures/release") {
    // The static demo has no server transaction that can mint a failure stamp.
    throw new Error("Automatic submission release is unavailable in static mode");
  }

  if (route === "/leaderboard") {
    const idToHandle = {};
    Object.values(coders).forEach((c) => (idToHandle[c.coder_id] = c.handle));
    const agg = {};
    readJSON(STORAGE.JUDGEMENTS, []).forEach((j) => {
      if (j.type_judgement === "skip") return;
      if (!agg[j.coder_id]) agg[j.coder_id] = { points: 0, pairs: 0 };
      agg[j.coder_id].points += j.points;
      agg[j.coder_id].pairs += 1;
    });
    return Object.entries(agg)
      .map(([id, v]) => ({ name: idToHandle[id] || "anon", points: v.points, pairs: v.pairs }))
      .sort((a, b) => b.points - a.points || b.pairs - a.pairs);
  }

  if (route === "/my-judgements") {
    const cid = _staticCoderId;
    const judgements = readJSON(STORAGE.JUDGEMENTS, [])
      .filter(j => j.coder_id === cid && j.type_judgement !== "skip")
      .reverse()
      .slice(0, 100)
      .map(j => ({
        queue_id: j.pair_id,
        record_id: j.pair_id,
        type_check: j.type_check || null,
        original_check: j.original_check || null,
        outcome_check: j.outcome_check || null,
        corrected_doi_o: j.corrected_doi_o || null,
        corrected_title_o: j.corrected_title_o || j.corrected_study_o || null,
        corrected_study_o: j.corrected_study_o || null,
        corrected_outcome: j.corrected_outcome || null,
        corrected_outcome_computation: j.corrected_outcome_computation || null,
        corrected_outcome_robustness: j.corrected_outcome_robustness || null,
        corrected_type: j.corrected_type || null,
        corrected_title_r: j.corrected_title_r || j.corrected_study_r || null,
        corrected_study_r: j.corrected_study_r || null,
        points: j.points || 0,
        validated_at: j.created_at || null,
        flagged: false,
        flag_reason: null,
        title_r: j.title_r || j.pair_id,
        study_r: j.study_r || null,
        doi_r: j.doi_r || null,
        year_r: j.year_r || null,
        extracted_outcome: j.outcome || null,
        extracted_outcome_computation: j.outcome_computation || null,
        extracted_outcome_robustness: j.outcome_robustness || null,
        msg_id: null,
        msg_body: null,
        msg_sent_at: null,
        msg_is_read: null,
      }));
    return { judgements };
  }

  // Detail: /my-judgements/<queue_id>
  if (route.startsWith("/my-judgements/")) {
    const queueId = route.split("/my-judgements/")[1];
    const cid = _staticCoderId;
    const j = readJSON(STORAGE.JUDGEMENTS, []).find(x => x.pair_id === queueId && x.coder_id === cid);
    if (!j) throw new Error("Judgement not found");
    return {
      queue_id: j.pair_id,
      record_id: j.pair_id,
      validator_slot: "human_1",
      type_check: j.type_check || null,
      original_check: j.original_check || null,
      outcome_check: j.outcome_check || null,
      corrected_doi_o: j.corrected_doi_o || null,
      corrected_title_o: j.corrected_title_o || j.corrected_study_o || null,
      corrected_study_o: j.corrected_study_o || null,
      corrected_outcome: j.corrected_outcome || null,
      corrected_outcome_computation: j.corrected_outcome_computation || null,
      corrected_computational_quote: j.corrected_computational_quote || null,
      corrected_computational_source: j.corrected_computational_source || null,
      corrected_outcome_robustness: j.corrected_outcome_robustness || null,
      corrected_robustness_quote: j.corrected_robustness_quote || null,
      corrected_robustness_source: j.corrected_robustness_source || null,
      corrected_outcome_quote: j.corrected_outcome_quote || null,
      corrected_out_quote_source: j.corrected_out_quote_source || null,
      corrected_abstract: j.corrected_abstract || null,
      corrected_type: j.corrected_type || null,
      corrected_title_r: j.corrected_title_r || j.corrected_study_r || null,
      corrected_study_r: j.corrected_study_r || null,
      additional_checks: j.additional_checks || null,
      validator_notes: j.validator_notes || null,
      points: j.points || 0,
      validated_at: j.created_at || null,
      flagged: false,
      flag_reason: null,
      study_r: j.study_r || null,
      title_r: j.title_r || j.pair_id,
      doi_r: j.doi_r || null,
      year_r: j.year_r || null,
      abstract_r: j.abstract_r || null,
      doi_o: j.doi_o || null,
      study_o: j.study_o || null,
      title_o: j.title_o || null,
      year_o: j.year_o || null,
      url_o: j.url_o || null,
      oa_work_id_o: j.oa_work_id_o || null,
      extracted_type: j.type || null,
      extracted_outcome: j.outcome || null,
      outcome_quote: j.outcome_quote || null,
      outcome_computation: j.outcome_computation || null,
      outcome_computational_quote: j.outcome_computational_quote || null,
      out_quote_computational_source: j.out_quote_computational_source || null,
      outcome_robustness: j.outcome_robustness || null,
      outcome_robustness_quote: j.outcome_robustness_quote || null,
      out_quote_robust_source: j.out_quote_robust_source || null,
      has_validated: false,
      val_study_r: null, val_title_r: null, val_doi_r: null, val_year_r: null, val_abstract_r: null,
      val_doi_o: null, val_study_o: null, val_title_o: null, val_year_o: null,
      val_url_o: null, val_oa_work_id_o: null,
      val_type: null, val_outcome: null, val_outcome_quote: null,
      val_admin_approved: false, val_validated_at: null,
      messages: [],
    };
  }

  if (route === "/stats") {
    const cid = _staticCoderId;
    const judgements = readJSON(STORAGE.JUDGEMENTS, []).filter((j) => j.coder_id === cid);
    const scoring = judgements.filter((j) => j.type_judgement !== "skip");
    const points = scoring.reduce((a, b) => a + b.points, 0);
    return {
      done: scoring.length,
      points,
      skipped: judgements.length - scoring.length,
      total: STATIC_DATA.normal.length + STATIC_DATA.hard.length,
      normal_total: STATIC_DATA.normal.length,
      hard_total: STATIC_DATA.hard.length,
      rank: staticRank(points),
    };
  }

  throw new Error("Unknown route: " + route);
}

function fmtYear(y) {
  if (y === null || y === undefined || y === "") return "?";
  const n = parseFloat(y);
  return isNaN(n) ? String(y) : String(Math.round(n));
}

// Pretty display label for an outcome value. Keeps CSS class names raw (use the
// original value for those); this is for the visible text only. Unknown values
// (e.g. reproduction combined labels) pass through unchanged.
function fmtOutcome(v) {
  if (!v) return v;
  return {
    cannot_be_determined: "Cannot be determined",
    "statistically successful but flawed": "Successful but flawed",
    "computationally reproducible": "Computationally reproducible",
    "computational issues": "Computational issues",
    "technical failure": "Technical failure",
    "not checked": "Not checked",
    robust: "Robust",
    "robustness challenges": "Robustness challenges",
  }[String(v).toLowerCase()] || v;
}

// "Hamid", "Hamid and Luke", "Hamid, Luke, and the LLM"
function _nameList(names) {
  if (!names.length) return "";
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

// Plain-language summary of where the validators (+ LLM) agreed / disagreed.
// Returns an array of sentences for the admin detail view.
function buildConsensusSummary(v1, v2, llm) {
  const voters = [];
  if (v1) voters.push({ name: v1.validator_name || "Validator 1", j: v1 });
  if (v2) voters.push({ name: v2.validator_name || "Validator 2", j: v2 });
  if (llm && !llm.error) voters.push({ name: "the LLM", j: llm });
  if (!voters.length) return [];

  const groupBy = (fn) => {
    const m = new Map();
    for (const vt of voters) {
      const s = fn(vt.j);
      if (s == null) continue;
      if (!m.has(s)) m.set(s, []);
      m.get(s).push(vt.name);
    }
    return m;
  };
  const summarize = (m, phrase) => {
    const e = [...m.entries()];
    if (!e.length) return null;
    if (e.length === 1) {
      const [s, ns] = e[0];
      return `${_nameList(ns)} ${ns.length > 1 ? "agree" : "says"} ${phrase(s)}.`;
    }
    return e.map(([s, ns]) => `${_nameList(ns)} ${ns.length > 1 ? "say" : "says"} ${phrase(s)}`).join("; ") + ".";
  };

  const lines = [];

  const typeS = summarize(
    groupBy(j => j.type_check === "correct" ? "ok" : (j.corrected_type || "incorrect")),
    s => s === "ok" ? "the type is correct"
       : s === "incorrect" ? "the type is wrong"
       : s === "not_validation" ? `it ${NOT_IN_FLORA_LABEL}`
       : `the type should be ${s}`
  );
  if (typeS) lines.push(typeS);

  // "Can't tell" is stored as incorrect; its own flag says it was neither answer.
  const origS = summarize(
    groupBy(j => j.original_check === "correct" ? "right"
               : j.additional_checks?.was_unsure_original ? "unsure"
               : j.original_check === "incorrect" ? "wrong" : null),
    s => s === "unsure" ? "the original paper is unclear" : `the original is the ${s} paper`
  );
  if (origS) lines.push(origS);

  const outS = summarize(
    groupBy(j => j.outcome_check === "correct" ? "ok"
               : j.outcome_check === NO_OUTCOME ? "none"
               : j.corrected_outcome ? j.corrected_outcome
               : j.additional_checks?.was_unsure_outcome ? "unsure"
               : "incorrect"),
    s => s === "ok" ? "the outcome is correct"
       : s === "none" ? "no outcome applies"
       : s === "unsure" ? "the outcome is unclear"
       : s === "incorrect" ? "the outcome is wrong"
       : `the outcome should be ${fmtOutcome(s)}`
  );
  if (outS) lines.push(outS);

  // Who edited free-text fields.
  const editors = (key) => voters.filter(vt => vt.j[key]).map(vt => vt.name);
  let e;
  if ((e = editors("corrected_outcome_quote")).length) lines.push(`${_nameList(e)} changed the outcome quote.`);
  if ((e = editors("corrected_abstract")).length)      lines.push(`${_nameList(e)} edited the abstract.`);
  if ((e = editors("corrected_title_r")).length)        lines.push(`${_nameList(e)} fixed the replication title.`);
  if ((e = editors("corrected_url_r")).length)          lines.push(`${_nameList(e)} suggested a replication link.`);
  if ((e = editors("doi_r_published")).length)          lines.push(`${_nameList(e)} added a published-article DOI.`);

  return lines;
}

function escapeHtml(s) {
  if (s === null || s === undefined) return "";
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

let _toastTimer = null;
function showToast(numOrMsg, label, ms = 1800) {
  const toast = $("#toast");
  if (label === undefined) {
    toast.textContent = numOrMsg;
  } else {
    toast.innerHTML = `<span class="num">+${escapeHtml(String(numOrMsg))}</span> ${escapeHtml(String(label))}`;
  }
  toast.classList.add("show");
  clearTimeout(_toastTimer);   // an earlier toast's timer must not hide this one
  _toastTimer = setTimeout(() => toast.classList.remove("show"), ms);
}

/* ---------- Auth ---------- */
document.addEventListener("DOMContentLoaded", () => {
  if (sessionStorage.getItem("flora.idleNotice")) {
    sessionStorage.removeItem("flora.idleNotice");
    setTimeout(() => showToast("Signed out after 30 minutes of inactivity."), 400);
  }
});

/* ---------- Administrator sign-in (deliberately out of the way) ---------- */

function openAdminSignIn() {
  $("#admin-signin-error").textContent = "";
  $("#admin-signin-screen").classList.remove("hidden");
  // The handle is remembered; the password never is, and cannot safely be.
  try {
    const saved = JSON.parse(localStorage.getItem(LAST_LOGIN_KEY) || "null");
    if (saved?.handle) $("#admin-signin-handle").value = saved.handle;
  } catch {}
  restoreRememberChoice("admin", "#admin-remember-me");
  const field = $("#admin-signin-handle").value
    ? $("#admin-signin-password") : $("#admin-signin-handle");
  field.focus();
}

function closeAdminSignIn() {
  $("#admin-signin-screen").classList.add("hidden");
  $("#admin-signin-password").value = "";
}

// Triple-click (or triple-tap) the wordmark. The counter resets after a pause so
// ordinary clicking never stumbles into it.
(() => {
  const trigger = document.querySelector(".login-left") || document.body;
  let clicks = 0, timer = null;
  trigger.addEventListener("click", () => {
    if (!$("#login-screen") || $("#login-screen").classList.contains("hidden")) return;
    clicks += 1;
    clearTimeout(timer);
    timer = setTimeout(() => { clicks = 0; }, 700);
    if (clicks >= 3) { clicks = 0; openAdminSignIn(); }
  });
})();

async function submitAdminSignIn(event) {
  if (event) event.preventDefault();
  const handle   = $("#admin-signin-handle").value.trim();
  const password = $("#admin-signin-password").value;
  const error    = $("#admin-signin-error");
  error.textContent = "";
  if (!handle || !password) { error.textContent = "Enter your username and password."; return; }
  const btn = $("#admin-signin-submit");
  btn.disabled = true;
  try {
    const remember = !!$("#admin-remember-me")?.checked;
    saveRememberChoice("admin", remember);
    await adminLogin(handle, password, remember);
    // Only the handle is remembered. The password never touches localStorage.
    rememberLogin(handle, "");
    closeAdminSignIn();
  } catch (e) {
    error.textContent = e.message;
  }
  btn.disabled = false;
}

$("#admin-signin-form").addEventListener("submit", submitAdminSignIn);
$("#admin-signin-cancel").onclick = closeAdminSignIn;
$("#not-you-btn")?.addEventListener("click", forgetLogin);

/* ---------- One-time: swap a personal code for an email ---------- */

function claimCode() {
  return ["#ccp1", "#ccp2", "#ccp3", "#ccp4"]
    .map((id) => $(id).value.trim()).join("");
}

function openClaimCode() {
  $("#claim-handle").value = $("#handle-input").value.trim();
  $("#claim-error").textContent = "";
  $("#claim-code-screen").classList.remove("hidden");
  $("#claim-handle").focus();
}

function closeClaimCode() {
  $("#claim-code-screen").classList.add("hidden");
}

document.querySelectorAll(".claim-part").forEach((input, i, arr) => {
  input.addEventListener("input", () => {
    if (input.value.length === 2 && i + 1 < arr.length) arr[i + 1].focus();
  });
});

async function submitClaimCode() {
  const handle = $("#claim-handle").value.trim();
  const code   = claimCode();
  const email  = $("#claim-email").value.trim();
  const error  = $("#claim-error");
  error.textContent = "";
  if (!handle) { error.textContent = "Enter your username."; return; }
  if (code.length < 8) { error.textContent = "Fill in all four parts of your code."; return; }
  if (!email.includes("@")) { error.textContent = "Enter a valid email address."; return; }

  const btn = $("#claim-submit");
  btn.disabled = true;
  try {
    const resp = await api("/login/claim-code", "POST", { handle, code, email });
    closeClaimCode();
    rememberLogin(handle, email);
    state.coder = resp;
    localStorage.setItem(STORAGE.CODER, JSON.stringify(resp));
    await showAlert(
      `Done. From now on sign in with your username and ${email}. ` +
      `Your personal code is no longer needed.`
    );
    routeAfterLogin();
  } catch (e) {
    error.textContent = e.message;
    btn.disabled = false;
  }
}

$("#claim-code-btn").onclick = openClaimCode;
$("#claim-cancel").onclick = closeClaimCode;
$("#claim-submit").onclick = submitClaimCode;
$("#claim-email").addEventListener("keydown", (e) => {
  if (e.key === "Enter") submitClaimCode();
});

$("#email-input").addEventListener("keydown", (e) => { if (e.key === "Enter") doLogin(); });
$("#login-btn").onclick = doLogin;
$("#handle-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter") $("#email-input").focus();
});


let _loginInFlight = false;

async function doLogin() {
  // A second click while the first request is open raced the first one into a
  // unique-constraint collision on the server.
  if (_loginInFlight) return;
  const handle = $("#handle-input").value.trim();
  if (!handle) { await showAlert("Enter your username."); return; }

  // Admins sign in through their own form (triple-click the wordmark, or
  // ?admin=1). This field is an email address and nothing else: it used to
  // double as an admin password box whenever the value had no "@", which meant
  // a password containing one was posted to the validator endpoint and stored
  // in validators.email in plaintext.

  const email = $("#email-input").value.trim();
  if (!email || !email.includes("@")) {
    await showAlert("Enter a valid email address.");
    return;
  }
  const remember = !!$("#remember-me")?.checked;
  saveRememberChoice("validator", remember);
  const body = { handle, email, remember };
  _loginInFlight = true;
  const loginBtn = $("#login-btn");
  if (loginBtn) loginBtn.disabled = true;
  try {
    const resp = await api("/login", "POST", body);
    rememberLogin(handle, body.email);   // pre-fill the address next time
    state.coder = resp;
    localStorage.setItem(STORAGE.CODER, JSON.stringify(resp));
    routeAfterLogin();
  } catch (e) {
    if (e.message.includes("already registered")) {
      const result = await showDialog({
        title: "Username not found",
        message: e.message,
        layout: "row",
        buttons: [
          { label: "Forgot username →", value: "forgot" },
          { label: "OK", value: "ok", primary: true },
        ],
      });
      if (result === "forgot") openForgotModal();
    } else {
      await showAlert(e.message);
    }
  } finally {
    // Always release the guard: a failed sign-in must leave the form usable.
    _loginInFlight = false;
    if (loginBtn) loginBtn.disabled = false;
  }
}

// Remember the last username/email on this device so the login fields can be
// pre-filled next time (Option B). The secret code and admin password are never stored,
// and any password written by an older build is discarded on the next load.
const LAST_LOGIN_KEY = "flora.lastLogin";
function rememberLogin(handle, email) {
  try {
    localStorage.setItem(LAST_LOGIN_KEY, JSON.stringify({ handle: handle || "", email: email || "" }));
  } catch {}
}
// Whether "stay signed in" was ticked last time, per role. A preference, not a
// credential. It has to persist: somebody who unticks it on a shared machine
// has made a deliberate safety choice, and silently re-ticking it next visit
// would quietly undo that.
const REMEMBER_KEY = "flora.staySignedIn";

function saveRememberChoice(which, value) {
  try {
    const all = JSON.parse(localStorage.getItem(REMEMBER_KEY) || "{}");
    all[which] = !!value;
    localStorage.setItem(REMEMBER_KEY, JSON.stringify(all));
  } catch {}
}

function restoreRememberChoice(which, selector) {
  try {
    const all = JSON.parse(localStorage.getItem(REMEMBER_KEY) || "null");
    const box = $(selector);
    if (all && box && typeof all[which] === "boolean") box.checked = all[which];
  } catch {}
}

function forgetLogin() {
  try {
    localStorage.removeItem(LAST_LOGIN_KEY);
    localStorage.removeItem(REMEMBER_KEY);
  } catch {}
  const box = $("#remember-me");
  if (box) box.checked = false;
  const h = $("#handle-input"), e = $("#email-input");
  if (h) h.value = "";
  if (e) e.value = "";
  $("#not-you-row")?.classList.add("hidden");
}

function prefillLogin() {
  try {
    const saved = JSON.parse(localStorage.getItem(LAST_LOGIN_KEY) || "null");
    if (!saved) return;
    // An older build stored the admin password in this slot. Anything without
    // an "@" is not an email address, so drop it rather than pre-filling it.
    if (saved.email && !saved.email.includes("@")) {
      saved.email = "";
      rememberLogin(saved.handle, "");
    }
    const h = $("#handle-input"), e = $("#email-input");
    if (h && saved.handle) h.value = saved.handle;
    if (e && saved.email)  e.value = saved.email;
    restoreRememberChoice("validator", "#remember-me");
    if (saved.handle || saved.email) {
      // Signing in needs only these two values, so a filled form on a shared
      // machine is a working credential. Always offer a one-click way out.
      $("#not-you-row")?.classList.remove("hidden");
    }
  } catch {}
}

/* ---------- Invitation / recovery links ---------- */

// Returns the raw token when the page was opened from a link, else null.
function _authLinkToken() {
  const params = new URLSearchParams(location.search);
  return params.get("invite") || params.get("reset") || null;
}


// Drop the token from the address bar so it does not linger in history, in a
// screenshot, or in a Referer header on the next navigation.
function _stripAuthLinkFromUrl() {
  const url = new URL(location.href);
  url.searchParams.delete("invite");
  url.searchParams.delete("reset");
  history.replaceState(null, "", url.pathname + url.search + url.hash);
}

async function showAuthLinkScreen(token) {
  const screen = $("#auth-link-screen");
  const error  = $("#auth-link-error");
  let info;
  try {
    info = await api(`/admin/auth-link/${encodeURIComponent(token)}`, "GET");
  } catch {
    // Expired, already used, or never valid — all the same to the visitor, and
    // saying which would confirm whether a token ever existed.
    screen.classList.remove("hidden");
    $("#auth-link-title").textContent = "This link is no longer valid";
    $("#auth-link-intro").textContent =
      "Invitation and recovery links can be used once and expire. Ask an administrator to send a new one.";
    $("#auth-link-form").classList.add("hidden");
    return;
  }

  screen.classList.remove("hidden");
  $("#auth-link-title").textContent =
    info.purpose === "admin_invite" ? "Choose your password" : "Set a new password";
  $("#auth-link-intro").textContent =
    `Administrator password for ${info.handle}. ` +
    `Use at least ${info.min_password_length} characters.`;

  $("#auth-link-submit").onclick = async () => {
    const password = $("#auth-link-password").value;
    const confirm  = $("#auth-link-confirm").value;
    error.textContent = "";
    if (password !== confirm) { error.textContent = "The two passwords do not match."; return; }
    if (password.length < info.min_password_length) {
      error.textContent = `Password must be at least ${info.min_password_length} characters.`;
      return;
    }
    $("#auth-link-submit").disabled = true;
    try {
      await api("/admin/auth-link/redeem", "POST", { token, password });
    } catch (e) {
      error.textContent = e.message;
      $("#auth-link-submit").disabled = false;
      return;
    }
    _stripAuthLinkFromUrl();
    screen.classList.add("hidden");
    await showAlert(
      `Password set for ${info.handle}. Sign in with that username and your new password.`
    );
    $("#handle-input").value = info.handle;
  };
}

async function startup() {
  await detectMode();
  prefillLogin();
  // ?admin is the keyboard- and screen-reader-reachable way to the sign-in form —
  // a triple-click gesture cannot be the only route in. Opening it is DEFERRED
  // until the session is known: showing it first meant a signed-in admin watched a
  // password prompt appear and then sit on top of their own restored panel.
  const wantsAdminForm = !!new URLSearchParams(location.search).get("admin");
  const linkToken = _authLinkToken();
  if (linkToken) {
    // Handled before any stored session: someone redeeming a link on a shared
    // machine must not land in whoever used it last.
    await showAuthLinkScreen(linkToken);
    return;
  }
  if (API_MODE === "static") {
    const stored = localStorage.getItem(STORAGE.CODER);
    if (stored) {
      try { state.coder = JSON.parse(stored); routeAfterLogin(); } catch {}
    }
    if (wantsAdminForm) openAdminSignIn();
    return;
  }
  // The server decides whether we are signed in. localStorage only ever held a
  // claim about identity, and a claim is not a session.
  let me;
  try {
    me = await api("/me", "GET");
  } catch {
    // The session could not be checked, so it cannot be assumed either — an admin
    // who asked for the form still gets it.
    if (wantsAdminForm) openAdminSignIn();
    return;
  }
  if (me.kind === "validator") {
    state.coder = me.validator;
    localStorage.setItem(STORAGE.CODER, JSON.stringify(me.validator));
    routeAfterLogin();
  } else if (me.kind === "admin") {
    _adminHandle  = me.admin.handle;
    _adminTrusted = !!me.admin.trusted;
    enterAdminScreen();
  } else {
    // No session: clear any stale profile a previous version left behind.
    localStorage.removeItem(STORAGE.CODER);
    if (wantsAdminForm) openAdminSignIn();
  }
}
startup();

function routeAfterLogin() {
  $("#login-screen").classList.add("hidden");
  if (!state.coder.onboarded) {
    enterOnboarding();
  } else if ((state.coder.last_seen_update ?? 0) < (state.coder.update_version ?? 0)) {
    enterUpdateScreen();
  } else {
    enterGame();
  }
}

function clearSession() {
  clearPairTimer();
  localStorage.removeItem(STORAGE.CODER);
  state.coder = null;
}

const logout = async () => {
  // Revoke the session on the server first. Clearing local state alone would
  // leave the cookie live, so "log out" on a shared machine would be a lie.
  try { await api("/logout", "POST"); } catch {}
  clearSession();
  // Deliberately signing out is the moment to stop holding the email half of
  // the credential. An expired session keeps it, since nobody chose to leave.
  try {
    const saved = JSON.parse(localStorage.getItem(LAST_LOGIN_KEY) || "null");
    if (saved) rememberLogin(saved.handle, "");
  } catch {}
  location.reload();
};
$("#logout-btn").onclick = logout;
$("#onb-logout-btn").onclick = logout;
$("#update-logout-btn").onclick = logout;

/* ---------- Inactivity auto-logout (30 min, warn at 25, wall-clock, cross-tab) ----------
   "Last activity" is a localStorage timestamp updated (throttled) by user input,
   shared across tabs. We compare elapsed real time — robust to background-tab
   timer throttling and laptop sleep. On expiry: clear session → redirect to login. */
const _IDLE_LIMIT_MS  = 30 * 60 * 1000;
const _IDLE_WARN_MS   = 25 * 60 * 1000;
const _IDLE_ACT_KEY   = "flora.lastActivity";
const _IDLE_OUT_KEY   = "flora.idleLogout";
const _IDLE_EVENTS    = ["mousemove", "mousedown", "keydown", "scroll", "touchstart"];
let _idleActive = false;
let _idleCheckTimer = null;
let _idleCountdownTimer = null;
let _idleLastWrite = 0;

function _idleGetLast() {
  return parseInt(localStorage.getItem(_IDLE_ACT_KEY) || "0", 10) || Date.now();
}
function _idleTouch() {                    // record activity (throttled)
  const now = Date.now();
  if (now - _idleLastWrite < 3000) return;
  _idleLastWrite = now;
  localStorage.setItem(_IDLE_ACT_KEY, String(now));
  _idleHideWarning();
}
function _idleOnStorage(e) {
  if (e.key === _IDLE_ACT_KEY) _idleCheck();          // another tab active → sync
  else if (e.key === _IDLE_OUT_KEY) _idleRedirect();  // another tab logged out → follow
}
function startIdleLogout() {
  if (_idleActive) return;
  _idleActive = true;
  localStorage.setItem(_IDLE_ACT_KEY, String(Date.now()));   // reset on entry
  _idleEvents("add");
  document.addEventListener("visibilitychange", _idleCheck);
  window.addEventListener("storage", _idleOnStorage);
  clearInterval(_idleCheckTimer);
  _idleCheckTimer = setInterval(_idleCheck, 20_000);
}
function _idleEvents(mode) {
  const fn = mode === "add" ? "addEventListener" : "removeEventListener";
  _IDLE_EVENTS.forEach(ev => document[fn](ev, _idleTouch, { passive: true, capture: true }));
}
function _idleCheck() {
  if (!_idleActive) return;
  const elapsed = Date.now() - _idleGetLast();
  if (elapsed >= _IDLE_LIMIT_MS) _idleLogout();
  else if (elapsed >= _IDLE_WARN_MS) _idleShowWarning();
  else _idleHideWarning();
}
function _idleShowWarning() {
  const modal = $("#idle-warn-modal");
  if (!modal || !modal.classList.contains("hidden")) return;   // already shown
  modal.classList.remove("hidden");
  clearInterval(_idleCountdownTimer);
  const tick = () => {
    const remaining = _IDLE_LIMIT_MS - (Date.now() - _idleGetLast());
    if (remaining <= 0) return _idleLogout();
    if (remaining > _IDLE_LIMIT_MS - _IDLE_WARN_MS) return _idleHideWarning(); // became active elsewhere
    const s = Math.ceil(remaining / 1000);
    const el = $("#idle-countdown");
    if (el) el.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };
  tick();
  _idleCountdownTimer = setInterval(tick, 1000);
}
function _idleHideWarning() {
  $("#idle-warn-modal")?.classList.add("hidden");
  clearInterval(_idleCountdownTimer);
  _idleCountdownTimer = null;
}
function _idleStay() {
  _idleLastWrite = Date.now();
  localStorage.setItem(_IDLE_ACT_KEY, String(Date.now()));
  _idleHideWarning();
}
function _idleLogout() {
  if (!_idleActive) return;
  _idleActive = false;
  clearInterval(_idleCheckTimer);
  _idleEvents("remove");
  try {
    sessionStorage.setItem("flora.idleNotice", "1");
    localStorage.setItem(_IDLE_OUT_KEY, String(Date.now()));   // signal other tabs
  } catch (_) {}
  _idleRedirect();
}
async function _idleRedirect() {
  // The session is an HttpOnly cookie now, not a localStorage claim, so
  // clearSession() alone does not end it: the reload calls GET /api/me, the
  // server resolves the still-live cookie and signs the same person straight
  // back in — validator or admin alike. Revoking server-side first is the
  // entire point of this control on a shared machine, so the toast that says
  // "signed out" is telling the truth. Bounded, because a hung request must
  // never leave signed-in content on screen; if the network is down the
  // reload's own /api/me call fails too and lands on the login screen.
  try { await Promise.race([api("/logout", "POST"), _sleep(5000)]); } catch (_) {}
  clearSession();
  location.reload();   // → login / home
}
$("#idle-stay-btn")?.addEventListener("click", _idleStay);

/* ---------- Onboarding ---------- */
async function enterOnboarding() {
  $("#onboarding-screen").classList.remove("hidden");
  startIdleLogout();
  const resp = await api("/onboarding");
  state.onboardingPairs = resp.pairs;
  state.onboardingIdx = 0;
  state.onboardingResults = [];
  updateOnbProgress();
  // Show guided tour using the first onboarding pair as a live preview
  if (state.onboardingPairs.length > 0) {
    $("#onb-intro").classList.add("hidden");
    startTour(state.onboardingPairs[0]);
  }
}

$("#onb-start-btn").onclick = () => {
  $("#onb-intro").classList.add("hidden");
  showOnboardingPair();
};

/* ---------- Update screen ---------- */
function enterUpdateScreen() {
  $("#update-screen").classList.remove("hidden");
  startIdleLogout();
  fetch("./updates.json")
    .then(r => r.json())
    .then(data => {
      const cards = data.cards || [];
      $("#update-cards").innerHTML = cards.map(c => `
        <div class="update-card">
          <div class="update-card-icon-wrap">${c.icon}</div>
          <div class="update-card-content">
            <div class="update-card-title">${c.title}</div>
            <div class="update-card-body">${c.body}</div>
          </div>
        </div>
      `).join("");
    })
    .catch(() => {});
}

$("#update-continue-btn").onclick = async () => {
  try {
    await api("/update-seen", "POST");
  } catch {}
  state.coder.last_seen_update = state.coder.update_version ?? 0;
  localStorage.setItem(STORAGE.CODER, JSON.stringify(state.coder));
  $("#update-screen").classList.add("hidden");
  enterGame();
};


$("#welcome-enter-btn").onclick = () => {
  $("#welcome-modal").classList.add("hidden");
  document.body.style.overflow = "";
  enterGame();
};

function updateOnbProgress() {
  const total = state.onboardingPairs.length || 5;
  $("#onb-counter").textContent = `${Math.min(state.onboardingIdx + 1, total)} / ${total}`;
  $("#onb-progress-fill").style.width = (state.onboardingIdx / total) * 100 + "%";
}

function showOnboardingPair() {
  const pair = state.onboardingPairs[state.onboardingIdx];
  state.currentPair = pair;
  state.judgement = blankJudgement();
  $("#onb-feedback").classList.add("hidden");
  $("#onb-card").classList.remove("hidden");
  renderPairInto($("#onb-card"), pair, { onboarding: true, judgeCount: 0 });
  applySplitLayout();
  updateOnbProgress();
  const header = document.querySelector(".onboarding-header");
  const y = $("#onb-card").getBoundingClientRect().top + window.scrollY - (header?.offsetHeight || 60) - 8;
  window.scrollTo({ top: Math.max(0, y), behavior: "smooth" });
}

function evaluateOnboarding(pair, j) {
  const exp = pair.expected;
  const errors = [];

  // Type check
  if (exp.type === "validation") {
    if (j.type !== "replication" && j.type !== "reproduction") {
      errors.push({ key: "type_wrong", text: pair.feedback.type_wrong });
    }
  } else if (exp.type === "reproduction") {
    if (j.type !== "reproduction") {
      errors.push({ key: "type_wrong", text: pair.feedback.type_wrong });
    }
  } else if (exp.type === "not_validation") {
    if (j.type !== "not_validation") {
      errors.push({ key: "type_wrong", text: pair.feedback.type_wrong });
    }
  }

  // Only check original/outcome if the expected case requires them
  if (exp.original && j.type !== "not_validation") {
    if (j.original !== exp.original) {
      errors.push({ key: "original_wrong", text: pair.feedback.original_wrong });
    }
  }
  if (exp.outcome && j.type !== "not_validation") {
    if (j.outcome !== exp.outcome) {
      errors.push({ key: "outcome_wrong", text: pair.feedback.outcome_wrong });
    }
  }

  // Title typo check — validator must use the fix-typo button when the title has a known error
  if (exp.study_r_typo && j.type !== "not_validation" && !j.corrected_study_r) {
    errors.push({ key: "study_r_typo_missed", text: pair.feedback.study_r_typo_missed });
  }

  return errors;
}

function showOnboardingFeedback(pair, errors) {
  const correct = errors.length === 0;

  // Keep the abstract header visible but collapse the interactive sections
  const card = $("#onb-card");
  const sectionsToHide = splitLayout
    ? [".note-section", ".actions"]          // keep .pair-body so right panel stays filled
    : [".pair-body", ".note-section", ".actions"];
  sectionsToHide.forEach(sel => {
    const el = card.querySelector(sel);
    if (el) el.classList.add("hidden");
  });

  const fb = $("#onb-feedback");
  fb.classList.remove("hidden");
  fb.innerHTML = `
    <div class="feedback-card ${correct ? "correct" : "incorrect"}">
      <div class="feedback-header">
        ${correct ? "✓ Spot on" : "✗ Not quite"}
      </div>
      <p class="feedback-intro">${escapeHtml(pair.feedback.intro)}</p>
      ${
        correct
          ? ""
          : `<ul class="feedback-list">${errors
              .map((e) => `<li>${escapeHtml(e.text)}</li>`)
              .join("")}</ul>`
      }
      <div class="feedback-actions">
        <button class="btn-primary" id="onb-next-btn">${
          state.onboardingIdx === state.onboardingPairs.length - 1
            ? "Finish onboarding →"
            : "Next example →"
        }</button>
      </div>
    </div>
  `;
  fb.scrollIntoView({ behavior: "smooth", block: "nearest" });
  $("#onb-next-btn").onclick = async () => {
    state.onboardingResults.push({ correct, idx: state.onboardingIdx });
    state.onboardingIdx += 1;
    if (state.onboardingIdx >= state.onboardingPairs.length) {
      $("#onb-card").classList.add("hidden");
      $("#onb-feedback").classList.add("hidden");
      $("#onb-progress-fill").style.width = "100%";
      $("#onb-counter").textContent = `${state.onboardingPairs.length} / ${state.onboardingPairs.length}`;
      await api("/onboarding/complete", "POST");
      state.coder.onboarded = true;
      localStorage.setItem(STORAGE.CODER, JSON.stringify(state.coder));
      $("#onboarding-screen").classList.add("hidden");
      $("#welcome-modal").classList.remove("hidden");
      document.body.style.overflow = "hidden";
    } else {
      showOnboardingPair();
    }
  };
  fb.scrollIntoView({ behavior: "smooth", block: "start" });
}

/* ---------- Game ---------- */
async function enterGame() {
  $("#game-screen").classList.remove("hidden");
  $("#stat-name").textContent = state.coder.handle;
  $("#mode-toggle").classList.remove("hidden");   // normal / hard mode switch
  startIdleLogout();
  startMaintenanceSystem();
  startKeepWarm();             // ping /api/health so the instance doesn't sleep mid-session
  initInbox();
  initHistory();
  _updatePendingIndicator();   // reflect any submits left over from a prior session
  _processSubmitQueue();       // resume sending them
  refreshAssignments();        // show the Assignments button if any are open
  startAssignmentsPoll();      // near-real-time updates while the app is open
  startMessagesPoll();
  window.Adjudication?.initValidator?.();   // ⚖ Disagreements: Trusted and Senior only
  await refreshAll();
  fetchMessages(); // after refreshAll so resume dialog (if any) fires first
}

/* ---------- Assignments (restricted records handed to this validator) ---------- */
let _assignments = [];
let _assignmentsPollTimer = null;
let _assignmentsLoaded = false;
let _lastAssignmentCount = 0;

async function refreshAssignments() {
  if (API_MODE === "static" || !state.coder) return;
  try {
    const data = await api("/my-assignments");
    _assignments = data.assignments || [];
  } catch (_) { return; }   // keep prior state on a transient failure
  const btn = $("#assignments-btn");
  const cnt = $("#assignments-count");
  if (cnt) cnt.textContent = _assignments.length;
  if (btn) btn.classList.toggle("hidden", _assignments.length === 0);

  // Toast when a new assignment arrives (skip the first load of the session).
  const grew = _assignmentsLoaded && _assignments.length > _lastAssignmentCount;
  _lastAssignmentCount = _assignments.length;
  _assignmentsLoaded = true;
  if (grew) showToast("📋 New assignment from the review team.");

  // If the panel is open, keep its list in sync.
  if (!$("#assignments-modal")?.classList.contains("hidden")) _renderAssignmentsList();
}

// Near-real-time: poll every 30s while the app is open (as startMessagesPoll does),
// so an admin's assignment surfaces without a page reload. Paused while the tab
// is hidden, and caught up when it is shown again.
function startAssignmentsPoll() {
  if (API_MODE === "static") return;
  clearInterval(_assignmentsPollTimer);
  _assignmentsPollTimer = setInterval(() => {
    if (!state.coder) return;
    if (_pageHidden()) { _missedWhileHidden.add("assignments"); return; }
    refreshAssignments();
  }, 30_000);
}

function _renderAssignmentsList() {
  const body = $("#assignments-body");
  if (!body) return;
  if (!_assignments.length) {
    body.innerHTML = `<p class="hist-empty">No open assignments.</p>`;
    return;
  }
  body.innerHTML = _assignments.map(a => `
    <div class="assign-item" data-record="${escapeHtml(a.record_id)}" role="button" tabindex="0">
      <div class="assign-item-main">
        <div class="assign-item-title">${escapeHtml((a.title_r || a.doi_r || a.record_id).slice(0, 80))}</div>
        <div class="assign-item-sub">${a.doi_r ? escapeHtml(a.doi_r) : "—"}${a.year_r ? " · " + fmtYear(a.year_r) : ""} · ${escapeHtml(fmtOutcome(a.outcome) || "—")}</div>
      </div>
      <span class="assign-item-open">Open →</span>
    </div>`).join("");
  body.querySelectorAll(".assign-item").forEach(el => {
    const open = () => openAssignment(el.dataset.record);
    el.addEventListener("click", open);
    el.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") open(); });
  });
}

function openAssignmentsPanel() {
  const modal = $("#assignments-modal");
  if (!modal) return;
  _renderAssignmentsList();
  modal.classList.remove("hidden");
  document.body.style.overflow = "hidden";
}

function closeAssignmentsPanel() {
  $("#assignments-modal")?.classList.add("hidden");
  document.body.style.overflow = "";
}

async function openAssignment(recordId) {
  try {
    const resp = await api(`/assignment/${recordId}`);
    if (!resp.pair) throw new Error("Could not load assignment.");
    closeAssignmentsPanel();
    state.assignment = recordId;
    state.currentPair = resp.pair;
    state.judgement = blankJudgement();
    clearPairTimer();
    $("#done-screen").classList.add("hidden");
    $("#assignment-banner").classList.remove("hidden");
    $("#pair-card").classList.remove("hidden");
    renderPairInto($("#pair-card"), resp.pair, { onboarding: false, judgeCount: resp.pair.judge_count });
    applySplitLayout();
  } catch (e) {
    await showAlert(e.message);
  }
}

function exitAssignment() {
  state.assignment = null;
  $("#assignment-banner").classList.add("hidden");
  loadNextPair();   // back to the normal/hard queue
}

$("#assignments-btn")?.addEventListener("click", openAssignmentsPanel);
$("#assignments-close-btn")?.addEventListener("click", closeAssignmentsPanel);
onBackdropClick($("#assignments-modal"), closeAssignmentsPanel);
$("#assignment-exit-btn")?.addEventListener("click", exitAssignment);

/* Keep-warm: ping the lightweight /api/health every 10 min while the app is open
   so a free-tier host doesn't sleep mid-session (under the typical ~15-min idle
   threshold). Raw fetch — bypasses api() so it never shows the "waking up" toast. */
let _keepWarmTimer = null;
function startKeepWarm() {
  if (API_MODE === "static") return;   // no backend in the static demo
  clearInterval(_keepWarmTimer);
  _keepWarmTimer = setInterval(() => {
    fetch("/api/health", { method: "GET", cache: "no-store" }).catch(() => {});
  }, 10 * 60 * 1000);
}

/* ============================================================
   Validator Inbox
   ============================================================ */

let _inboxMessages = [];
// The inbox belongs to one sign-in: `_inboxFor` is that state.coder object, and
// any other one starts empty (_claimInbox).
let _inboxFor = null;
let _inboxLatestId = null;     // newest message from the team known here; null until asked
let _inboxLoadSeq = 0;         // numbers the list requests…
let _inboxLoadShown = 0;       // …so an older list never replaces a newer one
// A message opened here may still be unread in an answer the server wrote before
// its /read arrived. Lists are corrected from _readHere; an unread count asked for
// while a /read was open, or before the inbox changed (_inboxStamp), is not shown.
const _readHere = new Set();
let _readsInFlight = 0;
let _inboxStamp = 0;
let _messagesPollTimer = null;
// The list renderInbox last drew. The rows hold its messages, so a fresh answer that
// says the same does not replace it: that would lose a click on a row, and the scroll.
let _inboxDrawn = null;
const _inboxShape = messages => JSON.stringify(messages.map(m => [m.id, m.is_read]));

function initInbox() {
  $("#inbox-btn")?.addEventListener("click", openInbox);
  $("#inbox-close-btn")?.addEventListener("click", closeInbox);
  onBackdropClick($("#inbox-modal"), closeInbox);
}

function _claimInbox() {
  if (_inboxFor === state.coder) return;
  _inboxFor = state.coder;
  _inboxMessages = [];
  _inboxLatestId = null;
  _readHere.clear();
  _inboxStamp++;
  _updateInboxBadge();
}

// Fetch the whole inbox and show it: the badge, and the list if that is what is on
// screen. An open thread is left alone, since a reply may be half typed. Returns
// false when the answer belongs to a sign-in that has ended; throws on failure.
async function _loadInbox() {
  if (!state.coder) return false;
  _claimInbox();
  const me = state.coder;
  const seq = ++_inboxLoadSeq;
  const resp = await api("/messages");
  if (state.coder !== me) return false;
  if (seq < _inboxLoadShown) return true;
  _inboxLoadShown = seq;
  const fresh = resp.messages || [];
  _inboxLatestId = _inboxLatestId || 0;
  for (const m of fresh) {
    if (_readHere.has(m.id)) m.is_read = true;
    if (m.direction !== "inbound") _inboxLatestId = Math.max(_inboxLatestId, m.id);
  }
  if (_inboxShape(fresh) !== _inboxShape(_inboxMessages)) _inboxMessages = fresh;
  _inboxStamp++;
  _updateInboxBadge();
  const listOpen = !$("#inbox-modal")?.classList.contains("hidden")
    && !$("#inbox-body .inbox-thread-view");
  if (listOpen && _inboxDrawn !== _inboxMessages) renderInbox();
  return true;
}

// One small request; the whole inbox is fetched only when a message arrived.
async function pollMessages() {
  if (!state.coder) return;
  _claimInbox();
  const me = state.coder;
  const stamp = _inboxStamp;
  const reading = _readsInFlight > 0;
  let now;
  try { now = await api("/messages/unread"); } catch (_) { return; }   // keep what is shown
  if (state.coder !== me || !Number.isInteger(now?.unread)) return;
  const latest = now.latest_id || 0;
  const known = _inboxLatestId;
  if (known !== null && latest > known) {
    _inboxLatestId = latest;   // before the request, so an overlapping poll stays quiet
    try {
      if (!(await _loadInbox())) return;
    } catch (_) {
      // Forget it again, so that the next poll retries.
      if (state.coder === me && _inboxLatestId === latest) _inboxLatestId = known;
      return;
    }
    if (now.unread > 0) showToast("✉ New message from the review team.");   // not if read in another tab
    return;
  }
  // Nothing known yet (fetchMessages has not answered, or failed): no news, only a start.
  if (known === null) _inboxLatestId = latest;
  if (!reading && stamp === _inboxStamp) _updateInboxBadge(now.unread);
}

function startMessagesPoll() {
  if (API_MODE === "static") return;
  _claimInbox();
  clearInterval(_messagesPollTimer);
  _messagesPollTimer = setInterval(() => {
    if (!state.coder) return;
    if (_pageHidden()) { _missedWhileHidden.add("messages"); return; }
    pollMessages();
  }, 30_000);
}

async function fetchMessages() {
  if (!state.coder) return;
  try {
    if (!(await _loadInbox())) return;
    const unread = _inboxUnread();
    if (unread > 0) {
      const v = await showDialog({
        icon: "✉",
        title: "You have new messages",
        message: `You have ${unread} unread message${unread > 1 ? "s" : ""} in your inbox.`,
        buttons: [
          { label: "Open Inbox", value: "open", primary: true },
          { label: "Later", value: "later" },
        ],
      });
      if (v === "open") openInbox();
    }
  } catch {}
}

const _inboxUnread = () => _inboxMessages.filter(m => m.direction !== "inbound" && !m.is_read).length;

function _updateInboxBadge(unread = _inboxUnread()) {
  const badge = $("#inbox-badge");
  if (!badge) return;
  if (unread > 0) {
    badge.textContent = unread > 99 ? "99+" : String(unread);
    badge.classList.remove("hidden");
  } else {
    badge.classList.add("hidden");
  }
}

function openInbox() {
  const modal = $("#inbox-modal");
  if (!modal) return;
  // Already open on a thread (the sign-in pop-up came late): leave it alone.
  if (!modal.classList.contains("hidden") && $("#inbox-body .inbox-thread-view")) return;
  renderInbox();               // what is known, until the fresh list replaces it
  modal.classList.remove("hidden");
  document.body.style.overflow = "hidden";
  _loadInbox().catch(() => {});
}

function closeInbox() {
  $("#inbox-modal")?.classList.add("hidden");
  document.body.style.overflow = "";
}

function _markRead(m) {
  m.is_read = true;
  _readHere.add(m.id);
  _readsInFlight++;
  _inboxStamp++;
  api(`/messages/${m.id}/read`, "POST")
    .catch(() => _readHere.delete(m.id))   // the server still has it unread: let it say so
    .finally(() => { _readsInFlight--; _inboxStamp++; });
}

function _buildConvMap() {
  const convMap = new Map();
  _inboxMessages.forEach(m => {
    const key = m.queue_id || `msg-${m.parent_id || m.id}`;
    if (!convMap.has(key)) {
      const root = m.direction === "outbound" ? m : _inboxMessages.find(x => x.id === m.parent_id) || m;
      convMap.set(key, {
        queueId:   m.queue_id || null,
        rootMsgId: root.id,
        subject:   root.subject,
        messages:  [],
        hasUnread: false,
        latestDate: null,
      });
    }
    const conv = convMap.get(key);
    conv.messages.push(m);
    if (!m.is_read && m.direction !== "inbound") conv.hasUnread = true;
    const d = new Date(m.sent_at);
    if (!conv.latestDate || d > conv.latestDate) conv.latestDate = d;
  });
  return convMap;
}

function renderInbox() {
  const body = $("#inbox-body");
  if (!body) return;
  _inboxDrawn = _inboxMessages;
  if (_inboxMessages.length === 0) {
    body.innerHTML = `<p class="inbox-empty">No messages yet.</p>`;
    return;
  }

  const convMap = _buildConvMap();
  const convs   = [...convMap.values()];

  const fmtDate = d => d ? d.toLocaleString("en-GB", {
    day: "numeric", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  }) : "";

  body.innerHTML = convs.map((conv, idx) => {
    const num        = idx + 1;
    const unreadBadge = conv.hasUnread ? `<span class="inbox-unread-badge">UNREAD</span>` : "";
    return `<div class="inbox-conv${conv.hasUnread ? " inbox-conv-unread" : ""}" data-idx="${idx}">
      <div class="inbox-conv-row">
        <span class="inbox-conv-num">#${num}</span>
        <span class="inbox-conv-subject">${escapeHtml(conv.subject)}</span>
        ${unreadBadge}
        <span class="inbox-conv-date">${fmtDate(conv.latestDate)}</span>
      </div>
    </div>`;
  }).join("");

  // Wire conversation click → mark read + show thread
  body.querySelectorAll(".inbox-conv").forEach(el => {
    el.addEventListener("click", () => {
      const idx  = +el.dataset.idx;
      const conv = convs[idx];
      // Mark this conversation's unread messages as read
      conv.messages.forEach(m => {
        if (!m.is_read && m.direction !== "inbound") _markRead(m);
      });
      conv.hasUnread = false;
      _updateInboxBadge();
      _renderInboxThread(body, conv, idx + 1);
    });
  });
}

function _renderInboxThread(body, conv, num) {
  const fmtDate = d => new Date(d).toLocaleString("en-GB", {
    day: "numeric", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  });

  const bubbles = conv.messages.map(m => {
    const isTeam = m.direction === "outbound";
    let msgBody = m.body;
    if (isTeam) {
      const idx = msgBody.indexOf("Reason:");
      if (idx !== -1) msgBody = msgBody.slice(idx + "Reason:".length).trim();
    }
    return `<div class="inbox-bubble ${isTeam ? "inbox-bubble-team" : "inbox-bubble-you"}">
      <p class="inbox-bubble-body">${escapeHtml(msgBody).replace(/\n/g, "<br>")}</p>
      <div class="inbox-bubble-meta">
        <span class="inbox-bubble-who">${isTeam ? "Review team" : "You"}</span>
        <span class="inbox-bubble-time">${fmtDate(m.sent_at)}</span>
      </div>
    </div>`;
  }).join("");

  const viewBtn = conv.queueId
    ? `<button class="inbox-view-judgement-btn ghost-btn" data-queue-id="${conv.queueId}">View judgement →</button>`
    : "";

  body.innerHTML = `
    <div class="inbox-thread-view">
      <div class="inbox-thread-topbar">
        <button class="inbox-back-btn ghost-btn">← Back</button>
        <span class="inbox-thread-title">Conversation #${num}</span>
        ${viewBtn}
      </div>
      <div class="inbox-thread-bubbles" id="inbox-thread-bubbles">
        ${bubbles}
      </div>
      <div class="inbox-thread-input-row" data-root-msg-id="${conv.rootMsgId}">
        <textarea class="inbox-thread-textarea" placeholder="Write a reply…" rows="1"></textarea>
        <button class="inbox-thread-send btn-primary">Send</button>
      </div>
    </div>
  `;

  // Back button — refresh messages then re-render list
  body.querySelector(".inbox-back-btn").addEventListener("click", async () => {
    const thread = body.querySelector(".inbox-thread-view");
    try { await _loadInbox(); } catch (_) {}
    if (thread.isConnected) renderInbox();   // unless the inbox was reopened meanwhile
  });

  // View judgement button — opens detail on top without closing inbox
  body.querySelector(".inbox-view-judgement-btn")?.addEventListener("click", () => {
    openHistDetail(conv.queueId);
  });

  // Auto-grow textarea
  const textarea = body.querySelector(".inbox-thread-textarea");
  textarea.addEventListener("input", () => {
    textarea.style.height = "auto";
    textarea.style.height = textarea.scrollHeight + "px";
  });

  // Send reply
  const sendBtn = body.querySelector(".inbox-thread-send");
  const inputRow = body.querySelector(".inbox-thread-input-row");
  const threadBubbles = body.querySelector("#inbox-thread-bubbles");
  const rootMsgId = +inputRow.dataset.rootMsgId;

  const doSend = async () => {
    const text = textarea.value.trim();
    if (!text) return;
    sendBtn.disabled = true;
    try {
      await api(`/messages/${rootMsgId}/reply`, "POST", { body: text });
      textarea.value = "";
      textarea.style.height = "auto";
      const bubble = document.createElement("div");
      bubble.className = "inbox-bubble inbox-bubble-you";
      bubble.innerHTML = `
        <p class="inbox-bubble-body">${escapeHtml(text).replace(/\n/g, "<br>")}</p>
        <div class="inbox-bubble-meta">
          <span class="inbox-bubble-who">You</span>
          <span class="inbox-bubble-time">just now</span>
        </div>`;
      threadBubbles.appendChild(bubble);
      threadBubbles.scrollTop = threadBubbles.scrollHeight;
    } catch (e) {
      await showAlert("Failed to send: " + e.message);
    }
    sendBtn.disabled = false;
  };

  sendBtn.addEventListener("click", doSend);
  textarea.addEventListener("keydown", e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) doSend(); });

  // Scroll to bottom
  threadBubbles.scrollTop = threadBubbles.scrollHeight;
}

/* ============================================================
   My Judgements History
   ============================================================ */

let _histJudgements = [];

function initHistory() {
  $("#history-btn")?.addEventListener("click", openHistory);
  $("#history-close-btn")?.addEventListener("click", closeHistory);
  onBackdropClick($("#history-modal"), closeHistory);
  $("#hist-detail-close-btn")?.addEventListener("click", closeHistDetail);
  $("#hist-detail-back-btn")?.addEventListener("click", closeHistDetail);
  onBackdropClick($("#hist-detail-modal"), closeHistDetail);
}

async function openHistory() {
  const modal = $("#history-modal");
  if (!modal) return;
  modal.classList.remove("hidden");
  document.body.style.overflow = "hidden";
  const body = $("#history-body");
  body.innerHTML = `<p class="faq-loading">Loading…</p>`;
  try {
    const resp = await api("/my-judgements");
    _histJudgements = resp.judgements || [];
    renderHistory();
  } catch (e) {
    body.innerHTML = `<p class="faq-error">Could not load history (${escapeHtml(e.message)}).</p>`;
  }
}

function closeHistory() {
  $("#history-modal")?.classList.add("hidden");
  document.body.style.overflow = "";
}

function _histCheckChip(value, label) {
  if (value === NO_OUTCOME) return `<span class="hist-check unsure" title="${label}: not needed, wrong paper">–</span>`;
  if (!value) return `<span class="hist-check unsure" title="${label}">?</span>`;
  return value === "correct"
    ? `<span class="hist-check correct" title="${label}">✓</span>`
    : `<span class="hist-check incorrect" title="${label}">✗</span>`;
}

// Maps a record's validation_status → label, colour class and a plain-language
// explanation for the validator's own "My Judgements" view. Covers every lifecycle
// stage the validator can land in. `help` is the badge tooltip and the legend text,
// and says what the consensus engine actually does (consensus_engine.py).
const _HIST_STATUS = {
  unvalidated: {
    text: "Waiting for the second validator", short: "Waiting for the second validator",
    cls: "hd-status-pending",
    help: "You've submitted. Every entry is checked by two validators independently; "
      + "we're waiting for the second one.",
  },
  // Agreed entries and the ones an admin has to settle wait for the same thing,
  // an admin, so validators see one status for both.
  consensus_reached: {
    text: "Awaiting admin approval", short: "Awaiting admin approval", cls: "hd-status-validated",
    // Not "both judgements are in": an admin assignment, or an extractor change
    // after one judgement, sends an entry here with a single judgement.
    help: "Judging is done, and an admin checks the entry before it is final. If the "
      + "validators disagreed, one answered “Can't tell”, or a quote needs checking, the "
      + "admin decides. This is routine and doesn't mean you did something wrong.",
  },
  validated: {
    text: "Approved", short: "Approved", cls: "hd-status-approved",
    help: "Final. Approved by an admin, or automatically when both validators and the AI "
      + "check agree and the validators are Trusted, Senior or experienced.",
  },
  rejected: {
    text: "Not added to FLoRA", short: "Not added to FLoRA", cls: "hd-status-rejected",
    help: "This entry won't be added to FLoRA: it does not meet FLoRA inclusion criteria, "
      + "or it duplicates an entry that is already in FLoRA.",
  },
};
_HIST_STATUS.validation_inprogress = _HIST_STATUS.unvalidated;
_HIST_STATUS.need_review = _HIST_STATUS.consensus_reached;
// The lifecycle order the legend lists them in.
const _HIST_STATUS_ORDER = ["unvalidated", "consensus_reached", "validated", "rejected"];

function _histStatusBadge(status, { compact = false } = {}) {
  const s = _HIST_STATUS[status] || _HIST_STATUS.validation_inprogress;
  const label = compact ? s.short : s.text;
  return `<span class="hd-status-badge${compact ? " hist-status-compact" : ""} ${s.cls}"`
    + ` title="${escapeHtml(s.help)}">${label}</span>`;
}

// Every status the validator can see, what it means, in lifecycle order. Collapsed
// by default so it does not push the list down; tooltips give the same text.
function _histStatusLegend() {
  const rows = _HIST_STATUS_ORDER.map(key => {
    const s = _HIST_STATUS[key];
    return `<dt><span class="hd-status-badge hist-status-compact ${s.cls}">${s.short}</span></dt>`
      + `<dd>${escapeHtml(s.help)}</dd>`;
  }).join("");
  return `<details class="hist-legend">
    <summary>What do the statuses mean?</summary>
    <dl>${rows}</dl>
  </details>`;
}

function renderHistory() {
  const body = $("#history-body");
  if (!body) return;
  if (_histJudgements.length === 0) {
    body.innerHTML = `<p class="hist-empty">No completed judgements yet.</p>`;
    return;
  }
  // Sort newest first
  const sorted = [..._histJudgements].sort((a, b) => {
    if (!a.validated_at && !b.validated_at) return 0;
    if (!a.validated_at) return 1;
    if (!b.validated_at) return -1;
    return new Date(b.validated_at) - new Date(a.validated_at);
  });

  body.innerHTML = _histStatusLegend() + sorted.map((j, idx) => {
    const num   = sorted.length - idx;  // newest = highest number
    const title = escapeHtml(j.title_r || j.doi_r || "Unknown record");
    const year  = j.year_r ? ` (${fmtYear(j.year_r)})` : "";
    const date  = j.validated_at ? _fmtRelTime(new Date(j.validated_at)) : "";
    const pts   = j.points != null ? `+${j.points} pts` : "";

    const chips = [
      _histCheckChip(j.type_check, "Study type"),
      _histCheckChip(j.original_check, "Original study"),
      _histCheckChip(j.outcome_check, "Outcome"),
    ].join("");

    const corrections = [];
    if (j.corrected_title_r || j.corrected_study_r) corrections.push(`Title correction: <em>${escapeHtml(j.corrected_title_r || j.corrected_study_r)}</em>`);
    if (j.corrected_type)    corrections.push(`Type → <em>${escapeHtml(j.corrected_type)}</em>`);
    if (j.corrected_outcome) corrections.push(`Outcome → <em>${escapeHtml(fmtOutcome(j.corrected_outcome))}</em>`);
    if (j.corrected_title_o || j.corrected_study_o) corrections.push(`Original title → <em>${escapeHtml(j.corrected_title_o || j.corrected_study_o)}</em>`);
    if (j.corrected_doi_o)   corrections.push(`Original DOI → <em>${escapeHtml(j.corrected_doi_o)}</em>`);
    const corrHtml = corrections.length
      ? `<div class="hist-corrections">${corrections.join(" · ")}</div>`
      : "";

    const flagHtml = j.flagged
      ? `<div class="hist-flag-bar">
           <span class="hist-flag-label">⚑ Flagged for review</span>
           ${j.flag_reason ? `<span class="hist-flag-reason">${escapeHtml(j.flag_reason)}</span>` : ""}
         </div>`
      : "";

    const msgHtml = j.msg_body
      ? `<div class="hist-msg ${j.msg_is_read === false ? "hist-msg-unread" : ""}">
           <span class="hist-msg-label">Message from team</span>
           <span class="hist-msg-body">${escapeHtml(j.msg_body)}</span>
         </div>`
      : "";

    return `
      <div class="hist-item ${j.flagged ? "hist-item-flagged" : ""}" role="button" tabindex="0"
           data-queue-id="${escapeHtml(j.queue_id)}" style="cursor:pointer">
        <div class="hist-item-top">
          <div class="hist-item-title">
            <span class="hist-item-num">#${num}</span>${title}${year}
          </div>
          <div class="hist-item-meta">
            ${j.validation_status ? _histStatusBadge(j.validation_status, { compact: true }) : ""}
            ${pts ? `<span class="hist-item-pts">${pts}</span>` : ""}
            ${date ? `<span class="hist-item-date">${date}</span>` : ""}
            <span class="hist-item-arrow">›</span>
          </div>
        </div>
        <div class="hist-chips">${chips}</div>
        ${corrHtml}
        ${flagHtml}
        ${msgHtml}
      </div>
    `;
  }).join("");

  body.querySelectorAll(".hist-item[data-queue-id]").forEach(el => {
    const open = () => openHistDetail(el.dataset.queueId);
    el.addEventListener("click", open);
    el.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") open(); });
  });
}

/* ============================================================
   My Judgements Detail
   ============================================================ */

const _histDetailCache = {};

async function openHistDetail(queueId) {
  const modal = $("#hist-detail-modal");
  if (!modal) return;
  const body = $("#hist-detail-body");
  body.innerHTML = `<p class="faq-loading">Loading…</p>`;
  modal.classList.remove("hidden");

  if (_histDetailCache[queueId]) {
    renderHistDetail(_histDetailCache[queueId]);
    return;
  }
  try {
    const data = await api(`/my-judgements/${queueId}`);
    _histDetailCache[queueId] = data;
    renderHistDetail(data);
  } catch (e) {
    body.innerHTML = `<p class="faq-error">Could not load record (${escapeHtml(e.message)}).</p>`;
  }
}

function closeHistDetail() {
  $("#hist-detail-modal")?.classList.add("hidden");
}

function _detailCheckRow(label, extracted, checkVal, corrected, unsure = false) {
  // "Can't tell" is stored as incorrect with nothing corrected; it is neither.
  const statusIcon = checkVal === "correct"
    ? `<span class="hd-chk hd-chk-ok">✓ Confirmed</span>`
    : unsure && !corrected
    ? `<span class="hd-chk hd-chk-na">? Couldn't tell</span>`
    : checkVal === "incorrect"
    ? `<span class="hd-chk hd-chk-fail">✗ Corrected</span>`
    : checkVal === NO_OUTCOME
    ? `<span class="hd-chk hd-chk-na">— Not needed: wrong paper</span>`
    : `<span class="hd-chk hd-chk-na">— Not checked</span>`;
  const extrHtml = extracted
    ? `<div class="hd-row-val"><span class="hd-row-tag">Extracted</span><span>${escapeHtml(String(extracted))}</span></div>`
    : "";
  const corrHtml = corrected && checkVal === "incorrect"
    ? `<div class="hd-row-val hd-row-val-corr"><span class="hd-row-tag">Your correction</span><span>${escapeHtml(corrected)}</span></div>`
    : "";
  return `
    <div class="hd-check-row">
      <div class="hd-check-head">
        <span class="hd-check-label">${label}</span>${statusIcon}
      </div>
      ${extrHtml}${corrHtml}
    </div>`;
}

function renderHistDetail(d) {
  const body = $("#hist-detail-body");
  if (!body) return;

  const doiLink = doi => doi
    ? `<a class="hd-doi-link" href="https://doi.org/${escapeHtml(doi)}" target="_blank" rel="noopener">${escapeHtml(doi)} ↗</a>`
    : `<span class="hd-na">—</span>`;

  const fmtDate = iso => iso
    ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })
    : "";

  const notVal = d.corrected_type === "not_validation";
  const typeCorrDisplay = d.corrected_type
    ? (notVal ? "Does not meet FLoRA inclusion criteria" : d.corrected_type)
    : null;

  const dateStr = d.validated_at ? fmtDate(d.validated_at) : "";

  // Use validated consensus values if available, else fall back to extracted.
  // doi_o alone gets a null-check instead of `||`: validated.doi_o is never SQL
  // NULL once a validated row exists (see docs/PROJECT.md "DOI-less originals"),
  // so d.val_doi_o == null unambiguously means "not validated yet" — a validated
  // '' (always-DOI-less, or an admin's deliberate correction of a wrong DOI)
  // must display as-is, not fall through to the raw (possibly wrong) d.doi_o.
  const rec = {
    study_r:  d.val_study_r  || d.study_r,
    title_r:  d.val_title_r  || d.title_r,
    doi_r:    d.val_doi_r    || d.doi_r,
    year_r:   d.val_year_r   || d.year_r,
    abstract_r: d.val_abstract_r || d.abstract_r,
    doi_o:    d.val_doi_o != null ? d.val_doi_o : d.doi_o,
    study_o:  d.val_study_o  || d.study_o,
    title_o:  d.val_title_o  || d.title_o,
    year_o:   d.val_year_o   || d.year_o,
    url_o:    d.val_url_o != null ? d.val_url_o : d.url_o,
    oa_work_id_o: d.val_oa_work_id_o || d.oa_work_id_o,
    type:     d.val_type     || d.extracted_type,
    outcome:  d.val_outcome  || d.extracted_outcome,
    outcome_quote: d.val_outcome_quote || d.outcome_quote,
    outcome_computation: d.val_outcome_computation ?? d.outcome_computation,
    computational_quote: d.val_computational_quote ?? d.outcome_computational_quote,
    computational_source: d.val_computational_source ?? d.out_quote_computational_source,
    outcome_robustness: d.val_outcome_robustness ?? d.outcome_robustness,
    robustness_quote: d.val_robustness_quote ?? d.outcome_robustness_quote,
    robustness_source: d.val_robustness_source ?? d.out_quote_robust_source,
  };

  const _historyAxisCard = (label, value, quote, source, verdict = "") => `
    <div class="hd-axis-card">
      <div class="hd-axis-head"><span>${escapeHtml(label)}</span>${verdict}</div>
      <span class="hd-val-pill">${escapeHtml(fmtOutcome(value) || "Not coded")}</span>
      ${quote ? `<p class="hd-axis-quote">“${escapeHtml(quote)}”</p>` : `<p class="hd-axis-empty">No quote</p>`}
      ${source ? `<span class="hd-axis-source">${escapeHtml(fmtOutcome(source))}</span>` : ""}
    </div>`;
  const savedAxesHtml = rec.type === "reproduction" ? `
    <div class="hd-axis-grid">
      ${_historyAxisCard("Computation", rec.outcome_computation, rec.computational_quote, rec.computational_source)}
      ${_historyAxisCard("Robustness", rec.outcome_robustness, rec.robustness_quote, rec.robustness_source)}
    </div>` : "";

  // ---- LEFT COLUMN: saved record ----
  // Prefer the record's real lifecycle status (covers under-review / rejected);
  // fall back to the validated-table flags only if status is missing.
  const statusBadge = _histStatusBadge(
    d.validation_status
      || (d.has_validated ? (d.val_admin_approved ? "validated" : "consensus_reached") : "unvalidated")
  );

  const abstractHtml = rec.abstract_r
    ? `<div class="hd-lsection">
         <div class="hd-section-label">Abstract</div>
         <p class="hd-abstract-text">${escapeHtml(rec.abstract_r)}</p>
       </div>`
    : "";

  const classificationHtml = (rec.type || rec.outcome)
    ? `<div class="hd-lsection">
         <div class="hd-section-label">Classification</div>
         ${rec.type    ? `<div class="hd-field"><span class="hd-field-label">Type</span><span class="hd-val-pill">${escapeHtml(rec.type)}</span></div>` : ""}
          ${rec.outcome ? `<div class="hd-field"><span class="hd-field-label">Outcome</span><span class="hd-val-pill hd-val-pill-${escapeHtml(rec.outcome)}">${escapeHtml(fmtOutcome(rec.outcome))}</span></div>` : ""}
          ${rec.outcome_quote ? `<div class="hd-field hd-field-block"><span class="hd-field-label">Quote</span><span class="hd-field-quote">${escapeHtml(rec.outcome_quote)}</span></div>` : ""}
          ${savedAxesHtml}
        </div>`
    : "";

  const originalIdentifierHtml = (() => {
    if (rec.doi_o) return doiLink(rec.doi_o);

    // If a previously populated DOI was corrected away, its derived URL and
    // OpenAlex id may still point to that rejected DOI. Do not present either as
    // the replacement identity. This fallback is only safe for records that
    // arrived from the extractor without a DOI in the first place.
    if (d.doi_o) {
      return `<span class="hd-na">DOI removed — no verified replacement link</span>`;
    }

    const fallback = rec.url_o || (rec.oa_work_id_o
      ? `https://openalex.org/${rec.oa_work_id_o}`
      : null);
    return fallback
      ? `<a class="hd-doi-link" href="${escapeHtml(fallback)}" target="_blank" rel="noopener">OpenAlex ↗</a> <span class="hd-na">no registered DOI</span>`
      : `<span class="hd-na">No registered DOI or OpenAlex link</span>`;
  })();

  const origHtml = (rec.title_o || rec.study_o || rec.doi_o || rec.year_o || rec.url_o || rec.oa_work_id_o)
    ? `<div class="hd-lsection">
         <div class="hd-section-label">Original study</div>
         ${rec.title_o ? `<div class="hd-field"><span class="hd-field-label">Title</span><span>${escapeHtml(rec.title_o)}</span></div>` : ""}
         ${rec.study_o ? `<div class="hd-field"><span class="hd-field-label">Study number(s)</span><span>${escapeHtml(rec.study_o)}</span></div>` : ""}
         <div class="hd-field"><span class="hd-field-label">Identifier</span>${originalIdentifierHtml}</div>
         ${rec.year_o  ? `<div class="hd-field"><span class="hd-field-label">Year</span><span>${fmtYear(rec.year_o)}</span></div>` : ""}
       </div>`
    : "";

  // ---- RIGHT COLUMN: this validator's judgement ----
  const titleCorrHtml = (d.corrected_title_r || d.corrected_study_r)
    ? `<div class="hd-check-row">
         <div class="hd-check-head"><span class="hd-check-label">Title fix</span><span class="hd-chk hd-chk-edit">✎ Corrected</span></div>
         <div class="hd-row-val"><span class="hd-row-tag">Was</span><span>${escapeHtml(d.title_r || "—")}</span></div>
         <div class="hd-row-val hd-row-val-corr"><span class="hd-row-tag">Corrected to</span><span>${escapeHtml(d.corrected_title_r || d.corrected_study_r)}</span></div>
       </div>`
    : "";

  const quoteHtml = (d.outcome_quote || d.corrected_outcome_quote)
    ? `<div class="hd-check-row">
         <div class="hd-check-head">
           <span class="hd-check-label">Outcome quote</span>
           ${d.corrected_outcome_quote ? `<span class="hd-chk hd-chk-edit">✎ Edited</span>` : ""}
         </div>
         ${d.outcome_quote ? `<div class="hd-row-val"><span class="hd-row-tag">Extracted</span><span>${escapeHtml(d.outcome_quote)}</span></div>` : ""}
         ${d.corrected_outcome_quote ? `<div class="hd-row-val hd-row-val-corr"><span class="hd-row-tag">Your edit</span><span>${escapeHtml(d.corrected_outcome_quote)}</span></div>` : ""}
         ${d.corrected_outcome_quote && d.corrected_out_quote_source ? `<span class="hd-axis-source">${escapeHtml(_quoteSourceLabel(d.corrected_out_quote_source))}</span>` : ""}
       </div>`
    : "";

  const judgementType = d.corrected_type || d.extracted_type;
  const axisChecks = d.additional_checks?.reproduction_axis_checks || {};
  const unsureAxes = d.additional_checks?.unsure_reproduction_axes || [];
  const _axisVerdict = (key, selected, extracted) => {
    const action = axisChecks[key] || (unsureAxes.includes(key)
      ? "unsure" : selected === extracted ? "correct" : "wrong");
    return action === "correct"
      ? `<span class="hd-chk hd-chk-ok">✓ Looks right</span>`
      : action === "unsure"
      ? `<span class="hd-chk hd-chk-warn">? Couldn't tell</span>`
      : `<span class="hd-chk hd-chk-bad">✕ Mischaracterised</span>`;
  };
  const judgementAxesHtml = judgementType === "reproduction" ? `
    <div class="hd-check-row hd-repro-judgement">
      <div class="hd-check-head"><span class="hd-check-label">Reproduction axes</span></div>
      <div class="hd-axis-grid">
        ${_historyAxisCard(
          "Computation",
          d.corrected_outcome_computation || d.outcome_computation,
          d.corrected_computational_quote || d.outcome_computational_quote,
          d.corrected_computational_source || d.out_quote_computational_source,
          _axisVerdict("computation", d.corrected_outcome_computation, d.outcome_computation),
        )}
        ${_historyAxisCard(
          "Robustness",
          d.corrected_outcome_robustness || d.outcome_robustness,
          d.corrected_robustness_quote || d.outcome_robustness_quote,
          d.corrected_robustness_source || d.out_quote_robust_source,
          _axisVerdict("robustness", d.corrected_outcome_robustness, d.outcome_robustness),
        )}
      </div>
    </div>` : "";

  const notesHtml = d.validator_notes
    ? `<div class="hd-notes-block">
         <div class="hd-section-label">Your notes</div>
         <p class="hd-notes-text">${escapeHtml(d.validator_notes)}</p>
       </div>`
    : "";

  // Combined flag + thread section
  const thread = d.messages || [];
  const rootMsg = thread.find(m => m.direction === "outbound");
  const rootMsgId = rootMsg ? rootMsg.id : null;

  const bubbles = thread.map(m => {
    const isTeam = m.direction === "outbound";
    const time = _fmtRelTime(new Date(m.sent_at));
    // Strip boilerplate preamble from admin messages — only show the reason text
    let body = m.body;
    if (isTeam) {
      const reasonIdx = body.indexOf("Reason:");
      if (reasonIdx !== -1) body = body.slice(reasonIdx + "Reason:".length).trim();
    }
    return `<div class="hd-bubble ${isTeam ? "hd-bubble-team" : "hd-bubble-you"}">
      <p class="hd-bubble-body">${escapeHtml(body)}</p>
      <div class="hd-bubble-meta">
        <span class="hd-bubble-who">${isTeam ? "Review team" : "You"}</span>
        <span class="hd-bubble-time">${time}</span>
      </div>
    </div>`;
  }).join("");

  const msgHtml = (d.flagged || thread.length || rootMsgId)
    ? `<div class="hd-chat-section">
         <div class="hd-chat-header">
           <span class="hd-flag-icon">⚑</span>
           <span class="hd-flag-title">Flagged for review</span>
         </div>
         <div class="hd-chat-thread" id="hd-chat-thread">
           ${thread.length ? bubbles : '<p class="hd-chat-empty">No messages yet.</p>'}
         </div>
         ${rootMsgId ? `<div class="hd-chat-input-row" data-parent-id="${rootMsgId}">
           <textarea class="hd-reply-input" placeholder="Write a reply…" rows="1"></textarea>
           <button class="hd-reply-btn btn-primary">Send</button>
         </div>` : ""}
       </div>`
    : "";

  body.innerHTML = `
    <div class="hd-top-bar">
      <div class="hd-top-meta">
        ${rec.doi_r ? `<span>${doiLink(rec.doi_r)}</span>` : ""}
        ${rec.year_r ? `<span class="hd-record-year">${fmtYear(rec.year_r)}</span>` : ""}
        ${dateStr ? `<span class="hd-record-date">Judged ${dateStr}</span>` : ""}
        ${statusBadge}
      </div>
      <span class="hd-pts-badge">+${d.points ?? 0} pts</span>
    </div>

    <div class="hd-cols">
      <div class="hd-col-left">
        <div class="hd-col-label">${d.has_validated ? "Saved record" : "Record"}</div>
        <h3 class="hd-record-title">${escapeHtml(rec.title_r || rec.doi_r || "Unknown record")}</h3>
        ${rec.study_r ? `<div class="hd-record-year">Replication study number(s): ${escapeHtml(rec.study_r)}</div>` : ""}
        ${classificationHtml}
        ${abstractHtml}
        ${origHtml}
      </div>

      <div class="hd-col-right">
        <div class="hd-col-label">Your judgement</div>
        ${titleCorrHtml}
        ${_detailCheckRow("Study type", d.extracted_type, d.type_check, typeCorrDisplay)}
        ${_detailCheckRow("Original study", d.title_o || d.doi_o || null, d.original_check, d.corrected_title_o || d.corrected_study_o || d.corrected_doi_o, !!d.additional_checks?.was_unsure_original)}
        ${_detailCheckRow("Outcome", d.additional_checks?.shown_outcome || d.extracted_outcome, d.outcome_check, d.corrected_outcome,
            ((d.type_check === "incorrect" && d.corrected_type) || d.extracted_type) === "replication"
              && !!d.additional_checks?.was_unsure_outcome)}
        ${judgementAxesHtml}
        ${quoteHtml}
        ${notesHtml}
        ${msgHtml}
      </div>
    </div>
  `;

  $("#hist-detail-title").textContent = (rec.title_r || rec.doi_r || "Judgement Detail").substring(0, 70);

  // Wire reply button
  const replyWrap = body.querySelector(".hd-chat-input-row");
  if (replyWrap) {
    const parentId = +replyWrap.dataset.parentId;
    const textarea = replyWrap.querySelector(".hd-reply-input");
    const btn      = replyWrap.querySelector(".hd-reply-btn");
    const chatThread = body.querySelector("#hd-chat-thread");

    // Auto-grow textarea
    textarea.addEventListener("input", () => {
      textarea.style.height = "auto";
      textarea.style.height = textarea.scrollHeight + "px";
    });

    btn.addEventListener("click", async () => {
      const text = textarea.value.trim();
      if (!text) return;
      btn.disabled = true;
      try {
        await api(`/messages/${parentId}/reply`, "POST", { body: text });
        textarea.value = "";
        textarea.style.height = "auto";
        // Remove "no messages yet" placeholder if present
        const empty = chatThread?.querySelector(".hd-chat-empty");
        if (empty) empty.remove();
        // Append bubble immediately
        if (chatThread) {
          const bubble = document.createElement("div");
          bubble.className = "hd-bubble hd-bubble-you";
          bubble.innerHTML = `
            <p class="hd-bubble-body">${escapeHtml(text)}</p>
            <div class="hd-bubble-meta">
              <span class="hd-bubble-who">You</span>
              <span class="hd-bubble-time">just now</span>
            </div>`;
          chatThread.appendChild(bubble);
          chatThread.scrollTop = chatThread.scrollHeight;
        }
        delete _histDetailCache[d.queue_id];
      } catch (e) {
        await showAlert("Could not send: " + e.message);
      }
      btn.disabled = false;
    });
    textarea.addEventListener("keydown", e => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) btn.click();
    });
    // Scroll thread to bottom on load
    if (chatThread) chatThread.scrollTop = chatThread.scrollHeight;
  }
}

/* ============================================================
   Maintenance banner system
   - Handles three layers of messages (priority high→low):
       1. Admin broadcast  – set from admin panel, polled every 60s
       2. Time-based active  – 02:00–03:00 UTC, non-dismissible
       3. Time-based warning – 01:40–01:59 UTC, dismissible
       4. Login reminder – shown for 30s after login, dismissible
   ============================================================ */

const _MAINT_WARN_MSG   = "Maintenance starts at 02:00 UTC, in under 20 minutes. Save your work; the app is back after 03:00 UTC.";
const _MAINT_ACTIVE_MSG = "Nightly maintenance is underway. Save your work and come back after 03:00 UTC.";
const _MAINT_LOGIN_MSG  = "Nightly maintenance runs 02:00–03:00 UTC; the app may be briefly unavailable.";

const _bann = {
  phase:          "normal",   // "normal" | "warning" | "active"
  adminMsg:       null,       // string from /api/banner poll, or null
  _loginNotif:    false,      // true for 30s after enterGame
  _dismissed:     new Set(),  // "warning" | "loginNotif" | "admin"
  _loginTimer:    null,
  _watchInterval: null,
  _pollInterval:  null,
};

function _getUTCHourMin() {
  const now = new Date();
  return { h: now.getUTCHours(), m: now.getUTCMinutes() };
}

function _getTimePhase() {
  const {h, m} = _getUTCHourMin();
  if (h === 2)              return "active";   // 02:00–02:59 UTC
  if (h === 1 && m >= 40)   return "warning";  // 01:40–01:59 UTC
  return "normal";
}

function _showMaintBanner(text, type, dismissible) {
  const el      = $("#maint-banner");
  const icons   = { info: "◆", warning: "▲", active: "▲", admin: "▲" };
  $("#maint-banner-icon").textContent   = icons[type] || "⚠️";
  $("#maint-banner-text").textContent   = text;
  $("#maint-banner-close").style.display = dismissible ? "" : "none";
  el.className = `maint-banner maint-banner-${type}`;
  document.body.classList.add("has-maint-banner");
}

function _hideMaintBanner() {
  $("#maint-banner").className = "maint-banner hidden";
  document.body.classList.remove("has-maint-banner");
}

function _updateMaintBanner() {
  const {phase, adminMsg, _loginNotif, _dismissed} = _bann;

  if (adminMsg && !_dismissed.has("admin")) {
    _showMaintBanner(adminMsg, "admin", true);
    return;
  }
  if (phase === "active" && !_dismissed.has("active")) {
    _showMaintBanner(_MAINT_ACTIVE_MSG, "active", true);
    return;
  }
  if (phase === "warning" && !_dismissed.has("warning")) {
    _showMaintBanner(_MAINT_WARN_MSG, "warning", true);
    return;
  }
  if (_loginNotif && !_dismissed.has("loginNotif")) {
    _showMaintBanner(_MAINT_LOGIN_MSG, "info", true);
    return;
  }
  _hideMaintBanner();
}

async function _pollAdminBanner() {
  try {
    const data = await (await fetch("/api/banner")).json();
    const prev = _bann.adminMsg;
    _bann.adminMsg = (data.active && data.message) ? data.message : null;
    if (_bann.adminMsg !== prev) _bann._dismissed.delete("admin");
    // If an admin banner is active, suppress the login notif so the
    // validator only ever sees one banner.
    if (_bann.adminMsg) {
      _bann._loginNotif = false;
      clearTimeout(_bann._loginTimer);
    }
    _updateMaintBanner();
  } catch (_) {}  // silent — network may be down during maintenance
}

function startMaintenanceSystem() {
  // 30-second login reminder
  _bann._loginNotif = true;
  _bann._loginTimer = setTimeout(() => {
    _bann._loginNotif = false;
    _updateMaintBanner();
  }, 30_000);

  // Initial state
  _bann.phase = _getTimePhase();
  _updateMaintBanner();

  // Check time every 30 seconds
  _bann._watchInterval = setInterval(() => {
    const newPhase = _getTimePhase();
    if (newPhase !== _bann.phase) {
      if (newPhase === "active") _bann._dismissed.delete("warning");
      if (newPhase === "normal") {
        _bann._dismissed.delete("warning");
        _bann._dismissed.delete("loginNotif");
      }
      _bann.phase = newPhase;
    }
    _updateMaintBanner();
  }, 30_000);

  // Poll the admin banner every 5 minutes: it changes a few times a year, and
  // every open tab asks. Cleared first so a second sign-in cannot stack a timer.
  _pollAdminBanner();
  clearInterval(_bann._pollInterval);
  _bann._pollInterval = setInterval(() => {
    if (_pageHidden()) { _missedWhileHidden.add("banner"); return; }
    _pollAdminBanner();
  }, 5 * 60_000);
}

// Catch up when a tab comes back into view, instead of polling while hidden:
// one request for each poller that skipped a tick, none for a quick glance away
// that no tick fell into.
document.addEventListener("visibilitychange", () => {
  if (_pageHidden()) return;
  if (_missedWhileHidden.delete("assignments") && state.coder) refreshAssignments();
  if (_missedWhileHidden.delete("messages")) pollMessages();
  if (_missedWhileHidden.delete("banner")) _pollAdminBanner();
});

$("#maint-banner-close").onclick = () => {
  const {phase, adminMsg, _dismissed} = _bann;
  if (adminMsg && !_dismissed.has("admin")) {
    _dismissed.add("admin");
  } else if (phase === "warning" && !_dismissed.has("warning")) {
    _dismissed.add("warning");
  } else if (phase === "active" && !_dismissed.has("active")) {
    _dismissed.add("active");
  }
  _bann._loginNotif = false;
  clearTimeout(_bann._loginTimer);
  _updateMaintBanner();
};


$("#mode-toggle").onclick = async () => {
  state.mode = state.mode === "normal" ? "hard" : "normal";
  $("#mode-toggle").textContent = state.mode === "hard" ? "Hard mode" : "Normal mode";
  $("#mode-toggle").classList.toggle("active", state.mode === "hard");
  // As Exit does: what loads next is not the assigned record, and /assignment-judge refuses it.
  state.assignment = null;
  $("#assignment-banner").classList.add("hidden");
  _pairBuffer = [];   // buffered (normal-mode) pairs are short-locked; let them lapse
  await loadNextPair();
  await refreshStats();
};

$("#pending-saves-btn")?.addEventListener("click", openPendingSubmissions);
$("#pending-submissions-close")?.addEventListener("click", closePendingSubmissions);
onBackdropClick($("#pending-submissions-modal"), closePendingSubmissions);

/* ---------- Split-layout toggle ---------- */
let splitLayout = localStorage.getItem("flora.splitLayout") !== "0"; // default on

function applySplitLayout() {
  const cards = [$("#pair-card"), $("#onb-card")].filter(Boolean);
  cards.forEach(c => c.classList.toggle("split-layout", splitLayout && !c.classList.contains("paper-review")));
}

// Apply on startup
applySplitLayout();

// Leaderboard hidden by default
document.body.classList.add("sidebar-collapsed");

$("#sidebar-toggle").onclick = () => {
  document.body.classList.toggle("sidebar-collapsed");
  const collapsed = document.body.classList.contains("sidebar-collapsed");
  $("#sidebar-toggle").textContent = collapsed ? "Leaderboard ▸" : "Leaderboard ◂";
};
$("#sidebar-close").onclick = () => {
  document.body.classList.add("sidebar-collapsed");
  $("#sidebar-toggle").textContent = "Leaderboard ▸";
};

async function refreshAll() {
  await Promise.all([refreshStats(), refreshLeaderboard(), loadNextPair()]);
}

async function refreshStats() {
  const s = await api("/stats");
  $("#stat-points").textContent = s.points;
  $("#stat-rank").textContent = "#" + s.rank;
}

async function refreshLeaderboard() {
  const lb = await api("/leaderboard");
  const list = $("#leaderboard-list");
  list.innerHTML = "";
  if (!lb.length || lb.every((e) => e.points === 0)) {
    list.innerHTML = '<li style="opacity:0.5;font-style:italic">No scores yet</li>';
    return;
  }
  lb.filter((e) => e.points > 0).slice(0, 10).forEach((entry) => {
    const li = document.createElement("li");
    if (entry.name === state.coder.handle) li.classList.add("me");
    li.innerHTML = `<span class="lb-name">${escapeHtml(entry.name)}</span>
      <span class="lb-pts">${entry.points} · ${entry.pairs}p</span>`;
    list.appendChild(li);
  });
}

/* ---------- Draft save/restore (Option B — persists text fields across reloads) ---------- */
const _DRAFT_KEY = (pair_id) => `flora.draft.${pair_id}`;
let _draftInterval = null;

function _draftReviewBaseline(pair) {
  return {
    type: String(pair.type || "").toLowerCase(),
    outcome: _canonicalOutcome(pair.outcome),
    outcome_computation: pair.outcome_computation || null,
    outcome_robustness: pair.outcome_robustness || null,
  };
}

function _prepareDraft(draft, pair) {
  const current = _draftReviewBaseline(pair);
  const judgement = draft || blankJudgement();
  const previous = draft?.shown_record;
  const changed = !!draft && Object.keys(current).some(key =>
    !previous || previous[key] !== current[key]);
  if (changed) {
    // Old drafts have no reliable baseline. A refreshed import can also change
    // a genuine correction into the new extracted value. Require a fresh review
    // instead of relabelling either case as agreement with the refreshed record.
    if (!previous || previous.type !== current.type) judgement.type = null;
    judgement.outcome = null;
    judgement.corrected_outcome = null;
    judgement.outcome_quote_fix = false;
    judgement.repro_computation = null;
    judgement.repro_robustness = null;
    judgement.repro_computation_check = null;
    judgement.repro_robustness_check = null;
    showToast("Draft text restored. Check the type and outcome again before submitting.");
  }
  judgement.shown_record = current;
  return judgement;
}

function _startDraftSave(pair_id) {
  clearInterval(_draftInterval);
  _draftInterval = setInterval(() => {
    if (state.currentPair?.pair_id === pair_id) {
      localStorage.setItem(_DRAFT_KEY(pair_id), JSON.stringify(state.judgement));
    }
  }, 10_000);
}

function _clearDraft(pair_id) {
  clearInterval(_draftInterval);
  _draftInterval = null;
  if (pair_id) localStorage.removeItem(_DRAFT_KEY(pair_id));
}

function _restoreDraftInputs(card, draft) {
  if (!draft) return;
  // Pre-fill text corrections (the gate selections are restored by _replayGates).
  const comment = card.querySelector(".comment");
  if (comment && draft.comment) comment.value = draft.comment;

  const doiInput   = card.querySelector("#corrected-doi-input");
  const studyInput = card.querySelector("#corrected-study-input");
  if (doiInput   && draft.corrected_doi_o)   doiInput.value   = draft.corrected_doi_o;
  if (studyInput && draft.corrected_study_o) studyInput.value = draft.corrected_study_o;

  // Suggested other originals. The panel is already in the card (hidden until
  // Gate II is answered, which _replayGates does next), so order does not matter.
  const xoBox = card.querySelector("#xo-has-more");
  if (xoBox && draft.has_extra_originals &&
      Array.isArray(draft.extra_originals) && draft.extra_originals.length) {
    xoBox.checked = true;
    card.querySelector("#xo-body")?.classList.remove("hidden");
    _renderExtraOriginalsList(card);
  }

  const urlBtn = card.querySelector("#suggest-url-r-btn");
  if (urlBtn && draft.corrected_url_r) urlBtn.textContent = "suggest link (✓ edited)";

  const pubBtn = card.querySelector("#doi-r-published-btn");
  if (pubBtn && draft.doi_r_published) pubBtn.textContent = "published DOI (✓ added)";

  // The replication outcome quote: show the saved edit rather than the extracted
  // text it replaces, so what the validator sees is what will be submitted.
  if (draft.edited_outcome_quote) {
    const quoteText = card.querySelector("#outcome-quote-text");
    if (quoteText) {
      quoteText.textContent = `"${draft.edited_outcome_quote}"`;
      quoteText.classList.remove("hidden");
    }
    card.querySelector("#outcome-quote-empty")?.classList.add("hidden");
    const editQuoteBtn = card.querySelector("#edit-quote-btn");
    if (editQuoteBtn) editQuoteBtn.textContent = "edit quote (✓ edited)";
  }
  // And where it is from: the draft keeps edited_out_quote_source with the rest.
  card.querySelector("#outcome-quote-source")?.dispatchEvent(new CustomEvent("quote-source:draw"));

  // Restore evidence even when changed record values require new gate answers.
  for (const [key, qField] of [
    ["comp", "edited_computational_quote"],
    ["robust", "edited_robustness_quote"],
  ]) {
    if (draft[qField]) {
      const display = card.querySelector(`#repro-quote-${key}`);
      const edit = card.querySelector(`#repro-quote-edit-${key}`);
      const btn = card.querySelector(`[data-repro-quote-edit="${key}"]`);
      if (edit) edit.value = draft[qField];
      if (display) { display.textContent = `"${draft[qField]}"`; display.classList.remove("hidden"); }
      if (btn) btn.textContent = "edit quote (✓ edited)";
    }
    // And where it is from, as for the replication quote above.
    card.querySelector(`#repro-quote-source-${key}`)?.dispatchEvent(new CustomEvent("quote-source:draw"));
  }

  // Restore the hard-mode "can't access" checkbox so state and UI stay in sync.
  const noAccessCb = card.querySelector("#no-access-cb");
  if (noAccessCb && draft.no_access) {
    noAccessCb.checked = true;
    card.querySelector("#gate-3")?.classList.add("no-access-on");
    const sb = card.querySelector("#submit-btn");
    if (sb) sb.textContent = "Report — can't access";
    updateSubmitState(card.querySelector(".pair-body"));
  }
}

// Replay the saved gate answers on resume so the form shows exactly where the
// validator left off — gates revealed, choices highlighted, Submit reflecting
// real readiness. Without this the card renders blank with Submit disabled even
// though state.judgement is fully restored, and a partial re-click could submit
// stale draft values. Answers are pushed back through onChoice so the reveal
// logic isn't duplicated.
function _replayGates(card, draft) {
  if (!draft || draft.no_access) return;
  // IMPORTANT: state.judgement IS this same draft object, and onChoice resets
  // outcome/repro fields when the type is (re)clicked — which would erase the very
  // answers we're about to replay. Snapshot them first, then drive from the copy.
  const a = {
    type: draft.type, original: draft.original, outcome: draft.outcome,
    corrected_outcome: draft.corrected_outcome,
    outcome_quote_fix: draft.outcome_quote_fix,
    corrected_doi_o: draft.corrected_doi_o, corrected_study_o: draft.corrected_study_o,
    repro_computation: draft.repro_computation, repro_robustness: draft.repro_robustness,
    repro_computation_check: draft.repro_computation_check,
    repro_robustness_check: draft.repro_robustness_check,
  };
  const body = card.querySelector(".pair-body");
  const click = (sel) => { const b = card.querySelector(sel); if (b) onChoice(b); return b; };

  // 1. Type
  if (!a.type) return;
  click(`[data-type="${a.type}"]`);
  if (a.type === "not_validation") { updateSubmitState(body); return; }

  // 2. Original
  if (!a.original) { updateSubmitState(body); return; }
  click(`[data-original="${a.original}"]`);

  // "Wrong paper" keeps gate-3 hidden until the suggestion is saved/skipped. If
  // the draft got past that (a suggestion was drafted, or any outcome was picked),
  // reflect that resolved state and reveal gate-3.
  if (a.original === "wrong") {
    const hasSuggestion  = a.corrected_doi_o || a.corrected_study_o;
    const reachedOutcome = !_wrongPaperHasNoOutcome(body) && (a.outcome || a.corrected_outcome ||
                           a.repro_computation || a.repro_robustness);
    if (hasSuggestion || reachedOutcome) {
      const oc = card.querySelector("#original-correction");
      if (hasSuggestion) {
        oc?.querySelector("#oc-form")?.classList.add("hidden");
        oc?.querySelector("#oc-saved-confirm")?.classList.remove("hidden");
      }
      card.querySelector("#gate-3")?.classList.remove("hidden");
    }
  }

  // 3. Outcome — reproduction has two axes; replication is one pick (+ correction
  //    when "Mischaracterised").
  if (a.type === "reproduction") {
    for (const [key, field, checkField, extracted] of [
      ["comp", "repro_computation", "repro_computation_check", state.currentPair?.outcome_computation],
      ["robust", "repro_robustness", "repro_robustness_check", state.currentPair?.outcome_robustness],
    ]) {
      const value = a[field];
      const inferred = value && value === extracted ? "correct"
        : value === "cannot_be_determined" ? "unsure"
        : value ? "wrong" : null;
      const check = a[checkField] || inferred;
      if (!check) continue;
      click(`[data-repro-axis="${key}"][data-repro-action="${check}"]`);
      if (check === "wrong" && value) {
        const attr = key === "comp" ? "data-repro-comp" : "data-repro-robust";
        click(`[${attr}="${value}"]`);
      }
    }
  } else if (a.outcome) {
    // Only a draft with the same recorded baseline may normalize a same-value
    // correction into a quote edit. Stale/unknown baselines were reset above.
    const reclassified = (state.currentPair?.type || "").toLowerCase() === "reproduction";
    const sameAsExtracted = a.outcome === "wrong" && !reclassified &&
      !!a.corrected_outcome &&
      _canonicalOutcome(a.corrected_outcome) === _canonicalOutcome(state.currentPair?.outcome);
    if ((a.outcome === "correct" && a.outcome_quote_fix) || sameAsExtracted) {
      click("[data-quote-fix]");
    } else {
      click(`[data-outcome="${a.outcome}"]`);
      if (a.outcome === "wrong" && a.corrected_outcome) {
        click(`[data-correct-outcome="${a.corrected_outcome}"]`);
      }
    }
  }
  updateSubmitState(body);
}

/* ===================================================================
   Prefetch buffer + optimistic background submission (normal mode)
   - Buffer up to BUFFER_TARGET pairs so the next pair shows instantly.
   - Only the active pair is "started" (5-day lock); buffered pairs hold a
     short lock so they don't starve the pool.
   - Submits go to a persistent queue, sent in the background with retry.
     Points are shown deferred-but-accurate (when the server confirms).
   =================================================================== */
const BUFFER_TARGET = 3;
const SUBMIT_MAX_ATTEMPTS = 8;
let _pairBuffer = [];
let _bufferFilling = false;

// Buffering + optimistic submit for the live backend (normal AND hard mode —
// both use the same gate layout, just different record pools).
const _bufferEligible = () => API_MODE !== "static";
const _sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function _fillBuffer() {
  if (!_bufferEligible() || _bufferFilling || _pairBuffer.length >= BUFFER_TARGET) return;
  _bufferFilling = true;
  try {
    const need = BUFFER_TARGET - _pairBuffer.length, mode = state.mode;
    const resp = await api(`/next-pairs?count=${need}&buffered_only=true&mode=${mode}`, "POST");
    if (mode !== state.mode) return;   // switched meanwhile: the other pool's, let them lapse
    for (const p of (resp.pairs || [])) {
      if (!_pairBuffer.some(b => b.queue_id === p.queue_id)) _pairBuffer.push(p);
    }
  } catch (_) { /* best-effort prefetch */ }
  finally { _bufferFilling = false; }
}

// record_ids whose judgement is still in flight (optimistically submitted) —
// must never be re-served, even if the server resume would return them. Scoped
// to this validator: a record another sign-in left queued on this device is not
// in flight for them and must not be withheld.
const _pendingRecordIds = () => new Set(_myQueue().map(it => String(it.record_id)));

// Returns the next active (started) pair, or null when the pool is empty.
// allowResume=true lets the first fetch return a previous-session started pair;
// post-submit advances pass false so the just-submitted pair can't come back.
async function _takeActivePair(allowResume = true) {
  const pending = _pendingRecordIds();
  // Bound the attempts so a persistently-failing /start (e.g. server 500) can't
  // spin forever; give up → caller shows the done/empty state.
  let tries = 0;
  const MAX_TRIES = BUFFER_TARGET * 4;
  while (tries++ < MAX_TRIES) {
    let cand;
    if (_pairBuffer.length) {
      cand = _pairBuffer.shift();
    } else {
      const mode = state.mode;
      const resp = await api(`/next-pairs?count=${BUFFER_TARGET}&buffered_only=${!allowResume}&mode=${mode}`, "POST");
      if (mode !== state.mode) return null;   // as in _fillBuffer
      const pairs = resp.pairs || [];
      if (!pairs.length) return null;
      _pairBuffer.push(...pairs);
      allowResume = false;             // only the first fetch may resume — avoids a refetch loop
      cand = _pairBuffer.shift();
    }
    if (pending.has(String(cand.record_id))) continue;   // already submitted optimistically
    try {
      // Promote to the active 5-day lock. Harmless on an already-started resume.
      await api(`/pairs/${cand.queue_id}/start`, "POST");
      return cand;
    } catch (_) {
      // Slot reaped/reassigned (or transient) — discard and try the next.
    }
  }
  return null;
}

async function loadNextPair(allowResume = true) {
  if (!_bufferEligible()) return _loadSinglePair();   // hard mode: single fetch

  // An assignment opened, or the mode switched, while this loads has the screen.
  const mode = state.mode;
  const left = () => !!state.assignment || state.mode !== mode;
  if (left()) return;

  // (B) If the buffer is empty we may need a network fetch — show a loading
  // placeholder so we never strand the user on the just-submitted card.
  if (!_pairBuffer.length) _showLoadingCard();

  // (A) Retry transient failures (cold start / network) with backoff before
  // surfacing an inline retry. ~17s of cover, which a waking server beats.
  const RETRY_DELAYS = [0, 2000, 5000, 10000];
  for (let i = 0; i < RETRY_DELAYS.length; i++) {
    if (RETRY_DELAYS[i]) await _sleep(RETRY_DELAYS[i]);
    if (left()) return;
    try {
      const active = await _takeActivePair(allowResume);
      if (left()) {
        if (active && state.mode === mode) _pairBuffer.unshift(active);   // next, after the assignment
        return;
      }
      if (!active) {
        $("#pair-card").classList.add("hidden");
        $("#done-screen").classList.remove("hidden");
        _renderPendingPanel();
        return;
      }
      _showActivePair(active);
      _fillBuffer();   // background top-up; don't await
      return;
    } catch (_) {
      // transient — fall through to the next retry
    }
  }
  if (!left()) _showRetryCard(allowResume);   // (B) recoverable state instead of a dead card
}

function _showLoadingCard() {
  $("#done-screen").classList.add("hidden");
  const card = $("#pair-card");
  card.classList.remove("hidden");
  card.innerHTML = `<div class="pair-status"><div class="pair-spinner"></div><p>Loading next pair…</p></div>`;
}

function _showRetryCard(allowResume) {
  $("#done-screen").classList.add("hidden");
  const card = $("#pair-card");
  card.classList.remove("hidden");
  card.innerHTML = `<div class="pair-status">
    <p>Couldn't load the next pair — the server may be waking up.</p>
    <button id="pair-retry-btn" class="btn-primary">Retry</button>
  </div>`;
  card.querySelector("#pair-retry-btn").onclick = () => loadNextPair(allowResume);
}

function _showActivePair(pair) {
  clearPairTimer();   // defensive: no timer is armed anymore, but stay safe
  $("#done-screen").classList.add("hidden");
  $("#pair-card").classList.remove("hidden");
  state.currentPair = pair;
  if (_paperReviewOn(pair) && (pair.coded_originals || []).length >= 2) {
    _openPaperReview(pair);
    return;
  }
  const pair_id  = pair.pair_id;
  const draftRaw = pair.resumed ? localStorage.getItem(_DRAFT_KEY(pair_id)) : null;
  const draft    = draftRaw ? (() => { try { return JSON.parse(draftRaw); } catch { return null; } })() : null;
  state.judgement = _prepareDraft(draft, pair);
  const card = $("#pair-card");
  renderPairInto(card, pair, { onboarding: false, judgeCount: pair.judge_count });
  if (pair.resumed) { _restoreDraftInputs(card, draft); _replayGates(card, draft); }
  _startDraftSave(pair_id);
  applySplitLayout();
  // No client auto-skip in either mode: the server holds a 5-day lock so the
  // validator can leave and resume — hard mode behaves exactly like normal mode.
}

// Single-fetch path for hard mode (no buffering / no optimistic submit).
async function _loadSinglePair() {
  const resp = await api(`/next-pair?mode=${state.mode}`);
  if (!resp.pair) {
    $("#pair-card").classList.add("hidden");
    $("#done-screen").classList.remove("hidden");
    return;
  }
  $("#done-screen").classList.add("hidden");
  $("#pair-card").classList.remove("hidden");
  state.currentPair = resp.pair;

  const pair_id  = resp.pair.pair_id;
  const draftRaw = resp.resumed ? localStorage.getItem(_DRAFT_KEY(pair_id)) : null;
  const draft    = draftRaw ? (() => { try { return JSON.parse(draftRaw); } catch { return null; } })() : null;
  state.judgement = _prepareDraft(draft, resp.pair);

  const card = $("#pair-card");
  renderPairInto(card, resp.pair, { onboarding: false, judgeCount: resp.judge_count });
  if (resp.resumed) { _restoreDraftInputs(card, draft); _replayGates(card, draft); }

  _startDraftSave(pair_id);
  applySplitLayout();
}

/* ---------- Submission queue (persistent, retry-then-reassign) ---------- */
const _SUBMIT_KEY = "flora.pendingSubmits";
const _FAILED_KEY = "flora.failedSubmits";
let _submitQueue  = (() => { try { return JSON.parse(localStorage.getItem(_SUBMIT_KEY)) || []; } catch { return []; } })();
let _failedSubmits = (() => { try { return JSON.parse(localStorage.getItem(_FAILED_KEY)) || []; } catch { return []; } })();
let _submitProcessing = false;
let _pendingModalReturnFocus = null;
let _pendingModalDialogOpen = false;

const _persistSubmits = () => localStorage.setItem(_SUBMIT_KEY, JSON.stringify(_submitQueue));
const _persistFailed  = () => localStorage.setItem(_FAILED_KEY, JSON.stringify(_failedSubmits));
// By identity: an index taken before an await is another item's once the queue has changed.
const _dequeueSubmit  = (item) => { _submitQueue = _submitQueue.filter((it) => it !== item); _persistSubmits(); };

/* Queued judgements belong to the validator who wrote them, not to the browser.
   Identity used to travel inside the payload as coder_id; the server now takes
   it from the session cookie at flush time, so an item left behind by one
   sign-in would be sent under — and could commit as — whoever signs in next on
   a shared machine. The queue is deliberately NOT cleared on logout: the work
   is theirs and it survives until they come back for it. It is simply invisible
   and unsendable to anyone else. `payload.coder_id` is read as a fallback so
   items queued by the previously deployed build keep their author; an item with
   no owner at all matches nobody and is never sent. */
const _queueOwner = (item) => item?.owner_id ?? item?.payload?.coder_id ?? null;

function _isMyQueueItem(item) {
  const me = state.coder?.coder_id;
  if (me == null) return false;
  const owner = _queueOwner(item);
  return owner != null && String(owner) === String(me);
}

const _myQueue  = () => _submitQueue.filter(_isMyQueueItem);
const _myFailed = () => _failedSubmits.filter(_isMyQueueItem);

// Terminal = won't succeed on retry (slot gone / validation error). Network
// errors and 5xx (server waking) are retryable.
function _isTerminalErr(e) {
  if (e && typeof e.status === "number") return e.status >= 400 && e.status < 500;
  const m = (e && e.message) || "";
  return /No open slot|Already judged|no longer assigned/i.test(m);
}

function _slotNoLongerOwned(e) {
  const m = (e && e.message) || "";
  return /No open slot|Already judged|already submitted|no longer assigned|already been decided/i.test(m);
}

function _newSubmissionId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  // Valid UUID-v4 fallback for older browsers. This is an idempotency identity,
  // not the release secret; the server creates that with a CSPRNG.
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
    const n = Math.floor(Math.random() * 16);
    return (ch === "x" ? n : (n & 0x3) | 0x8).toString(16);
  });
}

function _enqueueSubmit(payload, paper, paperGroup = null) {
  const submissionId = payload.submission_id || _newSubmissionId();
  const queuedPayload = { ...payload, submission_id: submissionId };
  _submitQueue.push({
    key: submissionId,
    payload: queuedPayload,
    record_id: payload.record_id,
    paper,
    paper_group: paperGroup,
    attempts: 0,
    queued_at: Date.now(),
    owner_id: state.coder?.coder_id ?? null,
  });
  _persistSubmits();
  _updatePendingIndicator();
  _processSubmitQueue();
}

async function _processSubmitQueue() {
  if (_submitProcessing) return;
  _submitProcessing = true;
  // Walk past items that cannot currently proceed rather than stopping at the
  // head of the queue. This used to `return` with the stuck item still first,
  // so every later call re-hit it and nothing behind it was ever sent — and a
  // server-rejected item can never succeed, which blocked the queue for good.
  try {
  while (true) {
    // Ownership is part of "can this proceed": another validator's queued item
    // would be committed under the current session's identity.
    const idx = _submitQueue.findIndex((it) => !it.blocked && _isMyQueueItem(it));
    if (idx === -1) break;
    const item = _submitQueue[idx];
    // Upgrade submissions persisted by an older frontend before idempotency IDs
    // were introduced. Persist before sending so a reload reuses the same ID.
    if (!item.payload.submission_id) {
      item.payload.submission_id = _newSubmissionId();
      item.key = item.payload.submission_id;
      _persistSubmits();
    }
    try {
      const resp = await api("/judge", "POST", item.payload);
      _dequeueSubmit(item);
      _celebrateQueued(item, resp.points_earned);
      refreshStats().catch(() => {});
      refreshLeaderboard().catch(() => {});
    } catch (e) {
      item.attempts++;
      if (e?.detail?.code === "judgement_save_failed" && e.detail.failure_stamp) {
        // This opaque, short-lived capability is the only authority accepted by
        // the automatic release endpoint. Keep the newest rotated stamp durable.
        item.failure_stamp = e.detail.failure_stamp;
        item.failure_id = e.detail.failure_id || null;
        item.failure_expires_at = e.detail.expires_at || null;
        item.release_error = null;
        item.rejected = false;
        item.blocked = false;
      }
      const giveUp = _isTerminalErr(e) || item.attempts >= SUBMIT_MAX_ATTEMPTS;
      if (giveUp) {
        // A slot-gone response means the server has already closed this pending
        // item. Every other release requires a capability minted by /judge after
        // a server-observed rollback. Network-only failures never mint one, so
        // their pending judgement remains available for retry.
        let slotGone = _slotNoLongerOwned(e);
        if (!slotGone) {
          if (!item.failure_stamp) {
            // The server declined this submission (4xx) or the request never
            // reached it. Either way nothing was persisted and no release
            // capability exists, so the judgement stays here rather than being
            // discarded. A rejection is reported as such: it will not clear by
            // waiting, and "release pending" would describe a release that is
            // never going to happen.
            item.rejected = _isTerminalErr(e);
            item.release_error = item.rejected
              ? ((e && e.message) || "The server rejected this submission")
              : "No server-authorized automatic release; pending data kept";
            // Park it and carry on with the rest of the queue. The pending
            // recovery views offer Retry, Export JSON and Discard for anything
            // parked here.
            item.blocked = true;
            _persistSubmits();
            _updatePendingIndicator();
            showToast(item.rejected
              ? `Couldn't save "${(item.paper || "a pair").slice(0, 40)}" — the server rejected it; your work is kept.`
              : `Couldn't save "${(item.paper || "a pair").slice(0, 40)}" — pending data kept for retry.`);
            continue;
          }
          try {
            const release = await api("/submission-failures/release", "POST", {
              failure_stamp: item.failure_stamp,
            });
            if (!["released", "slot_closed"].includes(release.status)) {
              throw new Error(`Automatic release returned ${release.status || "an unknown state"}`);
            }
            slotGone = release.status === "slot_closed";
          } catch (releaseError) {
            // Expired, replaced, unknown, and network-failed stamps are not
            // authoritative. Preserve the full judgement until /judge can mint
            // a fresh stamp or confirms that the slot has already closed.
            item.release_error = (releaseError && releaseError.message) || "Release failed";
            item.blocked = true;
            _persistSubmits();
            _updatePendingIndicator();
            showToast(`Couldn't save or release "${(item.paper || "a pair").slice(0, 40)}" — pending data kept.`);
            continue;
          }
        }
        _dequeueSubmit(item);
        _failedSubmits.push({
          paper: item.paper,
          at: Date.now(),
          status: slotGone ? "already closed" : "automatically released",
          owner_id: _queueOwner(item),
        });
        if (_failedSubmits.length > 10) _failedSubmits = _failedSubmits.slice(-10);
        _persistFailed();
        showToast(slotGone
          ? `Couldn't save "${(item.paper || "a pair").slice(0, 40)}" — the record was already closed.`
          : `Couldn't save "${(item.paper || "a pair").slice(0, 40)}" — released to another validator.`);
      } else {
        _persistSubmits();
        await _sleep(Math.min(30000, 1000 * 2 ** item.attempts));  // backoff; slot is locked 5d so it's safe to wait
        continue;  // retry the same item
      }
    }
    _updatePendingIndicator();
  }
  } finally {
    // Guaranteed, not incidental: anything thrown in here would otherwise leave
    // the flag set and the queue permanently unprocessable.
    _submitProcessing = false;
    _updatePendingIndicator();
  }
}

function _celebratePoints(points) {
  if (points == null) return;
  showToast(points, "points");
  if (typeof confetti !== "undefined") {
    confetti({ particleCount: 60, spread: 60, origin: { y: 0.5 },
               colors: ["#b54614", "#1a1612", "#d6a87e", "#4a6b3e"], scalar: 0.9 });
  }
}

// A paper's records arrive one by one but earn one celebration, when the last lands.
const _paperGroupPoints = {};
function _celebrateQueued(item, points) {
  if (!item.paper_group) return _celebratePoints(points);
  const group = item.paper_group;
  _paperGroupPoints[group] = (_paperGroupPoints[group] || 0) + (points || 0);
  if (_submitQueue.some(it => it.paper_group === group && !it.blocked)) return;
  _celebratePoints(_paperGroupPoints[group]);
  delete _paperGroupPoints[group];
}

// One description of a queued item, shared by every recovery view.
function _pendingLabel(item) {
  if (item.rejected) return "rejected by server; kept";
  if (item.blocked) return "paused; needs attention";
  if (item.release_error) return "save failed; release pending";
  return item.attempts > 0 ? `retrying (try ${item.attempts})` : "saving…";
}

function _pendingModalIsOpen() {
  const modal = $("#pending-submissions-modal");
  return !!modal && !modal.classList.contains("hidden");
}

function _pendingModalFocusable() {
  const panel = $("#pending-submissions-modal .pending-recovery-panel");
  if (!panel) return [];
  return [...panel.querySelectorAll(
    'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), ' +
    'select:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )].filter((element) => !element.closest(".hidden"));
}

function _focusPendingModalDefault() {
  const modal = $("#pending-submissions-modal");
  if (!modal || modal.classList.contains("hidden")) return;
  const firstRecoveryAction = modal.querySelector(".pending-act");
  (firstRecoveryAction || $("#pending-submissions-close") || modal.querySelector(".pending-recovery-panel"))?.focus();
}

function _onPendingModalKeydown(event) {
  if (_pendingModalDialogOpen) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closePendingSubmissions();
    return;
  }
  if (event.key !== "Tab") return;

  const focusable = _pendingModalFocusable();
  if (!focusable.length) {
    event.preventDefault();
    $("#pending-submissions-modal .pending-recovery-panel")?.focus();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const panel = $("#pending-submissions-modal .pending-recovery-panel");
  const focusIsOutside = !panel?.contains(document.activeElement);
  if (event.shiftKey && (document.activeElement === first || focusIsOutside)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (document.activeElement === last || focusIsOutside)) {
    event.preventDefault();
    first.focus();
  }
}

function openPendingSubmissions() {
  const modal = $("#pending-submissions-modal");
  if (!modal || !modal.classList.contains("hidden")) return;
  _pendingModalReturnFocus = document.activeElement;
  modal.dataset.previousOverflow = document.body.style.overflow || "";
  _renderPendingPanel();
  modal.classList.remove("hidden");
  document.body.style.overflow = "hidden";
  document.addEventListener("keydown", _onPendingModalKeydown);
  requestAnimationFrame(_focusPendingModalDefault);
}

function closePendingSubmissions() {
  const modal = $("#pending-submissions-modal");
  if (!modal || modal.classList.contains("hidden") || _pendingModalDialogOpen) return;
  modal.classList.add("hidden");
  document.body.style.overflow = modal.dataset.previousOverflow || "";
  delete modal.dataset.previousOverflow;
  document.removeEventListener("keydown", _onPendingModalKeydown);
  const returnFocus = _pendingModalReturnFocus;
  _pendingModalReturnFocus = null;
  if (returnFocus?.isConnected && typeof returnFocus.focus === "function") returnFocus.focus();
}

function _updatePendingIndicator() {
  // Someone else's parked judgement is not this validator's problem, and its
  // paper title is not theirs to read.
  const mine = _myQueue();
  const n = mine.length;
  const blocked = mine.filter((item) => item.blocked).length;
  const btn = $("#pending-saves-btn");
  const cnt = $("#pending-saves-count");
  const label = $("#pending-saves-label");
  if (cnt) cnt.textContent = n;
  if (label) {
    label.textContent = blocked
      ? `pending · ${blocked} need${blocked === 1 ? "s" : ""} attention`
      : "saving";
  }
  if (btn) {
    btn.classList.toggle("hidden", n === 0);
    btn.classList.toggle("has-attention", blocked > 0);
    btn.setAttribute("aria-label", blocked
      ? `${n} pending judgement${n === 1 ? "" : "s"}; ${blocked} need${blocked === 1 ? "s" : ""} attention`
      : `${n} judgement${n === 1 ? "" : "s"} saving in the background`);
  }
  if (_pendingModalIsOpen() || !$("#done-screen")?.classList.contains("hidden")) {
    _renderPendingPanel();
  }
}

// A parked submission needs a way out that is not "reload and hope". Retry
// re-queues it, Export JSON creates a local backup, and Discard is the only
// manual action that removes the stored judgement.
function _pendingActions(key, labelId) {
  const k = escapeHtml(key);
  const labelledBy = escapeHtml(labelId);
  return `<div class="pending-actions" role="group" aria-labelledby="${labelledBy}">` +
    `<button type="button" class="ghost-btn pending-act pending-retry" data-act="retry" data-key="${k}">Retry</button>` +
    `<button type="button" class="ghost-btn pending-act pending-export" data-act="export" data-key="${k}">Export JSON</button>` +
    `<button type="button" class="link-btn pending-act pending-discard" data-act="discard" data-key="${k}">Discard</button>` +
    `</div>`;
}

function _exportPendingSubmission(item) {
  // Deliberately omit failure_stamp: it is a short-lived release capability,
  // not part of the validator's judgement and should not enter a backup file.
  const backup = {
    format: "flora-pending-judgement",
    version: 1,
    exported_at: new Date().toISOString(),
    queued_at: item.queued_at ? new Date(item.queued_at).toISOString() : null,
    status: _pendingLabel(item),
    paper: item.paper || null,
    record_id: item.record_id || item.payload?.record_id || null,
    submission_id: item.payload?.submission_id || item.key || null,
    judgement: item.payload,
  };
  const blob = new Blob([JSON.stringify(backup, null, 2) + "\n"], {
    type: "application/json;charset=utf-8",
  });
  const objectUrl = URL.createObjectURL(blob);
  const identity = String(backup.record_id || backup.submission_id || "judgement")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64) || "judgement";
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = `flora-pending-judgement-${identity}.json`;
  link.hidden = true;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
  showToast("Pending judgement exported as JSON.");
}

async function _pendingAction(action, key) {
  const idx = _submitQueue.findIndex((it) => it.key === key);
  // Defence in depth: these rows are never rendered for another validator's
  // item, so reaching one means the key came from somewhere it should not have.
  if (idx === -1 || !_isMyQueueItem(_submitQueue[idx])) return;
  const item = _submitQueue[idx];

  if (action === "retry") {
    // A previous capability may be expired or superseded. Explicit retry starts
    // clean; only a new /judge rollback may mint authority for auto-release.
    item.blocked = false;
    item.rejected = false;
    item.release_error = null;
    item.attempts = 0;
    delete item.failure_stamp;
    delete item.failure_id;
    delete item.failure_expires_at;
    _persistSubmits();
    _updatePendingIndicator();
    _processSubmitQueue();
    requestAnimationFrame(_focusPendingModalDefault);
    return;
  }

  if (action === "export") {
    _exportPendingSubmission(item);
    return;
  }

  if (action === "discard") {
    let ok = false;
    _pendingModalDialogOpen = true;
    try {
      ok = await showDialog({
        title: "Discard this pending judgement?",
        message: `"${item.paper || "This pair"}" will be removed from this device and ` +
          `cannot be recovered. Export the JSON first if you want a local backup.`,
        layout: "row",
        buttons: [
          { label: "Keep it", value: false },
          { label: "Discard", value: true, primary: true },
        ],
      });
    } finally {
      _pendingModalDialogOpen = false;
      if (_pendingModalIsOpen()) {
        document.body.style.overflow = "hidden";
        requestAnimationFrame(_focusPendingModalDefault);
      }
    }
    if (!ok) return;
    _dequeueSubmit(item);
    _updatePendingIndicator();
    showToast("Pending judgement discarded.");
  }
}

function _renderPendingPanel() {
  const mine = _myQueue();
  const attentionCount = mine.filter((item) => item.blocked).length;
  const queueRows = (surface) => mine.map((it, index) => {
    const label = _pendingLabel(it);
    const labelId = `pending-${surface}-${index}-title`;
    const detail = it.blocked
      ? (it.release_error || "Automatic saving is paused. Your complete judgement is still stored locally.")
      : "Stored locally while the browser completes this save.";
    const actions = it.blocked ? _pendingActions(it.key, labelId) : "";
    return `<li class="pending-row pending-row-active${it.blocked ? " is-blocked" : ""}">` +
      `<div class="pending-row-head"><div class="pending-row-copy">` +
      `<span id="${labelId}" class="pending-row-title">${escapeHtml((it.paper || "a pair").slice(0, 100))}</span>` +
      `<span class="pending-row-detail">${escapeHtml(String(detail).slice(0, 240))}</span>` +
      `</div><span class="pending-tag">${escapeHtml(label)}</span></div>${actions}</li>`;
  }).join("");
  const recentRows = (surface) => _myFailed().map((it, index) =>
    `<li class="pending-row pending-row-failed"><div class="pending-row-head">` +
    `<span id="pending-${surface}-recent-${index}" class="pending-row-title">${escapeHtml((it.paper || "a pair").slice(0, 100))}</span>` +
    `<span class="pending-tag">${escapeHtml(it.status || "reassigned")}</span>` +
    `</div></li>`
  ).join("");

  const panel = $("#pending-panel");
  if (panel) {
    const doneRows = queueRows("done") + recentRows("done");
    if (!doneRows) {
      panel.classList.add("hidden");
      panel.innerHTML = "";
    } else {
      panel.classList.remove("hidden");
      panel.innerHTML = `<h3 class="pending-title">Background saves</h3>` +
        `<ul class="pending-list">${doneRows}</ul>`;
    }
  }

  const modalPanel = $("#pending-modal-panel");
  if (modalPanel) {
    const activeMarkup = queueRows("modal");
    const recentMarkup = recentRows("modal");
    modalPanel.innerHTML = activeMarkup
      ? `<ul class="pending-list pending-modal-list" aria-label="Pending judgements">${activeMarkup}</ul>`
      : `<div class="pending-empty-state" role="status"><span aria-hidden="true">✓</span>` +
        `<div><strong>Everything is saved.</strong><p>There are no judgements waiting on this device.</p></div></div>`;
    if (recentMarkup) {
      modalPanel.insertAdjacentHTML("beforeend",
        `<details class="pending-recent"><summary>Recent background-save outcomes</summary>` +
        `<ul class="pending-list">${recentMarkup}</ul></details>`);
    }
  }

  const modalCount = $("#pending-modal-count");
  if (modalCount) {
    modalCount.textContent = `${mine.length} pending` +
      (attentionCount ? ` · ${attentionCount} need${attentionCount === 1 ? "s" : ""} attention` : "");
  }

  [panel, modalPanel].filter(Boolean).forEach((container) => {
    container.querySelectorAll(".pending-act").forEach((btn) => {
      btn.onclick = () => _pendingAction(btn.dataset.act, btn.dataset.key);
    });
  });
}

/* ---------- Pair timer cleanup ----------
   The 30-min hard-mode auto-skip was removed: hard mode now behaves exactly like
   normal mode — the server holds a 5-day lock and releases abandoned records via
   the reaper. clearPairTimer stays as a harmless no-op for the defensive calls. */
let _pairExpireTimer = null;

function clearPairTimer() {
  clearTimeout(_pairExpireTimer);
  _pairExpireTimer = null;
}

/* ---------- Generic styled dialog (promise-based) ---------- */
function showAlert(message) {
  return showDialog({ message: message || "An unexpected error occurred.", buttons: [{ label: "OK", value: true, primary: true }] });
}

function showConfirm(message) {
  return showDialog({
    message,
    buttons: [
      { label: "Cancel", value: false },
      { label: "Confirm", value: true, primary: true },
    ],
  });
}

function showDialog({ icon, title, message, buttons, layout = "column", rawHtml = false, wide = false }) {
  return new Promise(resolve => {
    // `wide` lasts for this dialog: every other one stays the narrow, centred panel.
    $("#dialog-modal .faq-panel").classList.toggle("dialog-wide", wide);
    const iconEl  = $("#dialog-icon");
    const titleEl = $("#dialog-title");
    const msgEl   = $("#dialog-message");
    const btnsEl  = $("#dialog-buttons");

    iconEl.textContent  = icon || "";
    iconEl.style.display = icon ? "" : "none";
    titleEl.textContent = title || "";
    titleEl.style.display = title ? "" : "none";
    if (rawHtml) { msgEl.innerHTML = message || ""; }
    else         { msgEl.textContent = message || ""; }

    btnsEl.style.flexDirection = layout === "row" ? "row" : "column";

    btnsEl.innerHTML = "";
    for (const btn of buttons) {
      const el = document.createElement("button");
      el.textContent = btn.label;
      el.className   = btn.primary ? "btn-primary" : "ghost-btn";
      if (btn.muted) el.style.color = "var(--muted)";
      if (layout === "row") el.style.flex = "1";
      el.onclick = () => {
        $("#dialog-modal").classList.add("hidden");
        // Back to what it was: a dialog opened over another modal (the FLoRA
        // editor's restore confirmation) must leave the page behind it locked.
        document.body.style.overflow = overflowBefore;
        resolve(btn.value);
      };
      btnsEl.appendChild(el);
    }

    const overflowBefore = document.body.style.overflow;
    $("#dialog-modal").classList.remove("hidden");
    document.body.style.overflow = "hidden";
  });
}

/* ---------- Coded original set (Gate II) ---------- */

// A replication can target several originals, and the extractor codes one row per
// (replication, original) pair — so Gate II serves exactly one of them. When a paper
// replicates a dominant original alongside secondary ones, coding the dominant one
// alone and coding all three are both defensible; coding a paper that was never
// replicated is not. Those cases are indistinguishable from a single row, so the
// whole coded set is shown and the row under judgement is marked.
//
// Sibling rows deliberately carry no validation status: this is extractor output,
// not other validators' verdicts, which would anchor the judgement.
function _codedOriginalsBlock(p) {
  const set = Array.isArray(p.coded_originals) ? p.coded_originals : [];
  if (set.length < 2) return "";   // a single coded original disambiguates nothing
  // The server counts the whole coded set even when it caps the list, so a
  // truncated set reports its real size instead of the size of the window.
  const total = Number(p.coded_originals_total) || set.length;
  const idx = set.findIndex((o) => o.is_current);
  const rows = set.map((o, i) => {
    const link = o.doi_o
      ? `<a href="https://doi.org/${escapeHtml(o.doi_o)}" target="_blank" rel="noopener">${escapeHtml(o.doi_o)}</a>`
      : o.oa_work_id_o
      ? `<a href="https://openalex.org/${escapeHtml(o.oa_work_id_o)}" target="_blank" rel="noopener">OpenAlex ↗</a>`
      : `<span class="cs-nodoi">no registered DOI</span>`;
    const meta = [
      o.authors_o ? escapeHtml(o.authors_o) : null,
      o.year_o ? fmtYear(o.year_o) : null,
      o.study_o ? "Study " + escapeHtml(o.study_o) : null,
    ].filter(Boolean).join(" · ");
    return `
      <li class="cs-item${o.is_current ? " cs-current" : ""}">
        <span class="cs-num">${i + 1}</span>
        <span class="cs-body">
          <span class="cs-title">${escapeHtml(o.title_o || "(no title)")}</span>
          <span class="cs-meta">${meta}${meta ? " · " : ""}${link}</span>
        </span>
        ${o.is_current ? `<span class="cs-badge">judging now</span>` : ""}
      </li>`;
  }).join("");
  return `
    <div class="coded-set">
      <div class="cs-head">This replication was coded against ${total} originals${
        total > set.length ? ` — showing ${set.length}` : ""
      }${idx >= 0 ? ` · you are judging #${idx + 1}` : ""}</div>
      <ul class="cs-list">${rows}</ul>
      <div class="cs-hint">Judge only the highlighted original. It is a <strong>correct match</strong> if it is one of the studies this paper set out to replicate — a paper may legitimately be coded against one of its originals or all of them. Choose <strong>Wrong paper</strong> only if this original is not among them.</div>
    </div>`;
}

/* ---------- Other originals (Gate II suggestions) ---------- */

// A replication or reproduction can have more than one original, and the
// extractor may have coded only some of them. The validator suggests the others
// here; an admin reviews each suggestion and may add it as a record of its own.
// A suggestion does not change the Gate II answer. The panel sits between the
// gates, like the original correction panel, because an answered gate collapses
// its body. Limits match the server's, which cuts rather than refuses: a refused
// judgement would be lost from the background queue, so they are enforced here.
const XO_LIMITS = { doi_or_url: 500, title: 1000, study: 50, note: 1000 };
const XO_MAX = 10;

function _extraOriginalsBlock(p) {
  if (_paperReviewOn(p)) {
    return `
      <div id="extra-originals" class="xo-panel hidden">
        <button type="button" id="pr-add-another" class="pr-add-btn">＋ Add another original</button>
      </div>`;
  }
  return `
      <div id="extra-originals" class="xo-panel hidden">
        <label class="xo-toggle"><input type="checkbox" id="xo-has-more"> Add another original</label>
        <div id="xo-body" class="xo-body hidden">
          <p class="xo-hint">Suggest each other original this paper replicates or reproduces. An admin reviews your suggestions; your answer above stays as it is.</p>
          <ol id="xo-list" class="xo-list"></ol>
          <button type="button" id="xo-add-btn" class="link-btn xo-add">+ Add another original</button>
        </div>
      </div>`;
}

const _blankXo = () => ({ doi_or_url: "", title: "", study: "", note: "" });
const _xoComplete = (e) => !!((e.doi_or_url || "").trim() || (e.title || "").trim());

function _xoSummaryText(e, i) {
  const title = (e.title || "").trim();
  const link = (e.doi_or_url || "").trim();
  const study = (e.study || "").trim();
  return `#${i + 1} · ${title || link || "(nothing entered yet)"}` +
    `${title && link ? " — " + link : ""}${study ? " · Study " + study : ""}`;
}

// One entry is expanded: the one being edited, or the newest. The others collapse
// to a one-line summary, so a long list stays short.
function _renderExtraOriginalsList(container) {
  const list = container.querySelector("#xo-list");
  if (!list) return;
  const j = state.judgement;
  if (!Array.isArray(j.extra_originals)) j.extra_originals = [];
  const entries = j.extra_originals;
  let open = Number(list.dataset.open);
  if (!Number.isInteger(open) || open < 0 || open >= entries.length) open = entries.length - 1;
  list.dataset.open = String(open);
  const field = (e, i, name, label, placeholder) => `
          <label class="xo-label">${label}
            <input type="text" class="xo-input" data-xo-idx="${i}" data-xo-field="${name}"
                   maxlength="${XO_LIMITS[name]}" placeholder="${escapeHtml(placeholder)}"
                   value="${escapeHtml(e[name] || "")}">
          </label>`;
  list.innerHTML = entries.map((e, i) => {
    const incomplete = `<span class="xo-incomplete${_xoComplete(e) ? " hidden" : ""}" data-xo-incomplete="${i}">Add a DOI, link or title, or this one is not sent.</span>`;
    if (i !== open) {
      return `
        <li class="xo-item xo-collapsed">
          <button type="button" class="xo-summary" data-xo-open="${i}" title="Show this original">${escapeHtml(_xoSummaryText(e, i))} ▸</button>
          <button type="button" class="xo-remove" data-xo-remove="${i}" aria-label="Remove original ${i + 1}">✕</button>
          ${incomplete}
        </li>`;
    }
    return `
        <li class="xo-item xo-open">
          <div class="xo-item-head">
            <span class="xo-num">Original #${i + 1}</span>
            <button type="button" class="link-btn xo-remove-text" data-xo-remove="${i}">Remove</button>
          </div>
          ${field(e, i, "doi_or_url", "DOI or link", "e.g. https://doi.org/10.1000/xyz")}
          ${field(e, i, "title", "Title or reference", "e.g. Smith et al. (2018) — The effect of…")}
          ${field(e, i, "study", "Study number in that paper (optional)", "e.g. 2")}
          ${field(e, i, "note", "Note (optional)", "e.g. Study 3 of this paper replicates it")}
          ${incomplete}
        </li>`;
  }).join("");
}

function _wireExtraOriginals(container) {
  const addAnother = container.querySelector("#pr-add-another");
  if (addAnother) {
    addAnother.onclick = () => _openPaperReview(state.currentPair, { addAnother: true });
    return;
  }
  const panel = container.querySelector("#extra-originals");
  if (!panel) return;
  const checkbox = panel.querySelector("#xo-has-more");
  const body = panel.querySelector("#xo-body");
  const list = panel.querySelector("#xo-list");
  const entries = () => {
    if (!Array.isArray(state.judgement.extra_originals)) state.judgement.extra_originals = [];
    return state.judgement.extra_originals;
  };
  const setOn = (on) => {
    state.judgement.has_extra_originals = on;
    checkbox.checked = on;
    body.classList.toggle("hidden", !on);
  };
  checkbox.onchange = () => {
    // Unticking keeps the entries (ticking again brings them back) but sends none.
    setOn(checkbox.checked);
    if (checkbox.checked && !entries().length) entries().push(_blankXo());
    _renderExtraOriginalsList(container);
    if (checkbox.checked) list.querySelector(".xo-open input")?.focus();
  };
  panel.querySelector("#xo-add-btn").onclick = () => {
    if (entries().length >= XO_MAX) {
      showToast(`Up to ${XO_MAX} other originals per record.`);
      return;
    }
    entries().push(_blankXo());
    list.dataset.open = String(entries().length - 1);
    _renderExtraOriginalsList(container);
    list.querySelector(".xo-open input")?.focus();
  };
  list.onclick = (e) => {
    const opener = e.target.closest("[data-xo-open]");
    const remover = e.target.closest("[data-xo-remove]");
    if (opener) {
      list.dataset.open = opener.dataset.xoOpen;
      _renderExtraOriginalsList(container);
    } else if (remover) {
      entries().splice(Number(remover.dataset.xoRemove), 1);
      delete list.dataset.open;   // the newest remaining entry opens
      if (!entries().length) setOn(false);
      _renderExtraOriginalsList(container);
    }
  };
  // Typing updates the draft in place; the list is not re-rendered, so focus stays.
  list.oninput = (e) => {
    const input = e.target.closest("[data-xo-field]");
    if (!input) return;
    const entry = entries()[Number(input.dataset.xoIdx)];
    if (!entry) return;
    entry[input.dataset.xoField] = input.value.slice(0, XO_LIMITS[input.dataset.xoField]);
    list.querySelector(`[data-xo-incomplete="${input.dataset.xoIdx}"]`)
      ?.classList.toggle("hidden", _xoComplete(entry));
  };
}

// What /api/judge receives: complete entries only, trimmed, or null.
function _extraOriginalsPayload(j) {
  if (!j.has_extra_originals || !Array.isArray(j.extra_originals)) return null;
  const out = j.extra_originals
    .map((e) => Object.fromEntries(Object.keys(XO_LIMITS).map((k) =>
      [k, String(e[k] || "").trim().slice(0, XO_LIMITS[k])])))
    .filter(_xoComplete)
    .slice(0, XO_MAX);
  return out.length ? out : null;
}

/* ---------- Pair rendering (normal + onboarding) ---------- */
let _pairShownAt = null;

// No Skip on an assignment: it has no queue slot to release. Exit leaves it.
function _pairHeaderHtml(p, onboarding) {
  const doiUrl = p.doi_r ? `https://doi.org/${p.doi_r}` : null;
  const oaUrl = p.oa_url_r || (p.url_r && p.url_r !== doiUrl ? p.url_r : null);
  const scholarQuery = encodeURIComponent(`${p.title_r || ""} ${p.authors_r || ""}`);
  const scholarUrl = `https://scholar.google.com/scholar?q=${scholarQuery}`;
  const lockIcon = (open) => `<span class="oa-lock ${open ? "open" : "gated"}" aria-label="${open ? "open access" : "gated"}">${open ? "🔓" : "🔒"}</span>`;
  return `
    <div class="pair-header">
      <div class="pair-meta">
${onboarding ? `<span class="meta-item onboarding-tag">onboarding</span>` : ""}
        ${p.skipped_before ? `<span class="meta-item">You skipped this entry before</span>` : ""}
        ${onboarding || state.assignment ? "" : `<button class="skip-btn" id="skip-btn">Skip / report issue</button>`}
      </div>

      <div class="abstract-block">
        <div class="title-row">
          <h2 id="title-text">${escapeHtml(p.title_r || "(untitled)")}</h2>
          <button class="link-btn" id="fix-title-btn" title="Fix a typographical error in this title">fix typo</button>
        </div>
        <input type="text" class="title-edit hidden" id="title-edit" placeholder="Corrected title…">
        <div class="authors">${escapeHtml(p.authors_r || "?")} · ${fmtYear(p.year_r)}${p.study_r ? " · Study " + escapeHtml(p.study_r) : ""}${p.journal_r ? " · " + escapeHtml(p.journal_r) : ""}${doiUrl ? ` · <a href="${escapeHtml(oaUrl || doiUrl)}" target="_blank" rel="noopener" title="${oaUrl ? "Open access PDF" : "Publisher page (likely paywalled)"}">${lockIcon(!!oaUrl)} ${escapeHtml(p.doi_r)}</a>` : ""}</div>
        <div class="abstract expanded" id="abstract-text">${escapeHtml(p.abstract_r || "(no abstract available)")}</div>
        <textarea class="abstract-edit hidden" id="abstract-edit"></textarea>
        <div class="abstract-tools">
          <button class="link-btn" id="edit-abstract-btn">edit abstract</button>
          <span class="abstract-tools-spacer"></span>
          <a href="${escapeHtml(scholarUrl)}" target="_blank" rel="noopener" title="Search for an alternate copy">Scholar</a>
          <button class="link-btn" id="suggest-url-r-btn" title="Suggest the correct link for this paper">suggest link</button>
          <button class="link-btn" id="doi-r-published-btn" title="If the replication is a preprint, add the DOI of the published article, if it is available">published DOI</button>
        </div>
        <input type="text" class="title-edit hidden" id="url-r-edit" placeholder="https://… correct link for this paper">
        <div class="field-hint hidden" id="doi-r-published-hint">If the replication is a preprint, add the DOI of the published article, if it is available.</div>
        <input type="text" class="title-edit hidden" id="doi-r-published-edit" placeholder="10.xxxx/… DOI of the published article">
      </div>
    </div>
  `;
}

function renderPairInto(container, p, { onboarding, judgeCount }) {
  container.classList.remove("paper-review");
  if (!onboarding) _pairShownAt = Date.now();
  const isHard = !onboarding && state.mode === "hard" && !state.assignment;
  const outcomeLabel = (p.outcome || "uninformative").toLowerCase();
  const oUrl = p.doi_o ? `https://doi.org/${p.doi_o}` : null;
  const oOaUrl = p.oa_url_o || null;
  // DOI-less originals (books, chapters, pre-DOI papers): no doi.org link exists.
  // Fall back to the extractor's link (url_o, usually OpenAlex) or one built from
  // the OpenAlex work id, so there's still something to click through and verify.
  const oFallbackUrl = !p.doi_o
    ? (p.url_o || (p.oa_work_id_o ? `https://openalex.org/${p.oa_work_id_o}` : null))
    : null;
  // Journal of the original study, pulled from ref_o ("Surname · Year · Journal").
  const oJournal = (() => {
    const parts = (p.ref_o || "").split("·").map(s => s.trim()).filter(Boolean);
    return parts.length >= 3 ? parts.slice(2).join(" · ") : "";
  })();
  const hasQuote = p.outcome_phrase && p.outcome_phrase.trim();
  const lockIcon = (open) => `<span class="oa-lock ${open ? "open" : "gated"}" aria-label="${open ? "open access" : "gated"}">${open ? "🔓" : "🔒"}</span>`;

  const pType = (p.type || "replication").toLowerCase();
  const oppositeType = pType === "replication" ? "reproduction" : "replication";
  const oppositeLabel = pType === "replication" ? "same data" : "different data";
  const gate1Body = onboarding
    ? `<p class="question">Is this paper actually validating a previous finding?</p>
       <div class="choices">
         <button class="choice success" data-type="replication">Replication<small>different data</small></button>
         <button class="choice success" data-type="reproduction">Reproduction<small>same data</small></button>
         <button class="choice danger" data-type="not_validation">✗ Does not meet inclusion criteria<small>not in FLoRA</small></button>
       </div>`
    : `<p class="question">The system classified this as&ensp;<span class="outcome-label ${pType}">${pType}</span>&ensp;— is that correct?</p>
       <div class="choices">
         <button class="choice success" data-type="${pType}">✓ Correct</button>
         <button class="choice warn" data-type="${oppositeType}">Actually ${oppositeType}<small>${oppositeLabel}</small></button>
         <button class="choice danger" data-type="not_validation">✗ Does not meet inclusion criteria<small>not in FLoRA</small></button>
       </div>`;
  const gate2Question = onboarding
    ? "Does this match the paper actually being validated?"
    : "The system identified this as the original study — is this the right paper?";
  const gate3Question = onboarding
    ? "Does the system's outcome judgement match the authors' actual conclusion?"
    : "Is the extracted outcome correct? Check the quote below against the paper.";

  container.innerHTML = `
    ${_pairHeaderHtml(p, onboarding)}

    <div class="pair-body">
      <div class="gate" id="gate-1">
        <div class="gate-header-row">
          <h3><span class="gate-num">i.</span>Type check</h3>
          <span class="gate-chip hidden"></span>
          <button class="gate-change-btn link-btn hidden">change ↩</button>
        </div>
        <div class="gate-body">
          ${gate1Body}
        </div>
      </div>

      <!-- Senior validator fast-reject panel (it needs a queue slot, which an assignment has not) -->
      <div id="senior-reject-panel" class="senior-reject-panel${(state.coder && state.coder.validator_tier >= 2 && !state.assignment) ? '' : ' hidden'}">
        <details>
          <summary class="senior-reject-summary">Senior override: reject — not in FLoRA</summary>
          <div class="senior-reject-body">
            <p class="senior-reject-hint">As a senior validator you can immediately reject this record as not meeting FLoRA inclusion criteria, even if it calls itself a replication. No second validator or LLM check will run. A reproduction is not rejected: choose it as the type above.</p>
            <textarea id="senior-reject-notes" class="senior-reject-notes" placeholder="Notes (optional)…"></textarea>
            <button id="senior-reject-btn" class="btn-reject">✗ Reject — does not meet FLoRA inclusion criteria</button>
          </div>
        </details>
      </div>

      <div class="gate hidden" id="gate-2">
        <div class="gate-header-row">
          <h3><span class="gate-num">ii.</span>Original check</h3>
          <span class="gate-chip hidden"></span>
          <button class="gate-change-btn link-btn hidden">change ↩</button>
        </div>
        <div class="gate-body">
          <p class="question">${gate2Question}</p>
          <div class="original-info">
            <div class="title">${escapeHtml(p.title_o || "(no title)")}</div>
            <div class="meta">
              ${escapeHtml(p.authors_o || "?")} · ${fmtYear(p.year_o)}${p.study_o ? " · Study " + escapeHtml(p.study_o) : ""}${oJournal ? " · " + escapeHtml(oJournal) : ""}
              ${oOaUrl ? ` · <a href="${escapeHtml(oOaUrl)}" target="_blank" rel="noopener" title="Open access PDF">${lockIcon(true)} OA</a>` : ""}
              ${oUrl
                ? ` · <a href="${escapeHtml(oUrl)}" target="_blank" rel="noopener" title="${oOaUrl ? "DOI page" : "Publisher page (likely paywalled)"}">${oOaUrl ? "" : lockIcon(false) + " "}${escapeHtml(p.doi_o)}</a>`
                : oFallbackUrl
                ? ` · <a href="${escapeHtml(oFallbackUrl)}" target="_blank" rel="noopener" title="OpenAlex record">OpenAlex ↗</a>`
                : ""}
            </div>
            ${!p.doi_o ? `<div class="evidence">No registered DOI for the original — verify using title, author, and year.</div>` : ""}
            ${p.link_evidence ? `<div class="evidence">Evidence: ${escapeHtml(p.link_evidence)}</div>` : ""}
          </div>
          ${_codedOriginalsBlock(p)}
          <div class="choices">
            <button class="choice success" data-original="correct">Correct match</button>
            <button class="choice danger" data-original="wrong">Wrong paper</button>
            <button class="choice warn" data-original="unsure">Can't tell</button>
          </div>
        </div>
      </div>

      <!-- Original correction panel — lives BETWEEN gates, not inside Gate 2 body -->
      <div id="original-correction" class="hidden" style="margin:0.5rem 0 0.75rem;padding:1rem 1.1rem;background:var(--bg-alt);border-radius:10px;border:1px solid var(--rule)">
        <div style="display:flex;align-items:baseline;gap:0.5rem;margin-bottom:0.75rem">
          <span style="font-size:0.9rem;font-weight:600;color:var(--ink)">Suggest the correct paper</span>
          <span style="font-size:0.78rem;color:var(--muted)">(optional — you can skip this)</span>
        </div>
        ${onboarding ? "" : `<p class="pr-oc-hint">Add it and you'll check its outcome. Without one, no outcome is needed.</p>`}
        <div id="oc-form">
          <label style="font-size:0.8rem;color:var(--muted);display:block;margin-bottom:0.2rem">DOI or URL</label>
          <input id="corrected-doi-input" type="text" placeholder="e.g. https://doi.org/10.1000/xyz"
            style="width:100%;box-sizing:border-box;padding:0.4rem 0.65rem;font-size:0.85rem;border:1px solid var(--rule);border-radius:6px;background:var(--bg);color:var(--ink);margin-bottom:0.55rem;outline:none">
          <label style="font-size:0.8rem;color:var(--muted);display:block;margin-bottom:0.2rem">Study title</label>
          <input id="corrected-study-input" type="text" placeholder="e.g. Smith et al. (2018) — The effect of..."
            style="width:100%;box-sizing:border-box;padding:0.4rem 0.65rem;font-size:0.85rem;border:1px solid var(--rule);border-radius:6px;background:var(--bg);color:var(--ink);margin-bottom:0.75rem;outline:none">
          <div style="display:flex;gap:0.6rem;align-items:center">
            <button id="oc-save-btn" class="btn-primary" style="font-size:0.82rem;padding:0.35rem 1rem">Save suggestion</button>
            <button id="oc-skip-btn" class="ghost-btn" style="font-size:0.82rem;padding:0.35rem 0.85rem;color:var(--muted)">Skip</button>
          </div>
        </div>
        <div id="oc-saved-confirm" class="hidden" style="font-size:0.85rem;color:var(--green)">✓ Suggestion saved — <button class="link-btn" id="oc-edit-btn" style="font-size:0.82rem">edit</button></div>
      </div>

      ${onboarding ? "" : _extraOriginalsBlock(p)}

      <div class="gate hidden" id="gate-3">
        <div class="gate-header-row">
          <h3><span class="gate-num">iii.</span>Outcome check</h3>
          <span class="gate-chip hidden"></span>
          <button class="gate-change-btn link-btn hidden">change ↩</button>
        </div>
        <div class="gate-body">
          <p class="question">${gate3Question}</p>
          <div class="outcome-info">
            <span class="outcome-label ${escapeHtml(outcomeLabel)}">${p.outcome ? escapeHtml(fmtOutcome(outcomeLabel)) : "No outcome extracted"}</span>
            <div class="outcome-quote-wrap">
              <div class="outcome-quote${hasQuote ? "" : " hidden"}" id="outcome-quote-text">${hasQuote ? `"${escapeHtml(p.outcome_phrase)}"` : ""}</div>
              ${hasQuote ? "" : '<p id="outcome-quote-empty" style="margin:0.4rem 0"><em>No outcome quote was extracted.</em></p>'}
              <textarea class="outcome-quote-edit hidden" id="outcome-quote-edit" rows="3"></textarea>
              <button class="link-btn small" id="edit-quote-btn">edit / extend quote</button>
              <label class="outcome-quote-source-row hidden" id="outcome-quote-source-row">
                <span>Where is the new quote from?</span>
                <select class="admin-select repro-quote-source" id="outcome-quote-source"></select>
              </label>
            </div>
          </div>
          <div id="replication-outcome">
            <div class="choices">
              <button class="choice success" data-outcome="correct">Looks right</button>
              <button class="choice success" data-outcome="correct" data-quote-fix="1"
                      title="The outcome is right, but the quote doesn't show it. You'll improve the quote next.">Right outcome, better quote</button>
              <button class="choice danger" data-outcome="wrong">Mischaracterised</button>
              <button class="choice warn" data-outcome="unsure">Can't tell</button>
            </div>
            <div class="outcome-correction hidden" id="outcome-correction">
              <p id="outcome-correction-label" class="outcome-correction-label">What is the correct outcome?</p>
              <p id="outcome-correction-hint" class="outcome-correction-hint">Same outcome, weak quote? Use “Right outcome, better quote” instead.</p>
              ${_replicationCorrectionChoices()}
            </div>
          </div>
          <div class="repro-outcome hidden" id="repro-outcome">
            ${_reproAxisBlock({
              key: "comp", attr: "data-repro-comp", values: _REPRO_COMPUTATION,
              eyebrow: "Computation", label: "Did the analysis run and reproduce?",
              extracted: p.outcome_computation,
              quote: p.outcome_computational_quote, source: p.out_quote_computational_source,
            })}
            ${_reproAxisBlock({
              key: "robust", attr: "data-repro-robust", values: _REPRO_ROBUSTNESS,
              eyebrow: "Robustness", label: "Did the substantive conclusion hold up?",
              extracted: p.outcome_robustness,
              quote: p.outcome_robustness_quote, source: p.out_quote_robust_source,
            })}
          </div>
          ${isHard ? `
          <label class="no-access-row">
            <input type="checkbox" id="no-access-cb">
            <span>I cannot access this article — send it to the review team</span>
          </label>` : ""}
        </div>
      </div>

      <div class="note-section">
        <button class="note-toggle" id="note-toggle-btn" type="button">
          <span class="note-toggle-icon">＋</span> Add a note <span class="note-pts">(+3 pts)</span>
        </button>
        <div class="note-body hidden">
          <textarea class="comment" placeholder="Optional notes / why?"></textarea>
        </div>
      </div>

      <div class="actions">
        <span class="shortcut-hint">↵ submit · ⌘↵ from notes</span>
        <button class="btn-primary" id="submit-btn" disabled>Submit</button>
      </div>
    </div>
  `;

  container.querySelectorAll(".choice").forEach((b) => (b.onclick = () => onChoice(b)));
  container.querySelector(".comment").oninput = (e) => (state.judgement.comment = e.target.value);
  container.querySelector("#submit-btn").onclick = onboarding ? submitOnboarding : guardedSubmit;

  // Hard-mode "I cannot access this article" — checking it lets the validator
  // report the record (no judgement / no points) instead of judging it.
  const noAccessCb = container.querySelector("#no-access-cb");
  if (noAccessCb) {
    noAccessCb.onchange = () => {
      state.judgement.no_access = noAccessCb.checked;
      const gate3 = container.querySelector("#gate-3");
      if (gate3) gate3.classList.toggle("no-access-on", noAccessCb.checked);
      const btn = container.querySelector("#submit-btn");
      if (btn) btn.textContent = noAccessCb.checked ? "Report — can't access" : "Submit";
      updateSubmitState(container.querySelector(".pair-body"));
    };
  }

  const noteToggleBtn = container.querySelector("#note-toggle-btn");
  const noteBody = container.querySelector(".note-body");
  noteToggleBtn.addEventListener("click", () => {
    const open = noteBody.classList.toggle("hidden") === false;
    noteToggleBtn.querySelector(".note-toggle-icon").textContent = open ? "−" : "＋";
    if (open) container.querySelector(".comment").focus();
  });

  const skipBtn = container.querySelector("#skip-btn");
  if (skipBtn) skipBtn.onclick = onSkip;

  wireEditButtons(container, p);
  if (!onboarding) _wireExtraOriginals(container);

  // Wire original correction panel
  const doiInput      = container.querySelector("#corrected-doi-input");
  const studyInput    = container.querySelector("#corrected-study-input");
  const ocPanel       = container.querySelector("#original-correction");
  const ocSaveBtn     = container.querySelector("#oc-save-btn");
  const ocSkipBtn     = container.querySelector("#oc-skip-btn");
  const ocConfirm     = container.querySelector("#oc-saved-confirm");
  const ocEditBtn     = container.querySelector("#oc-edit-btn");
  const gate3         = container.querySelector("#gate-3");

  const ocForm = ocPanel?.querySelector("#oc-form");

  function ocShowForm() {
    if (ocForm)    ocForm.classList.remove("hidden");
    if (ocConfirm) ocConfirm.classList.add("hidden");
  }

  function _revealGate3() {
    if (gate3) gate3.classList.remove("hidden");
  }

  const pairBody = container.querySelector(".pair-body");
  if (doiInput)   doiInput.oninput   = () => { state.judgement.corrected_doi_o   = doiInput.value.trim()   || null; updateSubmitState(pairBody); };
  if (studyInput) studyInput.oninput = () => { state.judgement.corrected_study_o = studyInput.value.trim() || null; updateSubmitState(pairBody); };

  if (ocSaveBtn) {
    ocSaveBtn.onclick = () => {
      state.judgement.corrected_doi_o   = doiInput?.value.trim()   || null;
      state.judgement.corrected_study_o = studyInput?.value.trim() || null;
      const replaced = state.judgement.corrected_doi_o || state.judgement.corrected_study_o;
      if (!replaced && !onboarding && !state.assignment) {
        if (ocPanel) ocPanel.classList.add("hidden");
        updateSubmitState(container.querySelector(".pair-body"));
        return;
      }
      if (ocForm)    ocForm.classList.add("hidden");
      if (ocConfirm) ocConfirm.classList.remove("hidden");
      _revealGate3();
      updateSubmitState(container.querySelector(".pair-body"));
    };
  }

  if (ocSkipBtn) {
    ocSkipBtn.onclick = () => {
      state.judgement.corrected_doi_o   = null;
      state.judgement.corrected_study_o = null;
      if (doiInput)   doiInput.value   = "";
      if (studyInput) studyInput.value = "";
      if (ocPanel)    ocPanel.classList.add("hidden");
      if (onboarding || state.assignment) _revealGate3();
      updateSubmitState(container.querySelector(".pair-body"));
    };
  }

  if (ocEditBtn) {
    ocEditBtn.onclick = () => {
      ocShowForm();
      // Hide gate 3 again and reset its answer so the validator
      // reconsiders the outcome with the updated paper in mind.
      if (gate3) {
        gate3.classList.add("hidden");
        unanswerGate(gate3);
      }
      state.judgement.outcome = null;
      state.judgement.outcome_quote_fix = false;
      state.judgement.corrected_outcome = null;
      state.judgement.repro_computation = null;
      state.judgement.repro_robustness = null;
      state.judgement.repro_computation_check = null;
      state.judgement.repro_robustness_check = null;
      const cr = container.querySelector("#outcome-correction");
      if (cr) cr.classList.add("hidden");
      updateSubmitState(container.querySelector(".pair-body"));
    };
  }

  // Click answered gate header to toggle its body open/closed
  container.querySelectorAll(".gate-header-row").forEach((row) => {
    row.addEventListener("click", () => {
      const gate = row.closest(".gate");
      if (!gate.classList.contains("gate-answered")) return;
      const body = gate.querySelector(".gate-body");
      const changeBtn = gate.querySelector(".gate-change-btn");
      const opening = !body.classList.contains("open");
      body.classList.toggle("open", opening);
      if (changeBtn) changeBtn.textContent = opening ? "collapse ↑" : "change ↩";
    });
  });
}

function wireEditButtons(container, p) {
  const fixTitleBtn = container.querySelector("#fix-title-btn");
  if (fixTitleBtn) {
    const titleText = container.querySelector("#title-text");
    const titleEdit = container.querySelector("#title-edit");
    const _saveTitle = () => {
      if (titleEdit.classList.contains("hidden")) return;
      const v = titleEdit.value.trim();
      state.judgement.corrected_study_r = v && v !== (p.title_r || "").trim() ? v : null;
      if (titleText) titleText.textContent = state.judgement.corrected_study_r || p.title_r || "(untitled)";
      titleEdit.classList.add("hidden");
      fixTitleBtn.textContent = state.judgement.corrected_study_r ? "fix typo (✓ edited)" : "fix typo";
    };
    fixTitleBtn.onclick = () => {
      if (titleEdit.classList.contains("hidden")) {
        titleEdit.value = state.judgement.corrected_study_r || p.title_r || "";
        titleEdit.classList.remove("hidden");
        fixTitleBtn.textContent = "save title";
        titleEdit.focus();
        titleEdit.select();
      } else {
        _saveTitle();
      }
    };
    // Auto-save when the user clicks/tabs away from the field.
    titleEdit.addEventListener("blur", (e) => {
      if (e.relatedTarget === fixTitleBtn) return;
      _saveTitle();
    });
  }

  const suggestUrlBtn = container.querySelector("#suggest-url-r-btn");
  if (suggestUrlBtn) {
    const urlEdit = container.querySelector("#url-r-edit");
    const _origUrl = (p.url_r || "").trim();
    const _saveUrl = () => {
      if (urlEdit.classList.contains("hidden")) return;
      const v = urlEdit.value.trim();
      // Keep any non-empty value that differs from the current link; the admin
      // reviews and sanitises suggestions, so don't silently drop edge cases.
      state.judgement.corrected_url_r = v && v !== _origUrl ? v : null;
      urlEdit.classList.add("hidden");
      suggestUrlBtn.textContent = state.judgement.corrected_url_r ? "suggest link (✓ edited)" : "suggest link";
    };
    suggestUrlBtn.onclick = () => {
      if (urlEdit.classList.contains("hidden")) {
        urlEdit.value = state.judgement.corrected_url_r || _origUrl || "";
        urlEdit.classList.remove("hidden");
        suggestUrlBtn.textContent = "save link";
        urlEdit.focus();
        urlEdit.select();
      } else {
        _saveUrl();
      }
    };
    // Auto-save when the user clicks/tabs away from the field.
    urlEdit.addEventListener("blur", (e) => {
      if (e.relatedTarget === suggestUrlBtn) return;
      _saveUrl();
    });
  }

  const pubDoiBtn = container.querySelector("#doi-r-published-btn");
  if (pubDoiBtn) {
    const pubDoiEdit = container.querySelector("#doi-r-published-edit");
    const pubDoiHint = container.querySelector("#doi-r-published-hint");
    const _savePubDoi = () => {
      if (pubDoiEdit.classList.contains("hidden")) return;
      // Net-new data (no extracted value to compare against): keep any non-empty
      // DOI; the admin verifies it during review. Accept a pasted DOI *link* by
      // stripping the resolver prefix — the pipeline stores bare DOIs.
      const v = pubDoiEdit.value.trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:)\s*/i, "");
      state.judgement.doi_r_published = v || null;
      pubDoiEdit.classList.add("hidden");
      pubDoiHint.classList.add("hidden");
      pubDoiBtn.textContent = state.judgement.doi_r_published ? "published DOI (✓ added)" : "published DOI";
    };
    pubDoiBtn.onclick = () => {
      if (pubDoiEdit.classList.contains("hidden")) {
        pubDoiEdit.value = state.judgement.doi_r_published || "";
        pubDoiHint.classList.remove("hidden");
        pubDoiEdit.classList.remove("hidden");
        pubDoiBtn.textContent = "save published DOI";
        pubDoiEdit.focus();
      } else {
        _savePubDoi();
      }
    };
    // Auto-save when the user clicks/tabs away from the field.
    pubDoiEdit.addEventListener("blur", (e) => {
      if (e.relatedTarget === pubDoiBtn) return;
      _savePubDoi();
    });
  }

  const editAbstractBtn = container.querySelector("#edit-abstract-btn");
  const abstractEdit = container.querySelector("#abstract-edit");
  const abstractText = container.querySelector("#abstract-text");
  const _saveAbstract = () => {
    if (abstractEdit.classList.contains("hidden")) return;
    const v = abstractEdit.value.trim();
    if (!v) {
      // Block saving an empty abstract — shake the button and hint
      editAbstractBtn.classList.add("unsaved-shake");
      editAbstractBtn.addEventListener("animationend", () => editAbstractBtn.classList.remove("unsaved-shake"), { once: true });
      const existing = container.querySelector(".abstract-empty-hint");
      if (!existing) {
        const hint = document.createElement("div");
        hint.className = "abstract-empty-hint unsaved-hint";
        hint.textContent = "The abstract cannot be empty. Add the text before saving.";
        abstractEdit.insertAdjacentElement("afterend", hint);
        setTimeout(() => hint.remove(), 5000);
      }
      return;
    }
    state.judgement.edited_abstract = v && v !== (p.abstract_r || "").trim() ? v : null;
    abstractText.textContent = v;
    abstractText.classList.remove("hidden");
    abstractEdit.classList.add("hidden");
    editAbstractBtn.textContent = state.judgement.edited_abstract ? "edit abstract (✓ edited)" : "edit abstract";
    // Each edited quote's suggested source is checked against this abstract, the
    // paper review table's included.
    container.querySelectorAll('#outcome-quote-source, [data-repro-source], [data-pr-input="source"]')
      .forEach((sel) => sel.dispatchEvent(new CustomEvent("quote-source:draw")));
  };
  editAbstractBtn.onclick = () => {
    if (abstractEdit.classList.contains("hidden")) {
      // Seed from the already-saved edit so reopening to fix more builds on it;
      // fall back to the extracted abstract only before any edit exists.
      abstractEdit.value = state.judgement.edited_abstract || p.abstract_r || "";
      abstractEdit.style.height = abstractText.offsetHeight + "px";
      abstractText.classList.add("hidden");
      abstractEdit.classList.remove("hidden");
      editAbstractBtn.textContent = "save edited abstract";
      abstractEdit.focus();
    } else {
      _saveAbstract();
    }
  };
  // Auto-save when the user clicks/tabs away from the field. If it's empty the
  // save is blocked (the field stays open with the hint), same as the button.
  abstractEdit.addEventListener("blur", (e) => {
    if (e.relatedTarget === editAbstractBtn) return;
    _saveAbstract();
  });

  const seniorRejectBtn = container.querySelector("#senior-reject-btn");
  if (seniorRejectBtn) {
    seniorRejectBtn.onclick = async () => {
      const notes = container.querySelector("#senior-reject-notes")?.value.trim() || null;
      seniorRejectBtn.disabled = true;
      seniorRejectBtn.textContent = "Rejecting…";
      try {
        const resp = await api("/senior-reject", "POST", {
          record_id:       String(p.record_id),
          validator_notes: notes,
        });
        showToast(resp.points_earned, "pts — rejected");
        await loadNextPair();
      } catch (e) {
        seniorRejectBtn.disabled = false;
        seniorRejectBtn.textContent = "✗ Reject — does not meet FLoRA inclusion criteria";
        await showAlert("Error: " + e.message);
      }
    };
  }

  const editQuoteBtn = container.querySelector("#edit-quote-btn");
  if (editQuoteBtn) {
    const quoteText    = container.querySelector("#outcome-quote-text");
    const quoteEdit    = container.querySelector("#outcome-quote-edit");
    const sourceRow    = container.querySelector("#outcome-quote-source-row");
    // Where the edited quote is from, asked as each reproduction axis asks it.
    const drawSource   = _wireEditedQuoteSource(p, {
      row: sourceRow, sel: container.querySelector("#outcome-quote-source"), editor: quoteEdit,
      quoteKey: "edited_outcome_quote", sourceKey: "edited_out_quote_source",
      extracted: p.outcome_phrase,
    });

    // Saves the edit and closes the editor. `answer` is false when the save is a
    // side effect — focus leaving the textarea, or a choice being clicked — rather
    // than the "save edited quote" press: only that press may complete "Right
    // outcome, better quote" or say what it still needs. Completing it on a side
    // effect collapsed the gate under a click meant for another choice, and the
    // judgement went out as the choice the validator was leaving.
    const _saveQuote = ({ answer = true } = {}) => {
      if (quoteEdit.classList.contains("hidden")) return;
      const v = quoteEdit.value.trim();
      state.judgement.edited_outcome_quote = v && v !== (p.outcome_phrase || "").trim() ? v : null;
      // A source belongs to the edited quote: none is left once that goes.
      if (!state.judgement.edited_outcome_quote) state.judgement.edited_out_quote_source = null;
      const emptyMsg = container.querySelector("#outcome-quote-empty");
      if (quoteText) {
        quoteText.textContent = v ? `"${v}"` : "";
        if (v) {
          quoteText.classList.remove("hidden");
          if (emptyMsg) emptyMsg.classList.add("hidden");
        } else {
          quoteText.classList.add("hidden");
          if (emptyMsg) emptyMsg.classList.remove("hidden");
        }
      }
      quoteEdit.classList.add("hidden");
      drawSource();

      // Editing the quote is independent of the outcome judgement (for both
      // replication and reproduction). Just record the edit and update the button —
      // the validator still judges the outcome via the normal buttons. Confirming
      // "Looks right" with an edited quote stays a CORRECT outcome, not a
      // mischaracterisation (that only happens if they actually pick "Mischaracterised").
      editQuoteBtn.textContent = state.judgement.edited_outcome_quote ? "edit quote (✓ edited)" : "edit / extend quote";

      // If the outcome was already confirmed before this edit, refresh its chip so the
      // "✎ quote edited" tag appears (or disappears on revert) in the reverse order too.
      // Update the chip in place — don't call answerGate, which would collapse the gate
      // body the validator has open for editing.
      const gate3 = container.querySelector("#gate-3");
      if (gate3 && gate3.classList.contains("gate-answered") &&
          state.judgement.outcome && state.judgement.outcome !== "wrong") {
        const sel  = gate3.querySelector(".choice.selected[data-outcome]");
        const chip = gate3.querySelector(".gate-chip");
        if (sel && chip) {
          const cls = getAnswerClass(sel);
          chip.textContent = getAnswerLabel(sel);
          chip.className = `gate-chip${cls ? " " + cls : ""}`;
        }
      }

      // "Right outcome, better quote" waits for the quote: answer the gate once it
      // has one, or reopen it and say what is still missing.
      if (answer && gate3 && state.judgement.outcome_quote_fix) {
        const sel = gate3.querySelector(".choice.selected[data-quote-fix]");
        if (sel && _hasBetterQuote(state.judgement, p)) {
          answerGate(gate3, getAnswerLabel(sel), getAnswerClass(sel));
          // Left open, as "change ↩" leaves it, so the new quote's source picker is
          // seen: collapsed, the gate would hide it the moment it appears.
          if (sourceRow && !sourceRow.classList.contains("hidden")) {
            gate3.querySelector(".gate-body")?.classList.add("open");
            const changeBtn = gate3.querySelector(".gate-change-btn");
            if (changeBtn) changeBtn.textContent = "collapse ↑";
          }
        } else {
          _reopenGate(gate3);
          showToast("Change the quote's wording to continue, or choose “Looks right” if it already shows the outcome.");
        }
      } else if (gate3 && state.judgement.outcome_quote_fix &&
                 !_hasBetterQuote(state.judgement, p)) {
        // A side-effect save that took the better quote away (reverted, reworded
        // back) must not leave a collapsed gate over a Submit that is now off.
        _reopenGate(gate3);
      }

      updateSubmitState(container.querySelector(".pair-body"));
    };

    editQuoteBtn.onclick = () => {
      if (quoteEdit.classList.contains("hidden")) {
        // Seed from the already-saved edit so repeated extensions build on each
        // other; fall back to the extracted quote only before any edit exists.
        quoteEdit.value = state.judgement.edited_outcome_quote || p.outcome_phrase || "";
        if (quoteText) quoteText.classList.add("hidden");
        quoteEdit.classList.remove("hidden");
        sourceRow?.classList.add("hidden");
        editQuoteBtn.textContent = "save edited quote";
        quoteEdit.focus();
      } else {
        _saveQuote();
      }
    };

    // Auto-save when the user clicks/tabs away from the textarea. If focus is
    // moving to the edit/save button, let its own click toggle handle the save
    // so we don't run it twice.
    quoteEdit.addEventListener("blur", (e) => {
      if (e.relatedTarget === editQuoteBtn) return;
      _saveQuote({ answer: false });
    });
    // How onChoice and the submit guard end the edit before acting on a click.
    quoteEdit.addEventListener("quote:commit", () => _saveQuote({ answer: false }));
    // Pressing any button or link would blur the textarea before the click lands,
    // and closing the editor on that blur moves the page by the textarea's height,
    // so the click then misses its target. Keep the focus here instead; the click's
    // own handler commits the edit once it has arrived. That includes "save edited
    // quote" itself: Safari and Firefox on macOS do not focus a clicked button, so
    // the blur's relatedTarget check above cannot recognise it, and the blur-save
    // then closed the editor that the click reopened — the save never completed.
    container.querySelector(".pair-body")?.addEventListener("mousedown", (e) => {
      if (!quoteEdit.classList.contains("hidden") && e.target.closest("button, a")) e.preventDefault();
    });
    drawSource();
  }

  // Reproduction axes: one quote + source per axis, edited independently. Simpler
  // than the replication editor above — these sit outside #gate-3 .choices, so the
  // choice-locking that editor needs does not apply, and each axis's evidence is
  // its own field rather than a correction to a shared one.
  const _AXIS_STATE = {
    comp:   { quote: "edited_computational_quote", source: "edited_computational_source",
              extracted: "outcome_computational_quote" },
    robust: { quote: "edited_robustness_quote",    source: "edited_robustness_source",
              extracted: "outcome_robustness_quote" },
  };

  container.querySelectorAll("[data-repro-quote-edit]").forEach((btn) => {
    const key = btn.dataset.reproQuoteEdit;
    const keys = _AXIS_STATE[key];
    if (!keys) return;
    const display = container.querySelector(`#repro-quote-${key}`);
    const edit    = container.querySelector(`#repro-quote-edit-${key}`);
    if (!display || !edit) return;
    // The extracted quote's source, read-only, for as long as that quote is what the
    // axis shows; an edited quote has the picker instead.
    const extractedSource = container.querySelector(`#repro-extracted-source-${key}`);
    const drawSource = _wireEditedQuoteSource(p, {
      row: container.querySelector(`#repro-quote-source-row-${key}`),
      sel: container.querySelector(`#repro-quote-source-${key}`), editor: edit,
      quoteKey: keys.quote, sourceKey: keys.source, extracted: p[keys.extracted],
      onDraw: (picking) => extractedSource?.classList.toggle("hidden",
        picking || !edit.classList.contains("hidden") || display.classList.contains("hidden")),
    });

    const _save = () => {
      if (edit.classList.contains("hidden")) return;
      const v = edit.value.trim();
      const original = (p[keys.extracted] || "").trim();
      // Null means "unchanged", so an edit matching the extractor's is not a
      // correction. An emptied box IS a change, but we do not send '' — clearing
      // an axis quote is an admin action, not a validator one.
      state.judgement[keys.quote] = v && v !== original ? v : null;
      // A source belongs to the edited quote: none is left once that goes.
      if (!state.judgement[keys.quote]) state.judgement[keys.source] = null;
      display.textContent = v ? `"${v}"` : "";
      display.classList.toggle("hidden", !v);
      edit.classList.add("hidden");
      drawSource();
      btn.textContent = state.judgement[keys.quote]
        ? "edit quote (✓ edited)" : (v ? "edit / extend quote" : "add a quote");
      updateSubmitState(container.querySelector(".pair-body"));
    };

    btn.onclick = () => {
      if (edit.classList.contains("hidden")) {
        edit.value = state.judgement[keys.quote] || p[keys.extracted] || "";
        display.classList.add("hidden");
        edit.classList.remove("hidden");
        drawSource();
        btn.textContent = "save edited quote";
        edit.focus();
      } else {
        _save();
      }
    };
    edit.addEventListener("blur", (e) => {
      if (e.relatedTarget === btn) return;
      _save();
    });
    drawSource();
  });
}

function onChoice(btn) {
  // A choice clicked while the outcome quote editor is open ends the edit first —
  // the text is kept — and then counts as the choice it is. (These clicks used to
  // be refused, but the blur that closed the editor moved the page, so the refused
  // click was usually lost rather than refused.)
  btn.closest(".pair-body")?.querySelector("#outcome-quote-edit:not(.hidden)")
    ?.dispatchEvent(new CustomEvent("quote:commit"));

  const pairBody = btn.closest(".pair-body");
  const parent = btn.parentElement;
  const gate = btn.closest(".gate");
  const wasAnswered = gate.classList.contains("gate-answered");

  parent.querySelectorAll(".choice").forEach((b) => b.classList.remove("selected"));
  btn.classList.add("selected");

  if (btn.dataset.type) {
    state.judgement.type = btn.dataset.type;
    if (btn.dataset.type === "not_validation") {
      const g2 = pairBody.querySelector("#gate-2");
      const g3 = pairBody.querySelector("#gate-3");
      unanswerGate(g2); g2.classList.add("hidden");
      unanswerGate(g3); g3.classList.add("hidden");
      // Neither type has no original at all; the entries stay but are not sent.
      pairBody.querySelector("#extra-originals")?.classList.add("hidden");
      state.judgement.original = null;
      state.judgement.outcome = null;
      state.judgement.outcome_quote_fix = false;
      state.judgement.corrected_outcome = null;
      state.judgement.repro_computation = null;
      state.judgement.repro_robustness = null;
      state.judgement.repro_computation_check = null;
      state.judgement.repro_robustness_check = null;
    } else {
      if (wasAnswered) {
        unanswerGate(pairBody.querySelector("#gate-2"));
        unanswerGate(pairBody.querySelector("#gate-3"));
        pairBody.querySelector("#gate-3").classList.add("hidden");
        const cr = pairBody.querySelector("#outcome-correction");
        if (cr) cr.classList.add("hidden");
      }
      // Outcome taxonomy differs by type — clear any prior outcome picks and
      // switch gate-3 between the replication and reproduction selectors.
      state.judgement.outcome = null;
      state.judgement.outcome_quote_fix = false;
      state.judgement.corrected_outcome = null;
      state.judgement.repro_computation = null;
      state.judgement.repro_robustness = null;
      state.judgement.repro_computation_check = null;
      state.judgement.repro_robustness_check = null;
      pairBody.querySelectorAll("#gate-3 .choice.selected").forEach(b => b.classList.remove("selected"));
      _applyOutcomeMode(pairBody);
      pairBody.querySelector("#gate-2").classList.remove("hidden");
    }
    pairBody.querySelector(".comment").classList.remove("hidden");
  } else if (btn.dataset.original) {
    state.judgement.original = btn.dataset.original;
    // Whatever the answer: a correct original can still have siblings.
    pairBody.querySelector("#extra-originals")?.classList.remove("hidden");
    if (wasAnswered) {
      unanswerGate(pairBody.querySelector("#gate-3"));
      state.judgement.outcome = null;
      state.judgement.outcome_quote_fix = false;
      state.judgement.corrected_outcome = null;
      state.judgement.repro_computation = null;
      state.judgement.repro_robustness = null;
      state.judgement.repro_computation_check = null;
      state.judgement.repro_robustness_check = null;
      const cr = pairBody.querySelector("#outcome-correction");
      if (cr) cr.classList.add("hidden");
    }
    // Show / hide original correction panel
    const oc = pairBody.querySelector("#original-correction");
    if (oc) {
      const show = btn.dataset.original === "wrong";
      oc.classList.toggle("hidden", !show);
      if (!show) {
        state.judgement.corrected_doi_o   = null;
        state.judgement.corrected_study_o = null;
        const doi = oc.querySelector("#corrected-doi-input");
        const study = oc.querySelector("#corrected-study-input");
        if (doi)   doi.value   = "";
        if (study) study.value = "";
      } else if (!state.judgement.corrected_doi_o && !state.judgement.corrected_study_o) {
        // Correction was cleared (user changed away and came back) — reset to form state
        const ocForm    = oc.querySelector("#oc-form");
        const ocConfirm = oc.querySelector("#oc-saved-confirm");
        if (ocForm)    ocForm.classList.remove("hidden");
        if (ocConfirm) ocConfirm.classList.add("hidden");
      }
    }
    // Show gate-3 immediately unless "wrong paper" is selected and the
    // suggestion panel is still open (not yet saved or skipped).
    const gate3 = pairBody.querySelector("#gate-3");
    if (btn.dataset.original === "wrong") {
      const ocPanel   = pairBody.querySelector("#original-correction");
      const ocConfirm = pairBody.querySelector("#oc-saved-confirm");
      const saved     = ocConfirm && !ocConfirm.classList.contains("hidden");
      if (_wrongPaperHasNoOutcome(pairBody)) {
        // No paper, no outcome: only a saved replacement has one to check.
        const replaced = saved && (state.judgement.corrected_doi_o || state.judgement.corrected_study_o);
        gate3.classList.toggle("hidden", !replaced);
      } else if (saved || !ocPanel || ocPanel.classList.contains("hidden")) {
        gate3.classList.remove("hidden");
      }
      // else leave gate-3 hidden — save/skip handlers will reveal it
    } else {
      gate3.classList.remove("hidden");
    }
  } else if (btn.dataset.outcome) {
    state.judgement.outcome = btn.dataset.outcome;
    state.judgement.outcome_quote_fix = !!btn.dataset.quoteFix;
    state.judgement.corrected_outcome = null;
    // "Mischaracterised" is not an answer until its category is picked; a chip
    // left from an earlier answer would claim otherwise.
    if (btn.dataset.outcome === "wrong") _reopenGate(gate);
    const correctionRow = pairBody.querySelector("#outcome-correction");
    if (correctionRow) {
      const show = btn.dataset.outcome === "wrong";
      correctionRow.classList.toggle("hidden", !show);
      correctionRow.querySelectorAll(".choice").forEach(b => b.classList.remove("selected"));
      if (show) {
        const lbl = correctionRow.querySelector("#outcome-correction-label");
        if (lbl) lbl.textContent = "What is the correct outcome?";
      }
    }
  } else if (btn.dataset.correctOutcome) {
    state.judgement.corrected_outcome = btn.dataset.correctOutcome;
    pairBody.querySelectorAll("[data-correct-outcome]").forEach(b => b.classList.remove("selected"));
    btn.classList.add("selected");
    updateSubmitState(pairBody);
    // Now that the correct outcome is chosen, collapse gate-3.
    const correctMap = { successful: "Success", failed: "Failed", mixed: "Mixed",
                         [_FLAWED_OUTCOME]: "Successful but flawed", uninformative: "Uninformative",
                         "descriptive only": "Descriptive only",
                         cannot_be_determined: "Cannot be determined" };
    const label = `Mischaracterised → ${correctMap[btn.dataset.correctOutcome] || btn.dataset.correctOutcome}`;
    clearTimeout(_chipTimer);
    _chipTimer = setTimeout(() => answerGate(gate, label, "danger"), 300);
    return;
  } else if (btn.dataset.reproAxis) {
    const key = btn.dataset.reproAxis;
    const action = btn.dataset.reproAction;
    const isComp = key === "comp";
    const valueField = isComp ? "repro_computation" : "repro_robustness";
    const checkField = isComp ? "repro_computation_check" : "repro_robustness_check";
    const correction = pairBody.querySelector(`#repro-correction-${key}`);
    state.judgement[checkField] = action;
    state.judgement.corrected_outcome = null;

    if (action === "correct") {
      state.judgement[valueField] = btn.dataset.reproExtracted || null;
      correction?.classList.add("hidden");
    } else if (action === "unsure") {
      state.judgement[valueField] = "cannot_be_determined";
      correction?.classList.add("hidden");
    } else {
      state.judgement[valueField] = null;
      correction?.classList.remove("hidden");
      correction?.querySelectorAll(".choice.selected").forEach(b => b.classList.remove("selected"));
      updateSubmitState(pairBody);
      return;
    }

    updateSubmitState(pairBody);
    const comp = state.judgement.repro_computation;
    const rob = state.judgement.repro_robustness;
    if (comp && rob) {
      const checks = [state.judgement.repro_computation_check, state.judgement.repro_robustness_check];
      const chipClass = checks.includes("unsure") ? "warn" : checks.includes("wrong") ? "danger" : "success";
      clearTimeout(_chipTimer);
      _chipTimer = setTimeout(
        () => answerGate(gate, `${fmtOutcome(comp)} · ${fmtOutcome(rob)}`, chipClass), 300);
    }
    return;
  } else if (btn.dataset.reproComp || btn.dataset.reproRobust) {
    // A correction option within one axis. Keep the two judgements independent
    // and mark the corresponding review control as "Mischaracterised".
    const isComp = !!btn.dataset.reproComp;
    const key = isComp ? "comp" : "robust";
    if (isComp) {
      state.judgement.repro_computation = btn.dataset.reproComp;
      state.judgement.repro_computation_check = "wrong";
    } else {
      state.judgement.repro_robustness = btn.dataset.reproRobust;
      state.judgement.repro_robustness_check = "wrong";
    }
    state.judgement.corrected_outcome = null;
    pairBody.querySelector(`[data-repro-axis="${key}"][data-repro-action="wrong"]`)?.classList.add("selected");
    const comp = state.judgement.repro_computation, rob = state.judgement.repro_robustness;
    updateSubmitState(pairBody);
    if (comp && rob) {
      const checks = [state.judgement.repro_computation_check, state.judgement.repro_robustness_check];
      const chipClass = checks.includes("unsure") ? "warn" : checks.includes("wrong") ? "danger" : "success";
      clearTimeout(_chipTimer);
      _chipTimer = setTimeout(
        () => answerGate(gate, `${fmtOutcome(comp)} · ${fmtOutcome(rob)}`, chipClass), 300);
    }
    return;
  }

  updateSubmitState(pairBody);
  clearTimeout(_chipTimer);
  // Keep gate-3 open after "Mischaracterised" so the user can pick the correct
  // outcome inline; it collapses once they do (handled in the branch above).
  if (btn.dataset.outcome === "wrong") return;
  // "Right outcome, better quote" is answered by the quote, not the click: open
  // the editor, and let saving the edit collapse the gate (see _saveQuote). The
  // gate is reopened first, so a chip left by an earlier answer cannot stand in
  // for the quote this one still needs.
  if (btn.dataset.quoteFix && !_hasBetterQuote(state.judgement, state.currentPair)) {
    _reopenGate(gate);
    const editor = pairBody.querySelector("#outcome-quote-edit");
    if (editor?.classList.contains("hidden")) pairBody.querySelector("#edit-quote-btn")?.click();
    return;
  }
  _chipTimer = setTimeout(() => answerGate(gate, getAnswerLabel(btn), getAnswerClass(btn)), 300);
}

function answerGate(gate, label, cls) {
  gate.classList.add("gate-answered");
  const chip = gate.querySelector(".gate-chip");
  if (chip) {
    chip.textContent = label;
    chip.className = `gate-chip${cls ? " " + cls : ""}`;
    chip.classList.remove("hidden");
  }
  const changeBtn = gate.querySelector(".gate-change-btn");
  if (changeBtn) { changeBtn.textContent = "change ↩"; changeBtn.classList.remove("hidden"); }
  const body = gate.querySelector(".gate-body");
  if (body) body.classList.remove("open");
}

// Un-answer a gate but keep its selected choice: the answer its chip showed is no
// longer complete, and the validator is still working in it.
function _reopenGate(gate) {
  if (!gate) return;
  gate.classList.remove("gate-answered");
  gate.querySelector(".gate-chip")?.classList.add("hidden");
  gate.querySelector(".gate-change-btn")?.classList.add("hidden");
}

function unanswerGate(gate) {
  if (!gate) return;
  gate.classList.remove("gate-answered");
  const chip = gate.querySelector(".gate-chip");
  if (chip) { chip.textContent = ""; chip.classList.add("hidden"); }
  const changeBtn = gate.querySelector(".gate-change-btn");
  if (changeBtn) { changeBtn.classList.add("hidden"); }
  const body = gate.querySelector(".gate-body");
  if (body) body.classList.remove("open");
  gate.querySelectorAll(".choice.selected").forEach((b) => b.classList.remove("selected"));
}

function getAnswerLabel(btn) {
  if (btn.dataset.type) {
    return { replication: "Replication", reproduction: "Reproduction", not_validation: "Does not meet inclusion criteria" }[btn.dataset.type] || btn.dataset.type;
  }
  if (btn.dataset.original) {
    return { correct: "Correct match", wrong: "Wrong paper", unsure: "Can't tell" }[btn.dataset.original] || btn.dataset.original;
  }
  if (btn.dataset.quoteFix) {
    return _hasBetterQuote(state.judgement, state.currentPair)
      ? "Right outcome · ✎ better quote" : "Right outcome · quote needed";
  }
  if (btn.dataset.outcome) {
    const base = { correct: "Looks right", wrong: "Mischaracterised", unsure: "Can't tell" }[btn.dataset.outcome] || btn.dataset.outcome;
    // Confirmed-correct outcome with an improved quote → make clear the quote was
    // extended, without implying the outcome was mischaracterised.
    return (btn.dataset.outcome !== "wrong" && state.judgement.edited_outcome_quote)
      ? `${base} · ✎ quote edited` : base;
  }
  return "";
}

function getAnswerClass(btn) {
  if (btn.classList.contains("success")) return "success";
  if (btn.classList.contains("danger")) return "danger";
  if (btn.classList.contains("warn")) return "warn";
  return "";
}

// Reproduction outcome axes, per the FLoRA codebook. These are the stored values,
// not display labels — they must match extractor_vocab.OUTCOME_AXES and the CHECK
// constraints in db_schema.sql exactly.
// The backend derives the flat outcome from the independently reviewed pair.
const _REPRO_COMPUTATION = [
  ["computationally reproducible", "Reproducible",   "success"],
  ["computational issues",         "Issues",         "danger"],
  ["technical failure",            "Technical failure", "danger"],
  ["not checked",                  "Not checked",    "warn"],
  ["cannot_be_determined",         "Can't tell",     "warn"],
];
const _REPRO_ROBUSTNESS = [
  ["robust",                "Robust",     "success"],
  ["robustness challenges", "Challenges", "danger"],
  ["not checked",           "Not checked", "warn"],
  ["cannot_be_determined",  "Can't tell", "warn"],
];

const _OUTCOME_HELP = {
  successful: "The study supports the original finding.",
  failed: "The study does not support the original finding.",
  mixed: "Results differ across tests, samples, or outcomes.",
  "statistically successful but flawed": "The result held statistically, but the authors identify a methodological flaw that undermines it.",
  uninformative: "The study ran, but its result cannot answer whether the finding replicated.",
  "descriptive only": "The study repeats a setting or method without testing the original claim.",
  cannot_be_determined: "The available paper text is insufficient to classify the outcome.",
  "computationally reproducible": "The original analysis can be run and produces the reported result.",
  "computational issues": "The analysis runs only with substantive fixes or produces materially different results.",
  "technical failure": "Missing or unusable data, code, or software prevents the analysis from running.",
  "not checked": "This dimension was outside the reproduction's scope.",
  robust: "The substantive conclusion holds under the reproduction or additional checks.",
  "robustness challenges": "The conclusion weakens or changes under the reproduction or additional checks.",
};

function _outcomeChoice(value, label, cls = "", attr = "data-correct-outcome") {
  const help = _OUTCOME_HELP[value] || "";
  return `<button class="choice outcome-option ${cls}" ${attr}="${escapeHtml(value)}"
                  data-tooltip="${escapeHtml(help)}" title="${escapeHtml(help)}"
                  aria-label="${escapeHtml(label)}. ${escapeHtml(help)}">
            <span>${escapeHtml(label)}</span><span class="choice-help" aria-hidden="true">?</span>
          </button>`;
}

function _replicationCorrectionChoices() {
  const primary = [
    ["successful", "Successful", "success"],
    ["failed", "Failed", "danger"],
    ["mixed", "Mixed", "warn"],
  ].map(([value, label, cls]) => _outcomeChoice(value, label, cls)).join("");
  const niche = [
    ["statistically successful but flawed", "Successful but flawed", "warn"],
    ["uninformative", "Uninformative", ""],
    ["descriptive only", "Descriptive only", ""],
    ["cannot_be_determined", "Cannot determine", ""],
  ].map(([value, label, cls]) => _outcomeChoice(value, label, cls)).join("");
  return `
    <div class="outcome-choice-tier outcome-choice-primary" aria-label="Main outcomes">
      <span class="outcome-tier-label">Main outcomes</span>
      <div class="choices">${primary}</div>
    </div>
    <div class="outcome-choice-tier outcome-choice-niche" aria-label="Less common outcomes">
      <span class="outcome-tier-label">Less common</span>
      <div class="choices">${niche}</div>
    </div>`;
}

// Where a quote was found. Compound values (e.g. "abstract | discussion") occur
// upstream; they are offered as-is when already set rather than forced onto one.
const _QUOTE_SOURCES = ["abstract", "introduction", "results", "discussion", "conclusions", "fulltext", "title"];

// <option>s for one reproduction axis, from the [value, label, class] triples the
// validator UI uses — one vocabulary, so the two forms cannot drift.
function _axisOptions(values, selected) {
  return [`<option value="">— not coded —</option>`]
    .concat(values.map(([value, text]) =>
      `<option value="${escapeHtml(value)}" ${selected === value ? "selected" : ""}>${escapeHtml(text)}</option>`))
    .join("");
}


// Where a save will say a quote came from, for showing it as a suggestion. Mirrors
// consensus_engine.quote_source_for and its _normalize exactly: lowercase, keep only
// a-z and 0-9, then containment. quoteAppearsInAbstract is the validators' fuzzy check
// and can disagree, so it is not used. tests/test_quote_source.py runs the two side by side.
function suggestQuoteSource(quote, abstract) {
  const normalize = (text) => String(text || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const q = normalize(quote);
  if (!q) return null;
  return normalize(abstract).includes(q) ? "abstract" : "full_text";
}

// How a source reads on screen: "abstract|discussion" is "Abstract + Discussion".
function _quoteSourceLabel(value) {
  return String(value || "").split("|").map((part) => part.trim()).filter(Boolean)
    .map((part) => ["full_text", "fulltext"].includes(part) ? "Full text" : part[0].toUpperCase() + part.slice(1))
    .join(" + ");
}

// The source picker under a validator's edited quote: the replication outcome quote, or
// one reproduction axis's. Offered only for a saved edit with the editor closed, so the
// picker never takes focus from the textarea. The suggestion is what the server would
// detect; leaving it, or picking it, sends no source and the server detects the same.
// `quoteKey` and `sourceKey` name the state.judgement fields, and `extracted` is the
// quote as extracted, which is no edit. `onDraw(shown)` runs after each draw. Returns
// the draw, which a restored draft and a saved abstract run by "quote-source:draw".
function _wireEditedQuoteSource(p, { row, sel, editor, quoteKey, sourceKey, extracted, onDraw }) {
  const suggested = () => suggestQuoteSource(
    state.judgement[quoteKey], state.judgement.edited_abstract || p.abstract_r);
  const draw = () => {
    if (!row || !sel) return;
    const quote = state.judgement[quoteKey];
    const show = editor.classList.contains("hidden") && !!quote && quote !== (extracted || "").trim();
    row.classList.toggle("hidden", !show);
    onDraw?.(show);
    if (!show) return;
    const chosen = state.judgement[sourceKey];
    const suggestion = suggested();
    sel.innerHTML = _adminQuoteSourceOptions(chosen || suggestion,
      { suggested: chosen ? null : suggestion, blank: null });
  };
  sel?.addEventListener("change", () => {
    const value = sel.value || null;
    state.judgement[sourceKey] = value === suggested() ? null : value;
    draw();
  });
  sel?.addEventListener("quote-source:draw", draw);
  return draw;
}

// Admin resolve panel. Offers the real sources: the same named ones, with 'full_text'
// (the value detection produces) for the validators' spelling of it unless that is what
// is stored, and ALWAYS keeps the stored value as an option, including pipe-joined ones
// like "abstract|discussion". Without that, a granular value matched nothing, the select
// fell back to its blank option, and merely opening and saving a record replaced a known
// source with a guess. `suggested` marks that option as the system's suggestion; `blank`
// is the text of the empty option, and null leaves it out.
function _adminQuoteSourceOptions(selected, { suggested = null, blank = "— not set —" } = {}) {
  const known = ["abstract", selected === "fulltext" ? "fulltext" : "full_text",
                 ..._QUOTE_SOURCES.filter(s => s !== "abstract" && s !== "fulltext")];
  const opts = selected && !known.includes(selected) ? [...known, selected] : known;
  const option = (value, text) =>
    `<option value="${escapeHtml(value)}" ${(selected || "") === value ? "selected" : ""}>${escapeHtml(text)}</option>`;
  return (blank === null ? [] : [option("", blank)])
    .concat(opts.map(s => option(s, _quoteSourceLabel(s) + (s === suggested ? " (suggested)" : ""))))
    .join("");
}

// Does a stored source say something the abstract check can contradict? Only 'abstract'
// and 'full_text' do. A section name ("discussion") can hold a quote the abstract has too,
// and a quote spanning sections ("abstract|discussion") is not wholly in the abstract by
// nature, so neither is wrong whatever the check says.
function _quoteSourceContradicted(stored, suggested) {
  const said = stored === "fulltext" ? "full_text" : stored;
  return !!suggested && ["abstract", "full_text"].includes(said) && said !== suggested;
}

// Draws one source field for its quote and abstract, from sel.dataset: `stored` is the
// source on record, which stays selected whatever the suggestion says, and `chosen` says
// the admin picked the current value. With neither, the suggestion is selected, marked and
// explained in the hint, the element after the select. It stays only a suggestion:
// nothing here is what gets saved (see _quoteSourceToSend).
function _drawQuoteSource(sel, quote, abstract) {
  const chosen = sel.dataset.chosen ? sel.value : "";
  const stored = sel.dataset.stored || "";
  const suggested = suggestQuoteSource(quote, abstract);
  const suggesting = !chosen && !stored && !!suggested;
  const disputed = !chosen && _quoteSourceContradicted(stored, suggested);
  sel.innerHTML = _adminQuoteSourceOptions(chosen || stored || suggested || "", {
    suggested: suggesting || disputed ? suggested : null,
    blank: suggested ? null : "— no quote yet —",
  });
  const hint = sel.nextElementSibling;
  hint.classList.toggle("hidden", !suggesting && !disputed);
  hint.classList.toggle("is-disputed", disputed);
  if (disputed) {
    hint.innerHTML = `This entry says ${escapeHtml(_quoteSourceLabel(stored))}, but the quote ${
      suggested === "abstract" ? "appears" : "is not"} in the abstract.
      <button type="button" class="link-btn small" data-use-source="${suggested}">Use ${_quoteSourceLabel(suggested)}</button>`;
  } else {
    hint.textContent = suggested === "abstract" ? "The quote appears in the abstract."
      : "The quote is not in the abstract, so it is taken as coming from the full text.";
  }
}

// What resolving sends for a source field. A stored or chosen value goes as it is, and
// the server records the admin's name only if that differs from the stored one. A
// suggestion nobody touched goes as null, so the server detects it itself and records no
// name: leaving it alone is not a choice.
function _quoteSourceToSend(sel) {
  return sel && (sel.dataset.stored || sel.dataset.chosen) ? sel.value || null : null;
}

// The resolve form's source field follows its quote and abstract. A blank abstract is
// not saved as blank, the handler keeps the stored one, so neither does this. A blank
// quote is: an emptied box removes the quote, and the handler drops its source with it,
// so the field shows no source and cannot be given one until there is a quote again.
function _wireAdminQuoteSource(recordId) {
  const sel = $("#ar-quote-source");
  if (!sel) return;
  const form = $("#ar-normal-form");
  const draw = () => {
    const quote = $("#ar-quote").value.trim();
    _drawQuoteSource(sel, quote, $("#ar-abstract-r").value.trim() || form.dataset.origAbstractR);
    sel.disabled = !quote;
    if (!quote) {
      sel.value = "";
      sel.nextElementSibling.classList.add("hidden");
    }
  };
  $("#ar-quote").addEventListener("input", draw);
  $("#ar-abstract-r").addEventListener("input", () => {
    draw();
    _adminXoDrafts[recordId]?.drawSources?.();
  });
  sel.addEventListener("change", () => {
    sel.dataset.chosen = sel.value ? "1" : "";
    if (!sel.value) sel.dataset.stored = "";     // the blank is offered only with no quote
    draw();
  });
  $("#ar-quote-source-hint").addEventListener("click", (ev) => {
    const use = ev.target.closest("[data-use-source]");
    if (!use) return;
    sel.value = use.dataset.useSource;
    sel.dispatchEvent(new Event("change"));
  });
  draw();
}

// A reproduction axis's source. The server detects nothing for these on resolve: null
// keeps what is stored. So there is no suggestion, and the blank is offered only where
// nothing is set, as picking it over a value would change nothing.
function _axisSourceOptions(source) {
  return _adminQuoteSourceOptions(source, source ? { blank: null } : {});
}

// One axis of the reproduction judgement: the choices, plus its OWN quote and
// source. Each axis carries separate evidence on purpose — a validator must not
// be shown one quote and asked to justify two independent judgements.
//
// A missing quote is a legal state, not a gap: the extractor supplies neither
// quote on some reproductions. Say so plainly and let the validator add one,
// rather than blocking submission on evidence that may not exist.
//
// The extracted source is shown, not asked: a source is asked only for a quote the
// validator edited (_wireEditedQuoteSource), so a source alone is never a change.
function _reproAxisBlock({ key, attr, values, eyebrow, label, extracted, quote, source }) {
  const hasQuote = !!(quote && String(quote).trim());
  // `cannot_be_determined` is expressed by the separate "Can't tell" review
  // action. The correction grid therefore contains exactly the codebook's four
  // computation choices or three robustness choices.
  const correctionValues = values.filter(([value]) => value !== "cannot_be_determined");
  const buttons = correctionValues.map(([value, text, cls]) =>
    _outcomeChoice(value, text, cls, attr)).join("");
  const extractedLabel = extracted ? fmtOutcome(extracted) : "Not coded";
  const correctDisabled = extracted ? "" : " disabled";
  return `
            <div class="repro-axis" data-axis="${key}">
              <div class="repro-axis-heading">
                <span class="repro-axis-eyebrow">${escapeHtml(eyebrow)}</span>
                <span class="repro-axis-label">${escapeHtml(label)}</span>
              </div>
              <div class="repro-extracted">
                <span class="repro-extracted-caption">Extracted outcome</span>
                <span class="outcome-label repro-extracted-value">${escapeHtml(extractedLabel)}</span>
              </div>
              <div class="repro-axis-evidence">
                ${hasQuote
                  ? `<div class="outcome-quote" id="repro-quote-${key}">"${escapeHtml(quote)}"</div>`
                  : `<p class="repro-quote-empty" id="repro-quote-${key}"><em>No quote was extracted for this axis.</em></p>`}
                ${hasQuote && source ? `<span class="hd-axis-source repro-extracted-source" id="repro-extracted-source-${key}">From ${escapeHtml(_quoteSourceLabel(source))}</span>` : ""}
                <textarea class="outcome-quote-edit hidden" id="repro-quote-edit-${key}" rows="3"
                          placeholder="Quote supporting this judgement…">${escapeHtml(quote || "")}</textarea>
                <button class="link-btn small" data-repro-quote-edit="${key}">${hasQuote ? "edit / extend quote" : "add a quote"}</button>
                <label class="outcome-quote-source-row hidden" id="repro-quote-source-row-${key}">
                  <span>Where is the new quote from?</span>
                  <select class="admin-select repro-quote-source" id="repro-quote-source-${key}" data-repro-source="${key}"></select>
                </label>
              </div>
              <p class="repro-axis-prompt">Does this outcome match the evidence?</p>
              <div class="choices repro-axis-checks">
                <button class="choice success" data-repro-axis="${key}" data-repro-action="correct"
                        data-repro-extracted="${escapeHtml(extracted || "")}"${correctDisabled}>Looks right</button>
                <button class="choice danger" data-repro-axis="${key}" data-repro-action="wrong">Mischaracterised</button>
                <button class="choice warn" data-repro-axis="${key}" data-repro-action="unsure">Can't tell</button>
              </div>
              <div class="repro-axis-correction hidden" id="repro-correction-${key}">
                <span class="outcome-tier-label">Choose the corrected ${escapeHtml(eyebrow.toLowerCase())} outcome</span>
                <div class="choices repro-correction-choices">${buttons}</div>
              </div>
            </div>`;
}

// The result held statistically, but the authors flag a methodological problem that
// undermines it. A replication category in its own right — not a flavour of
// "successful" and not "mixed". Mirrors extractor_vocab.FLAWED_OUTCOME.
const _FLAWED_OUTCOME = "statistically successful but flawed";
// The stored spelling of a replication outcome, as extractor_vocab.OUTCOME_RENAME
// maps it, so an extracted "success" and the "successful" button compare equal.
const _OUTCOME_RENAME = {
  success: "successful",
  failure: "failed",
  descriptive: "descriptive only",
  statistically_successful_but_flawed: _FLAWED_OUTCOME,
  statistically_successful_but_fundamentally_flawed: _FLAWED_OUTCOME,
};
function _canonicalOutcome(value) {
  const cleaned = String(value || "").trim().toLowerCase();
  return _OUTCOME_RENAME[cleaned] || cleaned || null;
}

// A quote's wording: letters and digits, lowercased. app._quote_words keeps the
// same, so an "improvement" made of punctuation, case or spacing alone counts on
// neither side — not for "Right outcome, better quote", not for the point.
const _quoteWords = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

// Does "Right outcome, better quote" have its better quote yet?
function _hasBetterQuote(j, p) {
  return !!j.edited_outcome_quote &&
    _quoteWords(j.edited_outcome_quote) !== _quoteWords(p?.outcome_phrase);
}

// Build <option>s for the admin outcome <select> by type. Keeps the current value even
// if it isn't in the canonical list (e.g. legacy / cannot_be_determined) so nothing is lost.
// A reproduction's flat outcome is derived from outcome_computation and
// outcome_robustness; the admin edits those authoritative axes separately.
function _outcomeOptionsFor(type, selected) {
  const base = type === "reproduction"
    ? ["", "cannot_be_determined", "not_a_replication"]
    : ["successful", "failed", "mixed", _FLAWED_OUTCOME, "uninformative", "descriptive only", "cannot_be_determined"];
  if (selected && !base.includes(selected)) base.unshift(selected);
  return base.map(o =>
    `<option value="${escapeHtml(o)}" ${selected === o ? "selected" : ""}>${escapeHtml(fmtOutcome(o))}</option>`
  ).join("");
}

// Switch gate-3 between the replication outcome check and the reproduction
// 2-axis selector based on the chosen type.
function _applyOutcomeMode(pairBody) {
  const isRepro = state.judgement.type === "reproduction";
  const reclassifiedToReplication = !isRepro &&
    (state.currentPair?.type || "").toLowerCase() === "reproduction";
  const repl  = pairBody.querySelector("#replication-outcome");
  const repro = pairBody.querySelector("#repro-outcome");
  const replInfo = pairBody.querySelector("#gate-3 .outcome-info");
  const label = pairBody.querySelector("#gate-3 .outcome-label");
  const q     = pairBody.querySelector("#gate-3 .question");
  const replQuote = pairBody.querySelector("#gate-3 .outcome-quote-wrap");
  if (repl)  repl.classList.toggle("hidden", isRepro);
  if (repro) repro.classList.toggle("hidden", !isRepro);
  if (replInfo) replInfo.classList.toggle("hidden", isRepro);
  if (label) label.classList.toggle("hidden", isRepro);   // extracted (replication) outcome label is N/A for reproductions
  // The shared outcome quote is the replication shape. Reproductions carry one
  // quote PER AXIS, shown inside each axis block — outcome_phrase is empty on
  // every reproduction the extractor produces, so showing it here would offer a
  // permanently blank box and invite a validator to justify two judgements with
  // one quote.
  if (replQuote) replQuote.classList.toggle("hidden", isRepro);
  // Both "Looks right" and "Right outcome, better quote" agree with the extracted
  // outcome, which a type change leaves behind — and which some records (no
  // abstract, an extractor error) never had. The server refuses agreement with
  // nothing, so it is not offered.
  const noOutcome = !reclassifiedToReplication && !_canonicalOutcome(state.currentPair?.outcome);
  pairBody.querySelectorAll('#replication-outcome [data-outcome="correct"]').forEach((b) => {
    if (!("defaultTitle" in b.dataset)) b.dataset.defaultTitle = b.title || "";
    b.disabled = reclassifiedToReplication || noOutcome;
    b.title = reclassifiedToReplication
      ? "The extracted outcome belongs to the reproduction grid. Choose a replication outcome."
      : noOutcome
      ? "No outcome was extracted. Choose one under “Mischaracterised”, or “Can't tell”."
      : b.dataset.defaultTitle;
  });
  // "Mischaracterised" cannot mean the category the record already has: that is
  // "Right outcome, better quote", and recording it as a correction splits
  // consensus against a validator who clicked "Looks right".
  const extracted = reclassifiedToReplication ? null : _canonicalOutcome(state.currentPair?.outcome);
  pairBody.querySelectorAll("#outcome-correction [data-correct-outcome]").forEach((b) => {
    if (!("defaultTitle" in b.dataset)) b.dataset.defaultTitle = b.title || "";
    const same = !!extracted && _canonicalOutcome(b.dataset.correctOutcome) === extracted;
    b.disabled = same;
    b.classList.toggle("outcome-option-extracted", same);
    b.title = same ? "This is the extracted outcome." : b.dataset.defaultTitle;
  });
  pairBody.querySelector("#outcome-correction-hint")?.classList.toggle("hidden", !extracted);
  if (q) {
    if (!q.dataset.replQuestion) q.dataset.replQuestion = q.textContent;
    q.textContent = isRepro
      ? "How did the reproduction turn out? Judge each axis on its own."
      : reclassifiedToReplication
      ? "Choose the replication outcome; the reproduction label does not carry over."
      : q.dataset.replQuestion;
  }
}

// A wrong paper with no replacement has no outcome to judge. Onboarding keeps its
// answer key, and an assignment resolves the record so it always needs one.
function _wrongPaperHasNoOutcome(pairBody) {
  return !state.assignment && !pairBody?.closest?.("#onb-card");
}

function updateSubmitState(pairBody) {
  const j = state.judgement;
  const btnEl = (pairBody || document).querySelector("#submit-btn");
  if (j.no_access) {   // hard-mode report — submittable without judging
    if (btnEl) btnEl.disabled = false;
    return;
  }
  // Reproductions need BOTH independently reviewed axes.
  // Quotes are not required — the extractor supplies none on some rows, and a
  // judgement the validator is confident about should not be blocked on evidence
  // that may not exist.
  const reclassifiedToReplication = j.type === "replication" &&
    (state.currentPair?.type || "").toLowerCase() === "reproduction";
  const outcomeReady = j.type === "reproduction"
    ? (j.repro_computation && j.repro_robustness)
    : reclassifiedToReplication
    ? (j.outcome === "wrong" && j.corrected_outcome)
    : (j.outcome && (j.outcome !== "wrong" || j.corrected_outcome) &&
       // Agreement needs an extracted outcome to agree with (a replayed draft can
       // hold one the disabled button no longer offers).
       (j.outcome !== "correct" || !!_canonicalOutcome(state.currentPair?.outcome)) &&
       (!j.outcome_quote_fix || _hasBetterQuote(j, state.currentPair))); // replication flow
  const noOutcome = j.original === "wrong" && !j.corrected_doi_o && !j.corrected_study_o &&
    _wrongPaperHasNoOutcome(pairBody);
  const ready = j.type === "not_validation" || (j.type && j.original && (outcomeReady || noOutcome));
  const btn = (pairBody || document).querySelector("#submit-btn");
  if (btn) btn.disabled = !ready;
}

const SKIP_REASONS_REQUIRING_COMMENT = new Set([
  "eligibility_unclear", "data_quality", "other",
]);

function showSkipReasonDialog() {
  return new Promise((resolve) => {
    const modal = $("#skip-reason-modal");
    const form = $("#skip-reason-form");
    const comment = $("#skip-reason-comment");
    const requirement = $("#skip-comment-requirement");
    const count = $("#skip-comment-count");
    const error = $("#skip-reason-error");
    const submit = $("#skip-reason-submit");
    const previousOverflow = document.body.style.overflow;

    const selectedReason = () => form.querySelector('input[name="skip-reason"]:checked')?.value || "";
    const isCommentRequired = () => SKIP_REASONS_REQUIRING_COMMENT.has(selectedReason());

    const sync = () => {
      const reason = selectedReason();
      const required = isCommentRequired();
      const text = comment.value.trim();
      requirement.textContent = required ? "required" : "optional";
      requirement.classList.toggle("required", required);
      count.textContent = `${comment.value.length} / 1000`;
      submit.disabled = !reason || (required && !text);
      if (text || !required) error.textContent = "";

      const placeholders = {
        eligibility_unclear: "What makes eligibility unclear? For example: extended conference abstract, unclear replication claim…",
        data_quality: "What appears incorrect or missing in the extracted record?",
        interpretation_unclear: "What part of the study or outcome is difficult to interpret?",
        other: "Briefly explain why you are skipping this record…",
      };
      comment.placeholder = placeholders[reason] || "Add useful context for the review team…";
    };

    const finish = (value) => {
      modal.classList.add("hidden");
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeydown);
      resolve(value);
    };
    const onKeydown = (event) => {
      if (event.key === "Escape") finish(null);
    };

    form.reset();
    error.textContent = "";
    sync();
    form.querySelectorAll('input[name="skip-reason"]').forEach((radio) => {
      radio.onchange = sync;
    });
    comment.oninput = sync;
    form.onsubmit = (event) => {
      event.preventDefault();
      const reason = selectedReason();
      const text = comment.value.trim();
      if (!reason) {
        error.textContent = "Choose a reason before continuing.";
        return;
      }
      if (isCommentRequired() && !text) {
        error.textContent = "Add a short explanation for this reason.";
        comment.focus();
        return;
      }
      finish({ reason_code: reason, comment: text || null });
    };
    $("#skip-reason-close").onclick = () => finish(null);
    $("#skip-reason-cancel").onclick = () => finish(null);
    // As onBackdropClick, but as properties: this dialog is rewired on every
    // open, and listeners would pile up. A drag that selects comment text and
    // ends on the backdrop must not discard the comment.
    let pressedOnBackdrop = false;
    modal.onpointerdown = (event) => { pressedOnBackdrop = event.target === modal; };
    modal.onclick = (event) => {
      if (event.target === modal && pressedOnBackdrop) finish(null);
      pressedOnBackdrop = false;
    };

    modal.classList.remove("hidden");
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKeydown);
    requestAnimationFrame(() => form.querySelector('input[name="skip-reason"]')?.focus());
  });
}

async function onSkip() {
  const pair = state.currentPair;
  const details = await showSkipReasonDialog();
  // A first Skip still under way can bring the next entry up behind a second dialog.
  if (!details || !pair || state.currentPair !== pair) return;
  let result;
  try {
    result = await api("/skip", "POST", {
      record_id: String(pair.record_id),
      pair_id: pair.pair_id,
      reason_code: details.reason_code,
      comment: details.comment,
    });
  } catch (e) {
    await showAlert(e.message);
    // Not theirs any more (decided meanwhile, or a skip whose answer got lost): nothing
    // can be saved or skipped here, so the screen does not stay on it.
    if (_slotNoLongerOwned(e) && state.currentPair === pair) await loadNextPair();
    return;
  }

  // The assignment is now authoritatively released. Until that confirmation,
  // keep both the in-memory judgement and its localStorage draft so a network
  // or server failure never destroys the validator's unsent work.
  clearPairTimer();
  _clearDraft(pair.pair_id);
  // During a rolling deployment this page can reach a pod still running the
  // previous backend, which released the record but silently discarded the
  // reason, comment, and restricted-access routing. Only claim what the
  // responding pod confirms it stored.
  const reasonRecorded = !!(result && result.reason_recorded);
  showToast(!reasonRecorded
    ? "Record skipped."
    : details.reason_code === "inaccessible"
    ? "Sent to Restricted access."
    : "Record skipped — context saved.");
  try {
    await refreshAll();
  } catch (e) {
    await showAlert(`The record was released, but the next record could not load: ${e.message}`);
  }
}

// One record's /judge request, from what its page showed and what was answered.
function _buildJudgePayload(p, j) {
  const isNotValidation = j.type === "not_validation";
  const pType = (p.type || "").toLowerCase();
  const typeCheck = (!isNotValidation && j.type === pType) ? "correct" : "incorrect";
  const correctedType = isNotValidation ? "not_validation"
                      : (typeCheck === "incorrect" ? j.type : null);

  // "Can't tell" collapses to "incorrect" in the check columns, so preserve the
  // real intent in additional_checks — consensus uses it to route to review.
  const noOutcome = !isNotValidation && !state.assignment && j.original === "wrong" &&
    !j.corrected_doi_o && !j.corrected_study_o;
  const judgedOutcome = !isNotValidation && !noOutcome;
  const addl = {};
  if (!isNotValidation && j.original === "unsure") addl.was_unsure_original = true;
  if (judgedOutcome && j.outcome  === "unsure") addl.was_unsure_outcome  = true;
  // The outcome was agreed; only its evidence was disputed. Kept so the review
  // screen can say so — the verdict itself stays a plain "correct".
  if (judgedOutcome && j.type === "replication" && j.outcome === "correct" &&
      j.outcome_quote_fix) {
    addl.outcome_quote_disputed = true;
  }
  // The outcome this page showed. A nightly import can change the record's
  // outcome while the page is open, and the server must not read a correction
  // made against the old value as agreement with the new one.
  if (judgedOutcome && j.type === "replication" && p.outcome) {
    addl.shown_outcome = p.outcome;
  }
  if (judgedOutcome && j.type === "reproduction" &&
      (j.repro_computation_check === "unsure" || j.repro_robustness_check === "unsure")) {
    addl.was_unsure_outcome = true;
    addl.unsure_reproduction_axes = [
      j.repro_computation_check === "unsure" ? "computation" : null,
      j.repro_robustness_check === "unsure" ? "robustness" : null,
    ].filter(Boolean);
  }
  if (judgedOutcome && j.type === "reproduction") {
    // Preserve the explicit buttons that were clicked. Equal values do not imply
    // "Looks right": a same-value correction and "Can't tell" are still not an
    // affirmative agreement and must not earn the agreement bonus.
    addl.reproduction_axis_checks = {
      computation: j.repro_computation_check,
      robustness: j.repro_robustness_check,
    };
  }

  // Quote gate (silent): if the outcome quote (validator's edit, else extracted)
  // isn't fuzzily in the abstract, don't bother the validator — flag it, so the
  // consensus engine routes the record to need_review and the admin screen shows
  // a hint. Skipped where checking is meaningless: full-text-quote records, hard
  // mode / assignments (no reliable abstract), "not a replication" calls, or no
  // quote/abstract to compare. Also an edited quote its validator placed outside
  // the abstract: they already said it is not there.
  const chosenSource = j.type === "replication" && j.edited_outcome_quote ? j.edited_out_quote_source : null;
  const placedOutsideAbstract = !!chosenSource &&
    !String(chosenSource).split("|").some((part) => part.trim() === "abstract");
  if (judgedOutcome && state.mode !== "hard" && !state.assignment &&
      p.out_quote_source !== "full_text" && !placedOutsideAbstract) {
    const effQuote    = (j.edited_outcome_quote || p.outcome_phrase || "").trim();
    const effAbstract = (j.edited_abstract || p.abstract_r || "").trim();
    if (effQuote && effAbstract && !quoteAppearsInAbstract(effQuote, effAbstract)) {
      addl.quote_not_in_abstract = true;
    }
  }

  // Each reproduction axis has its own review, but the API keeps one aggregate
  // outcome_check. It is correct only when both explicit actions were affirmative.
  const reproOutcomeCheck = () => {
    return j.repro_computation_check === "correct" &&
           j.repro_robustness_check === "correct"
      ? "correct"
      : "incorrect";
  };

  const isReplication  = !isNotValidation && j.type === "replication";
  const isReproduction = !isNotValidation && j.type === "reproduction";
  const payload = {
    record_id: String(p.record_id),
    pair_id:   p.pair_id || null,
    type_check:     isNotValidation ? "incorrect" : typeCheck,
    original_check: isNotValidation ? "incorrect" : (j.original === "correct" ? "correct" : "incorrect"),
    outcome_check:  isNotValidation ? "incorrect"
                  : noOutcome ? NO_OUTCOME
                  : j.type === "reproduction" ? reproOutcomeCheck()
                  : (j.outcome === "correct" ? "correct" : "incorrect"),
    additional_checks:       Object.keys(addl).length ? addl : null,
    corrected_type:          correctedType || null,
    corrected_doi_o:         j.corrected_doi_o   || null,
    corrected_title_o:       j.corrected_study_o || null,
    corrected_outcome:       judgedOutcome ? (j.corrected_outcome || null) : null,
    // Evidence travels only with the type it evidences. An edit made before the
    // validator switched type (to reproduction, or to "neither") stays in state
    // but describes a judgement they are no longer submitting.
    corrected_outcome_quote: isReplication && judgedOutcome ? (j.edited_outcome_quote || null) : null,
    // With the quote it places; null leaves the server to detect it.
    corrected_out_quote_source: isReplication && judgedOutcome && j.edited_outcome_quote
      ? (j.edited_out_quote_source || null) : null,
    // Reproduction axes, sent unjoined. Null on replications, and null on the
    // axis the validator did not re-evidence — a blank quote means "no change",
    // not "clear the extractor's". A source goes only with its axis's edited quote,
    // as the replication one does.
    corrected_outcome_computation:  judgedOutcome ? (j.repro_computation || null) : null,
    corrected_computational_quote:  isReproduction && judgedOutcome ? (j.edited_computational_quote || null) : null,
    corrected_computational_source: isReproduction && judgedOutcome && j.edited_computational_quote
      ? (j.edited_computational_source || null) : null,
    corrected_outcome_robustness:   judgedOutcome ? (j.repro_robustness || null) : null,
    corrected_robustness_quote:     isReproduction && judgedOutcome ? (j.edited_robustness_quote || null) : null,
    corrected_robustness_source:    isReproduction && judgedOutcome && j.edited_robustness_quote
      ? (j.edited_robustness_source || null) : null,
    corrected_abstract:      j.edited_abstract || null,
    corrected_title_r:       j.corrected_study_r || null,
    corrected_url_r:         j.corrected_url_r || null,
    doi_r_published:         j.doi_r_published || null,
    validator_notes:         j.comment || null,
    // Other originals the validator suggested. Not for "neither": no original.
    extra_originals:         isNotValidation ? null : _extraOriginalsPayload(j),
  };
  return payload;
}

async function submitJudgement() {
  const btn = $("#submit-btn");
  if (!btn || btn.disabled) return;
  btn.disabled = true;
  clearPairTimer();

  const j = state.judgement;
  const p = state.currentPair;

  // Hard-mode "I cannot access this article" — report it (no judgement, no
  // points) and move on. The record leaves circulation for the admin queue.
  if (j.no_access) {
    try {
      await api("/restricted", "POST", { record_id: String(p.record_id) });
      showToast("Sent to the review team.");
    } catch (e) {
      await showAlert(e.message);
      btn.disabled = false;
      return;
    }
    _clearDraft(p.pair_id);
    await loadNextPair(false);
    return;
  }

  const payload = _buildJudgePayload(p, j);

  // Assignment validation — resolves the record directly (double points),
  // submitted synchronously (not via the optimistic queue) and one-off.
  if (state.assignment) {
    try {
      const resp = await api("/assignment-judge", "POST", payload);
      _clearDraft(p.pair_id);
      _celebratePoints(resp.points_earned);
      state.assignment = null;
      $("#assignment-banner").classList.add("hidden");
      await refreshAssignments();
      await refreshStats();
      await loadNextPair();   // back to the normal/hard queue
    } catch (e) {
      await showAlert(e.message);
      btn.disabled = false;
      if (e.detail?.code === "record_already_decided") {
        // Nothing here can be saved any more, so the screen does not stay on it.
        _clearDraft(p.pair_id);
        state.assignment = null;
        $("#assignment-banner").classList.add("hidden");
        await refreshAssignments();
        await loadNextPair();
      }
    }
    return;
  }

  // Static (demo) mode: keep the simple synchronous submit.
  if (!_bufferEligible()) {
    try {
      const resp = await api("/judge", "POST", payload);
      _clearDraft(p.pair_id);
      _celebratePoints(resp.points_earned);
      await refreshAll();
    } catch (e) {
      await showAlert(e.message);
      btn.disabled = false;
    }
    return;
  }

  // Optimistic: queue the submit (sent + retried in the background), clear the
  // draft, and jump straight to the next buffered pair. Points land deferred-
  // but-accurate when the server confirms (see _processSubmitQueue).
  _clearDraft(p.pair_id);
  _enqueueSubmit(payload, p.title_r || p.doi_r || "this pair");
  await loadNextPair(false);   // don't resume the pair we just submitted
}

function submitOnboarding() {
  const j = state.judgement;
  const pair = state.currentPair;
  // Reproductions provide the outcome through two independent axis reviews.
  const outcomeReady = j.type === "reproduction"
    ? (j.repro_computation && j.repro_robustness)
    : j.outcome;
  const ready = j.type === "not_validation" || (j.type && j.original && outcomeReady);
  if (!ready) return;
  const errors = evaluateOnboarding(pair, j);
  showOnboardingFeedback(pair, errors);
}

/* ---------- Paper review: every original of a paper on one screen ---------- */

// One table for a replication paper with several coded originals. The type is asked
// once. Each original gets its own "right paper?" answer. Originals share an outcome
// check only when their extracted outcome and quote both match. Submitting sends one
// ordinary judgement per record through the same durable queue as the normal screen,
// so consensus, retries and recovery stay per record. See paper_review.py.
const _PAPER_DRAFT_KEY = (doi) => `flora.paperdraft.${state.coder?.coder_id}.${String(doi).toLowerCase()}`;
const _PAPER_OPT_OUT_KEY = (doi) => `flora.paperreview.optout.${state.coder?.coder_id}.${String(doi).toLowerCase()}`;

function _paperReviewOn(p) {
  if (!p?.paper_review || state.assignment || state.mode === "hard") return false;
  try { return !localStorage.getItem(_PAPER_OPT_OUT_KEY(p.doi_r)); } catch { return true; }
}

const _prLive = () => state.paperReview.originals.filter(o => o.judgeable);
const _prNormQuote = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
const _prShortName = (o) => `${String(o.authors_o || "?").split(/[,;]/)[0].trim()} ${fmtYear(o.year_o)}`;
const _prEvidence = (s) => String(s || "").split(" | ")[0].split(/;\s*stated_count=/)[0].trim();

function _prHasReplacement(o) {
  const pr = state.paperReview, fix = pr.fix[o.record_id] || {};
  return pr.orig[o.record_id] === "wrong" && !!((fix.doi || "").trim() || (fix.title || "").trim());
}

function _prNeedsOutcome(o) {
  return state.paperReview.orig[o.record_id] !== "wrong" || _prHasReplacement(o);
}

// The check this original's outcome is answered in. A quote-less outcome never
// merges (there is no shared evidence to compare), and neither does a replacement,
// whose outcome belongs to a different paper.
function _prCheckKey(o) {
  const quote = _prNormQuote(o.outcome_phrase);
  if (state.paperReview.pulled[o.record_id] || _prHasReplacement(o) || !quote) return `r:${o.record_id}`;
  return `q:${o.outcome || ""}|${quote}`;
}

function _prChecks() {
  const checks = new Map();
  for (const o of _prLive()) {
    const key = _prCheckKey(o);
    if (!checks.has(key)) checks.set(key, { key, rows: [], outcome: o.outcome, quote: o.outcome_phrase || "" });
    checks.get(key).rows.push(o);
  }
  return [...checks.values()];
}

const _prAsked = (check) => check.rows.filter(_prNeedsOutcome);

// Whether a check's quote is an edit by the table's measure: words other than the
// extracted quote's, so punctuation alone is none. Only an edit has a source to give.
const _prQuoteEdited = (quote, extracted) => !!(quote || "").trim() && _quoteWords(quote) !== _quoteWords(extracted);

function _prCheckDone(check) {
  const answer = state.paperReview.out[check.key];
  if (!answer?.answer) return false;
  if (answer.answer === "right") return !!_canonicalOutcome(check.outcome);
  if (answer.answer === "better") return _quoteWords(answer.quote) !== _quoteWords(check.quote) && !!(answer.quote || "").trim();
  if (answer.answer === "wrong") return !!answer.corrected;
  return true;
}

function _prRemaining() {
  const pr = state.paperReview;
  if (!pr.type) return 1;
  if (pr.type === "not_validation") return 0;
  return _prLive().filter(o => !pr.orig[o.record_id]).length +
    _prChecks().filter(c => _prAsked(c).length && !_prCheckDone(c)).length;
}

async function _openPaperReview(pair, { addAnother = false } = {}) {
  if (!addAnother) _showLoadingCard();
  let set;
  try {
    set = await api("/paper-review/claim", "POST", { record_id: String(pair.record_id) });
  } catch (e) {
    if (state.currentPair !== pair) return;   // the validator has moved on
    if (addAnother) { showToast("Couldn't open the review table. Your answers are kept."); return; }
    _showActivePair({ ...pair, paper_review: false });   // the one-record screen always works
    return;
  }
  // A judgement still in the durable queue must not be answered a second time.
  const pending = _pendingRecordIds();
  set.originals = set.originals.map(o => pending.has(String(o.record_id)) ? { ...o, judgeable: false } : o);
  if (state.currentPair !== pair) {   // the validator has moved on
    _prReturnToBuffer(set.originals, pair);
    return;
  }
  const claimed = new Set(set.originals.filter(o => o.judgeable).map(o => String(o.record_id)));
  _pairBuffer = _pairBuffer.filter(b => !claimed.has(String(b.record_id)));

  // Answers already given on the one-record screen carry over: from the page when
  // adding another original, from its saved draft when a pair resumes in the table.
  let carried = addAnother ? state.judgement : null;
  if (!carried && pair.resumed) {
    try { carried = JSON.parse(localStorage.getItem(_DRAFT_KEY(pair.pair_id))); } catch (_) { /* no draft */ }
    if (carried) carried = _prepareDraft(carried, pair);
  }
  state.judgement = carried || _prepareDraft(null, pair);
  state.paperReview = {
    pair, originals: set.originals, group: _newSubmissionId(), type: null,
    orig: {}, fix: {}, pulled: {}, out: {}, why: {}, drafts: [],
  };
  const pr = state.paperReview;
  _prRestoreDraft(pair);
  if (carried) _prCarryAnswers(carried, pair);
  if (addAnother) pr.drafts.push(_blankXo());
  if (pr.type === "reproduction") return _prContinueOneByOne();

  const card = $("#pair-card");
  card.classList.add("paper-review");
  card.classList.remove("split-layout");
  card.innerHTML = `${_pairHeaderHtml(pair, false)}<div class="pair-body pr-body" id="pr-body"></div>`;
  wireEditButtons(card, pair);
  _restoreDraftInputs(card, state.judgement);
  card.querySelector("#skip-btn").onclick = _onSkipPaper;
  const body = card.querySelector("#pr-body");
  body.addEventListener("click", _onPaperReviewClick);
  body.addEventListener("input", _onPaperReviewInput);
  // A saved abstract asks each source picker to redraw. The event does not bubble, so
  // it is caught on the way down.
  body.addEventListener("quote-source:draw", (e) => _prDrawSource(e.target.closest(".pr-check")), true);
  _pairShownAt = Date.now();
  _clearDraft(pair.pair_id);
  // Saved header corrections live in state.judgement, outside the table's own events.
  _draftInterval = setInterval(_prSaveDraft, 10_000);
  card.querySelector(".pair-header").addEventListener("click", () => setTimeout(_prSaveDraft));
  card.querySelector(".pair-header").addEventListener("focusout", () => setTimeout(_prSaveDraft));
  _renderPaperReview();
  clearInterval(_prHoldTimer);
  _prHoldTimer = setInterval(_prHoldBeat, _PAPER_HOLD_REFRESH_MS);
}

// The table's rows are short holds (paper_review.claim), renewed here while it is
// open, so a paper nobody is at frees itself. Idle sign-out ends a forgotten tab.
const _PAPER_HOLD_REFRESH_MS = 5 * 60 * 1000;
let _prHoldTimer = null;

async function _prHoldBeat() {
  const pr = state.paperReview;
  if (!pr || state.currentPair !== pr.pair) {
    clearInterval(_prHoldTimer);
    _prHoldTimer = null;
    return;
  }
  try { await _prSyncHolds(); } catch (_) { /* the next beat tries again */ }
}

async function _prHeldIds() {
  const resp = await api("/paper-review/refresh", "POST", { record_ids: _prLive().map(o => String(o.record_id)) });
  return new Set(resp.held);
}

// Checks the table against the server. A hold can lapse while the table stays open (a
// laptop asleep past the reaper's 45 minutes). What is still free is retaken; a row
// that cannot be leaves the table and the validator is told, with every other answer
// kept. Returns whether every row is still held.
async function _prSyncHolds() {
  const pr = state.paperReview;
  const held = await _prHeldIds();
  if (state.paperReview !== pr) return false;
  let lost = _prLive().filter(o => !held.has(String(o.record_id)));
  if (!lost.length) return true;
  const anchor = _prLive().find(o => held.has(String(o.record_id)));
  if (anchor) {
    try {
      const set = await api("/paper-review/claim", "POST", { record_id: String(anchor.record_id) });
      if (state.paperReview !== pr) return false;
      const back = new Set(set.originals.filter(o => o.judgeable).map(o => String(o.record_id)));
      lost = lost.filter(o => !back.has(String(o.record_id)));
    } catch (_) { /* a row that cannot be confirmed is not offered */ }
  }
  if (!lost.length) return true;
  const names = lost.map(_prShortName).join(", ");
  lost.forEach(o => { o.judgeable = false; });
  const left = _prLive().length;
  if (left) _renderPaperReview();
  else _prSaveDraft();
  await showAlert(left
    ? `Your hold on ${names} ran out while this page was open, and it can no longer be answered here. Your other answers are kept.`
    : "Your hold on this paper ran out while this page was open. Your answers are saved as a draft, and return if the paper is served to you again.");
  if (!left && state.paperReview === pr) {
    state.paperReview = null;
    await loadNextPair();
  }
  return false;
}

function _prCarryAnswers(j, pair) {
  const pr = state.paperReview, id = String(pair.record_id);
  const row = pr.originals.find(o => String(o.record_id) === id);
  pr.type = j.type || pr.type;
  if (!row?.judgeable || !j.original) return;
  pr.orig[id] = j.original;
  pr.fix[id] = { doi: j.corrected_doi_o || "", title: j.corrected_study_o || "" };
  if (j.outcome) {
    const quote = j.edited_outcome_quote || row.outcome_phrase || "";
    pr.out[_prCheckKey(row)] = {
      answer: j.outcome === "correct" ? (j.outcome_quote_fix ? "better" : "right") : j.outcome,
      corrected: j.corrected_outcome || null,
      quote,
      // Where the edit is from comes with it, while the table still counts it an edit.
      source: _prQuoteEdited(quote, row.outcome_phrase) ? (j.edited_out_quote_source || null) : null,
    };
  }
}

const _prDoi = (o) => String(o.doi_o || "").trim().toLowerCase();
const _prFingerprint = (o) => `${_prDoi(o)}|${o.outcome || ""}|${_prNormQuote(o.outcome_phrase)}`;

function _prSaveDraft() {
  const pr = state.paperReview;
  // Under an assignment opened over the table, state.judgement is the assignment's.
  if (!pr || state.currentPair !== pr.pair) return;
  try {
    localStorage.setItem(_PAPER_DRAFT_KEY(pr.pair.doi_r), JSON.stringify({
      judgement: state.judgement, type: pr.type, orig: pr.orig, fix: pr.fix,
      pulled: pr.pulled, out: pr.out, drafts: pr.drafts,
      // Every claimed row, not only the live: a lost row's answers return with it.
      fingerprints: Object.fromEntries(pr.originals.filter(o => o.queue_id).map(o => [o.record_id, _prFingerprint(o)])),
    }));
  } catch (_) { /* a full store costs the draft, never the page */ }
}

// A nightly import can change a record while its draft waits. An outcome answer made
// against other evidence must be given again.
function _prRestoreDraft(pair) {
  const pr = state.paperReview;
  let draft = null;
  try { draft = JSON.parse(localStorage.getItem(_PAPER_DRAFT_KEY(pair.doi_r))); } catch (_) { /* no draft */ }
  if (!draft) return;
  const live = new Map(_prLive().map(o => [String(o.record_id), o]));
  const keep = (obj) => Object.fromEntries(Object.entries(obj || {}).filter(([id]) => live.has(id)));
  pr.type = draft.type || null;
  pr.orig = keep(draft.orig); pr.fix = keep(draft.fix); pr.pulled = keep(draft.pulled);
  pr.drafts = Array.isArray(draft.drafts) ? draft.drafts : [];
  if (draft.judgement) state.judgement = { ...state.judgement, ...draft.judgement };
  const changed = [...live.entries()].some(([id, o]) => draft.fingerprints?.[id] !== _prFingerprint(o));
  if (!changed) pr.out = draft.out || {};
  // Another DOI is another paper: "right paper?" was not answered about this one.
  for (const [id, o] of live) {
    if (!String(draft.fingerprints?.[id] ?? "").startsWith(`${_prDoi(o)}|`)) {
      delete pr.orig[id]; delete pr.fix[id]; delete pr.pulled[id];
    }
  }
  const gone = Object.keys(draft.orig || {}).filter(id => !live.has(id)).length;
  if (gone) showToast(`${gone} answer${gone === 1 ? "" : "s"} in your draft cannot be used: you no longer hold that original.`);
  else if (changed && Object.keys(draft.out || {}).length) showToast("A record changed since your draft. Check the outcomes again.");
}

function _prClearDraft(doi) {
  try { localStorage.removeItem(_PAPER_DRAFT_KEY(doi)); } catch (_) { /* nothing to clear */ }
}

function _prAuthors(authors) {
  const names = String(authors || "?").split(";").map(s => s.trim()).filter(Boolean);
  return names.length > 3 ? `${names[0]} et al.` : names.join("; ");
}

function _prOriginalMeta(o) {
  const href = _xoSafeHref(o.url_o);
  const link = o.doi_o
    ? `<a href="https://doi.org/${escapeHtml(o.doi_o)}" target="_blank" rel="noopener">${escapeHtml(o.doi_o)}</a>`
    : o.oa_work_id_o
    ? `<a href="https://openalex.org/${escapeHtml(o.oa_work_id_o)}" target="_blank" rel="noopener">OpenAlex ↗</a>`
    : href
    ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener">link ↗</a>`
    : `<span class="cs-nodoi">no registered DOI</span>`;
  const open = o.oa_url_o ? ` · <a href="${escapeHtml(o.oa_url_o)}" target="_blank" rel="noopener">🔓 OA</a>` : "";
  const study = o.study_o ? ` · Study ${escapeHtml(o.study_o)}` : "";
  return `${escapeHtml(_prAuthors(o.authors_o))} · ${escapeHtml(fmtYear(o.year_o))}${study} · ${link}${open}`;
}

function _prOriginalCell(o, number) {
  const pr = state.paperReview, id = o.record_id, evidence = _prEvidence(o.link_evidence);
  const fix = pr.fix[id] || {};
  return `
    <td class="pr-original">
      <span class="pr-num">${number}</span>
      <div class="pr-title">${escapeHtml(o.title_o || "(no title)")}</div>
      <div class="pr-meta">${_prOriginalMeta(o)}</div>
      ${evidence ? `<button type="button" class="link-btn pr-why" data-pr="why" data-id="${id}">${pr.why[id] ? "hide" : "why was this coded?"}</button>` : ""}
      ${pr.why[id] && evidence ? `<div class="pr-evidence">${escapeHtml(evidence)}</div>` : ""}
      ${pr.orig[id] === "wrong" ? `
        <div class="pr-fix">
          <label>Know the right paper? Add it and you'll check its outcome. Otherwise nothing more is needed.</label>
          <input type="text" data-pr-input="fix-doi" data-id="${id}" placeholder="DOI or URL (optional)" value="${escapeHtml(fix.doi || "")}">
          <input type="text" data-pr-input="fix-title" data-id="${id}" placeholder="Title (optional)" value="${escapeHtml(fix.title || "")}">
        </div>` : ""}
    </td>`;
}

function _prAnswerCell(o, checkRows) {
  const pr = state.paperReview, id = o.record_id, answer = pr.orig[id];
  const canSeparate = _prNeedsOutcome(o) && !_prHasReplacement(o) && _prNormQuote(o.outcome_phrase) &&
    (pr.pulled[id] || checkRows.filter(_prNeedsOutcome).length > 1);
  return `
    <td class="pr-answer">
      <div class="pr-choices">
        ${[["correct", "Correct", "ok"], ["wrong", "Wrong", "no"], ["unsure", "Can't tell", "un"]].map(([v, l, c]) =>
          `<button type="button" class="${c}${answer === v ? " sel" : ""}" data-pr="orig" data-id="${id}" data-v="${v}">${l}</button>`).join("")}
      </div>
      ${canSeparate ? `<button type="button" class="link-btn pr-why" data-pr="${pr.pulled[id] ? "unpull" : "pull"}" data-id="${id}">${
        pr.pulled[id] ? "same outcome as the others" : "outcome differs for this one"}</button>` : ""}
    </td>`;
}

// The source picker's options for a check's edited quote, or "" when the quote is no
// edit and there is nothing to place. As on the one-record screen
// (_wireEditedQuoteSource), the suggestion is what the server would detect, against
// the abstract the validator sees, and picking it claims nothing.
const _prSuggestedSource = (quote) =>
  suggestQuoteSource(quote, state.judgement.edited_abstract || state.paperReview.pair.abstract_r);

function _prSourceOptions(check) {
  const answer = state.paperReview.out[check.key] || {};
  if (!_prQuoteEdited(answer.quote, check.quote)) return "";
  const suggestion = _prSuggestedSource(answer.quote);
  return _adminQuoteSourceOptions(answer.source || suggestion,
    { suggested: answer.source ? null : suggestion, blank: null });
}

// Redraws one check's picker in place. The quote's textarea stays open while the
// validator types, so a keystroke or a pick redraws only this, never the table, which
// would take the textarea's focus.
function _prDrawSource(cell) {
  const sel = cell?.querySelector('[data-pr-input="source"]');
  const check = sel && _prChecks().find(c => c.key === sel.dataset.key);
  if (!check) return;
  const options = _prSourceOptions(check);
  sel.parentElement.classList.toggle("hidden", !options);
  if (options) sel.innerHTML = options;
}

function _prCheckCell(check) {
  const pr = state.paperReview, asked = _prAsked(check), key = escapeHtml(check.key);
  const answer = pr.out[check.key] || {};
  if (!asked.length) {
    return `<td class="pr-check" rowspan="${check.rows.length}"><span class="pr-none">Marked as the wrong paper, so there is no outcome to check.</span></td>`;
  }
  const replaced = asked.length === 1 && _prHasReplacement(asked[0]);
  const heading = asked.length > 1 ? `One check for these ${asked.length} originals`
    : replaced ? "Outcome for the paper you added"
    : check.rows.length > 1 ? `For ${escapeHtml(_prShortName(asked[0]))}` : "";
  const label = (check.outcome || "").toLowerCase();
  const canAgree = !!_canonicalOutcome(check.outcome);
  const choices = [["right", "Looks right", "ok"], ["better", "Right outcome, better quote", "ok"],
                   ["wrong", "Mischaracterised", "no"], ["unsure", "Can't tell", "un"]];
  const sourceOptions = _prSourceOptions(check);
  return `
    <td class="pr-check${asked.length > 1 ? " shared" : ""}" rowspan="${check.rows.length}">
      <div class="pr-check-head">
        <span class="outcome-label ${escapeHtml(label)}">${check.outcome ? escapeHtml(fmtOutcome(label)) : "No outcome extracted"}</span>
        ${heading ? `<strong>${heading}</strong>` : ""}
      </div>
      <div class="pr-quote">${check.quote ? `“${escapeHtml(check.quote)}”` : "<em>No outcome quote was extracted.</em>"}</div>
      <div class="pr-choices">
        ${choices.map(([v, l, c]) => `<button type="button" class="${c}${answer.answer === v ? " sel" : ""}" data-pr="out" data-key="${key}" data-v="${v}"${v !== "unsure" && v !== "wrong" && !canAgree ? " disabled" : ""}>${l}</button>`).join("")}
      </div>
      ${answer.answer === "wrong" ? `
        <p class="pr-sub">What is the correct outcome?</p>
        <div class="pr-choices small">
          ${["successful", "failed", "mixed", _FLAWED_OUTCOME, "uninformative", "descriptive only", "cannot_be_determined"]
            .filter(v => v !== _canonicalOutcome(check.outcome))
            .map(v => `<button type="button" class="${answer.corrected === v ? "sel" : ""}" data-pr="corr" data-key="${key}" data-v="${escapeHtml(v)}">${escapeHtml(fmtOutcome(v))}</button>`).join("")}
        </div>` : ""}
      ${answer.answer === "better" || answer.answer === "wrong" ? `
        <textarea class="pr-quote-edit" rows="2" data-pr-input="quote" data-key="${key}" placeholder="A quote that shows it…">${escapeHtml(answer.quote ?? check.quote)}</textarea>
        <label class="outcome-quote-source-row${sourceOptions ? "" : " hidden"}">
          <span>Where is the new quote from?</span>
          <select class="admin-select repro-quote-source" data-pr-input="source" data-key="${key}">${sourceOptions}</select>
        </label>` : ""}
    </td>`;
}

function _prDraftForm(entry, i) {
  const input = (field, label, cls = "") => `
    <label class="${cls}">${label}<input type="text" maxlength="${XO_LIMITS[field]}" data-pr-input="draft" data-i="${i}" data-field="${field}" value="${escapeHtml(entry[field] || "")}"></label>`;
  return `
    <div class="pr-draft">
      <div class="pr-draft-head"><strong>Another original</strong><span class="pr-flag">your suggestion · an admin reviews it</span>
        <button type="button" class="link-btn" data-pr="draft-remove" data-i="${i}">remove</button></div>
      <div class="pr-draft-grid">
        ${input("doi_or_url", "DOI or link", "wide")}${input("study", "Study (optional)")}
        ${input("title", "Title or reference, if there is no DOI", "full")}
        ${input("note", "Note (optional): anything the admin should know, such as a different outcome or quote", "full")}
      </div>
    </div>`;
}

function _prFooter() {
  const pr = state.paperReview, n = _prLive().length, left = _prRemaining();
  const suggestions = pr.drafts.filter(_xoComplete).length;
  const text = pr.type === "not_validation"
    ? `Rejects the paper for ${n === 1 ? "this original" : `all ${n} originals`}`
    : left ? `${left} answer${left === 1 ? "" : "s"} left`
    : `Ready: ${n} judgement${n === 1 ? "" : "s"}${suggestions ? ` and ${suggestions} suggestion${suggestions === 1 ? "" : "s"}` : ""}`;
  return `<span class="pr-progress">${text}</span>
    <button type="button" class="btn-primary" id="pr-submit" data-pr="submit"${left ? " disabled" : ""}>${n > 1 ? `Submit all ${n}` : "Submit"}</button>`;
}

function _renderPaperReview() {
  const pr = state.paperReview, body = $("#pr-body");
  if (!pr || !body) return;
  const p = pr.pair, n = _prLive().length, rejected = pr.type === "not_validation";
  const other = "reproduction";
  let number = 0;
  const rows = [];
  if (!rejected) {
    for (const check of _prChecks()) {
      check.rows.forEach((o, i) => {
        number++;
        rows.push(`<tr class="${_prNeedsOutcome(o) ? "" : "pr-wrong"}">${_prOriginalCell(o, number)}${_prAnswerCell(o, check.rows)}${i === 0 ? _prCheckCell(check) : ""}</tr>`);
      });
    }
    for (const o of pr.originals.filter(x => !x.judgeable)) {
      number++;
      rows.push(`<tr class="pr-context"><td class="pr-original"><span class="pr-num">${number}</span>
        <div class="pr-title">${escapeHtml(o.title_o || "(no title)")}</div><div class="pr-meta">${_prOriginalMeta(o)}</div></td>
        <td colspan="2"><span class="pr-flag">no answer needed from you</span></td></tr>`);
    }
  }
  body.innerHTML = `
    <div class="pr-type">
      <p class="question">The system classified this paper as&ensp;<span class="outcome-label ${escapeHtml(p.type)}">${escapeHtml(p.type)}</span>&ensp;— is that correct?
        ${n > 1 ? `<span class="pr-flag">asked once for all ${n}</span>` : ""}</p>
      <div class="pr-choices">
        <button type="button" class="ok${pr.type === p.type ? " sel" : ""}" data-pr="type" data-v="${escapeHtml(p.type)}">✓ Correct</button>
        <button type="button" class="un" data-pr="type" data-v="${other}">Actually ${other}</button>
        <button type="button" class="no${rejected ? " sel" : ""}" data-pr="type" data-v="not_validation">✗ Does not meet inclusion criteria</button>
      </div>
    </div>
    ${pr.type && !rejected ? `
      <div class="pr-table-wrap">
        <table class="pr-table">
          <thead><tr><th>Original <span class="pr-count">(${n} to check)</span></th><th>Right paper?</th><th>Outcome: originals with the same outcome and quote share one check</th></tr></thead>
          <tbody>${rows.join("")}</tbody>
        </table>
      </div>
      ${pr.drafts.map(_prDraftForm).join("")}
      ${pr.drafts.length < XO_MAX ? `<button type="button" class="pr-add-btn" data-pr="draft-add">＋ Add another original</button>` : ""}` : ""}
    ${pr.type ? `
      <label class="pr-note">Note (optional)
        <textarea rows="2" data-pr-input="note">${escapeHtml(state.judgement.comment || "")}</textarea></label>
      <div class="pr-foot" id="pr-foot">${_prFooter()}</div>` : ""}`;
  _prSaveDraft();
}

function _prRefreshFooter() {
  const foot = $("#pr-foot");
  if (foot) foot.innerHTML = _prFooter();
  _prSaveDraft();
}

// Rows the table reserved but will not answer go back to the front of the prefetch
// buffer. /next-pairs never serves a record this validator already holds, so nothing
// else would hand them back. Each shares the paper's details with `pair` and has its
// own from the claim. In hard mode they lapse, like the buffer on a mode switch.
function _prReturnToBuffer(originals, pair) {
  if (state.mode === "hard") return;
  const current = String(state.currentPair?.record_id), pending = _pendingRecordIds();
  const rows = originals.filter(o => {
    const id = String(o.record_id);
    return o.judgeable && id !== current && !pending.has(id) && !_pairBuffer.some(b => String(b.record_id) === id);
  });
  _pairBuffer.unshift(...rows.map(o => ({
    ...pair, ...o, started: false, resumed: false,
    coded_originals: (pair.coded_originals || []).map(c => ({ ...c, is_current: String(c.record_id) === String(o.record_id) })),
  })));
}

// Reproductions are coded on two axes per record, which the table does not ask.
function _prContinueOneByOne() {
  const pr = state.paperReview, pair = pr.pair;
  state.paperReview = null;
  try { localStorage.setItem(_PAPER_OPT_OUT_KEY(pair.doi_r), "1"); } catch (_) { /* the screen still works */ }
  _prClearDraft(pair.doi_r);
  const saved = state.judgement;
  _showActivePair(pair);
  _prReturnToBuffer(pr.originals, pair);
  state.judgement = { ...state.judgement, corrected_study_r: saved.corrected_study_r, edited_abstract: saved.edited_abstract,
                      corrected_url_r: saved.corrected_url_r, doi_r_published: saved.doi_r_published, comment: saved.comment };
  const card = $("#pair-card");
  _restoreDraftInputs(card, state.judgement);
  _replayGates(card, { type: "reproduction" });
  showToast("Reproductions are coded on two axes, so these originals continue one at a time.");
}

function _onPaperReviewClick(e) {
  const el = e.target.closest("[data-pr]");
  if (!el || el.disabled) return;
  const pr = state.paperReview, action = el.dataset.pr, id = el.dataset.id, value = el.dataset.v, key = el.dataset.key;
  if (action === "type") {
    if (value === "reproduction") return _prContinueOneByOne();
    pr.type = value;
  } else if (action === "orig") {
    pr.orig[id] = pr.orig[id] === value ? null : value;
    if (!pr.orig[id]) delete pr.orig[id];
  } else if (action === "why") pr.why[id] = !pr.why[id];
  else if (action === "pull") pr.pulled[id] = true;
  else if (action === "unpull") delete pr.pulled[id];
  else if (action === "out") {
    const check = _prChecks().find(c => c.key === key);
    const previous = pr.out[key] || {};
    // The quote and where it is from carry over to another answer, and go with a cleared one.
    pr.out[key] = previous.answer === value ? {}
      : { answer: value, corrected: null, quote: previous.quote ?? check?.quote ?? "", source: previous.source || null };
  } else if (action === "corr") pr.out[key].corrected = value;
  else if (action === "draft-add") pr.drafts.push(_blankXo());
  else if (action === "draft-remove") pr.drafts.splice(Number(el.dataset.i), 1);
  else if (action === "submit") return _submitPaperReview();
  _renderPaperReview();
}

function _onPaperReviewInput(e) {
  const el = e.target, kind = el.dataset.prInput, pr = state.paperReview;
  if (!kind) return;
  if (kind === "note") state.judgement.comment = el.value;
  else if (kind === "quote") {
    const answer = pr.out[el.dataset.key], check = _prChecks().find(c => c.key === el.dataset.key);
    answer.quote = el.value;
    // A source belongs to the edited quote: none is left once the words are the extracted ones.
    if (!_prQuoteEdited(answer.quote, check?.quote)) answer.source = null;
    _prDrawSource(el.closest(".pr-check"));
  } else if (kind === "source") {
    // The select's own input event. Picking the suggestion is leaving it.
    const answer = pr.out[el.dataset.key];
    answer.source = el.value && el.value !== _prSuggestedSource(answer.quote) ? el.value : null;
    _prDrawSource(el.closest(".pr-check"));
  } else if (kind === "draft") pr.drafts[Number(el.dataset.i)][el.dataset.field] = el.value;
  else {
    const id = el.dataset.id, row = pr.originals.find(o => o.record_id === id);
    const had = _prHasReplacement(row);
    pr.fix[id] = { ...(pr.fix[id] || {}), [kind === "fix-doi" ? "doi" : "title"]: el.value };
    if (had !== _prHasReplacement(row)) {
      // A replacement moves the row into its own check. Typing carries on.
      const selector = `[data-pr-input="${kind}"][data-id="${id}"]`;
      _renderPaperReview();
      const next = $("#pr-body").querySelector(selector);
      next?.focus();
      next?.setSelectionRange(next.value.length, next.value.length);
      return;
    }
  }
  _prRefreshFooter();
}

function _prJudgementFor(o, attachSuggestions) {
  const pr = state.paperReview, s = state.judgement, id = o.record_id;
  const fix = pr.fix[id] || {};
  const answer = _prNeedsOutcome(o) ? (pr.out[_prCheckKey(o)] || {}) : {};
  const edited = (answer.answer === "better" || answer.answer === "wrong") &&
    _quoteWords(answer.quote) !== _quoteWords(o.outcome_phrase) ? (answer.quote || "").trim() : "";
  return {
    ...blankJudgement(),
    corrected_study_r: s.corrected_study_r, corrected_url_r: s.corrected_url_r,
    doi_r_published: s.doi_r_published, edited_abstract: s.edited_abstract, comment: s.comment,
    type: pr.type,
    original: pr.orig[id] || null,
    corrected_doi_o: pr.orig[id] === "wrong" ? ((fix.doi || "").trim() || null) : null,
    corrected_study_o: pr.orig[id] === "wrong" ? ((fix.title || "").trim() || null) : null,
    outcome: answer.answer === "right" || answer.answer === "better" ? "correct" : (answer.answer || null),
    outcome_quote_fix: answer.answer === "better",
    corrected_outcome: answer.answer === "wrong" ? answer.corrected : null,
    edited_outcome_quote: edited || null,
    // A shared check places its quote for every original in it.
    edited_out_quote_source: edited ? (answer.source || null) : null,
    has_extra_originals: attachSuggestions && pr.drafts.length > 0,
    extra_originals: attachSuggestions ? pr.drafts : [],
  };
}

async function _submitPaperReview() {
  const pr = state.paperReview, card = $("#pair-card");
  if (!pr || _prRemaining()) return;
  ["#url-r-edit", "#doi-r-published-edit"].forEach((sel) => {
    const el = card.querySelector(sel);
    if (el && !el.classList.contains("hidden")) el.blur();
  });
  if (!card.querySelector("#title-edit")?.classList.contains("hidden")) {
    _shakeAndHint(card.querySelector("#fix-title-btn"), "The title correction is not saved yet. Save it to continue.");
    return;
  }
  if (!card.querySelector("#abstract-edit")?.classList.contains("hidden")) {
    _shakeAndHint(card.querySelector("#edit-abstract-btn"), 'You have an unsaved abstract edit — click "save edited abstract" first.');
    return;
  }
  // Each original is its own check, except a paper rejected as a whole.
  const originalsRead = pr.type === "not_validation" ? 1 : _prLive().length;
  if (!await _confirmNotTooFast(TOO_FAST_THRESHOLD_MS * originalsRead)) return;
  if (state.paperReview !== pr) return;
  // A row whose hold lapsed would only be refused later, in the background.
  try {
    if (!await _prSyncHolds()) return;
  } catch (_) { /* offline: the durable queue sends these when it can */ }
  if (state.paperReview !== pr) return;

  const live = _prLive(), checks = _prChecks();
  const pair = pr.pair;
  // Suggestions travel once, on a row that stays: one marked wrong with no replacement
  // can be removed by an admin, and its suggestions would go with it.
  const carrier = live.find(_prNeedsOutcome) || live[0];
  const items = live.map((o) => {
    const check = checks.find(c => c.key === _prCheckKey(o));
    const asked = _prAsked(check);
    const payload = _buildJudgePayload({ ...pair, ...o }, _prJudgementFor(o, o === carrier));
    payload.additional_checks = {
      ...(payload.additional_checks || {}),
      paper_review: {
        originals: live.length,
        outcome_group: _prNeedsOutcome(o) && pr.type !== "not_validation" ? String(asked[0].record_id) : `none:${o.record_id}`,
        outcome_shared: _prNeedsOutcome(o) && pr.type !== "not_validation" && asked.length > 1,
      },
    };
    return { payload, label: `${pair.title_r || pair.doi_r} · ${_prShortName(o)}` };
  });
  _prClearDraft(pair.doi_r);
  state.paperReview = null;
  for (const item of items) _enqueueSubmit(item.payload, item.label, pr.group);
  await loadNextPair(false);
}

async function _onSkipPaper() {
  const pr = state.paperReview;
  if (!pr) return;
  const details = await showSkipReasonDialog();
  if (!details || state.paperReview !== pr) return;
  const failures = [];
  const released = (o) => { o.judgeable = false; delete pr.orig[o.record_id]; };
  for (const o of _prLive()) {
    try {
      await api("/skip", "POST", { record_id: String(o.record_id), pair_id: o.pair_id,
                                   reason_code: details.reason_code, comment: details.comment });
      released(o);
    } catch (e) {
      if (_slotNoLongerOwned(e)) released(o);
      else failures.push(e.message);
    }
  }
  if (state.paperReview !== pr) return;   // a second Skip has already moved on
  if (failures.length) {
    // A released row has left the table, or submitting it would only be refused. So
    // has one the server no longer gives this validator (a skip whose answer got lost).
    try {
      const held = await _prHeldIds();
      _prLive().filter(o => !held.has(String(o.record_id))).forEach(released);
    } catch (_) { /* the rows released above are out either way */ }
    if (_prLive().length) {
      _renderPaperReview();
      await showAlert(`Some originals could not be released: ${failures[0]} They stay in this table with your answers.`);
      return;
    }
  }
  _prClearDraft(pr.pair.doi_r);
  state.paperReview = null;
  showToast(details.reason_code === "inaccessible" ? "Sent to Restricted access." : "Paper skipped — context saved.");
  try {
    await refreshAll();
  } catch (e) {
    await showAlert(`The paper was released, but the next record could not load: ${e.message}`);
  }
}

/* ---------- Guided Tour ---------- */
const TOUR_STEPS = [
  {
    sel: null,
    title: "Here's your workspace",
    body: "Each entry is a replication study. You'll check three things the automated extraction found: the study type, the original paper, and the reported outcome.",
  },
  {
    sel: ".pair-header",
    title: "The paper",
    body: "Read the title, authors, and abstract. Click the <em>DOI</em> link (next to the authors) or <em>Scholar</em> to open the full paper. If the title has a typo, use <em>fix typo</em>; if the abstract is missing or wrong, use <em>edit abstract</em>; and if the link is wrong or paywalled, use <em>suggest link</em> to propose a better one.",
  },
  {
    sel: "#gate-1",
    also: [".pair-header"],
    title: "i. Type check",
    body: "Is this a <em>Replication</em> (different data), a <em>Reproduction</em> (same data), or does it <em>not meet FLoRA inclusion criteria</em>? This is the first thing you verify.",
  },
  {
    sel: "#gate-2",
    also: [".pair-header"],
    title: "ii. Original check",
    body: "Is this the study being replicated? Most are right. If not, choose <em>Wrong paper</em> and suggest the correct DOI or title, or press <em>Skip</em> if you're unsure.",
  },
  {
    sel: "#gate-3",
    also: [".pair-header"],
    title: "iii. Outcome check",
    body: "Does the outcome label and supporting quote match what the authors actually concluded? You can <em>edit the quote</em> to extend or correct it.",
  },
  {
    sel: ".note-section",
    side: "left",
    title: "Notes · +3 pts",
    body: "Add an optional note to flag anything unusual — a correction, an ambiguity, or useful context. Notes earn bonus points.",
  },
  {
    sel: ".actions",
    title: "Submit",
    body: "Once all three gates are answered, <em>Submit</em> becomes active. Your judgement is saved and the next entry loads straight away.",
  },
];

let _tourStep = 0;
let _tourDragged = false;   // true once the user drags the callout (until next step)

function _makeTourDraggable() {
  const callout = $("#tour-callout");
  if (!callout || callout._dragWired) return;
  callout._dragWired = true;
  let sx, sy, sl, st, dragging = false;
  callout.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button, a, input, textarea")) return;   // not from controls
    const rect = callout.getBoundingClientRect();
    callout.style.transform = "";
    callout.style.left = rect.left + "px";
    callout.style.top  = rect.top + "px";
    sx = e.clientX; sy = e.clientY; sl = rect.left; st = rect.top;
    dragging = true; _tourDragged = true;
    callout.classList.add("tour-dragging");
    try { callout.setPointerCapture(e.pointerId); } catch (_) {}
    e.preventDefault();
  });
  callout.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const nl = Math.max(0, Math.min(sl + (e.clientX - sx), window.innerWidth  - callout.offsetWidth));
    const nt = Math.max(0, Math.min(st + (e.clientY - sy), window.innerHeight - callout.offsetHeight));
    callout.style.left = nl + "px";
    callout.style.top  = nt + "px";
  });
  const end = (e) => { dragging = false; callout.classList.remove("tour-dragging"); try { callout.releasePointerCapture(e.pointerId); } catch (_) {} };
  callout.addEventListener("pointerup", end);
  callout.addEventListener("pointercancel", end);
}

function startTour(pair) {
  const card = $("#onb-card");
  card.classList.remove("hidden");
  renderPairInto(card, pair, { onboarding: true, judgeCount: 0 });

  // Reveal all gates so user can see the full layout
  card.querySelector("#gate-2")?.classList.remove("hidden");
  card.querySelector("#gate-3")?.classList.remove("hidden");

  // Disable all interactive elements so clicks don't trigger real actions
  card.querySelectorAll("button, input, textarea, a").forEach(el => {
    el.dataset.tourDisabled = "1";
    el.style.pointerEvents = "none";
  });

  applySplitLayout();
  $("#tour-overlay").classList.remove("hidden");
  _makeTourDraggable();
  showTourStep(0);
}

function showTourStep(idx) {
  _tourStep = idx;
  _tourDragged = false;   // each step re-positions; user can drag within a step
  const step = TOUR_STEPS[idx];
  const total = TOUR_STEPS.length;

  $("#tour-step-label").textContent = `${idx + 1} / ${total}`;
  $("#tour-title").textContent = step.title;
  $("#tour-body").innerHTML = step.body;
  $("#tour-next-btn").textContent = idx === total - 1 ? "Start calibration →" : "Next →";

  // Dots
  $("#tour-dots").innerHTML = TOUR_STEPS.map((_, i) =>
    `<span class="tour-dot${i === idx ? " active" : ""}"></span>`
  ).join("");

  // Remove previous highlights
  document.querySelectorAll(".tour-highlight").forEach(el => el.classList.remove("tour-highlight"));
  document.querySelectorAll(".tour-highlight-secondary").forEach(el => el.classList.remove("tour-highlight-secondary"));

  // Apply highlight to primary target (white/bright) and secondary elements (dimmed)
  const card = $("#onb-card");
  let target = null;
  if (step.sel) {
    target = card.querySelector(step.sel);
    if (target) {
      target.classList.add("tour-highlight");
      target.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }
  if (step.also) {
    step.also.forEach(sel => {
      const el = card.querySelector(sel);
      if (el) el.classList.add("tour-highlight-secondary");
    });
  }

  // Show & position callout
  const callout = $("#tour-callout");
  callout.classList.remove("hidden");
  positionTourCallout(target, step.side);
}

function positionTourCallout(target, side) {
  const callout = $("#tour-callout");
  if (_tourDragged) return;   // keep the user's dragged position
  const MARGIN = 12;
  const vh = window.innerHeight;
  const vw = window.innerWidth;
  const CW = Math.min(320, vw - MARGIN * 2);

  callout.style.width = CW + "px";

  if (!target) {
    callout.style.cssText = `width:${CW}px;top:50%;left:50%;transform:translate(-50%,-50%)`;
    return;
  }

  callout.style.transform = "";
  const rect = target.getBoundingClientRect();
  const calloutH = callout.offsetHeight || 220;

  let top, left;

  if (side === "left") {
    left = rect.left - CW - MARGIN;
    if (left < MARGIN) left = MARGIN;
    top = Math.max(MARGIN, Math.min(rect.top, vh - calloutH - MARGIN));
  } else {
    if (rect.bottom + calloutH + MARGIN < vh) {
      top = rect.bottom + MARGIN;
    } else {
      top = vh - calloutH - MARGIN;
    }
    top = Math.max(MARGIN, top);
    left = Math.max(MARGIN, Math.min(rect.left, vw - CW - MARGIN));
  }

  callout.style.top  = top + "px";
  callout.style.left = left + "px";
}

window.addEventListener("resize", () => {
  const callout = $("#tour-callout");
  if (!callout || callout.classList.contains("hidden")) return;
  const target = document.querySelector(".tour-highlight");
  const step = TOUR_STEPS[_tourStep];
  positionTourCallout(target || null, step?.side);
});

function endTour() {
  document.querySelectorAll(".tour-highlight").forEach(el => el.classList.remove("tour-highlight"));
  document.querySelectorAll(".tour-highlight-secondary").forEach(el => el.classList.remove("tour-highlight-secondary"));
  $("#tour-overlay").classList.add("hidden");
  $("#tour-callout").classList.add("hidden");

  // Reset card and show calibration intro
  const card = $("#onb-card");
  card.classList.add("hidden");
  card.innerHTML = "";
  $("#onb-intro").classList.remove("hidden");
}

$("#tour-next-btn").onclick = () => {
  if (_tourStep >= TOUR_STEPS.length - 1) endTour();
  else showTourStep(_tourStep + 1);
};
$("#tour-skip-btn").onclick = endTour;

/* ---------- Keyboard ---------- */
document.addEventListener("keydown", (e) => {
  const onb = !$("#onboarding-screen").classList.contains("hidden");
  const game = !$("#game-screen").classList.contains("hidden");
  if (e.key === "Escape") { closeFaq(); return; }
  if (document.querySelector('[role="dialog"]:not(.hidden)')) return;
  if (!onb && !game) return;
  if (e.key === "Enter") {
    if (e.target.tagName === "TEXTAREA" && !(e.metaKey || e.ctrlKey)) return;
    if (e.target.tagName === "INPUT" && !(e.metaKey || e.ctrlKey)) return;
    // Nor does a quote's source picker: Enter there settles the pick, not the paper.
    if (e.target.tagName === "SELECT" && !(e.metaKey || e.ctrlKey)) return;
    // A button or link reached from the keyboard answers Enter itself: Tab to
    // "Right outcome, better quote" and Enter must choose it, not submit the
    // previous answer. One that merely kept focus after a mouse click still
    // gives Enter to Submit, the shortcut this handler exists for.
    if (e.target.closest?.("button, a") && !["submit-btn", "pr-submit"].includes(e.target.id)) {
      let fromKeyboard = false;
      try { fromKeyboard = e.target.matches(":focus-visible"); } catch (_) {}
      if (fromKeyboard) return;
    }
    e.preventDefault();
    const btn = $("#pr-submit") || $("#submit-btn");
    if (btn && !btn.disabled) btn.click();
  }
});

/* ---------- Too-fast guard ---------- */
const TOO_FAST_THRESHOLD_MS = 17000;

function _shakeAndHint(anchorEl, message) {
  const card = $("#pair-card");
  const existing = card?.querySelector(".unsaved-hint");
  if (existing) existing.remove();

  const hint = document.createElement("div");
  hint.className = "unsaved-hint";
  hint.textContent = message;

  // Shake the anchor button
  if (anchorEl) {
    anchorEl.classList.add("unsaved-shake");
    anchorEl.addEventListener("animationend", () => anchorEl.classList.remove("unsaved-shake"), { once: true });
  }

  // Insert the hint above the first gate (consistent position for all three warning types)
  const firstGate = card?.querySelector(".gate");
  if (firstGate) {
    firstGate.insertAdjacentElement("beforebegin", hint);
    hint.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } else if (card) {
    card.prepend(hint);
  }

  // Auto-remove after 6 seconds
  setTimeout(() => hint.remove(), 6000);
}

/* ---------- Quote-in-abstract gate ---------- */
// Mirrors the backend's normalisation (consensus_engine._normalize): lowercase,
// keep only a-z0-9 — case, punctuation and whitespace never cause a mismatch.
function _normForMatch(s) {
  return (s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

// Smallest edit distance between `needle` and ANY substring of `haystack`
// (semi-global alignment: the window may start and end anywhere). O(m·n),
// two rolling rows — a few ms at abstract sizes.
function _bestWindowEditDistance(needle, haystack) {
  const m = needle.length, n = haystack.length;
  let prev = new Int32Array(n + 1);   // i = 0 row: all zeros (window start is free)
  let curr = new Int32Array(n + 1);
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const nc = needle.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const sub = prev[j - 1] + (nc === haystack.charCodeAt(j - 1) ? 0 : 1);
      const del = prev[j] + 1;
      const ins = curr[j - 1] + 1;
      curr[j] = sub < del ? (sub < ins ? sub : ins) : (del < ins ? del : ins);
    }
    const swap = prev; prev = curr; curr = swap;
  }
  let best = prev[0];
  for (let j = 1; j <= n; j++) if (prev[j] < best) best = prev[j];
  return best;
}

// Does the quote (fuzzily) appear in the abstract? Exact normalised containment
// first; otherwise accept when the closest window differs by ≤15% of the quote
// length — tolerant of OCR/parsing fixes, still catches absent quotes.
// Validators legitimately splice non-adjacent passages with an ellipsis
// ("A ... B"); normalisation would glue the halves together and bill the whole
// skipped gap as edit distance, so each ellipsis-separated fragment is checked
// on its own instead.
function _fragmentInAbstract(q, a) {
  if (a.includes(q)) return true;
  if (q.length * a.length > 5e6) return false;  // degenerate sizes: exact check only
  return _bestWindowEditDistance(q, a) <= Math.ceil(q.length * 0.15);
}

function quoteAppearsInAbstract(quote, abstract) {
  const a = _normForMatch(abstract);
  if (!a) return true;                          // nothing to check against
  const fragments = String(quote || "")
    .split(/(?:\.{3,}|…|\[\s*(?:\.{3,}|…)\s*\])/)
    .map(_normForMatch)
    .filter((f) => f.length >= 10);             // too short to match meaningfully
  if (fragments.length) return fragments.every((f) => _fragmentInAbstract(f, a));
  const q = _normForMatch(quote);
  return !q || _fragmentInAbstract(q, a);
}

async function guardedSubmit() {
  // Check for unsaved edits in the three interactive sections
  const card = $("#pair-card");

  // "I cannot access this article" — this is a report, not a judgement, so skip
  // all the judgement guards (unsaved edits, abstract, too-fast).
  if (state.judgement.no_access) { await submitJudgement(); return; }

  // Keyboard submits (Ctrl/Cmd+Enter) bypass the blur auto-save of the two
  // inline link/DOI inputs — persist any open one before the guards run.
  ["#url-r-edit", "#doi-r-published-edit"].forEach((sel) => {
    const el = card?.querySelector(sel);
    if (el && !el.classList.contains("hidden")) el.blur();
  });
  // Likewise the outcome quote editor, which the mousedown guard keeps focused
  // through this click (so the click is not lost to the editor closing under it).
  card?.querySelector("#outcome-quote-edit:not(.hidden)")
    ?.dispatchEvent(new CustomEvent("quote:commit"));

  // 1. Title correction panel open but not saved — block regardless of content
  const titleEdit = card?.querySelector("#title-edit");
  if (titleEdit && !titleEdit.classList.contains("hidden")) {
    _shakeAndHint(
      card.querySelector("#fix-title-btn"),
      'The title correction is not saved yet. Save it to continue.'
    );
    return;
  }

  // 2. Paper suggestion open but not saved (oc-saved-confirm not visible AND inputs have content)
  const ocConfirm = card?.querySelector("#oc-saved-confirm");
  const ocDoi     = card?.querySelector("#corrected-doi-input");
  const ocStudy   = card?.querySelector("#corrected-study-input");
  const ocVisible = card?.querySelector("#original-correction");
  if (
    ocVisible && !ocVisible.classList.contains("hidden") &&
    ocConfirm && ocConfirm.classList.contains("hidden") &&
    ((ocDoi?.value.trim()) || (ocStudy?.value.trim()))
  ) {
    _shakeAndHint(
      card.querySelector("#oc-save-btn"),
      'You have unsaved content — click "Save suggestion" to keep it, or "Skip" to continue without saving.'
    );
    return;
  }

  // 3. Quote edit open but not saved
  const quoteEdit = card?.querySelector("#outcome-quote-edit");
  if (quoteEdit && !quoteEdit.classList.contains("hidden") && quoteEdit.value.trim()) {
    _shakeAndHint(
      card.querySelector("#edit-quote-btn"),
      'You have an unsaved quote edit — click "save edited quote" first.'
    );
    return;
  }

  // 4. Abstract edit open but not saved
  const abstractEdit = card?.querySelector("#abstract-edit");
  if (abstractEdit && !abstractEdit.classList.contains("hidden")) {
    _shakeAndHint(
      card.querySelector("#edit-abstract-btn"),
      'You have an unsaved abstract edit — click "save edited abstract" first.'
    );
    return;
  }

  // 5. Abstract must not be empty — required in normal mode. Hard-mode records
  // are expected to lack an abstract (the validator opens the full article).
  const hasAbstract = (state.currentPair?.abstract_r || "").trim() ||
                      (state.judgement.edited_abstract || "").trim();
  if (state.mode !== "hard" && !state.assignment && !hasAbstract) {
    _shakeAndHint(
      card?.querySelector("#edit-abstract-btn"),
      'This record has no abstract. Find it and paste it in with "edit abstract" before submitting.'
    );
    return;
  }

  if (await _confirmNotTooFast()) await submitJudgement();
}

async function _confirmNotTooFast(thresholdMs = TOO_FAST_THRESHOLD_MS) {
  const elapsed = _pairShownAt ? Date.now() - _pairShownAt : Infinity;
  if (elapsed >= thresholdMs) return true;
  const result = await showDialog({
    icon: "⚡",
    title: "That was fast.",
    message: `You submitted in under ${Math.round(thresholdMs / 1000)} seconds. Are you sure you had enough time to read it?`,
    buttons: [
      { label: "Yes, submit anyway →", value: "submit", primary: true },
      { label: "Read it again",         value: "reread" },
      { label: "Rest my eyes — log out", value: "logout", muted: true },
    ],
  });
  if (result === "logout") { logout(); return false; }
  return result !== "reread";
}

/* ---------- FAQ Modal ---------- */
const FAQ_URL = "https://raw.githubusercontent.com/forrtproject/fred-data/main/output/flora_faq.md";
let faqCache = null;

async function openFaq() {
  const modal = $("#faq-modal");
  const body  = $("#faq-body");
  modal.classList.remove("hidden");
  document.body.style.overflow = "hidden";

  if (faqCache) { body.innerHTML = faqCache; return; }

  body.innerHTML = '<p class="faq-loading">Loading…</p>';
  try {
    const res = await fetch(FAQ_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const md = await res.text();
    faqCache = marked.parse(md);
    body.innerHTML = faqCache;
  } catch (err) {
    body.innerHTML = `<p class="faq-error">Could not load FAQ (${err.message}). <a href="https://github.com/forrtproject/fred-data/blob/main/output/flora_faq.md" target="_blank" rel="noopener">Open on GitHub →</a></p>`;
  }
}

function closeFaq() {
  const modal = $("#faq-modal");
  if (modal.classList.contains("hidden")) return;
  modal.classList.add("hidden");
  document.body.style.overflow = "";
}

$("#mobile-continue-btn").onclick = () =>
  $("#mobile-warning").classList.add("dismissed");

$("#login-faq-btn").onclick  = openFaq;
$("#game-faq-btn").onclick   = openFaq;
$("#onb-faq-btn").onclick    = openFaq;
$("#faq-close-btn").onclick  = closeFaq;

const HELP_EMAIL = "lukas.roeseler@uni-muenster.de";
async function openHelp() {
  const result = await showDialog({
    title: "Contact support",
    message: `For questions or issues, email us at:<br><strong>${HELP_EMAIL}</strong>`,
    rawHtml: true,
    buttons: [
      { label: "Send email →", value: "mail", primary: true },
      { label: "OK", value: "ok" },
    ],
  });
  if (result === "mail") window.location.href = `mailto:${HELP_EMAIL}`;
}
$("#game-help-btn").onclick = openHelp;
$("#onb-help-btn").onclick  = openHelp;
onBackdropClick($("#faq-modal"), closeFaq);

/* ============================================================
   ADMIN PANEL
   ============================================================ */

let _adminFilter    = "all";
let _adminSearch    = "";
let _adminHideMine  = false;     // "Hide entries I validated"
let _adminPage      = 1;
let _adminSort      = "";        // column key, "" = default ordering
let _adminSortDir   = "desc";    // "asc" | "desc"
let _adminEntryIds   = [];   // ordered record_ids on current page
let _adminCurrentIdx = -1;  // index of currently open record
let _adminShownId = null;   // the record the detail modal last rendered
let _adminDetailCache = {};  // record_id → preloaded detail data
let _adminFetchSeq = 0;     // the latest entry-list request; an older answer is dropped
let _adminResetOwed = false; // a reset's Loading row is up and not yet answered
const ADMIN_PER_PAGE = 50;

async function adminApi(path, method = "GET", body = null) {
  // No bearer header: the session cookie is sent automatically and the page
  // cannot read it, so an injected script cannot lift the credential.
  const opts = { method, headers: { "Content-Type": "application/json" } };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch("/api/admin" + path, opts);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    // FastAPI's detail can be an object (or a validation array); String()-ing one
    // yields "[object Object]", so unwrap it before building the message.
    let detail = err.detail;
    if (detail && typeof detail === "object") {
      detail = detail.message || (Array.isArray(detail) ? detail.map((d) => d.msg).join("; ") : null);
    }
    const error = new Error(detail || res.statusText || `Server error (HTTP ${res.status})`);
    error.status = res.status;          // callers branch on this, never on the text
    error.headers = res.headers;
    error.detail = err.detail;          // preserve structured conflict metadata
    throw error;
  }
  return res.json();
}

async function adminLogin(handle, password, remember = false) {
  const resp = await fetch("/api/admin/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ handle, password, remember }),
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    let msg = resp.statusText;
    if (err.detail) {
      msg = Array.isArray(err.detail)
        ? err.detail.map((e) => e.msg || JSON.stringify(e)).join("; ")
        : String(err.detail);
    }
    throw new Error(msg);
  }
  const data = await resp.json();
  _adminHandle  = data.handle;
  _adminTrusted = !!data.trusted;
  enterAdminScreen();
  return true;
}

function enterAdminScreen() {
  $("#login-screen").classList.add("hidden");
  $("#onboarding-screen").classList.add("hidden");
  $("#game-screen").classList.add("hidden");
  // Reaching this screen means the server has already accepted a session, so a
  // sign-in form on top of it is wrong whatever opened it. Without this, an admin
  // who bookmarks /?admin=1 gets openAdminSignIn() on load AND a restored session
  // a moment later, and ends up staring at a password prompt while signed in —
  // which is indistinguishable from "remember me" having failed.
  $("#admin-signin-screen")?.classList.add("hidden");
  const password = $("#admin-signin-password");
  if (password) password.value = "";
  $("#admin-screen").classList.remove("hidden");
  startIdleLogout();   // admins included
  const badge = $("#admin-handle-badge");
  if (badge) badge.textContent = _adminHandle ? `Signed in as ${_adminHandle}` : "";
  startMaintenanceSystem();
  fetchAdminEntries();
  // Shows the Disagreements tab when that isolated feature is switched on.
  window.Adjudication?.initAdmin?.();
  // Populate the Restricted-access badge proactively so admins see the count.
  adminApi("/restricted").then(d => _updateRestrictedBadge(d.records || [])).catch(() => {});
}

async function signOutAdmin() {
  // Revoke server-side, not just locally: the whole point of a session store is
  // that signing out ends it everywhere immediately.
  try { await api("/logout", "POST"); } catch {}
  // The Validator Stats filters belong to this admin, not to the next one here.
  try { localStorage.removeItem(_STATS_FILTER_KEY); } catch { /* nothing to clear */ }
  _adminHandle  = null;
  _adminTrusted = false;
  location.reload();
}

// seek: a record_id to find and open in Pending Approval (_apGoTo).
async function fetchAdminEntries(resetState = true, seek = null) {
  const seq = ++_adminFetchSeq;
  _apSyncHead();                       // before the Loading row, so its colspan is right
  const approval = _apActive();
  const cols = $("#admin-entries-head").children.length;
  const body = $("#admin-table-body");
  if (resetState) {
    if (approval) _apForgetRows();
    body.innerHTML = `<tr><td colspan="${cols}" class="admin-loading">Loading…</td></tr>`;
    $("#admin-empty").classList.add("hidden");
    _adminResetOwed = true;
  }
  // A soft refresh can overtake a reset, whose answer is then dropped. It takes on
  // the reset, or "Loading…" would stay with no Retry if it failed too.
  const reset = _adminResetOwed;

  try {
    const searchParam = _adminSearch ? `&search=${encodeURIComponent(_adminSearch)}` : "";
    const sortParam   = _adminSort ? `&sort=${_adminSort}&dir=${_adminSortDir}` : "";
    const mineParam   = _adminHideMine ? "&hide_mine=true" : "";
    const data = await adminApi(
      `/entries?filter=${_adminFilter}&page=${_adminPage}&per_page=${ADMIN_PER_PAGE}${searchParam}${sortParam}${mineParam}`
    );
    if (seq !== _adminFetchSeq) return;   // a newer request's answer is the one to show
    if (approval && !data.entries.length && data.total > 0 && _adminPage > 1) {
      _apPageBack(data.total);
      return fetchAdminEntries(resetState, seek);
    }
    if (seek && !data.entries.some((e) => e.record_id === seek)) {
      return fetchAdminEntries(resetState, _apSeekOn(data.total, seek));
    }
    _adminResetOwed = false;
    // "Hide entries I validated" needs this admin account linked to its validator one.
    $("#admin-hide-mine-wrap")?.classList.toggle("hidden", !data.viewer_linked);
    renderAdminCounts(data.counts);
    (approval ? renderApprovalTable : renderAdminTable)(data.entries, data.total);
    _updateSortIndicators();
    renderAdminPagination(data.total, data.page);
    if (reset) {
      _adminEntryIds = data.entries.map(e => e.record_id);
      _adminDetailCache = {};
      if (!approval) preloadAdminDetails();
    } else {
      // Mid-review background refresh: rebuild the nav list from the fresh data so
      // it can't drift from the re-rendered table, but keep the admin on the record
      // they're currently viewing (re-find it by id). If it's no longer in the list
      // (e.g. it moved filters), clamp the index into range.
      const viewedId = _adminEntryIds[_adminCurrentIdx];
      _adminEntryIds = data.entries.map(e => e.record_id);
      const idx = _adminEntryIds.indexOf(viewedId);
      _adminCurrentIdx = idx >= 0 ? idx : Math.min(_adminCurrentIdx, _adminEntryIds.length - 1);
    }
    if (seek) _apArrive(seek);
  } catch (e) {
    if (seq !== _adminFetchSeq) return;
    if (reset) {
      _adminResetOwed = false;
      body.innerHTML = `<tr><td colspan="${cols}" class="admin-loading">
        Error: ${escapeHtml(e.message)}
        <button id="admin-retry-btn" style="margin-left:0.75rem;font-size:0.78rem;padding:0.3rem 0.8rem;border-radius:999px;border:1px solid var(--ink);background:transparent;cursor:pointer;">↺ Retry</button>
      </td></tr>`;
      document.getElementById("admin-retry-btn")?.addEventListener("click", () => fetchAdminEntries(true, seek));
    }
  }
}

function renderAdminCounts(counts) {
  $("#fc-all").textContent              = counts.all;
  $("#fc-pending-approval").textContent = counts.pending_approval;
  $("#fc-needs-review").textContent     = counts.needs_review;
  $("#fc-skipped").textContent          = counts.skipped ?? 0;
  $("#fc-admin-comments").textContent   = counts.admin_comments ?? 0;
  const fcQuality = $("#fc-quality-flagged");
  if (fcQuality) fcQuality.textContent = counts.quality_flagged ?? 0;
  const fcRemoval = $("#fc-original-removal");
  if (fcRemoval) fcRemoval.textContent = counts.original_removal ?? 0;
  const fcShared = $("#fc-shared-outcome");
  if (fcShared) fcShared.textContent = counts.shared_outcome ?? 0;
  const fcExtra = $("#fc-extra-originals");
  if (fcExtra) fcExtra.textContent = counts.extra_originals ?? 0;
  $("#fc-validated").textContent        = counts.validated;
  const fcAuto = $("#fc-auto-validated");
  if (fcAuto) fcAuto.textContent = counts.auto_validated ?? 0;
  $("#fc-rejected").textContent         = counts.rejected ?? 0;
  const _fcAdminChecked = $("#fc-admin-checked");
  if (_fcAdminChecked) _fcAdminChecked.textContent = counts.admin_checked;
}

// How an entry was validated without an admin: the rule consensus recorded. An
// entry with none was validated automatically before these rules (at first every
// agreement was, later only a Senior's), without the AI check.
const AUTO_RULE_LABELS = {
  trusted: "a ⭐ Trusted validator",
  experienced: "two experienced validators",
};
function _autoRuleLabel(rule) {
  return AUTO_RULE_LABELS[rule] || "an earlier automatic rule";
}
function _autoValidatedHow(rule) {
  return rule
    ? `the validators and the AI check agreed, with ${_autoRuleLabel(rule)}`
    : "it was validated automatically before the current rules";
}

const STATUS_LABELS = {
  unvalidated:          { text: "Unvalidated",      cls: "status-unvalidated" },
  validation_inprogress:{ text: "In progress",      cls: "status-inprogress"  },
  consensus_reached:    { text: "Pending approval", cls: "status-consensus"   },
  validated:            { text: "Validated",         cls: "status-validated"   },
  need_review:          { text: "Needs review",      cls: "status-review"      },
  rejected:             { text: "Excluded",          cls: "status-rejected"    },
};

// Approved by shows unvalidated.admin_name, which elsewhere can name who excluded the
// entry or sent it for review, so the column is only on the lists of approved
// entries. Pending Approval has its own head (_AP_HEAD).
function _adminHasApprovedBy() {
  return _adminFilter === "validated" || _adminFilter === "admin_checked";
}

function renderAdminTable(entries, total) {
  const body = $("#admin-table-body");

  if (!entries.length) {
    body.innerHTML = "";
    $("#admin-empty").classList.remove("hidden");
    return;
  }
  $("#admin-empty").classList.add("hidden");

  const offset = (_adminPage - 1) * ADMIN_PER_PAGE;
  body.innerHTML = entries.map((e, i) => {
    const s      = e.auto_validated
      ? { text: "Auto-validated", cls: "status-auto" }
      : STATUS_LABELS[e.validation_status] || { text: e.validation_status, cls: "" };
    const qf = Number(e.quality_flag_count) || 0;
    const flags  = [
      // Advisory flags do not change validation_status, so the row is the only
      // place an admin can see one without opening the record.
      qf ? `<span class="aq-row-flag" title="${qf} data-quality problem${qf === 1 ? "" : "s"} — may need excluding">&#9888; ${qf}</span>` : "",
      e.has_llm_error  ? '<span class="admin-flag flag-llm" title="LLM error">LLM</span>' : "",
      e.is_tiebreaker  ? '<span class="admin-flag flag-tie" title="Tiebreaker">TIE</span>' : "",
      e.admin_checked  ? '<span class="admin-flag flag-admin" title="Admin checked">✓</span>' : "",
      e.mine           ? '<span class="admin-flag flag-mine" title="You validated this entry">YOU</span>' : "",
      Number(e.open_extra_suggestions) > 0
        ? `<span class="admin-flag flag-xo" title="Validators suggested other originals">+${Number(e.open_extra_suggestions)} suggested</span>` : "",
      e.origin === "admin_extra_original"
        ? '<span class="admin-flag flag-xo-child" title="An original an admin added to another entry">added original</span>' : "",
    ].join("");
    // A parent and its added originals share the replication's title: name the
    // original too, or the rows look identical.
    const xoOriginalText = String(e.effective_title_o || e.effective_doi_o || "original");
    const xoOriginal = (e.origin === "admin_extra_original" || e.has_extra_children)
      ? `<span class="admin-xo-original" title="${escapeHtml(xoOriginalText)}">↳ ${escapeHtml(xoOriginalText)}</span>`
      : "";
    const validators = [
      e.has_v1 ? `<span class="val-badge" title="${escapeHtml(e.v1_handle || "Validator 1")}">1</span>` : `<span class="val-badge val-badge-empty">—</span>`,
      e.has_v2 ? `<span class="val-badge" title="${escapeHtml(e.v2_handle || "Validator 2")}">2</span>` : `<span class="val-badge val-badge-empty">—</span>`,
    ].join("");
    const study = e.final_title_r || e.title_r || e.doi_r || "—";
    const tc = e.trusted_validator_count || 0;
    const trustBadge = tc === 2
      ? '<span class="admin-trust-badge trust-double" title="Both validators are trusted">⭐⭐</span>'
      : tc === 1
      ? '<span class="admin-trust-badge trust-single" title="One trusted validator">⭐</span>'
      : "";
    const needsAttentionFlag = e.validation_status === "need_review" && tc === 0
      ? '<span class="admin-trust-badge trust-alert" title="No trusted validator involved — needs careful review">🔴</span>'
      : "";
    const noteFlag = e.admin_notes
      ? `<span class="admin-note-flag" title="${escapeHtml((e.note_saved_by ? e.note_saved_by + ": " : "") + e.admin_notes)}">📝</span>`
      : "";
    // A line of their own, so a long title cannot push them out of the cell. A row with
    // none does not get the line, and stays as tall as the rest of the row needs.
    const marks = flags + trustBadge + needsAttentionFlag + noteFlag;
    const skipEvents = Number(e.skip_event_count || 0);
    const skipValidators = Number(e.skip_validator_count || 0);
    const issueValidators = Number(e.skip_issue_validator_count || 0);
    const skipEscalated = !!e.skip_review_required;
    const issueReports = issueValidators ? `${issueValidators} issue report${issueValidators === 1 ? "" : "s"}` : "";
    const skipCell = skipEvents
      ? `<span class="admin-skip-metric${skipEscalated ? " escalated" : ""}" title="${skipEvents} skip event${skipEvents === 1 ? "" : "s"} from ${skipValidators} distinct validator${skipValidators === 1 ? "" : "s"}${issueReports ? `, ${issueReports}` : ""}"><strong>${skipValidators}</strong></span>${issueReports ? `<span class="admin-skip-issue" title="${issueReports}">!</span>` : ""}`
      : '<span class="agree-na">—</span>';
    const ap = e.agreement_pct;
    const llmMark = e.llm_dissent
      ? `<span class="agree-llm-dissent" title="LLM disagrees with the validators on: ${escapeHtml(e.llm_dissent)}">🤖✗</span>`
      : "";
    const agreeCell = (ap == null)
      ? '<span class="agree-na">—</span>'
      : `<span class="agree-pct ${ap >= 100 ? "agree-full" : ap >= 67 ? "agree-mid" : "agree-low"}">${ap}%</span>${llmMark}`;
    // Approve is in the Pending Approval panel, beside the checks it depends on, so
    // the status pill of an entry waiting there goes to its row.
    const statusCell = e.validation_status === "consensus_reached"
      ? `<button type="button" class="admin-status ${s.cls} admin-to-pending" data-id="${e.record_id}"${e.mine ? " data-mine" : ""} title="Go to this entry in Pending Approval, where it can be approved">${s.text}</button>`
      : `<span class="admin-status ${s.cls}"${e.auto_validated ? ` title="No admin reviewed it: ${escapeHtml(_autoValidatedHow(e.auto_validated_rule))}"` : ""}>${s.text}</span>`;
    const reviewCell = `<button class="admin-review-btn ghost-btn" data-id="${e.record_id}">Review →</button>`;
    const typeText = e.final_type || e.type || "—";
    const outcomeText = fmtOutcome(e.final_outcome || e.outcome) || "—";
    const approvedBy = e.admin_name
      ? `<span style="font-size:0.8rem;color:var(--muted)">${escapeHtml(e.admin_name)}</span>`
      : "—";
    return `<tr>
      <td class="admin-cell-num">${offset + i + 1}</td>
      <td class="admin-cell-study" title="${(e.final_title_r || e.title_r || "").replace(/"/g, "&quot;")}">
        <div class="admin-study-line"><span class="admin-study-title">${escapeHtml(study)}</span>${e.study_r ? `<span class="chk-na-note admin-study-label" title="Study ${escapeHtml(e.study_r)}">Study ${escapeHtml(e.study_r)}</span>` : ""}</div>
        ${marks ? `<div class="admin-study-marks">${marks}</div>` : ""}
        ${xoOriginal}
      </td>
      <td class="admin-cell-clip" title="${escapeHtml(typeText)}">${escapeHtml(typeText)}</td>
      <td class="admin-cell-clip" title="${escapeHtml(outcomeText)}">${escapeHtml(outcomeText)}</td>
      <td>${statusCell}</td>
      <td class="admin-cell-validators">${validators}</td>
      <td>${skipCell}</td>
      <td class="admin-cell-agree">${agreeCell}</td>
      ${_adminHasApprovedBy() ? `<td class="admin-cell-clip"${e.admin_name ? ` title="${escapeHtml(e.admin_name)}"` : ""}>${approvedBy}</td>` : ""}
      <td class="admin-cell-review">${reviewCell}</td>
    </tr>`;
  }).join("");

  body.querySelectorAll(".admin-review-btn").forEach((btn) => {
    btn.onclick = () => openAdminDetail(btn.dataset.id);
  });
  body.querySelectorAll(".admin-to-pending").forEach((btn) => {
    btn.onclick = () => _apGoTo(btn.dataset.id, "mine" in btn.dataset);
  });
}

function renderAdminPagination(total, page) {
  const pages = Math.ceil(total / ADMIN_PER_PAGE);
  const el = $("#admin-pagination");
  if (pages <= 1) { el.innerHTML = ""; return; }
  el.innerHTML = `
    <button class="ghost-btn" id="admin-prev" ${page <= 1 ? "disabled" : ""}>← Prev</button>
    <span class="admin-page-info">Page ${page} of ${pages} (${total} entries)</span>
    <button class="ghost-btn" id="admin-next" ${page >= pages ? "disabled" : ""}>Next →</button>
  `;
  $("#admin-prev").onclick = () => { _adminPage--; fetchAdminEntries(); };
  $("#admin-next").onclick = () => { _adminPage++; fetchAdminEntries(); };
}

const PRELOAD_WINDOW = 15;

function preloadAdminDetails() {
  const start = Math.max(0, _adminCurrentIdx);
  const end   = Math.min(start + PRELOAD_WINDOW, _adminEntryIds.length);
  for (let i = start; i < end; i++) {
    const id = _adminEntryIds[i];
    if (id && !_adminDetailCache[id]) {
      (async () => {
        try { _adminDetailCache[id] = await adminApi(`/entries/${id}`); }
        catch (e) { /* ignore preload failures */ }
      })();
    }
  }
}

/* ---------- Pending Approval: the entry list as an expandable table ---------- */

// Only the pending_approval filter renders through here. Every other filter keeps
// renderAdminTable, whose status pill links to the row here in place of an Approve
// button. The list, its filters, search, sort, "Hide entries I validated" and
// pagination stay in fetchAdminEntries.
//
// Endpoints:
//   GET  /entries/{id}                    the panel, and again just before deciding
//   GET  /entries/{id}/extra-originals    only when the entry has suggestions or children
//   POST /entries/{id}/approve            no body
//   POST /entries/{id}/flag-review        {}
//   POST /entries/{id}/note               { note }
// Never /resolve: it has no status check, and everything it does stays on the full
// review screen.

const _AP_FILTER = "pending_approval";
// The sortable columns of this view. A sort left over from another filter on a
// column this view does not have is dropped on entering it.
const _AP_SORTS = new Set(["", "study", "type", "outcome", "agreement"]);
const _AP_HEAD = `
  <th class="admin-cell-num">#</th>
  <th class="th-sort" data-sort="study">Study</th>
  <th class="th-sort" data-sort="type">Type</th>
  <th class="th-sort" data-sort="outcome">Outcome</th>
  <th>Validators</th>
  <th class="th-sort" data-sort="agreement" title="Checks (of 3) where both validators agree.">Agreement</th>
  <th>Needs a look</th>
  <th><span class="sr-only">Full review</span></th>`;
const _AP_COLUMNS = 8;
// A double click must not reach what slid under the pointer, or arm and confirm
// an approval in one gesture.
const _AP_DOUBLE_CLICK_MS = 700;

const _apOpen = new Set();     // record_ids expanded; any number may be
const _apState = {};           // record_id → what its panel knows (_apRow)
// record_id → { text, base }: typed and not saved, and the stored note it started
// from. Survives collapsing and re-rendering, not a page reload, like _adminXoDrafts.
const _apNoteDrafts = {};
let _apHeadOn = false;
let _apStandardHead = "";      // the regular head in full, as index.html has it
let _apPendingIndex = null;    // a decided row's place, for the refresh to fill
let _apReturnTo = null;        // { id, index } of the entry whose full review is open
let _apLastDecisionAt = 0;

function _apActive() {
  return _adminFilter === _AP_FILTER;
}

function _apRow(id) {
  if (!_apState[id]) {
    _apState[id] = {
      entry: null,             // the list row
      data: null,              // GET /entries/{id}
      shownPrint: null,        // _apPrint of what the panel last drew (_apRenderPanel)
      xo: null, xoFailed: false,
      // idle → loading → ready ⇄ busy; error (load failed); decided (no longer
      // waiting, kept on screen until dismissed); gone (no such record).
      phase: "idle",
      busy: "",                // "approve" | "flag", while phase is busy
      gen: 0,                  // the load in progress; an older one is ignored
      orphan: false,           // open, and no longer on this page of the list
      error: null,             // what failed; the buttons stay
      refused: null,           // why the server refused approval; Approve stays off
      notice: null,            // something changed; look again
      confirming: false,       // Approve pressed with something still to check
      armedAt: 0,
    };
  }
  return _apState[id];
}

function _apRowEl(id) {
  return $(`#admin-table-body tr.ap-row[data-id="${CSS.escape(id)}"]`);
}
function _apPanelEl(id) {
  return document.getElementById(`ap-panel-${id}`);
}
function _apRows() {
  return [...document.querySelectorAll("#admin-table-body tr.ap-row")];
}

/* ---- The head, on entering and leaving the filter ---- */

function _apSyncHead() {
  const on = _apActive();
  const head = $("#admin-entries-head");
  if (!_apStandardHead) _apStandardHead = head.innerHTML;
  if (on !== _apHeadOn) {
    if (on) {
      head.innerHTML = _AP_HEAD;
      if (!_AP_SORTS.has(_adminSort)) _adminSort = "";
    } else {
      head.innerHTML = _apStandardHead;
      _apForgetRows();
    }
    _apHeadOn = on;
    head.closest("table").classList.toggle("ap-table", on);
    $("#admin-empty").textContent = "No entries match this filter.";
  }
  if (!on) _adminSyncApprovedBy(head);
}

// The Approved by column of the regular head, with any sort left on it.
function _adminSyncApprovedBy(head) {
  const th = head.querySelector('[data-sort="approved_by"]');
  if (_adminHasApprovedBy()) {
    if (!th) head.innerHTML = _apStandardHead;
  } else if (th) {
    th.remove();
    if (_adminSort === "approved_by") _adminSort = "";
  }
}

function _apForgetRows() {
  _apOpen.clear();
  Object.keys(_apState).forEach((id) => delete _apState[id]);
  _apPendingIndex = null;
}

// The last row of the last page was decided: show what is now the last page, and
// keep focus at its end rather than on its first row.
function _apPageBack(total) {
  _adminPage = Math.ceil(total / ADMIN_PER_PAGE);
  if (_apPendingIndex !== null) _apPendingIndex = ADMIN_PER_PAGE;
}

/* ---- The collapsed row ---- */

function _apAgreement(e) {
  const ap = e.agreement_pct;
  if (ap == null) return '<span class="agree-na">—</span>';
  return `<span class="agree-pct ${ap >= 100 ? "agree-full" : ap >= 67 ? "agree-mid" : "agree-low"}">${Number(ap)}%</span>`;
}

// What would make an admin look twice, worst first. Everything is from the list
// payload, so the column works before any row is opened. "Not your decision" needs
// the detail payload: the list says only that the admin validated it (e.mine).
function _apChips(e) {
  const st = _apState[e.record_id];
  const qf = Number(e.quality_flag_count) || 0;
  const suggested = Number(e.open_extra_suggestions) || 0;
  const skippers = Number(e.skip_validator_count) || 0;
  const blocked = st?.data?.self_approval?.allowed === false;
  return [
    st?.phase === "decided" ? '<span class="admin-flag flag-stop">already decided</span>' : "",
    qf ? `<span class="aq-row-flag" title="${qf} data-quality problem${qf === 1 ? "" : "s"} — may need excluding">&#9888; ${qf}</span>` : "",
    e.llm_dissent
      ? `<span class="admin-flag flag-llm" title="LLM disagrees with the validators on: ${escapeHtml(e.llm_dissent)}">LLM ✗ ${escapeHtml(e.llm_dissent)}</span>` : "",
    e.has_llm_error ? '<span class="admin-flag flag-llm" title="The LLM check failed">LLM error</span>' : "",
    !e.has_llm ? '<span class="admin-flag flag-llm" title="No LLM check on this entry">no LLM</span>' : "",
    e.is_tiebreaker ? '<span class="admin-flag flag-tie" title="The validators disagreed and the LLM broke the tie">TIE</span>' : "",
    suggested ? `<span class="admin-flag flag-xo" title="Validators suggested other originals">+${suggested} suggested</span>` : "",
    e.skip_review_required
      ? `<span class="admin-flag flag-tie" title="${Number(e.skip_event_count) || 0} skips from ${skippers} validators; ${Number(e.skip_issue_validator_count) || 0} reported a problem">skipped by ${skippers}</span>` : "",
    blocked ? '<span class="admin-flag flag-stop" title="Another admin needs to decide this entry">not your decision</span>'
      : e.mine ? '<span class="admin-flag flag-mine" title="You validated this entry">YOU</span>' : "",
    _apNoteDrafts[e.record_id] ? '<span class="admin-flag flag-xo" title="You typed a note that is not saved yet">note not saved</span>' : "",
    e.admin_notes
      ? `<span class="admin-note-flag" title="${escapeHtml((e.note_saved_by ? e.note_saved_by + ": " : "") + e.admin_notes)}">📝</span>` : "",
  ].join("");
}

function _apRowCells(e, n) {
  const id = escapeHtml(e.record_id);
  const expanded = _apOpen.has(e.record_id);
  const title = e.final_title_r || e.title_r || e.doi_r || "—";
  const original = e.effective_title_o || e.effective_doi_o;
  const names = [e.v1_handle, e.v2_handle].filter(Boolean).map(escapeHtml).join(" · ");
  const tc = Number(e.trusted_validator_count) || 0;
  const trust = tc
    ? `<span class="admin-trust-badge" title="${tc > 1 ? "Both validators are trusted" : "One trusted validator"}">${tc > 1 ? "⭐⭐" : "⭐"}</span>`
    : "";
  return `
    <td class="admin-cell-num">${Number(n)}</td>
    <td class="admin-cell-study">
      <button type="button" class="ap-toggle" data-ap="toggle" data-id="${id}" aria-expanded="${expanded}"${expanded ? ` aria-controls="ap-panel-${id}"` : ""}>
        <span class="ap-chevron" aria-hidden="true">▸</span>
        <span class="ap-title">${escapeHtml(title)}</span>
      </button>
      <span class="ap-sub">${e.study_r ? `<span class="chk-na-note">Study ${escapeHtml(e.study_r)}</span> ` : ""}${original ? `↳ ${escapeHtml(String(original))}` : ""}</span>
    </td>
    <td>${escapeHtml(e.final_type || e.type || "—")}</td>
    <td>${escapeHtml(fmtOutcome(e.final_outcome || e.outcome) || "—")}</td>
    <td class="ap-cell-validators">${names || '<span class="agree-na">—</span>'}${trust}</td>
    <td class="admin-cell-agree">${_apAgreement(e)}</td>
    <td class="ap-cell-look">${_apChips(e) || '<span class="agree-na">—</span>'}</td>
    <td class="admin-cell-review"><button type="button" class="admin-review-btn ghost-btn" data-ap="full" data-id="${id}">Review →</button></td>`;
}

// Rewrite a row only when it changed, and leave focus where it was.
function _apSetCells(row, html) {
  if (row.dataset.sig === html) return;
  const focused = row.contains(document.activeElement) ? document.activeElement.dataset.ap : null;
  row.innerHTML = html;
  row.dataset.sig = html;
  if (focused) row.querySelector(`[data-ap="${focused}"]`)?.focus({ preventScroll: true });
}

function _apRefreshRow(id) {
  const st = _apState[id];
  const row = _apRowEl(id);
  if (!st?.entry || !row) return;
  _apSetCells(row, _apRowCells(st.entry, row.querySelector(".admin-cell-num")?.textContent));
}

// The element after a row and its panel.
function _apAfterRow(row) {
  const next = row.nextElementSibling;
  return next?.classList.contains("ap-panel-row") ? next.nextElementSibling : next;
}

function _apEmptyText() {
  if (_adminSearch) return "No entries awaiting approval match this search.";
  const left = Number($("#fc-pending-approval")?.textContent) || 0;
  if (_adminHideMine && left) return "Only entries you validated are left. Another admin decides those.";
  return "Nothing is waiting for approval.";
}

// Rows are matched by record_id and left alone when nothing changed, not rebuilt
// like renderAdminTable's: a refresh after deciding one entry must not take the
// note an admin is typing, or the open sections, in another.
function renderApprovalTable(entries, total) {
  const body = $("#admin-table-body");
  const listed = new Set(entries.map((e) => e.record_id));

  // The Loading… row. :scope, or this reaches the rows of the tables inside panels.
  body.querySelectorAll(":scope > tr:not(.ap-row):not(.ap-panel-row)").forEach((tr) => tr.remove());
  _apRows().forEach((row) => {
    const id = row.dataset.id;
    if (listed.has(id)) return;
    const st = _apRow(id);
    if (st.phase === "decided" || st.phase === "gone") return;   // until dismissed
    if (_apOpen.has(id)) {
      // Open and no longer listed: say why, rather than vanish under the admin. A
      // decision in flight will say so itself.
      if (!st.orphan && st.phase !== "busy") { st.orphan = true; _apLoad(id); }
      return;
    }
    _apDropRow(id);
  });

  const nothing = !entries.length && !body.querySelector("tr.ap-row");
  const empty = $("#admin-empty");
  empty.classList.toggle("hidden", !nothing);
  if (nothing) empty.textContent = _apEmptyText();

  const offset = (_adminPage - 1) * ADMIN_PER_PAGE;
  let cursor = body.firstElementChild;
  entries.forEach((e, i) => {
    const id = e.record_id;
    while (cursor && !listed.has(cursor.dataset.id)) cursor = _apAfterRow(cursor);
    const st = _apRow(id);
    st.entry = e;
    st.orphan = false;
    const html = _apRowCells(e, offset + i + 1);
    let row = _apRowEl(id);
    if (!row) {
      row = document.createElement("tr");
      row.className = "ap-row";
      row.dataset.id = id;
      body.insertBefore(row, cursor);
    } else if (row === cursor) {
      cursor = _apAfterRow(row);
    } else {
      body.insertBefore(row, cursor);
      const panel = _apPanelEl(id);
      if (panel) row.after(panel);
    }
    const changed = row.dataset.sig !== html;
    _apSetCells(row, html);
    if (changed && _apOpen.has(id) && st.phase === "ready") _apRenderActions(id);
  });

  _apSettleFocus();
}

/* ---- Focus and announcements ---- */

function _apFocusRow(row) {
  row.querySelector(".ap-toggle")?.focus({ preventScroll: true });
  row.scrollIntoView({ block: "nearest" });
}

// Screen readers hear nothing from #toast, which has no live region.
function _apAnnounce(text) {
  let live = $("#ap-live");
  if (!live) {
    live = document.createElement("div");
    live.id = "ap-live";
    live.className = "sr-only";
    live.setAttribute("role", "status");
    $("#admin-tab-entries").appendChild(live);
  }
  live.textContent = text;
}

// After a decision: the next row is open and has focus, on its toggle and never on
// its Approve, so two presses of Enter cannot approve two entries.
function _apMoveOn(index) {
  if (index < 0) return;
  const rows = _apRows();
  if (rows[index]) {
    _apExpand(rows[index].dataset.id);
    _apFocusRow(rows[index]);
    return;
  }
  // Nothing below it yet: the refresh may pull a row up from the next page.
  _apPendingIndex = index;
  if (rows.length) _apFocusRow(rows[rows.length - 1]);
}

function _apFocusEmpty() {
  const empty = $("#admin-empty");
  empty.tabIndex = -1;
  empty.focus();
}

function _apSettleFocus() {
  const modalOpen = !$("#admin-detail-modal").classList.contains("hidden");
  if (_apReturnTo && !modalOpen) {
    const { id, index } = _apReturnTo;
    _apReturnTo = null;
    const row = _apRowEl(id) || _apRows()[index] || _apRows().at(-1);
    if (_apOpen.has(id) && _apRowEl(id)) _apLoad(id);   // full review may have changed it
    if (row) _apFocusRow(row);
    else _apFocusEmpty();
    return;
  }
  if (_apPendingIndex === null || modalOpen) return;
  const index = _apPendingIndex;
  _apPendingIndex = null;
  // The admin has moved on to something else in the meantime: leave them there.
  const active = document.activeElement;
  if (active && active !== document.body && !active.classList.contains("ap-toggle")) return;
  const rows = _apRows();
  if (rows[index]) {
    _apExpand(rows[index].dataset.id);
    _apFocusRow(rows[index]);
  } else if (rows.length) {
    _apFocusRow(rows[rows.length - 1]);
  } else {
    _apFocusEmpty();
  }
}

/* ---- Arriving from another filter ---- */

// The other filters link to a row here instead of approving it, because the checks
// are in the panel. The list has no "page of this record", so fetchAdminEntries looks
// for it page by page.
function _apGoTo(id, mine) {
  // Only a list read before the box was ticked still shows the admin's own entries.
  if (mine && _adminHideMine) {
    _adminHideMine = false;
    $("#admin-hide-mine").checked = false;
    showToast("“Hide entries I validated” is off, to show this entry.");
  }
  setAdminFilter($(`#admin-filters [data-filter="${_AP_FILTER}"]`), id);
}

// One step of that: the next page. Null after the last: it was decided after that
// list was read.
function _apSeekOn(total, seek) {
  if (_adminPage * ADMIN_PER_PAGE < total) {
    _adminPage += 1;
    return seek;
  }
  _adminPage = 1;
  showToast("That entry is no longer waiting for approval.");
  return null;
}

function _apArrive(id) {
  _apExpand(id);
  const row = _apRowEl(id);
  if (row) _apFocusRow(row);
}

/* ---- Opening a row ---- */

function _apToggle(id) {
  if (_apOpen.has(id)) _apCollapse(id);
  else _apExpand(id);
}

function _apExpand(id) {
  const row = _apRowEl(id);
  if (!row) return;
  _apOpen.add(id);
  let panel = _apPanelEl(id);
  if (!panel) {
    panel = document.createElement("tr");
    panel.className = "ap-panel-row";
    panel.id = `ap-panel-${id}`;
    panel.dataset.id = id;
    panel.innerHTML = `<td colspan="${_AP_COLUMNS}">
      <div class="ap-panel" aria-busy="true">
        <div class="ap-flags"></div>
        <div class="ap-body"></div>
        <div class="ap-actions" tabindex="-1"></div>
      </div></td>`;
    row.after(panel);
  }
  panel.classList.remove("hidden");
  row.classList.add("ap-row-open");
  const toggle = row.querySelector(".ap-toggle");
  toggle.setAttribute("aria-expanded", "true");
  toggle.setAttribute("aria-controls", panel.id);
  if (_apRow(id).phase === "idle") _apLoad(id);
}

function _apCollapse(id) {
  const row = _apRowEl(id);
  const panel = _apPanelEl(id);
  const inside = panel?.contains(document.activeElement);
  _apOpen.delete(id);
  if (_apState[id]) _apState[id].confirming = false;
  panel?.classList.add("hidden");
  row?.classList.remove("ap-row-open");
  const toggle = row?.querySelector(".ap-toggle");
  toggle?.setAttribute("aria-expanded", "false");
  toggle?.removeAttribute("aria-controls");
  if (inside) toggle?.focus();
}

function _apDropRow(id) {
  _apPanelEl(id)?.remove();
  _apRowEl(id)?.remove();
  _apOpen.delete(id);
  delete _apState[id];
}

// The suggestions shown beside an entry, when it has any. As on the full screen the
// entry can be decided if they fail to load: the count in the detail stands in, so a
// failed load never hides that there is something to check.
async function _apReadXo(id, st) {
  const summary = st.data.extra_originals_summary || {};
  st.xo = null;
  st.xoFailed = false;
  if (!Number(summary.open_suggestions) && !Number(summary.children)) return;
  try {
    st.xo = await adminApi(`/entries/${id}/extra-originals`);
  } catch {
    st.xoFailed = true;
  }
}

// What a panel reads stays in st.data. It never goes in _adminDetailCache, which
// openAdminDetail would serve: a panel can stay open for hours.
async function _apLoad(id) {
  const st = _apRow(id);
  const gen = ++st.gen;
  st.phase = "loading";
  st.error = st.refused = st.notice = null;
  st.confirming = false;
  _apRenderPanel(id);
  const stale = () => _apState[id] !== st || st.gen !== gen;

  let data;
  try {
    data = await adminApi(`/entries/${id}`);
  } catch (e) {
    if (stale()) return;
    st.phase = e.status === 404 ? "gone" : "error";
    st.error = e.message;
    _apRenderPanel(id);
    return;
  }
  if (stale()) return;
  st.data = data;
  if (data.record.validation_status !== "consensus_reached") {
    _apMarkDecided(id);
    return;
  }
  await _apReadXo(id, st);
  if (stale()) return;
  st.phase = "ready";
  _apRenderPanel(id);
  _apRefreshRow(id);
  _apAnnounce("Details loaded.");
}

function _apMarkDecided(id) {
  const st = _apState[id];
  st.phase = "decided";
  st.confirming = false;
  st.refused = null;
  _apRenderPanel(id);
  _apRefreshRow(id);
  _apRowEl(id)?.classList.add("ap-row-decided");
  fetchAdminEntries(false);                  // the counts, and whatever else moved
}

/* ---- What approving publishes ---- */

// derive_reproduction_outcome, for two values of the stored vocabulary.
function _apReproOutcome(computation, robustness) {
  return computation === "cannot_be_determined" || robustness === "cannot_be_determined"
    ? "cannot_be_determined" : `${computation}, ${robustness}`;
}

// Mirrors consensus_engine.approval_values() and the INSERT in app.admin_approve;
// tests/test_approval_preview_parity.py holds the two together. Deliberately not the
// full screen's Final Preview: that falls back to validators' proposals, which only
// Mark as Resolved saves. And deliberately the raw doi_r: approve never reads final_doi_r.
function _apPublished(rec) {
  const type = rec.final_type || rec.type;
  const repro = type === "reproduction";
  const computation = repro ? rec.final_outcome_computation || rec.outcome_computation : null;
  const robustness = repro ? rec.final_outcome_robustness || rec.outcome_robustness : null;
  return {
    type,
    outcome: computation && robustness ? _apReproOutcome(computation, robustness)
      : rec.final_outcome || rec.outcome,
    outcome_computation: computation,
    outcome_computational_quote: repro ? rec.final_computational_quote || rec.outcome_computational_quote : null,
    out_quote_computational_source: repro ? rec.final_computational_source || rec.out_quote_computational_source : null,
    outcome_robustness: robustness,
    outcome_robustness_quote: repro ? rec.final_robustness_quote || rec.outcome_robustness_quote : null,
    out_quote_robust_source: repro ? rec.final_robustness_source || rec.out_quote_robust_source : null,
    title_r: rec.final_title_r || rec.title_r,
    doi_r: rec.doi_r,
    url_r: rec.final_url_r || rec.url_r,
    abstract_r: rec.final_abstract_r || rec.abstract_r,
    doi_r_published: rec.doi_r_published,
    alt_identifier_r: rec.alt_identifier_r,
    // A deliberately blank original DOI stays blank.
    doi_o: rec.final_doi_o != null ? rec.final_doi_o : rec.doi_o,
    title_o: rec.final_title_o || rec.title_o,
    // '' is a quote an admin removed: it stays removed, with no source, and a
    // reproduction has neither: its evidence is the axis quotes (approval_values).
    outcome_quote: repro || rec.final_outcome_quote === "" ? null : rec.final_outcome_quote || rec.outcome_quote,
    out_quote_source: repro || rec.final_outcome_quote === "" ? null : rec.final_out_quote_source || rec.out_quote_source,
  };
}

// The replication outcomes approval_values() accepts.
const _AP_OUTCOMES = new Set(["successful", "failed", "mixed", _FLAWED_OUTCOME, "uninformative",
                              "descriptive only", "cannot_be_determined"]);

// The refusals of approval_values(), so the button says so before it is pressed.
// Not the only check: the server's answer is still shown if it refuses a spelling
// the database should not hold (normalize_axis_value, normalize_outcome).
function _apCannotApprove(pub) {
  if (pub.type === "reproduction") {
    return pub.outcome_computation && pub.outcome_robustness
      ? null : "Resolve both reproduction axes before approval.";
  }
  return pub.type === "replication" && _AP_OUTCOMES.has(pub.outcome)
    ? null : "Resolve a valid replication outcome before approval.";
}

const _AP_LEGACY_KEYS = { corrected_title_r: "corrected_study_r", corrected_title_o: "corrected_study_o" };
function _apSaid(v, key) {
  return (v && (v[key] || v[_AP_LEGACY_KEYS[key]])) || null;
}

function _apTypeLabel(type) {
  return type === "not_validation" ? NOT_IN_FLORA_LABEL : type;
}

function _apSameValue(a, b) {
  const norm = (s) => String(s ?? "").trim().toLowerCase()
    .replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:)\s*/, "");
  return norm(a) === norm(b);
}

// A validator's proposal that approving will not publish: the losing side of a
// tiebreak, chiefly (_resolve_final keeps only the winner's corrections), and a
// corrected replication DOI, which approve ignores. Field edits need full review.
const _AP_PROPOSALS = [
  ["corrected_type", "type", "type"],
  ["corrected_outcome", "outcome", "outcome"],
  ["corrected_title_o", "title_o", "original title"],
  ["corrected_doi_o", "doi_o", "original DOI"],
  ["corrected_title_r", "title_r", "replication title"],
  ["corrected_url_r", "url_r", "replication link"],
  ["doi_r_published", "doi_r_published", "published DOI"],
];

function _apNotCarried(rec, pub) {
  const out = [];
  for (const v of [rec.validator_1, rec.validator_2]) {
    if (!v) continue;
    const who = v.validator_name || "A validator";
    for (const [key, field, label] of _AP_PROPOSALS) {
      if (key === "corrected_type" && v.type_check !== "incorrect") continue;
      if (key === "corrected_outcome" && pub.type === "reproduction") continue;
      const said = _apSaid(v, key);
      if (!said || _apSameValue(said, pub[field])) continue;
      const shown = key === "corrected_type" ? _apTypeLabel(said)
        : key === "corrected_outcome" ? fmtOutcome(said) : said;
      out.push({ who, label, value: shown });
    }
  }
  if (rec.final_doi_r && !_apSameValue(rec.final_doi_r, rec.doi_r)) {
    out.push({ who: "An earlier decision", label: "replication DOI", value: rec.final_doi_r });
  }
  return out;
}

// The LLM against two validators who agree: _llm_dissent_field in app.py. A check they
// left as not needed has no answer for it to contradict.
function _apDissents(a, b, llm, f) {
  return a[f] != null && a[f] === b[f] && a[f] !== NO_OUTCOME && llm[f] != null && llm[f] !== a[f];
}

// That test over the detail payload, so it follows a re-read. The list's e.llm_dissent
// is the same.
function _apLlmDissent(rec) {
  const [v1, v2, llm] = [rec.validator_1, rec.validator_2, rec.llm_validator];
  if (!v1 || !v2 || !llm || "error" in llm) return [];
  return [["type_check", "type"], ["original_check", "original"], ["outcome_check", "outcome"]]
    .filter(([f]) => _apDissents(v1, v2, llm, f))
    .map(([, label]) => label);
}

/* ---- What stops Approve, and what it asks about first ---- */

// Approve is off, with the reason beside it. The full screen's rule: keep the button,
// disabled, so nobody wonders where it went.
function _apBlocks(id) {
  const st = _apState[id];
  const data = st?.data;
  if (!data) return [];
  const out = [];
  // Short: the banner at the top of the panel has the full reason.
  if (data.self_approval?.allowed === false) {
    out.push("You validated this entry, so another admin needs to decide it.");
  }
  const drafted = _xoDraftedCount(id);
  if (drafted) {
    out.push(`You drafted ${drafted} additional original${drafted === 1 ? "" : "s"} for this entry. ` +
             `${drafted === 1 ? "It is" : "They are"} saved with Mark as Resolved, so finish in full review.`);
  }
  const cannot = _apCannotApprove(_apPublished(data.record));
  if (cannot) out.push(cannot);
  if (st.refused) out.push(st.refused);
  return out;
}

// What an admin must have seen before this entry can be approved. None of it stops
// the server. Each is on screen at the top of the panel, and Approve asks once more
// when there are any. As HTML.
function _apWarnings(id) {
  const st = _apState[id];
  const data = st?.data;
  if (!data) return [];
  const rec = data.record;
  const e = st.entry || {};
  const pub = _apPublished(rec);
  const out = [];

  const quality = Array.isArray(rec.quality_flags) ? rec.quality_flags.length : 0;
  if (quality) {
    out.push(`${quality} data-quality problem${quality === 1 ? "" : "s"}: this record may need to be excluded.`);
  }
  if (rec.is_tiebreaker) out.push("The validators disagreed and the LLM broke the tie.");
  const dissent = _apLlmDissent(rec);
  if (dissent.length) out.push(`The LLM disagrees with both validators on: ${escapeHtml(dissent.join(", "))}.`);
  if (rec.llm_validator?.error) out.push("The LLM check failed, so no AI check stands behind this entry.");
  else if (!rec.llm_validator) out.push("The LLM has not checked this entry.");

  const open = Number(data.extra_originals_summary?.open_suggestions) || 0;
  if (open) {
    out.push(`Validators suggested ${open} other original${open === 1 ? "" : "s"}. Approving leaves ` +
             `${open === 1 ? "it" : "them"} open under Suggested originals.`);
  }
  const differs = _paperDiffersHtml(data);
  if (differs) out.push(differs);
  for (const p of _apNotCarried(rec, pub)) {
    out.push(`${escapeHtml(p.who)} proposed a different ${escapeHtml(p.label)}: ` +
             `${escapeHtml(p.value)}. Approving does not publish it.`);
  }
  const quoted = [rec.validator_1, rec.validator_2]
    .filter((v) => v?.additional_checks?.quote_not_in_abstract)
    .map((v) => v.validator_name || "a validator");
  if (quoted.length) {
    out.push(`The outcome quote may not be from the abstract (auto-flagged for ${escapeHtml(quoted.join(" and "))}).`);
  }
  if (e.skip_review_required) {
    const n = Number(e.skip_issue_validator_count) || 0;
    out.push(`${Number(e.skip_validator_count) || 0} validators skipped this entry` +
             `${n ? `, ${n} reporting a problem` : ""}. The reasons are in full review.`);
  }
  return out;
}

/* ---- The panel ---- */

function _apDate(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? String(iso)
    : date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function _apPublishCard(rec, pub) {
  const row = (label, value) =>
    `<div class="fp-row"><span class="fp-label">${label}</span><span class="fp-value">${value}</span></div>`;
  const doi = (d) => _xoPaperLink(d, "") || "—";
  // As origIdLink: a DOI cleared as wrong has no safe stand-in.
  const originalId = pub.doi_o ? doi(pub.doi_o)
    : rec.doi_o ? '<span class="chk-na-note">DOI cleared — no verified link available</span>'
    : `${_xoPaperLink("", rec.url_o || (rec.oa_work_id_o ? `https://openalex.org/${rec.oa_work_id_o}` : ""))} <span class="chk-na-note">no registered DOI</span>`;
  const changes = [
    ["Replication title", rec.title_r, pub.title_r],
    ["Replication URL", rec.url_r, pub.url_r],
    ["Original title", rec.title_o, pub.title_o],
    ["Original DOI", rec.doi_o, pub.doi_o],
    ["Type", rec.type, pub.type],
    ["Outcome", fmtOutcome(rec.outcome), fmtOutcome(pub.outcome)],
    ["Quote", rec.outcome_quote, pub.outcome_quote],
  ].filter(([, before, after]) => (before || "") !== (after || ""));
  const clip = (s) => escapeHtml(String(s || "—").substring(0, 80));
  return `
    <div class="final-preview-card">
      <div class="final-preview-header">
        <span class="fp-title">Final Preview</span>
        <span class="fp-subtitle">what gets published to FLoRA if approved</span>
      </div>
      <div class="fp-fields">
        ${row("Replication", escapeHtml(pub.title_r || "—"))}
        ${rec.study_r ? row("Study number(s)", escapeHtml(rec.study_r)) : ""}
        ${row("DOI", `${doi(pub.doi_r)} · ${escapeHtml(fmtYear(rec.year_r))}`)}
        ${pub.url_r ? row("URL", _xoPaperLink("", pub.url_r) || escapeHtml(pub.url_r)) : ""}
        ${pub.doi_r_published ? row("Published DOI", doi(pub.doi_r_published)) : ""}
        ${pub.alt_identifier_r ? row("Alt. identifiers", escapeHtml(pub.alt_identifier_r)) : ""}
        <div class="fp-row fp-divider"></div>
        ${row("Original", escapeHtml(pub.title_o || "—"))}
        ${rec.study_o ? row("Study number(s)", escapeHtml(rec.study_o)) : ""}
        ${row("DOI", originalId)}
        <div class="fp-row fp-divider"></div>
        ${row("Type", escapeHtml(pub.type || "—"))}
        ${row("Outcome", escapeHtml(fmtOutcome(pub.outcome) || "—"))}
        ${pub.type === "reproduction" ? `
          ${row("Computation", escapeHtml(fmtOutcome(pub.outcome_computation) || "Not coded"))}
          ${row("Robustness", escapeHtml(fmtOutcome(pub.outcome_robustness) || "Not coded"))}` : ""}
        ${pub.outcome_quote ? `<div class="fp-row fp-quote-row"><span class="fp-label">Quote</span><span class="fp-value fp-quote">"${escapeHtml(pub.outcome_quote)}"</span></div>` : ""}
        ${pub.outcome_quote ? row("Quote source", escapeHtml(fmtOutcome(pub.out_quote_source) || "not set")) : ""}
      </div>
      ${pub.abstract_r ? `<details class="fp-abstract"><summary>Abstract</summary><p class="fp-abstract-text">${escapeHtml(pub.abstract_r)}</p></details>` : ""}
      ${changes.length ? `
        <table class="fp-changes-table">
          <caption class="sr-only">Corrected by the validators</caption>
          <thead><tr><th>Corrected</th><th>Extracted</th><th>Published</th></tr></thead>
          <tbody>${changes.map(([field, before, after]) => `
            <tr><td class="fp-ch-field">${field}</td>
                <td class="fp-ch-before">${clip(before)}</td>
                <td class="fp-ch-after">${clip(after)}</td></tr>`).join("")}
          </tbody>
        </table>` : '<p class="fp-no-changes">No field corrections — the extracted values are published as they are.</p>'}
    </div>`;
}

// One verdict, as text and as a key to compare two validators by.
function _apVerdictKey(v, check) {
  const fix = check === "type_check" ? (v.type_check === "incorrect" ? v.corrected_type : null)
    : check === "original_check" ? (v.corrected_doi_o || _apSaid(v, "corrected_title_o"))
    : v.corrected_outcome;
  return `${v[check] ?? ""}|${fix ?? ""}`;
}

function _apVerdict(v, check) {
  if (!v) return '<span class="chk-na">—</span>';
  const val = v[check];
  if (val === NO_OUTCOME) {
    return `<span class="chk-na-note">not needed: ${escapeHtml(v.validator_name || "validator")} marked the wrong paper, with no replacement</span>`;
  }
  if (val === "correct") return '<span class="chk-ok">✓ correct</span>';
  if (val === "uncertain") return '<span class="chk-uncertain" title="The LLM couldn\'t confidently judge this from the abstract">? uncertain</span>';
  if (val !== "incorrect") return '<span class="chk-na">—</span>';
  // "Can't tell" is stored as incorrect; its own flag says it was neither answer.
  const unsure = (check === "original_check" && v.additional_checks?.was_unsure_original) ||
                 (check === "outcome_check" && v.additional_checks?.was_unsure_outcome);
  if (unsure) return '<span class="chk-uncertain">? couldn\'t tell</span>';
  const fix = check === "type_check" ? _apTypeLabel(v.corrected_type)
    : check === "original_check" ? (v.corrected_doi_o || _apSaid(v, "corrected_title_o"))
    : fmtOutcome(v.corrected_outcome);
  return `<span class="chk-fail">✗ incorrect</span>${fix ? ` <span class="chk-correction">→ ${escapeHtml(fix)}</span>` : ""}`;
}

function _apLongCell(text) {
  if (!text) return '<span class="chk-na">—</span>';
  const s = String(text);
  if (s.length <= 60) return escapeHtml(s);
  return `<details class="chk-collapsible">
      <summary class="chk-collapsible-summary"><span class="chk-collapse-preview">${escapeHtml(s.substring(0, 55))}…</span></summary>
      <span class="chk-long-val">${escapeHtml(s)}</span>
    </details>`;
}

function _apJudgeHead(judge, vstats) {
  const v = judge.v;
  if (!v) return `<th scope="col">${judge.label}<span class="chk-na-note ap-judge-sub">not submitted</span></th>`;
  const tier = v.validator_tier ?? 0;
  const st = vstats[v.validator_id];
  return `<th scope="col">
      ${escapeHtml(v.validator_name || judge.label)}
      ${tier >= 2 ? '<span class="tier-badge tier-senior">Senior</span>' : tier >= 1 ? '<span class="tier-badge tier-trusted">Trusted</span>' : ""}
      ${st ? `<span class="val-name-stats ap-judge-sub" title="${escapeHtml(_trackRecordTitle(st))}">${escapeHtml(_trackRecordText(st))}</span>` : ""}
      ${judge.slot?.flagged ? `<span class="chk-fail ap-judge-sub">🚩 flagged${judge.slot.flag_reason ? `: ${escapeHtml(judge.slot.flag_reason)}` : ""}</span>` : ""}
    </th>`;
}

// Three columns of what was said, rows only where someone said something. Where the
// two validators part, the row is marked in text as well as colour.
function _apCompareHtml(data) {
  const rec = data.record;
  const slots = data.queue_slots || [];
  const vstats = data.validator_stats || {};
  const judges = [
    { label: "Validator 1", v: rec.validator_1, slot: slots.find((s) => s.validator_slot === "human_1") },
    { label: "Validator 2", v: rec.validator_2, slot: slots.find((s) => s.validator_slot === "human_2") },
  ];
  const llm = rec.llm_validator;
  const llmLive = llm && !("error" in llm);
  const [a, b] = [judges[0].v, judges[1].v];
  const ctx = llm?.context === "tiebreaker" ? '<span class="tier-badge tier-tiebreaker">Tiebreaker</span>'
    : llm?.context === "sanity_check" ? '<span class="tier-badge tier-sanity">Sanity Check</span>' : "";

  const checkRow = (check, label) => {
    const differ = a && b && _apVerdictKey(a, check) !== _apVerdictKey(b, check);
    const off = llmLive && a && b && _apDissents(a, b, llm, check);
    return `<tr${differ ? ' class="ap-diff"' : ""}>
      <th scope="row">${label}${differ ? ' <span class="ap-diff-mark">differs</span>' : ""}</th>
      <td>${_apVerdict(a, check)}</td>
      <td>${_apVerdict(b, check)}</td>
      <td${off ? ' class="ap-llm-off"' : ""}>${llmLive ? _apVerdict(llm, check) : llm ? '<span class="chk-fail">error</span>' : '<span class="chk-na">—</span>'}${off ? ' <span class="ap-diff-mark">dissents</span>' : ""}</td>
    </tr>`;
  };
  const axisRow = (label, key, raw) => {
    if ((rec.final_type || rec.type) !== "reproduction") return "";
    const said = (v) => (v ? fmtOutcome(v[key] || (v.outcome_check === "correct" ? raw : null)) || "—" : "—");
    const differ = a && b && said(a) !== said(b);
    return `<tr${differ ? ' class="ap-diff"' : ""}><th scope="row">${label}${differ ? ' <span class="ap-diff-mark">differs</span>' : ""}</th>
      <td>${escapeHtml(said(a))}</td><td>${escapeHtml(said(b))}</td><td><span class="chk-na">—</span></td></tr>`;
  };
  const editRow = (label, key) => {
    const [x, y] = [_apSaid(a, key), _apSaid(b, key)];
    if (!x && !y) return "";
    return `<tr><th scope="row">${label}</th><td>${_apLongCell(x)}</td><td>${_apLongCell(y)}</td><td><span class="chk-na">—</span></td></tr>`;
  };
  const noteRow = () => {
    const [x, y, z] = [a?.validator_notes, b?.validator_notes, llm?.error || llm?.notes];
    if (!x && !y && !z) return "";
    return `<tr><th scope="row">Notes</th><td>${_apLongCell(x)}</td><td>${_apLongCell(y)}</td><td>${_apLongCell(z)}</td></tr>`;
  };

  return `
    <div class="ap-compare-wrap">
      <table class="ap-compare">
        <caption class="sr-only">What each validator and the LLM said</caption>
        <thead><tr>
          <td></td>
          ${judges.map((j) => _apJudgeHead(j, vstats)).join("")}
          <th scope="col">LLM ${ctx}${llm?.model ? `<span class="chk-na-note ap-judge-sub">${escapeHtml(llm.model)}</span>` : ""}</th>
        </tr></thead>
        <tbody>
          ${checkRow("type_check", "Type")}
          ${checkRow("original_check", "Original")}
          ${checkRow("outcome_check", "Outcome")}
          ${axisRow("Computation", "corrected_outcome_computation", rec.outcome_computation)}
          ${axisRow("Robustness", "corrected_outcome_robustness", rec.outcome_robustness)}
          ${editRow("Title fix", "corrected_title_r")}
          ${editRow("Link fix", "corrected_url_r")}
          ${editRow("Published DOI", "doi_r_published")}
          ${editRow("Quote", "corrected_outcome_quote")}
          ${editRow("Abstract", "corrected_abstract")}
          ${noteRow()}
        </tbody>
      </table>
    </div>`;
}

// Read-only: "Approve the N awaiting approval" stays on the full screen. Its own open
// action too, since several panels can be on screen and leaving one saves its note.
function _apPaperHtml(id, data) {
  const set = Array.isArray(data.paper_originals) ? data.paper_originals : [];
  if (!set.length) return "";
  return _paperOriginalsHtml(set, (o) =>
    `<button type="button" class="link-btn" data-ap="open" data-id="${escapeHtml(id)}" data-to="${escapeHtml(o.record_id)}">open</button>`,
    "", _paperDiffersHtml(data));
}

// Read-only. "Use as additional original" needs the draft form, and Dismiss sits
// beside it, so both stay in full review.
function _apXoHtml(st) {
  const summary = st.data.extra_originals_summary || {};
  const open = Number(summary.open_suggestions) || 0;
  const added = Number(summary.children) || 0;
  if (!open && !added) return "";
  const groups = (st.xo?.suggestions || []).filter((g) => g.status === "open");
  const row = (g) => {
    const who = (g.suggested_by || []).map((s) => escapeHtml(s.validator_name || "a validator")).join(", ");
    const meta = [_xoPaperLink(g.doi_o, g.url_o), g.study_o ? "Study " + escapeHtml(g.study_o) : "", "suggested by " + who]
      .filter(Boolean).join(" · ");
    return `<li class="admin-xo-item">
        <div class="admin-xo-title">${escapeHtml(g.title_o || g.doi_o || g.url_o || "(untitled)")}</div>
        <div class="admin-xo-meta">${meta}</div>
        ${(g.notes || []).length ? `<div class="admin-xo-notes">${g.notes.map((n) => `“${escapeHtml(n)}”`).join(" ")}</div>` : ""}
      </li>`;
  };
  return `
    <details class="admin-xo"${open ? " open" : ""}>
      <summary>${_xoSectionTitle(open, added, 0)}</summary>
      <div class="admin-xo-body">
        ${groups.length ? `<ul class="admin-xo-list">${groups.map(row).join("")}</ul>` : ""}
        ${st.xoFailed ? '<p class="faq-error">Could not load the suggestions.</p>' : ""}
        <p class="chk-na-note">To add or dismiss one, open full review.</p>
      </div>
    </details>`;
}

function _apNoteHint(id) {
  if (!_apNoteDrafts[id]) return "";
  const phase = _apState[id]?.phase;
  return phase === "gone" ? "Not saved, and this entry can no longer take it."
    : phase === "decided" ? "Not saved yet. Removing this row saves it first."
    : "Not saved yet. Approving or flagging saves it first.";
}

function _apNoteBox(id, rec) {
  const draft = _apNoteDrafts[id];
  const eid = escapeHtml(id);
  return `
    <div class="admin-notes-box ap-notes">
      <div class="admin-notes-header">
        <label class="admin-notes-title" for="ap-note-${eid}">Admin Notes</label>
        <span class="admin-notes-meta" data-ap-note-meta>${rec.note_saved_by
          ? `Last saved by <strong>${escapeHtml(rec.note_saved_by)}</strong> · ${escapeHtml(_apDate(rec.note_saved_at))}`
          : "No notes yet"}</span>
      </div>
      <textarea id="ap-note-${eid}" class="admin-textarea admin-notes-textarea" data-ap-note data-id="${eid}"
                placeholder="Add a note for other admins — e.g. DOI doesn't resolve, waiting on a decision…">${escapeHtml(draft ? draft.text : rec.admin_notes || "")}</textarea>
      <button type="button" class="btn-save-note" data-ap="note" data-id="${eid}">Save Note</button>
      <span class="chk-na-note ap-note-hint">${_apNoteHint(id)}</span>
    </div>`;
}

function _apBodyHtml(id) {
  const st = _apState[id];
  const data = st.data;
  const rec = data.record;
  // "What gets published if approved" would mislead now. A typed note is kept.
  if (st.phase === "decided" || st.phase === "gone") {
    return _apNoteDrafts[id] ? _apNoteBox(id, rec) : "";
  }
  const last = (data.decisions || []).at(-1);
  const pendingNote = last
    ? `<p class="chk-na-note">Last admin decision: ${escapeHtml(last.action.replace(/_/g, " "))} by ${escapeHtml(last.admin_handle || "an admin")}, ${escapeHtml(_apDate(last.decided_at))}.</p>`
    : "";
  return `
    <div class="ap-cols">
      <div>${_apPublishCard(rec, _apPublished(rec))}</div>
      <div>${_apCompareHtml(data)}${pendingNote}</div>
    </div>
    ${_apPaperHtml(id, data)}
    ${_apXoHtml(st)}
    ${_apNoteBox(id, rec)}`;
}

function _apFlagsHtml(id) {
  const st = _apState[id];
  const data = st?.data;
  if (!data || st.phase === "decided" || st.phase === "gone") return "";
  const rec = data.record;
  const self = data.self_approval || {};
  const flags = Array.isArray(rec.quality_flags) ? rec.quality_flags : [];
  // The quality line comes first and repeats the list just above it here; the
  // confirmation at the buttons still needs it.
  const warnings = _apWarnings(id).slice(flags.length ? 1 : 0);
  return `
    ${self.mine ? (self.allowed
      ? `<div class="admin-self-banner admin-self-ok"><strong>You validated this entry.</strong> The other validator agreed with you, so you may decide it.</div>`
      : `<div class="admin-self-banner"><strong>${escapeHtml(self.reason || "You validated this entry, so another admin needs to decide it.")}</strong></div>`) : ""}
    ${flags.length ? `<ul class="aq-list ap-quality">${flags.map((f) => `
      <li class="aq-item">
        <span class="aq-label">${escapeHtml(f.label || f.code || "Check failed")}</span>
        ${f.detail ? `<span class="aq-detail">${escapeHtml(f.detail)}</span>` : ""}
      </li>`).join("")}</ul>` : ""}
    ${warnings.length ? `<ul class="ap-warn-list">${warnings.map((w) => `<li>${w}</li>`).join("")}</ul>` : ""}`;
}

function _apMessagesHtml(st) {
  return `
    ${st.notice ? `<p class="ap-notice" role="alert" data-ap-focus tabindex="-1">${escapeHtml(st.notice)}</p>` : ""}
    ${st.error ? `<p class="faq-error" role="alert" data-ap-focus tabindex="-1">${escapeHtml(st.error)}</p>` : ""}`;
}

function _apDecidedHtml(id) {
  const st = _apState[id];
  const rec = st.data.record;
  const eid = escapeHtml(id);
  const last = (st.data.decisions || []).at(-1);
  const status = (STATUS_LABELS[rec.validation_status] || {}).text || rec.validation_status;
  const how = rec.validation_status === "validated" && !rec.admin_checked
    ? `A rule validated it: ${_autoValidatedHow(rec.auto_validated_rule)}.`
    : last
    ? `${escapeHtml(last.action.replace(/_/g, " "))} by ${escapeHtml(last.admin_handle || "an admin")}, ${escapeHtml(_apDate(last.decided_at))}.`
    : "";
  return `
    ${_apMessagesHtml(st)}
    <p class="ap-decided" role="status" data-ap-focus tabindex="-1"><strong>Already decided, now ${escapeHtml(status)}:</strong> ${how}</p>
    <div class="ap-buttons">
      <button type="button" class="btn-outline" data-ap="dismiss" data-id="${eid}">Remove from this list</button>
      <button type="button" class="btn-outline" data-ap="full" data-id="${eid}">Open it →</button>
    </div>`;
}

function _apActionsHtml(id) {
  const st = _apState[id];
  const eid = escapeHtml(id);
  const busy = st.phase === "busy";
  const fullBtn = `<button type="button" class="btn-outline" data-ap="full" data-id="${eid}"${busy ? " disabled" : ""}>Open full review →</button>`;

  if (st.phase === "idle" || st.phase === "loading") return "";
  if (st.phase === "error") {
    return `
      <p class="faq-error" role="alert" data-ap-focus tabindex="-1">Could not load this entry: ${escapeHtml(st.error)}</p>
      <div class="ap-buttons">
        <button type="button" class="btn-outline" data-ap="retry" data-id="${eid}">↺ Retry</button>${fullBtn}
      </div>`;
  }
  if (st.phase === "gone") {
    return `
      <p class="ap-decided" role="status" data-ap-focus tabindex="-1">This entry no longer exists.</p>
      <div class="ap-buttons"><button type="button" class="btn-outline" data-ap="dismiss" data-id="${eid}">Remove from this list</button></div>`;
  }
  if (st.phase === "decided") return _apDecidedHtml(id);

  const warnings = _apWarnings(id);
  if (st.confirming && warnings.length) {
    return `
      ${_apMessagesHtml(st)}
      <div class="ap-confirm" role="group" aria-labelledby="ap-confirm-${eid}">
        <p id="ap-confirm-${eid}" class="ap-confirm-title" data-ap-focus tabindex="-1">Approve with ${warnings.length} thing${warnings.length === 1 ? "" : "s"} still open?</p>
        <ul class="ap-warn-list">${warnings.map((w) => `<li>${w}</li>`).join("")}</ul>
        <div class="ap-buttons">
          <button type="button" class="admin-approve-btn ap-approve" data-ap="confirm" data-id="${eid}">Yes, approve ✓</button>
          <button type="button" class="btn-outline" data-ap="cancel" data-id="${eid}">Go back</button>
          ${fullBtn}
        </div>
      </div>`;
  }

  const blocks = _apBlocks(id);
  const self = st.data.self_approval?.allowed === false;
  const whyId = `ap-why-${eid}`;
  return `
    ${_apMessagesHtml(st)}
    ${blocks.length ? `<ul id="${whyId}" class="ap-block-list"${st.refused ? ' role="alert"' : ""}>${blocks.map((b) => `<li>${escapeHtml(b)}</li>`).join("")}</ul>` : ""}
    <div class="ap-buttons">
      <button type="button" class="admin-approve-btn ap-approve" data-ap="approve" data-id="${eid}"
              ${busy || blocks.length ? "disabled" : ""}${blocks.length ? ` aria-describedby="${whyId}"` : ""}>${busy && st.busy === "approve" ? "Approving…" : "Approve ✓"}</button>
      <button type="button" class="btn-outline" data-ap="flag" data-id="${eid}"
              ${busy || self ? "disabled" : ""}${self ? ` aria-describedby="${whyId}"` : ""}>${busy && st.busy === "flag" ? "Flagging…" : "⚑ Flag for review"}</button>
      ${fullBtn}
      ${warnings.length && !blocks.length ? `<span class="chk-na-note">${warnings.length} to check first</span>` : ""}
    </div>`;
}

function _apRenderActions(id, takeFocus = false) {
  const panel = _apPanelEl(id);
  if (!panel || !_apState[id]) return;
  panel.querySelector(".ap-flags").innerHTML = _apFlagsHtml(id);
  const box = panel.querySelector(".ap-actions");
  const hadFocus = takeFocus || box.contains(document.activeElement);
  box.innerHTML = _apActionsHtml(id);
  // A decision saves the note and then drops the row: typing on would go nowhere.
  const note = panel.querySelector("[data-ap-note]");
  if (note) note.readOnly = _apState[id].phase === "busy";
  // Only when the admin was here: a load finishing must not pull focus off the row.
  if (hadFocus) (box.querySelector("[data-ap-focus]") || box).focus({ preventScroll: true });
}

// The only place the body is drawn, and so the only place st.shownPrint is written.
function _apRenderPanel(id) {
  const panel = _apPanelEl(id);
  const st = _apState[id];
  if (!panel || !st) return;
  const active = document.activeElement;
  const inside = panel.contains(active);
  const typing = inside && active.matches("[data-ap-note]");
  panel.querySelector(".ap-panel").setAttribute("aria-busy", String(st.phase === "loading"));
  panel.querySelector(".ap-body").innerHTML = st.data
    ? _apBodyHtml(id)
    : st.phase === "loading" ? '<p class="faq-loading">Loading…</p>' : "";
  st.shownPrint = st.data ? _apPrint(st.data) : null;
  _apRenderActions(id, inside && !typing);
  if (typing) panel.querySelector("[data-ap-note]")?.focus({ preventScroll: true });
}

// What the panel draws from a read, to tell whether a later read still matches it.
function _apPrint(data) {
  const rec = data.record;
  // Approving a paper's originals one by one is the ordinary way through it, and must
  // not stop each next one. A sibling flagged or excluded is news.
  const siblings = (data.paper_originals || []).map((o) => ({ ...o,
    validation_status: o.validation_status === "validated" ? "consensus_reached" : o.validation_status }));
  return JSON.stringify([_apPublished(rec), rec.validator_1, rec.validator_2, rec.llm_validator,
                         rec.quality_flags, rec.is_tiebreaker, siblings, data.paper_differs_on || [],
                         data.extra_originals_summary, data.self_approval?.allowed]);
}

// Every re-read that is kept comes through here, so st.data never moves on without
// the panel. The comparison is with what was last drawn, not with the last read: a
// read kept undrawn would make the next one look unchanged, and approve values nobody
// saw, since the server compares nothing.
async function _apAdopt(id, fresh) {
  const st = _apState[id];
  const changed = _apPrint(fresh) !== st.shownPrint;
  st.data = fresh;
  st.confirming = false;
  if (fresh.record.validation_status !== "consensus_reached") {
    _apMarkDecided(id);
    return;
  }
  if (changed) {
    st.notice = "This entry changed while it was open. Check it again before deciding." +
                (st.notice ? ` ${st.notice}` : "");
    st.refused = null;
  }
  st.phase = "ready";
  _apRenderPanel(id);
  _apRefreshRow(id);
  if (!changed) return;
  // Drawn first, so nothing can be decided on a read the panel has not shown yet.
  await _apReadXo(id, st);
  if (_apState[id] === st && (st.xo || st.xoFailed)) _apRenderPanel(id);
}

/* ---- Notes ---- */

function _apNoteConflict(id, rec) {
  const draft = _apNoteDrafts[id];
  if (!draft) return false;
  const stored = rec.admin_notes || "";
  // The same text is this note, saved earlier with the answer lost.
  return stored !== draft.base && stored.trim() !== draft.text.trim();
}

// Another admin's note would be overwritten without either of them knowing: /note
// is last write wins. Stop once and show it; saving again replaces it knowingly.
function _apShowNoteConflict(id, rec) {
  const st = _apState[id];
  const draft = _apNoteDrafts[id];
  draft.base = rec.admin_notes || "";
  st.notice = `${rec.note_saved_by || "Another admin"} saved a note while you were typing: “${draft.base}”. ` +
              "Saving yours replaces it.";
}

async function _apPostNote(id) {
  const draft = _apNoteDrafts[id];
  if (!draft) return;
  const note = draft.text.trim();
  await adminApi(`/entries/${id}/note`, "POST", { note: note || null });
  const st = _apState[id];
  for (const row of [st?.data?.record, st?.entry]) {
    if (!row) continue;
    row.admin_notes = note || null;
    row.note_saved_by = _adminHandle;
    row.note_saved_at = new Date().toISOString();
  }
  const box = _apPanelEl(id)?.querySelector(".ap-notes");
  const meta = box?.querySelector("[data-ap-note-meta]");
  if (meta) meta.innerHTML = `Last saved by <strong>${escapeHtml(_adminHandle || "admin")}</strong> · just now`;
  // What was typed while that went is still not saved, on top of what now is.
  const typed = box?.querySelector("[data-ap-note]")?.value ?? _apNoteDrafts[id]?.text ?? note;
  if (typed.trim() === note) delete _apNoteDrafts[id];
  else _apNoteDrafts[id] = { text: typed, base: note };
  const hint = box?.querySelector(".ap-note-hint");
  if (hint) hint.textContent = _apNoteHint(id);
  _apRefreshRow(id);
}

// Save a typed note, after a read of its own: another admin's note must be seen before
// it is replaced. Every way out of a panel comes through here, so none can overwrite
// a note unseen or drop one unsaved. True when nothing is left unsaved. False when the
// note, or what was typed after it, did not go, and the panel, opened if it was not,
// says why.
async function _apSaveTyped(id) {
  if (!_apNoteDrafts[id]) return true;
  const st = _apState[id];
  // Typed before the list changed, on a row not read since: show it first.
  if (!st?.data) { _apExpand(id); return false; }
  try {
    const fresh = await adminApi(`/entries/${id}`);
    if (_apState[id] !== st) return false;
    if (_apNoteConflict(id, fresh.record)) {
      _apExpand(id);
      _apShowNoteConflict(id, fresh.record);
      await _apAdopt(id, fresh);
      return false;
    }
    await _apPostNote(id);
    if (!_apNoteDrafts[id]) return true;
    // Typed on while it went: the hint says that part is not saved.
    if (st.phase === "busy") st.phase = "ready";
    _apRenderActions(id);
    return false;
  } catch (e) {
    if (_apState[id] !== st) return false;
    _apExpand(id);
    st.error = "Note not saved: " + e.message;
    if (st.phase === "busy") st.phase = "ready";
    _apRenderActions(id);
    return false;
  }
}

async function _apSaveNote(id, btn) {
  const st = _apState[id];
  if (!st?.data || !_apNoteDrafts[id] || st.phase === "busy") return;
  btn.disabled = true;
  btn.textContent = "Saving…";
  st.error = st.notice = null;
  if (await _apSaveTyped(id)) {
    btn.textContent = "Saved ✓";
    _apRenderActions(id);
    setTimeout(() => { btn.textContent = "Save Note"; btn.disabled = false; }, 2500);
    return;
  }
  btn.textContent = "Save Note";
  btn.disabled = false;
}

/* ---- Deciding ---- */

// Read the entry again just before deciding. Approve refuses an entry no longer
// waiting, but flag-review does not (it takes need_review and auto-validated entries
// too), and neither would say that the values changed under a panel left open. This
// narrows the window; it does not close it, and the server stays the judge. False when
// the panel has been redrawn with the reason. When it matches, st.data stays as it
// is: nothing the panel shows has moved.
async function _apStillCurrent(id) {
  const st = _apState[id];
  const fresh = await adminApi(`/entries/${id}`);
  if (_apState[id] !== st) return false;
  if (fresh.record.validation_status === "consensus_reached" && _apPrint(fresh) === st.shownPrint) return true;
  await _apAdopt(id, fresh);
  return false;
}

async function _apDecide(id, busy, send, done) {
  const st = _apState[id];
  if (!st || st.phase !== "ready") return;
  if (Date.now() - _apLastDecisionAt < _AP_DOUBLE_CLICK_MS) return;
  st.phase = "busy";
  st.busy = busy;
  st.error = st.notice = null;
  _apRenderActions(id);
  let sent = false;
  try {
    // The note first, so a refusal cannot lose it, and the comparison last, so that
    // nothing stands between it and the decision: the server cannot be told what the
    // admin saw, and approve publishes whatever is stored when it lands.
    if (!await _apSaveTyped(id)) return;
    if (!await _apStillCurrent(id)) return;
    sent = true;
    await send();
  } catch (e) {
    await _apRefused(id, e, sent);
    return;
  }
  done();
}

function _apApprove(id) {
  const st = _apState[id];
  if (!st || st.phase !== "ready" || _apBlocks(id).length) return;
  if (_apWarnings(id).length) {
    st.confirming = true;
    st.armedAt = Date.now();
    _apRenderActions(id);
    return;
  }
  _apSendApprove(id);
}

function _apConfirmApprove(id) {
  const st = _apState[id];
  if (!st?.confirming || Date.now() - st.armedAt < _AP_DOUBLE_CLICK_MS) return;
  // What _apDecide would refuse, refused here, with the question still up to answer.
  if (st.phase !== "ready" || Date.now() - _apLastDecisionAt < _AP_DOUBLE_CLICK_MS) return;
  st.confirming = false;
  _apSendApprove(id);
}

function _apSendApprove(id) {
  return _apDecide(id, "approve",
    () => adminApi(`/entries/${id}/approve`, "POST"),
    () => {
      showToast(_xoPendingNote(id, "Entry approved."));
      _apLeave(id, "#fc-validated", "Approved.");
    });
}

function _apFlag(id) {
  // Off on screen too. The server would accept it, so this is the panel's own rule.
  if (_apState[id]?.data?.self_approval?.allowed === false) return;
  return _apDecide(id, "flag",
    () => adminApi(`/entries/${id}/flag-review`, "POST", {}),
    () => {
      showToast("Record flagged for review.");
      _apLeave(id, "#fc-needs-review", "Flagged for review.");
    });
}

// Why it did not go through, shown in the panel: a dialog would leave the row.
//   404, or 400 from flag-review: the entry moved on.
//   403: the self-approval rule, whatever the panel believed.
//   409, or 400 from approve: only full review can settle it (a duplicate to merge,
//        an added original in the way, a missing outcome), so Approve stays off.
//   No status: the request may or may not have landed, so look before saying.
// A read taken here goes through _apAdopt like any other. `sent`: the decision itself
// went out, rather than a read before it.
async function _apRefused(id, e, sent) {
  const st = _apState[id];
  if (!st) { await showAlert("Error: " + e.message); return; }
  st.confirming = false;
  let fresh = null;
  if (e.status === undefined || e.status === 400 || e.status === 404) {
    try {
      fresh = await adminApi(`/entries/${id}`);
    } catch (again) {
      if (again.status === 404 && _apState[id] === st) {
        st.phase = "gone";
        _apRenderPanel(id);
        return;
      }
    }
    if (_apState[id] !== st) return;
    if (fresh && fresh.record.validation_status !== "consensus_reached") {
      const decisions = fresh.decisions || [];
      const isNew = decisions.length > (st.data.decisions || []).length;
      if (sent && e.status === undefined && isNew && _adminHandle && decisions.at(-1).admin_handle === _adminHandle) {
        // It landed; only the answer was lost.
        showToast("Saved.");
        _apLeave(id, null, "Saved.");
        return;
      }
      await _apAdopt(id, fresh);
      return;
    }
  }
  if (e.status === 403) {
    st.data.self_approval = { ...(st.data.self_approval || {}), mine: true, allowed: false, reason: e.message };
  } else if (e.status === 409 || e.status === 400) {
    st.refused = e.message;
  } else if (e.status === undefined) {
    st.error = !sent ? "Could not reach the server, so nothing was sent. Try again."
      : fresh ? "Could not reach the server, and the entry is still waiting. Try again."
      : "Could not reach the server, and cannot tell whether that went through. Check the entry before trying again.";
  } else {
    st.error = e.message;
  }
  st.phase = "ready";
  if (fresh) {
    await _apAdopt(id, fresh);
    return;
  }
  _apRefreshRow(id);
  _apRenderActions(id);
}

// The entry is decided: out of the list, the counts follow at once, and the next
// row opens, as the full screen moves to the next entry (advanceToNextAdminEntry).
function _apLeave(id, into, spoken) {
  const index = _apRows().findIndex((row) => row.dataset.id === id);
  if (into) _apLastDecisionAt = Date.now();
  _adminEntryIds = _adminEntryIds.filter((x) => x !== id);
  delete _adminDetailCache[id];
  delete _adminXoCache[id];
  delete _apNoteDrafts[id];
  _apDropRow(id);
  if (into) {
    _apBump("#fc-pending-approval", -1);
    _apBump(into, 1);
  }
  _apMoveOn(index);
  if (spoken) _apAnnounce(spoken);
  fetchAdminEntries(false);
}

function _apBump(sel, by) {
  const el = $(sel);
  const n = Number(el?.textContent);
  if (el && el.textContent !== "" && Number.isFinite(n)) el.textContent = Math.max(0, n + by);
}

// "Remove from this list". A typed note is saved first, as on every way out, except
// where the entry no longer exists: the note box stayed on screen until this press.
async function _apDismiss(id, btn) {
  const st = _apState[id];
  if (!st) return;
  btn.disabled = true;
  st.error = st.notice = null;
  if (st.phase === "gone" || await _apSaveTyped(id)) _apLeave(id, null, "");
  else btn.disabled = false;
}

// To the full screen. openAdminDetail and what moves on from it (Skip, the next entry
// after Mark as Resolved) serve _adminDetailCache when they can, so it starts empty
// and they read for themselves. A note typed here goes first, or it would not be in
// that form.
async function _apOpenFull(id, from = id) {
  if (_apState[from]?.phase === "busy") return;
  if (!await _apSaveTyped(from)) return;
  _apReturnTo = { id: from, index: _apRows().findIndex((row) => row.dataset.id === from) };
  _adminDetailCache = {};
  openAdminDetail(id);
}

/* ---- Events: one set, delegated, on the table body ---- */

function _apOnClick(ev) {
  if (!_apActive()) return;
  const el = ev.target.closest("[data-ap]");
  if (!el) {
    // Anywhere else on the row opens it too, unless text is being selected.
    const row = ev.target.closest("tr.ap-row");
    if (row && !ev.target.closest("a, button") && String(getSelection()) === "") _apToggle(row.dataset.id);
    return;
  }
  const id = el.dataset.id;
  switch (el.dataset.ap) {
    case "toggle":  _apToggle(id); break;
    case "retry":   _apLoad(id); break;
    case "approve": _apApprove(id); break;
    case "confirm": _apConfirmApprove(id); break;
    case "flag":    _apFlag(id); break;
    case "note":    _apSaveNote(id, el); break;
    case "full":    _apOpenFull(id); break;
    case "open":    _apOpenFull(el.dataset.to, id); break;
    case "dismiss": _apDismiss(id, el); break;
    case "cancel":
      _apState[id].confirming = false;
      _apRenderActions(id);
      _apPanelEl(id)?.querySelector('[data-ap="approve"]')?.focus();
      break;
  }
}

function _apOnInput(ev) {
  if (!_apActive() || !ev.target.matches("[data-ap-note]")) return;
  const id = ev.target.dataset.id;
  const rec = _apState[id]?.data?.record;
  if (!rec) return;
  const stored = rec.admin_notes || "";
  if (ev.target.value.trim() === stored.trim()) delete _apNoteDrafts[id];
  else _apNoteDrafts[id] = { text: ev.target.value, base: _apNoteDrafts[id]?.base ?? stored };
  const hint = ev.target.closest(".ap-notes")?.querySelector(".ap-note-hint");
  if (hint) hint.textContent = _apNoteHint(id);
  _apRefreshRow(id);
}

// Escape closes the confirmation, then the panel. Not from the note: it would be
// an easy way to lose sight of unsaved text.
function _apOnKeydown(ev) {
  if (ev.key !== "Escape" || !_apActive() || ev.target.matches("textarea")) return;
  const panel = ev.target.closest(".ap-panel-row");
  if (!panel) return;
  const id = panel.dataset.id;
  if (_apState[id]?.confirming) {
    _apState[id].confirming = false;
    _apRenderActions(id);
    panel.querySelector('[data-ap="approve"]')?.focus();
  } else {
    _apCollapse(id);
  }
}

$("#admin-table-body").addEventListener("click", _apOnClick);
$("#admin-table-body").addEventListener("input", _apOnInput);
$("#admin-table-body").addEventListener("keydown", _apOnKeydown);

async function openAdminDetail(recordId) {
  const modal = $("#admin-detail-modal");
  const body  = $("#admin-detail-body");
  modal.classList.remove("hidden");
  document.body.style.overflow = "hidden";
  _adminCurrentIdx = _adminEntryIds.indexOf(recordId);
  $("#admin-detail-title").textContent = "";

  if (_adminDetailCache[recordId]) {
    renderAdminDetail(_adminDetailCache[recordId]);
    return;
  }

  body.innerHTML = '<p class="faq-loading">Loading…</p>';
  try {
    const data = await adminApi(`/entries/${recordId}`);
    _adminDetailCache[recordId] = data;
    renderAdminDetail(data);
  } catch (e) {
    body.innerHTML = `<p class="faq-error">Error: ${e.message}</p>`;
  }
}

// A validator's track record beside their judgement on the approval screen: how
// many of their records an admin approved and how many were flagged — the same
// counts as the validators table — with the total submitted on hover. The total
// alone ("55 validated") said nothing about how those judgements held up.
function _trackRecordText(st) {
  return `${st.approved || 0} approved · ${st.flags || 0} 🚩`;
}
function _trackRecordTitle(st) {
  return `${st.approved || 0} of their records approved by an admin · ${st.flags || 0} ` +
         `judgement${st.flags === 1 ? "" : "s"} flagged · ${st.judged || 0} submitted in total`;
}

/* ---------- Withdrawing an entry before validation ---------- */

// The three scopes, as the server takes them (WITHDRAW_SCOPES in app.py).
const WITHDRAW_SCOPES = [
  { value: "wrong_original", label: "Wrong original: withdraw this pair",
    note: "Only this pair. It comes back for validation if the extractor later pairs the replication with a different original." },
  { value: "duplicate", label: "Correct pair already in FLoRA: withdraw this pair permanently",
    note: "Only this pair, for good. It never comes back." },
  { value: "not_replication", label: "Does not meet FLoRA inclusion criteria: withdraw the whole article",
    note: "This pair and every other pair of the same replication paper still open for validation. None comes back." },
];
const WITHDRAW_SCOPE_LABELS = { wrong_original: "wrong original", duplicate: "correct pair already in FLoRA",
                                not_replication: "whole article: does not meet FLoRA inclusion criteria" };

function _withdrawPairList(items, withReason = false) {
  return `<ul class="withdraw-pairs">${items.map((o) => `<li>${escapeHtml(o.title_o || "(no title)")}
    ${o.doi_o ? `<span class="admin-reject-note">${escapeHtml(o.doi_o)}</span>` : ""}
    <span class="admin-reject-note">· ${escapeHtml(withReason ? (o.reason || "") : String(o.validation_status || "").replace(/_/g, " "))}</span></li>`).join("")}</ul>`;
}

// What a whole-article withdrawal would do, from GET …/withdraw-preview.
function _withdrawPreviewHtml(p) {
  const open = p.open || [], review = p.review || [], blocked = p.blocked || [];
  const pairs = (n) => `${n} other pair${n === 1 ? "" : "s"}`;
  if (p.article_key === null) {
    return "<p>This entry has no replication DOI or work id, so its other pairs cannot be found. Only this pair will be withdrawn.</p>";
  }
  let html = `<p>${open.length ? `${pairs(open.length)} of this article still open for validation will also be withdrawn.`
                              : "No other pair of this article is still open for validation."}</p>`;
  if (review.length) html += `<p>${pairs(review.length)} already decided or waiting for an admin will not be changed. Review ${review.length === 1 ? "it" : "them"}:</p>${_withdrawPairList(review)}`;
  if (blocked.length) html += `<p class="withdraw-blocked">${pairs(blocked.length)} cannot be withdrawn, so this would be refused:</p>${_withdrawPairList(blocked, true)}`;
  return html;
}

function _withdrawReviewHtml(records) {
  const n = records.length;
  return `<p style="text-align:left">${n} other pair${n === 1 ? "" : "s"} of this article ${n === 1 ? "was" : "were"} already decided or waiting for an admin, so ${n === 1 ? "it was" : "they were"} not withdrawn. Review ${n === 1 ? "it" : "them"}:</p>${_withdrawPairList(records)}`;
}

// The withdraw dialog: a required scope and reason. Resolves to {scope, reason}, or
// null when cancelled. `prev` refills it after a refusal.
async function _askWithdraw(recordId, prev = {}) {
  const pending = showDialog({
    title: "Withdraw from validation",
    wide: true,
    message: `
      <div class="withdraw-dialog">
        <p>Validators will no longer be given it, and it will not be in FLoRA. Judgements already submitted keep their points.</p>
        <fieldset class="withdraw-scopes"><legend>What is wrong with it? <span class="withdraw-req">(required)</span></legend>
          ${WITHDRAW_SCOPES.map((s) => `
          <label class="withdraw-scope"><input type="radio" name="withdraw-scope" value="${s.value}"${prev.scope === s.value ? " checked" : ""}>
            <span><strong>${escapeHtml(s.label)}</strong><span class="admin-reject-note">${escapeHtml(s.note)}</span></span></label>`).join("")}
        </fieldset>
        <div id="admin-withdraw-preview" class="withdraw-preview" aria-live="polite"></div>
        <label for="admin-withdraw-reason" class="withdraw-reason-label">Reason <span class="withdraw-req">(required — saved at the top of the admin note)</span></label>
        <textarea id="admin-withdraw-reason" rows="3" maxlength="1000" placeholder="e.g. Paired with the wrong original; the correct pair is MAN-000004.">${escapeHtml(prev.reason || "")}</textarea>
      </div>`,
    rawHtml: true,
    buttons: [
      { label: "Cancel", value: false },
      { label: "Withdraw", value: true, primary: true },
    ],
    layout: "row",
  });
  const box = $("#admin-withdraw-preview");
  const showPreview = async (scope) => {
    if (!box) return;
    if (scope !== "not_replication") { box.innerHTML = ""; return; }
    box.innerHTML = `<p class="admin-reject-note">Looking up the other pairs of this article…</p>`;
    // The admin may switch scope while this runs: show the answer, or the error, only
    // while the whole article is still the one chosen.
    const stillChosen = () =>
      document.querySelector('input[name="withdraw-scope"]:checked')?.value === "not_replication";
    try {
      const p = await adminApi(`/entries/${recordId}/withdraw-preview?scope=not_replication`);
      if (stillChosen()) box.innerHTML = _withdrawPreviewHtml(p);
    } catch (e) {
      if (stillChosen()) box.innerHTML = `<p class="withdraw-blocked">${escapeHtml(e.message)}</p>`;
    }
  };
  document.querySelectorAll('input[name="withdraw-scope"]').forEach((input) => {
    input.addEventListener("change", () => showPreview(input.value));
  });
  if (prev.scope) showPreview(prev.scope);
  if (!(await pending)) return null;
  return {
    scope: document.querySelector('input[name="withdraw-scope"]:checked')?.value || "",
    reason: ($("#admin-withdraw-reason")?.value || "").trim(),
  };
}

/* ---------- Paper review (admin entry detail) ---------- */

function _adminRemovalBanner(data) {
  if (!data.original_removal) return "";
  const allowed = data.self_approval?.allowed !== false;
  // An added original is published from this entry, so it has to go first.
  const added = Number(data.extra_originals_summary?.children) || 0;
  const note = !allowed ? (data.self_approval?.reason || "")
    : added ? `This entry has ${added} added original${added === 1 ? "" : "s"}. Remove ${added === 1 ? "it" : "them"} under "Other originals" first.`
    : "";
  return `
    <div class="admin-quote-banner pr-removal">
      <strong>Both validators marked this original as the wrong paper, and neither named another.</strong>
      Nothing is published for it unless you act. Removing it leaves the paper's other originals as they are.
      If you know the right paper, correct it in the form below and resolve instead.
      <div class="pr-removal-actions">
        <button type="button" id="admin-remove-original-btn" class="btn-reject-outline"${allowed && !added ? "" : " disabled"}>✗ Remove this original</button>
        ${note ? `<span class="admin-reject-note">${escapeHtml(note)}</span>` : ""}
      </div>
    </div>`;
}

// The originals of one paper keep their own copies of its link and abstract, and each
// copy reaches FLoRA. The server says which differ (paper_review.paper_differs_on). A
// warning, never a block. As HTML, or "" when they agree.
function _paperDiffersHtml(data) {
  const fields = Array.isArray(data.paper_differs_on) ? data.paper_differs_on : [];
  if (!fields.length) return "";
  const names = fields.map((f) => ({ url_r: "link", abstract_r: "abstract" })[f] || f);
  return `These originals would publish the paper two ways: they differ on the ${escapeHtml(_nameList(names))}.`;
}

// A paper's coded originals. `open` builds the button on the rows of other entries.
// The panels in Pending Approval have their own; `footer` is for the full screen.
// `warning` stands above the list, so that collapsing the list does not hide it.
function _paperOriginalsHtml(set, open, footer = "", warning = "") {
  const word = (check) => ({ correct: "✓", incorrect: "✗", not_applicable: "–" })[check] || "?";
  const answers = (list) => (list || []).length ? list.map(word).join(" ") : "not yet";
  const waiting = set.filter(o => o.validation_status === "consensus_reached");
  const rows = set.map(o => `
    <tr class="${o.is_current ? "is-current" : ""}">
      <td>
        <div class="pr-title">${escapeHtml(o.final_title_o || o.title_o || "(no title)")}</div>
        <div class="pr-meta">${escapeHtml(_prAuthors(o.authors_o))} · ${escapeHtml(fmtYear(o.year_o))}${o.final_doi_o || o.doi_o ? ` · ${escapeHtml(o.final_doi_o || o.doi_o)}` : ""}</div>
      </td>
      <td>${escapeHtml(o.validation_status.replace(/_/g, " "))}</td>
      <td title="Original check, one mark per validator">${answers(o.original_checks)}</td>
      <td title="Outcome check, one mark per validator">${answers(o.outcome_checks)}${o.shared_check ? ` <span class="pr-flag">shared</span>` : ""}</td>
      <td>${escapeHtml(fmtOutcome(o.final_outcome || o.outcome || ""))}</td>
      <td>${o.is_current ? `<span class="pr-flag">this entry</span>` : open(o)}</td>
    </tr>`).join("");
  return `
    ${warning ? `<p class="paper-differs">${warning}</p>` : ""}
    <details class="admin-paper-set" open>
      <summary>This paper has ${set.length} coded originals${waiting.length ? ` · ${waiting.length} awaiting approval` : ""}</summary>
      <div class="pr-table-wrap">
        <table class="pr-admin-table">
          <thead><tr><th>Original</th><th>Status</th><th>Right paper?</th><th>Outcome check</th><th>Outcome</th><th></th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      ${footer}
    </details>`;
}

function _adminPaperOriginals(data) {
  const set = Array.isArray(data.paper_originals) ? data.paper_originals : [];
  if (!set.length) return "";
  const waiting = set.filter(o => o.validation_status === "consensus_reached");
  return _paperOriginalsHtml(set,
    (o) => `<button type="button" class="link-btn" data-paper-open="${escapeHtml(o.record_id)}">open</button>`,
    waiting.length > 1 ? `<button type="button" class="btn-outline" id="admin-approve-paper-btn">Approve the ${waiting.length} awaiting approval</button>` : "",
    _paperDiffersHtml(data));
}

function _wireAdminPaperReview(rec, data) {
  document.querySelectorAll("[data-paper-open]").forEach((btn) => {
    btn.onclick = () => openAdminDetail(btn.dataset.paperOpen);
  });
  const remove = $("#admin-remove-original-btn");
  if (remove) {
    remove.onclick = async () => {
      if (!await showConfirm("Remove this original? It will be left out of FLoRA. The paper's other originals are not affected.")) return;
      remove.disabled = true;
      try {
        await adminApi(`/entries/${rec.record_id}/remove-original`, "POST");
        delete _adminDetailCache[rec.record_id];
        showToast("Original removed — not in FLoRA.");
        await advanceToNextAdminEntry();
      } catch (e) {
        remove.disabled = false;
        await showAlert("Error: " + e.message);
      }
    };
  }
  const approveAll = $("#admin-approve-paper-btn");
  if (approveAll) {
    approveAll.onclick = async () => {
      const waiting = data.paper_originals.filter(o => o.validation_status === "consensus_reached");
      if (!await showConfirm(`Approve ${waiting.length} originals of this paper? Each is published with the values its validators agreed on.`)) return;
      approveAll.disabled = true;
      const failed = [];
      for (const o of waiting) {
        try {
          await adminApi(`/entries/${o.record_id}/approve`, "POST");
          delete _adminDetailCache[o.record_id];
        } catch (e) {
          failed.push(`${_prShortName(o)}: ${e.message}`);
        }
      }
      // Every entry of the paper lists these statuses, so none of them can be reused.
      for (const o of data.paper_originals) delete _adminDetailCache[o.record_id];
      delete _adminDetailCache[rec.record_id];
      if (failed.length) await showAlert(`${waiting.length - failed.length} approved, ${failed.length} not.\n${failed.join("\n")}`);
      else showToast(`${waiting.length} originals approved.`);
      fetchAdminEntries(false);
      await openAdminDetail(rec.record_id);
    };
  }
}

/* ---------- Other originals (admin entry detail) ---------- */

// A replication or reproduction can have more than one original. Validators
// suggest them with their judgement; here an admin sees those suggestions and the
// originals already added, and adds more (extra_originals.py). Kept out of
// renderAdminDetail, which only places the section and calls in.
const _adminXoCache = {};

// Only http(s) links are ever made clickable: these values are typed by people.
function _xoSafeHref(url) {
  const u = String(url || "").trim();
  return /^https?:\/\//i.test(u) ? u : null;
}

function _xoPaperLink(doi, url) {
  if (doi) {
    return `<a href="${escapeHtml("https://doi.org/" + doi)}" target="_blank" rel="noopener">${escapeHtml(doi)}</a>`;
  }
  const href = _xoSafeHref(url);
  return href ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener">${escapeHtml(url)}</a>` : "";
}

function _adminChildBanner(rec) {
  if (rec.origin !== "admin_extra_original") return "";
  return `
    <div class="admin-xo-banner">
      <strong>Another original</strong> — added by ${escapeHtml(rec.admin_name || "an admin")}
      to <button type="button" class="link-btn" id="xo-open-parent" data-id="${escapeHtml(rec.parent_record_id)}">its entry</button>.
      Its replication details always follow that entry;
      ${rec.inherits_outcome ? "so does its outcome." : "it has an outcome of its own."}
      <button type="button" class="btn-reject-outline" id="xo-remove-self" data-id="${escapeHtml(rec.record_id)}">Remove this original</button>
    </div>`;
}

const _XO_TYPES = ["replication", "reproduction"];

function _adminExtraOriginalsShell(rec, data) {
  if (rec.origin === "admin_extra_original") return "";
  // Shown for a replication or a reproduction: the type stored, or the one chosen
  // in the resolve form once it is on screen (_xoFollowFormType).
  const hidden = !_XO_TYPES.includes(rec.final_type || rec.type);
  const summary = data.extra_originals_summary || {};
  const open = Number(summary.open_suggestions) || 0;
  const added = Number(summary.children) || 0;
  const drafted = _xoDraftedCount(rec.record_id);
  // Collapsed unless a validator's suggestion, or an original drafted earlier, is waiting.
  return `
    <details id="xo-admin" class="admin-xo${hidden ? " hidden" : ""}" data-record-id="${escapeHtml(rec.record_id)}"${open || drafted ? " open" : ""}>
      <summary>${_xoSectionTitle(open, added, drafted)}</summary>
      <div id="xo-admin-body" class="admin-xo-body"><p class="faq-loading">Loading…</p></div>
    </details>`;
}

function _xoSectionTitle(open, added, drafted) {
  return `Other originals${open ? ` · ${open} suggested` : ""}${added ? ` · ${added} added` : ""}` +
         `${drafted ? ` · ${drafted} drafted` : ""}`;
}

// Originals drafted on an entry and not yet saved (switched-on form only).
function _xoDraftedCount(recordId) {
  const draft = _adminXoDrafts[recordId];
  return draft && draft.on ? draft.entries.length : 0;
}

function _wireAdminExtraOriginals(rec, data) {
  $("#xo-open-parent")?.addEventListener("click", (e) => openAdminDetail(e.currentTarget.dataset.id));
  $("#xo-remove-self")?.addEventListener("click", () => _removeAdminExtraOriginal(rec.record_id, rec.parent_record_id));
  const details = $("#xo-admin");
  if (!details) return;
  // Always fresh on opening an entry: whether originals can be added changes when
  // the entry is approved, and validators may have suggested more since.
  if (details.open) _loadAdminExtraOriginals(rec.record_id, { fresh: true });
  details.addEventListener("toggle", () => {
    if (details.open && !details.dataset.loaded) _loadAdminExtraOriginals(rec.record_id, { fresh: true });
  });
  // The section, and the own-outcome fields of drafted originals, follow the type
  // in the resolve form: its selector, "It's a …", and "Review / edit fields" on a
  // rejected entry. A timeout, so the form's own handlers have run first.
  const follow = () => setTimeout(() => _xoFollowFormType(rec), 0);
  $("#ar-type-sel")?.addEventListener("change", follow);
  $(".not-val-decision")?.addEventListener("click", follow);
  _xoFollowFormType(rec);
}

// The type the entry gets when resolved: the resolve form's while the form is on
// screen (it offers only replication and reproduction), otherwise `fallback`.
function _xoFormType(fallback) {
  const form = $("#ar-normal-form");
  const sel = $("#ar-type-sel");
  return sel && form && !form.classList.contains("hidden") ? sel.value : fallback;
}

function _xoFollowFormType(rec) {
  const details = $("#xo-admin");
  if (!details || details.dataset.recordId !== String(rec.record_id)) return;
  details.classList.toggle("hidden", !_XO_TYPES.includes(_xoFormType(rec.final_type || rec.type)));
  _adminXoDrafts[rec.record_id]?.render?.();
}

async function _loadAdminExtraOriginals(recordId, { fresh = false } = {}) {
  const details = $("#xo-admin");
  if (!details) return;
  details.dataset.loaded = "1";
  try {
    if (fresh || !_adminXoCache[recordId]) {
      _adminXoCache[recordId] = await adminApi(`/entries/${recordId}/extra-originals`);
    }
    // The admin may have moved to another entry while this loaded.
    if ($("#xo-admin")?.dataset.recordId !== String(recordId)) return;
    const xo = _adminXoCache[recordId];
    const open = (xo.suggestions || []).filter((g) => g.status === "open").length;
    const added = (xo.children || []).length;
    const summary = $("#xo-admin > summary");
    if (summary) summary.textContent = _xoSectionTitle(open, added, _xoDraftedCount(recordId));
    _renderAdminExtraOriginals($("#xo-admin-body"), xo);
  } catch (e) {
    // Not on another entry's section; and the next opening of this one tries again.
    if ($("#xo-admin")?.dataset.recordId !== String(recordId)) return;
    delete details.dataset.loaded;
    const body = $("#xo-admin-body");
    if (body) body.innerHTML = `<p class="faq-error">Could not load other originals (${escapeHtml(e.message)}).</p>`;
  }
}

function _xoChildRow(c) {
  const meta = [
    _xoPaperLink(c.doi_o, c.url_o),
    c.study_o ? "Study " + escapeHtml(c.study_o) : "",
    c.year_o ? escapeHtml(c.year_o) : "",
    c.inherits_outcome ? "outcome inherited" : "own outcome: " + escapeHtml(fmtOutcome(c.outcome) || "—"),
    "added by " + escapeHtml(c.admin_name || "an admin"),
  ].filter(Boolean).join(" · ");
  return `
    <li class="admin-xo-item">
      <div class="admin-xo-title">${escapeHtml(c.title_o || c.doi_o || "(untitled)")}</div>
      <div class="admin-xo-meta">${meta}</div>
      <div class="admin-xo-actions">
        <button type="button" class="ghost-btn" data-xo-open-child="${escapeHtml(c.record_id)}">Open</button>
        <button type="button" class="btn-reject-outline" data-xo-remove-child="${escapeHtml(c.record_id)}">Remove</button>
      </div>
    </li>`;
}

function _xoSuggestionRow(g, parent) {
  const who = (g.suggested_by || []).map((s) => escapeHtml(s.validator_name || "a validator")).join(", ");
  const match = g.coded_match;
  const badges = [
    g.is_own_original ? `<span class="xo-badge xo-badge-warn">this entry's own original</span>` : "",
    match ? `<span class="xo-badge xo-badge-warn">${match.origin === "admin_extra_original" ? "already added" : "already coded"}
      (<button type="button" class="link-btn" data-xo-open-child="${escapeHtml(match.record_id)}">${escapeHtml((STATUS_LABELS[match.validation_status] || {}).text || match.validation_status)}</button>)</span>` : "",
    g.status === "accepted" ? `<span class="xo-badge">added</span>` : "",
    g.status === "dismissed" ? `<span class="xo-badge">dismissed</span>` : "",
  ].join("");
  const usable = _xoMode(parent) !== "blocked" && !g.is_own_original && !match;
  const actions = g.status === "open" ? `
        <button type="button" class="btn-outline" data-xo-use="${escapeHtml(g.key)}"${usable ? "" : " disabled"}>Use as another original</button>
        <button type="button" class="ghost-btn" data-xo-dismiss="${Number(g.open_suggestion_ids[0])}">Dismiss</button>` : "";
  const meta = [
    _xoPaperLink(g.doi_o, g.url_o),
    g.study_o ? "Study " + escapeHtml(g.study_o) : "",
    "suggested by " + who,
  ].filter(Boolean).join(" · ");
  return `
    <li class="admin-xo-item">
      <div class="admin-xo-title">${escapeHtml(g.title_o || g.doi_o || g.url_o || "(untitled)")}</div>
      <div class="admin-xo-meta">${meta}</div>
      ${(g.notes || []).length ? `<div class="admin-xo-notes">${g.notes.map((n) => `“${escapeHtml(n)}”`).join(" ")}</div>` : ""}
      ${badges ? `<div class="admin-xo-badges">${badges}</div>` : ""}
      ${actions ? `<div class="admin-xo-actions">${actions}</div>` : ""}
    </li>`;
}

function _renderAdminExtraOriginals(body, xo) {
  if (!body) return;
  const parent = xo.parent || {};
  const children = xo.children || [];
  const suggestions = xo.suggestions || [];
  body.innerHTML = `
    ${_xoMode(parent) === "blocked"
      ? `<p class="admin-xo-notice">${escapeHtml(parent.mode_reason || parent.block_reason || "")}</p>` : ""}
    ${children.length ? `
      <h4 class="admin-xo-h">Added</h4>
      <ul class="admin-xo-list">${children.map(_xoChildRow).join("")}</ul>` : ""}
    <h4 class="admin-xo-h">Suggested by validators</h4>
    ${suggestions.length
      ? `<ul class="admin-xo-list">${suggestions.map((g) => _xoSuggestionRow(g, parent)).join("")}</ul>`
      : `<p class="admin-xo-empty">No validator suggested another original.</p>`}
    <div id="xo-add-section"></div>`;

  body.querySelectorAll("[data-xo-open-child]").forEach((btn) => {
    btn.onclick = () => openAdminDetail(btn.dataset.xoOpenChild);
  });
  body.querySelectorAll("[data-xo-remove-child]").forEach((btn) => {
    btn.onclick = () => _removeAdminExtraOriginal(btn.dataset.xoRemoveChild, parent.record_id);
  });
  body.querySelectorAll("[data-xo-dismiss]").forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        await adminApi(`/entries/${parent.record_id}/extra-originals/suggestions/${btn.dataset.xoDismiss}/dismiss`, "POST");
        delete _adminDetailCache[parent.record_id];
        showToast("Suggestion dismissed.");
        await _loadAdminExtraOriginals(parent.record_id, { fresh: true });
      } catch (e) {
        btn.disabled = false;
        await showAlert("Error: " + e.message);
      }
    };
  });
  body.querySelectorAll("[data-xo-use]").forEach((btn) => {
    btn.onclick = () => {
      const g = suggestions.find((s) => s.key === btn.dataset.xoUse);
      if (g) _useXoSuggestion(xo, g);
    };
  });
  _renderAdminXoAddSection(body, xo);
}

// Removing an added original takes it out of FLoRA (its Source Records row is
// retired at commit) and re-opens the suggestions it came from.
async function _removeAdminExtraOriginal(childId, parentId) {
  if (!await showConfirm("Remove this added original? It leaves FLoRA at the next sync.")) return;
  try {
    await adminApi(`/entries/${childId}/extra-original/remove`, "POST");
    delete _adminDetailCache[childId];
    if (parentId) { delete _adminDetailCache[parentId]; delete _adminXoCache[parentId]; }
    showToast("Other original removed.");
    if ($("#xo-admin")?.dataset.recordId === String(parentId)) {
      await _loadAdminExtraOriginals(parentId, { fresh: true });
    } else {
      await openAdminDetail(parentId || childId);
    }
  } catch (e) {
    await showAlert("Error: " + e.message);
  }
}

// Approve and resolve move on to the next entry, so say where the validators'
// suggested originals for this one can be found again. `used`: the suggestion ids
// the resolve just turned into originals, which are no longer waiting.
function _xoPendingNote(recordId, message, used = []) {
  const xo = _adminXoCache[recordId];
  const open = xo
    ? (xo.suggestions || []).filter((g) => g.status === "open" &&
        !(g.open_suggestion_ids || []).every((id) => used.includes(id))).length
    : Number((_adminDetailCache[recordId] || _apState[recordId]?.data)?.extra_originals_summary?.open_suggestions) || 0;
  return open
    ? `${message} Validators suggested ${open} other original${open === 1 ? "" : "s"}: find ${open === 1 ? "it" : "them"} under Suggested originals.`
    : message;
}

// The "Add other originals" form. Off until switched on, even with no
// suggestions; "+" adds an entry and folds the earlier ones to one line. A
// suggestion's "Use as another original" opens a pre-filled entry here, so
// both ways end in the same form and the same request. Entries survive a re-render
// of the section (per entry record), not a page reload.
//
// Two modes (parent.mode, extra_originals.read_view): "add" on a validated,
// admin-reviewed entry, where the form's own button publishes them at once; and
// "draft" on an entry still to be resolved, where they go with Mark as Resolved
// (submitAdminResolve) and are saved, or refused, together with the entry.
const _adminXoDrafts = {};
const _XO_ADMIN_LIMITS = { doi_o: 300, oa_work_id_o: 20, title_o: 1000, ref_o: 2000, year_o: 4,
                           url_o: 1000, study_o: 50, study_r: 50, outcome_quote: 5000,
                           outcome_computational_quote: 5000, outcome_robustness_quote: 5000 };

// What the section offers; a payload from before the modes had only can_add.
function _xoMode(parent) {
  return parent.mode || (parent.can_add ? "add" : "blocked");
}

// The type a drafted original's own outcome is coded in: the published one when it
// is added at once, the one chosen in the resolve form when it goes with it.
function _xoEntryType(parent) {
  return _xoMode(parent) === "draft"
    ? _xoFormType(parent.current?.type || parent.type)
    : parent.type;
}

// The replication's abstract as the original will get it: when it goes with Mark as
// Resolved, as the resolve form has it; else as published; else as stored (there is
// no published row before the first resolve). A blank box is the stored abstract,
// as the resolve handler keeps it.
function _xoAbstract(parent) {
  if (_xoMode(parent) === "draft" && $("#ar-abstract-r")) {
    return $("#ar-abstract-r").value.trim() || $("#ar-normal-form").dataset.origAbstractR || "";
  }
  if (parent.published) return parent.published.abstract_r || "";
  return parent.current?.abstract_r || "";
}

function _blankAdminXo(parent) {
  const studyR = parent.published ? parent.published.study_r : parent.current?.study_r;
  return {
    from_suggestion_ids: [], doi_o: "", oa_work_id_o: "", title_o: "", ref_o: "", year_o: "",
    url_o: "", study_o: "", study_r: studyR || "", own_outcome: false,
    outcome: "", outcome_quote: "", out_quote_source: "",
    outcome_computation: "", outcome_computational_quote: "", out_quote_computational_source: "",
    outcome_robustness: "", outcome_robustness_quote: "", out_quote_robust_source: "",
  };
}

function _adminXoDraft(parent) {
  if (!_adminXoDrafts[parent.record_id]) {
    _adminXoDrafts[parent.record_id] = { on: false, entries: [], open: -1, error: null };
  }
  return _adminXoDrafts[parent.record_id];
}

function _xoAdminSummaryText(e, i) {
  const bits = [e.title_o || e.doi_o || "(no title yet)", e.doi_o && e.title_o ? e.doi_o : "",
                e.study_o ? "Study " + e.study_o : "", e.own_outcome ? "own outcome" : "inherits outcome"];
  return `#${i + 1} · ` + bits.filter(Boolean).join(" · ");
}

// ` xo-invalid" aria-invalid="true` for the field a refusal named, else "".
function _xoBad(name, badField) {
  return name === badField ? ' xo-invalid" aria-invalid="true' : "";
}

function _xoAdminOutcomeFields(e, i, type, badField = null) {
  const quote = (name, label) => `
      <label class="admin-form-label">${label}</label>
      <textarea class="admin-textarea${_xoBad(name, badField)}" data-xoa-idx="${i}" data-xoa-field="${name}"
                maxlength="${_XO_ADMIN_LIMITS[name]}">${escapeHtml(e[name] || "")}</textarea>`;
  const source = (name, quoteName) => `
      <select class="admin-select" data-xoa-idx="${i}" data-xoa-field="${name}" data-xoa-quote="${quoteName}">${_adminQuoteSourceOptions(e[name] || "")}</select>
      <p class="admin-source-hint hidden"></p>`;
  if (type === "reproduction") {
    return `
      <label class="admin-form-label">Computational reproducibility</label>
      <select class="admin-select${_xoBad("outcome_computation", badField)}" data-xoa-idx="${i}" data-xoa-field="outcome_computation">${_axisOptions(_REPRO_COMPUTATION, e.outcome_computation)}</select>
      ${quote("outcome_computational_quote", "Quote for the computational verdict")}
      ${source("out_quote_computational_source", "outcome_computational_quote")}
      <label class="admin-form-label">Robustness</label>
      <select class="admin-select${_xoBad("outcome_robustness", badField)}" data-xoa-idx="${i}" data-xoa-field="outcome_robustness">${_axisOptions(_REPRO_ROBUSTNESS, e.outcome_robustness)}</select>
      ${quote("outcome_robustness_quote", "Quote for the robustness verdict")}
      ${source("out_quote_robust_source", "outcome_robustness_quote")}`;
  }
  return `
      <label class="admin-form-label">Outcome</label>
      <select class="admin-select${_xoBad("outcome", badField)}" data-xoa-idx="${i}" data-xoa-field="outcome">
        <option value="">— choose —</option>${_outcomeOptionsFor("replication", e.outcome || "")}
      </select>
      ${quote("outcome_quote", "Outcome quote")}
      ${source("out_quote_source", "outcome_quote")}`;
}

// A link to the record a refusal names (a duplicate, the survivor), when it has one.
function _xoConflictLink(conflict) {
  if (!conflict?.record_id) return "";
  return ` <button type="button" class="link-btn" data-xo-open-child="${escapeHtml(conflict.record_id)}">Open entry ${escapeHtml(conflict.short_id || conflict.record_id.slice(0, 8))}</button>`;
}

function _xoAdminEntryForm(e, i, parent, error = null) {
  const failed = error && error.index === i ? error : null;
  const bad = failed ? failed.field : null;
  const input = (name, label, placeholder = "") => `
      <label class="xo-label">${label}
        <input type="text" class="xo-input${_xoBad(name, bad)}" data-xoa-idx="${i}" data-xoa-field="${name}"
               maxlength="${_XO_ADMIN_LIMITS[name]}" placeholder="${escapeHtml(placeholder)}"
               value="${escapeHtml(e[name] || "")}">
      </label>`;
  const abstract = _xoAbstract(parent);
  return `
        <li class="xo-item xo-open" data-xoa-entry="${i}">
          <div class="xo-item-head">
            <span class="xo-num">Original #${i + 1}${e.from_suggestion_ids.length ? " · from a validator's suggestion" : ""}</span>
            <button type="button" class="link-btn xo-remove-text" data-xoa-remove="${i}">Remove</button>
          </div>
          ${failed ? `<p class="xo-error" role="alert">${escapeHtml(failed.message)}${_xoConflictLink(failed.conflict)}</p>` : ""}
          ${input("doi_o", "DOI", "10.1000/xyz")}
          ${input("title_o", "Title (required)")}
          <label class="xo-label">Reference (required without a DOI)
            <textarea class="admin-textarea${_xoBad("ref_o", bad)}" data-xoa-idx="${i}" data-xoa-field="ref_o"
                      maxlength="${_XO_ADMIN_LIMITS.ref_o}" placeholder="Smith, J. (2018). The effect of…">${escapeHtml(e.ref_o || "")}</textarea>
          </label>
          <div class="xo-row">
            ${input("year_o", "Year", "2018")}
            ${input("study_o", "Study in the original", "e.g. 2")}
            ${input("study_r", "Study in the replication", "e.g. 1")}
          </div>
          ${input("url_o", "Link (https://…)")}
          ${input("oa_work_id_o", "OpenAlex id (when there is no DOI)", "W123456789")}
          <p class="xo-hint">Without a DOI, FLoRA describes this original by its reference alone: the title, year and OpenAlex id do not reach it.</p>
          <details class="xo-abstract">
            <summary>Abstract (the replication's, from this entry; read-only)</summary>
            <p>${escapeHtml(abstract || "No abstract.")}</p>
          </details>
          <label class="xo-toggle xo-own">
            <input type="checkbox" data-xoa-own="${i}"${e.own_outcome ? " checked" : ""}>
            Give it its own outcome and quote (otherwise it follows this entry's)
          </label>
          ${e.own_outcome ? `<div class="xo-own-fields">${_xoAdminOutcomeFields(e, i, _xoEntryType(parent), bad)}</div>` : ""}
        </li>`;
}

function _renderAdminXoAddSection(body, xo) {
  const parent = xo.parent || {};
  const host = body.querySelector("#xo-add-section");
  const mode = _xoMode(parent);
  if (!host || mode === "blocked") return;
  const draft = _adminXoDraft(parent);
  draft.mode = mode;
  const hint = mode === "draft"
    ? "Each one becomes a validated record under your name, with this entry's replication details as you resolve them. Nothing is saved yet: they are saved together with the entry when you click Mark as Resolved, and reach Source Records and FLoRA at the next nightly sync."
    : "Each one becomes a validated record under your name, with this entry's replication details. It reaches Source Records and FLoRA at the next nightly sync.";
  host.innerHTML = `
    <h4 class="admin-xo-h">Add other originals</h4>
    <label class="xo-toggle"><input type="checkbox" id="xo-add-on"${draft.on ? " checked" : ""}>
      Add other originals of this <span id="xo-add-type"></span></label>
    <div id="xo-add-body"${draft.on ? "" : ' class="hidden"'}>
      <p class="xo-hint">${hint}</p>
      <ol id="xo-add-list" class="xo-list"></ol>
      <button type="button" id="xo-add-more" class="link-btn xo-add">+ Add another original</button>
      ${mode === "add"
        ? `<div class="admin-xo-actions"><button type="button" id="xo-add-save" class="btn-primary"></button></div>`
        : `<p id="xo-draft-note" class="xo-hint xo-draft-note"></p>`}
    </div>`;
  const list = host.querySelector("#xo-add-list");
  // The server detects a blank source here too, so an entry holds only what the admin
  // picked and the suggestion is only shown (each against its own quote).
  const drawSources = () => list.querySelectorAll("[data-xoa-quote]").forEach((sel) => {
    const e = draft.entries[Number(sel.dataset.xoaIdx)];
    sel.dataset.chosen = e[sel.dataset.xoaField] ? "1" : "";
    _drawQuoteSource(sel, e[sel.dataset.xoaQuote], _xoAbstract(parent));
  });
  draft.drawSources = drawSources;
  const render = () => {
    if (draft.open < 0 || draft.open >= draft.entries.length) draft.open = draft.entries.length - 1;
    list.innerHTML = draft.entries.map((e, i) => i === draft.open ? _xoAdminEntryForm(e, i, parent, draft.error) : `
        <li class="xo-item xo-collapsed">
          <button type="button" class="xo-summary" data-xoa-open="${i}">${escapeHtml(_xoAdminSummaryText(e, i))} ▸</button>
          <button type="button" class="xo-remove" data-xoa-remove="${i}" aria-label="Remove original ${i + 1}">✕</button>
        </li>`).join("");
    host.querySelector("#xo-add-type").textContent = _xoEntryType(parent) || "record";
    const section = $("#xo-admin");
    if (section?.dataset.recordId === String(parent.record_id)) {
      section.querySelector(":scope > summary").textContent = _xoSectionTitle(
        (xo.suggestions || []).filter((g) => g.status === "open").length,
        (xo.children || []).length, _xoDraftedCount(parent.record_id));
    }
    const n = draft.entries.length;
    const save = host.querySelector("#xo-add-save");
    if (save) {
      save.textContent = n === 1 ? "Add this original" : `Add these ${n} originals`;
      save.disabled = n === 0;
    }
    const note = host.querySelector("#xo-draft-note");
    if (note) {
      note.textContent = n
        ? `${n} original${n === 1 ? "" : "s"} drafted: saved with this entry when you click Mark as Resolved.`
        : "";
    }
    drawSources();
  };
  draft.render = render;
  host.querySelector("#xo-add-on").onchange = (ev) => {
    draft.on = ev.target.checked;
    host.querySelector("#xo-add-body").classList.toggle("hidden", !draft.on);
    if (draft.on && !draft.entries.length) draft.entries.push(_blankAdminXo(parent));
    render();
  };
  host.querySelector("#xo-add-more").onclick = () => {
    if (draft.entries.length >= 10) { showToast("Up to 10 originals at a time."); return; }
    draft.entries.push(_blankAdminXo(parent));
    draft.open = draft.entries.length - 1;
    render();
  };
  list.onclick = (ev) => {
    const opener = ev.target.closest("[data-xoa-open]");
    const remover = ev.target.closest("[data-xoa-remove]");
    const conflict = ev.target.closest("[data-xo-open-child]");
    if (opener) { draft.open = Number(opener.dataset.xoaOpen); render(); }
    if (remover) {
      draft.entries.splice(Number(remover.dataset.xoaRemove), 1);
      draft.open = -1;
      draft.error = null;              // its index no longer points at the same entry
      render();
    }
    if (conflict) openAdminDetail(conflict.dataset.xoOpenChild);
  };
  // Typing updates the entry in place without a re-render, so focus stays put.
  const update = (ev) => {
    const own = ev.target.closest("[data-xoa-own]");
    if (own) {
      draft.entries[Number(own.dataset.xoaOwn)].own_outcome = own.checked;
      render();
      return;
    }
    const field = ev.target.closest("[data-xoa-field]");
    if (field) {
      draft.entries[Number(field.dataset.xoaIdx)][field.dataset.xoaField] = field.value;
      drawSources();
    }
  };
  list.oninput = update;
  list.onchange = update;
  const save = host.querySelector("#xo-add-save");
  if (save) save.onclick = () => _submitAdminExtraOriginals(parent, draft);
  render();
}

// "Use as another original": a pre-filled entry in the add form, carrying the
// suggestions it answers so they are marked as added. In draft mode too: it is then
// saved with Mark as Resolved.
function _useXoSuggestion(xo, g) {
  const parent = xo.parent || {};
  const draft = _adminXoDraft(parent);
  draft.on = true;
  draft.entries.push({
    ..._blankAdminXo(parent),
    from_suggestion_ids: [...g.open_suggestion_ids],
    doi_o: g.doi_o || "", url_o: _xoSafeHref(g.url_o) || "", title_o: g.title_o || "",
    study_o: (g.study_o || "").split(",")[0].trim(),
  });
  draft.open = draft.entries.length - 1;
  _renderAdminExtraOriginals($("#xo-admin-body"), xo);
  $("#xo-add-list .xo-open")?.scrollIntoView({ block: "center", behavior: "smooth" });
}

function _xoAdminPayload(e) {
  const out = { from_suggestion_ids: e.from_suggestion_ids, own_outcome: !!e.own_outcome };
  for (const name of ["doi_o", "oa_work_id_o", "title_o", "ref_o", "year_o", "url_o", "study_o"]) {
    out[name] = String(e[name] || "").trim() || null;
  }
  out.title_o = out.title_o || "";
  out.study_r = String(e.study_r || "").trim();
  if (e.own_outcome) {
    for (const name of ["outcome", "outcome_quote", "out_quote_source",
                        "outcome_computation", "outcome_computational_quote", "out_quote_computational_source",
                        "outcome_robustness", "outcome_robustness_quote", "out_quote_robust_source"]) {
      out[name] = String(e[name] || "").trim() || null;
    }
  }
  return out;
}

// The originals drafted to go with Mark as Resolved on this entry: only in draft
// mode, with the form switched on and the section on screen. Else [].
function _xoResolveDrafts(recordId) {
  const draft = _adminXoDrafts[recordId];
  const section = $("#xo-admin");
  if (!draft || draft.mode !== "draft" || !draft.on || !draft.entries.length) return [];
  if (!section || section.dataset.recordId !== String(recordId) || section.classList.contains("hidden")) return [];
  return draft.entries;
}

// A refused original (the server's detail names it by index, with the field at
// fault): open the section and that entry, mark the field, show the message in it
// and scroll there. The drafts stay as they were. False when the refusal names none.
function _xoShowError(recordId, detail) {
  const draft = _adminXoDrafts[recordId];
  if (!draft || typeof detail?.index !== "number" || detail.index >= draft.entries.length) return false;
  draft.on = true;
  draft.open = detail.index;
  draft.error = { index: detail.index, field: detail.field || null,
                  message: detail.message || "", conflict: detail.conflict || null };
  const section = $("#xo-admin");
  if (section && section.dataset.recordId === String(recordId)) {
    section.open = true;
    const on = $("#xo-add-on");
    if (on) on.checked = true;
    $("#xo-add-body")?.classList.remove("hidden");
  }
  draft.render?.();
  const entry = $("#xo-add-list .xo-open");
  entry?.scrollIntoView({ block: "center", behavior: "smooth" });
  entry?.querySelector(".xo-invalid")?.focus({ preventScroll: true });
  return true;
}

async function _submitAdminExtraOriginals(parent, draft) {
  const save = $("#xo-add-save");
  if (save) { save.disabled = true; save.textContent = "Adding…"; }
  draft.error = null;
  try {
    const resp = await adminApi(`/entries/${parent.record_id}/extra-originals`, "POST",
                                { originals: draft.entries.map(_xoAdminPayload) });
    const n = (resp.created || []).length;
    delete _adminXoDrafts[parent.record_id];
    delete _adminDetailCache[parent.record_id];
    showToast(`Added ${n} original${n === 1 ? "" : "s"}. ${n === 1 ? "It reaches" : "They reach"} Source Records and FLoRA at the next nightly sync.`);
    await _loadAdminExtraOriginals(parent.record_id, { fresh: true });
  } catch (e) {
    // The server names the entry at fault: open it, mark the field, show why.
    if (save) { save.disabled = false; }
    if (!_xoShowError(parent.record_id, e.detail)) draft.render?.();
    await showAlert(e.message);
  }
}

function renderAdminDetail(data) {
  const rec = data.record;
  _adminShownId = rec.record_id;
  const abstractBanner = data.abstract_only_conflict
    ? `<div class="admin-abstract-banner">
         <strong>Abstract conflict only</strong> — all checks and corrections agree. Only the edited abstract differs between the two validators. The longer edit is pre-filled in the resolution form and will be published when you resolve.
       </div>`
    : "";
  // Row-local data-quality flags from record_checks.py, recorded when the record
  // finished consensus. Advisory: nothing about where the record landed depends on
  // them, so this banner is the only thing telling an admin the record may need
  // excluding. It is rendered first, and in red, for that reason.
  const qualityFlags = Array.isArray(rec.quality_flags) ? rec.quality_flags : [];
  const qualityBanner = qualityFlags.length
    ? `<div class="admin-quality-banner">
         <strong>&#9888; ${qualityFlags.length} data-quality ${qualityFlags.length === 1 ? "problem" : "problems"} found</strong>
         — this record may need to be excluded. These checks did not change where it
         landed; review each one and decide.
         <ul class="aq-list">
           ${qualityFlags.map((f) => `
             <li class="aq-item">
               <span class="aq-label">${escapeHtml(f.label || f.code || "Check failed")}</span>
               ${f.detail ? `<span class="aq-detail">${escapeHtml(f.detail)}</span>` : ""}
             </li>`).join("")}
         </ul>
       </div>`
    : "";
  const overrideBanner = rec.admin_override
    ? `<div class="admin-override-banner">
         <strong>Admin override</strong> — this record was previously rejected by validators but was validated by ${escapeHtml(rec.admin_name || "an admin")}. Validator cards below reflect the original (rejected) submissions.
       </div>`
    : "";
  const duplicateMerge = data.duplicate_merge;
  const duplicateMergeBanner = duplicateMerge
    ? `<div class="admin-override-banner">
         <strong>Merged duplicate</strong> — ${escapeHtml(duplicateMerge.merged_by || "an admin")} merged this
         record into validated record <code>${escapeHtml(duplicateMerge.survivor_record_id)}</code>, which was kept.
         This record is not published. Its extracted data, judgements and the corrections saved at the merge stay here for audit.
       </div>`
    : "";
  const skipHistory = data.skip_history || [];
  const skipSummary = data.skip_summary || {};
  const skipReasonLabels = {
    prefer_another: "Needs more time / another record",
    inaccessible: "Cannot access enough of the paper",
    eligibility_unclear: "Eligibility unclear",
    data_quality: "Data-quality problem",
    interpretation_unclear: "Difficult to interpret",
    other: "Other",
    submission_failed: "Judgement submission failed",
  };
  const skipHistoryCard = skipHistory.length ? (() => {
    const eventCount = Number(skipSummary.event_count ?? skipHistory.length);
    const validatorCount = Number(skipSummary.validator_count || 0);
    const issueCount = Number(skipSummary.issue_validator_count || 0);
    const formatSkipDate = (iso) => {
      if (!iso) return "—";
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) return String(iso);
      return date.toLocaleString("en-GB", {
        day: "numeric", month: "short", year: "numeric",
        hour: "2-digit", minute: "2-digit",
      });
    };
    const triggerBadges = [
      skipSummary.high_frequency
        ? `<span class="skip-trigger-badge">More than 5 validators</span>` : "",
      skipSummary.issue_reports
        ? `<span class="skip-trigger-badge issue">${issueCount} issue reporters</span>` : "",
    ].join("");
    const rows = skipHistory.map((item) => `
      <tr>
        <td class="skip-history-date">${escapeHtml(formatSkipDate(item.skipped_at))}</td>
        <td class="skip-history-validator">${escapeHtml(item.validator_name || `Validator ${item.validator_id}`)}</td>
        <td class="skip-history-reason">${escapeHtml(skipReasonLabels[item.reason_code] || fmtOutcome(item.reason_code))}</td>
        <td class="skip-history-comment">${item.comment
          ? escapeHtml(item.comment)
          : '<span class="skip-history-no-comment">No comment</span>'}</td>
      </tr>`).join("");
    return `<details class="admin-skip-history">
      <summary>
        <span class="skip-history-title">Skip history</span>
        <span class="skip-history-summary">${eventCount} event${eventCount === 1 ? "" : "s"} from ${validatorCount} distinct validator${validatorCount === 1 ? "" : "s"}</span>
        ${triggerBadges ? `<span class="skip-trigger-badges">${triggerBadges}</span>` : ""}
      </summary>
      <div class="skip-history-body">
        <table class="skip-history-table">
          <thead><tr><th>Date</th><th>Validator</th><th>Reason</th><th>Comment</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </details>`;
  })() : "";
  const submissionFailureHistory = data.submission_failure_history || [];
  const submissionFailureCard = submissionFailureHistory.length ? (() => {
    const statusLabels = {
      save_failed: "Awaiting recovery",
      released: "Automatically released",
      slot_closed: "Slot was already closed",
      expired: "Release stamp expired",
      // The ordinary happy ending: the queued judgement was resent and saved,
      // so the release capability was never needed. Previously these rows aged
      // into "Release stamp expired", which reads as lost work.
      saved_after_retry: "Saved on retry",
    };
    const formatDate = (iso) => {
      if (!iso) return "—";
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) return String(iso);
      return date.toLocaleString("en-GB", {
        day: "numeric", month: "short", year: "numeric",
        hour: "2-digit", minute: "2-digit",
      });
    };
    const rows = submissionFailureHistory.map((item) => `
      <tr>
        <td class="skip-history-date">${escapeHtml(formatDate(item.failed_at))}</td>
        <td class="skip-history-validator">${escapeHtml(item.validator_name || `Validator ${item.validator_id}`)}</td>
        <td class="skip-history-reason">${escapeHtml(statusLabels[item.status] || fmtOutcome(item.status))}</td>
        <td class="skip-history-comment">${escapeHtml(item.failure_message || item.failure_code || "Save failed")}</td>
      </tr>`).join("");
    return `<details class="admin-skip-history">
      <summary>
        <span class="skip-history-title">Automatic save recovery</span>
        <span class="skip-history-summary">${submissionFailureHistory.length} server-confirmed failure${submissionFailureHistory.length === 1 ? "" : "s"}; not counted as skips</span>
      </summary>
      <div class="skip-history-body">
        <table class="skip-history-table">
          <thead><tr><th>Failed at</th><th>Validator</th><th>State</th><th>Server message</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </details>`;
  })() : "";
  const v1  = rec.validator_1;
  const v2  = rec.validator_2;
  const llm = rec.llm_validator;

  // Upgrade summaries written before title_* became first-class fields. The
  // legacy corrected_study_* keys always contained title text, never study IDs.
  for (const v of [v1, v2]) {
    if (!v) continue;
    v.corrected_title_r = v.corrected_title_r || v.corrected_study_r || null;
    v.corrected_title_o = v.corrected_title_o || v.corrected_study_o || null;
  }

  const _quoteFlagWho = [v1, v2]
    .filter((v) => v && v.additional_checks && v.additional_checks.quote_not_in_abstract)
    .map((v) => v.validator_name || "a validator");
  const quoteBanner = _quoteFlagWho.length && ["need_review", "consensus_reached"].includes(rec.validation_status)
    ? `<div class="admin-quote-banner">
         <strong>Quote may not be from the abstract</strong> — auto-flagged at submission by ${escapeHtml(_quoteFlagWho.join(" and "))}: the outcome quote wasn't found in the abstract, even with fuzzy matching. Either it's a legitimate full-text quote (set <em>Outcome Quote Source</em> to "Full text") or it was mis-copied — fix the quote before resolving.
       </div>`
    : "";

  const slots = data.queue_slots || [];
  const q1 = slots.find(s => s.validator_slot === "human_1") || {};
  const q2 = slots.find(s => s.validator_slot === "human_2") || {};
  const vstats = data.validator_stats || {};

  const chk = (val) => val === "correct"
    ? `<span class="chk-ok">✓ correct</span>`
    : val === "incorrect"
    ? `<span class="chk-fail">✗ incorrect</span>`
    : val === "uncertain"
    ? `<span class="chk-uncertain" title="The LLM couldn't confidently judge this from the abstract">? uncertain</span>`
    : `<span class="chk-na">—</span>`;

  const tierBadge = (tier) => {
    if (tier >= 2) return `<span class="tier-badge tier-senior">Senior</span>`;
    if (tier >= 1) return `<span class="tier-badge tier-trusted">Trusted</span>`;
    return "";
  };

  const fmtDate = (iso) => {
    if (!iso) return "";
    return new Date(iso).toLocaleDateString("en-GB", {day:"numeric", month:"short", year:"numeric"});
  };

  const doiLink = (doi) => doi
    ? `<a href="https://doi.org/${escapeHtml(doi)}" target="_blank" rel="noopener">${escapeHtml(doi)}</a>`
    : "—";

  // Original DOI, with an OpenAlex fallback ONLY for originals that were ALWAYS
  // DOI-less (raw doi_o blank at import — the extractor's dedicated no-DOI path,
  // where url_o/oa_work_id_o are populated independently of any DOI). When a
  // NON-blank raw doi_o was later cleared here as wrong, url_o/oa_work_id_o are
  // NOT a safe substitute: url_o is mechanically derived from doi_o at import
  // for any record whose CSV didn't supply its own (csv_to_db._url_o, and
  // unconditionally so for every record imported before that fix), and
  // oa_work_id_o gets backfilled via an OpenAlex lookup keyed on doi_o
  // (backfill_oa_work_ids.py) — so a wrong DOI contaminates both fields too.
  // Showing either here would silently relink to the very page the admin just
  // rejected, mislabeled as a verified "no registered DOI" OpenAlex record.
  const origIdLink = (doi) => {
    if (doi) return doiLink(doi);
    if (rec.doi_o) {
      return `<span class="chk-na-note">DOI cleared — no verified link available</span>`;
    }
    const fallback = rec.url_o || (rec.oa_work_id_o ? `https://openalex.org/${rec.oa_work_id_o}` : null);
    return fallback
      ? `<a href="${escapeHtml(fallback)}" target="_blank" rel="noopener">OpenAlex ↗</a> <span class="chk-na-note">no registered DOI</span>`
      : `<span class="chk-na-note">no registered DOI</span>`;
  };

  const humanCard = (label, v, qs = {}) => {
    if (!v) return `<div class="admin-val-card admin-val-empty"><div class="admin-val-label">${label}</div><p>Not yet submitted.</p></div>`;
    // Assignments review the effective record, including earlier decisions.
    // Preserve explicit nulls (e.g. a cleared DOI) and fall back for legacy
    // summaries that predate the server's snapshot of what the validator saw.
    const shown = v.is_assignment && v.shown_record
      ? { ...rec, ...v.shown_record } : rec;
    const baselineLabel = v.is_assignment && v.shown_record ? "Shown" : "Extracted";
    const tier = v.validator_tier ?? 0;
    const isSeniorReject = !!v.senior_reject;
    const queueId  = qs.queue_id  || null;
    const isFlagged  = !!qs.flagged;
    const flagReason = qs.flag_reason || null;
    const isNotVal = v.corrected_type === "not_validation";
    const who = v.validator_name ? escapeHtml(v.validator_name) : "validator";

    // Short inline row for enum-like fields (Type, Outcome). A suggestion names
    // what it replaces ("was failed → suggests successful"), so the row reads as a
    // change rather than two unlabeled values; agreedNote qualifies an agreement.
    const shortRow = (fieldLabel, extracted, checkVal, corrDisplay, agreedNote = "", unsure = false) => {
      const agreed = checkVal === "correct";
      const extrText = escapeHtml(String(extracted || "—"));
      if (checkVal === NO_OUTCOME) return `<div class="chk-row"><span class="chk-label">${fieldLabel}</span><span class="chk-extr-val">${extrText}</span><span class="chk-na-note">not needed: ${who} marked the wrong paper, with no replacement</span></div>`;
      if (agreed) return `<div class="chk-row"><span class="chk-label">${fieldLabel}</span><span class="chk-extr-val">${extrText}</span><span class="chk-ok">✓ ${who} agreed</span>${agreedNote}</div>`;
      // "Can't tell" is stored as incorrect with nothing suggested; it is neither.
      if (unsure && !corrDisplay) return `<div class="chk-row"><span class="chk-label">${fieldLabel}</span><span class="chk-extr-val">${extrText}</span><span class="chk-uncertain">? ${who} couldn't tell</span></div>`;
      const extr = corrDisplay
        ? `<span class="chk-extr-val"><span class="chk-was-tag">was</span> ${extrText}</span>`
        : `<span class="chk-extr-val">${extrText}</span>`;
      const corrPart = corrDisplay
        ? `<span class="chk-correction">${corrDisplay}</span>`
        : (isNotVal ? `<span class="chk-na-note">n/a</span>` : "");
      const failLabel = corrDisplay ? `<span class="chk-fail">✗ ${who} suggests:</span>` : `<span class="chk-fail">✗</span>`;
      return `<div class="chk-row"><span class="chk-label">${fieldLabel}</span>${extr}${failLabel}${corrPart}</div>`;
    };
    // An agreed outcome whose quote the validator replaced, or said was weak. A
    // change of punctuation, case or spacing alone is not an improvement — the
    // same rule the validator screen and the point use (_quoteWords).
    // Judgements record the answer the server gave at submission, against the
    // quote shown then; older ones are compared with the record's quote now.
    const quoteEdited = !!v.corrected_outcome_quote;
    const recorded = v.additional_checks?.outcome_quote_reworded;
    const quoteReworded = quoteEdited && (typeof recorded === "boolean" ? recorded
      : _quoteWords(v.corrected_outcome_quote) !== _quoteWords(shown.outcome_quote));
    const outcomeAgreedNote = quoteReworded
      ? ` <span class="chk-edit-badge">· ✎ improved the quote</span>`
      : quoteEdited
      ? ` <span class="chk-edit-badge">· ✎ touched up the quote's punctuation</span>`
      : v.additional_checks?.outcome_quote_disputed
      ? ` <span class="chk-edit-badge">· questioned the quote</span>`
      : "";
    // What this validator was shown: recorded with the judgement since
    // shown_outcome existed. The record's outcome now may differ — an import can
    // change it, and an assignment shows an earlier decision over it.
    const shownOutcome = v.is_assignment && v.shown_record
      ? shown.outcome : (v.additional_checks?.shown_outcome || shown.outcome);
    // "Can't tell" is the replication outcome's; on a reproduction the flag says
    // one axis was unsure, which the axis rows below show.
    const judgedType = (v.type_check === "incorrect" && v.corrected_type) || shown.type;
    const outcomeUnsure = judgedType === "replication" && !!v.additional_checks?.was_unsure_outcome;

    // Long expandable block row for free-text fields (Original, etc.)
    const longRow = (fieldLabel, extracted, checkVal, corrVal) => {
      const agreed = checkVal === "correct";
      const verdict = agreed
        ? `<span class="chk-ok">✓ ${who} agreed</span>`
        : corrVal
          ? `<span class="chk-fail">✗ ${who} corrected:</span>`
          : `<span class="chk-fail">✗ ${who} flagged</span>`;
      const origBlock = extracted
        ? `<div class="chk-long-group"><span class="chk-long-tag">${baselineLabel}</span><span class="chk-long-val">${escapeHtml(extracted)}</span></div>` : "";
      const corrBlock = !agreed && corrVal
        ? `<div class="chk-long-group chk-long-group-diff"><span class="chk-long-tag">→ Suggests</span><span class="chk-long-val">${escapeHtml(corrVal)}</span></div>`
        : (!agreed && isNotVal ? `<span class="chk-na-note" style="margin-left:0.5rem">n/a (not in FLoRA)</span>` : "");
      return `<div class="chk-row-long"><div class="chk-row-long-head"><span class="chk-label">${fieldLabel}</span>${verdict}</div>${origBlock}${corrBlock}</div>`;
    };

    // Edit-only block row for freeform corrections (Title fix, Quote, Abstract).
    // `note` is markup shown under the correction, such as where a quote is from.
    const editRow = (fieldLabel, origVal, corrVal, collapsible = false, note = "") => {
      if (!corrVal) return "";
      const origBlock = origVal
        ? `<div class="chk-long-group"><span class="chk-long-tag">${baselineLabel}</span><span class="chk-long-val">${escapeHtml(origVal)}</span></div>` : "";
      const corrBlock = `<div class="chk-long-group chk-long-group-diff"><span class="chk-long-tag">→ Suggests</span><span class="chk-long-val">${escapeHtml(corrVal)}</span></div>`;
      if (collapsible) {
        const preview = escapeHtml(String(corrVal).length > 55 ? String(corrVal).substring(0, 55) + "…" : String(corrVal));
        return `<div class="chk-row-long">
          <details class="chk-collapsible">
            <summary class="chk-collapsible-summary">
              <span class="chk-label">${fieldLabel}</span>
              <span class="chk-edit-badge">✎ ${who} edited</span>
              <span class="chk-collapse-preview">${preview}</span>
            </summary>
            ${origBlock}${corrBlock}${note}
          </details>
        </div>`;
      }
      return `<div class="chk-row-long">
        <div class="chk-row-long-head"><span class="chk-label">${fieldLabel}</span><span class="chk-edit-badge">✎ ${who} edited</span></div>
        ${origBlock}${corrBlock}${note}
      </div>`;
    };

    const typeCorr = v.corrected_type ? escapeHtml(v.corrected_type === "not_validation" ? NOT_IN_FLORA_LABEL : v.corrected_type) : null;
    const doiCorrRow = v.corrected_doi_o ? `<div class="chk-row-long">
        <div class="chk-row-long-head"><span class="chk-label">Orig. DOI</span><span class="chk-fail">✗ ${who} corrected:</span></div>
        <div class="chk-long-group"><span class="chk-long-tag">${baselineLabel}</span><span class="chk-long-val">${escapeHtml(shown.doi_o || "—")}</span></div>
        <div class="chk-long-group chk-long-group-diff"><span class="chk-long-tag">→ Suggests</span><span class="chk-long-val">${doiLink(v.corrected_doi_o)}</span></div>
      </div>` : "";
    const repDoiCorrRow = v.corrected_doi_r ? `<div class="chk-row-long">
        <div class="chk-row-long-head"><span class="chk-label">Rep. DOI fix</span><span class="chk-edit-badge">✎ ${who} edited</span></div>
        <div class="chk-long-group"><span class="chk-long-tag">Extracted</span><span class="chk-long-val">${escapeHtml(rec.doi_r || "—")}</span></div>
        <div class="chk-long-group chk-long-group-diff"><span class="chk-long-tag">→ Suggests</span><span class="chk-long-val">${doiLink(v.corrected_doi_r)}</span></div>
      </div>` : "";
    const urlLink = (u) => `<a href="${escapeHtml(u)}" target="_blank" rel="noopener" class="doi-link">${escapeHtml(u.length > 50 ? u.substring(0, 50) + "…" : u)}</a>`;
    const repUrlCorrRow = v.corrected_url_r ? `<div class="chk-row-long">
        <div class="chk-row-long-head"><span class="chk-label">Link fix</span><span class="chk-edit-badge">✎ ${who} edited</span></div>
        <div class="chk-long-group"><span class="chk-long-tag">${baselineLabel}</span><span class="chk-long-val">${shown.url_r ? urlLink(shown.url_r) : "—"}</span></div>
        <div class="chk-long-group chk-long-group-diff"><span class="chk-long-tag">→ Suggests</span><span class="chk-long-val">${urlLink(v.corrected_url_r)}</span></div>
      </div>` : "";
    const pubDoiRow = v.doi_r_published ? `<div class="chk-row-long">
        <div class="chk-row-long-head"><span class="chk-label">Published DOI</span><span class="chk-edit-badge">✎ ${who} added</span></div>
        <div class="chk-long-group chk-long-group-diff"><span class="chk-long-tag">→ Suggests</span><span class="chk-long-val">${doiLink(v.doi_r_published)}</span></div>
      </div>` : "";

    const reproAxisRow = (label, key, extracted, selected, quote, source) => {
      const explicit = v.additional_checks?.reproduction_axis_checks?.[key];
      const unsure = (v.additional_checks?.unsure_reproduction_axes || []).includes(key);
      const action = explicit || (unsure ? "unsure" : selected === extracted ? "correct" : "wrong");
      const verdict = action === "correct"
        ? `<span class="chk-ok">✓ ${who} agreed</span>`
        : action === "unsure"
        ? `<span class="chk-uncertain">? ${who} couldn't tell</span>`
        : `<span class="chk-fail">✕ ${who} corrected</span>`;
      const evidence = quote || source
        ? `<div class="chk-long-group chk-axis-evidence">
             <span class="chk-long-tag">Evidence</span>
             ${quote ? `<span class="chk-long-val">“${escapeHtml(quote)}”</span>` : `<span class="chk-na-note">No quote</span>`}
             ${source ? `<span class="chk-source-chip">${escapeHtml(fmtOutcome(source))}</span>` : ""}
           </div>`
        : `<div class="chk-long-group"><span class="chk-na-note">No axis evidence submitted</span></div>`;
      return `<div class="chk-row-long admin-axis-review">
        <div class="chk-row-long-head"><span class="chk-label">${label}</span>${verdict}</div>
        <div class="chk-long-group"><span class="chk-long-tag">${baselineLabel}</span><span class="chk-long-val">${escapeHtml(fmtOutcome(extracted) || "Not coded")}</span></div>
        <div class="chk-long-group chk-long-group-diff"><span class="chk-long-tag">Submitted</span><span class="chk-long-val">${escapeHtml(fmtOutcome(selected) || "Not coded")}</span></div>
        ${evidence}
      </div>`;
    };
    const reproductionRows = judgedType === "reproduction"
      ? `<div class="admin-axis-pair">
           ${reproAxisRow("Computation", "computation", shown.outcome_computation,
             v.corrected_outcome_computation || (v.outcome_check === "correct" ? shown.outcome_computation : null),
             v.corrected_computational_quote ?? shown.outcome_computational_quote,
             v.corrected_computational_source ?? shown.out_quote_computational_source)}
           ${reproAxisRow("Robustness", "robustness", shown.outcome_robustness,
             v.corrected_outcome_robustness || (v.outcome_check === "correct" ? shown.outcome_robustness : null),
             v.corrected_robustness_quote ?? shown.outcome_robustness_quote,
             v.corrected_robustness_source ?? shown.out_quote_robust_source)}
         </div>`
      : "";

    return `<div class="admin-val-card${isSeniorReject ? " admin-val-senior-reject" : ""}">
      <div class="admin-val-label">
        <span class="admin-val-label-text">
          ${label}${v.validator_name ? ` · <em>${escapeHtml(v.validator_name)}</em>` : ""}
          ${tierBadge(tier)}
          ${isSeniorReject ? `<span class="tier-badge tier-fast-reject">Fast Reject</span>` : ""}
          ${(() => {
            const st = vstats[v.validator_id];
            return st
              ? `<span class="val-name-stats" title="${_trackRecordTitle(st)}">${_trackRecordText(st)}</span>`
              : "";
          })()}
        </span>
        ${queueId ? `<button class="val-flag-btn${isFlagged ? " flagged" : ""}" data-queue-id="${queueId}" title="${isFlagged ? "Unflag judgement" : "Flag judgement as problematic"}">🚩</button>` : ""}
      </div>
      ${isFlagged && flagReason ? `<div class="flag-reason-bar">🚩 Flagged: ${escapeHtml(flagReason)}</div>` : ""}
      <div class="admin-val-meta">${fmtDate(v.validated_at)}${v.points != null ? ` · +${v.points} pts` : ""}${
        v.additional_checks?.paper_review?.outcome_shared ? ` · <span class="pr-flag" title="This outcome answer covered ${Number(v.additional_checks.paper_review.originals) || "several"} originals of the paper">shared outcome check</span>` : ""}</div>
      <div class="admin-val-checks">
        ${shortRow("Type",    shown.type,    v.type_check,    typeCorr)}
        ${longRow("Orig. Title", shown.title_o, v.original_check, v.corrected_title_o || null)}
        ${doiCorrRow}
        ${shortRow("Outcome", fmtOutcome(shownOutcome), v.outcome_check, v.corrected_outcome ? escapeHtml(fmtOutcome(v.corrected_outcome)) : null, outcomeAgreedNote, outcomeUnsure)}
        ${reproductionRows}
        ${editRow("Title fix",  shown.title_r,      v.corrected_title_r)}
        ${repDoiCorrRow}
        ${repUrlCorrRow}
        ${pubDoiRow}
        ${editRow("Quote",      shown.outcome_quote, v.corrected_outcome_quote, true,
                  v.corrected_out_quote_source ? `<span class="hd-axis-source">From ${escapeHtml(_quoteSourceLabel(v.corrected_out_quote_source))}</span>` : "")}
        ${editRow("Abstract",   shown.abstract_r,    v.corrected_abstract,      true)}
        ${v.validator_notes ? `<div class="chk-row-long"><div class="chk-row-long-head"><span class="chk-label">Notes</span></div><p class="chk-notes-text">${escapeHtml(v.validator_notes)}</p></div>` : ""}
      </div>
    </div>`;
  };

  const llmCard = (v) => {
    if (!v) return `<div class="admin-val-card admin-val-empty"><div class="admin-val-label">LLM</div><p>Not run.</p></div>`;
    const ctxLabel = v.context === "tiebreaker"
      ? `<span class="tier-badge tier-tiebreaker">Tiebreaker</span>`
      : v.context === "sanity_check"
      ? `<span class="tier-badge tier-sanity">Sanity Check</span>`
      : "";
    if (v.error) return `<div class="admin-val-card admin-val-error-card">
      <div class="admin-val-label">LLM ${ctxLabel}</div>
      <div class="admin-val-meta">${escapeHtml(v.model || "")} · ${fmtDate(v.validated_at)}</div>
      <div class="admin-val-error">Error: ${escapeHtml(v.error)}</div>
    </div>`;
    return `<div class="admin-val-card">
      <div class="admin-val-label">LLM ${ctxLabel}</div>
      <div class="admin-val-meta">${escapeHtml(v.model || "")} · ${fmtDate(v.validated_at)}${v.vote_score != null ? ` · score ${v.vote_score}` : ""}</div>
      <div class="admin-val-checks">
        <div class="chk-row"><span class="chk-label">Type</span>${chk(v.type_check)}${v.corrected_type ? `<span class="chk-correction">→ ${escapeHtml(v.corrected_type === "not_validation" ? NOT_IN_FLORA_LABEL : v.corrected_type)}</span>` : ""}</div>
        <div class="chk-row"><span class="chk-label">Original</span>${chk(v.original_check)}${v.corrected_doi_o ? `<span class="chk-correction">→ ${doiLink(v.corrected_doi_o)}</span>` : ""}</div>
        <div class="chk-row"><span class="chk-label">Outcome</span>${chk(v.outcome_check)}${v.corrected_outcome ? `<span class="chk-correction">→ ${escapeHtml(v.corrected_outcome)}</span>` : ""}</div>
      </div>
      ${v.notes ? `<div class="admin-val-reasoning"><strong>Reasoning:</strong> ${escapeHtml(v.notes)}</div>` : ""}
    </div>`;
  };

  const finalPreview = () => {
    // Uses outer final* variables computed above

    const suggestedSource = suggestQuoteSource(finalQuote, finalAbstractR);
    const sourceText = finalSource ? escapeHtml(_quoteSourceLabel(finalSource))
      : suggestedSource ? `<em>${_quoteSourceLabel(suggestedSource)} (suggested)</em>`
      : "<em>not set</em>";

    const changes = [
      finalStudyR    && finalStudyR    !== rec.title_r        ? ["Replication title", rec.title_r,        finalStudyR]    : null,
      finalDoiR      && finalDoiR      !== rec.doi_r          ? ["Replication DOI",   rec.doi_r,          finalDoiR]      : null,
      finalUrlR      && finalUrlR      !== rec.url_r          ? ["Replication URL",   rec.url_r,          finalUrlR]      : null,
      finalStudyO    && finalStudyO    !== rec.title_o        ? ["Original title",    rec.title_o,        finalStudyO]    : null,
      finalDoiO      !== rec.doi_o                            ? ["Original DOI",      rec.doi_o,          finalDoiO]      : null,
      finalType      && finalType      !== rec.type           ? ["Type",              rec.type,           finalType]      : null,
      finalOutcome   && finalOutcome   !== rec.outcome        ? ["Outcome",           fmtOutcome(rec.outcome), fmtOutcome(finalOutcome)] : null,
      finalQuote     && finalQuote     !== rec.outcome_quote  && finalType !== "reproduction"
                                                              ? ["Quote",             rec.outcome_quote,  finalQuote]     : null,
      finalAbstractR && finalAbstractR !== rec.abstract_r     ? ["Abstract",          rec.abstract_r,     finalAbstractR] : null,
      finalPubDoiR   && finalPubDoiR   !== storedPubDoi       ? ["Published DOI",     storedPubDoi,       finalPubDoiR]   : null,
    ].filter(Boolean);

    const changesSection = changes.length > 0 ? `
      <details class="fp-changes">
        <summary class="fp-changes-summary">show changes (${changes.length} field${changes.length !== 1 ? "s" : ""} edited)</summary>
        <table class="fp-changes-table">
          <thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead>
          <tbody>${changes.map(([field, before, after]) => `
            <tr>
              <td class="fp-ch-field">${field}</td>
              <td class="fp-ch-before">${escapeHtml((before || "—").substring(0, 80))}</td>
              <td class="fp-ch-after">${escapeHtml((after  || "—").substring(0, 80))}</td>
            </tr>`).join("")}
          </tbody>
        </table>
      </details>` : `<p class="fp-no-changes">${data.original_removal ? "No field corrections." : "No field corrections — raw values will be published as-is."}</p>`;

    return `<div class="final-preview-card">
      <div class="final-preview-header">
        <span class="fp-title">Final Preview</span>
        <span class="fp-subtitle">${data.original_removal ? "what would be published if you resolve it; nothing is otherwise" : "what gets published to FLoRA if approved"}</span>
      </div>
      <div class="fp-fields">
        <div class="fp-row"><span class="fp-label">Replication</span><span class="fp-value">${escapeHtml(finalStudyR || "—")}</span></div>
        ${rec.study_r ? `<div class="fp-row"><span class="fp-label">Replication study number(s)</span><span class="fp-value">${escapeHtml(rec.study_r)}</span></div>` : ""}
        <div class="fp-row"><span class="fp-label">DOI</span><span class="fp-value">${doiLink(finalDoiR)} · ${fmtYear(rec.year_r)}</span></div>
        ${finalUrlR ? `<div class="fp-row"><span class="fp-label">URL</span><span class="fp-value"><a href="${escapeHtml(finalUrlR)}" target="_blank" rel="noopener" class="doi-link">${escapeHtml(finalUrlR.length > 50 ? finalUrlR.substring(0, 50) + "…" : finalUrlR)}</a></span></div>` : ""}
        ${finalPubDoiR ? `<div class="fp-row"><span class="fp-label">Published DOI</span><span class="fp-value">${doiLink(finalPubDoiR)}</span></div>` : ""}
        ${finalAltIds ? `<div class="fp-row"><span class="fp-label">Alt. identifiers</span><span class="fp-value">${escapeHtml(finalAltIds)}</span></div>` : ""}
        <div class="fp-row fp-divider"></div>
        <div class="fp-row"><span class="fp-label">Original</span><span class="fp-value">${escapeHtml(finalStudyO || "—")}</span></div>
        ${rec.study_o ? `<div class="fp-row"><span class="fp-label">Original study number(s)</span><span class="fp-value">${escapeHtml(rec.study_o)}</span></div>` : ""}
        <div class="fp-row"><span class="fp-label">DOI</span><span class="fp-value">${origIdLink(finalDoiO)}</span></div>
        <div class="fp-row fp-divider"></div>
        <div class="fp-row"><span class="fp-label">Type</span><span class="fp-value">${escapeHtml(finalType || "—")}</span></div>
        <div class="fp-row"><span class="fp-label">Outcome</span><span class="fp-value">${escapeHtml(fmtOutcome(finalOutcome) || "—")}</span></div>
        ${finalType === "reproduction" ? `
          <div class="fp-row"><span class="fp-label">Computation</span><span class="fp-value">${escapeHtml(fmtOutcome(finalComputation) || "Not coded")}</span></div>
          <div class="fp-row"><span class="fp-label">Robustness</span><span class="fp-value">${escapeHtml(fmtOutcome(finalRobustness) || "Not coded")}</span></div>` : ""}
        ${finalQuote && finalType !== "reproduction" ? `<div class="fp-row fp-quote-row"><span class="fp-label">Quote</span><span class="fp-value fp-quote">"${escapeHtml(finalQuote)}"</span></div>` : ""}
        ${finalQuote && finalType !== "reproduction" ? `<div class="fp-row"><span class="fp-label">Quote source</span><span class="fp-value">${sourceText}${rec.out_quote_source_by ? ` <span class="fp-src-by">· set by ${escapeHtml(rec.out_quote_source_by)}</span>` : ""}</span></div>` : ""}
      </div>
      ${finalAbstractR ? `<details class="fp-abstract"><summary>Abstract${finalAbstractR !== rec.abstract_r ? " (edited)" : ""}</summary><p class="fp-abstract-text">${escapeHtml(finalAbstractR)}</p></details>` : ""}
      ${changesSection}
    </div>`;
  };

  // Validators' abstract edits never reach final_abstract_r when the record lands
  // in review (consensus writes no finals on need_review), so surface them here:
  // longest edit wins when the two differ (mirrors _resolve_final), either one
  // when they're identical. Both the Final Preview and the resolution form show
  // this same proposed value; data-orig keeps the STORED abstract so resolving
  // detects the proposal as a change and publishes it.
  const _abstractEdits = [v1, v2]
    .map((v) => ((v && v.corrected_abstract) || "").trim())
    .filter(Boolean);
  const proposedAbstractR = _abstractEdits.length
    ? _abstractEdits.reduce((a, b) => (b.length > a.length ? b : a))
    : null;

  // Corrections BOTH validators agreed on: a need_review record has no stored
  // finals, so without this the form would pre-fill raw extracted values and an
  // agreed correction could be silently dropped on resolve. Mirror the abstract
  // treatment: show the agreed value, keep data-orig-* on the STORED value so
  // resolving detects it as a change and saves it.
  const _agreed = (key) => {
    const a = (v1 && v1[key]) || null;
    const b = (v2 && v2[key]) || null;
    return a && b && a === b ? a : null;
  };
  const _agreedType = (() => { const t = _agreed("corrected_type"); return t === "not_validation" ? null : t; })();
  // Quote edits mirror consensus _resolve_final: the longest edit wins, and the source
  // that validator gave it comes with it. A shorter edit's source is never borrowed.
  const _quoteEdits = [v1, v2]
    .map((v) => ({ quote: ((v && v.corrected_outcome_quote) || "").trim(), source: (v && v.corrected_out_quote_source) || null }))
    .filter((e) => e.quote);
  const _proposedEdit = _quoteEdits.length ? _quoteEdits.reduce((a, b) => (b.quote.length > a.quote.length ? b : a)) : null;
  const proposedQuote = _proposedEdit ? _proposedEdit.quote : null;
  // Offered only while the form proposes that validator's quote: a stored final quote
  // keeps its stored source. Resolving saves it as the admin's pick, as with the quote.
  const proposedSource = rec.final_outcome_quote == null && _proposedEdit ? _proposedEdit.source : null;

  // Final values for the unified edit form: stored final → validators' agreed
  // correction → raw extracted. stored* is what the DB holds (change-detection base).
  const storedStudyR   = rec.final_title_r       || rec.title_r;
  const storedStudyO   = rec.final_title_o       || rec.title_o;
  // final_doi_o has a legitimate blank state — a deliberately-cleared "" (books,
  // chapters, pre-DOI originals, or an admin correcting a wrong DOI-less-original
  // match) must not fall through to the raw doi_o like the truthy-`||` fields
  // below do; only a genuine null ("never resolved") should fall through.
  const storedDoiO     = rec.final_doi_o != null ? rec.final_doi_o : rec.doi_o;
  const storedType     = rec.final_type          || rec.type;
  const storedOutcome  = rec.final_outcome       || rec.outcome;
  const storedUrlR     = rec.final_url_r         || rec.url_r;
  // A quote an admin removed is '' and stays removed; only null falls through.
  const storedQuote    = rec.final_outcome_quote != null ? rec.final_outcome_quote : rec.outcome_quote;
  const finalStudyR    = rec.final_title_r       || _agreed("corrected_title_r") || rec.title_r;
  const finalDoiR      = rec.final_doi_r         || rec.doi_r;
  const finalStudyO    = rec.final_title_o       || _agreed("corrected_title_o") || rec.title_o;
  const finalDoiO      = rec.final_doi_o != null ? rec.final_doi_o : (_agreed("corrected_doi_o") || rec.doi_o);
  const finalType      = rec.final_type          || _agreedType                  || rec.type;
  const finalOutcome   = rec.final_outcome       || _agreed("corrected_outcome") || rec.outcome;
  const finalQuote     = rec.final_outcome_quote != null ? rec.final_outcome_quote
                       : proposedQuote || rec.outcome_quote;
  const storedAbstractR = rec.final_abstract_r   || rec.abstract_r;
  const finalAbstractR = rec.final_abstract_r    || proposedAbstractR || rec.abstract_r;
  const finalUrlR      = rec.final_url_r         || _agreed("corrected_url_r")   || rec.url_r;
  const finalSource    = rec.final_out_quote_source || rec.out_quote_source || "";
  // Published DOI: net-new data — surface a validator's suggestion the same way
  // as the proposed abstract (pre-filled, saved on resolve). First non-empty wins.
  const proposedPubDoi = ((v1 && v1.doi_r_published) || (v2 && v2.doi_r_published) || "").trim();
  const storedPubDoi   = rec.doi_r_published || "";
  const finalPubDoiR   = storedPubDoi || proposedPubDoi;
  const finalAltIds    = rec.alt_identifier_r || "";

  // Any pre-filled proposal not yet stored? Drives the hint above the form.
  let hasProposals =
    finalStudyR !== storedStudyR || finalStudyO !== storedStudyO ||
    finalDoiO !== storedDoiO || finalType !== storedType ||
    finalOutcome !== storedOutcome || finalUrlR !== storedUrlR ||
    // A reproduction's separate quote is hidden and never sent, so it proposes nothing.
    (finalType !== "reproduction" && (finalQuote || "") !== (storedQuote || "")) ||
    finalAbstractR !== storedAbstractR || finalPubDoiR !== storedPubDoi;


  const outcomeOpts = _outcomeOptionsFor(finalType, finalOutcome);

  // Reproduction axes: stored final -> validators' agreed correction -> extractor.
  // Evidence stays paired with the validator quote it describes. A validator who
  // named no source left the suggestion, so that is proposed for their quote, against
  // the abstract this form shows, as consensus detects it.
  const _axisEvidence = (quoteKey, sourceKey, fallbackQuote, fallbackSource) => {
    const candidates = [v1, v2]
      .filter(Boolean)
      .map((v) => {
        const quote = (v[quoteKey] || "").trim();
        return { quote, source: v[sourceKey] || suggestQuoteSource(quote, finalAbstractR) || "" };
      })
      .filter((item) => item.quote);
    if (!candidates.length) return { quote: fallbackQuote, source: fallbackSource };
    return candidates.reduce((a, b) => (b.quote.length > a.quote.length ? b : a));
  };
  const finalComputation = rec.final_outcome_computation
    ?? _agreed("corrected_outcome_computation")
    ?? rec.outcome_computation;
  const finalRobustness = rec.final_outcome_robustness
    ?? _agreed("corrected_outcome_robustness")
    ?? rec.outcome_robustness;
  const computationEvidence = _axisEvidence(
    "corrected_computational_quote", "corrected_computational_source",
    rec.outcome_computational_quote, rec.out_quote_computational_source);
  const robustnessEvidence = _axisEvidence(
    "corrected_robustness_quote", "corrected_robustness_source",
    rec.outcome_robustness_quote, rec.out_quote_robust_source);
  const finalComputationQuote  = rec.final_computational_quote  ?? computationEvidence.quote;
  const finalComputationSource = rec.final_computational_source ?? computationEvidence.source;
  const finalRobustnessQuote   = rec.final_robustness_quote     ?? robustnessEvidence.quote;
  const finalRobustnessSource  = rec.final_robustness_source    ?? robustnessEvidence.source;
  hasProposals = hasProposals ||
    finalComputation !== (rec.final_outcome_computation ?? rec.outcome_computation) ||
    finalRobustness !== (rec.final_outcome_robustness ?? rec.outcome_robustness);
  const typeOpts = ["replication","reproduction"]
    .map((t) => `<option value="${t}" ${finalType === t ? "selected" : ""}>${t}</option>`).join("");

  const hasNotValidation =
    (v1 && v1.corrected_type === "not_validation") ||
    (v2 && v2.corrected_type === "not_validation");
  const notValWho = [v1 && v1.corrected_type === "not_validation" ? v1.validator_name || "Validator 1" : "",
                     v2 && v2.corrected_type === "not_validation" ? v2.validator_name || "Validator 2" : ""]
    .filter(Boolean).join(" and ");

  $("#admin-detail-title").textContent = (rec.title_r || rec.doi_r || "Entry Review").substring(0, 80);
  // Validated without an admin: say so first, and offer the way back to review.
  const autoValidated = rec.validation_status === "validated" && !rec.admin_checked;
  const autoWho = [rec.validator_1?.validator_name, rec.validator_2?.validator_name]
    .filter(Boolean).map(escapeHtml).join(" and ") || "the two validators";
  const autoBanner = autoValidated
    ? `<div class="admin-auto-banner">
         <div><strong>Auto-validated</strong>${rec.auto_validated_at ? ` on ${escapeHtml(fmtDate(rec.auto_validated_at))}` : ""}
         — no admin reviewed this entry. ${rec.auto_validated_rule
           ? `${autoWho} agreed, the AI check agreed, and ${escapeHtml(_autoRuleLabel(rec.auto_validated_rule))} took part.`
           : "It was validated automatically before the current rules, without the AI check."}</div>
         <button id="admin-send-back-btn" class="btn-outline" data-id="${rec.record_id}">↩ Send back for review</button>
       </div>`
    : "";
  // The self-approval rule: an admin who validated this entry decides it only when
  // the other validator agreed with them. The server enforces it; this explains it.
  const selfApproval = data.self_approval || {};
  const selfBanner = selfApproval.mine
    ? (selfApproval.allowed
        ? `<div class="admin-self-banner admin-self-ok"><strong>You validated this entry.</strong>
             The other validator agreed with you, so you may decide it.</div>`
        : `<div class="admin-self-banner"><strong>${escapeHtml(selfApproval.reason ||
             "You validated this entry, so another admin needs to decide it.")}</strong></div>`)
    : "";
  const DECISION_LABELS = {
    approved: "Approved", resolved: "Resolved", rejected: "Rejected — not in FLoRA",
    merged: "Merged into another entry", flagged_for_review: "Flagged for review",
    sent_back: "Sent back for review (was auto-validated)",
    original_removed: "Removed — wrong original",
    withdrawn: "Withdrawn before validation",
    reopened_by_import: "Re-opened — the extractor replaced the removed original",
    extra_original_added: "Another original added",
    extra_original_removed: "Other original removed",
    extra_originals_moved: "Other originals moved here",
    inherited_update: "Updated from its entry",
    own_outcome_set: "Given its own outcome",
    rejected_with_parent: "Excluded with its entry",
    suggestion_dismissed: "Suggested original dismissed",
  };
  const decisions = Array.isArray(data.decisions) ? data.decisions : [];
  const decisionsCard = decisions.length
    ? `<details class="admin-decisions">
         <summary>Admin decisions (${decisions.length})</summary>
         <ul>${decisions.map((d) => {
           const changed = Object.keys(d.changes || {})
             .map((f) => f.replace(/^final_/, "").replace(/_/g, " "));
           const scope = d.action === "withdrawn" && WITHDRAW_SCOPE_LABELS[d.detail?.scope];
           return `<li><strong>${escapeHtml(DECISION_LABELS[d.action] || d.action)}${scope ? ` (${escapeHtml(scope)})` : ""}</strong>
             by ${escapeHtml(d.admin_handle || "an admin")} · ${escapeHtml(fmtDate(d.decided_at))}
             ${changed.length ? `<span class="chk-na-note">changed ${escapeHtml(changed.join(", "))}</span>` : ""}</li>`;
         }).join("")}</ul>
       </details>`
    : "";

  $("#admin-detail-body").innerHTML = `
    ${_adminChildBanner(rec)}
    ${autoBanner}
    ${selfBanner}
    ${qualityBanner}
    ${_adminRemovalBanner(data)}
    ${abstractBanner}
    ${quoteBanner}
    ${duplicateMergeBanner}
    ${overrideBanner}
    ${skipHistoryCard}
    ${submissionFailureCard}
    ${decisionsCard}
    <div class="admin-detail-cols">
      <!-- Left: final preview + validator cards -->
      <div class="admin-detail-pair">
        ${finalPreview()}

        ${(() => {
          const lines = buildConsensusSummary(v1, v2, llm);
          return lines.length ? `<div class="consensus-summary">
            <div class="cs-title">Where validators landed</div>
            <ul class="cs-list">${lines.map(l => `<li>${escapeHtml(l)}</li>`).join("")}</ul>
          </div>` : "";
        })()}

        <div class="admin-val-cards">
          ${humanCard("Validator 1", v1, q1)}
          ${humanCard("Validator 2", v2, q2)}
          ${llmCard(llm)}
        </div>
      </div>

      <!-- Right: admin resolution form -->
      <div class="admin-resolve-form">
        <div class="admin-notes-box">
          <div class="admin-notes-header">
            <span class="admin-notes-title">Admin Notes</span>
            ${rec.note_saved_by ? `<span class="admin-notes-meta">Last saved by <strong>${escapeHtml(rec.note_saved_by)}</strong> · ${fmtDate(rec.note_saved_at)}</span>` : `<span class="admin-notes-meta">No notes yet</span>`}
          </div>
          <textarea id="admin-note-text" class="admin-textarea admin-notes-textarea" placeholder="Add a note for other admins — e.g. DOI doesn't resolve, waiting on a decision…">${escapeHtml(rec.admin_notes || "")}</textarea>
          <button id="admin-save-note-btn" class="btn-save-note">Save Note</button>
        </div>

        <h3>Admin Resolution</h3>

        ${duplicateMerge ? `
        <div class="admin-merged-note">
          <p class="not-val-who">This record was <strong>merged</strong> into validated record
            <code>${escapeHtml(duplicateMerge.survivor_record_id)}</code>. Nothing is left to resolve here.</p>
          <div class="not-val-buttons">
            <button id="admin-open-survivor-btn" class="btn-outline" data-id="${escapeHtml(duplicateMerge.survivor_record_id)}">Open the kept record</button>
            <button id="admin-skip-btn" class="ghost-btn">Skip →</button>
          </div>
        </div>
        ` : rec.validation_status === "rejected" ? `
        <div class="not-val-decision">
          ${(data.decisions || []).at(-1)?.action === "original_removed"
            ? `<p class="not-val-who">⚠ This original was <strong>removed</strong>: both validators marked it as the wrong paper, so it is not in FLoRA. The paper's other originals are separate entries.</p>`
            : (data.decisions || []).at(-1)?.action === "withdrawn"
            ? `<p class="not-val-who">⚠ This entry was <strong>withdrawn</strong> before validation${
                WITHDRAW_SCOPE_LABELS[(data.decisions || []).at(-1)?.detail?.scope]
                  ? ` (${escapeHtml(WITHDRAW_SCOPE_LABELS[(data.decisions || []).at(-1).detail.scope])})` : ""}, so validators are no longer given it and it is not in FLoRA.${
                (data.decisions || []).at(-1)?.detail?.scope === "wrong_original"
                  ? " It comes back for validation if the extractor pairs it with a different original." : ""} The reason is in the admin note.</p>`
            : `<p class="not-val-who">⚠ This record was <strong>rejected</strong>${notValWho ? ` by <strong>${notValWho}</strong>` : ""}: it does not meet FLoRA inclusion criteria, so it is not in FLoRA. Validation happens once — it won't be sent back for re-validation.</p>`}
          <p class="not-val-hint">If it is a reproduction, open it as one and code the two axes. To change anything else, review and edit the fields.</p>
          <div class="not-val-buttons">
            <button id="notval-is-repro-btn" class="btn-outline" data-type="reproduction">↻ Is a reproduction</button>
            <button id="confirm-is-rep-btn" class="btn-outline">Review / edit fields</button>
            <button id="admin-skip-notval-btn" class="ghost-btn">Skip →</button>
          </div>
        </div>
        ` : ""}

        ${duplicateMerge ? "" : `<div id="ar-normal-form" class="${rec.validation_status === "rejected" ? "hidden" : ""}"
             data-orig-study-r="${escapeHtml(storedStudyR || "")}"
             data-orig-doi-r="${escapeHtml(finalDoiR || "")}"
             data-orig-study-o="${escapeHtml(storedStudyO || "")}"
             data-orig-doi-o="${escapeHtml(storedDoiO || "")}"
          data-orig-type="${escapeHtml(storedType || "")}"
          data-orig-outcome="${escapeHtml(storedOutcome || "")}"
          data-orig-outcome-computation="${escapeHtml(finalComputation || "")}"
          data-orig-outcome-robustness="${escapeHtml(finalRobustness || "")}"
             data-orig-abstract-r="${escapeHtml(storedAbstractR || "")}"
             data-orig-quote="${escapeHtml(storedQuote || "")}"
             data-orig-url-r="${escapeHtml(storedUrlR || "")}"
             data-orig-doi-r-published="${escapeHtml(storedPubDoi)}"
             data-orig-alt-identifier-r="${escapeHtml(finalAltIds)}">
          ${hasNotValidation
            ? `<p class="admin-resolve-hint">Fill in the correct values — this will override the "does not meet FLoRA inclusion criteria" call.</p>`
            : hasProposals
            ? `<p class="admin-resolve-hint">Validators' corrections are <strong>pre-filled below</strong>; review them before resolving.</p>`
            : `<p class="admin-resolve-hint">Edit the final values, then mark as resolved.</p>`}

          <label class="admin-form-label">Replication Title</label>
          <input id="ar-study-r" class="admin-input" value="${escapeHtml(finalStudyR || "")}">

          <label class="admin-form-label">Replication DOI</label>
          <input id="ar-doi-r" class="admin-input" value="${escapeHtml(finalDoiR || "")}">

          <label class="admin-form-label">Replication URL</label>
          <input id="ar-url-r" class="admin-input" value="${escapeHtml(finalUrlR || "")}" placeholder="https://…">

          <label class="admin-form-label">Published DOI${finalPubDoiR && finalPubDoiR !== storedPubDoi ? `<span class="admin-label-note">✎ pre-filled with validator's suggestion — saved on resolve</span>` : ""}</label>
          <input id="ar-doi-r-published" class="admin-input" value="${escapeHtml(finalPubDoiR)}" placeholder="If the replication is a preprint: DOI of the published article">

          <label class="admin-form-label">Alternative Identifiers</label>
          <input id="ar-alt-identifier-r" class="admin-input" value="${escapeHtml(finalAltIds)}" placeholder="Comma separated — another DOI, a different version, a meta paper">

          <label class="admin-form-label">Original Title</label>
          <input id="ar-study-o" class="admin-input" value="${escapeHtml(finalStudyO || "")}">

          <label class="admin-form-label">Original DOI</label>
          <input id="ar-doi-o" class="admin-input" value="${escapeHtml(finalDoiO || "")}" placeholder="Leave blank if the original has no registered DOI (book, chapter, pre-DOI paper)">

          <label class="admin-form-label">Type</label>
          <select id="ar-type-sel" class="admin-select">${typeOpts}</select>

          <!-- A replication's one outcome. A reproduction is coded on the two axes below
               and resolving never sends this for one, so it is not shown. -->
          <label id="ar-outcome-label" class="admin-form-label${finalType === "reproduction" ? " hidden" : ""}" for="ar-outcome-sel">Outcome</label>
          <select id="ar-outcome-sel" class="admin-select${finalType === "reproduction" ? " hidden" : ""}">${outcomeOpts}</select>

          <!-- A replication's quote and source. A reproduction has none of its own: its
               evidence is the quote and source on each axis below, so these are hidden
               and resolving sends nothing for them. -->
          <div id="ar-quote-fields" class="${finalType === "reproduction" ? "hidden" : ""}">
            <label class="admin-form-label" for="ar-quote">Outcome Quote</label>
            <textarea id="ar-quote" class="admin-textarea" placeholder="Outcome quote…">${escapeHtml(finalQuote || "")}</textarea>

            <label class="admin-form-label" for="ar-quote-source">Outcome Quote Source</label>
            <!-- A validator's source for the proposed quote starts as chosen, so it is sent. -->
            <select id="ar-quote-source" class="admin-select" data-stored="${escapeHtml(finalSource)}"${
              proposedSource && proposedSource !== finalSource ? ` data-chosen="1"` : ""} aria-describedby="ar-quote-source-hint">${
              proposedSource && proposedSource !== finalSource ? `<option value="${escapeHtml(proposedSource)}" selected></option>` : ""}</select>
            <p id="ar-quote-source-hint" class="admin-source-hint hidden"></p>
          </div>

          <!-- Two independently coded axes, each with its own evidence. A reproduction
               can fail computationally and still find the conclusion robust, so these
               are edited separately rather than as one compound verdict. -->
          <div id="ar-repro-axes" class="admin-repro-axes${finalType === "reproduction" ? "" : " hidden"}">
            <label class="admin-form-label">Computational reproduction</label>
            <select id="ar-outcome-computation" class="admin-select">${
              _axisOptions(_REPRO_COMPUTATION, finalComputation)}</select>
            <textarea id="ar-computational-quote" class="admin-textarea" placeholder="Quote supporting the computational verdict…">${escapeHtml(finalComputationQuote || "")}</textarea>
            <select id="ar-computational-source" class="admin-select">${
              _axisSourceOptions(finalComputationSource)}</select>

            <label class="admin-form-label">Robustness</label>
            <select id="ar-outcome-robustness" class="admin-select">${
              _axisOptions(_REPRO_ROBUSTNESS, finalRobustness)}</select>
            <textarea id="ar-robustness-quote" class="admin-textarea" placeholder="Quote supporting the robustness verdict…">${escapeHtml(finalRobustnessQuote || "")}</textarea>
            <select id="ar-robustness-source" class="admin-select">${
              _axisSourceOptions(finalRobustnessSource)}</select>
          </div>

          <label class="admin-form-label">Abstract${finalAbstractR !== storedAbstractR ? `<span class="admin-label-note">✎ pre-filled with validator's edit — saved on resolve</span>` : ""}</label>
          <textarea id="ar-abstract-r" class="admin-textarea" style="min-height:120px" placeholder="Abstract…">${escapeHtml(finalAbstractR || "")}</textarea>

          <div class="admin-resolve-actions">
            <button id="admin-resolve-btn" class="btn-primary" data-id="${rec.record_id}">Mark as Resolved →</button>
            ${["consensus_reached","need_review"].includes(rec.validation_status) ? `<button id="admin-flag-review-btn" class="btn-outline" data-id="${rec.record_id}">⚑ Flag for Review</button>` : ""}
            <button id="admin-skip-btn" class="ghost-btn">Skip →</button>
            <button id="admin-detail-cancel" class="ghost-btn">Cancel</button>
          </div>
          <div class="admin-reject-action">
            <p class="admin-reject-heading">Other decisions</p>
            <div class="admin-reject-choice">
              <button id="admin-other-type-btn" class="btn-outline"
                      data-type="${finalType === "reproduction" ? "replication" : "reproduction"}">↻ Is a ${finalType === "reproduction" ? "replication" : "reproduction"}</button>
              <span class="admin-reject-note">the other FLoRA type — switches Type and opens its fields</span>
            </div>
            <div class="admin-reject-choice">
              <button id="admin-reject-btn" class="btn-reject-outline">✗ Reject — does not meet FLoRA inclusion criteria</button>
              <span class="admin-reject-note">left out of FLoRA, whatever the paper calls itself</span>
            </div>
            ${["unvalidated", "validation_inprogress"].includes(rec.validation_status) ? `
            <div class="admin-reject-choice">
              <button id="admin-withdraw-btn" class="btn-reject-outline"${selfApproval.allowed === false ? " disabled" : ""}>⊘ Withdraw from validation</button>
              <span class="admin-reject-note">${selfApproval.allowed === false
                ? escapeHtml(selfApproval.reason || "")
                : "stop giving it to validators, e.g. it pairs the replication with the wrong original"}</span>
            </div>` : ""}
          </div>
        </div>`}
      </div>
    </div>
    ${_adminPaperOriginals(data)}
    ${_adminExtraOriginalsShell(rec, data)}
  `;
  _wireAdminExtraOriginals(rec, data);
  _wireAdminPaperReview(rec, data);
  _wireAdminQuoteSource(rec.record_id);

  // "Is a reproduction" / "Is a replication": the other FLoRA type is a
  // correction of the type, not a rejection. Open the edit panel (hidden behind
  // the notice on a rejected record), switch Type through its own change handler
  // so the outcome options and axis fields follow, and put the admin where the
  // new type needs input. "Mark as Resolved" then saves it as usual.
  const openAsType = (type) => {
    $(".not-val-decision")?.classList.add("hidden");
    $("#ar-normal-form")?.classList.remove("hidden");
    const sel = $("#ar-type-sel");
    if (sel && sel.value !== type) {
      sel.value = type;
      sel.dispatchEvent(new Event("change"));
    }
    const target = type === "reproduction" ? $("#ar-outcome-computation") : $("#ar-outcome-sel");
    target?.scrollIntoView({ block: "center", behavior: "smooth" });
    target?.focus({ preventScroll: true });
  };
  if (rec.validation_status === "rejected") {
    // Rejected records show a heads-up; "Review / edit fields" reveals the form.
    $("#confirm-is-rep-btn")?.addEventListener("click", () => {
      $(".not-val-decision")?.classList.add("hidden");
      $("#ar-normal-form").classList.remove("hidden");
    });
    $("#notval-is-repro-btn")?.addEventListener("click", () => openAsType("reproduction"));
    $("#admin-skip-notval-btn")?.addEventListener("click", () => advanceToNextAdminEntry());
  }
  $("#admin-other-type-btn")?.addEventListener("click", (e) => openAsType(e.currentTarget.dataset.type));
  // A merged record: the resolve form is not drawn, as the server refuses every save
  // from it (record_already_merged). The kept record need not be on the current list.
  $("#admin-open-survivor-btn")?.addEventListener("click", (e) => openAdminDetail(e.currentTarget.dataset.id));
  $("#admin-save-note-btn")?.addEventListener("click", async () => {
    const btn = $("#admin-save-note-btn");
    const note = $("#admin-note-text").value.trim();
    btn.disabled = true;
    btn.textContent = "Saving…";
    try {
      await adminApi(`/entries/${rec.record_id}/note`, "POST", { note: note || null });
      // The saved note is what a later draft is compared with; the cached entry shows
      // it, and who saved it when, if the detail is reopened.
      Object.assign(rec, { admin_notes: note || null, note_saved_by: _adminHandle || "admin",
                           note_saved_at: new Date().toISOString() });
      btn.textContent = "Saved ✓";
      const meta = btn.closest(".admin-notes-box").querySelector(".admin-notes-meta");
      if (meta) meta.innerHTML = `Last saved by <strong>${escapeHtml(_adminHandle || "admin")}</strong> · just now`;
      setTimeout(() => { btn.textContent = "Save Note"; btn.disabled = false; }, 2500);
    } catch (e) {
      btn.disabled = false;
      btn.textContent = "Save Note";
      await showAlert("Error: " + e.message);
    }
  });
  // Switch the outcome options to match the chosen type (reproduction has its own scheme)
  $("#ar-type-sel")?.addEventListener("change", (ev) => {
    const sel = $("#ar-outcome-sel");
    if (sel) sel.innerHTML = _outcomeOptionsFor(ev.target.value, "");
    const repro = ev.target.value === "reproduction";
    $("#ar-repro-axes")?.classList.toggle("hidden", !repro);
    for (const id of ["#ar-outcome-label", "#ar-outcome-sel", "#ar-quote-fields"]) $(id)?.classList.toggle("hidden", repro);
    // The other-type button always offers the type the form is not set to.
    const other = $("#admin-other-type-btn");
    if (other) {
      other.dataset.type = ev.target.value === "reproduction" ? "replication" : "reproduction";
      other.textContent = `↻ Is a ${other.dataset.type}`;
    }
  });
  $("#admin-resolve-btn")?.addEventListener("click", () => submitAdminResolve(rec.record_id));
  $("#admin-reject-btn")?.addEventListener("click", async () => {
    const btn = $("#admin-reject-btn");
    // Rejecting is final for this record, and both types belong in FLoRA: say
    // which it is before doing it, naming the other-type button as it reads now.
    const other = $("#admin-other-type-btn")?.dataset.type || "reproduction";
    // A rejected entry has no originals: drafted ones are discarded, so say so.
    const drafted = _xoResolveDrafts(rec.record_id).length;
    const sure = await showConfirm(
      "Reject this record as not meeting FLoRA inclusion criteria? It will be left out of FLoRA. " +
      `If it is a ${other} that meets them, use “Is a ${other}” instead.` +
      (drafted ? ` The ${drafted} other original${drafted === 1 ? "" : "s"} you drafted for it will be discarded.` : ""));
    if (!sure) return;
    btn.disabled = true;
    btn.textContent = "Rejecting…";
    try {
      await adminApi(`/entries/${rec.record_id}/resolve`, "POST", {
        admin_name:     _adminHandle || "admin",
        type_check:     "incorrect",
        original_check: "incorrect",
        outcome_check:  "incorrect",
        corrected_type: "not_validation",
        admin_notes:    $("#admin-note-text")?.value.trim() || null,
      });
      delete _adminXoDrafts[rec.record_id];
      showToast("Record rejected — not in FLoRA.");
      await advanceToNextAdminEntry();
    } catch (e) {
      btn.disabled = false;
      btn.textContent = "✗ Reject — does not meet FLoRA inclusion criteria";
      await showAlert("Error: " + e.message);
    }
  });
  // Withdraw an entry still open for validation, as one of three scopes; the same
  // entry is shown again in its new state, after the article's pairs left for review.
  $("#admin-withdraw-btn")?.addEventListener("click", async () => {
    const btn = $("#admin-withdraw-btn");
    let choice = { scope: "", reason: "" };
    for (;;) {
      choice = await _askWithdraw(rec.record_id, choice);
      if (!choice) return;
      const problem = !choice.scope ? "Choose what kind of withdrawal this is."
        : !choice.reason ? "Give a reason for withdrawing this entry." : "";
      if (!problem) break;
      await showAlert(problem);
    }
    btn.disabled = true;
    // An unsaved note draft would be lost when the entry reloads: save it first, as
    // the reject button sends it. If that fails, keep the draft and withdraw nothing.
    const draft = $("#admin-note-text")?.value.trim() || "";
    const shownNote = (rec.admin_notes || "").trim();
    if (draft !== shownNote) {
      try {
        // Only if no other admin saved a note since this entry was opened: the server
        // compares and saves in one statement, and refuses with note_changed.
        await adminApi(`/entries/${rec.record_id}/note`, "POST",
                       { note: draft || null, check_unchanged: true, expected: shownNote });
        rec.admin_notes = draft || null;   // a retried withdrawal need not save it again
      } catch (e) {
        btn.disabled = false;
        await showAlert(e.detail?.code === "note_changed"
          ? "Another admin changed the note since you opened this entry, so nothing was " +
            "saved or withdrawn. Copy your text, reopen the entry and try again."
          : "The note could not be saved, so nothing was withdrawn. Error: " + e.message);
        return;
      }
    }
    try {
      const out = await adminApi(`/entries/${rec.record_id}/withdraw`, "POST", choice);
      for (const id of out.withdrawn_records || [rec.record_id]) delete _adminDetailCache[id];
      for (const r of out.review_records || []) delete _adminDetailCache[r.record_id];
      const n = (out.withdrawn_records || []).length;
      showToast(n > 1 ? `${n} pairs of this article withdrawn from validation.` : "Entry withdrawn from validation.");
      // The admin may have closed the modal or opened another entry meanwhile: the
      // withdrawn one is shown again only if it is still the one on screen.
      const modalOpen = () => !$("#admin-detail-modal").classList.contains("hidden");
      const stillShown = () => modalOpen() && _adminShownId === rec.record_id;
      try { await fetchAdminEntries(false); } catch { /* the list refreshes on close */ }
      // Withdrawn, the entry may have left the list's filter or page, and the refresh
      // then clamps the index onto another record: point Skip at what is on screen,
      // or nowhere (-1, Skip closes).
      if (modalOpen()) _adminCurrentIdx = _adminEntryIds.indexOf(_adminShownId);
      if ((out.review_records || []).length) {
        await showDialog({ title: "Review these pairs", message: _withdrawReviewHtml(out.review_records),
                           rawHtml: true, buttons: [{ label: "OK", value: true, primary: true }] });
      }
      if (stillShown()) await openAdminDetail(rec.record_id);
    } catch (e) {
      btn.disabled = false;
      const blocked = Array.isArray(e.detail?.blocked) ? e.detail.blocked : [];
      if (blocked.length) {
        await showDialog({ title: "Nothing was withdrawn", rawHtml: true,
                           message: `<p style="text-align:left">${escapeHtml(e.message)}</p>${_withdrawPairList(blocked, true)}`,
                           buttons: [{ label: "OK", value: true, primary: true }] });
      } else {
        await showAlert("Error: " + e.message);
      }
    }
  });
  $("#admin-detail-cancel")?.addEventListener("click", closeAdminDetail);
  $("#admin-skip-btn")?.addEventListener("click", () => advanceToNextAdminEntry());

  document.querySelectorAll(".val-flag-btn").forEach(btn => {
    btn.addEventListener("click", async () => {
      const qId = btn.dataset.queueId;
      const isCurrentlyFlagged = btn.classList.contains("flagged");

      // When unflagging, skip the reason dialog
      let reason = "";
      if (!isCurrentlyFlagged) {
        const rawHtml = `<label style="display:block;text-align:left;margin-bottom:0.5rem;font-size:0.9rem;color:var(--ink-soft)">Reason <span style="color:var(--muted)">(optional — sent to validator)</span></label><textarea id="flag-reason-input" rows="3" style="width:100%;box-sizing:border-box;padding:0.5rem;border:1px solid var(--border);border-radius:6px;font-family:inherit;font-size:0.9rem;resize:vertical" placeholder="e.g. Outcome check seems incorrect — please review the abstract again."></textarea>`;
        const confirmed = await showDialog({
          icon: "🚩",
          title: "Flag this judgement",
          message: rawHtml,
          rawHtml: true,
          buttons: [
            { label: "Cancel", value: false },
            { label: "Flag", value: true, primary: true },
          ],
          layout: "row",
        });
        if (!confirmed) return;
        reason = ($("#flag-reason-input")?.value || "").trim();
      }

      btn.disabled = true;
      try {
        const resp = await adminApi(`/queue/${qId}/flag`, "POST", { reason });
        if (resp.email_notice) showSentNotice(resp);   // only when a message was created
        btn.classList.toggle("flagged", resp.flagged);
        btn.title = resp.flagged ? "Unflag judgement" : "Flag judgement as problematic";
        // Bust cache so re-opening reflects new state
        const cachedRecord = Object.values(_adminDetailCache).find(d =>
          (d.queue_slots || []).some(s => s.queue_id === qId)
        );
        if (cachedRecord) {
          const slot = cachedRecord.queue_slots.find(s => s.queue_id === qId);
          if (slot) {
            slot.flagged = resp.flagged;
            slot.flag_reason = resp.flagged ? (reason || null) : null;
            // Keep the track-record chip next to the button honest without a refetch
            const stats = (cachedRecord.validator_stats || {})[slot.validator_id];
            if (stats) {
              stats.flags = Math.max(0, (stats.flags || 0) + (resp.flagged ? 1 : -1));
              const chip = btn.closest(".admin-val-card")?.querySelector(".val-name-stats");
              if (chip) {
                chip.textContent = _trackRecordText(stats);
                chip.title = _trackRecordTitle(stats);
              }
            }
          }
        }
      } catch (e) {
        await showAlert("Error: " + e.message);
      } finally {
        btn.disabled = false;
      }
    });
  });

  // The decision is another admin's: keep the decision buttons, but disabled with
  // the reason, so nobody wonders where they went.
  if (selfApproval.mine && !selfApproval.allowed) {
    ["#admin-resolve-btn", "#admin-reject-btn"].forEach((sel) => {
      const btn = $(sel);
      if (btn) { btn.disabled = true; btn.title = selfApproval.reason || ""; }
    });
  }
  $("#admin-send-back-btn")?.addEventListener("click", async () => {
    const btn = $("#admin-send-back-btn");
    const sure = await showConfirm(
      "Send this entry back for review? It stops counting as validated, and stops feeding FLoRA, until an admin decides it.");
    if (!sure) return;
    const notes = $("#admin-note-text")?.value.trim() || null;
    btn.disabled = true;
    btn.textContent = "Sending back…";
    try {
      await adminApi(`/entries/${btn.dataset.id}/flag-review`, "POST", notes ? { admin_notes: notes } : {});
      showToast("Sent back for review.");
      await advanceToNextAdminEntry();
    } catch (e) {
      btn.disabled = false;
      btn.textContent = "↩ Send back for review";
      await showAlert("Error: " + e.message);
    }
  });

  const _flagReviewBtn = $("#admin-flag-review-btn");
  if (_flagReviewBtn) {
    _flagReviewBtn.onclick = async () => {
      const btn = $("#admin-flag-review-btn");
      const recordId = btn.dataset.id;
      const notes = $("#admin-note-text")?.value.trim() || null;
      btn.disabled = true;
      btn.textContent = "Flagging…";
      try {
        await adminApi(`/entries/${recordId}/flag-review`, "POST", notes ? { admin_notes: notes } : {});
        showToast("Record flagged for review.");
        await advanceToNextAdminEntry();
      } catch (e) {
        showAlert(e.message || "Failed to flag record.");
        btn.disabled = false;
        btn.textContent = "⚑ Flag for Review";
      }
    };
  }
}

// The window Mark as Resolved opens when this record would match a validated one
// (the server's 409, _validated_duplicate_detail in app.py). A match needs six
// fields identical, so only type and outcome can differ between the two columns.
// `changed` names the rows whose value comes from an edit in the form.
async function confirmValidatedDuplicateMerge(detail, drafted = 0, changed = {}) {
  const mine = detail?.duplicate || {};
  const kept = detail?.survivor || {};
  const hasDoi = mine.doi_o || kept.doi_o;
  const sentence = (v) => v && String(v).charAt(0).toUpperCase() + String(v).slice(1);
  const rows = [
    { label: "Replication title", mine: mine.title_r, kept: kept.title_r, changed: changed.title_r },
    { label: "Replication DOI", mine: mine.doi_r, kept: kept.doi_r, changed: changed.doi_r },
    { label: "Replication study label", mine: mine.study_r, kept: kept.study_r },
    { label: "Original title", mine: mine.title_o, kept: kept.title_o, changed: changed.title_o },
    { label: hasDoi ? "Original DOI" : "Original OpenAlex ID", changed: changed.doi_o,
      mine: mine.doi_o || mine.original_key, kept: kept.doi_o || kept.original_key },
    { label: "Original study label", mine: mine.study_o, kept: kept.study_o },
    { label: "Type", mine: mine.type, kept: kept.type, changed: changed.type, show: sentence },
    { label: "Outcome", mine: mine.outcome, kept: kept.outcome, changed: changed.outcome,
      show: (v) => sentence(fmtOutcome(v)) },
  ];
  const isSame = (row) => String(row.mine ?? "") === String(row.kept ?? "");
  const cell = (side, value, note = "") => `
    <td><span class="merge-side">${side}</span>${value
      ? escapeHtml(value) : `<span class="merge-blank">blank</span>`}${note}</td>`;
  const body = rows.map((row) => {
    const same = isSame(row);
    const show = row.show || ((v) => v);
    const status = !same ? "Differs" : row.mine ? "Same" : "Both blank";
    return `
      <tr class="${same ? "merge-same" : "merge-differs"}">
        <th scope="row">${row.label}</th>
        ${cell("This record", show(row.mine),
               row.changed ? `<span class="merge-changed">changed in this form</span>` : "")}
        ${cell("Existing record", show(row.kept))}
        <td class="merge-status">${status}</td>
      </tr>`;
  }).join("");

  const names = {
    title_r: "replication title", doi_r: "replication DOI", study_r: "replication study label",
    title_o: "original title", original_key: hasDoi ? "original DOI" : "original OpenAlex ID",
    study_o: "original study label",
  };
  const list = (items) => items.length < 2 ? items.join("")
    : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
  const named = (fields) => list(fields.map((field) => names[field]));
  const matched = Object.keys(names).filter((field) => detail?.matched_fields?.includes(field));
  const blank = Object.keys(names).filter((field) => !matched.includes(field));
  const fromForm = changed.title_r || changed.doi_r || changed.title_o || changed.doi_o;
  const differs = !rows.every(isSame);
  const count = (n, noun) => n ? `${n} ${noun}${n === 1 ? "" : "s"}` : "";
  const addedCount = Number(detail?.added_originals) || 0;
  const suggestionCount = Number(detail?.open_suggestions) || 0;
  const movingCount = addedCount + suggestionCount;
  const moving = list([count(addedCount, "added original"),
                       count(suggestionCount, "open suggestion")].filter(Boolean));

  const consequences = [
    `This record is marked <strong>rejected</strong> and linked to the existing record. Validator
     assignments still open on it close.`,
    detail?.duplicate_published
      ? `It is published now, so it leaves validated output at once and FLoRA at the next nightly
         sync. A FLoRA ID that rests on it alone is retired, never reused.`
      : `It is not published, so nothing leaves FLoRA, and it will never be published.`,
    `The existing record’s published values and FLoRA ID do not change.`,
    `<strong>Your corrections and note are not carried over.</strong> They stay on this record for
     audit, with its extracted data and the validators’ judgements. None of it is published or
     copied to the existing record.`,
    ...(moving ? [`${moving} on this record ${movingCount === 1 ? "moves" : "move"} to the existing
      record.`] : []),
    ...(drafted ? [`The ${drafted} other original${drafted === 1 ? "" : "s"} you drafted
      ${drafted === 1 ? "goes" : "go"} to the existing record instead, checked against its
      originals. If it cannot take ${drafted === 1 ? "it" : "them"}, nothing is merged or saved.`] : []),
  ];

  const message = `
    <div class="merge-window">
      <p class="merge-lead">${fromForm ? "With the changes in this form, this record" : "This record"}
        has the same ${named(matched) || "identifying fields"} as the validated record
        below${blank.length && matched.length
          ? `, and the ${named(blank)} ${blank.length === 1 ? "is" : "are"} blank on both` : ""}.
        Two validated records cannot share all six fields, so this needs your decision.
        <strong>Nothing has been saved yet.</strong></p>
      <table class="merge-compare" aria-label="The two records compared">
        <thead>
          <tr>
            <th scope="col"><span class="merge-hidden">Field</span></th>
            <th scope="col">This record <span class="merge-fate">(will be merged away)</span>
              <code class="merge-id">${escapeHtml(detail?.duplicate_record_id)}</code></th>
            <th scope="col">Existing validated record <span class="merge-fate">(kept)</span>
              <code class="merge-id">${escapeHtml(detail?.survivor_record_id)}</code></th>
            <th scope="col"><span class="merge-hidden">Match</span></th>
          </tr>
        </thead>
        <tbody>${body}</tbody>
      </table>
      ${differs ? `<p class="merge-note">Type and outcome are not part of the match, so they can
        differ. If you merge, the existing record’s values stay.</p>` : ""}
      <div class="merge-choices">
        <section>
          <h3>If you merge</h3>
          <ul>${consequences.map((line) => `<li>${line}</li>`).join("")}</ul>
        </section>
        <section>
          <h3>If they are different records</h3>
          <p>Go back to editing and correct the field that is wrong: Replication Title,
            Replication DOI, Original Title or Original DOI. Changing any one of them ends this
            match. Study labels cannot be changed in this form.</p>
          <p><strong>A merge cannot be undone.</strong> The app has no way to reverse it.</p>
        </section>
      </div>
    </div>`;
  return showDialog({
    title: "This record matches one that is already validated",
    message,
    rawHtml: true,
    wide: true,
    buttons: [
      { label: "Go back to editing", value: false },
      { label: "Merge into the existing record", value: true, primary: true },
    ],
    layout: "row",
  });
}

async function submitAdminResolve(recordId) {
  const btn = $("#admin-resolve-btn");
  btn.disabled = true;
  btn.textContent = "Saving…";

  const form = $("#ar-normal-form");
  const newStudyR    = $("#ar-study-r").value.trim();
  const newDoiR      = $("#ar-doi-r").value.trim();
  const newUrlR      = $("#ar-url-r").value.trim();
  const newStudyO    = $("#ar-study-o").value.trim();
  const newDoiO      = $("#ar-doi-o").value.trim();
  const newType      = $("#ar-type-sel").value;
  const newOutcome   = $("#ar-outcome-sel").value;
  const newComputation = $("#ar-outcome-computation")?.value || "";
  const newRobustness  = $("#ar-outcome-robustness")?.value || "";
  const newQuote     = $("#ar-quote").value.trim();
  const newAbstractR = $("#ar-abstract-r").value.trim();
  const newPubDoi    = $("#ar-doi-r-published").value.trim();
  const newAltIds    = $("#ar-alt-identifier-r").value.trim();

  const origStudyR    = form.dataset.origStudyR;
  const origDoiR      = form.dataset.origDoiR;
  const origUrlR      = form.dataset.origUrlR;
  const origStudyO    = form.dataset.origStudyO;
  const origDoiO      = form.dataset.origDoiO;
  const origType      = form.dataset.origType;
  const origOutcome   = form.dataset.origOutcome;
  const origComputation = form.dataset.origOutcomeComputation || "";
  const origRobustness  = form.dataset.origOutcomeRobustness || "";
  const origAbstractR = form.dataset.origAbstractR;
  const origPubDoi    = form.dataset.origDoiRPublished;
  const origAltIds    = form.dataset.origAltIdentifierR;

  const typeChanged     = newType      !== origType;
  const studyOChanged   = newStudyO    !== origStudyO;
  const doiOChanged     = newDoiO      !== origDoiO;
  const origChanged     = studyOChanged || doiOChanged;
  // The outcome select is a replication's alone: hidden for a reproduction, whose
  // outcome is its two axes.
  const outcomeChanged  = newType === "replication" && newOutcome !== origOutcome;
  const axesChanged      = newType === "reproduction" &&
    (newComputation !== origComputation || newRobustness !== origRobustness);
  const studyRChanged   = newStudyR    !== origStudyR;
  const doiRChanged     = newDoiR      !== origDoiR;
  const urlRChanged     = newUrlR      !== origUrlR;
  const abstractChanged = newAbstractR !== origAbstractR;

  if (newType === "reproduction" && (!newComputation || !newRobustness)) {
    btn.disabled = false;
    btn.textContent = "Mark as Resolved →";
    await showAlert("Choose both reproduction axes before resolving this record.");
    return;
  }
  if (newType === "replication" && !newOutcome) {
    btn.disabled = false;
    btn.textContent = "Mark as Resolved →";
    await showAlert("Choose a replication outcome before resolving this record.");
    return;
  }

  const body = {
    admin_name:              _adminHandle || "admin",
    type_check:              typeChanged    ? "incorrect" : "correct",
    original_check:          origChanged    ? "incorrect" : "correct",
    outcome_check:           outcomeChanged || axesChanged ? "incorrect" : "correct",
    corrected_type:          typeChanged     ? newType                  : null,
    // '' is meaningful for the Original DOI (deliberately clears a wrong or
    // no-DOI original); null means untouched. Title has no legitimate blank
    // state, so it keeps the "empty means no correction" rule.
    corrected_doi_o:         doiOChanged     ? newDoiO                  : null,
    corrected_title_o:       studyOChanged   ? (newStudyO    || null)   : null,
    corrected_outcome:       newType === "replication" && outcomeChanged ? newOutcome : null,
    // '' is meaningful: an emptied box removes the quote, and its source with it.
    // A reproduction has no separate quote (the fields are hidden), so nothing goes.
    corrected_outcome_quote: newType === "reproduction" ? null : newQuote,
    corrected_title_r:       studyRChanged   ? (newStudyR    || null)   : null,
    corrected_doi_r:         doiRChanged     ? (newDoiR      || null)   : null,
    corrected_url_r:         urlRChanged     ? (newUrlR      || null)   : null,
    corrected_abstract_r:    abstractChanged ? (newAbstractR || null)   : null,
    // '' is meaningful here (clear the stored value); null means unchanged.
    doi_r_published:         newPubDoi !== origPubDoi ? newPubDoi : null,
    alt_identifier_r:        newAltIds !== origAltIds ? newAltIds : null,
    out_quote_source:        newType === "reproduction" ? null : _quoteSourceToSend($("#ar-quote-source")),
    // Reproduction axes. Absent from the form on a replication, so these send null
    // and the resolve handler leaves the stored values alone.
    corrected_outcome_computation:  newType === "reproduction" ? newComputation : null,
    corrected_computational_quote:  newType === "reproduction" ? ($("#ar-computational-quote")?.value.trim() || null) : null,
    corrected_computational_source: newType === "reproduction" ? ($("#ar-computational-source")?.value || null) : null,
    corrected_outcome_robustness:   newType === "reproduction" ? newRobustness : null,
    corrected_robustness_quote:     newType === "reproduction" ? ($("#ar-robustness-quote")?.value.trim() || null) : null,
    corrected_robustness_source:    newType === "reproduction" ? ($("#ar-robustness-source")?.value || null) : null,
    admin_notes:             $("#admin-note-text")?.value.trim() || null,
  };
  // Other originals drafted in the entry's section are saved with it, in the
  // same transaction: one the server refuses refuses the resolve, and nothing is saved.
  const drafted = _xoResolveDrafts(recordId);
  if (drafted.length) {
    if (_adminXoDrafts[recordId]) _adminXoDrafts[recordId].error = null;
    body.extra_originals = drafted.map(_xoAdminPayload);
  }
  const used = drafted.flatMap((d) => d.from_suggestion_ids || []);
  const addedNote = (resp, message) => {
    const n = (resp?.extra_originals_created || []).length;
    return n ? `${message} ${n} other original${n === 1 ? "" : "s"} added; ` +
               `${n === 1 ? "it reaches" : "they reach"} Source Records and FLoRA at the next nightly sync.`
             : message;
  };
  const saved = () => { delete _adminXoDrafts[recordId]; delete _adminXoCache[recordId]; };

  try {
    const resp = await adminApi(`/entries/${recordId}/resolve`, "POST", body);
    showToast(_xoPendingNote(recordId, addedNote(resp, "Entry resolved."), used));
    saved();
    await advanceToNextAdminEntry();
  } catch (e) {
    if (e.status === 409 && e.detail?.code === "validated_duplicate_conflict") {
      // A blank title or replication DOI is not saved: the stored value stands.
      const confirmed = await confirmValidatedDuplicateMerge(e.detail, drafted.length, {
        title_r: studyRChanged && !!newStudyR, doi_r: doiRChanged && !!newDoiR,
        title_o: studyOChanged && !!newStudyO, doi_o: doiOChanged,
        type: typeChanged, outcome: outcomeChanged || axesChanged,
      });
      if (confirmed) {
        btn.textContent = "Merging…";
        body.merge_into_record_id = e.detail.survivor_record_id;
        try {
          const resp = await adminApi(`/entries/${recordId}/resolve`, "POST", body);
          showToast(addedNote(resp, "Duplicate merged; existing validated record kept."));
          saved();
          await advanceToNextAdminEntry();
          return;
        } catch (mergeError) {
          btn.disabled = false;
          btn.textContent = "Mark as Resolved →";
          _xoShowError(recordId, mergeError.detail);
          // The form did not change, so only the other record can have.
          const moved = ["duplicate_merge_target_changed", "validated_duplicate_conflict"]
            .includes(mergeError.detail?.code);
          await showAlert("Merge failed. " + (moved
            ? "The existing record changed while this window was open, so nothing was merged. Mark as Resolved again to see the current match."
            : mergeError.message) + " Your edits are still in the form.");
          return;
        }
      }
      btn.disabled = false;
      btn.textContent = "Mark as Resolved →";
      return;
    }
    btn.disabled = false;
    btn.textContent = "Mark as Resolved →";
    // A drafted original at fault: it opens, marked, with the message in it.
    _xoShowError(recordId, e.detail);
    await showAlert("Error: " + e.message);
  }
}

async function advanceToNextAdminEntry() {
  if (_adminCurrentIdx < 0) { closeAdminDetail(); return; }
  const currentId = _adminEntryIds[_adminCurrentIdx];
  _adminEntryIds.splice(_adminCurrentIdx, 1);
  delete _adminDetailCache[currentId];

  if (_adminEntryIds.length === 0) {
    closeAdminDetail();
    return;
  }
  const nextIdx = Math.min(_adminCurrentIdx, _adminEntryIds.length - 1);
  _adminCurrentIdx = nextIdx;
  await openAdminDetail(_adminEntryIds[nextIdx]);

  // Background: extend preload window + sync table without resetting review state
  preloadAdminDetails();
  fetchAdminEntries(false);
}

function closeAdminDetail() {
  $("#admin-detail-modal").classList.add("hidden");
  const flagsOpen = !$("#validator-flags-modal").classList.contains("hidden");
  if (!flagsOpen) {
    document.body.style.overflow = "";
    // Pending Approval keeps its open rows, so no reset to empty the cache.
    if (_apActive()) _adminDetailCache = {};
    fetchAdminEntries(!_apActive());
  }
}

/* ---------- Admin tabs ---------- */
function switchAdminTab(tab) {
  $("#admin-tab-entries").classList.toggle("hidden",    tab !== "entries");
  $("#admin-tab-sources").classList.toggle("hidden",    tab !== "sources");
  $("#admin-tab-flora").classList.toggle("hidden",      tab !== "flora");
  $("#admin-tab-stats").classList.toggle("hidden",      tab !== "stats");
  $("#admin-tab-admins").classList.toggle("hidden",     tab !== "admins");
  $("#admin-tab-dashboard").classList.toggle("hidden",  tab !== "dashboard");
  $("#admin-tab-priority").classList.toggle("hidden",   tab !== "priority");
  $("#admin-tab-maintenance").classList.toggle("hidden", tab !== "maintenance");
  $("#admin-tab-restricted").classList.toggle("hidden", tab !== "restricted");
  $("#admin-tab-messages").classList.toggle("hidden",   tab !== "messages");
  $("#admin-tab-disagreements")?.classList.toggle("hidden", tab !== "disagreements");
  $("#admin-tabs").querySelectorAll(".admin-tab-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tab);
  });
  if (tab === "sources")    { resetSourceView(); fetchSourceRecords(); fetchSourceSync(); fetchSourceDriftCount(); }
  if (tab === "flora")      { resetFloraView(); fetchFloraRecords(); }
  if (tab === "stats")      fetchAdminStats();
  if (tab === "admins")     { fetchAdminAdmins(); fetchAdminBannerStatus(); }
  if (tab === "dashboard")  fetchAdminDashboard();
  if (tab === "priority")   fetchServingConfig();
  if (tab === "maintenance") fetchMaintenanceRuns();
  if (tab === "restricted") fetchAdminRestricted();
  if (tab === "messages")   fetchAdminMessages();
  // adjudication.js is a separate, optional file; do nothing if it did not load.
  if (tab === "disagreements") window.Adjudication?.openAdminTab?.();
}

/* ---------- Admin: Extractor pipeline ---------- */
let _maintenancePollTimer = null;
// Complete logs fetched this session, by run id, as { text, version }. A running
// run writes its log after each stage, so a copy is current only while the run's
// version (status and stage states) is unchanged.
const _maintenanceLogs = new Map();
const _openMaintenanceLogs = new Set();
const _maintenanceRunsById = new Map();

function _maintenanceRunVersion(run) {
  return run ? `${run.status}|${run.finished_at || ""}|${JSON.stringify(run.stage_status || {})}` : "";
}

function _maintenanceLogIsCurrent(runId) {
  const cached = _maintenanceLogs.get(runId);
  return Boolean(cached) && cached.version === _maintenanceRunVersion(_maintenanceRunsById.get(runId));
}

const PIPELINE_STAGE_ORDER = ["sync_csv", "find_orphans", "retire_superseded", "cleanup_orphans"];
const PIPELINE_STAGE_LABELS = {
  pipeline: "Run",
  sync_csv: "Download & import",
  backfill_oa_work_ids: "OpenAlex enrichment",
  find_orphans: "Orphan report",
  retire_superseded: "Retire withdrawn",
  snapshot: "Snapshot copy",
  cleanup_orphans: "Orphan cleanup",   // runs recorded before the stage was removed
};
const PIPELINE_RUN_LABELS = {
  success: "Completed", warning: "Completed with notes", blocked: "Stopped by a safety check",
  failed: "Failed", running: "Running", queued: "Queued",
};
const PIPELINE_REQUEST_LABELS = {
  full: "Full sync", sync: "Import without retiring", find: "Recount only", cleanup: "Orphan cleanup",
};
// Warnings that describe a normal run rather than something to act on.
const PIPELINE_INFO_WARNINGS = new Set(["new_resolved_pair_ids"]);
const PIPELINE_STATE_CLASS = {
  SUCCESS: "done", COMMITTED: "done", DRY_RUN: "done", FAILED: "failed",
  BLOCKED: "blocked", SKIPPED: "skipped", PENDING: "pending",
};
const PIPELINE_STATE_ICON = {
  done: "✓", failed: "✕", blocked: "!", warning: "!", skipped: "–", pending: "·", running: "…",
  unknown: "?", info: "·",
};

function _pipelineCount(value) {
  return Number(value || 0).toLocaleString();
}

function maintenanceDate(value) {
  if (!value) return "Not started";
  return new Date(value).toLocaleString("en-GB", {
    day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  });
}

function _pipelineSeconds(seconds) {
  if (seconds === undefined || seconds === null || Number.isNaN(Number(seconds))) return "";
  const total = Math.round(Number(seconds));
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `${minutes}m ${total % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function maintenanceDuration(run) {
  if (!run.started_at) return "";
  const end = run.finished_at ? new Date(run.finished_at) : new Date();
  return _pipelineSeconds(Math.max(0, (end - new Date(run.started_at)) / 1000));
}

function maintenanceDisplayStatus(run) {
  const codes = (run.safety_report || {}).warning_codes || [];
  if (run.status === "warning" && codes.length && codes.every(code => PIPELINE_INFO_WARNINGS.has(code))) {
    return "success";
  }
  return run.status;
}

function maintenanceHeadline(run) {
  const report = run.safety_report || {};
  if (run.status === "queued") return "Waiting to start.";
  if (report.candidate_resolved_count === undefined || report.candidate_resolved_count === null) {
    return run.status === "running" ? "Downloading and checking the extractor's CSV…" : "";
  }
  const added = Number(report.added_count || 0);
  const removed = Number(report.removed_count || 0);
  const candidate = _pipelineCount(report.candidate_resolved_count);
  // The comparison is written before the import, so a blocked or failed run
  // carries these counts too; only a finished import imported anything.
  if (report.import_completed !== true) {
    if (run.status === "running") return `Importing: the new CSV lists ${candidate} pairs.`;
    return `Nothing was imported. The new CSV lists ${candidate} pairs `
      + `(${_pipelineCount(added)} new, ${_pipelineCount(removed)} no longer listed).`;
  }
  const parts = [];
  if (report.previous_resolved_count === null || report.previous_resolved_count === undefined) {
    // No earlier CSV to count against: a first import, or one that could not be found.
    parts.push((report.warning_codes || []).includes("baseline_unavailable")
      ? `Imported ${candidate} pairs, with no comparison to the last import`
      : `Imported ${candidate} pairs; there was no earlier import to compare with`);
  } else if (added || removed) {
    parts.push(`${_pipelineCount(added)} new pair${added === 1 ? "" : "s"} imported`);
    if (removed) parts.push(`${_pipelineCount(removed)} no longer listed`);
  } else {
    parts.push("No change in the extractor's CSV");
  }
  const retire = report.retire;
  if (retire && retire.status === "applied") {
    parts.push(`${_pipelineCount(retire.retire)} retired`);
    if (retire.flag) parts.push(`${_pipelineCount(retire.flag)} flagged for review`);
  }
  return parts.join(" · ") + ".";
}

function maintenanceStats(run) {
  const report = run.safety_report || {};
  const tiles = [];
  if (report.candidate_resolved_count !== undefined && report.candidate_resolved_count !== null) {
    tiles.push({ label: "Pairs in CSV", value: _pipelineCount(report.candidate_resolved_count) });
    // Added/dropped only mean something against an earlier CSV.
    if (report.previous_resolved_count !== null && report.previous_resolved_count !== undefined) {
      tiles.push({ label: "New", value: `+${_pipelineCount(report.added_count)}`, tone: "added" });
      const percent = Number(report.removed_percent || 0);
      tiles.push({
        label: "No longer listed", value: `−${_pipelineCount(report.removed_count)}`, tone: "removed",
        note: percent ? `${percent.toFixed(1)}% of the last import` : "",
      });
    }
  }
  const retire = report.retire;
  if (retire && retire.status === "applied") {
    tiles.push({ label: "Retired", value: _pipelineCount(retire.retire), note: "saved in retired_records" });
    tiles.push({ label: "Flagged", value: _pipelineCount(retire.flag), tone: retire.flag ? "flagged" : "", note: "left for an admin" });
  }
  const orphans = report.orphan_report;
  if (orphans && !(retire && retire.status === "applied")) {
    tiles.push({ label: "Not in the CSV", value: _pipelineCount(orphans.orphan_count), note: `${_pipelineCount(orphans.unvalidated_count)} still unvalidated` });
  }
  if (!tiles.length) return "";
  return `<dl class="pipeline-stats">${tiles.map(tile => `
    <div class="pipeline-stat${tile.tone ? ` is-${tile.tone}` : ""}">
      <dt>${escapeHtml(tile.label)}</dt><dd>${escapeHtml(tile.value)}</dd>
      ${tile.note ? `<small>${escapeHtml(tile.note)}</small>` : ""}
    </div>`).join("")}</dl>`;
}

function maintenanceTimeline(run) {
  const statuses = run.stage_status || {};
  const seconds = (run.safety_report || {}).stage_seconds || {};
  const names = PIPELINE_STAGE_ORDER.filter(name => name in statuses);
  Object.keys(statuses).forEach(name => { if (!names.includes(name)) names.push(name); });
  if (!names.length) return "";
  let runningShown = false;
  return `<ol class="pipeline-timeline">${names.map(name => {
    let state = PIPELINE_STATE_CLASS[String(statuses[name] || "PENDING").toUpperCase()] || "pending";
    if (state === "pending" && run.status === "running" && !runningShown) {
      state = "running";
      runningShown = true;
    }
    const label = PIPELINE_STAGE_LABELS[name] || name.replaceAll("_", " ");
    // A report-only run inherits the sync it read; it did not run one itself.
    const inherited = name === "sync_csv" && run.requested_stage === "find";
    const time = inherited ? "earlier run"
      : seconds[name] !== undefined ? _pipelineSeconds(seconds[name])
        : state === "skipped" ? "skipped" : state === "running" ? "in progress" : "";
    return `<li class="pipeline-tl-${state}">
      <span class="pipeline-tl-icon" aria-hidden="true">${PIPELINE_STATE_ICON[state]}</span>
      <span class="pipeline-tl-label">${escapeHtml(label)}</span>
      ${time ? `<small>${escapeHtml(time)}</small>` : ""}
    </li>`;
  }).join("")}</ol>`;
}

function maintenanceNotice(run) {
  const report = run.safety_report || {};
  const codes = report.warning_codes || [];
  const notes = [];
  const add = (level, title, text) =>
    notes.push(`<div class="pipeline-alert pipeline-alert-${level}"><b>${title}</b> ${text}</div>`);
  switch (report.error_code) {
    case "empty_resolved_snapshot":
      add("blocked", "The extractor's CSV was empty.",
        "It had no importable pairs, so nothing was imported and the previous import stays in place.");
      break;
    // The next three stop reasons belong to the removal guard, which no longer
    // exists; they only appear on runs from before it was removed.
    case "excessive_resolved_removal":
      add("blocked", "Stopped by the old removal limit.",
        `${_pipelineCount(report.removed_count)} of ${_pipelineCount(report.previous_resolved_count)} pairs `
        + `(${Number(report.removed_percent || 0).toFixed(2)}%) were missing from the new CSV. Nothing was `
        + "imported. Runs no longer stop for this.");
      break;
    case "invalid_removal_percent_configuration":
      add("blocked", "Stopped by a removal-limit setting.",
        "EXTRACTOR_MAX_REMOVAL_PERCENT was invalid, so nothing was downloaded. That setting no longer exists.");
      break;
    case "baseline_snapshot_unavailable":
    case "missing_local_baseline":
      add("blocked", "Stopped: the last import's CSV could not be found.",
        "Nothing was imported. Runs no longer stop for this; they import and only go without the added/dropped counts.");
      break;
    case "part1_completion_unverified":
      add("blocked", "The import could not be confirmed.",
        "The sync did not prove that the import and its checks all finished, so the later steps did not run.");
      break;
    case "prerequisite_stage_incomplete":
      add("blocked", "There is no finished import to report on.",
        escapeHtml(report.message || "Run a full sync first."));
      break;
    case "snapshot_archive_unavailable":
    case "snapshot_archive_mismatch":
    case "snapshot_archive_unrecorded":
    case "snapshot_digest_missing":
      add("blocked", "The imported CSV could not be verified.",
        `${escapeHtml(report.message || "")} The later steps did not run.`);
      break;
    case "extractor_pipeline_error":
      add("failed", "The download or import failed.",
        "The log shows the error. A GitHub 403 or 404 there usually means GITHUB_TOKEN was refused.");
      break;
    default:
      break;
  }
  if (codes.includes("retire_cap_exceeded")) {
    const retire = report.retire;
    if (retire && retire.status === "blocked") {
      add("warning", "Retire refused: too many records.",
        `The extractor listed ${_pipelineCount(retire.retire)} records to retire, above the cap of `
        + `${_pipelineCount(retire.retire_limit)} (EXTRACTOR_MAX_RETIRE_PERCENT). The import stands; nothing was retired.`);
    } else {
      // The cap is re-checked per batch; a later batch can stop an apply that began.
      add("warning", "Retire stopped at its cap.",
        "More records became retirable while it ran than EXTRACTOR_MAX_RETIRE_PERCENT allows. "
        + "Batches before that point may already be retired; the log lists them. The import stands.");
    }
  }
  if (codes.includes("retire_failed")) {
    add("warning", "The retire step failed.", "The import stands. The “Retire withdrawn” part of the log shows why.");
  }
  if (codes.includes("retire_source_commit_unknown")) {
    add("warning", "The retire step was skipped.",
      "The sync could not tell which extractor commit it downloaded (check GITHUB_TOKEN), so the list of "
      + "withdrawn pairs could not be matched to it. The import stands.");
  }
  if (codes.includes("openalex_backfill_failed")) {
    add("warning", "OpenAlex enrichment failed.", "The import stands; the enrichment runs again next night.");
  }
  if (codes.includes("baseline_unavailable")) {
    add("warning", "No added/dropped counts.",
      "The last import's CSV was not on the server, in the database copy or in the extractor's history, "
      + "so this run could not compare against it. The import itself went ahead.");
  }
  if (codes.includes("snapshot_store_failed")) {
    add("warning", "The CSV could not be saved in the database.",
      "The import stands. Until a copy is saved, a redeploy makes the next run look for it in the extractor's history.");
  }
  if (!notes.length && run.status === "failed") {
    add("failed", "The run failed.", "Open the log to see the first failed step.");
  }
  if (!notes.length && run.status === "blocked") {
    add("blocked", "A safety check stopped this run.", escapeHtml(report.message || "Open the log for details."));
  }
  return notes.join("");
}

function renderMaintenanceRun(run) {
  const display = maintenanceDisplayStatus(run);
  const id = escapeHtml(run.run_id);
  const who = run.trigger === "scheduled" ? "Nightly run" : `Started by ${run.requested_by || run.trigger}`;
  const duration = maintenanceDuration(run);
  const headline = maintenanceHeadline(run);
  const logOpen = _openMaintenanceLogs.has(run.run_id);
  const logPlaceholder = logOpen && !_maintenanceLogs.has(run.run_id)
    ? '<p class="admin-loading">Loading the complete log…</p>' : "";
  return `<article class="pipeline-run-card pipeline-run-${escapeHtml(display)}" data-run-id="${id}">
    <div class="pipeline-run-head">
      <span class="pipeline-status pipeline-status-${escapeHtml(display)}">${escapeHtml(PIPELINE_RUN_LABELS[display] || display)}</span>
      <div class="pipeline-run-meta">
        <b>${escapeHtml(PIPELINE_REQUEST_LABELS[run.requested_stage] || run.requested_stage)}</b>
        <small>${escapeHtml(who)} · ${escapeHtml(maintenanceDate(run.created_at))}${duration ? ` · ${escapeHtml(duration)}` : ""}</small>
      </div>
      <code title="Run ID">${escapeHtml(run.run_id.slice(0, 8))}</code>
    </div>
    ${headline ? `<p class="pipeline-run-headline">${escapeHtml(headline)}</p>` : ""}
    ${maintenanceStats(run)}
    ${maintenanceTimeline(run)}
    ${maintenanceNotice(run)}
    <div class="pipeline-log-actions">
      <button class="ghost-btn pipeline-log-btn" type="button" data-run-id="${id}" aria-expanded="${logOpen}">${logOpen ? "Hide log" : "View log"}</button>
    </div>
    <div class="pipeline-log-panel${logOpen ? "" : " hidden"}" data-run-id="${id}">${logPlaceholder}</div>
  </article>`;
}

function renderPipelineSettings(data) {
  const settings = $("#pipeline-settings");
  const retireLabel = !data.auto_retire ? "Automatic retire <b>off</b> (EXTRACTOR_AUTO_RETIRE)"
    : data.max_retire_percent === null || data.max_retire_percent === undefined
      ? "Automatic retire <b>on</b>, cap invalid"
      : `Automatic retire <b>on</b>, at most <b>${Number(data.max_retire_percent).toLocaleString()}%</b> of records per run`;
  if (settings) settings.innerHTML = retireLabel;
  $("#pipeline-retire-policy")?.closest(".pipeline-step")?.classList.toggle("is-off", !data.auto_retire);
  const configAlert = $("#pipeline-config-alert");
  const errors = data.config_errors || [];
  if (configAlert) {
    configAlert.textContent = errors.join(" ");
    configAlert.classList.toggle("hidden", !errors.length);
  }
}

function renderMaintenanceRuns(data) {
  const body = $("#pipeline-history");
  if (!body) return;
  const runs = data.runs || [];
  renderPipelineSettings(data);
  $("#pipeline-history-count").textContent =
    `${runs.length} run${runs.length === 1 ? "" : "s"} in the last ${data.days || 7} days`;

  const active = runs.some(run => run.status === "queued" || run.status === "running");
  document.querySelectorAll(".pipeline-run-btn").forEach(btn => { btn.disabled = active; });
  const live = $("#pipeline-live-status");
  if (active) {
    const run = runs.find(item => item.status === "running") || runs.find(item => item.status === "queued");
    const kind = (PIPELINE_REQUEST_LABELS[run.requested_stage] || run.requested_stage).toLowerCase();
    const who = run.trigger === "scheduled" ? "the nightly schedule" : (run.requested_by || run.trigger);
    live.className = "pipeline-live-status";
    live.innerHTML = `<span class="pipeline-live-dot"></span><span><b>${escapeHtml(run.status === "queued" ? "Queued:" : "Running:")}</b> `
      + `${escapeHtml(kind)} started by ${escapeHtml(who)}.</span>`;
  } else {
    live.classList.add("hidden");
  }

  if (!runs.length) {
    body.innerHTML = `<div class="pipeline-empty"><b>No runs in this period.</b><span>Nightly runs and runs you start above appear here with their logs.</span></div>`;
    return active;
  }
  // An open log keeps its own panel across the refresh, so its view (plain text,
  // open sections, scroll position) is not reset every few seconds.
  const keptPanels = new Map();
  body.querySelectorAll(".pipeline-log-panel").forEach(panel => {
    if (_openMaintenanceLogs.has(panel.dataset.runId)) keptPanels.set(panel.dataset.runId, panel);
  });
  runs.forEach(run => _maintenanceRunsById.set(run.run_id, run));
  body.innerHTML = runs.map(renderMaintenanceRun).join("");
  runs.forEach(run => {
    if (!_openMaintenanceLogs.has(run.run_id)) return;
    const kept = keptPanels.get(run.run_id);
    if (kept) _maintenanceLogPanel(run.run_id)?.replaceWith(kept);
    // A run that moved on has written more log since the copy shown was fetched.
    if (!_maintenanceLogIsCurrent(run.run_id)) _loadMaintenanceLog(run.run_id);
    else if (!kept) _renderMaintenanceLog(run.run_id);
  });
  return active;
}

async function fetchMaintenanceRuns() {
  const body = $("#pipeline-history");
  if (!body) return;
  // A run can take an hour; a background tab watching it re-arms without asking,
  // and fetches again within 3s of being looked at.
  if (_pageHidden() && _maintenancePollTimer) {
    clearTimeout(_maintenancePollTimer);   // one chain, even if called directly
    _maintenancePollTimer = setTimeout(fetchMaintenanceRuns, 3000);
    return;
  }
  try {
    const data = await adminApi("/maintenance/runs?days=7&limit=100");
    const active = renderMaintenanceRuns(data);
    _renderPipelineClock(active);
    clearTimeout(_maintenancePollTimer);
    _maintenancePollTimer = active ? setTimeout(fetchMaintenanceRuns, 3000) : null;
  } catch (e) {
    body.innerHTML = `<p class="faq-error">Could not load run history (${escapeHtml(e.message)}).</p>`;
    const updated = $("#pipeline-updated");
    if (updated) updated.innerHTML = "Could not refresh<small>Try again in a moment.</small>";
  }
}

/* The heading's status panel: when the next nightly run starts, in UTC and in the
   viewer's own time, and when the history below was last loaded. */
function _renderPipelineClock(active) {
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 2, 0, 0));
  if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
  const local = next.toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const nextRun = $("#pipeline-next-run");
  if (nextRun) {
    nextRun.innerHTML = `02:00 UTC${now.getTimezoneOffset() ? `<small>${escapeHtml(local)} your time</small>` : ""}`;
  }
  const updated = $("#pipeline-updated");
  if (updated) {
    const time = now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    updated.innerHTML = `${escapeHtml(time)}<small>${active
      ? "A run is going; updating every few seconds."
      : "Press Refresh history to check again."}</small>`;
  }
}

async function refreshMaintenanceRuns() {
  const button = $("#pipeline-refresh-btn");
  if (button) {
    button.disabled = true;
    button.textContent = "Refreshing…";
  }
  try {
    await fetchMaintenanceRuns();
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Refresh history";
    }
  }
}

async function startMaintenanceRun(stage) {
  document.querySelectorAll(".pipeline-run-btn").forEach(btn => { btn.disabled = true; });
  try {
    const result = await adminApi("/maintenance/run", "POST", { stage });
    showToast(`${PIPELINE_REQUEST_LABELS[stage] || stage} queued (${result.run_id.slice(0, 8)}).`);
    await fetchMaintenanceRuns();
  } catch (e) {
    showToast("Could not start the run: " + e.message);
    await fetchMaintenanceRuns();
  }
}

/* The complete log, grouped by step. Each step's lines run from its START line
   to its SUCCESS/FAILED line; notes a stage writes after finishing (snapshot
   bound, snapshot stored) stay with it, and everything else belongs to "Run". */
const _LOG_STAMPED = /^\[(\d{4}-\d{2}-\d{2}T[\d:]+Z)\] \[([a-z_0-9]+)\] (.*)$/;
const _LOG_PROGRESS = /^\s*… imported [\d,]+ records\s*$/;
const _LOG_PLAN = /^\s+(RETIRE|FLAG)\s/;

function parseRunLog(text, finished = true) {
  const sections = [];
  let current = null;
  const open = (stage, status) => {
    current = { stage, status, seconds: null, lines: [] };
    sections.push(current);
  };
  for (const line of String(text || "").split(/\r?\n/)) {
    if (/^=+$/.test(line)) continue;   // the separator between runs in the combined file
    const stamped = line.match(_LOG_STAMPED);
    if (stamped) {
      const [, , stage, rest] = stamped;
      if (stage !== "pipeline" && /^START\b/.test(rest)) {
        open(stage, "running");
        current.lines.push(line);
        continue;
      }
      if (/^SKIPPED\b/.test(rest)) {
        open(stage, "skipped");
        current.lines.push(line);
        current = null;
        continue;
      }
      if (current && current.stage === stage && /^(SUCCESS|FAILED)\b/.test(rest)) {
        current.lines.push(line);
        current.status = rest.startsWith("SUCCESS") ? "done" : "failed";
        const seconds = rest.match(/\(([\d.]+)s\)\s*$/);
        if (seconds) current.seconds = Number(seconds[1]);
        current = null;
        continue;
      }
      const last = sections[sections.length - 1];
      if (!current && last && last.stage !== "pipeline" && (stage === last.stage || stage === "snapshot")) {
        last.lines.push(line);
        // The orchestrator can still fail a stage whose child exited cleanly
        // (an unverified import, an unreadable archive): match the timeline.
        if (/^BLOCKED\b/.test(rest) && last.status !== "failed") last.status = "blocked";
        else if (/WARNING/.test(rest) && last.status === "done") last.status = "warning";
        continue;
      }
      if (current && current.stage !== stage && stage === "pipeline") {
        current = null;   // the orchestrator speaks between steps
      }
    }
    if (!line.trim() && !current) continue;
    if (!current) open("pipeline", "info");
    current.lines.push(line);
  }
  for (const section of sections) {
    // A step with no end line in a finished run was cut off (a pod exit).
    if (finished && section.status === "running") section.status = "unknown";
    if (section.stage !== "pipeline") continue;
    if (section.lines.some(line => /\[pipeline\] (FAILED|BLOCKED)/.test(line))) section.status = "failed";
    else if (section.lines.some(line => /\[pipeline\] WARNING/.test(line))) section.status = "warning";
  }
  return sections;
}

function _renderLogLine(line) {
  const tone = /Traceback|\bERROR\b|FAILED|Error:|Exception\b/.test(line) ? " is-error"
    : /WARNING|BLOCKED|could not|refused/i.test(line) ? " is-warn"
      : /SUCCESS|verified|recovered|restored|stored in the database|PASSED/.test(line) ? " is-ok" : "";
  const stamped = line.match(/^(\[[^\]]+Z\] )(\[[a-z_0-9]+\] )?(.*)$/);
  const content = stamped
    ? `<span class="log-ts">${escapeHtml(stamped[1])}</span>${stamped[2] ? `<span class="log-tag">${escapeHtml(stamped[2])}</span>` : ""}${escapeHtml(stamped[3])}`
    : escapeHtml(line) || "&nbsp;";
  return `<div class="log-line${tone}">${content}</div>`;
}

function _renderLogLines(lines) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    if (_LOG_PROGRESS.test(lines[i])) {
      let j = i;
      while (j < lines.length && _LOG_PROGRESS.test(lines[j])) j += 1;
      out.push(`<div class="log-line log-fold">${escapeHtml(lines[j - 1].trim())}`
        + `<span>${(j - i).toLocaleString()} progress line${j - i === 1 ? "" : "s"} folded</span></div>`);
      i = j;
      continue;
    }
    if (_LOG_PLAN.test(lines[i])) {
      let j = i;
      while (j < lines.length && _LOG_PLAN.test(lines[j])) j += 1;
      if (j - i > 8) {
        const group = lines.slice(i, j);
        const retire = group.filter(line => /^\s+RETIRE\s/.test(line)).length;
        out.push(`<details class="log-group"><summary>${group.length.toLocaleString()} plan lines: `
          + `${retire.toLocaleString()} retire, ${(group.length - retire).toLocaleString()} flag</summary>`
          + `${group.map(_renderLogLine).join("")}</details>`);
        i = j;
        continue;
      }
    }
    out.push(_renderLogLine(lines[i]));
    i += 1;
  }
  return out.join("");
}

// Runs whose log is shown as plain text, and logs being fetched right now.
const _maintenanceLogRaw = new Set();
const _maintenanceLogLoading = new Set();

function _maintenanceLogPanel(runId) {
  return document.querySelector(`.pipeline-log-panel[data-run-id="${CSS.escape(runId)}"]`);
}

function _renderMaintenanceLog(runId) {
  const panel = _maintenanceLogPanel(runId);
  const cached = _maintenanceLogs.get(runId);
  if (!panel || !cached) return;
  const text = cached.text;
  const run = _maintenanceRunsById.get(runId);
  const finished = !run || !["queued", "running"].includes(run.status);
  const sections = parseRunLog(text, finished);
  const lineCount = text ? text.replace(/\n+$/, "").split(/\r?\n/).length : 0;
  const onlyOne = sections.length === 1;
  const raw = _maintenanceLogRaw.has(runId);
  panel.innerHTML = `
    <div class="pipeline-log-toolbar">
      <span>${lineCount.toLocaleString()} line${lineCount === 1 ? "" : "s"}${finished ? "" : " so far"}</span>
      <button class="ghost-btn" type="button" data-log-action="copy">Copy</button>
      <button class="ghost-btn" type="button" data-log-action="download">Download .log</button>
      <button class="ghost-btn" type="button" data-log-action="raw" aria-pressed="${raw}">${raw ? "Grouped view" : "Plain text"}</button>
      <button class="ghost-btn" type="button" data-log-action="reload">Reload</button>
    </div>
    <div class="pipeline-log-sections${raw ? " hidden" : ""}">${sections.length ? sections.map(section => {
      const expanded = onlyOne || ["failed", "blocked", "warning", "skipped", "running", "unknown"].includes(section.status)
        || section.stage === "pipeline";
      const icon = PIPELINE_STATE_ICON[section.status] || PIPELINE_STATE_ICON.info;
      const label = PIPELINE_STAGE_LABELS[section.stage] || section.stage.replaceAll("_", " ");
      const meta = [
        section.seconds !== null ? _pipelineSeconds(section.seconds) : "",
        section.status === "running" ? "in progress" : section.status === "unknown" ? "did not finish" : "",
        `${section.lines.length.toLocaleString()} line${section.lines.length === 1 ? "" : "s"}`,
      ].filter(Boolean).join(" · ");
      return `<details class="log-section log-section-${section.status}"${expanded ? " open" : ""}>
        <summary><span class="log-section-icon" aria-hidden="true">${icon}</span><b>${escapeHtml(label)}</b><small>${escapeHtml(meta)}</small></summary>
        <div class="log-lines">${_renderLogLines(section.lines)}</div>
      </details>`;
    }).join("") : '<p class="pipeline-log-empty">No log output yet. A running run writes its log after each step.</p>'}</div>
    <pre class="pipeline-log-raw${raw ? "" : " hidden"}">${escapeHtml(text || "No log output yet.")}</pre>`;
}

async function _loadMaintenanceLog(runId) {
  if (_maintenanceLogLoading.has(runId)) return;
  _maintenanceLogLoading.add(runId);
  // Keep showing an older copy while a newer one loads.
  if (!_maintenanceLogs.has(runId)) {
    const panel = _maintenanceLogPanel(runId);
    if (panel) panel.innerHTML = '<p class="admin-loading">Loading the complete log…</p>';
  }
  try {
    const run = await adminApi(`/maintenance/runs/${runId}`);
    _maintenanceLogs.set(runId, { text: run.log_text || "", version: _maintenanceRunVersion(run) });
    // The cards may have been redrawn while this was loading: find the panel again.
    _renderMaintenanceLog(runId);
  } catch (error) {
    const panel = _maintenanceLogPanel(runId);
    if (panel && !_maintenanceLogs.has(runId)) {
      panel.innerHTML = `<p class="faq-error">Could not load the log (${escapeHtml(error.message)}). `
        + '<button class="ghost-btn" type="button" data-log-action="reload">Try again</button></p>';
    } else {
      showToast("Could not refresh the log: " + error.message);
    }
  } finally {
    _maintenanceLogLoading.delete(runId);
  }
}

$("#pipeline-actions")?.addEventListener("click", (e) => {
  const button = e.target.closest(".pipeline-run-btn");
  if (button) startMaintenanceRun(button.dataset.stage);
});

$("#pipeline-refresh-btn")?.addEventListener("click", refreshMaintenanceRuns);

$("#pipeline-history")?.addEventListener("click", async (e) => {
  const toggle = e.target.closest(".pipeline-log-btn");
  if (toggle) {
    const runId = toggle.dataset.runId;
    const opening = !_openMaintenanceLogs.has(runId);
    if (opening) _openMaintenanceLogs.add(runId);
    else _openMaintenanceLogs.delete(runId);
    _maintenanceLogPanel(runId)?.classList.toggle("hidden", !opening);
    toggle.setAttribute("aria-expanded", String(opening));
    toggle.textContent = opening ? "Hide log" : "View log";
    if (opening) {
      if (_maintenanceLogs.has(runId)) _renderMaintenanceLog(runId);
      if (!_maintenanceLogIsCurrent(runId)) await _loadMaintenanceLog(runId);
    }
    return;
  }
  const action = e.target.closest("[data-log-action]");
  if (!action) return;
  const panel = action.closest(".pipeline-log-panel");
  const runId = panel?.dataset.runId;
  if (!runId) return;
  const text = _maintenanceLogs.get(runId)?.text || "";
  if (action.dataset.logAction === "copy") {
    try {
      await navigator.clipboard.writeText(text);
      showToast("Log copied.");
    } catch {
      showToast("Could not copy; use Download instead.");
    }
  } else if (action.dataset.logAction === "download") {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    link.download = `extractor-run-${runId.slice(0, 8)}.log`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  } else if (action.dataset.logAction === "raw") {
    const showRaw = !_maintenanceLogRaw.has(runId);
    if (showRaw) _maintenanceLogRaw.add(runId);
    else _maintenanceLogRaw.delete(runId);
    action.setAttribute("aria-pressed", String(showRaw));
    action.textContent = showRaw ? "Grouped view" : "Plain text";
    panel.querySelector(".pipeline-log-sections")?.classList.toggle("hidden", showRaw);
    panel.querySelector(".pipeline-log-raw")?.classList.toggle("hidden", !showRaw);
  } else if (action.dataset.logAction === "reload") {
    await _loadMaintenanceLog(runId);
  }
});

/* ---------- Admin: Restricted-access queue ---------- */
async function fetchAdminRestricted() {
  const body = $("#admin-restricted-body");
  if (!body) return;
  body.innerHTML = `<p class="admin-loading">Loading…</p>`;
  try {
    await _ensureValidatorList();
    const data = await adminApi("/restricted");
    renderRestricted(data.records || []);
    _updateRestrictedBadge(data.records || []);
  } catch (e) {
    body.innerHTML = `<p class="faq-error">Could not load restricted records (${escapeHtml(e.message)}).</p>`;
  }
}

function _updateRestrictedBadge(records) {
  const badge = $("#admin-restricted-badge");
  if (!badge) return;
  const unassigned = records.filter(r => !r.assignee_id).length;
  badge.textContent = unassigned;
  badge.classList.toggle("hidden", unassigned === 0);
}

function renderRestricted(records) {
  const body = $("#admin-restricted-body");
  if (!records.length) {
    body.innerHTML = `<p class="admin-empty">No restricted-access records.</p>`;
    return;
  }
  const fmtD = (iso) => iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—";
  const opts = _allValidators.map(v => `<option value="${v.id}">${escapeHtml(v.handle)}</option>`).join("");
  body.innerHTML = `
    <div class="admin-table-wrap">
      <table class="admin-table">
        <thead><tr><th>Study</th><th>Reported by</th><th>When</th><th>Assignment</th></tr></thead>
        <tbody>
          ${records.map(r => `
            <tr>
              <td>
                <div class="restr-title" title="${escapeHtml(r.title_r || "")}">${escapeHtml((r.title_r || r.record_id).slice(0, 70))}</div>
                <div class="restr-sub">${r.doi_r ? escapeHtml(r.doi_r) : "—"}${r.year_r ? " · " + fmtYear(r.year_r) : ""} · ${escapeHtml(fmtOutcome(r.outcome) || "—")}</div>
              </td>
              <td>${escapeHtml(r.reporter_handle || "—")}</td>
              <td style="white-space:nowrap">${fmtD(r.restricted_reported_at)}</td>
              <td>
                ${r.assignee_handle ? `<div class="restr-assigned">→ <strong>${escapeHtml(r.assignee_handle)}</strong>${r.assignment_status === "done" ? " · ✓ done" : ""}</div>` : ""}
                <div class="restr-assign-row">
                  <select class="admin-select restr-assign-select">${opts}</select>
                  <button class="btn-primary restr-assign-btn" data-record="${escapeHtml(r.record_id)}">${r.assignee_handle ? "Reassign" : "Assign"}</button>
                </div>
              </td>
            </tr>`).join("")}
        </tbody>
      </table>
    </div>`;

  body.querySelectorAll(".restr-assign-btn").forEach(btn => {
    btn.onclick = async () => {
      const sel = btn.closest("tr").querySelector(".restr-assign-select");
      const validatorId = parseInt(sel.value);
      if (!validatorId) return;
      btn.disabled = true; btn.textContent = "Assigning…";
      try {
        await adminApi("/assign", "POST", { record_id: btn.dataset.record, validator_id: validatorId });
        showToast("Assigned.");
        fetchAdminRestricted();
      } catch (e) {
        showToast("Error: " + e.message);
        btn.disabled = false; btn.textContent = "Assign";
      }
    };
  });
}

async function fetchAdminStats() {
  const body = $("#admin-stats-body");
  // Spans the header, whatever columns it has.
  const cols = $("#admin-stats-head").children.length;
  $("#admin-stats-empty").classList.add("hidden");
  $("#admin-stats-nomatch").classList.add("hidden");
  body.innerHTML = `<tr><td colspan="${cols}" class="admin-loading">Loading…</td></tr>`;
  try {
    const data = await adminApi("/stats");
    renderAdminSummary(data.summary);
    renderAdminStats(data.validators, data.invite_min_approved_unflagged);
  } catch (e) {
    body.innerHTML = `<tr><td colspan="${cols}" class="admin-loading">Error: ${escapeHtml(e.message)}</td></tr>`;
  }
}

function renderAdminSummary(s) {
  $("#admin-summary-bar").innerHTML = `
    <div class="admin-summary-card"><span class="admin-summary-val">${s.total_validators}</span><span class="admin-summary-label">Active validators</span></div>
    <div class="admin-summary-card"><span class="admin-summary-val">${s.total_judgements}</span><span class="admin-summary-label">Total judgements</span></div>
    <div class="admin-summary-card"><span class="admin-summary-val">${s.total_validated}</span><span class="admin-summary-label">Validated entries</span></div>
    <div class="admin-summary-card"><span class="admin-summary-val">${s.total_review}</span><span class="admin-summary-label">Needs review</span></div>
  `;
}

/* ---------- Admin Dashboard ---------- */

let _dashCharts = {};

async function fetchAdminDashboard() {
  const body = $("#admin-dashboard-body");
  body.innerHTML = '<p class="admin-loading">Loading…</p>';
  try {
    const data = await adminApi("/dashboard");
    renderAdminDashboard(data);
  } catch (e) {
    body.innerHTML = `<p class="admin-loading">Error: ${escapeHtml(e.message)}</p>`;
  }
}

/* ---------- Pool Priority tab ---------- */
const PRIORITY_DEFAULTS = {
  enabled: false, priority_outcome: "failed",
  priority_year_min: 2011, priority_year_max: 2021, priority_share: 70,
};
let _priorityPreviewTimer = null;

async function fetchServingConfig() {
  const body = $("#admin-priority-body");
  body.innerHTML = '<p class="admin-loading">Loading…</p>';
  try {
    renderServingConfig(await adminApi("/serving-config"));
  } catch (e) {
    body.innerHTML = `<p class="admin-loading">Error: ${escapeHtml(e.message)}</p>`;
  }
}

function renderServingConfig(cfg) {
  const outcome = cfg.priority_outcome || "";
  const ymin = cfg.priority_year_min ?? "";
  const ymax = cfg.priority_year_max ?? "";
  const share = cfg.priority_share ?? 70;
  const radio = (val, label) =>
    `<label class="sp-radio"><input type="radio" name="sp-outcome" value="${val}" ${outcome === val ? "checked" : ""}><span>${label}</span></label>`;

  $("#admin-priority-body").innerHTML = `
    <div class="sp-panel">
      <label class="sp-enable"><input type="checkbox" id="sp-enabled" ${cfg.enabled ? "checked" : ""}> <span>Enable priority serving</span></label>
      <p class="sp-hint">When off, records are served randomly — exactly the current behaviour.</p>

      <div class="sp-field">
        <div class="sp-label">Prioritise outcome</div>
        <div class="sp-radios">${radio("failed", "Failed")}${radio("successful", "Successful")}${radio("mixed", "Mixed")}</div>
      </div>

      <div class="sp-field">
        <div class="sp-label">Years</div>
        <div class="sp-years">
          <input type="number" id="sp-ymin" class="admin-input" placeholder="2011" value="${ymin}">
          <span>–</span>
          <input type="number" id="sp-ymax" class="admin-input" placeholder="2021" value="${ymax}">
          <span class="sp-hint">leave both blank to ignore year</span>
        </div>
      </div>

      <div class="sp-field">
        <div class="sp-label">Priority share: <strong id="sp-share-label">${share}%</strong> priority · <span id="sp-rest-label">${100 - share}%</span> other</div>
        <input type="range" id="sp-share" min="0" max="100" step="5" value="${share}">
      </div>

      <div class="sp-preview" id="sp-preview"><p class="sp-hint">Loading preview…</p></div>

      <div class="sp-actions">
        <button id="sp-save" class="btn-primary">Save</button>
        <button id="sp-reset" class="btn-outline">Reset to defaults</button>
        <span id="sp-saved" class="sp-saved hidden">Saved ✓</span>
      </div>
      ${cfg.updated_by ? `<p class="sp-meta">Last changed by <strong>${escapeHtml(cfg.updated_by)}</strong>${cfg.updated_at ? ` · ${new Date(cfg.updated_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : ""}</p>` : ""}
    </div>`;

  const shareEl = $("#sp-share");
  shareEl.addEventListener("input", () => {
    const v = +shareEl.value;
    $("#sp-share-label").textContent = v + "%";
    $("#sp-rest-label").textContent = (100 - v) + "%";
  });
  $("#admin-priority-body").querySelectorAll('input[name="sp-outcome"], #sp-ymin, #sp-ymax')
    .forEach(el => el.addEventListener("input", () => _refreshPriorityPreview()));
  $("#sp-save").addEventListener("click", _saveServingConfig);
  $("#sp-reset").addEventListener("click", () => renderServingConfig(PRIORITY_DEFAULTS));
  _refreshPriorityPreview();
}

function _readPriorityForm() {
  const ymin = $("#sp-ymin").value.trim();
  const ymax = $("#sp-ymax").value.trim();
  return {
    enabled: $("#sp-enabled").checked,
    priority_outcome: $('input[name="sp-outcome"]:checked')?.value || null,
    priority_year_min: ymin ? +ymin : null,
    priority_year_max: ymax ? +ymax : null,
    priority_share: +$("#sp-share").value,
  };
}

let _priorityPreviewSeq = 0;

// The counts are live when fetched but do not follow the pool afterwards, so the
// box says when they were counted and offers a refresh. A refresh recounts with
// the form as it is now, without discarding unsaved changes.
function _refreshPriorityPreview(delay = 250) {
  clearTimeout(_priorityPreviewTimer);
  _priorityPreviewTimer = setTimeout(async () => {
    const box = $("#sp-preview");
    if (!box) return;   // panel was replaced/navigated away before the debounce fired
    const f = _readPriorityForm();
    if (!f.priority_outcome) { box.innerHTML = `<p class="sp-hint">Pick an outcome to see how the pool would split.</p>`; return; }
    const seq = ++_priorityPreviewSeq;
    const btn = $("#sp-preview-refresh");
    if (btn) { btn.disabled = true; btn.textContent = "Counting…"; }
    try {
      const qs = new URLSearchParams({ outcome: f.priority_outcome });
      if (f.priority_year_min != null) qs.set("year_min", f.priority_year_min);
      if (f.priority_year_max != null) qs.set("year_max", f.priority_year_max);
      const p = await adminApi(`/serving-config/preview?${qs.toString()}`);
      if (seq !== _priorityPreviewSeq || !document.body.contains(box)) return;   // a newer count won
      const yr = (f.priority_year_min != null && f.priority_year_max != null) ? ` · ${f.priority_year_min}–${f.priority_year_max}` : "";
      const counted = new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      box.innerHTML = `<ul class="sp-preview-list">
        <li><strong>${Number(p.priority_match).toLocaleString()}</strong> waiting records match (${escapeHtml(f.priority_outcome)}${yr})</li>
        <li><strong>${Number(p.rest).toLocaleString()}</strong> other waiting records</li>
      </ul>
      <p class="sp-hint">Waiting = a validator can be given it now: not restricted, and a reviewer slot is still free.</p>
      <div class="sp-preview-foot">
        <span>Counted at ${escapeHtml(counted)}</span>
        <button type="button" class="ghost-btn" id="sp-preview-refresh">Refresh counts</button>
      </div>`;
      $("#sp-preview-refresh").addEventListener("click", () => _refreshPriorityPreview(0));
    } catch (e) {
      if (seq !== _priorityPreviewSeq) return;
      box.innerHTML = `<p class="sp-hint">Preview unavailable: ${escapeHtml(e.message)}</p>
        <div class="sp-preview-foot"><button type="button" class="ghost-btn" id="sp-preview-refresh">Try again</button></div>`;
      $("#sp-preview-refresh").addEventListener("click", () => _refreshPriorityPreview(0));
    }
  }, delay);
}

async function _saveServingConfig() {
  const btn = $("#sp-save");
  btn.disabled = true; btn.textContent = "Saving…";
  try {
    await adminApi("/serving-config", "PUT", _readPriorityForm());
    const saved = $("#sp-saved");
    saved.classList.remove("hidden");
    setTimeout(() => saved.classList.add("hidden"), 2000);
  } catch (e) {
    await showAlert("Error: " + e.message);
  } finally {
    btn.disabled = false; btn.textContent = "Save";
  }
}

function _destroyDashCharts() {
  Object.values(_dashCharts).forEach((c) => { try { c.destroy(); } catch (_) {} });
  _dashCharts = {};
}

function renderAdminDashboard(d) {
  _destroyDashCharts();
  const p = d.pipeline;
  const q = d.quality;
  const o = d.outcomes;
  const c = d.corrections;

  const pct = (n, total) => total > 0 ? Math.round((n / total) * 100) + "%" : "—";
  const agreeRate = q.agreement_rate !== null && q.agreement_rate !== undefined
    ? Math.round(q.agreement_rate * 100) + "%"
    : "—";

  $("#admin-dashboard-body").innerHTML = `
    <div class="dash-section">
      <div class="dash-section-label">Validation Progress</div>
      <div class="dash-cards">
        <div class="dash-card dash-card-neutral">
          <span class="dash-card-val">${p.total}</span>
          <span class="dash-card-label">Total Records</span>
        </div>
        <div class="dash-card dash-card-muted">
          <span class="dash-card-val">${p.unvalidated}</span>
          <span class="dash-card-label">Unvalidated</span>
          <span class="dash-card-sub">${pct(p.unvalidated, p.total)}</span>
        </div>
        <div class="dash-card dash-card-amber">
          <span class="dash-card-val">${p.in_progress}</span>
          <span class="dash-card-label">In Progress</span>
          <span class="dash-card-sub">${pct(p.in_progress, p.total)}</span>
        </div>
        <div class="dash-card dash-card-amber">
          <span class="dash-card-val">${p.consensus_reached}</span>
          <span class="dash-card-label">Consensus Reached</span>
          <span class="dash-card-sub">${pct(p.consensus_reached, p.total)}</span>
        </div>
        <div class="dash-card dash-card-red">
          <span class="dash-card-val">${p.need_review}</span>
          <span class="dash-card-label">Needs Review</span>
          <span class="dash-card-sub">${pct(p.need_review, p.total)}</span>
        </div>
        <div class="dash-card dash-card-green">
          <span class="dash-card-val">${p.validated}</span>
          <span class="dash-card-label">Validated</span>
          <span class="dash-card-sub">${pct(p.validated, p.total)}</span>
        </div>
        <div class="dash-card dash-card-neutral" title="Validated without an admin review: by the auto-validation rules (the validators and the AI check agreed, with a Trusted validator or two experienced ones), or automatically before them">
          <span class="dash-card-val">${p.auto_validated ?? 0}</span>
          <span class="dash-card-label">Auto-validated</span>
          <span class="dash-card-sub">${pct(p.auto_validated ?? 0, p.validated)} of validated</span>
        </div>
        <div class="dash-card dash-card-muted">
          <span class="dash-card-val">${p.rejected}</span>
          <span class="dash-card-label">Excluded</span>
          <span class="dash-card-sub">${pct(p.rejected, p.total)}</span>
        </div>
        ${p.admin_extra_originals ? `
        <div class="dash-card dash-card-neutral" title="Originals an admin added to a replication or reproduction. Counted apart: the extractor never coded them and no validator judged them.">
          <span class="dash-card-val">${p.admin_extra_originals}</span>
          <span class="dash-card-label">Added originals</span>
          <span class="dash-card-sub">not in the counts above</span>
        </div>` : ""}
      </div>
    </div>

    <div class="dash-section">
      <div class="dash-section-label">Validation Quality</div>
      <div class="dash-cards">
        <div class="dash-card dash-card-neutral">
          <span class="dash-card-val">${q.total_judgements}</span>
          <span class="dash-card-label">Total Judgements</span>
        </div>
        <div class="dash-card dash-card-neutral">
          <span class="dash-card-val">${q.active_validators}</span>
          <span class="dash-card-label">Active Validators</span>
        </div>
        <div class="dash-card dash-card-neutral">
          <span class="dash-card-val">${q.records_with_2_validators}</span>
          <span class="dash-card-label">Both Slots Filled</span>
        </div>
        <div class="dash-card ${q.agreement_rate !== null && q.agreement_rate >= 0.75 ? "dash-card-green" : "dash-card-amber"}">
          <span class="dash-card-val">${agreeRate}</span>
          <span class="dash-card-label">Full Agreement Rate</span>
          <span class="dash-card-sub">${q.full_agreements} of ${q.records_compared ?? q.records_with_2_validators} records</span>
        </div>
        <div class="dash-card dash-card-muted">
          <span class="dash-card-val">${p.tiebreakers}</span>
          <span class="dash-card-label">Tiebreakers</span>
        </div>
        <div class="dash-card dash-card-muted">
          <span class="dash-card-val">${p.admin_overrides}</span>
          <span class="dash-card-label">Admin Overrides</span>
        </div>
      </div>
    </div>

    <div class="dash-section">
      <div class="dash-section-label">Corrections <span class="dash-chart-sub">(judgements that changed the value)</span></div>
      <div class="dash-cards">
        ${[
          ["Type", c.type_corrections, "Judgements that changed the record's type"],
          ["Original", c.original_corrections, "Judgements that flagged the original study as wrong (“Can't tell” not counted)"],
          ["Outcome", c.outcome_corrections, "Judgements that changed the outcome (“Can't tell” not counted)"],
          ["Outcome quote", c.outcome_quote_corrections, "Judgements that reworded the outcome quote, including “Right outcome, better quote”. Punctuation, case or spacing alone don't count."],
          ["Title", c.title_corrections, "Judgements that corrected the replication's title"],
        ].map(([label, n, title]) => `
        <div class="dash-card dash-card-neutral" title="${escapeHtml(title)}">
          <span class="dash-card-val">${n ?? "—"}</span>
          <span class="dash-card-label">${label}</span>
        </div>`).join("")}
      </div>
    </div>

    <div class="dash-section">
      <div class="dash-section-label">Disagreements <span class="dash-chart-sub">(articles — hover a row for the confusion matrix)</span></div>
      <div class="disagree-toggle">
        <button class="disagree-tab active" data-view="validator">Validator vs Validator</button>
        <button class="disagree-tab" data-view="pipeline">Extracted vs Final</button>
      </div>
      <div id="disagree-body"></div>
    </div>

    <div class="dash-charts">
      <div class="dash-chart-box">
        <div class="dash-chart-title">Outcome Distribution <span class="dash-chart-sub">(validated records)</span></div>
        <div class="dash-chart-canvas-wrap">
          <canvas id="dash-outcome-chart"></canvas>
        </div>
      </div>
    </div>
  `;

  _dashData = d;
  _renderDisagree("validator");
  $("#admin-dashboard-body").querySelectorAll(".disagree-tab").forEach((t) => {
    t.onclick = () => {
      $("#admin-dashboard-body").querySelectorAll(".disagree-tab").forEach((x) => x.classList.remove("active"));
      t.classList.add("active");
      _renderDisagree(t.dataset.view);
    };
  });

  const OUTCOME_COLORS = {
    successful:    "#4a6b3e",
    failed:        "#a83232",
    mixed:         "#b88019",
    uninformative: "#7a6e5f",
    "descriptive only": "#4a6a8a",
  };
  const outcomeLabels = Object.keys(o).map((k) => k.charAt(0).toUpperCase() + k.slice(1));
  const outcomeData   = Object.values(o);
  const outcomeColors = Object.keys(o).map((k) => OUTCOME_COLORS[k] || "#999");

  _dashCharts.outcome = new Chart($("#dash-outcome-chart"), {
    type: "doughnut",
    data: {
      labels:   outcomeLabels,
      datasets: [{ data: outcomeData, backgroundColor: outcomeColors, borderWidth: 2, borderColor: "#f4efe6" }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: "bottom", labels: { font: { family: "'Inter Tight', sans-serif", size: 12 }, padding: 14, color: "#36361a" } },
      },
      cutout: "58%",
    },
  });

}

let _dashData = null;

function _renderMatrix(m, rowLabel, colLabel) {
  if (!m || !m.labels || !m.labels.length) return '<p class="mx-empty">No data.</p>';
  const lab = (s) => escapeHtml(s === "not_validation" ? "Does not meet criteria" : (fmtOutcome(s) || s));
  const head = m.labels.map((l) => `<th>${lab(l)}</th>`).join("");
  const rows = m.labels.map((rl, i) =>
    `<tr><th class="mx-rowlab">${lab(rl)}</th>` +
    m.labels.map((cl, j) => {
      const n = m.grid[i][j];
      return `<td class="${i === j ? "mx-diag" : (n > 0 ? "mx-off" : "")}">${n || ""}</td>`;
    }).join("") + `</tr>`
  ).join("");
  return `<div class="mx-axes">${escapeHtml(rowLabel)} / ${escapeHtml(colLabel)}</div>
    <table class="mx-table"><tr><th></th>${head}</tr>${rows}</table>`;
}

function _renderDisagree(view) {
  const dd = _dashData && _dashData.disagreements;
  const body = $("#disagree-body");
  if (!dd || !body) return;
  const plural = (n) => (n !== 1 ? "s" : "");
  // One row per dimension; the matrix opens on hover. Outcomes are split by type:
  // replications have one outcome, reproductions two independent axes.
  const row = (label, n, split, matrix, rowAxis, colAxis) => `<div class="disagree-row">
      <span class="disagree-dim">${label}</span>
      <span class="disagree-count">${n} <span class="disagree-unit">article${plural(n)}</span>
        <span class="disagree-split">${split}</span></span>
      <div class="matrix-popover">${_renderMatrix(matrix, rowAxis, colAxis)}</div>
    </div>`;
  const group = (title) => `<h4 class="disagree-group">${title}</h4>`;
  const note = (n, text) => n
    ? `<p class="disagree-note">${n} article${plural(n)} ${text}</p>` : "";

  if (view === "validator") {
    const v = dd.validator;
    const dim = (label, x) => row(label, (x.validated || 0) + (x.unvalidated || 0),
      `${x.validated} validated · ${x.unvalidated} open · of ${x.records} compared`, x.matrix, "V1 ↓", "V2 →");
    body.innerHTML =
      `<p class="disagree-caption">${v.total_records} articles with both validators · counts = records where V1 and V2 differ</p>` +
      dim("Type", v.type) + dim("Original", v.original) +
      group("Replications") + dim("Outcome", v.replication_outcome) +
      group("Reproductions") + dim("Computation", v.reproduction_computation) +
      dim("Robustness", v.reproduction_robustness) +
      note(v.type_split, `where the validators chose different types ${v.type_split === 1 ? "is" : "are"} compared under Type only.`);
  } else {
    const p = dd.pipeline;
    const dim = (label, x) => row(label, x.count, `of ${x.records} compared`, x.matrix, "Extracted ↓", "Final →");
    body.innerHTML =
      `<p class="disagree-caption">${p.total_validated} validated articles · counts = where the final value differs from the extracted value</p>` +
      dim("Type", p.type) +
      `<div class="disagree-row disagree-row-nomatrix">
        <span class="disagree-dim">Original</span>
        <span class="disagree-count">${p.original.count} <span class="disagree-unit">article${plural(p.original.count)}</span>
          <span class="disagree-split">original DOI corrected</span></span>
      </div>` +
      (p.outcome_quote ? `<div class="disagree-row disagree-row-nomatrix">
        <span class="disagree-dim">Outcome quote</span>
        <span class="disagree-count">${p.outcome_quote.count} <span class="disagree-unit">article${plural(p.outcome_quote.count)}</span>
          <span class="disagree-split">final quote reworded</span></span>
      </div>` : "") +
      group("Replications") + dim("Outcome", p.replication_outcome) +
      group("Reproductions") + dim("Computation", p.reproduction_computation) +
      dim("Robustness", p.reproduction_robustness) +
      note(p.type_changed, `whose type changed ${p.type_changed === 1 ? "is" : "are"} compared under Type only.`);
  }
}

function fmtMin(val) {
  if (val === null || val === undefined) return "—";
  return val < 1 ? `${Math.round(val * 60)}s` : `${val}m`;
}

/* Validator Stats. The rows are kept so the filters in the second header row
   redraw the table without asking the server again. The filters are remembered in
   this browser only; the contributor tick is saved on the server for every admin. */
const _STATS_FILTER_KEY = "flora.admin.statsFilters.v1";
const _STATS_TIER_LABELS = ["—", "⭐ Trusted", "★★ Senior"];
const _STATS_TIER_TITLES = ["Click to promote to Trusted", "Click to promote to Senior", "Click to reset to Regular"];
// Each filter control (data-stats-filter): its kind, and what it reads from a row.
const _STATS_FILTERS = {
  handle:             ["text",   v => v.handle],
  email:              ["text",   v => v.email],
  tier:               ["select", v => String(v.validator_tier)],
  records:            ["number", v => v.total_judgements],
  avg:                ["number", v => v.avg_min],
  median:             ["number", v => v.median_min],
  min:                ["number", v => v.min_min],
  max:                ["number", v => v.max_min],
  flagged:            ["number", v => v.flagged_count],
  approved:           ["number", v => v.approved_count],
  approved_unflagged: ["number", v => v.approved_unflagged_count],
  contributor:        ["select", v => (v.flora_contributor ? "yes" : "no")],
};
let _adminStatsRows = null;             // null until the first answer
let _adminStatsShown = 0;
let _adminStatsInviteMin = 20;          // the server's bar, from the payload
const _adminStatsPending = new Map();   // validator id -> the tick waiting for the server

function _statsFilterControls() {
  return [...document.querySelectorAll("#admin-stats-table [data-stats-filter]")];
}

function _statsFilterState() {
  const state = {};
  for (const el of _statsFilterControls()) if (el.value.trim()) state[el.dataset.statsFilter] = el.value.trim();
  return state;
}

// "20" means at least 20; a leading <=, <, =, >= or > (or ≤, ≥) says otherwise. A
// row without the value (no timed records) matches no number.
function _statsNumberTest(text) {
  const m = /^(<=|>=|<|>|=|≤|≥)?\s*(-?\d+(?:[.,]\d+)?)$/.exec(text);
  if (!m) return null;
  const n = Number(m[2].replace(",", "."));
  const op = { "≤": "<=", "≥": ">=" }[m[1]] || m[1] || ">=";
  return (x) => {
    if (x === null || x === undefined || x === "") return false;
    const y = Number(x);
    return op === "<=" ? y <= n : op === "<" ? y < n : op === "=" ? y === n : op === ">" ? y > n : y >= n;
  };
}

// The tests the filled-in controls ask for. A number the field cannot read is marked
// invalid and left out, so a half-typed "<" does not empty the table.
function _statsFilterTests() {
  const tests = [];
  for (const el of _statsFilterControls()) {
    const [kind, read] = _STATS_FILTERS[el.dataset.statsFilter] || [];
    const text = el.value.trim();
    let test = null;
    if (kind && text) {
      if (kind === "text") {
        const needle = text.toLowerCase();
        test = (v) => String(read(v) ?? "").toLowerCase().includes(needle);
      } else if (kind === "select") {
        test = (v) => read(v) === text;
      } else {
        const matches = _statsNumberTest(text);
        if (matches) test = (v) => matches(read(v));
      }
    }
    const invalid = kind === "number" && text !== "" && !test;
    el.classList.toggle("is-invalid", invalid);
    if (invalid) el.setAttribute("aria-invalid", "true"); else el.removeAttribute("aria-invalid");
    if (test) tests.push(test);
  }
  return tests;
}

function _saveStatsFilters() {
  try { localStorage.setItem(_STATS_FILTER_KEY, JSON.stringify(_statsFilterState())); } catch { /* the filters still work */ }
}

// Only known filters with string values, and only options a select has.
function _restoreStatsFilters() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(_STATS_FILTER_KEY) || "null"); } catch { return; }
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return;
  for (const el of _statsFilterControls()) {
    const key = el.dataset.statsFilter;
    if (!Object.prototype.hasOwnProperty.call(saved, key) || typeof saved[key] !== "string") continue;
    if (el.tagName === "SELECT" && ![...el.options].some((o) => o.value === saved[key])) continue;
    el.value = saved[key];
  }
}

function _applyStatsFilters(state) {
  for (const el of _statsFilterControls()) el.value = state[el.dataset.statsFilter] || "";
  _saveStatsFilters();
  _renderAdminStatsRows();
}

function _statsReadyPreset() {
  return { approved_unflagged: String(_adminStatsInviteMin), contributor: "no" };
}

function _statsReadyToInvite(v) {
  return !v.flora_contributor && Number(v.approved_unflagged_count) >= _adminStatsInviteMin;
}

function _updateAdminStatsCounts() {
  const rows = _adminStatsRows || [];
  $("#admin-stats-ready-count").textContent = String(rows.filter(_statsReadyToInvite).length);
  $("#admin-stats-showing").textContent = `Showing ${_adminStatsShown} of ${rows.length}`;
}

function _contributorTitle(v) {
  if (!v.flora_contributor) return "";
  const when = v.flora_contributor_at
    ? new Date(v.flora_contributor_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
    : "";
  return "Marked" + (v.flora_contributor_by ? ` by ${v.flora_contributor_by}` : "") + (when ? ` on ${when}` : "");
}

function _adminStatsRowHtml(v, i) {
  const e = escapeHtml;
  const tier = [0, 1, 2].includes(v.validator_tier) ? v.validator_tier : 0;
  const ticked = _adminStatsPending.has(v.id) ? _adminStatsPending.get(v.id) : !!v.flora_contributor;
  const tickTitle = _contributorTitle(v);
  return `
    <tr data-id="${e(v.id)}">
      <td class="admin-cell-num">${i + 1}</td>
      <td><strong class="validator-name-cell">${e(v.handle)}</strong></td>
      <td class="admin-email-cell"${v.email ? ` title="${e(v.email)}"` : ""}>${v.email ? e(v.email) : '<span class="admin-email-none">—</span>'}</td>
      <td>
        <button class="tier-cycle-btn" data-id="${e(v.id)}" data-tier="${tier}" title="${e(_STATS_TIER_TITLES[tier])}">
          ${e(_STATS_TIER_LABELS[tier])}
        </button>
      </td>
      <td style="color:var(--muted);font-size:0.8rem">${v.joined ? e(new Date(v.joined).toLocaleDateString("en-GB", {day:"numeric",month:"short",year:"numeric"})) : "—"}</td>
      <td>${e(v.total_judgements)}</td>
      <td class="admin-time-cell">${e(fmtMin(v.avg_min))}</td>
      <td class="admin-time-cell">${e(fmtMin(v.median_min))}</td>
      <td class="admin-time-cell" style="color:var(--green)">${e(fmtMin(v.min_min))}</td>
      <td class="admin-time-cell" style="color:var(--muted)">${e(fmtMin(v.max_min))}</td>
      <td class="admin-flag-cell">${v.flagged_count > 0 ? `<span class="flag-count-badge" data-validator-id="${e(v.id)}" data-handle="${e(v.handle)}">🚩 ${e(v.flagged_count)}</span>` : "—"}</td>
      <td class="admin-approved-cell" style="color:var(--green);font-weight:600">${v.approved_count > 0 ? e(v.approved_count) : "—"}</td>
      <td class="admin-approved-cell" style="color:var(--green);font-weight:600">${v.approved_unflagged_count > 0 ? e(v.approved_unflagged_count) : "—"}</td>
      <td class="admin-contrib-cell"><input type="checkbox" class="contributor-toggle" data-id="${e(v.id)}"${ticked ? " checked" : ""}${_adminStatsPending.has(v.id) ? " disabled" : ""} aria-label="${e(v.handle)} is a FLoRA contributor"${tickTitle ? ` title="${e(tickTitle)}"` : ""}></td>
      <td style="font-size:0.78rem;color:var(--muted)">${v.last_login_at ? e(new Date(v.last_login_at).toLocaleString("en-GB", {day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"})) : "—"}</td>
      <td><button class="compose-msg-btn ghost-btn" data-id="${e(v.id)}" data-handle="${e(v.handle)}" title="Send message to ${e(v.handle)}">✉</button></td>
    </tr>`;
}

function renderAdminStats(validators, inviteMin) {
  _adminStatsRows = Array.isArray(validators) ? validators : [];
  if (Number.isFinite(inviteMin)) _adminStatsInviteMin = inviteMin;
  _renderAdminStatsRows();
}

// Redraws the body from the kept rows through the filters. The filters sit in the
// static header, so typing in one keeps its focus.
function _renderAdminStatsRows() {
  if (!_adminStatsRows) return;
  const body = $("#admin-stats-body");
  const all = _adminStatsRows;
  const tests = _statsFilterTests();
  const shown = all.filter((v) => tests.every((t) => t(v)));
  $("#admin-stats-empty").classList.toggle("hidden", all.length > 0);
  $("#admin-stats-nomatch").classList.toggle("hidden", !all.length || shown.length > 0);
  $("#admin-stats-ready").classList.toggle("active",
    JSON.stringify(_statsFilterState()) === JSON.stringify(_statsReadyPreset()));
  body.innerHTML = shown.map(_adminStatsRowHtml).join("");
  _adminStatsShown = shown.length;
  _updateAdminStatsCounts();

  body.querySelectorAll(".tier-cycle-btn").forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      const next = (parseInt(btn.dataset.tier) + 1) % 3;
      try {
        const data = await adminApi(`/validators/${btn.dataset.id}/set-tier`, "POST", { tier: next });
        const row = (_adminStatsRows || []).find((v) => v.id === Number(btn.dataset.id));
        if (row) row.validator_tier = data.validator_tier;
        btn.dataset.tier = data.validator_tier;
        btn.textContent  = _STATS_TIER_LABELS[data.validator_tier];
        btn.title        = _STATS_TIER_TITLES[data.validator_tier];
      } catch (e) { await showAlert(e.message); }
      btn.disabled = false;
    };
  });

  body.querySelectorAll(".compose-msg-btn").forEach((btn) => {
    btn.onclick = () => openComposeDialog(parseInt(btn.dataset.id), btn.dataset.handle);
  });

  body.querySelectorAll(".flag-count-badge[data-validator-id]").forEach((badge) => {
    badge.style.cursor = "pointer";
    badge.onclick = () => openValidatorFlagsModal(parseInt(badge.dataset.validatorId), badge.dataset.handle);
  });
}

// Saves the tick as it stands. The table is not filtered again afterwards, so a
// row ticked by mistake under "Ready to invite" stays to be unticked; the counts move.
async function _setContributor(box) {
  const id = Number(box.dataset.id);
  const wanted = box.checked;
  _adminStatsPending.set(id, wanted);
  // Disabling drops keyboard focus; it is put back below unless the admin moved on.
  const hadFocus = document.activeElement === box;
  box.disabled = true;
  let failure = null;
  try {
    const data = await adminApi(`/validators/${id}/contributor`, "POST", { contributor: wanted });
    const saved = (_adminStatsRows || []).find((v) => v.id === id);
    if (saved) {
      saved.flora_contributor    = !!data.flora_contributor;
      saved.flora_contributor_at = data.flora_contributor_at || null;
      saved.flora_contributor_by = data.flora_contributor_by || null;
    }
  } catch (e) { failure = e; }
  _adminStatsPending.delete(id);
  // The filters may have redrawn the table meanwhile: update the box it shows now.
  const row = (_adminStatsRows || []).find((v) => v.id === id);
  const current = $(`#admin-stats-body .contributor-toggle[data-id="${id}"]`);
  if (current) {
    current.checked = row ? !!row.flora_contributor : (failure ? !wanted : wanted);
    const title = row ? _contributorTitle(row) : "";
    if (title) current.title = title; else current.removeAttribute("title");
    current.disabled = false;
    if (hadFocus && (document.activeElement === document.body || !document.activeElement)) current.focus();
  }
  _updateAdminStatsCounts();
  if (failure) await showAlert(failure.message);
}

// Bound once: the controls and the body are static, only the rows are redrawn.
(() => {
  const table = $("#admin-stats-table");
  if (!table) return;
  _restoreStatsFilters();
  const onFilter = (e) => {
    if (!e.target.matches("[data-stats-filter]")) return;
    // A select answers on change, a text box on every keystroke.
    if ((e.type === "change") !== (e.target.tagName === "SELECT")) return;
    _saveStatsFilters();
    _renderAdminStatsRows();
  };
  table.tHead.addEventListener("input", onFilter);
  table.tHead.addEventListener("change", onFilter);
  $("#admin-stats-body").addEventListener("change", (e) => {
    if (e.target.matches(".contributor-toggle")) _setContributor(e.target);
  });
  $("#admin-stats-clear").addEventListener("click", () => _applyStatsFilters({}));
  $("#admin-stats-ready").addEventListener("click", () => _applyStatsFilters(_statsReadyPreset()));
})();

async function openValidatorFlagsModal(validatorId, handle) {
  const modal = $("#validator-flags-modal");
  const body  = $("#vflags-body");
  const title = $("#vflags-title");
  if (!modal) return;

  title.textContent = `Flagged items — ${handle}`;
  body.innerHTML = '<p class="admin-loading">Loading…</p>';
  modal.classList.remove("hidden");
  document.body.style.overflow = "hidden";

  try {
    const data = await adminApi(`/validators/${validatorId}/flagged`);
    const items = data.items;
    if (!items.length) {
      body.innerHTML = '<p class="admin-loading">No flagged items.</p>';
      return;
    }
    const fmtDate = (iso) => iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—";
    body.innerHTML = `
      <table class="admin-table vflags-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Record</th>
            <th>Year</th>
            <th>Outcome</th>
            <th>Status</th>
            <th>Flag reason</th>
            <th>Judged</th>
          </tr>
        </thead>
        <tbody>
          ${items.map((item, i) => `
            <tr class="vflags-row" data-record-id="${escapeHtml(item.record_id)}">
              <td class="admin-cell-num">${i + 1}</td>
              <td class="vflags-title" title="${escapeHtml(item.title_r || "")}">
                ${escapeHtml((item.title_r || item.record_id).slice(0, 60))}${(item.title_r || "").length > 60 ? "…" : ""}
              </td>
              <td style="font-size:0.8rem;color:var(--muted)">${item.year_r || "—"}</td>
              <td style="font-size:0.8rem">${escapeHtml(fmtOutcome(item.outcome) || "—")}</td>
              <td>${(() => { const s = STATUS_LABELS[item.validation_status] || { text: item.validation_status || "—", cls: "" }; return `<span class="admin-status ${s.cls}">${escapeHtml(s.text)}</span>`; })()}</td>
              <td class="vflags-reason">${item.flag_reason ? escapeHtml(item.flag_reason) : '<span style="color:var(--muted)">—</span>'}</td>
              <td style="font-size:0.78rem;color:var(--muted);white-space:nowrap">${fmtDate(item.validated_at)}</td>
            </tr>`).join("")}
        </tbody>
      </table>`;

    body.querySelectorAll(".vflags-row").forEach(row => {
      row.style.cursor = "pointer";
      row.title = "Open record detail";
      row.addEventListener("click", () => {
        body.querySelectorAll(".vflags-row").forEach(r => r.classList.remove("vflags-row-active"));
        row.classList.add("vflags-row-active");
        openAdminDetail(row.dataset.recordId);
      });
    });
  } catch (e) {
    body.innerHTML = `<p class="admin-loading">Error: ${escapeHtml(e.message)}</p>`;
  }
}

$("#vflags-close")?.addEventListener("click", () => {
  $("#validator-flags-modal").classList.add("hidden");
  document.body.style.overflow = "";
});

onBackdropClick($("#validator-flags-modal"), (e) => {
  e.currentTarget.classList.add("hidden");
  document.body.style.overflow = "";
});

// After an admin message: whether the validator was emailed about it too. Stays up
// longer than other toasts, because it is a sentence to read.
function showSentNotice(resp) {
  const text = resp.broadcast
    ? `Message sent to ${resp.sent} validators in the app (no emails).`
    : {
        sent: "Message sent. The validator was emailed.",
        no_email: "Message sent. No email on file, so they will only see it in the app.",
        failed: "Message sent, but the email could not be delivered.",
        off: "Message sent. Email is not set up on this server.",
      }[resp.email_notice] || "Message sent.";
  showToast(text, undefined, 5000);
}

async function openComposeDialog(validatorId, handle) {
  const rawHtml = `
    <p style="text-align:left;margin-bottom:0.75rem;font-size:0.88rem;color:var(--muted)">To: <strong>${escapeHtml(handle)}</strong></p>
    <label style="display:block;text-align:left;margin-bottom:0.25rem;font-size:0.85rem;color:var(--ink-soft)">Subject</label>
    <input id="compose-subject" type="text" style="width:100%;box-sizing:border-box;padding:0.45rem 0.6rem;border:1px solid var(--border);border-radius:6px;font-family:inherit;font-size:0.9rem;margin-bottom:0.75rem" placeholder="e.g. Feedback on your recent judgement">
    <label style="display:block;text-align:left;margin-bottom:0.25rem;font-size:0.85rem;color:var(--ink-soft)">Message</label>
    <textarea id="compose-body" rows="4" style="width:100%;box-sizing:border-box;padding:0.5rem;border:1px solid var(--border);border-radius:6px;font-family:inherit;font-size:0.9rem;resize:vertical" placeholder="Write your message here…"></textarea>`;
  const confirmed = await showDialog({
    icon: "✉",
    title: "Send message",
    message: rawHtml,
    rawHtml: true,
    buttons: [
      { label: "Cancel", value: false },
      { label: "Send →", value: true, primary: true },
    ],
    layout: "row",
  });
  if (!confirmed) return;
  const subject = ($("#compose-subject")?.value || "").trim();
  const body = ($("#compose-body")?.value || "").trim();
  if (!subject || !body) { await showAlert("Subject and message are both required."); return; }
  try {
    showSentNotice(await adminApi("/message", "POST", { validator_id: validatorId, subject, body }));
  } catch (e) {
    await showAlert("Failed to send: " + e.message);
  }
}

/* ---------- Admin messages tab ---------- */

let _adminMsgSelectedId = null;

function _fmtRelTime(date) {
  const diff = Date.now() - date.getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 2)   return "just now";
  if (mins < 60)  return `${mins}m ago`;
  const hrs = Math.floor(diff / 3600000);
  if (hrs < 24)   return `${hrs}h ago`;
  const days = Math.floor(diff / 86400000);
  if (days < 7)   return `${days}d ago`;
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

async function fetchAdminMessages() {
  const list = $("#msg-convo-list");
  if (!list) return;
  list.innerHTML = '<p class="admin-loading">Loading…</p>';
  _ensureValidatorList(); // prefetch for compose
  try {
    const data = await adminApi("/messages");
    renderAdminConversations(data.conversations);
    _updateAdminMsgBadge(data.conversations);
  } catch (e) {
    list.innerHTML = `<p class="admin-loading">Error: ${escapeHtml(e.message)}</p>`;
  }
}

function _updateAdminMsgBadge(conversations) {
  const badge = $("#admin-msg-badge");
  if (!badge) return;
  const total = (conversations || []).reduce((s, c) => s + (c.unread_count || 0), 0);
  if (total > 0) {
    badge.textContent = total > 99 ? "99+" : String(total);
    badge.classList.remove("hidden");
  } else {
    badge.classList.add("hidden");
  }
}

const _msgEmail = (email) => email
  ? `<span class="msg-email">${escapeHtml(email)}</span>`
  : `<span class="msg-email msg-email-none">no email on file</span>`;

function renderAdminConversations(conversations) {
  const list = $("#msg-convo-list");
  if (!list) return;
  if (!conversations.length) {
    list.innerHTML = '<p class="inbox-empty">No messages yet.</p>';
    return;
  }
  list.innerHTML = conversations.map(c => {
    const hasUnread  = c.unread_count > 0;
    const isSelected = c.thread_id === _adminMsgSelectedId;
    const time = c.last_activity ? _fmtRelTime(new Date(c.last_activity)) : "";
    const arrow = c.last_direction === "inbound" ? "↩ " : "";
    const preview = arrow + escapeHtml(c.preview || "");
    return `<div class="msg-convo-row${isSelected ? " msg-convo-active" : ""}${hasUnread ? " msg-convo-unread" : ""}"
              data-id="${c.thread_id}">
      ${hasUnread ? `<span class="msg-convo-dot" title="${c.unread_count} unread">●</span>` : ""}
      <div class="msg-convo-row-top">
        <span class="msg-convo-subject">${escapeHtml(c.subject || "(no subject)")}</span>
        <span class="msg-convo-time">${time}</span>
      </div>
      <div class="msg-convo-row-meta">
        <span class="msg-convo-validator">${escapeHtml(c.validator_handle)}</span>
        ${_msgEmail(c.validator_email)}
        ${c.admin_name ? `<span class="msg-convo-admin-tag">via ${escapeHtml(c.admin_name)}</span>` : ""}
      </div>
      <div class="msg-convo-preview">${preview}</div>
    </div>`;
  }).join("");

  list.querySelectorAll(".msg-convo-row").forEach(row => {
    row.addEventListener("click", () => {
      _adminMsgSelectedId = parseInt(row.dataset.id);
      list.querySelectorAll(".msg-convo-row").forEach(r => r.classList.toggle("msg-convo-active", r === row));
      openThread(parseInt(row.dataset.id));
    });
  });

  if (_adminMsgSelectedId) {
    const selected = list.querySelector(`.msg-convo-row[data-id="${_adminMsgSelectedId}"]`);
    if (selected) selected.classList.add("msg-convo-active");
  }
}

async function openThread(threadId) {
  const panel = $("#msg-thread-panel");
  if (!panel) return;
  panel.innerHTML = '<p class="admin-loading">Loading…</p>';
  try {
    const data = await adminApi(`/thread/${threadId}?mark_read=1`);
    renderConversationThread(data.messages, data.handle, data.subject, data.admin_name, threadId, data.validator_email);
    const listData = await adminApi("/messages");
    renderAdminConversations(listData.conversations);
    _updateAdminMsgBadge(listData.conversations);
  } catch (e) {
    panel.innerHTML = `<p class="admin-loading">Error: ${escapeHtml(e.message)}</p>`;
  }
}

function renderConversationThread(messages, handle, subject, adminName, threadId, email) {
  const panel = $("#msg-thread-panel");
  if (!panel) return;
  const fmtFull = (iso) => new Date(iso).toLocaleString("en-GB", {
    day: "numeric", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  });
  panel.innerHTML = `
    <div class="msg-thread-header">
      <div class="msg-thread-subject">${escapeHtml(subject || "(no subject)")}</div>
      <div class="msg-thread-meta">
        <span class="msg-thread-validator">${escapeHtml(handle)}</span>
        ${_msgEmail(email)}
        ${adminName ? `<span class="msg-thread-admin">· via ${escapeHtml(adminName)}</span>` : ""}
      </div>
    </div>
    <div class="msg-bubbles-wrap" id="msg-bubbles-wrap">
      ${messages.length === 0
        ? `<p class="msg-bubbles-empty">No messages yet.</p>`
        : messages.map(msg => {
          const isOut  = msg.direction === "outbound";
          const sender = isOut ? (msg.sent_by || adminName || "Admin") : escapeHtml(handle);
          return `<div class="msg-bubble ${isOut ? "msg-bubble-out" : "msg-bubble-in"}">
            <div class="msg-bubble-body">${escapeHtml(msg.body).replace(/\n/g, "<br>")}</div>
            <div class="msg-bubble-meta">${escapeHtml(sender)} · ${fmtFull(msg.sent_at)}</div>
          </div>`;
        }).join("")}
    </div>
    <div class="msg-reply-bar">
      <textarea class="msg-reply-input" placeholder="Write a reply to ${escapeHtml(handle)}…" rows="1"></textarea>
      <button class="msg-reply-send btn-primary">Send</button>
    </div>`;

  const wrap     = panel.querySelector("#msg-bubbles-wrap");
  const textarea = panel.querySelector(".msg-reply-input");
  const sendBtn  = panel.querySelector(".msg-reply-send");

  if (wrap) wrap.scrollTop = wrap.scrollHeight;

  // Auto-grow textarea
  textarea.addEventListener("input", () => {
    textarea.style.height = "auto";
    textarea.style.height = Math.min(textarea.scrollHeight, 120) + "px";
  });

  const doSend = async () => {
    const text = textarea.value.trim();
    if (!text) return;
    sendBtn.disabled = true;
    textarea.disabled = true;
    try {
      const res = await adminApi(`/thread/${threadId}/reply`, "POST", { body: text });
      textarea.value = "";
      textarea.style.height = "auto";
      textarea.disabled = false;
      // Remove empty-state placeholder if present
      wrap.querySelector(".msg-bubbles-empty")?.remove();
      // Append bubble immediately
      const bubble = document.createElement("div");
      bubble.className = "msg-bubble msg-bubble-out";
      bubble.innerHTML = `
        <div class="msg-bubble-body">${escapeHtml(text).replace(/\n/g, "<br>")}</div>
        <div class="msg-bubble-meta">${escapeHtml(_adminHandle || "Admin")} · ${fmtFull(res.sent_at)}</div>`;
      wrap.appendChild(bubble);
      wrap.scrollTop = wrap.scrollHeight;
      showSentNotice(res);
      // Refresh conversation list so preview updates
      adminApi("/messages").then(d => {
        renderAdminConversations(d.conversations);
        _updateAdminMsgBadge(d.conversations);
      }).catch(() => {});
    } catch (e) {
      await showAlert("Failed to send: " + e.message);
      textarea.disabled = false;
    }
    sendBtn.disabled = false;
    textarea.focus();
  };

  sendBtn.addEventListener("click", doSend);
  textarea.addEventListener("keydown", e => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) doSend();
  });
}

/* ---------- Admins management ---------- */
async function fetchAdminAdmins() {
  const list = $("#admin-admins-list");
  list.innerHTML = '<p class="admin-loading">Loading…</p>';
  try {
    const [data, vdata] = await Promise.all([
      adminApi("/admins"),
      _adminTrusted ? adminApi("/validators") : Promise.resolve({ validators: [] }),
    ]);
    renderAdminAdmins(data.admins, vdata.validators || []);
  } catch (e) {
    list.innerHTML = `<p class="admin-loading">Error: ${e.message}</p>`;
  }
}

function renderAdminAdmins(admins, validators = []) {
  const list = $("#admin-admins-list");
  if (!admins.length) {
    list.innerHTML = '<p class="admin-loading">No admin accounts found.</p>';
    return;
  }
  list.innerHTML = `
    <table class="admin-table">
      <thead><tr><th>#</th><th>Handle</th><th>Trusted <span class="col-help" title="Trusted admins can add and remove other admin accounts.">?</span></th><th>Validator account <span class="col-help" title="The same person's validator account. An admin who validated an entry may decide it only when the other validator agreed with them; unlinked accounts can't be checked.">?</span></th><th>Created</th><th></th></tr></thead>
      <tbody>
        ${admins.map((a, i) => {
          const isYou = a.handle === _adminHandle;
          const trustedCell = _adminTrusted && !isYou
            ? `<button class="trust-toggle-btn ${a.trusted ? "trusted" : ""} admin-toggle-trusted-btn"
                       data-id="${a.id}"
                       title="${a.trusted ? "Trusted — click to revoke" : "Click to mark as trusted"}">
                 ${a.trusted ? "⭐ Trusted" : "—"}
               </button>`
            : a.trusted ? '<span style="color:var(--muted);font-size:0.85rem">⭐ Trusted</span>' : '<span style="color:var(--muted)">—</span>';
          // Never on your own row: the server refuses it too, so a hijacked
          // session cannot mint itself a password.
          const actions = _adminTrusted && !isYou
            ? `<button class="ghost-btn admin-send-link-btn" data-id="${a.id}" style="font-size:0.8rem">${a.has_password === false ? "Resend invite" : "Send reset link"}</button>
               <button class="ghost-btn admin-delete-admin-btn" data-id="${a.id}" style="color:var(--muted);font-size:0.8rem">Remove</button>`
            : "";
          // Nobody sets the link on their own account: another trusted admin does
          // (the server refuses it too), so nobody can lift the rule from themselves.
          const current = a.validator_handle
            ? `<span class="admin-link-current">${escapeHtml(a.validator_handle)}</span>`
            : '<span class="admin-link-none">not linked</span>';
          const canLink = _adminTrusted && validators.length && !isYou;
          const selected = a.validator_id ?? a.suggested_validator_id ?? "";
          const linkCell = canLink
            ? `<div class="admin-link-controls">${current}
               <select class="admin-select admin-link-select" id="admin-link-sel-${a.id}" aria-label="Validator account for ${escapeHtml(a.handle)}">
                 <option value="">— none —</option>
                 ${validators.map((v) => `<option value="${v.id}" ${String(v.id) === String(selected) ? "selected" : ""}>${escapeHtml(v.handle)}</option>`).join("")}
               </select>
               <button class="ghost-btn admin-link-save-btn" data-id="${a.id}">${a.validator_id ? "Change" : "Link"}</button>
               ${!a.validator_id && a.suggested_validator_handle ? `<span class="chk-na-note">suggested: ${escapeHtml(a.suggested_validator_handle)}</span>` : ""}</div>`
            : current + (!a.validator_id && a.suggested_validator_handle
                ? ` <span class="chk-na-note">likely ${escapeHtml(a.suggested_validator_handle)}</span>` : "");
          return `<tr>
            <td class="admin-cell-num">${i + 1}</td>
            <td><strong>${escapeHtml(a.handle)}</strong>${isYou ? ' <span style="color:var(--muted);font-size:0.8rem">(you)</span>' : ""}</td>
            <td>${trustedCell}</td>
            <td class="admin-link-cell">${linkCell}</td>
            <td style="color:var(--muted);font-size:0.8rem">${a.joined || "—"}</td>
            <td>${actions}</td>
          </tr>`;
        }).join("")}
      </tbody>
    </table>
  `;

  list.querySelectorAll(".admin-link-save-btn").forEach((btn) => {
    btn.onclick = async () => {
      const value = $(`#admin-link-sel-${btn.dataset.id}`)?.value || "";
      btn.disabled = true;
      try {
        const data = await adminApi(`/admins/${btn.dataset.id}/validator`, "POST",
                                    { validator_id: value ? Number(value) : null });
        showToast(data.validator_handle
          ? `${data.handle} linked to validator ${data.validator_handle}.`
          : `${data.handle} is no longer linked to a validator account.`);
        fetchAdminAdmins();
      } catch (e) {
        btn.disabled = false;
        await showAlert("Error: " + e.message);
      }
    };
  });

  list.querySelectorAll(".admin-toggle-trusted-btn").forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        const data = await adminApi(`/admins/${btn.dataset.id}/toggle-trusted`, "POST");
        btn.classList.toggle("trusted", data.trusted);
        btn.textContent = data.trusted ? "⭐ Trusted" : "—";
        btn.title = data.trusted ? "Trusted — click to revoke" : "Click to mark as trusted";
      } catch (e) { await showAlert(e.message); }
      btn.disabled = false;
    };
  });

  const adminsById = new Map(admins.map((a) => [String(a.id), a]));
  list.querySelectorAll(".admin-send-link-btn").forEach((btn) => {
    btn.onclick = () => sendAdminLink(adminsById.get(btn.dataset.id), btn);
  });

  list.querySelectorAll(".admin-delete-admin-btn").forEach((btn) => {
    btn.onclick = async () => {
      const confirmed = await showConfirm("Remove this admin account? They will no longer be able to sign in.");
      if (!confirmed) return;
      btn.disabled = true;
      try {
        await adminApi(`/admins/${btn.dataset.id}`, "DELETE");
        fetchAdminAdmins();
      } catch (e) {
        await showAlert("Error: " + e.message);
        btn.disabled = false;
      }
    };
  });

  // Show/hide add-admin form based on trusted status
  const addForm = $("#admin-add-form");
  if (addForm) addForm.style.display = _adminTrusted ? "" : "none";
  const noTrustMsg = $("#admin-no-trust-msg");
  if (noTrustMsg) noTrustMsg.style.display = _adminTrusted ? "none" : "";
}

/* A trusted admin sends another admin a password reset link, or a fresh
   invitation when the account has never had a password. The server sends it
   only to the address on file, so nobody can redirect someone else's recovery.
   An address is asked for here only when the account has none, and the server
   saves it to the account only once the link is used from that inbox. */
async function sendAdminLink(a, btn) {
  if (!a) return;
  const invite = a.has_password === false;
  const what = invite ? "a fresh invitation" : "a password reset link";
  const title = invite ? "Resend invitation" : "Send reset link";
  const buttons = [
    { label: "Cancel", value: false },
    { label: "Send", value: true, primary: true },
  ];
  let email = null;
  if (a.has_email) {
    const ok = await showDialog({
      title,
      message: `Send ${what} for <strong>${escapeHtml(a.handle)}</strong> to ` +
               `<strong>${escapeHtml(a.email || "the address on file")}</strong>? ` +
               "Any earlier link of this kind stops working.",
      rawHtml: true,
      buttons,
      layout: "row",
    });
    if (!ok) return;
  } else {
    const pending = showDialog({
      title,
      message: `
        <p style="text-align:left;margin-bottom:0.75rem;font-size:0.9rem"><strong>${escapeHtml(a.handle)}</strong> has no email address on file. Where should ${what} go?</p>
        <label for="admin-link-email" style="display:block;text-align:left;margin-bottom:0.25rem;font-size:0.85rem;color:var(--ink-soft)">Email</label>
        <input id="admin-link-email" type="email" autocomplete="off" style="width:100%;box-sizing:border-box;padding:0.45rem 0.6rem;border:1px solid var(--border);border-radius:6px;font-family:inherit;font-size:0.9rem" placeholder="name@example.org">
        <p style="text-align:left;margin-top:0.5rem;font-size:0.8rem;color:var(--muted)">It is saved to the account only once the link is used, so a typo can be fixed by sending again.</p>`,
      rawHtml: true,
      buttons,
      layout: "row",
    });
    // The dialog is in the page as soon as showDialog returns; Enter sends.
    const input = $("#admin-link-email");
    if (input) {
      input.focus();
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") $("#dialog-buttons .btn-primary")?.click();
      });
    }
    if (!(await pending)) return;
    email = ($("#admin-link-email")?.value || "").trim();
    if (!email) { await showAlert("Enter an email address to send the link to."); return; }
  }

  btn.disabled = true;
  try {
    const result = await adminApi("/invite/resend", "POST",
                                  email ? { admin_id: a.id, email } : { admin_id: a.id });
    // showToast and a plain showDialog write textContent, so nothing is escaped
    // there; escaping would print the entities.
    if (result.emailed) {
      showToast(`${invite ? "Invitation" : "Reset link"} sent to ${result.email}. ` +
                `It expires in ${result.expires_in_hours} hours.`);
    } else {
      // The server could not send the mail, so it handed the link back once.
      await showDialog({
        title: invite ? "Invitation could not be emailed" : "Reset link could not be emailed",
        message: `${result.warning}\n\n${result.link_url}`,
        buttons: [{ label: "Copy and close", value: true, primary: true }],
      });
      try { await navigator.clipboard.writeText(result.link_url); } catch {}
    }
  } catch (e) {
    await showAlert("Error: " + e.message);
  }
  btn.disabled = false;
}

/* ---------- Admin broadcast banner ---------- */
async function fetchAdminBannerStatus() {
  const statusEl = $("#admin-banner-status");
  const msgEl    = $("#admin-banner-msg");
  if (!statusEl) return;
  try {
    const data = await (await fetch("/api/banner")).json();
    if (data.active && data.message) {
      statusEl.innerHTML = `<span style="color:var(--red)">● Live</span>: shown to all users`;
      if (msgEl) msgEl.value = data.message;
    } else {
      statusEl.innerHTML = `<span style="color:var(--muted)">○ Off</span>: no banner shown`;
      if (msgEl) msgEl.value = "";
    }
  } catch (_) {
    if (statusEl) statusEl.textContent = "Could not load banner status.";
  }
}

async function saveAdminBanner(active) {
  const msgEl = $("#admin-banner-msg");
  const msg   = msgEl ? msgEl.value.trim() : "";
  if (active && !msg) {
    await showAlert("Enter a message before sending.");
    return;
  }
  try {
    await adminApi("/banner", "POST", { message: msg, active });
    await fetchAdminBannerStatus();
    showToast(active ? "Banner sent to all users." : "Banner cleared.");
  } catch (e) {
    await showAlert(e.message);
  }
}

async function addAdminAccount() {
  const handle = $("#new-admin-handle").value.trim();
  const email  = $("#new-admin-email").value.trim();
  if (!handle) { await showAlert("Enter a handle for the new admin."); return; }
  if (!email)  { await showAlert("Enter an email address for the invitation."); return; }
  const btn = $("#add-admin-btn");
  btn.disabled = true;
  try {
    const result = await adminApi("/admins", "POST", { handle, email });
    $("#new-admin-handle").value = "";
    $("#new-admin-email").value  = "";
    fetchAdminAdmins();
    if (result.invite_emailed) {
      showToast(`Invitation sent to ${email}. It expires in ${result.expires_in_hours} hours.`);
    } else {
      // The server could not send the mail, so it handed the link back once.
      // Show it rather than leaving the new admin with no way in.
      await showDialog({
        title: "Invitation could not be emailed",
        message: `${result.warning}\n\n${result.invite_url}`,
        buttons: [{ label: "Copy and close", value: true, primary: true }],
      });
      try { await navigator.clipboard.writeText(result.invite_url); } catch {}
    }
  } catch (e) {
    await showAlert("Error: " + e.message);
  }
  btn.disabled = false;
}

// ── Compose new admin message ────────────────────────────────────────────────

let _allValidators = [];

async function _ensureValidatorList() {
  if (_allValidators.length) return;
  try {
    const data = await adminApi("/validators");
    _allValidators = data.validators || [];
  } catch (_) {}
}

let _composeOutsideClick = null;   // single document click-outside handler for the picker

function openComposePanel() {
  const panel = $("#msg-thread-panel");
  if (!panel) return;
  _ensureValidatorList().then(() => {
    panel.innerHTML = `
      <div class="msg-compose-panel">
        <div class="msg-compose-header">
          <span class="msg-compose-title">New Message</span>
          <button class="msg-compose-cancel ghost-btn" id="msg-compose-cancel">Cancel</button>
        </div>
        <div class="msg-compose-field">
          <label class="msg-compose-label">To</label>
          <div class="msg-validator-picker" id="msg-validator-picker">
            <input type="text" class="msg-validator-search" id="msg-validator-search"
                   placeholder="Search validators…" autocomplete="off" />
            <div class="msg-validator-dropdown hidden" id="msg-validator-dropdown"></div>
          </div>
        </div>
        <div class="msg-compose-field">
          <label class="msg-compose-label">Subject</label>
          <input type="text" class="msg-compose-input" id="msg-compose-subject" placeholder="Subject…" maxlength="200" />
        </div>
        <div class="msg-compose-field msg-compose-field-grow">
          <label class="msg-compose-label">Message</label>
          <textarea class="msg-compose-textarea" id="msg-compose-body" placeholder="Write your message…" rows="6"></textarea>
        </div>
        <div class="msg-compose-actions">
          <button class="msg-compose-send" id="msg-compose-send">Send</button>
        </div>
      </div>`;

    let _selectedValidator = null;

    const searchEl  = $("#msg-validator-search");
    const dropdown  = $("#msg-validator-dropdown");

    function renderDropdown(query) {
      const q = query.trim().toLowerCase();
      const matches = q
        ? _allValidators.filter(v => v.handle.toLowerCase().includes(q) || (v.email || "").toLowerCase().includes(q))
        : _allValidators.slice(0, 50);
      // Pinned "All validators" broadcast option — shown when not searching or
      // when the query matches "all".
      const showAll = !q || "all validators".includes(q);
      const allItem = showAll
        ? `<div class="msg-vdrop-item msg-vdrop-all" data-id="all" data-handle="All validators">
             <span class="msg-vdrop-handle">📢 All validators</span>
             <span class="msg-vdrop-email">Send to every validator at once</span>
           </div>`
        : "";
      if (!matches.length && !allItem) {
        dropdown.innerHTML = `<div class="msg-vdrop-empty">No validators found</div>`;
      } else {
        dropdown.innerHTML = allItem + matches.map(v =>
          `<div class="msg-vdrop-item" data-id="${v.id}" data-handle="${escapeHtml(v.handle)}">
             <span class="msg-vdrop-handle">${escapeHtml(v.handle)}</span>
             ${v.email ? `<span class="msg-vdrop-email">${escapeHtml(v.email)}</span>` : ""}
           </div>`
        ).join("");
        dropdown.querySelectorAll(".msg-vdrop-item").forEach(item => {
          item.addEventListener("click", () => {
            const isAll = item.dataset.id === "all";
            _selectedValidator = { id: isAll ? "all" : parseInt(item.dataset.id), handle: item.dataset.handle };
            searchEl.value = item.dataset.handle;
            dropdown.classList.add("hidden");
          });
        });
      }
      dropdown.classList.remove("hidden");
    }

    searchEl.addEventListener("input", () => renderDropdown(searchEl.value));
    searchEl.addEventListener("focus", () => renderDropdown(searchEl.value));
    // Only ever keep one document-level "click outside → close" handler, so
    // reopening the compose panel doesn't stack duplicates.
    if (_composeOutsideClick) document.removeEventListener("click", _composeOutsideClick);
    _composeOutsideClick = function hideDropdown(e) {
      if (!$("#msg-validator-picker")?.contains(e.target)) {
        dropdown.classList.add("hidden");
        document.removeEventListener("click", hideDropdown);
        _composeOutsideClick = null;
      }
    };
    document.addEventListener("click", _composeOutsideClick);

    $("#msg-compose-cancel").addEventListener("click", () => {
      panel.innerHTML = `<p class="msg-thread-empty">Select a conversation to view messages.</p>`;
    });

    $("#msg-compose-send").addEventListener("click", async () => {
      const subject = ($("#msg-compose-subject")?.value || "").trim();
      const body    = ($("#msg-compose-body")?.value || "").trim();
      if (!_selectedValidator) return showToast("Select a validator.");
      if (!subject)            return showToast("Enter a subject.");
      if (!body)               return showToast("Enter a message.");
      const isBroadcast = _selectedValidator.id === "all";
      const btn = $("#msg-compose-send");
      btn.disabled = true;
      btn.textContent = "Sending…";
      try {
        const payload = isBroadcast
          ? { broadcast: true, subject, body }
          : { validator_id: _selectedValidator.id, subject, body };
        const resp = await adminApi("/message", "POST", payload);
        showSentNotice(resp);
        const listData = await adminApi("/messages");
        renderAdminConversations(listData.conversations);
        _updateAdminMsgBadge(listData.conversations);
        // Open the newly created thread (last one for this validator). Broadcast
        // has no single thread, so just reset the panel.
        const newThread = isBroadcast ? null
          : (listData.conversations || []).find(c => c.validator_handle === _selectedValidator.handle);
        if (newThread) {
          _adminMsgSelectedId = newThread.thread_id;
          openThread(newThread.thread_id);
        } else {
          panel.innerHTML = `<p class="msg-thread-empty">Select a conversation to view messages.</p>`;
        }
      } catch (e) {
        showToast("Error: " + e.message);
        btn.disabled = false;
        btn.textContent = "Send";
      }
    });
  });
}

document.addEventListener("click", (e) => {
  if (e.target.id === "msg-compose-btn") openComposePanel();
});

$("#admin-tabs").addEventListener("click", (e) => {
  const btn = e.target.closest(".admin-tab-btn");
  if (btn) switchAdminTab(btn.dataset.tab);
});

// Wire up admin screen events
$("#admin-logout-btn").onclick = signOutAdmin;
$("#admin-detail-close").onclick = closeAdminDetail;
onBackdropClick($("#admin-detail-modal"), closeAdminDetail);
function setAdminFilter(btn, seek = null) {
  $("#admin-filters").querySelectorAll(".admin-filter-btn").forEach((b) => b.classList.remove("active"));
  btn.classList.add("active");
  _adminFilter = btn.dataset.filter;
  _adminPage = 1;
  _adminSearch = "";
  const searchInput = $("#admin-search-input");
  if (searchInput) searchInput.value = "";
  fetchAdminEntries(true, seek);
}
$("#admin-filters").addEventListener("click", (e) => {
  const btn = e.target.closest(".admin-filter-btn");
  if (btn) setAdminFilter(btn);
});

// Sortable Entries column headers.
$("#admin-entries-head")?.addEventListener("click", (e) => {
  const th = e.target.closest(".th-sort");
  if (!th) return;
  const col = th.dataset.sort;
  if (_adminSort === col) {
    _adminSortDir = _adminSortDir === "asc" ? "desc" : "asc";
  } else {
    _adminSort = col;
    _adminSortDir = "asc";
  }
  _adminPage = 1;
  fetchAdminEntries();
});

function _updateSortIndicators() {
  document.querySelectorAll("#admin-entries-head .th-sort").forEach((th) => {
    const active = th.dataset.sort === _adminSort;
    th.classList.toggle("th-sort-active", active);
    th.setAttribute("data-arrow", active ? (_adminSortDir === "asc" ? " ▲" : " ▼") : "");
  });
}

/* ---------- Admin search ---------- */
$("#admin-hide-mine")?.addEventListener("change", (e) => {
  _adminHideMine = e.target.checked;
  _adminPage = 1;
  fetchAdminEntries();
});

let _adminSearchTimer = null;
document.addEventListener("input", (e) => {
  if (e.target.id !== "admin-search-input") return;
  clearTimeout(_adminSearchTimer);
  _adminSearchTimer = setTimeout(() => {
    _adminSearch = e.target.value.trim();
    _adminPage = 1;
    fetchAdminEntries();
  }, 350);
});

/* ---------- Forgot handle ---------- */
function openForgotModal() {
  const loginEmail = $("#email-input")?.value.trim() || "";
  $("#forgot-email-input").value = loginEmail;
  $("#forgot-msg").textContent = "";
  $("#forgot-msg").style.color = "";
  $("#forgot-submit-btn").disabled = false;
  $("#forgot-submit-btn").textContent = "Send →";
  $("#forgot-modal").classList.remove("hidden");
  document.body.style.overflow = "hidden";
  setTimeout(() => $("#forgot-email-input").focus(), 50);
}

function closeForgotModal() {
  $("#forgot-modal").classList.add("hidden");
  document.body.style.overflow = "";
}

async function submitForgotHandle() {
  const email = $("#forgot-email-input").value.trim();
  const msg   = $("#forgot-msg");
  if (!email || !email.includes("@")) {
    msg.style.color = "var(--red)";
    msg.textContent = "Enter a valid email address.";
    return;
  }
  const btn = $("#forgot-submit-btn");
  btn.disabled = true;
  btn.textContent = "Sending…";
  msg.textContent = "";
  try {
    await api("/forgot-handle", "POST", { email });
    msg.style.color = "var(--green)";
    msg.textContent = "Sent. Check your inbox and spam folder.";
    btn.textContent = "Sent ✓";
    setTimeout(closeForgotModal, 2500);
  } catch (e) {
    msg.style.color = "var(--red)";
    msg.textContent = e.message;
    btn.disabled = false;
    btn.textContent = "Send →";
  }
}

$("#forgot-handle-btn").onclick  = openForgotModal;
$("#forgot-close-btn").onclick   = closeForgotModal;
$("#forgot-cancel-btn").onclick  = closeForgotModal;
onBackdropClick($("#forgot-modal"), closeForgotModal);
$("#forgot-submit-btn").onclick  = submitForgotHandle;
$("#forgot-email-input").addEventListener("keydown", (e) => { if (e.key === "Enter") submitForgotHandle(); });

/* ============================================================
   ADMIN: SOURCE RECORDS
   The FLoRA entry sheets (replications + reproductions), ingested by
   sync_sources.py. Read-only: a source row stays as imported, and a correction is
   made to the FLoRA record it feeds (FLoRA tab). The only decision taken here is a
   duplicate ruling, which says whether a row feeds FLoRA at all.
   ============================================================ */

let _srcFilter  = "all";   // all | replication | reproduction | validated | manual | flagged | deleted
let _srcStatus  = "";
let _srcSearch  = "";
let _srcPage    = 1;
let _srcSort    = "";
let _srcSortDir = "asc";
let _srcNeighbours = { prev_id: null, next_id: null };
const SRC_PER_PAGE = 50;

/** Chips map onto several different query params, so translate in one place. */
function srcQueryParams() {
  const p = { page: _srcPage, per_page: SRC_PER_PAGE };
  if (_srcFilter === "replication" || _srcFilter === "reproduction") p.type = _srcFilter;
  if (_srcFilter === "flagged")    p.flagged  = "true";
  // Our own validated records, projected into the grid by sync_validated.py. A
  // registry key rather than a paper type, since it holds both kinds.
  if (_srcFilter === "validated")  p.source   = "validated";
  // Records added by hand in the FLoRA tab (manual_records.py), MAN- rows.
  if (_srcFilter === "manual")     p.source   = "manual";
  // Rows of records no longer validated: kept, marked deleted, out of FLoRA.
  if (_srcFilter === "deleted")    p.deleted  = "only";
  if (_srcStatus) p.status = _srcStatus;
  if (_srcSearch) p.search = _srcSearch;
  if (_srcSort)   { p.sort = _srcSort; p.dir = _srcSortDir; }
  return p;
}

function srcQueryString(extra) {
  return new URLSearchParams(Object.assign({}, srcQueryParams(), extra || {})).toString();
}

/** Replications carry `outcome`; reproductions carry two dimensions. One column
 *  renders both, so 18 reproduction rows never need their own grid. */
function srcOutcomeCell(r) {
  if (r.type === "reproduction") {
    const c = r.outcome_computation || "—";
    const b = r.outcome_robustness    || "—";
    return '<span class="src-outcome-dim" title="computational / robustness">' +
           escapeHtml(c) + '<br><span class="src-dim2">' + escapeHtml(b) + "</span></span>";
  }
  return escapeHtml(r.outcome || "—");
}

function srcShorten(s, n) {
  n = n || 70;
  if (!s) return "—";
  const t = String(s).trim();
  return escapeHtml(t.length > n ? t.slice(0, n) + "…" : t);
}

async function fetchSourceRecords() {
  const body = $("#src-table-body");
  if (!body) return;
  body.innerHTML = '<tr><td colspan="8" class="admin-loading">Loading…</td></tr>';
  try {
    const data = await adminApi("/source-records?" + srcQueryString());
    renderSourceRecords(data);
    fetchSourceFreshness();
  } catch (e) {
    body.innerHTML = '<tr><td colspan="8" class="admin-loading">Error: ' +
                     escapeHtml(e.message) + "</td></tr>";
  }
}

function renderSourceRecords(data) {
  const c = data.counts || {};
  const set = (id, v) => { const el = $(id); if (el) el.textContent = (v === undefined || v === null) ? "—" : v; };
  set("#sfc-all", c.all_records);
  set("#sfc-repl", c.replications);
  set("#sfc-repro", c.reproductions);
  set("#sfc-flagged", c.flagged);
  set("#sfc-validated", c.validated);
  set("#sfc-manual", c.manual);
  set("#sfc-deleted", c.deleted);

  const body  = $("#src-table-body");
  const empty = $("#src-empty");
  const rows  = data.records || [];
  empty.classList.toggle("hidden", rows.length > 0);

  body.innerHTML = rows.map((r) => {
    const flag = r.is_duplicate
      ? ' <span class="src-flag" title="This paper appears under more than one sheet ID">⚑</span>'
      : "";
    const reviewed = r.reviewed_by
      ? escapeHtml(r.reviewed_by) + '<br><span class="src-dim2">' +
        new Date(r.reviewed_at).toLocaleDateString() + "</span>"
      : "—";
    const deleted = r.deleted_at
      ? ' <span class="src-deleted-badge" title="' + escapeHtml(r.deleted_reason || "Deleted") +
        ' It no longer feeds FLoRA.">deleted</span>'
      : "";
    return '<tr class="src-row' + (r.reviewed_at ? " src-reviewed" : "") +
      (r.deleted_at ? " src-deleted" : "") + '" data-id="' + r.record_id + '">' +
      '<td class="src-id">' + escapeHtml(r.display_id || "") + flag + deleted + "</td>" +
      '<td><span class="src-type-badge src-type-' + r.type + '">' +
        (r.type === "reproduction" ? "repro" : "repl") + "</span></td>" +
      "<td>" + srcShorten(r.ref_o) + "</td>" +
      "<td>" + srcShorten(r.ref_r) + "</td>" +
      "<td>" + srcOutcomeCell(r) + "</td>" +
      '<td class="src-status">' + escapeHtml((r.validation_status || "").replace("validated - ", "")) + "</td>" +
      '<td class="src-reviewed-cell">' + reviewed + "</td>" +
      '<td><button class="ghost-btn src-open-btn" data-id="' + r.record_id + '">Open</button></td>' +
      "</tr>";
  }).join("");

  renderSourcePagination(data.total, data.page);
}

function renderSourcePagination(total, page) {
  const pages = Math.ceil(total / SRC_PER_PAGE);
  const el = $("#src-pagination");
  if (pages <= 1) {
    el.innerHTML = '<span class="admin-page-info">' + total + " record" + (total === 1 ? "" : "s") + "</span>";
    return;
  }
  el.innerHTML =
    '<button class="ghost-btn" id="src-prev" ' + (page <= 1 ? "disabled" : "") + ">← Prev</button>" +
    '<span class="admin-page-info">Page ' + page + " of " + pages + " (" + total + " records)</span>" +
    '<button class="ghost-btn" id="src-next" ' + (page >= pages ? "disabled" : "") + ">Next →</button>";
  $("#src-prev").onclick = () => { _srcPage--; fetchSourceRecords(); };
  $("#src-next").onclick = () => { _srcPage++; fetchSourceRecords(); };
}

function srcTimeAgo(d) {
  const mins = Math.floor((Date.now() - d.getTime()) / 60000);
  if (mins < 60)   return mins + "m ago";
  if (mins < 1440) return Math.floor(mins / 60) + "h ago";
  return Math.floor(mins / 1440) + "d ago";
}

/** Stale-but-plausible data is worse than obviously-broken data, so the grid
 *  always says when it was last filled. */
async function fetchSourceFreshness() {
  const el = $("#src-freshness");
  if (!el) return;
  try {
    const data = await adminApi("/source-records/sync-status");
    if (!data.sources || !data.sources.length) {
      el.innerHTML = '<span class="src-fresh-warn">Never synced.</span>';
      return;
    }
    const parts = data.sources.map((s) => {
      const when = s.started_at ? srcTimeAgo(new Date(s.started_at)) : "—";
      if (s.status === "failed") {
        return '<span class="src-fresh-warn">' + escapeHtml(s.source) + ": FAILED " + when +
               " — " + escapeHtml(s.failure_reason || "") + "</span>";
      }
      const bits = [escapeHtml(s.source) + " " + when];
      if (s.rows_inserted) bits.push("+" + s.rows_inserted + " new");
      if (s.rows_skipped)  bits.push(s.rows_skipped + " skipped");
      if (s.dup_ids)       bits.push(s.dup_ids + " duplicate IDs");
      return bits.join(" · ");
    });
    el.innerHTML = "Last sync — " + parts.join("&nbsp;&nbsp;|&nbsp;&nbsp;");
  } catch (e) {
    el.innerHTML = "";
  }
}

/* ---------- Admin: FLoRA tab (the prepared product) ---------- */

const FLORA_PER_PAGE = 50;
let _floraFilter  = "all";
let _floraSearch  = "";
let _floraSource  = "";
let _floraOutcome = "";
let _floraSort    = "";
let _floraSortDir = "asc";
let _floraPage    = 1;
let _floraSearchTimer = null;
let _floraSelectsFilled = false;

function resetFloraView() {
  _floraFilter = "all"; _floraSearch = ""; _floraSource = ""; _floraOutcome = "";
  _floraSort = ""; _floraSortDir = "asc"; _floraPage = 1;
  const box = $("#flora-search-input"); if (box) box.value = "";
  // The controls have to come back with the state. switchAdminTab() calls this on
  // every entry to the tab, so a chip or a select left where the last visit put it
  // shows a filter that is not being applied: the grid returns every row while
  // "Replications" is still lit and the source dropdown still names one sheet.
  $("#flora-filters")?.querySelectorAll(".admin-filter-btn")
    .forEach((b) => b.classList.toggle("active", b.dataset.filter === "all"));
  ["#flora-source-filter", "#flora-outcome-filter"].forEach((id) => {
    const select = $(id); if (select) select.value = "";
  });
  resetFloraDedupView();
  resetFloraManualView();
  resetFloraExclusionsView();
}

function floraQueryParams() {
  const p = { page: _floraPage, per_page: FLORA_PER_PAGE };
  if (_floraFilter === "replication" || _floraFilter === "reproduction") p.type = _floraFilter;
  if (_floraFilter === "edited") p.edited = "true";
  if (_floraFilter === "conflict") p.conflict = "true";
  if (_floraFilter === "problems") p.problems = "true";
  if (_floraFilter === "possible_problems") p.possible_problems = "true";
  if (_floraSource)  p.source  = _floraSource;
  if (_floraOutcome) p.outcome = _floraOutcome;
  if (_floraSearch)  p.search  = _floraSearch;
  if (_floraSort)    { p.sort = _floraSort; p.dir = _floraSortDir; }
  return p;
}

function floraQueryString(extra) {
  return new URLSearchParams(Object.assign({}, floraQueryParams(), extra || {})).toString();
}

/** Replications carry `outcome`; reproductions carry the two axes joined into one
 *  derived string by the transform. One column renders both. */
function floraOutcomeCell(r) {
  const outcome = escapeHtml(r.outcome || "—");
  if (!r.outcome_conflict) return outcome;
  return outcome + ' <span class="src-dup-badge src-dup-badge-warn"' +
    tip("Its duplicate source records disagree: " + r.outcome_conflict +
        ". The outcome the merge picked is published until you choose one in the record.") +
    ">conflict</span>";
}

/** A row's mark for open entry-check findings nobody has marked not a problem:
 *  named by its worst level, counted in the tooltip. */
function floraFindingsChip(open) {
  if (!open || !(open.problem || open.possible_problem)) return "";
  const count = (n, word) => n + " " + word + (n === 1 ? "" : "s");
  const counts = [open.problem && count(open.problem, "problem"),
                  open.possible_problem && count(open.possible_problem, "possible problem")].filter(Boolean);
  return ' <span class="flora-edited-badge flora-findings-chip' + (open.problem ? " flora-findings-chip-problem" : "") +
    '"' + tip("Check findings: " + counts.join(", ")) + ">" + (open.problem ? "problem" : "possible problem") + "</span>";
}

function floraIdentifierCell(doi, url, workId) {
  let head;
  if (doi) head = '<code class="flora-doi">' + escapeHtml(doi) + "</code>";
  else if (url) head = '<a class="flora-url" href="' + escapeHtml(url) +
                  '" target="_blank" rel="noopener noreferrer">' + srcShorten(url, 40) + "</a>";
  else head = '<span class="flora-missing">no identifier</span>';
  // The OpenAlex work id sits under the DOI it was resolved from, linked: it is the
  // handle for pulling the paper's metadata back out of OpenAlex, and on a row with a
  // placeholder DOI it is the only real identifier the row has.
  if (workId) {
    head += '<br><a class="flora-oaid" href="https://openalex.org/' + escapeHtml(workId) +
            '" target="_blank" rel="noopener noreferrer" title="Open in OpenAlex">' +
            escapeHtml(workId) + "</a>";
  }
  return head;
}

function fillFloraSelects(counts) {
  if (_floraSelectsFilled) return;
  const sourceSel = $("#flora-source-filter");
  const outcomeSel = $("#flora-outcome-filter");
  if (!sourceSel || !outcomeSel) return;
  (counts.sources || []).forEach(v => {
    const o = document.createElement("option");
    o.value = v; o.textContent = v; sourceSel.appendChild(o);
  });
  (counts.outcomes || []).forEach(v => {
    const o = document.createElement("option");
    o.value = v; o.textContent = v; outcomeSel.appendChild(o);
  });
  _floraSelectsFilled = true;
}

function renderFloraRecords(data) {
  const counts = data.counts || {};
  const set = (id, v) => { const el = $(id); if (el) el.textContent = (v == null) ? "—" : v; };
  set("#ffc-all", counts.all_records);
  set("#ffc-repl", counts.replications);
  set("#ffc-repro", counts.reproductions);
  set("#ffc-edited", counts.edited);
  set("#ffc-conflict", counts.conflicts);
  set("#ffc-problems", counts.problems);
  set("#ffc-possible", counts.possible_problems);
  if (counts.excluded != null) set("#ffc-excluded", counts.excluded);
  fillFloraSelects(counts);
  setFloraDedupCount(counts.preprint_pending);

  // Rows the id registry has not reached must be assigned before export.
  const warn = $("#flora-unregistered");
  if (warn) {
    const notes = [];
    const records = (n) => n + (n === 1 ? " record has" : " records have");
    if (counts.unregistered) {
      notes.push("<b>" + records(counts.unregistered) + " no FLoRA ID yet.</b> " +
        "Run the pipeline (Source Records tab) to assign them before exporting.");
    }
    // Shown, not hidden: these rows are in the grid but will not reach the
    // published export, and this is the screen someone fixes them on.
    if (counts.untitled) {
      notes.push("<b>" + records(counts.untitled) + " no title on one side</b> " +
        "and are left out of flora.csv. The pipeline report lists them.");
    }
    if (counts.preprint_pending) {
      notes.push("<b>" + counts.preprint_pending + " preprint duplicate " +
        (counts.preprint_pending === 1 ? "pair awaits" : "pairs await") + " a decision.</b> " +
        '<button class="link-btn flora-dedup-open" type="button">Review them</button>');
    }
    if (notes.length) {
      warn.innerHTML = notes.join("<br>");
      warn.classList.remove("hidden");
    } else {
      warn.classList.add("hidden");
    }
  }

  const body  = $("#flora-table-body");
  const empty = $("#flora-empty");
  const rows  = data.records || [];
  if (!body) return;

  if (!rows.length) {
    body.innerHTML = "";
    empty.classList.remove("hidden");
  } else {
    empty.classList.add("hidden");
    body.innerHTML = rows.map(r =>
      "<tr>" +
        '<td><code class="flora-id">' + escapeHtml(r.flora_id || "unassigned") + "</code>" +
          (r.edited_fields
            ? ' <span class="flora-edited-badge" title="Corrected: ' +
              escapeHtml(r.edited_fields.split(" ").join(", ")) + '">corrected</span>' : "") +
          (r.source === "manual"
            ? ' <span class="flora-edited-badge flora-manual-badge"' +
              tip("Added by hand in this tab. Who added it and why are in its entry, under Added by hand.") +
              ">added by hand</span>" : "") +
          floraFindingsChip(r.open_findings) +
          (r.export_id && r.export_id !== r.flora_id
            ? '<br><small title="Permanent ID in the CSV">CSV: ' + escapeHtml(r.export_id) + '</small>' : '') + "</td>" +
        // The id IS the source record's display_id for almost every row, so repeating
        // it would be a column of duplicates. Only the sheet it came from is shown —
        // plus, when the two have diverged, which record the row now derives from.
        '<td><small class="flora-source-key">' + escapeHtml(r.source || "") + "</small>" +
          (r.flora_id && r.source_display_id && r.flora_id !== r.source_display_id
            ? '<br><span class="flora-repointed" title="Re-pointed after a duplicate ruling; its ID stays as first published">now ' +
              escapeHtml(r.source_display_id) + "</span>"
            : "") + "</td>" +
        "<td>" + escapeHtml(r.type || "—") + "</td>" +
        "<td>" + floraIdentifierCell(r.doi_o, null, r.oa_work_id_o) +
          '<br><small>' + srcShorten(r.ref_o, 58) + "</small></td>" +
        "<td>" + floraIdentifierCell(r.doi_r, r.url_r, r.oa_work_id_r) +
          '<br><small>' + srcShorten(r.ref_r, 58) + "</small></td>" +
        "<td>" + floraOutcomeCell(r) + "</td>" +
        // A record added by hand has its entry to open until it has an ID.
        (!r.flora_id && r.source === "manual"
          ? '<td><button class="ghost-btn flora-manual-btn" type="button" data-manual-id="' +
            escapeHtml(r.source_display_id || "") + '">Open entry</button></td>'
          : '<td><button class="ghost-btn flora-view-btn" type="button" data-flora-id="' +
            escapeHtml(r.flora_id || "") + '"' + (r.flora_id ? "" : " disabled") + ">Open</button></td>") +
      "</tr>"
    ).join("");
  }

  renderFloraPager(data);
}

function renderFloraPager(data) {
  const pager = $("#flora-pager");
  if (!pager) return;
  const pages = Math.max(1, Math.ceil((data.total || 0) / (data.per_page || FLORA_PER_PAGE)));
  if (pages <= 1) { pager.innerHTML = ""; return; }
  pager.innerHTML =
    '<button class="ghost-btn" id="flora-prev" ' + (data.page <= 1 ? "disabled" : "") + ">Previous</button>" +
    '<span class="flora-pageinfo">Page ' + data.page + " of " + pages +
      " · " + Number(data.total).toLocaleString() + " records</span>" +
    '<button class="ghost-btn" id="flora-next" ' + (data.page >= pages ? "disabled" : "") + ">Next</button>";
  $("#flora-prev")?.addEventListener("click", () => { _floraPage--; fetchFloraRecords(); });
  $("#flora-next")?.addEventListener("click", () => { _floraPage++; fetchFloraRecords(); });
}

async function fetchFloraStats() {
  const box = $("#flora-stats");
  if (!box) return;
  try {
    const s = await adminApi("/flora/stats");
    const when = s.last_refresh ? srcTimeAgo(new Date(s.last_refresh)) : "never";
    box.innerHTML =
      '<span><b>' + Number(s.rows).toLocaleString() + "</b> records</span>" +
      '<span><b>' + Number(s.replications).toLocaleString() + "</b> replications</span>" +
      '<span><b>' + Number(s.reproductions).toLocaleString() + "</b> reproductions</span>" +
      '<span><b>' + Number(s.registry_live).toLocaleString() + "</b> IDs issued</span>" +
      (s.registry_retired ? '<span class="flora-retired"><b>' +
        Number(s.registry_retired).toLocaleString() + "</b> retired</span>" : "") +
      '<span class="flora-when">IDs last assigned ' + escapeHtml(when) + "</span>";
  } catch (e) {
    box.innerHTML = '<span class="faq-error">Could not load stats (' + escapeHtml(e.message) + ")</span>";
  }
}

async function fetchFloraRecords() {
  const body = $("#flora-table-body");
  if (!body) return;
  body.innerHTML = '<tr><td colspan="7" class="admin-loading">Loading…</td></tr>';
  try {
    const data = await adminApi("/flora?" + floraQueryString());
    renderFloraRecords(data);
    fetchFloraStats();
    fetchManualCount();
  } catch (e) {
    body.innerHTML = '<tr><td colspan="7" class="admin-loading">Error: ' +
                     escapeHtml(e.message) + "</td></tr>";
  }
}

/* ---------- FLoRA: filters, sorting, export ---------- */

$("#flora-filters")?.addEventListener("click", (e) => {
  const btn = e.target.closest(".admin-filter-btn");
  if (!btn) return;
  $("#flora-filters").querySelectorAll(".admin-filter-btn")
    .forEach(b => b.classList.toggle("active", b === btn));
  _floraFilter = btn.dataset.filter;
  _floraPage = 1;
  // Added by hand lists the entries themselves: one merged into another record has
  // no row of its own in the grid. So does Excluded: an excluded record has none.
  if (_floraFilter === "manual") { showFloraManualView(); return; }
  if (_floraFilter === "excluded") { showFloraExclusionsView(); return; }
  resetFloraManualView();
  resetFloraExclusionsView();
  fetchFloraRecords();
});

$("#flora-search-input")?.addEventListener("input", (e) => {
  // Debounced: each keystroke would otherwise re-filter 3,000 rows server-side.
  clearTimeout(_floraSearchTimer);
  const value = e.target.value;
  _floraSearchTimer = setTimeout(() => {
    _floraSearch = value; _floraPage = 1; fetchFloraRecords();
  }, 250);
});

$("#flora-source-filter")?.addEventListener("change", (e) => {
  _floraSource = e.target.value; _floraPage = 1; fetchFloraRecords();
});

$("#flora-outcome-filter")?.addEventListener("change", (e) => {
  _floraOutcome = e.target.value; _floraPage = 1; fetchFloraRecords();
});

$("#admin-tab-flora")?.addEventListener("click", (e) => {
  const th = e.target.closest(".th-sort");
  if (!th) return;
  const col = th.dataset.sort;
  if (_floraSort === col) {
    _floraSortDir = _floraSortDir === "asc" ? "desc" : "asc";
  } else {
    _floraSort = col; _floraSortDir = "asc";
  }
  _floraPage = 1;
  fetchFloraRecords();
});

$("#flora-refresh-btn")?.addEventListener("click", () => { _floraPage = 1; fetchFloraRecords(); });

async function downloadAdminArtifact(path, filename, button) {
  const original = button.textContent;
  button.disabled = true;
  button.textContent = "Preparing…";
  try {
    const res = await fetch("/api/admin" + path, { credentials: "same-origin" });
    if (!res.ok) {
      const error = await res.json().catch(() => ({}));
      const detail = error.detail;
      throw new Error(typeof detail === "string" ? detail : detail?.message || "HTTP " + res.status);
    }
    const url = URL.createObjectURL(await res.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    // Give the browser time to begin reading the object URL before releasing it.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("Download ready.");
  } catch (error) {
    showToast("Could not download: " + error.message);
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
}

$("#flora-export-btn")?.addEventListener("click", (event) => {
  // view=tab: the grid's own rows, also when no filter is set. Without it the
  // server sends the stored dataset, which is Download full CSV.
  downloadAdminArtifact("/flora/export.csv?" + floraQueryString({ page: 1, view: "tab" }),
    "flora_filtered_" + new Date().toISOString().slice(0, 10) + ".csv", event.currentTarget);
});

$("#flora-export-all-btn")?.addEventListener("click", (event) => {
  downloadAdminArtifact("/flora/export.csv", "flora.csv", event.currentTarget);
});

$("#flora-table-body")?.addEventListener("click", (e) => {
  const entry = e.target.closest(".flora-manual-btn");
  if (entry) { openManualRecord(entry.dataset.manualId); return; }
  const btn = e.target.closest(".flora-view-btn");
  if (!btn || !btn.dataset.floraId) return;
  openFloraRecord(btn.dataset.floraId);
});

/* ---------- FLoRA: record editor ----------
   Records are corrected here, never in Source Records. A correction is stored
   against the FLoRA record (flora_edits.py) and applied on top of every build, so
   a later sync cannot undo it; the source rows stay as imported. */

let _floraCurrent = null;   // record open in the editor, as the server sent it
// Moves on every open and close. A load, a save's reload or a 409's retry that comes
// back after the editor moved on is dropped rather than reopening or replacing it.
let _floraOpenSeq = 0;

// Shown as context, never edited: identity, provenance and values the build
// derives from other fields (the DOI hashes, work ids, author overlap).
const FLORA_DETAIL_SKIP = new Set(["flora_id", "source_display_id", "source_record_id",
  "merged_display_ids", "merged_sources", "editing", "edited_fields", "outcome_conflict",
  "check_findings", "check_runs", "sheet_drift"]);

/** Open (or reload) the editor. `notice` is shown in the save bar once it renders:
 *  the outcome of the save or restore that caused the reload. `options.prefill`
 *  ({field: value}) fills fields in without saving, each with its note from
 *  `options.notes`: Sheet edits' "Use sheet value". */
async function openFloraRecord(floraId, notice, options) {
  const seq = ++_floraOpenSeq;
  const modal = $("#flora-detail-modal");
  const body = $("#flora-detail-body");
  modal.classList.remove("hidden");
  document.body.style.overflow = "hidden";
  body.innerHTML = '<p class="admin-loading">Loading…</p>';
  try {
    const rec = await adminApi("/flora/" + encodeURIComponent(floraId));
    if (seq !== _floraOpenSeq) return;
    renderFloraRecord(rec);
    if (notice) $("#flora-save-msg").innerHTML = notice;
    if (options && options.prefill) floraPrefill(options.prefill, options.notes || {});
  } catch (err) {
    if (seq !== _floraOpenSeq) return;
    body.innerHTML = '<p class="admin-loading">Error: ' + escapeHtml(err.message) + "</p>";
  }
}

function closeFloraRecord() {
  _floraOpenSeq++;
  _floraCurrent = null;
  $("#flora-detail-modal").classList.add("hidden");
  document.body.style.overflow = "";
  // Opened from Sheet edits: what was saved may have settled a difference there.
  if (srcDriftVisible()) {
    fetchSourceDrift({ restoreFocus: true, quiet: true });
    fetchSourceDriftCount();
  }
}

/** Fill fields of the open editor without saving: set each control (adding the
 *  value to a list that lacks it), let its note box appear and fill the note, then
 *  put the focus on the first. Other unsaved edits are left as they are. */
function floraPrefill(prefill, notes) {
  const body = $("#flora-detail-body");
  const specs = new Map((((_floraCurrent || {}).editing || {}).fields || []).map((f) => [f.field, f]));
  const filled = [];
  const missing = [];
  let first = null;
  Object.keys(prefill).forEach((field) => {
    const control = body.querySelector('[data-field="' + CSS.escape(field) + '"]');
    if (!control) { missing.push(field); return; }
    const value = floraBlank(prefill[field]) ? "" : String(prefill[field]);
    if (control.tagName === "SELECT" && value && ![...control.options].some((o) => o.value === value)) {
      control.add(new Option(value, value), 1);
    }
    control.value = value;
    control.dispatchEvent(new Event("input", { bubbles: true }));
    const note = body.querySelector('[data-note-for="' + CSS.escape(field) + '"]');
    if (note && notes[field] && !note.value.trim()) note.value = notes[field];
    filled.push((specs.get(field) || {}).label || field);
    first = first || control;
  });
  const msg = $("#flora-save-msg");
  if (msg) {
    msg.innerHTML = (filled.length
      ? '<span class="flora-notice">Filled in from the sheet: ' + escapeHtml(filled.join(", ")) +
        ". Review it, then Save corrections.</span>"
      : "") +
      (missing.length
        ? '<span class="flora-warning">⚠ Not a field of this record, so not filled in: ' +
          escapeHtml(missing.join(", ")) + "</span>"
        : "");
  }
  if (first) {
    first.scrollIntoView({ block: "center" });
    first.focus();
  }
}

/** Line breaks as a browser writes them in a form control: a textarea turns \r\n
 *  and \r into \n. Compared this way, an untouched field never reads as changed. */
function floraLines(v) {
  return (floraBlank(v) ? "" : String(v)).replace(/\r\n?/g, "\n");
}

function floraBlank(v) {
  return v === null || v === undefined || v === "";
}

/** A field's control. `attr` ties it to its field: Change study type uses its own,
 *  so the save, the revert and the note boxes, which look for data-field, never pick
 *  its controls up. */
function floraFieldControl(f, attr = "data-field", id = "") {
  const v = floraBlank(f.value) ? "" : String(f.value);
  const name = attr + '="' + escapeHtml(f.field) + '"' + (id ? ' id="' + escapeHtml(id) + '"' : "") +
    (f.required ? ' required aria-required="true"' : "");
  const hint = f.hint ? ' placeholder="' + escapeHtml(f.hint) + '"' : "";
  if (f.choices) {
    // The current value stays selectable even off the list, so opening a record
    // can never change it.
    const opts = f.choices.slice();
    if (v && opts.indexOf(v) === -1) opts.unshift(v);
    return '<select class="src-input" ' + name + '><option value="">—</option>' +
      opts.map((o) => '<option value="' + escapeHtml(o) + '"' + (o === v ? " selected" : "") + ">" +
        escapeHtml(o) + "</option>").join("") + "</select>";
  }
  if (f.long || /[\r\n]/.test(v)) {
    return '<textarea class="src-input src-textarea" ' + name + hint + ' rows="3">' +
      escapeHtml(v) + "</textarea>";
  }
  return '<input class="src-input" type="text" ' + name + hint + ' value="' + escapeHtml(v) + '">';
}

function floraField(f) {
  const edit = f.edit;
  let mark = "";
  if (edit) {
    mark = '<div class="flora-edit-mark">Corrected by <b>' + escapeHtml(edit.edited_by) + "</b> · " +
      escapeHtml(new Date(edit.edited_at).toLocaleString()) +
      (edit.note ? " — <em>" + escapeHtml(edit.note) + "</em>" : "") +
      (edit.change_id ? ' <span class="src-dim2">(change #' + edit.change_id + ")</span>" : "") +
      '<div class="flora-derived-row"><span>Derived value:</span> <span class="flora-derived">' +
        (floraBlank(edit.derived) ? "<i>blank</i>" : escapeHtml(String(edit.derived))) + "</span></div>" +
      '<button type="button" class="link-btn flora-revert-btn" data-revert-field="' + escapeHtml(f.field) +
        '" title="Drop this correction and use the derived value again">Revert to derived value</button></div>';
  }
  return '<div class="src-field' + (f.long ? " src-field-long" : "") + (edit ? " flora-field-edited" : "") + '">' +
    "<label>" + escapeHtml(f.label) + (edit ? ' <span class="flora-edited-badge">corrected</span>' : "") +
    "</label><div>" + floraFieldControl(f) +
    // The note on this field's change: shown once the field is changed or marked
    // for revert, and logged with that change alone.
    '<input class="src-input flora-field-note hidden" type="text" maxlength="500" data-note-for="' +
      escapeHtml(f.field) + '" placeholder="Note on this change (optional)" aria-label="Note on the change to ' +
      escapeHtml(f.label) + '">' + mark + "</div></div>";
}

/** Show a field's note box while the field holds a change to save. */
function floraToggleNote(control) {
  const f = ((_floraCurrent && _floraCurrent.editing || {}).fields || [])
    .find((x) => x.field === control.dataset.field);
  const note = $("#flora-detail-body").querySelector(
    '[data-note-for="' + CSS.escape(control.dataset.field) + '"]');
  if (!f || !note) return;
  const pending = control.dataset.revert === "1" || floraLines(control.value) !== floraLines(f.value);
  note.classList.toggle("hidden", !pending);
}

/** One logged value, shortened for the table; the full text is its tooltip. */
function floraChangeValue(v) {
  if (floraBlank(v)) return '<i class="src-dim2">blank</i>';
  const text = String(v);
  const short = text.length > 140 ? text.slice(0, 140) + "…" : text;
  return '<span class="flora-change-value" title="' + escapeHtml(text) + '">' + escapeHtml(short) + "</span>";
}

/** The record's change log: one row per save, newest first, closed by default.
 *  Any row can be restored, which puts the record back as it was right after it. */
function floraChangeLog(editing) {
  // The other type's labels too: a change of type logs fields this type does not show.
  const labels = new Map([...((editing.type_change || {}).fields || []), ...(editing.fields || [])]
    .map((f) => [f.field, f.label]));
  const log = editing.history || [];
  if (!log.length) return "";
  const inForce = Object.keys(log[0].corrections || {}).length > 0;
  const rows = log.map((c, i) => {
    const after = c.corrections || {};
    const what = Object.keys(c.changes || {}).map((field) => {
      const [before, now] = c.changes[field];
      const note = (c.notes || {})[field];
      return '<div class="flora-change-field"><code>' + escapeHtml(labels.get(field) || field) + "</code> " +
        floraChangeValue(before) + " → " + floraChangeValue(now) +
        (field in after ? "" : ' <span class="src-dim2">(derived value)</span>') +
        (note ? '<div class="flora-change-note">' + escapeHtml(note) + "</div>" : "") + "</div>";
    }).join("") || '<span class="src-dim2">no value moved</span>';
    const note = c.note ? '<div class="flora-change-note">' + escapeHtml(c.note) + "</div>" : "";
    const kind = c.action === "restore"
      ? '<div class="flora-change-kind">' + (c.restored_from ? "Restored to #" + c.restored_from : "Restored the original") +
        note + "</div>"
      : c.action === "confirm"
      ? '<div class="flora-change-kind">' +
        (Object.values(c.changes || {}).some(([before, now]) => before !== now)
          ? "Chose the outcome" : "Confirmed the outcome") + note + "</div>"
      // Logged as an edit (the table's CHECK has no action for it); an ordinary save
      // can never move the type, so its `changes` say what it was.
      : c.action === "edit" && "type" in (c.changes || {})
      ? '<div class="flora-change-kind">Changed the study type' + note + "</div>"
      : note;
    const action = i === 0
      ? '<span class="flora-change-current">Current</span>'
      : '<button type="button" class="ghost-btn flora-restore-btn" data-change-id="' + c.change_id +
        '" title="Put the record back as it was right after change #' + c.change_id + '">Restore this version</button>';
    return "<tr><td>#" + c.change_id + "</td><td>" + escapeHtml(new Date(c.changed_at).toLocaleString()) +
      "</td><td>" + escapeHtml(c.admin_handle || "an admin") + "</td><td>" + kind + what + "</td><td>" +
      action + "</td></tr>";
  }).join("");
  const original = '<tr class="flora-change-original"><td>—</td><td colspan="3">Original: the values derived ' +
    "from the source records, before any change</td><td>" +
    (inForce
      ? '<button type="button" class="ghost-btn flora-restore-btn" data-change-id="0" ' +
        'title="Drop every correction and use the derived values again">Restore original</button>'
      : '<span class="flora-change-current">Current</span>') + "</td></tr>";
  return '<details class="flora-changes" id="flora-change-log"><summary>Changes (' + log.length + ")</summary>" +
    '<label class="flora-restore-note">Note for a restore (optional) ' +
      '<input id="flora-restore-note" class="src-input" type="text" maxlength="500"></label>' +
    '<div class="admin-table-wrap"><table class="admin-table flora-changes-table"><thead><tr>' +
    "<th>#</th><th>When</th><th>Who</th><th>What changed, and why</th><th></th></tr></thead><tbody>" +
    rows + original + "</tbody></table></div></details>";
}

/** Edits made to this record's source rows before changes moved here. */
function floraSourceEdits(editing) {
  const edits = editing.source_edits || [];
  if (!edits.length) return "";
  return '<details class="flora-changes"><summary>Earlier edits to its source records (' + edits.length +
    ")</summary>" + '<p class="src-dim2">Made in Source Records before corrections moved to FLoRA records. ' +
    "They changed the source records themselves, so they still apply.</p>" +
    '<div class="admin-table-wrap"><table class="admin-table flora-changes-table"><thead><tr>' +
    "<th>When</th><th>Who</th><th>Source record</th><th>Field</th><th>Before → after</th><th>Note</th>" +
    "</tr></thead><tbody>" + edits.map((e) =>
      "<tr><td>" + escapeHtml(new Date(e.edited_at).toLocaleString()) + "</td><td>" + escapeHtml(e.edited_by) +
      "</td><td><code>" + escapeHtml(e.display_id) + "</code></td><td><code>" + escapeHtml(e.field) +
      "</code></td><td>" + floraChangeValue(e.old_value) + " → " + floraChangeValue(e.new_value) + "</td><td>" +
      (e.note ? escapeHtml(e.note) : '<span class="src-dim2">—</span>') + "</td></tr>"
    ).join("") + "</tbody></table></div></details>";
}

function renderFloraRecord(rec) {
  _floraCurrent = rec;
  const editing = rec.editing;
  $("#flora-detail-title").textContent = rec.flora_id || "FLoRA record";

  const provenance =
    '<p class="flora-detail-source">Derived from source record <b>' +
      escapeHtml(rec.source_display_id || "—") + "</b>" +
      (rec.flora_id && rec.source_display_id && rec.flora_id !== rec.source_display_id
        ? ' <span class="flora-repointed">(ID kept from the source record it was first built from)</span>'
        : "") +
      (rec.export_id && rec.export_id !== rec.flora_id
        ? ' · CSV ID <code class="flora-doi">' + escapeHtml(rec.export_id) + "</code>" : "") +
      ((rec.merged_sources || []).length
        ? "<br>Absorbed by deduplication: " +
          rec.merged_sources.map((m) => '<code class="flora-doi">' + escapeHtml(m.display_id) + "</code>").join(", ")
        : "") +
    "</p>";

  const editable = new Set(((editing && editing.fields) || []).map((f) => f.field));
  const context = Object.keys(rec)
    .filter((k) => !FLORA_DETAIL_SKIP.has(k) && !editable.has(k) && !floraBlank(rec[k]))
    .map((k) => "<tr><th>" + escapeHtml(k) + "</th><td>" + escapeHtml(String(rec[k])) + "</td></tr>")
    .join("");
  const contextTable = context
    ? '<div class="src-group"><h4>Identity and derived values</h4><div class="admin-table-wrap">' +
      '<table class="admin-table flora-detail-table"><tbody>' + context + "</tbody></table></div></div>"
    : "";

  if (!editing) {
    $("#flora-detail-body").innerHTML = provenance + floraManualBox(rec) +
      '<div class="src-dup-warn">This record has no FLoRA ID yet, so it cannot be corrected. ' +
      "Run the pipeline (Source Records tab) to assign one.</div>" + contextTable;
    return;
  }

  const groups = [];
  editing.fields.forEach((f) => {
    let group = groups.find((g) => g.name === f.group);
    if (!group) groups.push(group = { name: f.group, fields: [] });
    group.fields.push(f);
  });

  $("#flora-detail-body").innerHTML =
    provenance +
    floraManualBox(rec) +
    floraConflictBox(rec) +
    floraSheetDrift(rec) +
    floraFindings(rec) +
    '<p class="flora-edit-note">Saving logs each change, with its note, under Changes, and updates the ' +
      "stored dataset (Download full CSV, the public API) at once. Source records stay as imported; every " +
      "pipeline run re-applies the corrections. A corrected DOI or URL also brings in its title, authors " +
      "and journal: at once if they are cached, otherwise at the next pipeline run.</p>" +
    groups.map((g) =>
      '<div class="src-group"><h4>' + escapeHtml(g.name) + "</h4>" + g.fields.map(floraField).join("") + "</div>"
    ).join("") +
    floraTypeChange(rec) +
    floraExclusionBox(rec) +
    contextTable +
    floraChangeLog(editing) +
    floraSourceEdits(editing) +
    '<div class="src-save-bar">' +
      '<span id="flora-save-msg" class="src-dim2"></span>' +
      '<button id="flora-save-btn" class="btn-primary" type="button">Save corrections</button>' +
    "</div>";
}

/** Change a record between replication and reproduction (flora_edits.change_type),
 *  closed until opened. The other type's outcome is set in the same change, so the
 *  record is never half converted. The fields are that type's, blank; their controls
 *  carry data-type-field, so Save corrections never sends them. */
function floraTypeChange(rec) {
  const change = (rec.editing || {}).type_change;
  if (!change) return "";
  const groups = [];
  change.fields.forEach((f) => {
    let group = groups.find((g) => g.name === f.group);
    if (!group) groups.push(group = { name: f.group, fields: [] });
    group.fields.push(f);
  });
  const field = (f) => {
    const id = "flora-type-" + f.field;
    // "(required)" is for the eye: the control's own required says it to a screen
    // reader, and the label stays the column name.
    return '<div class="src-field' + (f.long ? " src-field-long" : "") + '"><label for="' + escapeHtml(id) + '">' +
      escapeHtml(f.label) +
      (f.required ? ' <span class="flora-manual-req" aria-hidden="true">(required)</span>' : "") + "</label><div>" +
      floraFieldControl(/_source$/.test(f.field) ? { ...f, hint: MANUAL_SOURCE_HINT } : f, "data-type-field", id) +
      "</div></div>";
  };
  return '<details class="flora-changes" id="flora-type-change"><summary>Change study type</summary>' +
    '<p class="flora-edit-note">This record is a <b>' + escapeHtml(rec.type) + "</b>" +
      (change.derived_type
        ? ' <span class="flora-edited-badge">corrected</span> <span class="src-dim2">built as ' +
          escapeHtml(change.derived_type) + "</span>"
        : "") +
      ". Changing it to a " + escapeHtml(change.type) + " sets " +
      (change.type === "reproduction" ? "both axes its outcome is derived from" : "its outcome") +
      " in the same change. It keeps its IDs and source, and a restore under Changes undoes it.</p>" +
    groups.map((g) =>
      '<div class="src-group"><h4>' + escapeHtml(g.name) + "</h4>" + g.fields.map(field).join("") + "</div>"
    ).join("") +
    '<div class="flora-conflict-actions">' +
      '<input id="flora-type-note" class="src-input" type="text" maxlength="500" ' +
        'placeholder="Why (optional)" aria-label="Note on the change of type">' +
      '<button id="flora-type-submit" class="ghost-btn" type="button" disabled ' +
        'aria-describedby="flora-type-hint">Change to a ' + escapeHtml(change.type) + "</button>" +
    "</div>" +
    '<p id="flora-type-hint">' +
      escapeHtml(floraTypeHint(change.fields.filter((f) => f.required).map((f) => f.label))) + "</p>" +
    '<div id="flora-type-msg" class="src-dim2" role="status"></div></details>';
}

/** What Change study type still needs, and what happens to it on a stale record. */
function floraTypeHint(missing) {
  return (missing.length ? "Choose " + missing.join(" and ") + " to change the type. " : "") +
    "If someone else changed this record since it opened, it reloads and what you entered here is lost.";
}

/** Change study type's submit is on once every required field is set. */
function floraTypeReady() {
  const box = $("#flora-type-change");
  const change = _floraCurrent && (_floraCurrent.editing || {}).type_change;
  if (!box || !change) return;
  const missing = change.fields.filter((f) => f.required &&
    !box.querySelector('[data-type-field="' + CSS.escape(f.field) + '"]').value.trim()).map((f) => f.label);
  $("#flora-type-submit").disabled = missing.length > 0 || box.dataset.sending === "1";
  $("#flora-type-hint").textContent = floraTypeHint(missing);
}

/** An outcome its duplicate source entries disagree on: choose one of theirs (the
 *  published one confirms it), or correct it below. Either settles it and takes it
 *  off the Conflicts list. */
function floraConflictBox(rec) {
  if (!rec.outcome_conflict) return "";
  const options = String(rec.outcome_conflict).split(" | ").map((o) => o.trim()).filter(Boolean);
  const shown = rec.outcome || "";
  // A merged reproduction takes each axis from the first entry that judged it, so
  // the outcome published can be neither entry's. It is offered too, to confirm.
  if (shown && options.indexOf(shown) === -1) options.unshift(shown);
  const what = rec.type === "reproduction" ? "axes" : "outcome";
  const buttons = options.map((option) => {
    const published = option === shown;
    return '<button type="button" class="ghost-btn flora-choose-btn" data-outcome="' + escapeHtml(option) + '"' +
      tip(published ? "Keep the published outcome, and record that it was checked"
                    : "Publish this outcome instead") + ">" +
      escapeHtml(option) + (published ? ' <span class="src-dim2">(published)</span>' : "") + "</button>";
  }).join("");
  return '<div class="src-dup-warn flora-conflict">' +
    "<b>Its duplicate source records disagree on the outcome.</b> Choose the right one; the one " +
    "marked published stands until you do. If none is right, correct the " + what + " below." +
    '<div class="flora-conflict-actions">' + buttons +
      '<input id="flora-confirm-note" class="src-input" type="text" maxlength="500" ' +
        'placeholder="Why (optional)" aria-label="Note for the decision">' +
    "</div></div>";
}

/** Cells of this record's source rows edited in the sheet after import, that still
 *  need a decision (sheet_drift_service.for_flora_record): one line each, and for a
 *  field a "Use sheet value" that fills it in below without saving. Keeping FLoRA's
 *  value takes a note, which is given in Source Records > Sheet edits. Redrawn on
 *  its own (box.outerHTML), so unsaved edits elsewhere in the form stay. */
function floraSheetDrift(rec) {
  const drift = rec.sheet_drift;
  const fields = ((drift && drift.fields) || []).filter((f) => f.counted);
  if (!fields.length) return "";
  const rows = (drift.rows || []).map((r) =>
    escapeHtml(r.display_id) + ", " + escapeHtml(r.source_label) +
    (r.sheet_row_number ? " row " + escapeHtml(r.sheet_row_number) : ""));
  const times = (drift.last_checks || []).map((c) => c.checked_at).filter(Boolean).sort();
  const checked = times.length ? " · compared " + escapeHtml(srcDriftWhen(times[times.length - 1])) : "";
  const quoted = (v) => floraBlank(v) ? "<i>blank</i>" : "“" + escapeHtml(srcDriftClip(v, 120)) + "”";
  const lines = fields.map((f) => {
    const t = (f.targets || [])[0] || {};
    const name = f.flora_column || f.sheet_column || "row";
    const state = '<span class="src-drift-badge ' + srcDriftTone(f.state) + '">' +
      escapeHtml(srcDriftLabel(f.state)) + "</span>";
    if (f.kind !== "edited") {
      const what = f.kind === "missing"
        ? "The row is no longer in the sheet."
        : "The sheet's status is now " + quoted(f.value_in_sheet) + ".";
      return '<li class="flora-sheet-drift-line">' + state + " " + what + "</li>";
    }
    let action = "";
    if (f._filled) {
      action = ' <span class="flora-sheet-drift-done">Filled in below: review it, then save.</span>';
    } else if (t.suggested_action === "use_sheet_value" || t.state === "pending" || t.state === "conflict") {
      action = t.sheet_value_error
        ? ' <span class="flora-sheet-drift-why">' + escapeHtml(t.sheet_value_error) + "</span>"
        : ' <button type="button" class="ghost-btn flora-sheet-drift-use" data-finding="' + f.finding_id +
          '" aria-label="Use sheet value for ' + escapeHtml(name) + '">Use sheet value</button>';
    }
    return '<li class="flora-sheet-drift-line"><code>' + escapeHtml(name) + "</code>: import " +
      quoted(f.value_at_import) + " → sheet " + quoted(f.value_in_sheet) + " · FLoRA " +
      quoted(t.flora_value) + " " + state + action + "</li>";
  }).join("");
  return '<section class="src-group flora-sheet-drift" id="flora-sheet-drift" aria-labelledby="flora-sheet-drift-title">' +
    '<h4 id="flora-sheet-drift-title">Sheet edited after import</h4>' +
    '<p class="flora-sheet-drift-where">' + rows.join("; ") + checked + "</p>" +
    '<ul class="flora-sheet-drift-list">' + lines + "</ul>" +
    '<p class="flora-sheet-drift-help">“Use sheet value” fills the field below; review it, then Save corrections. ' +
    '<button type="button" class="link-btn flora-sheet-drift-all" data-search="' + escapeHtml(rec.flora_id || "") +
    '">Keep FLoRA value or see all in Sheet edits</button></p></section>';
}

/** Redraw the sheet-edit box alone, as redrawFloraFindings does. */
function redrawFloraSheetDrift() {
  const box = $("#flora-sheet-drift");
  if (box && _floraCurrent) box.outerHTML = floraSheetDrift(_floraCurrent);
}

/** The editor box's "Use sheet value": fill that field in place, nothing saved. */
function floraUseSheetValue(button) {
  const rec = _floraCurrent;
  const f = rec && ((rec.sheet_drift || {}).fields || [])
    .find((x) => String(x.finding_id) === button.dataset.finding);
  const t = f && (f.targets || [])[0];
  if (!f || !t || !f.flora_field) return;
  f._filled = true;
  redrawFloraSheetDrift();
  floraPrefill({ [f.flora_field]: t.sheet_value_for_flora },
               { [f.flora_field]: srcDriftNote(f.source_label, f.sheet_row_number, f) });
}

/** "Keep FLoRA value or see all in Sheet edits": the view, filtered to this record.
 *  Leaving the editor drops its unsaved edits, so it asks first when there are any. */
async function floraOpenSheetEdits(search) {
  const unsaved = _floraCurrent && _floraCurrent.editing ? collectFloraEdits() : { fields: {}, revert: [] };
  if ((Object.keys(unsaved.fields).length || unsaved.revert.length) &&
      !(await showConfirm("Leave the editor? Its unsaved edits are discarded."))) return;
  _floraOpenSeq++;
  _floraCurrent = null;
  $("#flora-detail-modal").classList.add("hidden");
  document.body.style.overflow = "";
  if ($("#admin-tab-sources").classList.contains("hidden")) switchAdminTab("sources");
  showSourceDrift({ state: "all", search: search || "", source: "" });
}

/** What the entry checks found in this record (entry_checks.py), problems first:
 *  each open finding with a "Not a problem" button, or the mark someone gave it with
 *  Undo, and when the checks last ran. A finding is referred to by its place in
 *  rec.check_findings: its key holds arbitrary text. */
function floraFindings(rec) {
  const findings = rec.check_findings || [];
  const items = findings.map((f, i) => floraFinding(rec, f, i)).join("");
  return '<div class="src-group flora-findings" id="flora-findings"><h4>Check findings</h4>' +
    (items ? '<ul class="flora-findings-list">' + items + "</ul>"
           : '<p class="src-dim2">No open findings.</p>') +
    '<p class="flora-findings-runs">' + floraCheckRuns(rec.check_runs) + "</p></div>";
}

function floraFinding(rec, f, i) {
  const problem = f.level === "problem";
  const others = (f.flora_ids || []).filter((id) => id !== rec.flora_id);
  const mark = f.dismissed_at
    ? '<div class="flora-finding-mark">Marked not a problem by <b>' + escapeHtml(f.dismissed_by) + "</b> on " +
      escapeHtml(new Date(f.dismissed_at).toLocaleDateString()) + ": " + escapeHtml(f.dismiss_note) +
      ' <button type="button" class="link-btn flora-undismiss-btn" data-finding="' + i + '">Undo</button>' +
      ' <span class="flora-finding-msg"></span></div>'
    : '<button type="button" class="ghost-btn flora-dismiss-btn" data-finding="' + i + '">Not a problem</button>' +
      '<div class="flora-dismiss-form hidden" data-finding-form="' + i + '">' +
        '<textarea class="src-input flora-dismiss-note" rows="2" maxlength="1000" ' +
          'placeholder="Why this is not a problem (required)" aria-label="Why this is not a problem"></textarea>' +
        '<div class="flora-dismiss-actions">' +
          '<button type="button" class="btn-primary flora-dismiss-save" data-finding="' + i + '">Save</button>' +
          '<button type="button" class="ghost-btn flora-dismiss-cancel" data-finding="' + i + '">Cancel</button>' +
          '<span class="flora-finding-msg"></span></div></div>';
  return '<li class="flora-finding' + (f.dismissed_at ? " flora-finding-dismissed" : "") + '">' +
    '<div class="flora-finding-head"><span class="flora-level-badge ' +
      (problem ? "flora-level-problem" : "flora-level-possible") + '">' +
      (problem ? "Problem" : "Possible problem") + "</span> <b>" +
      escapeHtml(f.check_heading || f.check_code) + "</b>" +
      (f.column_name ? " <code>" + escapeHtml(f.column_name) + "</code>" : "") + "</div>" +
    (floraBlank(f.value) ? "" : '<code class="flora-finding-value">' + escapeHtml(f.value) + "</code>") +
    (f.detail ? '<div class="flora-finding-detail">' + escapeHtml(f.detail) + "</div>" : "") +
    '<div class="flora-finding-meta">First seen ' + escapeHtml(new Date(f.first_seen_at).toLocaleDateString()) +
      (others.length ? " · Also about FLoRA record" + (others.length === 1 ? " " : "s ") +
        others.map((id) => "<code>" + escapeHtml(id) + "</code>").join(", ") : "") + "</div>" +
    mark + "</li>";
}

/** When each part last ran: a finding is as fresh as the run that found it. */
function floraCheckRuns(runs) {
  const when = (run) => {
    if (!run) return "not yet";
    const at = escapeHtml(new Date(run.finished_at || run.started_at).toLocaleString());
    return run.status === "finished" ? at : at + " (" + escapeHtml(run.status) + ")";
  };
  return "Checks last ran: " + when((runs || {}).structural) + "; network: " + when((runs || {}).network) +
    ". A saved correction is checked again within about 5 minutes.";
}

/** Redraw the findings alone: reloading the record would drop unsaved corrections. */
function redrawFloraFindings() {
  const box = $("#flora-findings");
  if (box && _floraCurrent) box.outerHTML = floraFindings(_floraCurrent);
}

/** Save a "Not a problem" with its comment, or withdraw one (Undo). */
async function markFloraFinding(index, dismiss) {
  const rec = _floraCurrent;
  const f = rec && (rec.check_findings || [])[index];
  if (!f) return;
  const box = $("#flora-findings");
  const scope = dismiss ? box.querySelector('[data-finding-form="' + index + '"]')
                        : box.querySelector('.flora-undismiss-btn[data-finding="' + index + '"]').parentElement;
  const msg = scope.querySelector(".flora-finding-msg");
  const note = dismiss ? scope.querySelector(".flora-dismiss-note").value.trim() : "";
  if (dismiss && note.length < 3) {
    msg.innerHTML = '<span class="src-fresh-warn">Say why this is not a problem: at least 3 characters.</span>';
    scope.querySelector(".flora-dismiss-note").focus();
    return;
  }
  const buttons = [...scope.querySelectorAll("button")];
  buttons.forEach((b) => { b.disabled = true; });
  msg.textContent = "Saving…";
  try {
    const res = await adminApi("/flora/findings/dismiss", dismiss ? "POST" : "DELETE",
      dismiss ? { finding_key: f.finding_key, note } : { finding_key: f.finding_key });
    // Dropped if the editor moved on to another record meanwhile.
    if (_floraCurrent !== rec) return;
    Object.assign(f, dismiss
      ? { dismissed_at: res.dismissed_at, dismissed_by: res.dismissed_by, dismiss_note: res.dismiss_note }
      : { dismissed_at: null, dismissed_by: null, dismiss_note: null });
    redrawFloraFindings();
    showToast(dismiss ? "Marked not a problem." : "Undone: the finding needs review again.");
    fetchFloraRecords();   // the counts and the list's chip move
  } catch (err) {
    buttons.forEach((b) => { b.disabled = false; });
    msg.innerHTML = '<span class="src-fresh-warn">' + escapeHtml(err.message) + "</span>";
  }
}

function floraFindingClick(btn) {
  const i = Number(btn.dataset.finding);
  if (btn.classList.contains("flora-dismiss-save")) { markFloraFinding(i, true); return; }
  if (btn.classList.contains("flora-undismiss-btn")) { markFloraFinding(i, false); return; }
  // "Not a problem" opens the comment box in its place; Cancel closes it, emptied.
  const box = $("#flora-findings");
  const form = box.querySelector('[data-finding-form="' + i + '"]');
  const opening = btn.classList.contains("flora-dismiss-btn");
  form.classList.toggle("hidden", !opening);
  box.querySelector('.flora-dismiss-btn[data-finding="' + i + '"]').classList.toggle("hidden", opening);
  const note = form.querySelector(".flora-dismiss-note");
  if (opening) { note.focus(); return; }
  note.value = "";
  form.querySelector(".flora-finding-msg").textContent = "";
}

/** Settle the clash with one of the duplicates' outcomes: the published one is
 *  confirmed, another is published instead. Logged with the note either way. */
async function confirmFloraOutcome(choice) {
  const rec = _floraCurrent;
  if (!rec || !rec.editing) return;
  const buttons = [...$("#flora-detail-body").querySelectorAll(".flora-choose-btn")];
  const msg = $("#flora-save-msg");
  buttons.forEach((b) => { b.disabled = true; });
  const keeps = choice === rec.outcome;
  msg.textContent = keeps ? "Confirming…" : "Changing the outcome…";
  const seq = _floraOpenSeq;
  try {
    const res = await adminApi("/flora/" + encodeURIComponent(rec.flora_id) + "/confirm-outcome", "POST", {
      version: rec.editing.version, note: ($("#flora-confirm-note") || {}).value || "", outcome: choice,
    });
    // Confirming moves no published value, so the stored dataset has nothing to catch
    // up on (publish() reports false for it): no "next pipeline run".
    const outcome = !res.change_id
      ? "Nothing to change: the outcome is already a correction."
      : keeps ? "Outcome confirmed."
      : "Outcome changed to " + choice + ". " + floraPublishedNote(res);
    showToast(outcome);
    fetchFloraRecords();
    if (seq === _floraOpenSeq) await openFloraRecord(rec.flora_id, floraNotice(outcome, res.warnings));
  } catch (err) {
    buttons.forEach((b) => { b.disabled = false; });
    floraChangeFailed(err, rec, msg);
  }
}

/** Change the record to the other type, with that type's outcome, after saying what
 *  the change does. The required fields are sent, the others only when filled in: a
 *  blank that is sent is stored as a deliberate blank. */
async function changeFloraType() {
  const rec = _floraCurrent;
  const change = rec && rec.editing && rec.editing.type_change;
  const box = $("#flora-type-change");
  if (!change || !box) return;
  const btn = $("#flora-type-submit");
  const msg = $("#flora-type-msg");
  const fields = {};
  change.fields.forEach((f) => {
    const value = box.querySelector('[data-type-field="' + CSS.escape(f.field) + '"]').value;
    if (f.required || value.trim()) fields[f.field] = value;
  });
  const note = $("#flora-type-note").value.trim();
  const labels = new Map(rec.editing.fields.map((f) => [f.field, f.label]));
  // Plain text, as the restore's: showConfirm does not render markup.
  const said = ["Change " + (rec.flora_id || "this record") + " from a " + rec.type + " to a " + change.type + "?",
    change.fields.filter((f) => f.required).map((f) => f.label + ": " + fields[f.field]).join("; ") + "."];
  if (change.type === "replication") said.push("Its axes are cleared.");
  // Going back to the type it was built as, it shows the quote derived for that type.
  if (change.derived_type) {
    said.push("It goes back to the type it was built as" +
      (change.type === "replication" ? ", with the quote it was built with unless you enter one." : "."));
  } else if (change.type === "replication") {
    said.push("It keeps the joined axis quote it was built with unless you enter one.");
  } else if (!fields.outcome_computational_quote && !fields.outcome_robustness_quote) {
    said.push("It shows no quote until axis quotes are added.");
  }
  if (change.drops.length) {
    said.push("These corrections leave the record and stay in the log: " +
      change.drops.map((f) => labels.get(f) || f).join(", ") + ".");
  }
  const unsaved = collectFloraEdits();
  if (Object.keys(unsaved.fields).length || unsaved.revert.length) said.push("Unsaved edits are discarded.");
  if (!(await showConfirm(said.join(" ")))) { btn.focus(); return; }
  box.dataset.sending = "1";
  btn.disabled = true;
  msg.textContent = "Changing the type…";
  const seq = _floraOpenSeq;
  try {
    const res = await adminApi("/flora/" + encodeURIComponent(rec.flora_id) + "/type", "POST", {
      type: change.type, fields, version: rec.editing.version, notes: note ? { type: note } : {},
    });
    const outcome = "Changed to a " + change.type + ". " + floraPublishedNote(res);
    showToast(outcome);
    fetchFloraRecords();        // the grid's type, its corrected badge and the counts
    if (seq !== _floraOpenSeq) return;
    await openFloraRecord(rec.flora_id, floraNotice(outcome, res.warnings));
    // The section the focus was in is gone: put it on the one drawn for the new type.
    if (_floraCurrent !== rec && _floraCurrent?.flora_id === rec.flora_id) {
      const target = $("#flora-type-change summary") || $("#flora-save-msg");
      if (target && target.tagName !== "SUMMARY") target.tabIndex = -1;
      target?.focus();
    }
  } catch (err) {
    delete box.dataset.sending;
    floraChangeFailed(err, rec, msg);
    if (err.status === 409) return;     // it reloads; another try could only clash again
    floraTypeReady();
    btn.focus();                        // disabling it took the focus away
  }
}

/** Only what the editor changed: the server diffs again, but sending untouched
 *  fields would make it validate values nobody meant to correct. */
function collectFloraEdits() {
  const specs = new Map(((_floraCurrent.editing || {}).fields || []).map((f) => [f.field, f]));
  const fields = {};
  const revert = [];
  const notes = {};
  $("#flora-detail-body").querySelectorAll("[data-field]").forEach((el) => {
    const f = specs.get(el.dataset.field);
    if (!f) return;
    if (el.dataset.revert === "1") revert.push(f.field);
    else if (floraLines(el.value) !== floraLines(f.value)) fields[f.field] = el.value;
    else return;
    const note = $("#flora-detail-body").querySelector('[data-note-for="' + CSS.escape(f.field) + '"]');
    if (note && note.value.trim()) notes[f.field] = note.value.trim();
  });
  return { fields, revert, notes };
}

async function saveFloraRecord() {
  const rec = _floraCurrent;
  if (!rec || !rec.editing) return;
  const btn = $("#flora-save-btn");
  const msg = $("#flora-save-msg");
  const edits = collectFloraEdits();
  if (!Object.keys(edits.fields).length && !edits.revert.length) {
    msg.textContent = "Nothing changed.";
    return;
  }
  btn.disabled = true;
  msg.textContent = "Saving…";
  const seq = _floraOpenSeq;
  try {
    const res = await adminApi("/flora/" + encodeURIComponent(rec.flora_id), "PATCH", {
      fields: edits.fields, revert: edits.revert, version: rec.editing.version, notes: edits.notes,
    });
    const changed = (res.changed_fields || []).length;
    const reverted = (res.reverted_fields || []).length;
    const parts = [];
    if (changed) parts.push(changed + " field" + (changed === 1 ? "" : "s") + " corrected");
    if (reverted) parts.push(reverted + " reverted");
    const outcome = res.change_id
      ? "Saved — " + (parts.join(", ") || "logged") + ". " + floraPublishedNote(res)
      : "Nothing changed.";
    showToast(outcome);
    fetchFloraRecords();
    // Reload for the new version, values and history — unless the editor was closed
    // or another record opened while this was saving.
    if (seq === _floraOpenSeq) await openFloraRecord(rec.flora_id, floraNotice(outcome, res.warnings));
  } catch (err) {
    btn.disabled = false;
    floraChangeFailed(err, rec, msg);
  }
}

/** The save bar's account of a change: what happened, and any warning about it. */
function floraNotice(outcome, warnings) {
  return '<span class="flora-notice">' + escapeHtml(outcome) + "</span>" +
    (warnings || []).map((w) => '<span class="flora-warning">⚠ ' + escapeHtml(w) + "</span>").join("");
}

function floraPublishedNote(res) {
  return res.published
    ? "The stored dataset is updated."
    : "It reaches the stored dataset at the next pipeline run.";
}

function floraChangeFailed(err, rec, msg) {
  // 409: someone else changed this record while it was open. Reloading is the only
  // safe move; overwriting their change is what the version guards against.
  if (err.status === 409) {
    msg.innerHTML = '<span class="src-fresh-warn">Changed by someone else — reloading…</span>';
    const seq = _floraOpenSeq;
    setTimeout(() => { if (seq === _floraOpenSeq) openFloraRecord(rec.flora_id); }, 1200);
  } else {
    msg.innerHTML = '<span class="src-fresh-warn">' + escapeHtml(err.message) + "</span>";
  }
}

async function restoreFloraRecord(changeId) {
  const rec = _floraCurrent;
  if (!rec || !rec.editing) return;
  const msg = $("#flora-save-msg");
  const target = changeId ? "as it was right after change #" + changeId : "to the original, derived values";
  const ok = await showConfirm("Put " + (rec.flora_id || "this record") + " back " + target + "? " +
    "Unsaved edits in the form are discarded. The restore is logged as a new change, so it can be undone.");
  if (!ok) return;
  msg.textContent = "Restoring…";
  const seq = _floraOpenSeq;
  try {
    const res = await adminApi("/flora/" + encodeURIComponent(rec.flora_id) + "/restore", "POST", {
      change_id: changeId, version: rec.editing.version,
      note: ($("#flora-restore-note") || {}).value || "",
    });
    const outcome = res.change_id
      ? "Restored — " + (changeId ? "the record is as it was after #" + changeId : "the original values are back") +
        ". " + floraPublishedNote(res)
      : "Nothing to restore: the record already has those values.";
    showToast(outcome);
    fetchFloraRecords();
    if (seq === _floraOpenSeq) await openFloraRecord(rec.flora_id, floraNotice(outcome, res.warnings));
  } catch (err) {
    floraChangeFailed(err, rec, msg);
  }
}

$("#flora-detail-body")?.addEventListener("click", (e) => {
  if (e.target.closest("#flora-save-btn")) { saveFloraRecord(); return; }
  if (e.target.closest("#flora-type-submit")) { changeFloraType(); return; }
  if (e.target.closest("#flora-exclude-start")) { excludeFloraRecord(); return; }
  const entry = e.target.closest(".flora-manual-open");
  if (entry) { openManualRecord(entry.dataset.manualId); return; }
  const choose = e.target.closest(".flora-choose-btn");
  if (choose) { confirmFloraOutcome(choose.dataset.outcome); return; }
  const restore = e.target.closest(".flora-restore-btn");
  if (restore) { restoreFloraRecord(Number(restore.dataset.changeId)); return; }
  const finding = e.target.closest("#flora-findings button[data-finding]");
  if (finding) { floraFindingClick(finding); return; }
  const sheetValue = e.target.closest(".flora-sheet-drift-use");
  if (sheetValue) { floraUseSheetValue(sheetValue); return; }
  const sheetEdits = e.target.closest(".flora-sheet-drift-all");
  if (sheetEdits) { floraOpenSheetEdits(sheetEdits.dataset.search); return; }
  const revert = e.target.closest(".flora-revert-btn");
  if (!revert || !_floraCurrent) return;
  const name = revert.dataset.revertField;
  const f = ((_floraCurrent.editing || {}).fields || []).find((x) => x.field === name);
  const control = $("#flora-detail-body").querySelector('[data-field="' + CSS.escape(name) + '"]');
  if (!f || !control || !f.edit) return;
  // Shown now, dropped on save. Typing into the field afterwards cancels it.
  const derived = floraBlank(f.edit.derived) ? "" : String(f.edit.derived);
  if (control.tagName === "SELECT" && derived &&
      ![...control.options].some((o) => o.value === derived)) {
    control.add(new Option(derived, derived), 1);
  }
  control.value = derived;
  control.dataset.revert = "1";
  floraToggleNote(control);
  revert.textContent = "Will revert when you save";
  revert.disabled = true;
});

$("#flora-detail-body")?.addEventListener("input", (e) => {
  if (e.target.closest("#flora-type-change")) { floraTypeReady(); return; }
  const control = e.target.closest("[data-field]");
  if (!control) return;
  if (control.dataset.revert !== "1") { floraToggleNote(control); return; }
  delete control.dataset.revert;
  floraToggleNote(control);
  const button = $("#flora-detail-body").querySelector(
    '[data-revert-field="' + CSS.escape(control.dataset.field) + '"]');
  if (button) { button.textContent = "Revert to derived value"; button.disabled = false; }
});

$("#flora-detail-close")?.addEventListener("click", closeFloraRecord);
if ($("#flora-detail-modal")) onBackdropClick($("#flora-detail-modal"), closeFloraRecord);

/* ---------- FLoRA: records added by hand ----------
   An admin adds a replication or reproduction that no source holds
   (manual_records.py). Each save is a MAN- source row at once, so the record is in
   the grid straight away and gets its FLoRA ID at the next pipeline run. One with
   the identifiers of a record another source holds is absorbed into that record
   instead: it keeps its ID and values, the entry only fills its blanks. Duplicates
   are warnings, never refusals; every answer says which of the two happens. The
   entries are listed from their own table under "Added by hand", since an absorbed
   one has no row of its own in the grid. */

let _manualOptions = null;      // the form's vocabularies, fetched once
let _manualCurrent = null;      // the entry open in the form, as the server sent it; null for a new one
let _manualToken = null;        // made when a new form opens: a repeated submit returns the saved entry
let _manualCheckTimer = null;
let _manualCheckSeq = 0;        // a duplicate check that comes back after a newer one is dropped
let _manualOpenSeq = 0;         // likewise for a load that comes back after the form moved on
let _manualSaving = false;
let _manualListSeq = 0;         // an entries list that comes back after a newer one is dropped
let _manualShowWithdrawn = false;

const MANUAL_ORIGINAL = [
  { f: "doi_o", label: "DOI", hint: "10.1234/abcd" },
  { f: "url_o", label: "Link", hint: "https://…" },
  { f: "ref_o", label: "Reference (APA)", hint: "Required without a DOI", long: true },
  { f: "study_o", label: "Study", hint: "Study number within the paper" },
  { f: "alt_identifier_o", label: "Alternative identifier" },
];
const MANUAL_REPLICATION = [
  { f: "doi_r", label: "DOI", hint: "A DOI or a link is required" },
  { f: "url_r", label: "Link", hint: "https://…" },
  { f: "year_r", label: "Year", hint: "2024" },
  { f: "ref_r", label: "Reference (APA)", hint: "Required without a DOI", long: true },
  { f: "alt_identifier_r", label: "Alternative identifier" },
  { f: "abstract_r", label: "Abstract", hint: "Filled from the DOI's metadata when left blank", long: true },
];
const MANUAL_AXES = [
  { verdict: "outcome_computation", quote: "outcome_computational_quote",
    source: "out_quote_computational_source", label: "Computational" },
  { verdict: "outcome_robustness", quote: "outcome_robustness_quote",
    source: "out_quote_robust_source", label: "Robustness" },
];
const MANUAL_REPLICATION_OUTCOME = ["outcome", "outcome_quote", "out_quote_source"];
const MANUAL_SOURCE_HINT = "abstract when the quote is in it, else full_text";
const MANUAL_STATE_LABELS = {
  awaiting_id: "Its own record, no FLoRA ID yet", in_flora: "In FLoRA",
  absorbed: "Merged into another record", withdrawn: "Withdrawn",
  ruled_duplicate: "Ruled a duplicate", excluded: "Excluded", left_out: "Left out", unknown: "Not in the build",
};

function manualFieldNames() {
  return [...MANUAL_ORIGINAL, ...MANUAL_REPLICATION].map((x) => x.f)
    .concat(MANUAL_REPLICATION_OUTCOME, MANUAL_AXES.flatMap((a) => [a.verdict, a.quote, a.source]));
}

/** The flat reproduction outcome both verdicts give, as the build derives it. */
function manualDerivedOutcome(computation, robustness) {
  const c = (_manualOptions?.outcome_computation || []).filter((v) => v !== "cannot_be_determined");
  const r = (_manualOptions?.outcome_robustness || []).filter((v) => v !== "cannot_be_determined");
  return c.includes(computation) && r.includes(robustness) ? computation + ", " + robustness : "cannot_be_determined";
}

function manualControl(name, value, opts) {
  const v = floraBlank(value) ? "" : String(value);
  const attrs = ' class="src-input' + (opts.long ? " src-textarea" : "") + '" id="fm-' + name +
    '" data-mfield="' + name + '"' + (opts.disabled ? " disabled" : "") +
    (opts.hint ? ' placeholder="' + escapeHtml(opts.hint) + '"' : "");
  if (opts.choices) {
    const choices = opts.choices.slice();
    if (v && !choices.includes(v)) choices.unshift(v);
    return "<select" + attrs + '><option value="">—</option>' + choices.map((c) =>
      '<option value="' + escapeHtml(c) + '"' + (c === v ? " selected" : "") + ">" + escapeHtml(c) + "</option>"
    ).join("") + "</select>";
  }
  if (opts.long) return "<textarea" + attrs + ' rows="3">' + escapeHtml(v) + "</textarea>";
  return '<input type="text"' + attrs + ' value="' + escapeHtml(v) + '">';
}

function manualField(name, label, value, opts) {
  return '<div class="src-field' + (opts.long ? " src-field-long" : "") + '" data-mfield-row="' + name + '">' +
    '<label for="fm-' + name + '">' + escapeHtml(label) + (opts.required ? ' <span class="flora-manual-req">required</span>' : "") +
    "</label><div>" + manualControl(name, value, opts) +
    '<div class="flora-manual-error" data-error-for="' + name + '" hidden></div></div></div>';
}

/** What the build makes of an entry. Once the registry knows it under a FLoRA ID, its
 *  own or that of the record it is merged into, it is frozen: the fix is made in that
 *  record's FLoRA editor, which the button opens. */
function manualStateBox(entry) {
  const s = entry.state || {};
  let actions = "";
  if (s.flora_id && !s.retired && entry.status === "active") {
    actions += ' <button type="button" class="ghost-btn flora-manual-open-record" data-flora-id="' +
      escapeHtml(s.flora_id) + '">Fix it in the FLoRA editor for ' + escapeHtml(s.flora_id) + "</button>";
  } else if (s.into_flora_id) {
    actions += ' <button type="button" class="ghost-btn flora-manual-open-record" data-flora-id="' +
      escapeHtml(s.into_flora_id) + '">Open ' + escapeHtml(s.into_flora_id) + "</button>";
  }
  return '<div class="flora-manual-state flora-manual-state-' + escapeHtml(s.code || "unknown") + '" role="status">' +
    "<b>" + escapeHtml(MANUAL_STATE_LABELS[s.code] || "State") + ".</b> " + escapeHtml(s.message || "") + actions + "</div>";
}

function manualHistory(events) {
  if (!events || !events.length) return "";
  const what = { create: "Added", edit: "Changed", withdraw: "Withdrew", restore: "Restored" };
  return '<details class="flora-changes" id="flora-manual-history"><summary>History (' + events.length + ")</summary>" +
    '<div class="admin-table-wrap"><table class="admin-table flora-changes-table"><thead><tr>' +
    "<th>When</th><th>Who</th><th>What</th><th>Note</th></tr></thead><tbody>" +
    events.map((e) => {
      const changes = Object.keys(e.changes || {}).map((field) => {
        const [before, after] = e.changes[field];
        return '<div class="flora-change-field"><code>' + escapeHtml(field) + "</code> " +
          floraChangeValue(before) + " → " + floraChangeValue(after) + "</div>";
      }).join("");
      return "<tr><td>" + escapeHtml(new Date(e.occurred_at).toLocaleString()) + "</td><td>" +
        escapeHtml(e.admin_handle) + "</td><td>" + escapeHtml(what[e.action] || e.action) +
        (e.action === "create" ? "" : changes) + "</td><td>" +
        (e.note ? escapeHtml(e.note) : '<span class="src-dim2">—</span>') + "</td></tr>";
    }).join("") + "</tbody></table></div></details>";
}

/** Withdraw (with a reason, confirmed in the form, never a browser dialog) or restore. */
function manualLifecycle(entry) {
  const s = entry.state || {};
  if (entry.status === "withdrawn") {
    return '<div class="flora-manual-lifecycle"><h4>Restore</h4>' +
      "<p>It comes back with the same source row " + escapeHtml(entry.display_id) +
      (s.flora_id ? " and, at the next pipeline run, its FLoRA ID " + escapeHtml(s.flora_id) : "") +
      ", unless another source has taken its identifiers meanwhile.</p>" +
      '<input class="src-input" id="flora-manual-restore-note" type="text" maxlength="1000" ' +
      'placeholder="Note (optional)" aria-label="Note on the restore">' +
      ' <button type="button" class="ghost-btn" id="flora-manual-restore">Restore</button></div>';
  }
  // What withdrawing does depends on the registry, so the server says it (withdraw_effect).
  const effect = s.withdraw_effect || "It leaves the FLoRA tab at once.";
  return '<div class="flora-manual-lifecycle"><button type="button" class="ghost-btn" id="flora-manual-withdraw-start">' +
    "Withdraw from FLoRA…</button>" +
    '<div class="flora-manual-confirm hidden" id="flora-manual-withdraw-box"><p>' + escapeHtml(effect) +
    " The entry and its source row are kept, marked withdrawn, and can be restored.</p>" +
    '<label for="flora-manual-reason">Why is it withdrawn? <span class="flora-manual-req">required</span></label>' +
    '<textarea class="src-input src-textarea" id="flora-manual-reason" maxlength="1000" rows="2"></textarea>' +
    '<div class="flora-manual-error" data-error-for="reason" hidden></div>' +
    '<div class="flora-manual-confirm-actions"><button type="button" class="btn-primary flora-manual-danger" ' +
    'id="flora-manual-withdraw">Withdraw</button> <button type="button" class="ghost-btn" ' +
    'id="flora-manual-withdraw-cancel">Keep it</button></div></div></div>';
}

/** The form: a new entry, or an existing one (read-only once it is frozen). */
function renderManualForm(entry) {
  _manualCurrent = entry;
  const editable = !entry || Boolean(entry.state && entry.state.editable);
  const v = entry || { type: "replication" };
  const kind = v.type === "reproduction" ? "reproduction" : "replication";
  const opts = _manualOptions || {};
  const field = (spec, required) => manualField(spec.f, spec.label, v[spec.f],
    { long: spec.long, hint: editable ? spec.hint : "", disabled: !editable, required });
  $("#flora-manual-title").textContent = entry ? entry.display_id + " · added by hand" : "Add a record by hand";

  const head = entry
    ? manualStateBox(entry) + '<p class="flora-detail-source">Added by <b>' + escapeHtml(entry.created_by) + "</b> on " +
      escapeHtml(new Date(entry.created_at).toLocaleString()) +
      (entry.updated_by && entry.version > 1 ? " · last changed by <b>" + escapeHtml(entry.updated_by) + "</b>" : "") +
      " · source record <code>" + escapeHtml(entry.display_id) + "</code></p>"
    : '<p class="flora-edit-note">For a replication or reproduction that no source holds. It goes through the same ' +
      "build as every other row: if a record already has its identifiers, this entry only fills that record’s " +
      "blanks. It appears in this tab at once and gets its FLoRA ID at the next pipeline run.</p>";

  const typeRow = '<div class="flora-manual-type" role="radiogroup" aria-label="Type">' +
    ["replication", "reproduction"].map((t) =>
      '<label><input type="radio" name="flora-manual-type" value="' + t + '"' + (t === kind ? " checked" : "") +
      (editable ? "" : " disabled") + "> " + (t === "replication" ? "Replication" : "Reproduction") + "</label>"
    ).join("") + "</div>";

  const replicationOutcome = '<div class="src-group flora-manual-outcome" data-outcome-for="replication">' +
    "<h4>Outcome</h4>" +
    manualField("outcome", "Outcome", v.outcome, { choices: opts.outcomes || [], disabled: !editable, required: true }) +
    manualField("outcome_quote", "Quote", v.outcome_quote, { long: true, disabled: !editable, required: true }) +
    manualField("out_quote_source", "Quote source", v.out_quote_source,
      { disabled: !editable, hint: editable ? MANUAL_SOURCE_HINT : "" }) + "</div>";
  const reproductionOutcome = MANUAL_AXES.map((a) =>
    '<div class="src-group flora-manual-outcome" data-outcome-for="reproduction"><h4>' + a.label + "</h4>" +
    manualField(a.verdict, "Verdict", v[a.verdict], { choices: opts[a.verdict] || [], disabled: !editable, required: true }) +
    manualField(a.quote, "Quote", v[a.quote], { long: true, disabled: !editable,
      hint: editable ? "Required unless the verdict is not checked" : "" }) +
    manualField(a.source, "Quote source", v[a.source], { disabled: !editable,
      hint: editable ? MANUAL_SOURCE_HINT : "" }) + "</div>"
  ).join("") + '<p class="flora-manual-derived" data-outcome-for="reproduction">FLoRA outcome: ' +
    '<b id="flora-manual-derived"></b></p>';

  // Once kept apart, its source row is ruled distinct; that ruling is changed in Source Records.
  const keep = '<label class="flora-manual-keep hidden" id="flora-manual-keep-row"' +
    (v.keep_distinct ? tip("Its source row is ruled a different study; change that in Source Records.") : "") +
    '><input type="checkbox" id="flora-manual-keep"' + (v.keep_distinct ? " checked" : "") +
    (editable && !v.keep_distinct ? "" : " disabled") + "> " +
    "This is a different study from the record(s) above — keep it as its own record</label>";

  const save = editable
    ? '<div class="src-save-bar"><span id="flora-manual-msg" class="src-dim2"></span>' +
      '<button type="button" class="ghost-btn" id="flora-manual-cancel">' + (entry ? "Close" : "Cancel") + "</button>" +
      '<button type="button" class="btn-primary" id="flora-manual-save">' + (entry ? "Save changes" : "Add to FLoRA") +
      "</button></div>"
    : '<div class="src-save-bar"><span id="flora-manual-msg" class="src-dim2"></span>' +
      '<button type="button" class="ghost-btn" id="flora-manual-cancel">Close</button></div>';

  $("#flora-manual-body").innerHTML =
    head +
    '<div id="flora-manual-notice" class="flora-manual-notice hidden" role="status"></div>' +
    typeRow +
    '<div class="src-group"><h4>Original</h4>' +
      MANUAL_ORIGINAL.map((x) => field(x, false)).join("") + "</div>" +
    '<div class="src-group"><h4 id="flora-manual-side">' + (kind === "reproduction" ? "Reproduction" : "Replication") + "</h4>" +
      MANUAL_REPLICATION.map((x) => field(x, false)).join("") + "</div>" +
    replicationOutcome + reproductionOutcome +
    '<div class="src-group"><h4>Why is it added?</h4>' +
      manualField("note", "Internal note", v.note, { long: true, disabled: !editable, required: true,
        hint: editable ? "Where it comes from and why it is added. Never published." : "" }) + "</div>" +
    '<div id="flora-manual-dups" class="flora-manual-dups" aria-live="polite"></div>' + keep +
    (entry ? manualHistory(entry.events) + manualLifecycle(entry) : "") +
    save;
  manualTypeChanged(false);
  // An entry being changed shows what it shares at once; a new one once its identifiers are typed.
  if (entry && editable) runManualCheck();
  manualSuggestSources();
}

/** A blank quote source is worked out from the abstract on save, so each blank field
 *  shows, as its placeholder, what it would be. */
function manualSuggestSources() {
  const abstract = $("#fm-abstract_r")?.value;
  [{ quote: "outcome_quote", source: "out_quote_source" }, ...MANUAL_AXES].forEach(({ quote, source }) => {
    const control = $("#fm-" + source);
    if (!control || control.disabled) return;
    const suggested = suggestQuoteSource($("#fm-" + quote)?.value, abstract);
    control.placeholder = suggested ? suggested + " (suggested)" : MANUAL_SOURCE_HINT;
  });
}

/** Show the outcome block of the chosen type, and the reproduction's derived outcome. */
function manualTypeChanged(check = true) {
  const body = $("#flora-manual-body");
  const kind = body.querySelector('input[name="flora-manual-type"]:checked')?.value || "replication";
  body.querySelectorAll("[data-outcome-for]").forEach((el) => el.classList.toggle("hidden", el.dataset.outcomeFor !== kind));
  const side = $("#flora-manual-side");
  if (side) side.textContent = kind === "reproduction" ? "Reproduction" : "Replication";
  const derived = $("#flora-manual-derived");
  if (derived) derived.textContent = manualDerivedOutcome($("#fm-outcome_computation")?.value, $("#fm-outcome_robustness")?.value);
  if (check) scheduleManualCheck();
}

function collectManualPayload() {
  const body = $("#flora-manual-body");
  const kind = body.querySelector('input[name="flora-manual-type"]:checked')?.value || "replication";
  const fields = { type: kind };
  const other = kind === "replication" ? MANUAL_AXES.flatMap((a) => [a.verdict, a.quote, a.source]) : MANUAL_REPLICATION_OUTCOME;
  manualFieldNames().forEach((name) => {
    const control = $("#fm-" + name);
    const value = control ? control.value.trim() : "";
    fields[name] = other.includes(name) || !value ? null : value;
  });
  // The tick counts only while it is offered: hidden, there is nothing to keep apart.
  const keepShown = !$("#flora-manual-keep-row")?.classList.contains("hidden");
  return { fields, note: ($("#fm-note")?.value || "").trim(),
           keep_distinct: keepShown && Boolean($("#flora-manual-keep")?.checked) };
}

function scheduleManualCheck() {
  clearTimeout(_manualCheckTimer);
  _manualCheckTimer = setTimeout(runManualCheck, 400);
}

async function runManualCheck() {
  clearTimeout(_manualCheckTimer);
  const seq = ++_manualCheckSeq;
  const box = $("#flora-manual-dups");
  if (!box) return;
  const p = collectManualPayload();
  try {
    const res = await adminApi("/flora/manual/check", "POST", {
      fields: p.fields, keep_distinct: p.keep_distinct, manual_id: _manualCurrent ? _manualCurrent.manual_id : null });
    if (seq !== _manualCheckSeq) return;
    renderManualMatches(res);
  } catch (e) {
    if (seq !== _manualCheckSeq) return;
    box.innerHTML = '<p class="faq-error">Could not check for duplicates: ' + escapeHtml(e.message) + "</p>";
  }
}

function manualMatchItem(m) {
  const id = m.flora_id || m.display_id;
  return "<li><code>" + escapeHtml(m.display_id) + "</code> <span class=\"src-dim2\">" + escapeHtml(m.source) +
    (m.flora_id && m.flora_id !== m.display_id ? " · FLoRA " + escapeHtml(m.flora_id) : "") +
    (m.flora_id ? "" : " · no FLoRA ID yet") + (m.duplicate_status ? " · ruled " + escapeHtml(m.duplicate_status) : "") +
    "</span>" + (m.flora_id ? ' <button type="button" class="link-btn flora-manual-open-record" data-flora-id="' +
    escapeHtml(id) + '">Open ' + escapeHtml(id) + " to correct it instead</button>" : "") + "</li>";
}

/** The duplicate check, as a warning: saving stays possible, except for an exclusion. */
function renderManualMatches(res) {
  const box = $("#flora-manual-dups");
  const save = $("#flora-manual-save");
  const keepRow = $("#flora-manual-keep-row");
  if (!box) return;
  if (!res || !res.ready) {
    box.innerHTML = "";
    keepRow?.classList.add("hidden");
    if (save) save.disabled = false;
    return;
  }
  const m = res.matches || {};
  const shared = (m.same_identifiers || []).concat(m.same_dois_one_link || []);
  const editable = !_manualCurrent || _manualCurrent.state?.editable;
  keepRow?.classList.toggle("hidden", !shared.length || !editable);
  const keepBox = $("#flora-manual-keep");
  if (keepRow?.classList.contains("hidden") && keepBox && !keepBox.disabled) keepBox.checked = false;
  if (save) save.disabled = Boolean(res.excluded);
  const list = (title, items) => items && items.length
    ? '<div class="flora-manual-matches"><b>' + escapeHtml(title) + "</b><ul>" + items.map(manualMatchItem).join("") + "</ul></div>" : "";
  const hidden = (res.hidden || []).length
    ? '<div class="flora-manual-matches"><b>Source rows the build leaves out</b><ul>' + res.hidden.map((h) =>
        "<li><code>" + escapeHtml(h.display_id) + '</code> <span class="src-dim2">' + escapeHtml(h.source) +
        (h.deleted ? " · deleted" : "") + (h.duplicate_status === "duplicate" ? " · ruled a duplicate" : "") +
        "</span></li>").join("") + "</ul></div>" : "";
  const validating = (res.in_validation || []).length
    ? '<div class="flora-manual-matches"><b>On this website</b><ul>' + res.in_validation.map((r) =>
        "<li>" + (r.same_original
          ? "This pair is being validated (entry <code>" + escapeHtml(r.record_id.slice(0, 8)) + "</code>, " +
            escapeHtml(r.validation_status) + "); it reaches FLoRA as a VAL- row."
          : "Entry <code>" + escapeHtml(r.record_id.slice(0, 8)) + "</code> has this replication with another original" +
            (r.validated ? ". To add another original to a validated entry, use Entries → Other originals, so it " +
              "follows the entry’s corrections." : ".")) + "</li>").join("") + "</ul></div>" : "";
  const absorbed = res.placement && res.placement.kind === "absorbed";
  const tone = res.excluded ? "flora-manual-dups-error" : absorbed ? "src-dup-warn" : "flora-manual-dups-ok";
  const headline = res.excluded
    ? "These identifiers are on the exclusion list (" + res.excluded + "), so it cannot be added."
    : res.message;
  box.innerHTML = '<div class="' + tone + '"><p>' + escapeHtml(headline) + "</p>" +
    list("Same identifiers", m.same_identifiers) +
    list("Same DOIs, only one with a replication link", m.same_dois_one_link) +
    list("Same replication, another original", m.same_replication) +
    list("Same paper pair, the other type", m.same_pair_other_type) +
    hidden + validating + "</div>";
}

function clearManualErrors() {
  $("#flora-manual-body").querySelectorAll(".flora-manual-error").forEach((el) => { el.hidden = true; el.textContent = ""; });
  $("#flora-manual-body").querySelectorAll(".flora-manual-invalid").forEach((el) => el.classList.remove("flora-manual-invalid"));
}

function markManualField(name, message) {
  const error = $("#flora-manual-body").querySelector('[data-error-for="' + CSS.escape(name) + '"]');
  const control = $("#fm-" + name) || (name === "reason" ? $("#flora-manual-reason") : null);
  if (error) { error.textContent = message; error.hidden = false; }
  if (control) { control.classList.add("flora-manual-invalid"); control.focus(); }
  return Boolean(error);
}

/** A refusal: a field marked where the server names one, the message otherwise. */
function manualFailed(err, fallback) {
  const d = err.detail;
  if (err.status === 422 && d && typeof d === "object" && !Array.isArray(d) && d.field && markManualField(d.field, d.message)) {
    return "Fix the marked field.";
  }
  if (err.status === 422 && Array.isArray(d)) {
    d.forEach((x) => markManualField(String((x.loc || []).slice(-1)[0] || ""), x.msg));
    return "Fix the marked fields.";
  }
  return (fallback || "") + err.message;
}

function showManualNotice(res) {
  const box = $("#flora-manual-notice");
  if (!box || !res || !res.notice) return;
  box.innerHTML = "<p>" + escapeHtml(res.notice) + "</p>" + (res.run_pipeline
    ? '<button type="button" class="ghost-btn" id="flora-manual-run">Run pipeline now</button> ' +
      '<span class="src-dim2" id="flora-manual-run-msg"></span>' : "");
  box.classList.remove("hidden");
}

async function saveManualRecord() {
  if (_manualSaving) return;
  clearManualErrors();
  const p = collectManualPayload();
  const button = $("#flora-manual-save");
  const msg = $("#flora-manual-msg");
  _manualSaving = true;
  if (button) button.disabled = true;
  if (msg) msg.textContent = "Saving…";
  const seq = _manualOpenSeq;
  try {
    const res = _manualCurrent
      ? await adminApi("/flora/manual/" + encodeURIComponent(_manualCurrent.manual_id), "PATCH",
          { fields: p.fields, note: p.note, keep_distinct: p.keep_distinct, version: _manualCurrent.version })
      : await adminApi("/flora/manual", "POST",
          { fields: p.fields, note: p.note, keep_distinct: p.keep_distinct, client_token: _manualToken });
    // Closed meanwhile: the form is gone, but the lists still catch up.
    if (seq !== _manualOpenSeq) { refreshManualViews(); return; }
    renderManualForm(res);
    showManualNotice(res);
    refreshManualViews();
  } catch (err) {
    if (seq !== _manualOpenSeq) return;
    if (err.status === 409 && err.detail && err.detail.code === "version_conflict") {
      await openManualRecord(_manualCurrent.manual_id);
      const reloaded = $("#flora-manual-msg");
      if (reloaded) reloaded.textContent = "Someone else changed this entry: it is reloaded. Make your change again.";
      return;
    }
    if (msg) msg.textContent = manualFailed(err, "Not saved: ");
  } finally {
    // A form opened meanwhile has its own state (showManualModal reset it).
    if (seq !== _manualOpenSeq) return;
    _manualSaving = false;
    const again = $("#flora-manual-save");
    if (again && !($("#flora-manual-dups .flora-manual-dups-error"))) again.disabled = false;
  }
}

async function manualLifecycleAction(path, body, button) {
  clearManualErrors();
  const seq = _manualOpenSeq;
  button.disabled = true;
  try {
    const res = await adminApi("/flora/manual/" + encodeURIComponent(_manualCurrent.manual_id) + path, "POST",
      Object.assign({ version: _manualCurrent.version }, body));
    if (seq !== _manualOpenSeq) return;
    renderManualForm(res);
    showManualNotice(res);
    refreshManualViews();
  } catch (err) {
    if (seq !== _manualOpenSeq) return;
    button.disabled = false;
    if (err.status === 409 && err.detail && err.detail.code === "version_conflict") {
      await openManualRecord(_manualCurrent.manual_id);
      const msg = $("#flora-manual-msg");
      if (msg) msg.textContent = "Someone else changed this entry: it is reloaded. Try again.";
      return;
    }
    const msg = $("#flora-manual-msg");
    const text = manualFailed(err, "Could not do that: ");
    if (msg) msg.textContent = text;
  }
}

async function runPipelineFromManual(button) {
  const msg = $("#flora-manual-run-msg");
  button.disabled = true;
  try {
    await adminApi("/source-sync/dispatch", "POST", {});
    if (msg) msg.textContent = "Queued. The run gives this record its FLoRA ID; follow it under Source Records.";
  } catch (e) {
    if (e.status === 409) {
      if (msg) msg.textContent = "A pipeline run is already in progress. It includes this record if it has not " +
        "reached its FLoRA IDs stage yet; otherwise the next run does.";
    } else {
      button.disabled = false;
      if (msg) msg.textContent = "Could not start the pipeline: " + e.message;
    }
  }
}

async function loadManualOptions() {
  if (!_manualOptions) _manualOptions = await adminApi("/flora/manual/options");
  return _manualOptions;
}

function showManualModal() {
  _manualSaving = false;
  $("#flora-manual-modal").classList.remove("hidden");
  document.body.style.overflow = "hidden";
}

async function openManualForm() {
  const seq = ++_manualOpenSeq;
  _manualToken = _newSubmissionId();
  showManualModal();
  $("#flora-manual-body").innerHTML = '<p class="admin-loading">Loading…</p>';
  try {
    await loadManualOptions();
    if (seq !== _manualOpenSeq) return;
    renderManualForm(null);
  } catch (e) {
    if (seq !== _manualOpenSeq) return;
    $("#flora-manual-body").innerHTML = '<p class="admin-loading">Error: ' + escapeHtml(e.message) + "</p>";
  }
}

async function openManualRecord(ref) {
  const seq = ++_manualOpenSeq;
  showManualModal();
  $("#flora-manual-body").innerHTML = '<p class="admin-loading">Loading…</p>';
  try {
    const [, entry] = await Promise.all([loadManualOptions(), adminApi("/flora/manual/" + encodeURIComponent(ref))]);
    if (seq !== _manualOpenSeq) return;
    renderManualForm(entry);
  } catch (e) {
    if (seq !== _manualOpenSeq) return;
    $("#flora-manual-body").innerHTML = '<p class="admin-loading">Error: ' + escapeHtml(e.message) + "</p>";
  }
}

function closeManualForm() {
  _manualOpenSeq++;
  _manualCheckSeq++;
  clearTimeout(_manualCheckTimer);
  _manualCurrent = null;
  $("#flora-manual-modal").classList.add("hidden");
  // The record editor can be open underneath: it keeps the page from scrolling.
  if ($("#flora-detail-modal")?.classList.contains("hidden")) document.body.style.overflow = "";
}

/** After a save: the grid, the chip's count and the entries list catch up. */
function refreshManualViews() {
  fetchManualCount();
  if (_floraFilter === "manual") fetchManualEntries();
  else if (!$("#admin-tab-flora")?.classList.contains("hidden")) fetchFloraRecords();
}

async function fetchManualCount() {
  try {
    const c = await adminApi("/flora/manual/counts");
    const el = $("#ffc-manual");
    if (el) el.textContent = c.active == null ? "—" : c.active;
  } catch (_) { /* the chip keeps its last count */ }
}

function floraManualGrid() {
  const tab = $("#admin-tab-flora");
  return [$("#flora-pager"), tab?.querySelector(".src-toolbar"), tab?.querySelector(".admin-table-wrap")];
}

function resetFloraManualView() {
  $("#flora-manual-view")?.classList.add("hidden");
  floraManualGrid().forEach((el) => el?.classList.remove("hidden"));
}

function showFloraManualView() {
  floraManualGrid().forEach((el) => el?.classList.add("hidden"));
  $("#flora-exclusions-view")?.classList.add("hidden");
  $("#flora-manual-view")?.classList.remove("hidden");
  fetchManualEntries();
}

async function fetchManualEntries() {
  const box = $("#flora-manual-list");
  if (!box) return;
  const seq = ++_manualListSeq;
  box.innerHTML = '<p class="admin-loading">Loading…</p>';
  try {
    const data = await adminApi("/flora/manual?status=" + (_manualShowWithdrawn ? "all" : "active"));
    if (seq === _manualListSeq) renderManualEntries(data);
  } catch (e) {
    if (seq !== _manualListSeq) return;
    box.innerHTML = '<p class="admin-loading">Error: ' + escapeHtml(e.message) + "</p>";
  }
}

function manualIdentifier(doi, url, ref) {
  return (doi ? '<code class="flora-doi">' + escapeHtml(doi) + "</code>"
    : url ? '<span class="flora-url">' + srcShorten(url, 40) + "</span>"
    : '<span class="flora-missing">no identifier</span>') + (ref ? "<br><small>" + srcShorten(ref, 58) + "</small>" : "");
}

function renderManualEntries(data) {
  const entries = data.entries || [];
  const c = data.counts || {};
  const count = $("#ffc-manual");
  if (count && c.active != null) count.textContent = c.active;
  $("#flora-manual-summary").textContent = (c.active ?? 0) + " active · " + (c.withdrawn ?? 0) + " withdrawn";
  const box = $("#flora-manual-list");
  if (!entries.length) {
    box.innerHTML = '<p class="admin-empty">No records have been added by hand' +
      (_manualShowWithdrawn ? "." : " (withdrawn ones are hidden).") + "</p>";
    return;
  }
  box.innerHTML = '<div class="admin-table-wrap"><table class="admin-table src-table flora-manual-table"><thead><tr>' +
    "<th>Entry</th><th>Type</th><th>Original</th><th>Replication</th><th>Outcome</th><th>In FLoRA</th><th>Added</th><th></th>" +
    "</tr></thead><tbody>" + entries.map((e) => {
      const s = e.state || {};
      const where = s.code === "in_flora" ? "In FLoRA as <code>" + escapeHtml(s.flora_id) + "</code>" + (s.retired ? " (retired)" : "")
        : s.code === "absorbed" ? "Merged into <code>" + escapeHtml(s.into_flora_id || s.into || "") + "</code>" +
          (s.into_flora_id ? "" : ' <span class="src-dim2">(no FLoRA ID yet)</span>') +
          (s.flora_id ? ' <span class="src-dim2">· frozen</span>' : "")
        : escapeHtml(MANUAL_STATE_LABELS[s.code] || "—");
      return '<tr class="' + (e.status === "withdrawn" ? "src-deleted" : "") + '"><td><code class="flora-id">' +
        escapeHtml(e.display_id) + "</code>" + (e.status === "withdrawn"
          ? ' <span class="src-deleted-badge"' + tip(s.message || "Withdrawn") + ">withdrawn</span>" : "") + "</td>" +
        "<td>" + escapeHtml(e.type) + "</td>" +
        "<td>" + manualIdentifier(e.doi_o, null, e.ref_o) + "</td>" +
        "<td>" + manualIdentifier(e.doi_r, e.url_r, e.ref_r) + "</td>" +
        "<td>" + escapeHtml(e.outcome || "—") + "</td>" +
        '<td class="flora-manual-where"' + tip(s.message || "") + ">" + where + "</td>" +
        "<td>" + escapeHtml(e.created_by) + '<br><span class="src-dim2">' +
          escapeHtml(new Date(e.created_at).toLocaleDateString()) + "</span></td>" +
        '<td><button type="button" class="ghost-btn flora-manual-open" data-manual-id="' + escapeHtml(e.display_id) +
          '">Open</button></td></tr>';
    }).join("") + "</tbody></table></div>";
}

/** In the record editor: the record, or rows merged into it, added by hand. */
function floraManualBox(rec) {
  const lines = [];
  if (rec.source === "manual" && rec.source_display_id) {
    lines.push("Added by hand as <code>" + escapeHtml(rec.source_display_id) + "</code>");
  }
  (rec.merged_sources || []).filter((m) => m.source === "manual").forEach((m) => {
    lines.push("A record added by hand, <code>" + escapeHtml(m.display_id) + "</code>, is merged into it and only fills blanks");
  });
  if (!lines.length) return "";
  const ids = [rec.source === "manual" ? rec.source_display_id : null]
    .concat((rec.merged_sources || []).filter((m) => m.source === "manual").map((m) => m.display_id)).filter(Boolean);
  return '<div class="flora-manual-provenance">' + lines.join("<br>") + ". Who added it and why are in the entry; " +
    "correct the record here." + ids.map((id) => ' <button type="button" class="link-btn flora-manual-open" data-manual-id="' +
    escapeHtml(id) + '">Open ' + escapeHtml(id) + "</button>").join("") + "</div>";
}

$("#flora-add-btn")?.addEventListener("click", openManualForm);
$("#flora-manual-close")?.addEventListener("click", closeManualForm);
$("#flora-manual-show-withdrawn")?.addEventListener("change", (e) => {
  _manualShowWithdrawn = e.target.checked;
  fetchManualEntries();
});
$("#flora-manual-list")?.addEventListener("click", (e) => {
  const open = e.target.closest(".flora-manual-open");
  if (open) openManualRecord(open.dataset.manualId);
});
$("#flora-manual-body")?.addEventListener("input", (e) => {
  const name = e.target.dataset?.mfield;
  if (name === "outcome_computation" || name === "outcome_robustness") manualTypeChanged(false);
  if (["doi_o", "doi_r", "url_r"].includes(name)) scheduleManualCheck();
  if (["abstract_r", "outcome_quote", ...MANUAL_AXES.map((a) => a.quote)].includes(name)) manualSuggestSources();
});
$("#flora-manual-body")?.addEventListener("change", (e) => {
  if (e.target.name === "flora-manual-type") manualTypeChanged();
  else if (e.target.id === "flora-manual-keep") scheduleManualCheck();
  else if (e.target.dataset?.mfield === "outcome_computation" || e.target.dataset?.mfield === "outcome_robustness") manualTypeChanged(false);
});
$("#flora-manual-body")?.addEventListener("click", (e) => {
  if (e.target.closest("#flora-manual-save")) { saveManualRecord(); return; }
  if (e.target.closest("#flora-manual-cancel")) { closeManualForm(); return; }
  const run = e.target.closest("#flora-manual-run");
  if (run) { runPipelineFromManual(run); return; }
  const record = e.target.closest(".flora-manual-open-record");
  if (record) { closeManualForm(); openFloraRecord(record.dataset.floraId); return; }
  if (e.target.closest("#flora-manual-withdraw-start")) {
    $("#flora-manual-withdraw-box").classList.remove("hidden");
    e.target.closest("#flora-manual-withdraw-start").classList.add("hidden");
    $("#flora-manual-withdraw-box").scrollIntoView({ block: "nearest" });
    $("#flora-manual-reason").focus();
    return;
  }
  if (e.target.closest("#flora-manual-withdraw-cancel")) {
    $("#flora-manual-withdraw-box").classList.add("hidden");
    $("#flora-manual-withdraw-start").classList.remove("hidden");
    return;
  }
  const withdraw = e.target.closest("#flora-manual-withdraw");
  if (withdraw) {
    const reason = $("#flora-manual-reason").value.trim();
    if (!reason) { markManualField("reason", "Say why it is withdrawn."); return; }
    manualLifecycleAction("/withdraw", { reason }, withdraw);
    return;
  }
  const restore = e.target.closest("#flora-manual-restore");
  if (restore) manualLifecycleAction("/restore", { reason: $("#flora-manual-restore-note").value.trim() }, restore);
});

/* ---------- FLoRA: excluding a record ----------
   A record is taken out of FLoRA with transform_exclusions rows (flora_exclusions.py):
   one per source row it is built from, whatever their source ("This record only", the
   default), or one per pair or replication paper, which take entry-sheet records only
   and refuse one with a row of another source. It leaves this tab at once and the
   public data at the next pipeline run; Excluded lists it with Restore. */

const FLORA_EXCLUDE_SCOPES = [
  { value: "record", label: "This record only",
    note: "Its source rows, listed below, whatever their source. Nothing else leaves FLoRA. A row added later with the same identifiers is not excluded." },
  { value: "pair", label: "This pair only",
    note: "This original and this replication, in every entry sheet, now and later. Entry-sheet records only." },
  { value: "paper", label: "The whole replication paper",
    note: "Every pair of this replication, whatever its original, in every entry sheet, now and later. Entry-sheet records only." },
];
// What the Excluded list and History call each scope.
const FLORA_EXCLUDE_SCOPE_NAMES = { record: "This record", pair: "This pair", paper: "Whole paper" };
let _floraExclusionsSeq = 0;    // a list that comes back after a newer one is dropped

/** In the record editor: the way out of FLoRA. */
function floraExclusionBox(rec) {
  if (!rec.flora_id) return "";
  return '<div class="flora-exclusion-box"><button type="button" class="ghost-btn" id="flora-exclude-start">' +
    "Exclude from FLoRA…</button> <span class=\"src-dim2\">For a record that should not be in FLoRA at all. " +
    "Its source records are kept, and Excluded lists it to restore.</span></div>";
}

/** What one exclusion row matches: a source row (this record only), a pair, or a
    replication paper by DOI or link. */
function floraExclusionKey(e) {
  const code = (v) => '<code class="flora-doi">' + escapeHtml(v) + "</code>";
  if (e.source_record_id || e.display_id) {
    const label = e.source_label || e.source;
    return '<code class="flora-id">' + escapeHtml(e.display_id || e.source_record_id) + "</code>" +
      (label ? ' <span class="src-dim2">(' + escapeHtml(label) + ")</span>" : "");
  }
  if (e.doi_o && e.doi_r) return code(e.doi_o) + " → " + code(e.doi_r);
  if (e.doi_r) return code(e.doi_r) + ' <span class="src-dim2">(every pair)</span>';
  if (e.url_r) return '<span class="flora-url">' + escapeHtml(e.url_r) + '</span> <span class="src-dim2">(every pair)</span>';
  return '<span class="flora-missing">no identifier</span>';
}

function floraRecordIdentifiers(r) {
  const code = (v) => '<code class="flora-doi">' + escapeHtml(v) + "</code>";
  return (r.doi_o ? code(r.doi_o) : '<span class="flora-missing">no original DOI</span>') + " → " +
    (r.doi_r ? code(r.doi_r) : r.url_r ? '<span class="flora-url">' + escapeHtml(r.url_r) + "</span>"
                              : '<span class="flora-missing">no replication DOI</span>');
}

// What excluding would do, from GET …/exclude-preview.
function _floraExcludePreviewHtml(p) {
  if (p.refusal) return '<p class="withdraw-blocked">' + escapeHtml(p.refusal.message) + "</p>";
  const removes = (p.removes || []).map((r) =>
    '<li><code class="flora-id">' + escapeHtml(r.label) + "</code>" +
    (r.export_id && r.export_id !== r.label ? ' <span class="admin-reject-note">CSV ' + escapeHtml(r.export_id) + "</span>" : "") +
    " " + floraRecordIdentifiers(r) + "</li>").join("");
  const matched = p.scope === "record"
    // Each source row, its source and what excluding it does there.
    ? "<p>Built from these source rows; this excludes each:</p>" +
      '<ul class="withdraw-pairs flora-exclude-rows">' + (p.rows || []).map((r) =>
        "<li>" + floraExclusionKey(r) +
        (r.note ? '<br><span class="admin-reject-note">' + escapeHtml(r.note) + "</span>" : "") +
        "</li>").join("") + "</ul>"
    : "<p>Matched on, as the build compares them (before corrections and automatic preprint rules):</p>" +
      '<ul class="withdraw-pairs">' + (p.matches_on || []).map((m) => "<li>" + floraExclusionKey(m) + "</li>").join("") +
      "</ul>";
  return "<p>Leaves FLoRA:</p><ul class=\"withdraw-pairs\">" + removes + "</ul>" + matched +
    (p.warnings || []).map((w) => '<p class="flora-warning">⚠ ' + escapeHtml(w) + "</p>").join("") +
    '<p class="admin-reject-note">' + escapeHtml(p.effect || "") + "</p>";
}

// The exclude dialog: a scope, its live preview and a required reason. Exclude stays
// off while the preview loads or refuses, and until the reason is long enough.
// Resolves to the request body, or null when cancelled.
async function _askFloraExclude(rec) {
  const scopes = FLORA_EXCLUDE_SCOPES.map((s) => s.value === "paper" && !rec.doi_r
    ? { ...s, label: "The whole report",
        note: "This report, matched on its link, with every row that gives the same link, in every entry sheet, now and later. Entry-sheet records only." }
    : s);
  const pending = showDialog({
    title: "Exclude " + rec.flora_id + " from FLoRA",
    wide: true,
    message: `
      <div class="withdraw-dialog flora-exclude-dialog">
        <p>For a record that should not be in FLoRA. Its source records are not changed, and it can be restored under Excluded.</p>
        <fieldset class="withdraw-scopes"><legend>What to exclude</legend>
          ${scopes.map((s) => `
          <label class="withdraw-scope"><input type="radio" name="flora-exclude-scope" value="${s.value}"${s.value === "record" ? " checked" : ""}>
            <span><strong>${escapeHtml(s.label)}</strong><span class="admin-reject-note">${escapeHtml(s.note)}</span></span></label>`).join("")}
        </fieldset>
        <div id="flora-exclude-preview" class="withdraw-preview" aria-live="polite"></div>
        <label for="flora-exclude-reason" class="withdraw-reason-label">Reason <span class="withdraw-req">(required, 3 to 500 characters)</span></label>
        <textarea id="flora-exclude-reason" rows="3" maxlength="500" placeholder="e.g. The original is this replication’s own preprint; the correct pair is FLORA-000816."></textarea>
      </div>`,
    rawHtml: true,
    buttons: [
      { label: "Cancel", value: false },
      { label: "Exclude", value: true, primary: true },
    ],
    layout: "row",
  });
  const box = $("#flora-exclude-preview");
  const submit = $("#dialog-buttons .btn-primary");
  const reason = () => ($("#flora-exclude-reason")?.value || "").trim();
  let preview = null;
  let seq = 0;
  const ready = () => { if (submit) submit.disabled = !(preview && !preview.refusal && reason().length >= 3); };
  const load = async (scope) => {
    // The admin may switch scope while this runs: only the answer for the scope
    // chosen last is shown.
    const mine = ++seq;
    preview = null;
    ready();
    box.innerHTML = '<p class="admin-reject-note">Working out what this would take out of FLoRA…</p>';
    try {
      const p = await adminApi("/flora/" + encodeURIComponent(rec.flora_id) + "/exclude-preview?scope=" + scope);
      if (mine !== seq) return;
      preview = p;
      box.innerHTML = _floraExcludePreviewHtml(p);
    } catch (e) {
      if (mine !== seq) return;
      box.innerHTML = '<p class="withdraw-blocked">' + escapeHtml(e.message) + "</p>";
    }
    ready();
  };
  document.querySelectorAll('input[name="flora-exclude-scope"]').forEach((input) => {
    input.addEventListener("change", () => load(input.value));
  });
  $("#flora-exclude-reason")?.addEventListener("input", ready);
  load("record");
  if (!(await pending) || !preview || preview.refusal) return null;
  // What the preview showed the rows match on: its source rows, or identifiers.
  const shown = preview.scope === "record"
    ? (m) => ({ source_record_id: m.source_record_id ?? null, entry_record_id: m.entry_record_id ?? null })
    : (m) => ({ doi_o: m.doi_o ?? null, doi_r: m.doi_r ?? null, url_r: m.url_r ?? null });
  return { scope: preview.scope, reason: reason(), expected_removals: (preview.removes || []).map((r) => r.label),
           expected_matches: (preview.matches_on || []).map(shown) };
}

async function excludeFloraRecord() {
  const rec = _floraCurrent;
  if (!rec || !rec.flora_id) return;
  const seq = _floraOpenSeq;
  const body = await _askFloraExclude(rec);
  if (!body) return;
  try {
    const res = await adminApi("/flora/" + encodeURIComponent(rec.flora_id) + "/exclude", "POST", body);
    if (seq === _floraOpenSeq) closeFloraRecord();
    showToast(res.head + " It has left the FLoRA tab; the public data changes at the next pipeline run.",
              undefined, 6000);
    fetchFloraRecords();
  } catch (e) {
    // plan_changed among them: the message says to open the preview again.
    await showAlert("Not excluded. " + e.message);
  }
}

function resetFloraExclusionsView() {
  $("#flora-exclusions-view")?.classList.add("hidden");
}

function showFloraExclusionsView() {
  floraManualGrid().forEach((el) => el?.classList.add("hidden"));
  $("#flora-manual-view")?.classList.add("hidden");
  $("#flora-exclusions-view")?.classList.remove("hidden");
  fetchFloraExclusions();
}

async function fetchFloraExclusions() {
  const box = $("#flora-exclusions-list");
  if (!box) return;
  const seq = ++_floraExclusionsSeq;
  box.innerHTML = '<p class="admin-loading">Loading…</p>';
  try {
    const data = await adminApi("/flora/exclusions");
    if (seq === _floraExclusionsSeq) renderFloraExclusions(data);
  } catch (e) {
    if (seq !== _floraExclusionsSeq) return;
    box.innerHTML = '<p class="admin-loading">Error: ' + escapeHtml(e.message) + "</p>";
  }
}

function renderFloraExclusions(data) {
  const entries = data.exclusions || [];
  const count = $("#ffc-excluded");
  if (count && data.count != null) count.textContent = data.count;
  $("#flora-exclusions-summary").textContent = entries.length + (entries.length === 1 ? " exclusion" : " exclusions");
  const box = $("#flora-exclusions-list");
  renderFloraExclusionHistory(data.history || []);
  if (!entries.length) {
    box.innerHTML = '<p class="admin-empty">No records are excluded in this tab now.</p>';
    return;
  }
  box.innerHTML = '<div class="admin-table-wrap"><table class="admin-table src-table flora-exclusions-table"><thead><tr>' +
    "<th>Record</th><th>Scope</th><th>Matched on</th><th>Reason</th><th>Excluded</th><th></th>" +
    "</tr></thead><tbody>" + entries.map((e) => {
      const records = (e.records || []).map((r) => '<code class="flora-id">' + escapeHtml(r.flora_id) + "</code>" +
        (r.export_id && r.export_id !== r.flora_id ? '<br><small title="Permanent ID in the CSV">CSV: ' + escapeHtml(r.export_id) + "</small>" : "")).join("<br>");
      const id = escapeHtml(e.exclusion_id);
      const flag = (text) => '<br><span class="flora-exclusions-stale">' + escapeHtml(text) + "</span>";
      const back = (e.back_in_flora || []).join(", ");
      const rows = e.rows || [];
      let stale = "";
      if (e.scope === "record") {
        // Its source rows went another way (withdrawn, deleted, ruled duplicates), or a
        // record with their identifiers is in FLoRA: perhaps the record entered again.
        if (!e.matches_now) {
          stale += flag("Takes nothing out now: its source rows were withdrawn, deleted or ruled duplicates (" +
            rows.map((r) => (r.display_id || "a row") + ": " + r.text).join("; ") + "). Restore it to clear it.");
        } else if (back) {
          stale += flag(back + " is in FLoRA again, built from other source rows. Restore it to clear it, then exclude again.");
        }
        const alike = e.lookalikes || [];
        if (alike.length) {
          stale += flag(alike.join(", ") + (alike.length === 1 ? " is" : " are") +
            " in FLoRA with the same identifiers. If it is this record entered again, exclude it too.");
        }
      } else if (!e.matches_now || back) {
        // It no longer does what it says: its identifiers changed (a preprint ruling, a
        // correction, a sheet edit), so the record is back in FLoRA.
        stale = flag("No longer excludes " + (back || "anything") +
          ": its identifiers changed. Restore it to clear it, then exclude again.");
      }
      const matched = e.scope === "record"
        ? rows.map((r) => floraExclusionKey(r) + ' <span class="src-dim2">' + escapeHtml(r.text || "") + "</span>").join("<br>")
        : (e.identifiers || []).map(floraExclusionKey).join("<br>");
      return "<tr><td>" + (records || '<span class="src-dim2">—</span>') +
        (e.by_script ? '<br><span class="src-dim2">added by a script</span>' : "") + stale + "</td>" +
        "<td>" + escapeHtml(FLORA_EXCLUDE_SCOPE_NAMES[e.scope] || e.scope || "") + "</td>" +
        "<td>" + matched + "</td>" +
        '<td class="flora-exclusions-reason">' + escapeHtml(e.reason || "") + "</td>" +
        "<td>" + escapeHtml(e.added_by || "—") + '<br><span class="src-dim2">' +
          escapeHtml(new Date(e.added_at).toLocaleDateString()) + "</span></td>" +
        '<td class="flora-exclusions-actions"><button type="button" class="ghost-btn flora-exclusions-restore-start" data-exclusion-id="' +
          id + '">Restore…</button>' +
        '<div class="flora-manual-confirm flora-exclusions-confirm hidden" data-confirm-for="' + id + '">' +
          "<p>It comes back in this tab at once, under the same FLoRA ID, and in the public data at the next " +
          "pipeline run, unless another exclusion still matches it.</p>" +
          '<input class="src-input flora-exclusions-note" type="text" maxlength="500" placeholder="Note (optional)" ' +
          'aria-label="Note on the restore">' +
          '<div class="flora-manual-error flora-exclusions-error" hidden></div>' +
          '<div class="flora-manual-confirm-actions"><button type="button" class="btn-primary flora-exclusions-restore" ' +
          'data-exclusion-id="' + id + '">Restore</button> <button type="button" class="ghost-btn flora-exclusions-cancel">' +
          "Keep it excluded</button></div></div></td></tr>";
    }).join("") + "</tbody></table></div>";
}

// Every exclude and restore, newest first (flora_exclusion_log): who excluded a record
// stays here after it is restored.
function renderFloraExclusionHistory(entries) {
  const box = $("#flora-exclusions-history");
  if (!box) return;
  if (!entries.length) {
    box.innerHTML = "";
    return;
  }
  const day = (value) => (value ? new Date(value).toLocaleDateString() : "");
  box.innerHTML = '<h4 class="flora-exclusions-history-head">History</h4>' +
    '<div class="admin-table-wrap"><table class="admin-table src-table flora-exclusions-table flora-exclusions-history"><thead><tr>' +
    "<th>When</th><th>Who</th><th>Action</th><th>Record</th><th>Reason or note</th>" +
    "</tr></thead><tbody>" + entries.map((h) => {
      const ids = (h.records || []).length ? h.records : [h.flora_id || h.export_id].filter(Boolean);
      const record = ids.map((id) => '<code class="flora-id">' + escapeHtml(id) + "</code>").join("<br>") ||
        '<span class="src-dim2">—</span>';
      const csv = h.export_id && !ids.includes(h.export_id)
        ? '<br><small title="Permanent ID in the CSV">CSV: ' + escapeHtml(h.export_id) + "</small>" : "";
      // This record only: the source rows it excluded or brought back.
      const rows = (h.rows || []).length
        ? '<br><span class="src-dim2">source rows: ' +
          h.rows.map((r) => escapeHtml(r.display_id || r.source_record_id || "")).join(", ") + "</span>" : "";
      const restored = h.action === "restored";
      const action = restored
        ? "Restored" + (h.excluded_by ? '<br><span class="src-dim2">excluded by ' + escapeHtml(h.excluded_by) +
            (h.excluded_at ? ", " + escapeHtml(day(h.excluded_at)) : "") + "</span>" : "") +
          ((h.records || []).length ? "" : '<br><span class="src-dim2">no record came back</span>')
        : "Excluded" + (h.scope ? '<br><span class="src-dim2">' +
            escapeHtml(FLORA_EXCLUDE_SCOPE_NAMES[h.scope] || h.scope) + "</span>" : "");
      const text = restored
        ? (h.note ? escapeHtml(h.note) : '<span class="src-dim2">no note</span>') +
          (h.reason ? '<br><span class="src-dim2">excluded because: ' + escapeHtml(h.reason) + "</span>" : "")
        : escapeHtml(h.reason || "");
      return "<tr><td>" + escapeHtml(day(h.done_at)) + "</td><td>" + escapeHtml(h.done_by || "—") + "</td>" +
        "<td>" + action + "</td><td>" + record + csv + rows + "</td>" +
        '<td class="flora-exclusions-reason">' + text + "</td></tr>";
    }).join("") + "</tbody></table></div>";
}

async function restoreFloraExclusion(button) {
  const confirm = button.closest(".flora-exclusions-confirm");
  const error = confirm.querySelector(".flora-exclusions-error");
  button.disabled = true;
  error.hidden = true;
  try {
    const res = await adminApi("/flora/exclusions/" + encodeURIComponent(button.dataset.exclusionId) + "/restore",
                               "POST", { note: confirm.querySelector(".flora-exclusions-note").value.trim() });
    showToast(res.head + (res.effect ? " " + res.effect : ""), undefined, 6000);
    fetchFloraExclusions();
  } catch (e) {
    error.textContent = e.message;
    error.hidden = false;
    button.disabled = false;
  }
}

$("#flora-exclusions-list")?.addEventListener("click", (e) => {
  const start = e.target.closest(".flora-exclusions-restore-start");
  if (start) {
    const confirm = start.parentElement.querySelector(".flora-exclusions-confirm");
    start.classList.add("hidden");
    confirm.classList.remove("hidden");
    confirm.querySelector(".flora-exclusions-note").focus();
    return;
  }
  const cancel = e.target.closest(".flora-exclusions-cancel");
  if (cancel) {
    const cell = cancel.closest(".flora-exclusions-actions");
    cell.querySelector(".flora-exclusions-confirm").classList.add("hidden");
    cell.querySelector(".flora-exclusions-restore-start").classList.remove("hidden");
    return;
  }
  const restore = e.target.closest(".flora-exclusions-restore");
  if (restore) restoreFloraExclusion(restore);
});

/* ---------- FLoRA: preprint duplicate review ---------- */

// Pairs that may be one paper under two DOIs, which the build could not settle.
// Kept by pair key, so a button only has to carry the key.
let _floraDedupItems = new Map();
let _floraDedupShowDecided = false;

const FLORA_DEDUP_LABELS = {
  keep_1: "Same paper — kept A",
  keep_2: "Same paper — kept B",
  keep_both: "Different papers — kept both",
};

function floraDedupGrid() {
  const tab = $("#admin-tab-flora");
  return [$("#flora-filters"), $("#flora-pager"),
          tab?.querySelector(".src-toolbar"), tab?.querySelector(".admin-table-wrap")];
}

/** Put the grid back without fetching; resetFloraView() calls this on tab entry. */
function resetFloraDedupView() {
  $("#flora-dedup-view")?.classList.add("hidden");
  floraDedupGrid().forEach((el) => el?.classList.remove("hidden"));
}

function showFloraDedupView() {
  floraDedupGrid().forEach((el) => el?.classList.add("hidden"));
  $("#flora-manual-view")?.classList.add("hidden");
  $("#flora-exclusions-view")?.classList.add("hidden");
  $("#flora-dedup-view")?.classList.remove("hidden");
  fetchFloraDedup();
}

function setFloraDedupCount(n) {
  const el = $("#flora-dedup-count");
  if (el) el.textContent = (n == null) ? "—" : n;
  $("#flora-dedup-btn")?.classList.toggle("flora-dedup-attention", Number(n) > 0);
}

async function fetchFloraDedup() {
  const body = $("#flora-dedup-body");
  if (!body) return;
  body.innerHTML = '<p class="admin-loading">Loading…</p>';
  try {
    renderFloraDedup(await adminApi("/flora/preprint-duplicates"));
  } catch (e) {
    body.innerHTML = '<p class="admin-loading">Error: ' + escapeHtml(e.message) + "</p>";
  }
}

function floraDedupDoi(doi) {
  if (!doi) return '<span class="flora-missing">no DOI</span>';
  if (!/^10\./.test(doi)) return '<code class="flora-doi">' + escapeHtml(doi) + "</code>";
  const href = "https://doi.org/" + encodeURIComponent(doi).replace(/%2F/g, "/");
  return '<a class="flora-doi" href="' + escapeHtml(href) +
         '" target="_blank" rel="noopener noreferrer">' + escapeHtml(doi) + "</a>";
}

/** A hover explanation. Every choice on the review screens carries one, because a
 *  label like "keep A" does not say what happens to B, or when. */
function tip(text) {
  return ' title="' + escapeHtml(text) + '"';
}

/** The repository records the automatic rule drops for a publisher DOI, by the
 *  kind preprint_dedup.REPOSITORY_DOI_PATTERNS names. */
const FLORA_REPOSITORY_TIPS = {
  "OSF": "A generic OSF DOI: a project, registration or file, not necessarily a preprint. " +
         "Different teams' reports often share one templated title here.",
  "PsycEXTRA": "A PsycEXTRA record: APA's database of grey literature, such as conference " +
               "papers and reports. When the same paper also has a publisher DOI, the " +
               "published version is usually the one to keep.",
  "NBER working paper": "An NBER working paper. When the same paper also has a publisher " +
                        "DOI, the published version is usually the one to keep.",
  "PsychArchives": "A PsychArchives record: ZPID's repository of preprints, postprints and " +
                   "data. When the same paper also has a publisher DOI, the published " +
                   "version is usually the one to keep.",
};

/** What kind of record a DOI names — the first thing to read when deciding. */
function floraDedupKind(p) {
  if (p.is_preprint) {
    return '<span class="src-dup-badge"' +
      tip("A preprint-server DOI (PsyArXiv, arXiv, SSRN, bioRxiv…). When the same paper " +
          "also has a publisher DOI, the published version is usually the one to keep.") +
      ">preprint</span>";
  }
  if (p.is_repository) {
    const kind = p.repository || "repository";
    return '<span class="src-dup-badge"' +
      tip(FLORA_REPOSITORY_TIPS[kind] || "A repository copy rather than the published article.") +
      ">" + escapeHtml(kind) + "</span>";
  }
  return '<span class="src-dup-badge src-dup-badge-ok"' +
    tip("Not a preprint or repository DOI, so usually the published article.") +
    ">publisher DOI</span>";
}

function floraDedupIsOriginal(item) {
  return (item.side || "").startsWith("original");
}

/** The paper the automatic rule set aside (dropped, or for originals: merged away). */
function floraDedupSetAside(item, p) {
  return !!(item.doi_remove && p.doi && item.doi_remove.toLowerCase() === p.doi.toLowerCase());
}

/** What each decision does to this particular pair, for its button's tooltip. The
 *  two sides differ: a replication-side "same paper" removes a record, while for two
 *  originals it only lists the replications under one DOI — no record goes, no ID
 *  changes. */
function floraDedupChoiceTip(item, action) {
  const [a, b] = item.papers;
  const doi = (p) => p.doi || "no DOI";
  const original = floraDedupIsOriginal(item);
  if (action === "keep_both") {
    const setAside = item.papers.find((p) => floraDedupSetAside(item, p));
    let detail;
    if (original) {
      detail = setAside
        ? "The two originals stay separate: the replications the automatic rule had " +
          "listed under the other DOI go back under " + doi(setAside) + ". No record is " +
          "removed and no ID changes."
        : "Nothing changes: both originals already stay separate. This confirms it and " +
          "takes the pair off this list.";
    } else {
      detail = setAside
        ? "Brings back " + doi(setAside) + ", which the automatic rule dropped, so both " +
          "stay. The returning record gets its permanent FLoRA ID, and reaches Download " +
          "full CSV, at the next pipeline run."
        : "Nothing is dropped: both records already stay. This confirms it and takes the " +
          "pair off this list.";
    }
    return "Different papers. " + detail;
  }
  const [kept, gone] = action === "keep_1" ? [a, b] : [b, a];
  const [keptLabel, goneLabel] = action === "keep_1" ? ["A", "B"] : ["B", "A"];
  if (original) {
    return "Same original paper. Every replication recorded under " + goneLabel + " (" +
      doi(gone) + ") is listed under " + keptLabel + " (" + doi(kept) + "), and " +
      goneLabel + "'s DOI is kept on those rows as an alternative identifier. No record " +
      "is removed and no ID changes.";
  }
  const identity = floraDedupSetAside(item, kept)
    // Keeping the record the rule dropped: it has no published ID of its own yet.
    ? keptLabel + " was dropped by the automatic rule, so it comes back, and gets its " +
      "permanent FLoRA ID and reaches Download full CSV at the next pipeline run. " +
      "The paper's published ID therefore changes: " + goneLabel + "'s ID is retired, not " +
      "deleted, so existing links still resolve. "
    : keptLabel + " keeps its FLoRA ID. If " + goneLabel + " was already published, its ID " +
      "is retired, not deleted, so existing links still resolve. ";
  return "Same paper. Keeps " + keptLabel + " (" + doi(kept) + ") and removes " + goneLabel +
    " (" + doi(gone) + ") from FLoRA; " + keptLabel + " lists " + goneLabel + "'s DOI as " +
    "an alternative identifier. " + identity.trim();
}

function floraDedupPaper(item, p) {
  const letter = p.position === 1 ? "A" : "B";
  const dropped = floraDedupSetAside(item, p);
  const rows = [
    ["DOI", floraDedupDoi(p.doi)],
    ["title", escapeHtml(p.title || "—")],
    ["first author", escapeHtml(p.first_author || "—")],
    ["year", escapeHtml(p.year || "—")],
  ];
  // Only the replication side carries a record of its own; an original's row
  // outcome belongs to one of its replications, not to the paper.
  if (item.side === "replication") {
    rows.push(["record", '<span' + tip("Its record ID in Source Records.") + ">" +
                         escapeHtml(p.source_display_id || "—") + "</span>"]);
    rows.push(["outcome", escapeHtml(p.outcome || "—")]);
    if (p.url && /^https?:\/\//i.test(p.url)) {
      rows.push(["link", '<a href="' + escapeHtml(p.url) +
        '" target="_blank" rel="noopener noreferrer">' + srcShorten(p.url, 48) + "</a>"]);
    }
  }
  return '<div class="src-dup-card' + (dropped ? " src-dup-done" : "") + '">' +
    '<div class="src-dup-card-head"><strong>' + letter + "</strong> " + floraDedupKind(p) + "</div>" +
    '<dl class="src-dup-fields flora-dedup-fields">' +
      rows.map(([k, v]) => "<dt>" + k + "</dt><dd>" + v + "</dd>").join("") +
    "</dl>" +
    (!dropped ? "" : floraDedupIsOriginal(item)
      ? '<div class="flora-dedup-dropped"' +
          tip("The automatic rule treated this DOI as the same original as the other one and " +
              "lists its replications there. Nothing was removed. Different papers, keep " +
              "both moves them back.") +
          ">Its replications are listed under the other DOI for now</div>"
      : '<div class="flora-dedup-dropped"' +
          tip("The automatic rule removed this record from FLoRA as the likely duplicate. " +
              "It stays out unless you choose Different papers, keep both, or keep this one.") +
          ">Dropped from the dataset for now</div>") +
  "</div>";
}

function floraDedupGroup(item) {
  const [a, b] = item.papers;
  const key = escapeHtml(item.pair_key);
  const status = item.applied_action === "needs_review"
    ? '<span class="src-dup-badge src-dup-badge-warn"' +
        tip("The automatic rule does not pick one here: different first authors, or " +
            "nothing says which is the published version (neither DOI is a preprint or " +
            "repository record, both are, or neither of two spellings of one DOI is the " +
            "standard one).") +
        ">both kept until decided — " +
        escapeHtml((item.resolution || "").replace(/^review:\s*/, "")) + "</span>"
    : floraDedupIsOriginal(item)
      ? '<span class="src-dup-badge src-dup-badge-warn"' +
          tip("The automatic rule treated the two DOIs as one original and lists all their " +
              "replications under one of them. Nothing was removed. Your decision replaces " +
              "this guess.") +
          ">merged automatically — not confirmed</span>"
      : '<span class="src-dup-badge src-dup-badge-warn"' +
          tip("The automatic rule treated these as one paper and dropped one (a preprint " +
              "or repository record loses to a published version). Your decision replaces " +
              "this guess.") +
          ">one dropped automatically — not confirmed</span>";
  const flags = [status];
  if (item.title_sim != null) {
    flags.push('<span class="src-dup-badge"' +
      tip("How alike the two titles are: 1.00 means identical, ignoring case and " +
          "punctuation. Templated titles can match exactly for different reports, so check " +
          "authors and years too.") +
      ">title similarity " + Number(item.title_sim).toFixed(2) + "</span>");
  }
  if (item.side === "replication" && a.outcome && b.outcome && a.outcome !== b.outcome) {
    flags.push('<span class="src-dup-badge src-dup-badge-warn"' +
      tip("The two records report different outcomes. If they are the same paper, only the " +
          "kept record's outcome is published, so pick carefully.") + ">outcomes differ</span>");
  }
  // Why the pair was found, in words rather than the detector's route name.
  const originalRoutes = {
    "original": "Two original DOIs with the same title",
    "original (fuzzy)": "Two original DOIs: same first author, similar titles",
    "original (DOI variant)": "One original DOI written two ways",
  };
  const context = item.side === "replication" && item.doi_o_group
    ? "Both replicate " + floraDedupDoi(item.doi_o_group)
    : escapeHtml(originalRoutes[item.side] || "Two original DOIs");
  return '<div class="src-dup-group">' +
    '<div class="src-dup-group-head flora-dedup-head">' + flags.join(" ") +
      '<span class="src-dim2 flora-dedup-context">' + context + "</span></div>" +
    '<div class="src-dup-cards">' + floraDedupPaper(item, a) + floraDedupPaper(item, b) + "</div>" +
    '<div class="flora-dedup-actions">' +
      ["keep_1", "keep_2", "keep_both"].map((action) =>
        '<button class="ghost-btn flora-dedup-decide" type="button" data-key="' + key +
          '" data-action="' + action + '"' + tip(floraDedupChoiceTip(item, action)) + ">" +
          { keep_1: "Same paper — keep A", keep_2: "Same paper — keep B",
            keep_both: "Different papers — keep both" }[action] + "</button>"
      ).join("") +
      '<input class="admin-input flora-dedup-note" type="text" maxlength="500" ' +
        'placeholder="Note (optional)" aria-label="Note for this decision"' +
        tip("Saved with your decision and shown in the decided list.") + ">" +
    "</div>" +
  "</div>";
}

function floraDedupDecidedRow(d) {
  const when = d.decided_at ? srcTimeAgo(new Date(d.decided_at)) : "";
  return "<tr>" +
    "<td><b>A</b> " + floraDedupDoi(d.doi_1) + "<br><small>" + srcShorten(d.title_1, 80) + "</small>" +
      "<br><b>B</b> " + floraDedupDoi(d.doi_2) + "<br><small>" + srcShorten(d.title_2, 80) + "</small></td>" +
    "<td>" + escapeHtml(FLORA_DEDUP_LABELS[d.action] || d.action) +
      (d.note ? "<br><small>" + escapeHtml(d.note) + "</small>" : "") + "</td>" +
    "<td>" + escapeHtml(d.decided_by || "") + (when ? "<br><small>" + escapeHtml(when) + "</small>" : "") + "</td>" +
    '<td><button class="ghost-btn flora-dedup-undo" type="button" data-key="' +
      escapeHtml(d.pair_key) + '"' +
      tip("Withdraw this decision. The pair goes back to the automatic rules (or to " +
          "cache/confirmed_preprint_duplicates.csv, if the file lists it).") +
      ">Undo</button></td>" +
  "</tr>";
}

function renderFloraDedup(data) {
  const pending = data.pending || [];
  const decided = data.decided || [];
  _floraDedupItems = new Map(pending.map((item) => [item.pair_key, item]));
  setFloraDedupCount(pending.length);
  $("#flora-dedup-summary").textContent =
    pending.length + " awaiting a decision · " + decided.length + " decided";
  $("#flora-dedup-body").innerHTML = pending.length
    ? pending.map(floraDedupGroup).join("")
    : '<p class="admin-empty">No preprint duplicate pairs need a decision.</p>';

  const box = $("#flora-dedup-decided");
  box.classList.toggle("hidden", !_floraDedupShowDecided);
  box.innerHTML = '<h4 class="flora-dedup-subhead">Decided pairs</h4>' + (decided.length
    ? '<div class="admin-table-wrap"><table class="admin-table flora-dedup-decided-table">' +
        "<thead><tr><th>Pair</th><th>Decision</th><th>By</th><th></th></tr></thead>" +
        "<tbody>" + decided.map(floraDedupDecidedRow).join("") + "</tbody></table></div>"
    : '<p class="admin-empty">No decisions yet.</p>');
}

async function decideFloraDedup(button) {
  const item = _floraDedupItems.get(button.dataset.key);
  if (!item) return;
  const group = button.closest(".src-dup-group");
  const note = group?.querySelector(".flora-dedup-note")?.value || "";
  const buttons = group ? [...group.querySelectorAll("button")] : [button];
  buttons.forEach((b) => { b.disabled = true; });
  try {
    await adminApi("/flora/preprint-duplicates/decision", "POST", {
      doi_1: item.papers[0].doi, doi_2: item.papers[1].doi,
      action: button.dataset.action, note: note,
    });
    showToast("Saved. The FLoRA tab shows it now; Download full CSV and the public API at the next pipeline run.");
    fetchFloraDedup();
  } catch (e) {
    buttons.forEach((b) => { b.disabled = false; });
    await showAlert("Error: " + e.message);
  }
}

async function undoFloraDedup(button) {
  const ok = await showConfirm("Withdraw this decision? The pair goes back to the " +
                               "automatic rules until someone decides again.");
  if (!ok) return;
  try {
    await adminApi("/flora/preprint-duplicates/decision?pair_key=" +
                   encodeURIComponent(button.dataset.key), "DELETE");
    showToast("Decision withdrawn.");
    fetchFloraDedup();
  } catch (e) {
    await showAlert("Error: " + e.message);
  }
}

$("#flora-dedup-btn")?.addEventListener("click", showFloraDedupView);
$("#flora-dedup-back")?.addEventListener("click", () => {
  resetFloraDedupView();
  if (_floraFilter === "manual") showFloraManualView();
  else if (_floraFilter === "excluded") showFloraExclusionsView();
  else fetchFloraRecords();
});
$("#flora-unregistered")?.addEventListener("click", (e) => {
  if (e.target.closest(".flora-dedup-open")) showFloraDedupView();
});
$("#flora-dedup-show-decided")?.addEventListener("change", (e) => {
  _floraDedupShowDecided = e.target.checked;
  $("#flora-dedup-decided")?.classList.toggle("hidden", !_floraDedupShowDecided);
});
$("#flora-dedup-view")?.addEventListener("click", (e) => {
  const decide = e.target.closest(".flora-dedup-decide");
  if (decide) { decideFloraDedup(decide); return; }
  const undo = e.target.closest(".flora-dedup-undo");
  if (undo) undoFloraDedup(undo);
});

/* ---------- FLoRA pipeline (queued job, run on the server) ---------- */

let _srcSyncPollTimer = null;
let _srcSyncWatching  = false;
let _srcSyncOpenJob   = null;   // job whose full log the user expanded
let _srcSyncWatchedJob = null;
const _srcSyncFullLogs = new Map();

function srcSyncArtifacts(job) {
  const jobId = escapeHtml(job.job_id);
  const button = (artifact, label) => '<button class="ghost-btn src-sync-artifact-btn" type="button" ' +
    'data-job-id="' + jobId + '" data-artifact="' + artifact + '">' + label + '</button>';
  const downloads = [];
  if (job.has_csv) downloads.push(button("flora.csv", "Download flora.csv"));
  if (job.has_recovery_csv) downloads.push(button("recovery.csv", "Download recovery CSV"));
  if (job.has_report) {
    downloads.push(button("report.md", "Download report"));
    downloads.push(button("report.json", "Report JSON"));
  }
  let message = "";
  if (job.has_csv) message = job.report_status === "needs_attention"
    ? "Validation found issues; see the report." : "";
  else if (job.has_recovery_csv) message = "The dataset was stored, but a later step failed. The stored CSV is available for recovery.";
  else if (job.status === "failed") message = "This run failed. The report and log say why.";
  else if (job.status === "success") message = "This older run kept no CSV.";
  if (!downloads.length && !message) return "";
  const counts = [];
  if (job.report_rows != null) counts.push(Number(job.report_rows).toLocaleString() + " rows");
  if (job.warning_count) counts.push(Number(job.warning_count).toLocaleString() + (Number(job.warning_count) === 1 ? " warning" : " warnings"));
  if (job.failure_count) counts.push(Number(job.failure_count).toLocaleString() + (Number(job.failure_count) === 1 ? " error" : " errors"));
  return '<div class="src-sync-artifacts">' +
    (message ? '<p class="src-sync-artifact-note">' + message + '</p>' : "") +
    (counts.length ? '<p class="src-sync-artifact-counts">' + counts.join(" · ") + '</p>' : "") +
    downloads.join("") + '</div>';
}

/** Per-source outcome of the last sync, read from source_sync_runs. This is the
 *  half that says what actually landed in the table — the job log says what the
 *  scripts printed, which is not the same question. */
function srcSyncPerSourceRow(s) {
  if (s.status === "failed") {
    return '<li class="src-sync-src src-sync-src-failed"><b>' + escapeHtml(s.source) +
           '</b> <span class="src-sync-badge src-sync-badge-failure">failed</span> ' +
           escapeHtml(s.failure_reason || "no reason recorded") + "</li>";
  }
  const bits = [];
  if (s.rows_fetched  != null) bits.push(Number(s.rows_fetched).toLocaleString() + " fetched");
  if (s.rows_accepted != null) bits.push(Number(s.rows_accepted).toLocaleString() + " accepted");
  if (s.rows_inserted)         bits.push("<b>+" + Number(s.rows_inserted).toLocaleString() + " new</b>");
  if (s.rows_existing)         bits.push(Number(s.rows_existing).toLocaleString() + " already present");
  if (s.rows_skipped)          bits.push(Number(s.rows_skipped).toLocaleString() + " skipped");
  if (s.dup_ids)               bits.push(s.dup_ids + " duplicate IDs");
  if (s.dup_fingerprints)      bits.push(s.dup_fingerprints + " duplicate papers");
  const when = s.started_at ? srcTimeAgo(new Date(s.started_at)) : "—";
  return '<li class="src-sync-src"><b>' + escapeHtml(s.source) + "</b> " +
         '<span class="src-sync-badge src-sync-badge-' + escapeHtml(s.status) + '">' +
         escapeHtml(s.status) + "</span> " +
         '<span class="src-sync-when">' + escapeHtml(when) + "</span>" +
         (bits.length ? '<span class="src-sync-bits">' + bits.join(" · ") + "</span>" : "") +
         "</li>";
}

function srcSyncDuration(job) {
  if (!job.started_at) return "";
  const end = job.finished_at ? new Date(job.finished_at) : new Date();
  const secs = Math.max(0, Math.round((end - new Date(job.started_at)) / 1000));
  return secs < 60 ? secs + "s" : Math.floor(secs / 60) + "m " + (secs % 60) + "s";
}

function renderSourceSync(data) {
  const log  = $("#src-sync-log");
  const live = $("#src-sync-live");
  const btn  = $("#src-sync-run-btn");
  if (!log) return false;

  const jobs   = data.jobs || [];
  const active = !!data.active;
  if (btn) btn.disabled = active;

  if (active) {
    const job = jobs.find(j => j.status === "running") || jobs.find(j => j.status === "queued");
    _srcSyncWatchedJob = data.active_job_id || (job && job.job_id) || _srcSyncWatchedJob;
    const who = job && (job.requested_by || job.trigger);
    live.className = "pipeline-live-status";
    live.innerHTML = '<span class="pipeline-live-dot"></span><b>' +
      escapeHtml(job && job.status === "queued" ? "Queued" : "Running") + "</b>" +
      (who ? ", started by " + escapeHtml(who) : "") +
      ". The log updates after each stage; downloads appear when the run ends.";
  } else {
    live.classList.add("hidden");
  }

  const perSource = (data.sources || []).map(srcSyncPerSourceRow).join("");

  const jobCards = jobs.length ? jobs.map(function (job) {
    const started = job.created_at ? new Date(job.created_at).toLocaleString() : "—";
    const dur = srcSyncDuration(job);
    const truncated = job.log_length > (job.log_tail || "").length;
    const cachedLog = _srcSyncFullLogs.get(job.job_id);
    const isOpen = _srcSyncOpenJob === job.job_id && cachedLog && cachedLog.length >= job.log_length;
    const status = job.status === "success" && job.report_status === "needs_attention" ? "needs_attention" : job.status;
    return '<article class="src-sync-run">' +
      '<div class="src-sync-run-top">' +
        '<span class="src-sync-badge src-sync-badge-' + escapeHtml(status) + '">' +
          escapeHtml(status === "needs_attention" ? "needs review" : status) + "</span>" +
        "<time>" + escapeHtml(started) + "</time>" +
        (dur ? '<span class="src-sync-when">' + escapeHtml(dur) + "</span>" : "") +
        '<span class="src-sync-trigger">' +
          escapeHtml(job.trigger === "admin" ? "manual" : job.trigger) +
          (job.requested_by ? " · " + escapeHtml(job.requested_by) : "") + "</span>" +
      "</div>" +
      srcSyncArtifacts(job) +
      '<pre class="src-sync-logbox" data-job-id="' + escapeHtml(job.job_id) + '">' +
        escapeHtml((isOpen && cachedLog) || job.log_tail || "Waiting for output…") +
      "</pre>" +
      (truncated && !isOpen
        ? '<button class="ghost-btn src-sync-full-log-btn" type="button" data-job-id="' +
          escapeHtml(job.job_id) + '">Load complete log</button>'
        : "") +
    "</article>";
  }).join("") : '<p class="src-sync-empty">No pipeline runs started here yet. Nightly runs on GitHub are not listed; their sheet imports show under Last result per sheet.</p>';

  log.innerHTML =
    (perSource
      ? '<div class="src-sync-section"><h4>Last result per sheet</h4>' +
        '<ul class="src-sync-srclist">' + perSource + "</ul></div>"
      : "") +
    '<div class="src-sync-section"><h4>Pipeline runs</h4>' + jobCards + "</div>";

  // Keep the newest log scrolled to the end while a run is live, so new output is
  // visible without the reader chasing it.
  if (active) {
    const box = log.querySelector(".src-sync-logbox");
    if (box) box.scrollTop = box.scrollHeight;
  }
  return active;
}

async function fetchSourceSync() {
  const log = $("#src-sync-log");
  if (!log) return;
  // Same as fetchMaintenanceRuns: a background tab re-arms without asking.
  if (_pageHidden() && _srcSyncPollTimer) {
    clearTimeout(_srcSyncPollTimer);       // one chain, even if called directly
    _srcSyncPollTimer = setTimeout(fetchSourceSync, 3000);
    return;
  }
  try {
    const data = await adminApi("/source-sync/status?limit=10");
    const active = renderSourceSync(data);
    clearTimeout(_srcSyncPollTimer);
    if (active) {
      _srcSyncWatching = true;
      _srcSyncPollTimer = setTimeout(fetchSourceSync, 3000);
    } else {
      _srcSyncPollTimer = null;
      // A finished run means the grid behind this panel just changed, so reload it
      // rather than leaving stale counts on screen.
      if (_srcSyncWatching) {
        _srcSyncWatching = false;
        fetchSourceFreshness();
        fetchSourceRecords();
        // Every sync compares the sheets again.
        fetchSourceDriftCount();
        if (srcDriftVisible()) fetchSourceDrift();
        const finished = (data.jobs || []).find(job => job.job_id === _srcSyncWatchedJob);
        showToast(finished?.status === "failed"
          ? "Pipeline run failed. The report and log say why."
          : finished?.report_status === "needs_attention" ? "Pipeline run finished. Validation found issues; see the report."
          : finished?.has_csv ? "Pipeline run finished. flora.csv and the report are ready."
          : "Pipeline run finished. See its report and log.");
        _srcSyncWatchedJob = null;
      }
    }
  } catch (e) {
    log.innerHTML = '<p class="faq-error">Could not load pipeline status (' +
                    escapeHtml(e.message) + "). Use Refresh to try again.</p>";
    if (_srcSyncWatching) {
      clearTimeout(_srcSyncPollTimer);
      _srcSyncPollTimer = setTimeout(fetchSourceSync, 5000);
    }
  }
}

async function startSourceSync() {
  const btn = $("#src-sync-run-btn");
  if (btn) btn.disabled = true;
  try {
    const job = await adminApi("/source-sync/dispatch", "POST", {});
    _srcSyncWatchedJob = job.job_id;
    showToast("Pipeline run queued.");
    _srcSyncWatching = true;
    clearTimeout(_srcSyncPollTimer);
    _srcSyncPollTimer = setTimeout(fetchSourceSync, 800);
  } catch (e) {
    if (btn) btn.disabled = false;
    showToast("Could not start the pipeline: " + e.message);
    fetchSourceSync();
  }
}

$("#src-sync-run-btn")?.addEventListener("click", startSourceSync);
$("#src-sync-refresh-btn")?.addEventListener("click", fetchSourceSync);

$("#src-sync-log")?.addEventListener("click", async (e) => {
  const artifactButton = e.target.closest(".src-sync-artifact-btn");
  if (artifactButton) {
    const artifact = artifactButton.dataset.artifact;
    const jobId = artifactButton.dataset.jobId;
    await downloadAdminArtifact("/source-sync/jobs/" + encodeURIComponent(jobId) +
      "/artifacts/" + encodeURIComponent(artifact),
      artifact === "flora.csv" ? "flora.csv" : "flora_" + jobId.slice(0, 8) + "_" + artifact,
      artifactButton);
    return;
  }
  const button = e.target.closest(".src-sync-full-log-btn");
  if (!button) return;
  button.disabled = true;
  button.textContent = "Loading…";
  try {
    const job = await adminApi("/source-sync/jobs/" + button.dataset.jobId);
    const box = button.closest(".src-sync-run").querySelector(".src-sync-logbox");
    box.textContent = job.log_text || "No output.";
    _srcSyncOpenJob = button.dataset.jobId;
    _srcSyncFullLogs.set(button.dataset.jobId, box.textContent);
    button.remove();
  } catch (error) {
    button.disabled = false;
    button.textContent = "Retry complete log";
    showToast("Could not load complete log: " + error.message);
  }
});

/* ---------- Record panel (read-only) ----------
   Shows what the source supplied. Corrections are made on the FLoRA record this
   row feeds, which the panel links to. */

const SRC_FIELD_GROUPS = {
  replication: [
    ["Original",    ["ref_o", "doi_o", "url_o", "alt_identifier_o", "oa_work_id_o"]],
    ["Replication", ["ref_r", "doi_r", "url_r", "year_r", "alt_identifier_r", "oa_work_id_r", "abstract_r"]],
    ["Outcome",     ["outcome", "outcome_quote", "out_quote_source"]],
    ["Status",      ["validation_status"]]
  ],
  reproduction: [
    ["Original",      ["ref_o", "doi_o", "url_o", "study_o", "oa_work_id_o"]],
    ["Reproduction",  ["ref_r", "doi_r", "url_r", "oa_work_id_r", "abstract_r"]],
    ["Computational", ["outcome_computation", "outcome_computational_quote", "out_quote_computational_source"]],
    ["Robustness",    ["outcome_robustness", "outcome_robustness_quote", "out_quote_robust_source"]],
    ["Status",        ["validation_status"]]
  ]
};

async function openSourceRecord(recordId) {
  const modal = $("#src-detail-modal");
  const body  = $("#src-detail-body");
  modal.classList.remove("hidden");
  document.body.style.overflow = "hidden";
  body.innerHTML = '<p class="admin-loading">Loading…</p>';
  try {
    const r = await adminApi("/source-records/" + recordId + "?" + srcQueryString());
    renderSourceRecord(r);
  } catch (e) {
    body.innerHTML = '<p class="admin-loading">Error: ' + escapeHtml(e.message) + "</p>";
  }
}

function renderSourceRecord(r) {
  $("#src-detail-title").textContent = r.display_id || "Source Record";

  const n = r.neighbours || {};
  _srcNeighbours = n;
  $("#src-detail-pos").textContent = n.pos ? n.pos + " / " + n.total : "";
  $("#src-prev-btn").disabled = !n.prev_id;
  $("#src-next-btn").disabled = !n.next_id;

  const groups = SRC_FIELD_GROUPS[r.type] || SRC_FIELD_GROUPS.replication;

  const field = (k) => {
    const v = r[k] === null || r[k] === undefined ? "" : String(r[k]);
    const long = k.indexOf("abstract") === 0 || k.indexOf("quote") !== -1;
    return '<div class="src-field' + (long ? " src-field-long" : "") + '">' +
             "<label>" + escapeHtml(k) + "</label>" +
             '<div class="src-value src-value-ro">' +
               (v ? escapeHtml(v) : '<span class="src-dim2">—</span>') + "</div></div>";
  };

  // Where this row is corrected: the FLoRA record(s) it feeds.
  const flora = r.flora || [];
  const floraLink = flora.length
    ? '<div class="src-flora-link">' + flora.map((f) =>
        "Feeds FLoRA record <code>" + escapeHtml(f.flora_id) + "</code>" +
        (f.role === "merged" ? " (absorbed into it by deduplication)" : "") +
        (f.retired_at ? ' <span class="src-dim2">— retired, no longer in the dataset</span>'
          : ' <button type="button" class="ghost-btn src-flora-open" data-flora-id="' +
            escapeHtml(f.flora_id) + '">Open in FLoRA to correct</button>')
      ).join("<br>") +
      '<div class="src-dim2">Source records stay as imported; corrections are made on the FLoRA record.</div></div>'
    : '<div class="src-flora-link src-dim2">This source record does not feed a FLoRA record: it is ruled a ' +
      "duplicate, excluded or deleted, or no pipeline run has reached it yet.</div>";

  const dups = r.duplicates || [];
  const dupWarning = dups.length
    ? '<div class="src-dup-warn">⚑ This paper also appears as ' +
      dups.map((d) => escapeHtml(d.display_id)).join(", ") +
      " — same DOIs under a different sheet ID.</div>"
    : "";

  const hist = r.history || [];
  const history = hist.length
    ? '<details class="flora-changes"><summary>Earlier edits (' + hist.length + ")</summary>" +
      '<p class="src-dim2">Edits made here before corrections moved to FLoRA records, and duplicate rulings.</p>' +
      '<div class="admin-table-wrap"><table class="admin-table flora-changes-table"><thead><tr>' +
      "<th>When</th><th>Who</th><th>Field</th><th>Before → after</th><th>Note</th></tr></thead><tbody>" +
      hist.map((h) =>
        "<tr><td>" + escapeHtml(new Date(h.edited_at).toLocaleString()) + "</td><td>" +
        escapeHtml(h.edited_by) + "</td><td><code>" + escapeHtml(h.field) + "</code></td><td>" +
        floraChangeValue(h.old_value) + " → " + floraChangeValue(h.new_value) + "</td><td>" +
        (h.note ? escapeHtml(h.note) : '<span class="src-dim2">—</span>') + "</td></tr>"
      ).join("") + "</tbody></table></div></details>"
    : "";

  // A deleted row is kept as a record only: say why.
  const deletedBanner = r.deleted_at
    ? '<div class="src-deleted-banner"><strong>Deleted</strong> on ' +
      escapeHtml(new Date(r.deleted_at).toLocaleString()) + " — " +
      escapeHtml(r.deleted_reason || "its record is no longer validated.") +
      " It no longer feeds FLoRA; the record and its ID " + escapeHtml(r.display_id || "") +
      " are kept.</div>"
    : "";

  // A row added by hand in the FLoRA tab: who added it and why, from its raw row, and
  // the entry, where it is changed or withdrawn.
  const raw = r.raw || {};
  const byHand = r.source === "manual"
    ? '<div class="flora-manual-provenance">Added by hand by <b>' + escapeHtml(raw.created_by || "an admin") + "</b>" +
      (raw.created_at ? " on " + escapeHtml(String(raw.created_at).slice(0, 16)) : "") +
      (raw.note ? ". Why: " + escapeHtml(raw.note) : "") +
      ' <button type="button" class="ghost-btn src-manual-open" data-manual-id="' + escapeHtml(r.display_id) +
      '">Open entry</button></div>'
    : "";

  $("#src-detail-body").innerHTML =
    deletedBanner +
    byHand +
    '<div class="src-detail-meta">' +
      '<span class="src-type-badge src-type-' + r.type + '">' + escapeHtml(r.type) + "</span> " +
      '<span class="src-dim2">' + escapeHtml(r.source) + " · sheet ID " +
        escapeHtml(r.sheet_row_id || "—") + "</span>" +
    "</div>" +
    dupWarning +
    floraLink +
    groups.map((g) =>
      '<div class="src-group"><h4>' + escapeHtml(g[0]) + "</h4>" +
      g[1].map(field).join("") + "</div>"
    ).join("") +
    history;
}

function closeSourceRecord() {
  $("#src-detail-modal").classList.add("hidden");
  document.body.style.overflow = "";
}

/* ---------- Wiring ---------- */

$("#src-filters").addEventListener("click", (e) => {
  const btn = e.target.closest(".admin-filter-btn");
  if (!btn) return;
  $("#src-filters").querySelectorAll(".admin-filter-btn").forEach((b) => b.classList.remove("active"));
  btn.classList.add("active");
  _srcFilter = btn.dataset.filter;
  _srcPage = 1;
  if (_srcFilter === "flagged") { showSourceDuplicates(); return; }
  if (_srcFilter === "sheet-drift") { showSourceDrift(); return; }
  resetSourceView();
  fetchSourceRecords();
});

$("#src-search-input").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  _srcSearch = e.target.value.trim();
  _srcPage = 1;
  fetchSourceRecords();
});

$("#src-status-filter").addEventListener("change", (e) => {
  _srcStatus = e.target.value;
  _srcPage = 1;
  fetchSourceRecords();
});

$("#admin-tab-sources").addEventListener("click", (e) => {
  const th = e.target.closest(".th-sort");
  if (th) {
    const key = th.dataset.sort;
    if (_srcSort === key) {
      _srcSortDir = _srcSortDir === "asc" ? "desc" : "asc";
    } else {
      _srcSort = key;
      _srcSortDir = "asc";
    }
    _srcPage = 1;
    fetchSourceRecords();
    return;
  }
  const open = e.target.closest(".src-open-btn") || e.target.closest(".src-row");
  if (open) openSourceRecord(open.dataset.id);
});

// Export streams a file, so it bypasses adminApi's JSON path.
$("#src-export-btn").onclick = async () => {
  // The session cookie rides along automatically on a same-origin fetch.
  const res = await fetch("/api/admin/source-records/export.csv?" + srcQueryString());
  if (!res.ok) { await showAlert("Export failed."); return; }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = "source_records.csv";
  a.click();
  URL.revokeObjectURL(url);
};

$("#src-detail-close").onclick = closeSourceRecord;
$("#src-detail-body").addEventListener("click", (e) => {
  const entry = e.target.closest(".src-manual-open");
  if (entry) {
    closeSourceRecord();
    switchAdminTab("flora");
    openManualRecord(entry.dataset.manualId);
    return;
  }
  const open = e.target.closest(".src-flora-open");
  if (!open) return;
  closeSourceRecord();
  switchAdminTab("flora");
  openFloraRecord(open.dataset.floraId);
});
onBackdropClick($("#src-detail-modal"), closeSourceRecord);
$("#src-prev-btn").onclick = () => { if (_srcNeighbours.prev_id) openSourceRecord(_srcNeighbours.prev_id); };
$("#src-next-btn").onclick = () => { if (_srcNeighbours.next_id) openSourceRecord(_srcNeighbours.next_id); };

/* ---------- Duplicate review ----------
   Same paper under two sheet UUIDs. The sync flags these but never blocks the
   insert, so a human rules on each row and the transform honours the decision. */

let _srcDupShowResolved = false;

function showSourceDuplicates() {
  $("#src-drift-view").classList.add("hidden");
  $("#src-dup-view").classList.remove("hidden");
  $(".src-toolbar").classList.add("hidden");
  $("#admin-tab-sources").querySelector(".admin-table-wrap").classList.add("hidden");
  $("#src-pagination").classList.add("hidden");
  fetchSourceDuplicates();
}

/** Restore the grid chrome without fetching, so callers control when to reload. */
function resetSourceView() {
  $("#src-dup-view").classList.add("hidden");
  $("#src-drift-view").classList.add("hidden");
  $(".src-toolbar").classList.remove("hidden");
  $("#admin-tab-sources").querySelector(".admin-table-wrap").classList.remove("hidden");
  $("#src-pagination").classList.remove("hidden");
  // "Sheet edits" is a view, not a grid filter: left lit, the grid behind it would
  // show every row under a chip that says otherwise.
  if (_srcFilter === "sheet-drift") srcSelectChip("all");
}

/** Light one chip of the Source Records filter row, and filter the grid by it. */
function srcSelectChip(filter) {
  _srcFilter = filter;
  _srcPage = 1;
  $("#src-filters").querySelectorAll(".admin-filter-btn")
    .forEach((b) => b.classList.toggle("active", b.dataset.filter === filter));
}

function hideSourceDuplicates() {
  resetSourceView();
  // The "Duplicates" chip is what opened this view; leave it active and the next
  // grid fetch would filter to flagged rows behind a chip the user just left.
  if (_srcFilter === "flagged") {
    _srcFilter = "all";
    _srcPage = 1;
    const chips = $("#src-filters").querySelectorAll(".admin-filter-btn");
    chips.forEach((b) => b.classList.toggle("active", b.dataset.filter === "all"));
  }
  fetchSourceRecords();
}

async function fetchSourceDuplicates() {
  const body = $("#src-dup-body");
  body.innerHTML = '<p class="admin-loading">Loading…</p>';
  try {
    const data = await adminApi("/source-records/duplicates?unresolved_only=" +
                                (_srcDupShowResolved ? "false" : "true"));
    renderSourceDuplicates(data);
  } catch (e) {
    body.innerHTML = '<p class="admin-loading">Error: ' + escapeHtml(e.message) + "</p>";
  }
}

function renderSourceDuplicates(data) {
  const groups = data.groups || [];
  $("#src-dup-count").textContent =
    groups.length + " group" + (groups.length === 1 ? "" : "s");

  if (!groups.length) {
    $("#src-dup-body").innerHTML =
      '<p class="admin-empty">No duplicate groups need review.</p>';
    return;
  }

  $("#src-dup-body").innerHTML = groups.map((g) => {
    const flags = [];
    if (g.mixed_types) {
      flags.push('<span class="src-dup-badge src-dup-badge-ok"' +
        tip("One paper recorded once as a replication and once as a reproduction. FLoRA " +
            "keeps these as two records; they only look alike because they share DOIs.") +
        ">replication + reproduction</span>");
    }
    if (g.outcomes_differ) {
      flags.push('<span class="src-dup-badge src-dup-badge-warn"' +
        tip("The records disagree about the outcome. If they are one report, only the kept " +
            "record's outcome is published, so check which is right before choosing.") +
        ">outcomes differ</span>");
    }
    if (g.cross_sheet) {
      flags.push('<span class="src-dup-badge"' +
        tip("The records come from different entry sheets.") + ">both sheets</span>");
    }
    if (g.resolved) {
      flags.push('<span class="src-dup-badge src-dup-badge-ok"' +
        tip("Every record in this group has a decision. Change one with its buttons below.") +
        ">resolved</span>");
    }
    // A replication and a reproduction of one paper share a fingerprint but are
    // usually two valid records; say so before anyone rules one away.
    const mixedNote = g.mixed_types
      ? '<p class="src-dup-mixed-note">Same paper, different types. Usually both are valid ' +
        'records: keep them as <b>distinct</b> unless the same report was entered in the wrong sheet.</p>'
      : "";

    const cards = g.members.map((m) => {
      const outcome = m.type === "reproduction"
        ? escapeHtml((m.outcome_computation || "—") + " / " + (m.outcome_robustness || "—"))
        : escapeHtml(m.outcome || "—");
      const state = m.duplicate_status
        ? '<div class="src-dup-state">' +
            (m.duplicate_status === "duplicate" ? "marked duplicate" : "marked distinct") +
            ' <span class="src-dim2">by ' + escapeHtml(m.duplicate_reviewed_by || "") + "</span>" +
            (m.duplicate_note
              ? '<div class="src-dup-why-note">' + escapeHtml(m.duplicate_note) + "</div>"
              : "") +
          "</div>"
        : "";
      const others = g.members.filter((o) => o.record_id !== m.record_id);
      return '<div class="src-dup-card' + (m.duplicate_status ? " src-dup-done" : "") + '">' +
        '<div class="src-dup-card-head">' +
          '<strong>' + escapeHtml(m.display_id) + "</strong> " +
          '<span class="src-type-badge src-type-' + m.type + '">' +
            (m.type === "reproduction" ? "repro" : "repl") + "</span>" +
        "</div>" +
        '<dl class="src-dup-fields">' +
          "<dt>doi_o</dt><dd>" + escapeHtml(m.doi_o || "—") + "</dd>" +
          "<dt>doi_r</dt><dd>" + escapeHtml(m.doi_r || "—") + "</dd>" +
          "<dt>url_r</dt><dd>" + escapeHtml(m.url_r || "—") + "</dd>" +
          "<dt>ref_r</dt><dd>" + srcShorten(m.ref_r, 110) + "</dd>" +
          "<dt>outcome</dt><dd>" + outcome + "</dd>" +
          "<dt>status</dt><dd>" + escapeHtml(m.validation_status || "—") + "</dd>" +
          "<dt>sheet ID</dt><dd><code>" + escapeHtml((m.sheet_row_id || "").slice(0, 8)) + "</code></dd>" +
        "</dl>" +
        state +
        '<div class="src-dup-actions">' +
          '<button class="ghost-btn src-dup-distinct" data-id="' + m.record_id +
            '" data-label="' + escapeHtml(m.display_id) + '"' +
            tip(m.display_id + " is its own record: it stays in FLoRA, and the automatic " +
                "dedup will not merge it into the others.") +
            ">Keep — distinct</button>" +
          others.map((o) =>
            '<button class="ghost-btn src-dup-dupe" data-id="' + m.record_id +
            '" data-label="' + escapeHtml(m.display_id) +
            '" data-of="' + o.record_id + '" data-type="' + escapeHtml(m.type || "") +
            '" data-of-type="' + escapeHtml(o.type || "") +
            '" data-of-label="' + escapeHtml(o.display_id) + '"' +
            tip("The same report entered twice: " + m.display_id + " is left out of FLoRA " +
                "and " + o.display_id + " is kept (and marked distinct)." +
                (m.type && o.type && m.type !== o.type
                  ? " These are a " + m.type + " and a " + o.type + ", so this removes the " +
                    m.type + "; you will be asked to confirm."
                  : "")) +
            ">Duplicate of " + escapeHtml(o.display_id) + "</button>"
          ).join("") +
        "</div>" +
        '<button class="ghost-btn src-dup-open" data-id="' + m.record_id + '">Open full record</button>' +
      "</div>";
    }).join("");

    return '<div class="src-dup-group">' +
      '<div class="src-dup-group-head">' + flags.join(" ") + "</div>" +
      mixedNote +
      '<div class="src-dup-cards">' + cards + "</div>" +
    "</div>";
  }).join("");
}

/** The reviewer's reason for a ruling, kept in the edit log beside it as a
 *  correction's note is. Optional: "" when left empty, null when cancelled. */
async function askRulingReason(action) {
  const save = await showDialog({
    title: action,
    message: '<label class="src-dup-why">Why? (optional)' +
             '<textarea id="src-dup-why" maxlength="500" rows="3"></textarea></label>',
    rawHtml: true,
    buttons: [{ label: "Cancel", value: false }, { label: "Save", value: true, primary: true }],
  });
  return save ? ($("#src-dup-why")?.value || "").trim() : null;
}

async function resolveSourceDuplicate(recordId, status, duplicateOf, note) {
  try {
    await adminApi("/source-records/" + recordId + "/duplicate", "POST",
                   { status: status, duplicate_of: duplicateOf || null, note: note || null });
    showToast(status === "duplicate" ? "Marked as duplicate." : "Marked as distinct.");
    fetchSourceDuplicates();
  } catch (e) {
    await showAlert("Error: " + e.message);
  }
}

/** A duplicate ruling across types removes a record of the other kind from FLoRA,
 *  which is almost never intended; ask before making it. */
async function confirmSourceDuplicate(button) {
  const { type, ofType, ofLabel } = button.dataset;
  if (type && ofType && type !== ofType) {
    const ok = await showConfirm(
      "This record is a " + type + " and " + ofLabel + " is a " + ofType + ". " +
      "Marking it a duplicate removes the " + type + " from FLoRA. Only do this if the " +
      "same report was entered in the wrong sheet.");
    if (!ok) return;
  }
  const why = await askRulingReason("Mark " + button.dataset.label + " a duplicate of " + ofLabel);
  if (why === null) return;
  resolveSourceDuplicate(button.dataset.id, "duplicate", button.dataset.of, why);
}

async function confirmSourceDistinct(button) {
  const why = await askRulingReason("Keep " + button.dataset.label + " as distinct");
  if (why === null) return;
  resolveSourceDuplicate(button.dataset.id, "distinct", null, why);
}

$("#src-dup-back").onclick = hideSourceDuplicates;
$("#src-dup-show-resolved").addEventListener("change", (e) => {
  _srcDupShowResolved = e.target.checked;
  fetchSourceDuplicates();
});

$("#src-dup-body").addEventListener("click", (e) => {
  const distinct = e.target.closest(".src-dup-distinct");
  if (distinct) { confirmSourceDistinct(distinct); return; }
  const dupe = e.target.closest(".src-dup-dupe");
  if (dupe) { confirmSourceDuplicate(dupe); return; }
  const open = e.target.closest(".src-dup-open");
  if (open) openSourceRecord(open.dataset.id);
});

/* ---------- Sheet edits ----------
   Imported rows whose sheet row was edited after the import. Every sync compares
   them with what was imported (sync_sources.py) and keeps one finding per differing
   cell; the server says what each means for FLoRA now (sheet_drift_service.py).
   "Use sheet value" opens the FLoRA editor with the value filled in, saved only by
   Save corrections; "Keep FLoRA value" records the decision with a note. Nothing
   here changes a sheet or a source record. */

const SRC_DRIFT_PER_PAGE = 25;
const SRC_DRIFT_CLIP = 200;        // characters of a long value shown before "Show all"
const _srcDrift = { state: "needs_review", source: "", search: "", page: 1, data: null, seq: 0,
                    opener: null };

// [label, tone]. Text, never colour alone. "Conflict" is not used: the FLoRA tab
// already names duplicate outcome clashes so.
const SRC_DRIFT_STATES = {
  pending:       ["Sheet changed, FLoRA not yet", "warn"],
  conflict:      ["Changed in both places", "warn"],
  not_validated: ["No longer marked validated in the sheet", "warn"],
  row_removed:   ["Row deleted from the sheet", "warn"],
  unknown:       ["FLoRA could not be checked", "warn"],
  kept:          ["Kept FLoRA value", "ok"],
  matches:       ["FLoRA already has the sheet's value", "ok"],
  resolved:      ["Resolved: the sheet has the imported value again", "ok"],
  metadata:      ["FLoRA uses publisher data", "muted"],
  no_field:      ["Not a FLoRA field for this type", "muted"],
  not_in_flora:  ["Not in FLoRA", "muted"],
};
const SRC_DRIFT_FILTERS = { needs_review: "Needs review", nothing_to_do: "Nothing to do",
                            resolved: "Resolved", all: "All" };

function srcDriftLabel(state) { return (SRC_DRIFT_STATES[state] || [state || "—"])[0]; }
function srcDriftTone(state) { return "src-drift-badge-" + (SRC_DRIFT_STATES[state] || [0, "muted"])[1]; }

function srcDriftVisible() {
  return !$("#admin-tab-sources").classList.contains("hidden") &&
         !$("#src-drift-view").classList.contains("hidden");
}

// en-GB, as the rest of the admin panel writes dates ("3 Nov 2026", "22 Nov, 03:02"),
// and as the server words a correction's date in flora_source_text.
function srcDriftWhen(value) {
  const d = new Date(value);
  if (isNaN(d)) return String(value || "");
  return d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function srcDriftDay(value) {
  const d = new Date(value);
  return isNaN(d) ? String(value || "") : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** A FLoRA record as Sheet edits names it: its permanent ID (FLORA-000123, the CSV's).
 *  Its FLoRA-tab ID is a source row's display ID, the card's own for the record built
 *  from it, so it would only repeat the heading. Not yet issued: the FLoRA-tab ID. */
function srcDriftFloraName(t) {
  return (t && (t.export_id || t.flora_id)) || "";
}

function srcDriftClip(v, n) {
  const text = String(v);
  return text.length > n ? text.slice(0, n) + "…" : text;
}

/** The note a correction taken from the sheet carries into the change log. */
function srcDriftNote(label, row) {
  return "Taken from " + (label || "the sheet") + (row ? " row " + row : "") +
    ", edited in the sheet after import";
}

/** A value as the table shows it: blank said in words, a long one cut at
 *  SRC_DRIFT_CLIP characters with a toggle that says whether it is open. */
function srcDriftValue(v) {
  if (v === null || v === undefined || v === "") return '<i class="src-dim2">blank</i>';
  const text = String(v);
  if (text.length <= SRC_DRIFT_CLIP) return '<span class="src-drift-val"><span class="src-drift-text">' + escapeHtml(text) + "</span></span>";
  return '<span class="src-drift-val"><span class="src-drift-text src-drift-short">' +
    escapeHtml(text.slice(0, SRC_DRIFT_CLIP)) + "…</span>" +
    '<span class="src-drift-text src-drift-full hidden">' + escapeHtml(text) + "</span> " +
    '<button type="button" class="link-btn src-drift-more" aria-expanded="false">Show all</button></span>';
}

function srcDriftParams(extra) {
  const p = { state: _srcDrift.state, page: _srcDrift.page, per_page: SRC_DRIFT_PER_PAGE };
  if (_srcDrift.source) p.source = _srcDrift.source;
  if (_srcDrift.search) p.search = _srcDrift.search;
  return new URLSearchParams(Object.assign(p, extra || {})).toString();
}

function srcDriftAnnounce(text) {
  const live = $("#src-drift-live");
  if (!live) return;
  live.textContent = "";
  setTimeout(() => { live.textContent = text; }, 30);
}

/** Open the view, optionally with a filter (the FLoRA editor opens it on a record). */
function showSourceDrift(opts) {
  opts = opts || {};
  ["state", "search", "source"].forEach((key) => { if (opts[key] !== undefined) _srcDrift[key] = opts[key]; });
  _srcDrift.page = 1;
  $("#src-drift-state").value = _srcDrift.state;
  $("#src-drift-search").value = _srcDrift.search;
  $("#src-drift-source").value = _srcDrift.source;
  srcSelectChip("sheet-drift");
  $("#src-dup-view").classList.add("hidden");
  $("#src-drift-view").classList.remove("hidden");
  $(".src-toolbar").classList.add("hidden");
  $("#admin-tab-sources").querySelector(".admin-table-wrap").classList.add("hidden");
  $("#src-pagination").classList.add("hidden");
  $("#src-drift-title").focus();
  fetchSourceDrift();
}

function hideSourceDrift() {
  resetSourceView();               // lights "All" again
  fetchSourceRecords();
  $('#src-filters [data-filter="sheet-drift"]').focus();
}

function srcDriftSetCount(counts) {
  const el = $("#sfc-drift");
  if (!el) return;
  const n = (counts || {}).needs_review;
  el.textContent = n === undefined || n === null ? "—" : n;
  el.closest(".admin-filter-btn")?.classList.toggle("src-drift-attention", n > 0);
}

/** The chip's count: records that need review. "—" until it has loaded. */
async function fetchSourceDriftCount() {
  if (!$("#sfc-drift")) return;
  try {
    const data = await adminApi("/source-records/sheet-drift/summary");
    srcDriftSetCount(data.counts);
  } catch (e) {
    // The chip keeps "—"; opening the view says what went wrong.
  }
}

async function fetchSourceDrift(opts) {
  opts = opts || {};
  const body = $("#src-drift-body");
  if (!body) return;
  const seq = ++_srcDrift.seq;
  body.setAttribute("aria-busy", "true");
  // A quiet reload keeps the list in place until the new one arrives (closing the
  // editor), so the page does not jump back to the top.
  if (!opts.quiet) body.innerHTML = '<p class="admin-loading">Loading…</p>';
  try {
    const data = await adminApi("/source-records/sheet-drift?" + srcDriftParams());
    if (seq !== _srcDrift.seq) return;
    _srcDrift.data = data;
    renderSourceDrift(data);
    if (opts.restoreFocus) srcDriftRestoreFocus();
  } catch (e) {
    if (seq !== _srcDrift.seq) return;
    _srcDrift.data = null;
    $("#src-drift-count").textContent = "";
    $("#src-drift-pagination").innerHTML = "";
    body.innerHTML = '<div class="src-drift-error" role="alert"><p>Could not load the sheet edits: ' +
      escapeHtml(e.message) + '</p><button type="button" class="ghost-btn" id="src-drift-retry">Try again</button></div>';
  } finally {
    if (seq === _srcDrift.seq) body.removeAttribute("aria-busy");
  }
}

function srcDriftFillSources(checks) {
  const select = $("#src-drift-source");
  if (!select || select.options.length > 1 || !checks.length) return;
  checks.forEach((c) => select.add(new Option(c.label || c.source, c.source)));
  select.value = _srcDrift.source;
}

/** When each sheet was last compared, so a finding is read as fresh as its check. */
function srcDriftChecks(checks) {
  if (!checks.length) return "";
  const parts = checks.map((c) => {
    const label = escapeHtml(c.label || c.source);
    let text;
    if (c.last_sync_status === "failed") {
      text = '<span class="src-fresh-warn">⚠ ' + label + ": last sync failed" +
        (c.checked_at ? ", findings as of " + escapeHtml(srcDriftDay(c.checked_at)) : "") + "</span>";
    } else if (!c.checked_at) {
      text = label + ": not compared yet";
    } else if (c.last_sync_status === "unchanged" && c.last_sync_at &&
               new Date(c.last_sync_at) > new Date(c.checked_at)) {
      text = label + " unchanged since " + escapeHtml(srcDriftDay(c.checked_at));
    } else {
      text = label + " " + escapeHtml(srcDriftWhen(c.checked_at));
    }
    const notes = (c.notes || []).map((n) => '<span class="src-fresh-warn">⚠ ' + label + ": " + escapeHtml(n) + "</span>");
    return [text].concat(notes).join(" · ");
  });
  return "Compared: " + parts.join(" · ");
}

function srcDriftEmpty(data) {
  const checks = data.last_checks || [];
  if (data.set_up === false || !checks.some((c) => c.checked_at)) {
    return '<p class="admin-empty">Not compared yet: the sheets are compared at the next sync ' +
      "(nightly at 03:00 UTC, or Run pipeline above).</p>";
  }
  if (_srcDrift.search) {
    return '<p class="admin-empty">No sheet edits match “' + escapeHtml(_srcDrift.search) + "”" +
      (_srcDrift.state === "all" ? "" : " under " + escapeHtml(SRC_DRIFT_FILTERS[_srcDrift.state] || _srcDrift.state)) +
      ".</p>";
  }
  const empty = {
    needs_review: "No sheet rows need review. Every difference found is already in FLoRA, kept, or not a FLoRA field.",
    nothing_to_do: "Nothing here: no open sheet edit is settled without a decision.",
    resolved: "No resolved sheet edits: no sheet has gone back to an imported value yet.",
    all: "No sheet edits: every imported row still matches its sheet.",
  };
  return '<p class="admin-empty">' + escapeHtml(empty[_srcDrift.state] || "No sheet edits.") + "</p>";
}

function renderSourceDrift(data) {
  const counts = data.counts || {};
  srcDriftSetCount(counts);
  [...$("#src-drift-state").options].forEach((o) => {
    const n = counts[o.value];
    o.textContent = (SRC_DRIFT_FILTERS[o.value] || o.value) + (n === undefined ? "" : " (" + n + ")");
  });
  srcDriftFillSources(data.last_checks || []);
  $("#src-drift-checks").innerHTML = srcDriftChecks(data.last_checks || []);
  const records = data.records || [];
  const plural = (n, word) => n + " " + word + (n === 1 ? "" : "s");
  $("#src-drift-count").textContent = plural(data.total || 0, "record") + " · " + plural(data.fields_total || 0, "field");
  const notice = data.flora_error
    ? '<div class="src-dup-warn src-drift-flora-error" role="alert">' + escapeHtml(data.flora_error) + "</div>"
    : "";
  const body = $("#src-drift-body");
  if (!records.length) {
    body.innerHTML = notice + srcDriftEmpty(data);
    $("#src-drift-pagination").innerHTML = "";
    return;
  }
  body.innerHTML = notice + records.map(srcDriftCard).join("");
  renderSourceDriftPagination(data.total || 0, data.page || 1);
}

function renderSourceDriftPagination(total, page) {
  const pages = Math.ceil(total / SRC_DRIFT_PER_PAGE);
  const el = $("#src-drift-pagination");
  if (pages <= 1) { el.innerHTML = ""; return; }
  el.innerHTML =
    '<button class="ghost-btn" type="button" id="src-drift-prev"' + (page <= 1 ? " disabled" : "") + ">← Prev</button>" +
    '<span class="admin-page-info">Page ' + page + " of " + pages + "</span>" +
    '<button class="ghost-btn" type="button" id="src-drift-next"' + (page >= pages ? " disabled" : "") + ">Next →</button>";
  const go = (delta) => { _srcDrift.page = page + delta; fetchSourceDrift(); $("#src-drift-title").focus(); };
  $("#src-drift-prev").onclick = () => go(-1);
  $("#src-drift-next").onclick = () => go(1);
}

/** One source row: where it is in its sheet, which FLoRA records it feeds, and a
 *  table of its differing cells. */
function srcDriftCard(r) {
  const rid = escapeHtml(r.record_id);
  const display = escapeHtml(r.display_id || "this row");
  const sheetId = String(r.sheet_row_id || "");
  const where = escapeHtml(r.source_label || r.source || "") +
    (r.sheet_row_number
      ? ' · <span class="src-drift-rownum" title="Rows move when the sheet is sorted; the sheet ID is what identifies the row.">row ' +
        escapeHtml(r.sheet_row_number) + " at last check</span>"
      : "") +
    (sheetId ? ' · sheet ID <code title="' + escapeHtml(sheetId) + '">' + escapeHtml(sheetId.slice(0, 8)) + "</code>" : "");
  const feeds = (r.flora || []).map((f) =>
    '<span class="src-drift-feed">Feeds <code>' + escapeHtml(srcDriftFloraName(f)) + "</code>" +
    // The FLoRA tab's own ID too, when it is not this row's (merged into another).
    (f.export_id && f.flora_id && f.flora_id !== r.display_id
      ? ' <span class="src-dim2">(' + escapeHtml(f.flora_id) + ")</span>" : "") +
    (f.role === "merged" ? ' <span class="src-dim2">(merged into it)</span>' : "") +
    ' <button type="button" class="ghost-btn src-drift-open-flora" data-flora-id="' + escapeHtml(f.flora_id) +
    '" data-record="' + rid + '" aria-label="Open ' + escapeHtml(srcDriftFloraName(f)) +
    ' in the FLoRA editor">Open in FLoRA editor</button></span>'
  ).join(" ");
  const gone = r.not_in_flora
    ? '<p class="src-drift-note"><b>Not in FLoRA.</b> ' + escapeHtml(r.not_in_flora.text) +
      (r.not_in_flora.survivor_record_id
        ? ' <button type="button" class="ghost-btn src-drift-open-source" data-id="' + escapeHtml(r.not_in_flora.survivor_record_id) +
          '">Open ' + escapeHtml(r.not_in_flora.survivor_display_id || "the kept row") + "</button>"
        : "") + "</p>"
    : "";
  const again = (r.reentered_as || []).length
    ? '<p class="src-drift-note">The same paper is also in the sheets as ' +
      r.reentered_as.map((m) => "<code>" + escapeHtml(m.display_id) + "</code>").join(", ") +
      ": re-entered under a new sheet ID? " +
      '<button type="button" class="ghost-btn src-drift-dups">Review duplicates</button></p>'
    : "";
  return '<article class="src-drift-card" aria-labelledby="src-drift-h-' + rid + '" data-record="' + rid + '">' +
    '<div class="src-drift-card-head"><div>' +
      '<h4 class="src-drift-card-title" id="src-drift-h-' + rid + '" tabindex="-1">' +
        '<span class="src-drift-id">' + display + "</span> " +
        '<span class="src-type-badge src-type-' + escapeHtml(r.type || "") + '">' +
          (r.type === "reproduction" ? "repro" : "repl") + "</span></h4>" +
      '<p class="src-drift-where">' + where + "</p></div>" +
      (feeds ? '<div class="src-drift-feeds">' + feeds + "</div>" : "") +
    "</div>" + gone + again +
    '<div class="admin-table-wrap"><table class="admin-table src-drift-table">' +
      '<caption class="sr-only">Sheet edits in ' + display + "</caption>" +
      '<thead><tr><th scope="col">Field</th><th scope="col">At import</th><th scope="col">Sheet now</th>' +
      '<th scope="col">FLoRA now</th><th scope="col">State</th></tr></thead><tbody>' +
      (r.fields || []).map((f) => srcDriftRow(r, f)).join("") + "</tbody></table></div>" +
    '<div class="src-drift-card-foot"><button type="button" class="link-btn src-drift-open-source" data-id="' + rid +
      '">Open source record</button></div>' +
  "</article>";
}

function srcDriftRow(r, f) {
  const display = escapeHtml(r.display_id || "this row");
  const row = f.kind === "missing";
  const name = row ? "the row" : (f.sheet_column || "");
  const field = row
    ? "<b>Whole row</b>"
    : "<code>" + escapeHtml(f.sheet_column) + "</code>" +
      (f.flora_column && f.flora_column !== f.sheet_column
        ? '<div class="src-dim2">FLoRA: <code>' + escapeHtml(f.flora_column) + "</code></div>" : "");
  const targets = f.targets || [];
  const several = targets.length > 1;
  const flora = !targets.length
    ? '<span class="src-dim2">—</span>'
    : targets.map((t) => {
        const prefix = several ? "<code>" + escapeHtml(srcDriftFloraName(t)) + "</code>: " : "";
        if (f.kind !== "edited") return '<div class="src-drift-target">' + prefix + "In FLoRA as <code>" + escapeHtml(srcDriftFloraName(t)) + "</code></div>";
        if (t.state === "unknown") return '<div class="src-drift-target">' + prefix + '<span class="src-dim2">not known</span></div>';
        if (t.state === "no_field") return '<div class="src-drift-target">' + prefix + '<span class="src-dim2">no such field</span></div>';
        return '<div class="src-drift-target">' + prefix + srcDriftValue(t.flora_value) +
          (t.flora_source_text ? '<div class="src-drift-source">(' + escapeHtml(t.flora_source_text) + ")</div>" : "") + "</div>";
      }).join("");
  return "<tr>" +
    '<th scope="row">' + field + "</th>" +
    "<td>" + (row ? '<span class="src-dim2">in the sheet</span>' : srcDriftValue(f.value_at_import)) + "</td>" +
    "<td>" + (row ? '<span class="src-dim2">not in the sheet</span>' : srcDriftValue(f.value_in_sheet)) + "</td>" +
    "<td>" + flora + "</td>" +
    '<td class="src-drift-state-cell">' + srcDriftStateCell(r, f, name, display) + "</td></tr>";
}

/** The State cell: each FLoRA record's state, with its "Use sheet value", then the
 *  field's one decision: Keep FLoRA value (and its form), or the keep with Undo. */
function srcDriftStateCell(r, f, name, display) {
  const fid = escapeHtml(f.finding_id);
  const targets = f.targets || [];
  const several = targets.length > 1;
  const badge = (state) => '<span class="src-drift-badge ' + srcDriftTone(state) + '">' + escapeHtml(srcDriftLabel(state)) + "</span>";
  let out = "";
  if (!targets.length || f.state === "resolved") {
    out += '<div class="src-drift-target">' + badge(f.state) +
      (f.resolved_at ? ' <span class="src-dim2">' + escapeHtml(srcDriftDay(f.resolved_at)) + "</span>" : "") + "</div>";
  }
  targets.forEach((t, i) => {
    const where = several ? " in " + escapeHtml(srcDriftFloraName(t)) : " in " + display;
    let use = "";
    if (f.kind === "edited" && (t.state === "pending" || t.state === "conflict")) {
      use = t.sheet_value_error
        ? ' <button type="button" class="ghost-btn src-drift-use" disabled aria-describedby="src-drift-why-' + fid + "-" + i +
          '">Use sheet value</button><div class="src-drift-why" id="src-drift-why-' + fid + "-" + i + '">' +
          escapeHtml(t.sheet_value_error) + "</div>"
        : ' <button type="button" class="ghost-btn src-drift-use" data-finding="' + fid + '" data-target="' + i +
          '" aria-label="Use sheet value for ' + escapeHtml(name) + where + '">Use sheet value</button>';
    }
    out += '<div class="src-drift-target">' + (several ? "<code>" + escapeHtml(srcDriftFloraName(t)) + "</code> " : "") +
      badge(t.state) + use + "</div>";
  });
  if (f.state === "not_validated") {
    out += '<div class="src-drift-hint">The sheet says “' + escapeHtml(f.value_in_sheet || "") +
      "”. To take the record out of FLoRA, use Exclude from FLoRA in its record, the Exclusions sheet or a duplicate ruling.</div>";
  }
  const kept = f.kept;
  if (kept && kept.current) {
    out += '<div class="src-drift-kept">Kept by <b>' + escapeHtml(kept.kept_by || "an admin") + "</b>, " +
      escapeHtml(srcDriftDay(kept.kept_at)) + (kept.note ? ": “" + escapeHtml(kept.note) + "”" : "") +
      ' <button type="button" class="link-btn src-drift-undo" data-finding="' + fid +
      '" aria-label="Undo keep for ' + escapeHtml(name) + " in " + display + '">Undo</button>' +
      ' <span class="src-drift-msg"></span></div>';
    return out;
  }
  if (kept && !f.resolved_at) {
    out += '<div class="src-drift-hint">Kept earlier, by ' + escapeHtml(kept.kept_by || "an admin") +
      ", when the sheet said “" + escapeHtml(kept.sheet_value || "") + "”; the sheet has changed since.</div>";
  }
  const decidable = !f.resolved_at && (["pending", "conflict", "not_validated", "row_removed"].indexOf(f.state) !== -1);
  if (!decidable) return out;
  const rowLevel = f.kind !== "edited";
  const keepLabel = rowLevel ? "Keep in FLoRA" : "Keep FLoRA value";
  const why = rowLevel ? "Why the record stays in FLoRA (required)" : "Why FLoRA's value is right (required)";
  out += '<div class="src-drift-decide"><button type="button" class="ghost-btn src-drift-keep" data-finding="' + fid +
      '" aria-expanded="false" aria-controls="src-drift-form-' + fid + '" aria-label="' + keepLabel + " for " +
      escapeHtml(name) + " in " + display + '">' + keepLabel + "</button></div>" +
    '<div class="src-drift-keep-form hidden" id="src-drift-form-' + fid + '" data-form="' + fid + '">' +
      '<label for="src-drift-note-' + fid + '">' + why + "</label>" +
      '<textarea id="src-drift-note-' + fid + '" class="src-input" rows="2" maxlength="1000" ' +
        'aria-describedby="src-drift-msg-' + fid + '"></textarea>' +
      '<div class="src-drift-keep-actions">' +
        '<button type="button" class="btn-primary src-drift-keep-save" data-finding="' + fid + '">Save</button>' +
        '<button type="button" class="ghost-btn src-drift-keep-cancel" data-finding="' + fid + '">Cancel</button>' +
        '<span class="src-drift-msg" id="src-drift-msg-' + fid + '"></span>' +
      "</div></div>";
  return out;
}

function srcDriftFind(findingId) {
  for (const record of ((_srcDrift.data || {}).records || [])) {
    const field = (record.fields || []).find((f) => String(f.finding_id) === String(findingId));
    if (field) return { record, field };
  }
  return null;
}

/** Redraw one card from the record the server sent back. Resolved fields the card
 *  showed (under All) stay; a record left with nothing open goes. */
function srcDriftReplace(recordId, fresh) {
  const data = _srcDrift.data;
  if (!data) return;
  const i = data.records.findIndex((r) => r.record_id === recordId);
  const card = $("#src-drift-body").querySelector('.src-drift-card[data-record="' + CSS.escape(recordId) + '"]');
  if (i === -1 || !card) return;
  if (!fresh) { data.records.splice(i, 1); card.remove(); return; }
  if (_srcDrift.state === "all") {
    fresh = { ...fresh, fields: fresh.fields.concat(data.records[i].fields.filter((f) => f.resolved_at)) };
  }
  data.records[i] = fresh;
  card.outerHTML = srcDriftCard(fresh);
}

function srcDriftRestoreFocus() {
  const opener = _srcDrift.opener;
  _srcDrift.opener = null;
  if (!opener) return;
  const body = $("#src-drift-body");
  const target = (opener.selector && body.querySelector(opener.selector)) ||
    (opener.record && body.querySelector("#src-drift-h-" + CSS.escape(opener.record))) || $("#src-drift-title");
  target?.focus();
}

/** "Use sheet value": the FLoRA editor with the value and its note filled in. It is
 *  saved only when the admin clicks Save corrections; closing reloads this list. */
function srcDriftUse(button) {
  const found = srcDriftFind(button.dataset.finding);
  if (!found) return;
  const { record, field } = found;
  const t = (field.targets || [])[Number(button.dataset.target) || 0];
  if (!t || t.sheet_value_error || !field.flora_field) return;
  _srcDrift.opener = { selector: '.src-drift-use[data-finding="' + field.finding_id + '"]', record: record.record_id };
  openFloraRecord(t.flora_id, null, {
    prefill: { [field.flora_field]: t.sheet_value_for_flora },
    notes: { [field.flora_field]: srcDriftNote(record.source_label, field.sheet_row_number || record.sheet_row_number) },
  });
}

function srcDriftForm(findingId, open) {
  const body = $("#src-drift-body");
  const form = body.querySelector('[data-form="' + CSS.escape(String(findingId)) + '"]');
  const button = body.querySelector('.src-drift-keep[data-finding="' + CSS.escape(String(findingId)) + '"]');
  if (!form || !button) return;
  form.classList.toggle("hidden", !open);
  button.classList.toggle("hidden", open);
  button.setAttribute("aria-expanded", open ? "true" : "false");
  const note = form.querySelector("textarea");
  if (open) { note.focus(); return; }
  note.value = "";
  note.removeAttribute("aria-invalid");
  form.querySelector(".src-drift-msg").textContent = "";
  button.focus();
}

async function keepSourceDrift(findingId) {
  const found = srcDriftFind(findingId);
  if (!found) return;
  const { record, field } = found;
  const form = $("#src-drift-body").querySelector('[data-form="' + CSS.escape(String(findingId)) + '"]');
  const note = form.querySelector("textarea");
  const msg = form.querySelector(".src-drift-msg");
  const text = note.value.trim();
  if (text.length < 3) {
    msg.innerHTML = '<span class="src-fresh-warn">Say why: at least 3 characters.</span>';
    note.setAttribute("aria-invalid", "true");
    note.focus();
    return;
  }
  const buttons = [...form.querySelectorAll("button")];
  buttons.forEach((b) => { b.disabled = true; });
  msg.textContent = "Saving…";
  const name = field.kind === "missing" ? "the row" : field.sheet_column;
  try {
    const res = await adminApi("/source-records/sheet-drift/" + encodeURIComponent(findingId) + "/keep", "POST",
                               { note: text, sheet_value: field.value_in_sheet });
    srcDriftReplace(record.record_id, res.record);
    const undo = $("#src-drift-body").querySelector('.src-drift-undo[data-finding="' + CSS.escape(String(findingId)) + '"]');
    (undo || $("#src-drift-title")).focus();
    srcDriftAnnounce("Kept FLoRA's value for " + name + " in " + (record.display_id || "this row") + ".");
    fetchSourceDriftCount();
  } catch (err) {
    buttons.forEach((b) => { b.disabled = false; });
    msg.innerHTML = '<span class="src-fresh-warn">' + escapeHtml(err.message) +
      (err.status === 409 ? " Reloading…" : "") + "</span>";
    srcDriftAnnounce(err.message);
    if (err.status === 409) { setTimeout(() => fetchSourceDrift(), 1500); return; }
    note.focus();
  }
}

async function undoKeepSourceDrift(button) {
  const findingId = button.dataset.finding;
  const found = srcDriftFind(findingId);
  if (!found) return;
  const { record, field } = found;
  const msg = button.parentElement.querySelector(".src-drift-msg");
  button.disabled = true;
  if (msg) msg.textContent = "Undoing…";
  const name = field.kind === "missing" ? "the row" : field.sheet_column;
  try {
    const res = await adminApi("/source-records/sheet-drift/" + encodeURIComponent(findingId) + "/keep", "DELETE");
    srcDriftReplace(record.record_id, res.record);
    const keep = $("#src-drift-body").querySelector('.src-drift-keep[data-finding="' + CSS.escape(String(findingId)) + '"]');
    (keep || $("#src-drift-title")).focus();
    srcDriftAnnounce("Undone: " + name + " in " + (record.display_id || "this row") + " needs a decision again.");
    fetchSourceDriftCount();
  } catch (err) {
    button.disabled = false;
    if (msg) msg.innerHTML = '<span class="src-fresh-warn">' + escapeHtml(err.message) + "</span>";
    srcDriftAnnounce(err.message);
  }
}

$("#src-drift-back").onclick = hideSourceDrift;
$("#src-drift-state").addEventListener("change", (e) => {
  _srcDrift.state = e.target.value;
  _srcDrift.page = 1;
  fetchSourceDrift();
});
$("#src-drift-source").addEventListener("change", (e) => {
  _srcDrift.source = e.target.value;
  _srcDrift.page = 1;
  fetchSourceDrift();
});
function srcDriftSearch(e) {
  _srcDrift.search = e.target.value.trim();
  _srcDrift.page = 1;
  fetchSourceDrift();
}
$("#src-drift-search").addEventListener("keydown", (e) => { if (e.key === "Enter") srcDriftSearch(e); });
// Clearing the box with its ✕ fires "search" with an empty value.
$("#src-drift-search").addEventListener("search", (e) => { if (!e.target.value) srcDriftSearch(e); });

// A file download, so it bypasses adminApi's JSON path; the filter goes with it.
$("#src-drift-csv").onclick = async () => {
  const button = $("#src-drift-csv");
  const params = { state: _srcDrift.state };
  if (_srcDrift.source) params.source = _srcDrift.source;
  if (_srcDrift.search) params.search = _srcDrift.search;
  button.disabled = true;
  try {
    const res = await fetch("/api/admin/source-records/sheet-drift/export.csv?" + new URLSearchParams(params));
    if (!res.ok) throw new Error("HTTP " + res.status);
    const name = ((res.headers.get("Content-Disposition") || "").match(/filename="([^"]+)"/) || [])[1] ||
      "sheet_edits.csv";
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
    srcDriftAnnounce("Downloaded " + name + ".");
  } catch (e) {
    await showAlert("Could not download the CSV: " + e.message);
  } finally {
    button.disabled = false;
  }
};

$("#src-drift-body").addEventListener("click", (e) => {
  const more = e.target.closest(".src-drift-more");
  if (more) {
    const box = more.closest(".src-drift-val");
    const open = more.getAttribute("aria-expanded") !== "true";
    box.querySelector(".src-drift-short").classList.toggle("hidden", open);
    box.querySelector(".src-drift-full").classList.toggle("hidden", !open);
    more.setAttribute("aria-expanded", open ? "true" : "false");
    more.textContent = open ? "Show less" : "Show all";
    return;
  }
  if (e.target.closest("#src-drift-retry")) { fetchSourceDrift(); return; }
  const use = e.target.closest(".src-drift-use");
  if (use) { srcDriftUse(use); return; }
  const keep = e.target.closest(".src-drift-keep");
  if (keep) { srcDriftForm(keep.dataset.finding, true); return; }
  const save = e.target.closest(".src-drift-keep-save");
  if (save) { keepSourceDrift(save.dataset.finding); return; }
  const cancel = e.target.closest(".src-drift-keep-cancel");
  if (cancel) { srcDriftForm(cancel.dataset.finding, false); return; }
  const undo = e.target.closest(".src-drift-undo");
  if (undo) { undoKeepSourceDrift(undo); return; }
  const flora = e.target.closest(".src-drift-open-flora");
  if (flora) {
    _srcDrift.opener = { selector: '.src-drift-open-flora[data-flora-id="' + CSS.escape(flora.dataset.floraId) + '"]',
                         record: flora.dataset.record };
    openFloraRecord(flora.dataset.floraId);
    return;
  }
  const source = e.target.closest(".src-drift-open-source");
  if (source) { openSourceRecord(source.dataset.id); return; }
  if (e.target.closest(".src-drift-dups")) { srcSelectChip("flagged"); showSourceDuplicates(); }
});

// Escape closes the keep form it is typed in, as Cancel does.
$("#src-drift-body").addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  const form = e.target.closest(".src-drift-keep-form");
  if (!form) return;
  e.preventDefault();
  e.stopPropagation();
  srcDriftForm(form.dataset.form, false);
});
