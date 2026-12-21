/* Run with: node tests/test_sheet_lock.cjs
 * apps_script/Lock.gs, the Apps Script that locks imported rows in the entry
 * sheets: which rows and columns it locks (the import's rule: a validated status
 * and an id; notes columns open), how it tells the two gid-984458430 tabs apart,
 * how it reconciles with the locks it made before, the guard against unlocking a
 * whole tab, and the requests it sends. Google's services are mocked; nothing
 * leaves this process.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SRC = fs.readFileSync(path.join(__dirname, "..", "apps_script", "Lock.gs"), "utf8");
const PLACEHOLDER = "'PUT-LUKAS-GOOGLE-ADDRESS-HERE'";
assert.ok(SRC.includes(PLACEHOLDER), "the repository copy keeps the placeholder, not a real address");

const ME = "installer@example.org";
const EDITOR = "editor@example.org";
// A row id as the sheets' onEdit writes it (Utilities.getUuid()).
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

// One sandbox per test: the file's top-level consts are lexical, so each test
// loads it fresh with its own mocks.
function load({ sheets = [], protections = {}, email = ME, filled = true } = {}) {
  const calls = { batch: [], triggersDeleted: [], triggerChain: [] };
  const triggers = [{ getHandlerFunction: () => "lockRowsNow" }, { getHandlerFunction: () => "onOpen" }];
  const logs = [];
  const sandbox = {
    console: { log: (s) => logs.push(String(s)) },
    Session: { getEffectiveUser: () => ({ getEmail: () => email }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({ getId: () => "SSID", getSheets: () => sheets.map(mockSheet) }),
    },
    Sheets: {
      Spreadsheets: {
        get: (id, opts) => {
          assert.equal(id, "SSID");
          assert.match(opts.fields, /requestingUserCanEdit/);
          return { sheets: Object.keys(protections).map(gid => ({
            properties: Number(gid) === 0 ? {} : { sheetId: Number(gid) },
            protectedRanges: protections[gid],
          })) };
        },
        batchUpdate: (body, id) => { assert.equal(id, "SSID"); calls.batch.push(body.requests); },
      },
    },
    ScriptApp: {
      getProjectTriggers: () => triggers,
      deleteTrigger: (t) => calls.triggersDeleted.push(t.getHandlerFunction()),
      newTrigger: (fn) => {
        calls.triggerChain.push(["newTrigger", fn]);
        const b = {};
        for (const m of ["timeBased", "atHour", "everyDays", "inTimezone"]) {
          b[m] = (...a) => { calls.triggerChain.push([m, ...a]); return b; };
        }
        b.create = () => { calls.triggerChain.push(["create"]); };
        return b;
      },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(filled ? SRC.replace(PLACEHOLDER, `'${EDITOR}'`) : SRC, sandbox);
  return { g: sandbox, calls, logs };
}

// grid[0] is sheet row 1. Reads past the grid's width come back as "".
function mockSheet({ gid, name, grid }) {
  const width = Math.max(...grid.map(r => r.length));
  return {
    getSheetId: () => gid,
    getName: () => name,
    getLastRow: () => grid.length,
    getLastColumn: () => (grid.length ? width : 0),
    getRange: (row, col, nr, nc) => ({
      getDisplayValues: () => {
        assert.ok(row >= 1 && col >= 1 && nr >= 1 && nc >= 1, `bad range ${row},${col},${nr},${nc}`);
        const out = [];
        for (let r = row; r < row + nr; r++) {
          const line = [];
          for (let c = col; c < col + nc; c++) line.push(((grid[r - 1] || [])[c - 1]) ?? "");
          out.push(line);
        }
        return out;
      },
    }),
  };
}

const plain = (x) => JSON.parse(JSON.stringify(x));
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// ── Pure planning ───────────────────────────────────────────────────────────

test("plan: the import's rule, exactly, and notes columns left open", () => {
  const { g } = load();
  const headers = ["id", "ref_o", "prep_notes", "outcome", " Coder ", "validation_status"];
  const ids = [U(1), U(2), U(3), U(4), U(5), "", U(7), U(8), "  ", U(20), U(20), "abc", U(3)];
  const statuses = [
    "validated - chosen",      // row 2: lock
    "validated - changed",     // row 3: lock
    "awaiting validation",     // row 4
    "validated - discarded",   // row 5: not imported
    "",                        // row 6
    "validated - unchanged",   // row 7: no id
    "validated - chosen ",     // row 8: the import matches exactly
    "validated - unchanged",   // row 9: lock
    "validated - chosen",      // row 10: id is spaces only
    "validated - chosen",      // row 11: id shared with row 12, so the import skips both
    "validated - changed",     // row 12
    "validated - chosen",      // row 13: id is not a UUID
    "validated - chosen",      // row 14: lock; its id is shared only with row 4, not validated
  ];
  const plan = plain(g.lockPlanTab_(headers, ids, statuses, 2, 77));
  assert.equal(plan.rowsToLock, 4);
  assert.equal(plan.idProblems, 3);
  assert.deepEqual(plan.blocks, [[2, 3], [9, 9], [14, 14]]);
  assert.deepEqual(plan.runs, [[1, 2], [4, 4], [6, 6]]);
  assert.equal(plan.ranges.length, 9);
  assert.deepEqual(plan.ranges[0], { sheetId: 77, startRowIndex: 1, endRowIndex: 3, startColumnIndex: 0, endColumnIndex: 2 });
  assert.deepEqual(plan.ranges[5], { sheetId: 77, startRowIndex: 8, endRowIndex: 9, startColumnIndex: 5, endColumnIndex: 6 });
  assert.deepEqual(plan.ranges[8], { sheetId: 77, startRowIndex: 13, endRowIndex: 14, startColumnIndex: 5, endColumnIndex: 6 });
  assert.equal(g.lockA1_(plan.ranges[0]), "A2:B3");
  assert.equal(g.lockA1_({ startRowIndex: 0, endRowIndex: 1, startColumnIndex: 25, endColumnIndex: 28 }), "Z1:AB1");
});

test("plan: a tab without a status column locks every row with an id", () => {
  const { g } = load();
  const plan = plain(g.lockPlanTab_(["flora_id", "doi_o"], [U(1), "", U(2), U(3)], null, 2, 5));
  assert.equal(plan.rowsToLock, 3);
  assert.deepEqual(plan.blocks, [[2, 2], [4, 5]]);
  assert.deepEqual(plan.runs, [[1, 2]]);
});

test("headers: the two gid-984458430 tabs are told apart", () => {
  const { g } = load();
  const repro = { idColumn: "id", statusColumn: "validation" };
  const fred = { idColumn: "flora_id", statusColumn: "validation" };
  const score = { idColumn: "flora_id", statusColumn: null };
  assert.deepEqual(plain(g.lockMatchHeaders_(["id", "ref_o", "validation"], repro)), { idIdx: 0, statusIdx: 2 });
  // Exact names, as the import's gate 4: it fails a sheet whose header differs.
  assert.equal(g.lockMatchHeaders_(["id", "ref_o", "Validation"], repro), null);
  assert.equal(g.lockMatchHeaders_(["ID ", "ref_o", "validation"], repro), null);
  assert.equal(g.lockMatchHeaders_(["id", "ref_o", "validation"], fred), null);
  // FReD's own `id` column holds a DOI pair; its row id is flora_id.
  assert.deepEqual(plain(g.lockMatchHeaders_(["flora_id", "fred_id", "id", "validation"], fred)), { idIdx: 0, statusIdx: 3 });
  assert.equal(g.lockMatchHeaders_(["should include success criterion", "", ""], repro), null);
  assert.deepEqual(plain(g.lockMatchHeaders_(["flora_id", "doi_o"], score)), { idIdx: 0, statusIdx: null });
});

test("key: the API's left-out zeros compare equal to the planned range", () => {
  const { g } = load();
  assert.equal(g.lockKey_({ endRowIndex: 5, endColumnIndex: 3 }),
               g.lockKey_({ sheetId: 9, startRowIndex: 0, endRowIndex: 5, startColumnIndex: 0, endColumnIndex: 3 }));
  assert.notEqual(g.lockKey_({ startRowIndex: 1 }), g.lockKey_({ startRowIndex: 1, endRowIndex: 2 }));
});

test("protections: only this file's, gid 0 kept, canEdit only when true", () => {
  const { g } = load();
  const own = plain(g.lockOwnProtections_({ sheets: [
    { properties: {}, protectedRanges: [
      { protectedRangeId: 1, description: "FLoRA lock: x", range: { endRowIndex: 3, endColumnIndex: 2 }, requestingUserCanEdit: true },
      { protectedRangeId: 2, description: "Lukas's header lock", range: { endRowIndex: 1 } },
      { protectedRangeId: 3, description: "FLoRA lock: y", range: { startRowIndex: 4, endRowIndex: 6 } },
    ] },
    { properties: { sheetId: 42 } },
  ] }));
  assert.deepEqual(Object.keys(own).sort(), ["0", "42"]);
  assert.deepEqual(own[0].map(p => [p.id, p.canEdit]), [[1, true], [3, false]]);
  assert.deepEqual(own[42], []);
});

test("reconcile: keep, add, remove stale and duplicates, leave others' locks", () => {
  const { g } = load();
  const r = (s, e) => ({ sheetId: 1, startRowIndex: s, endRowIndex: e, startColumnIndex: 0, endColumnIndex: 4 });
  const p = (id, s, e, canEdit = true) => ({ id, key: g.lockKey_(r(s, e)), range: r(s, e), canEdit });
  const rec = g.lockReconcile_([r(1, 3), r(5, 9)], [p(10, 1, 3), p(11, 1, 3), p(12, 5, 6), p(13, 6, 9, false)]);
  assert.deepEqual(plain(rec.add), [r(5, 9)]);
  assert.deepEqual(plain(rec.remove.map(x => x.id)).sort(), [11, 12]);
  assert.deepEqual(plain(rec.cannot.map(x => x.id)), [13]);
  assert.equal(rec.keep, 1);
  assert.equal(g.lockRowsCovered_([p(1, 1, 3), p(2, 2, 5), { range: { startRowIndex: 8 } }]), 4);
});

test("editors: placeholder and missing address refused; installer first, no repeats", () => {
  const { g } = load();
  assert.throws(() => g.lockEditorList_(ME, ["PUT-LUKAS-GOOGLE-ADDRESS-HERE"]), /put a Google address there/);
  assert.throws(() => g.lockEditorList_("", [EDITOR]), /Could not read your Google address/);
  assert.deepEqual(plain(g.lockEditorList_(ME, [" Editor@Example.org ", ME.toUpperCase()])), [ME, EDITOR]);
});

// ── Runs against mocked Google services ─────────────────────────────────────

const REPL_HEAD = ["id", "ref_o", "prep_notes", "Coder", "validation_status", "validator_notes"];
const replications = (rows) => ({ gid: 863031634, name: "Replications", grid: [REPL_HEAD, ...rows] });

test("preview changes nothing; apply sends adds before removes in one request", () => {
  const sheets = [
    replications([
      [U(1), "x", "n", "c", "validated - chosen", "v"],
      [U(2), "x", "", "", "validated - changed", ""],
      [U(3), "x", "", "", "awaiting validation", ""],
    ]),
    { gid: 984458430, name: "Reproductions", grid: [["id", "ref_o", "validation"], [U(4), "x", "validated - unchanged"]] },
    { gid: 1, name: "Notes", grid: [["anything"]] },
  ];
  const protections = {
    863031634: [
      // Stale: rows 2-4, from before row 4 went back to awaiting validation.
      { protectedRangeId: 501, description: "FLoRA lock: old", range: { sheetId: 863031634, startRowIndex: 1, endRowIndex: 4, endColumnIndex: 2 }, requestingUserCanEdit: true },
      { protectedRangeId: 502, description: "Header row", range: { sheetId: 863031634, endRowIndex: 1 } },
    ],
  };
  const preview = load({ sheets, protections });
  const lines = preview.g.previewLocks();
  assert.equal(preview.calls.batch.length, 0);
  assert.match(lines[0], /Preview only/);
  assert.match(lines.join("\n"), /Replications \("Replications"\): 2 rows to lock, in 1 groups of rows x 2 groups of columns = 2 locks\. Open columns: prep_notes, Coder, validator_notes\./);
  assert.match(lines.join("\n"), /Reproductions \("Reproductions"\): 1 rows to lock/);
  assert.ok(!lines.join("\n").includes("Notes"), "a tab the import does not read is not mentioned");

  const run = load({ sheets, protections });
  run.g.lockRowsNow();
  assert.equal(run.calls.batch.length, 1);
  const reqs = plain(run.calls.batch[0]);
  const adds = reqs.filter(q => q.addProtectedRange);
  const dels = reqs.filter(q => q.deleteProtectedRange);
  assert.equal(adds.length, 3);
  assert.deepEqual(dels, [{ deleteProtectedRange: { protectedRangeId: 501 } }]);
  assert.ok(reqs.findIndex(q => q.deleteProtectedRange) > reqs.findLastIndex(q => q.addProtectedRange), "adds come first");
  const pr = adds[0].addProtectedRange.protectedRange;
  assert.equal(pr.warningOnly, false);
  assert.deepEqual(pr.editors, { users: [ME, EDITOR] });
  assert.match(pr.description, /^FLoRA lock: /);
  assert.deepEqual(adds.map(q => q.addProtectedRange.protectedRange.range), [
    { sheetId: 863031634, startRowIndex: 1, endRowIndex: 3, startColumnIndex: 0, endColumnIndex: 2 }, // A2:B3
    { sheetId: 863031634, startRowIndex: 1, endRowIndex: 3, startColumnIndex: 4, endColumnIndex: 5 }, // E2:E3
    { sheetId: 984458430, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 0, endColumnIndex: 3 }, // A2:C2
  ]);
});

test("a second run with nothing changed sends nothing", () => {
  const sheets = [replications([[U(1), "x", "", "", "validated - chosen", ""]])];
  const protections = { 863031634: [
    { protectedRangeId: 1, description: "FLoRA lock: x", range: { sheetId: 863031634, startRowIndex: 1, endRowIndex: 2, endColumnIndex: 2 }, requestingUserCanEdit: true },
    { protectedRangeId: 2, description: "FLoRA lock: x", range: { sheetId: 863031634, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 4, endColumnIndex: 5 }, requestingUserCanEdit: true },
  ] };
  const run = load({ sheets, protections });
  const lines = run.g.lockRowsNow();
  assert.equal(run.calls.batch.length, 0);
  assert.match(lines.join("\n"), /Add 0, remove 0, keep 2\./);
});

test("rows the import skips for their id stay open, and the run says so", () => {
  const sheets = [replications([
    [U(1), "x", "", "", "validated - chosen", ""],
    [U(1), "x", "", "", "validated - changed", ""], // pasted copy: the import skips both
    ["typed-by-hand", "x", "", "", "validated - chosen", ""],
  ])];
  const run = load({ sheets });
  const out = run.g.lockRowsNow().join("\n");
  assert.equal(run.calls.batch.length, 0);
  assert.match(out, /0 rows to lock/);
  assert.match(out, /Left open: 3 validated rows whose id is shared or not a UUID/);
});

test("the FReD spreadsheet: banner row, flora_id, and SCORE without a status", () => {
  const sheets = [
    { gid: 984458430, name: "FReD", grid: [
      ["should include success criterion"],
      ["flora_id", "fred_id", "id", "Coder", "validation", "validator_notes", "frq"],
      [U(1), "f", "doi+doi", "c", "validated - chosen", "", ""],
      ["", "f", "doi+doi", "", "validated - chosen", "", ""],
    ] },
    { gid: 1421575264, name: "SCORE 2025", grid: [["flora_id", "doi_o"], [U(2), "d"], [U(3), "d"]] },
    // The backup tab is disabled in sources.yml: never locked.
    { gid: 513210700, name: "Backup", grid: [["x"], ["flora_id", "validation"], [U(4), "validated - chosen"]] },
  ];
  const run = load({ sheets });
  run.g.lockRowsNow();
  const ranges = plain(run.calls.batch[0]).map(q => q.addProtectedRange.protectedRange.range);
  assert.deepEqual(ranges, [
    { sheetId: 984458430, startRowIndex: 2, endRowIndex: 3, startColumnIndex: 0, endColumnIndex: 3 },  // A3:C3
    { sheetId: 984458430, startRowIndex: 2, endRowIndex: 3, startColumnIndex: 4, endColumnIndex: 5 },  // E3:E3
    { sheetId: 1421575264, startRowIndex: 1, endRowIndex: 3, startColumnIndex: 0, endColumnIndex: 2 }, // A2:B3
  ]);
});

test("a tab whose header fits two entries, or none, is left alone", () => {
  const sheets = [
    { gid: 984458430, name: "Odd", grid: [["id", "validation"], ["flora_id", "validation"], [U(1), "validated - chosen"]] },
    { gid: 863031634, name: "Renamed", grid: [["id", "status"], ["a", "validated - chosen"]] },
  ];
  const run = load({ sheets });
  const out = run.g.lockRowsNow().join("\n");
  assert.equal(run.calls.batch.length, 0);
  assert.match(out, /"Odd" \(gid 984458430\): its header fits more than one tab/);
  assert.match(out, /"Renamed" \(gid 863031634\): no id and status column/);
});

test("guard: a run that would unlock most locked rows adds but removes nothing", () => {
  const rows = Array.from({ length: 10 }, (_, i) => [U(i), "x", "", "", i < 2 ? "validated - chosen" : "validated – chosen", ""]);
  const protections = { 863031634: [
    { protectedRangeId: 9, description: "FLoRA lock: x", range: { sheetId: 863031634, startRowIndex: 1, endRowIndex: 11, endColumnIndex: 2 }, requestingUserCanEdit: true },
  ] };
  const run = load({ sheets: [replications(rows)], protections });
  const out = run.g.lockRowsNow().join("\n");
  const reqs = plain(run.calls.batch[0]);
  assert.ok(reqs.every(q => q.addProtectedRange), "no removal");
  assert.equal(reqs.length, 2);
  assert.match(out, /Rows locked now: 10\./);
  assert.match(out, /WARNING: this would unlock more than half/);
});

test("the placeholder stops a run before anything is read or sent", () => {
  const run = load({ sheets: [replications([[U(1), "x", "", "", "validated - chosen", ""]])], filled: false });
  assert.throws(() => run.g.lockRowsNow(), /put a Google address there/);
  assert.equal(run.calls.batch.length, 0);
});

test("installNightlyLock replaces its own trigger, 04:00 UTC daily", () => {
  const run = load();
  run.g.installNightlyLock();
  assert.deepEqual(run.calls.triggersDeleted, ["lockRowsNow"]);
  assert.deepEqual(run.calls.triggerChain, [
    ["newTrigger", "lockRowsNow"], ["timeBased"], ["atHour", 4], ["everyDays", 1], ["inTimezone", "Etc/UTC"], ["create"],
  ]);
  assert.match(run.logs.join("\n"), /between 04:00 and 05:00 UTC/);
});

test("unlockAll removes the trigger and only this file's locks it can edit", () => {
  const protections = {
    863031634: [
      { protectedRangeId: 1, description: "FLoRA lock: x", range: { endRowIndex: 2 }, requestingUserCanEdit: true },
      { protectedRangeId: 2, description: "Header row", range: { endRowIndex: 1 }, requestingUserCanEdit: true },
      { protectedRangeId: 3, description: "FLoRA lock: y", range: { endRowIndex: 3 } },
    ],
    0: [{ protectedRangeId: 4, description: "FLoRA lock: z", range: { endRowIndex: 2 }, requestingUserCanEdit: true }],
  };
  const run = load({ protections });
  run.g.unlockAll();
  assert.deepEqual(run.calls.triggersDeleted, ["lockRowsNow"]);
  assert.deepEqual(plain(run.calls.batch[0]).map(q => q.deleteProtectedRange.protectedRangeId).sort(), [1, 4]);
  assert.match(run.logs.join("\n"), /Removed 2 locks and the nightly run\. 1 locks were made by someone else/);
});

let failed = 0;
for (const [name, fn] of tests) {
  try { fn(); console.log(`ok   ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n${e.stack}`); }
}
console.log(failed ? `${failed} of ${tests.length} failed` : `all ${tests.length} passed`);
process.exit(failed ? 1 : 0);
