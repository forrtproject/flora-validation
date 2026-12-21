/**
 * Lock.gs: locks the entry-sheet rows that the FLoRA import has taken.
 *
 * The import (sync_sources.py, 03:00 UTC) takes a row once its status is one of
 * LOCK_ACCEPTED and its id is a UUID no other such row shares, and never reads
 * that row again. An edit made in
 * the sheet after that is not applied (Source Records > Sheet edits lists it). So
 * every night, after the import, this file locks exactly those rows. Only the
 * person who installed it, LOCK_EDITORS and the spreadsheet owner can still edit
 * them; everyone else gets Google's "protected cell" message. Fixes to a locked
 * row go through the FLoRA tab on the website.
 *
 * - Rows still in progress, rows marked "validated - discarded" and empty rows stay
 *   open. The notes columns (LOCK_OPEN_COLUMNS) stay open in every row.
 * - A locked row stays locked while its status is validated. If someone who can
 *   still edit it changes its status, the next run unlocks it.
 * - It touches only protections it made (description starting with LOCK_TAG).
 *
 * Install, once per spreadsheet (the main entry sheet, and "Validating FReD
 * replication success - Brinna"):
 *   1. Extensions > Apps Script. Add a script file named Lock and paste this in.
 *      It shares the project with the existing code, so nothing here may reuse
 *      one of its names (CONFIG, onOpen, onEdit, ...).
 *   2. Services (+) > Google Sheets API > Add.
 *   3. Put Lukas's Google address in LOCK_EDITORS.
 *   4. Run previewLocks. It changes nothing and logs, per tab, what it would lock.
 *   5. Run lockRowsNow, then installNightlyLock.
 * Undo: run unlockAll. It removes every lock this file made and the nightly run.
 *
 * Everything runs as the person who installs it, who must be able to edit the
 * spreadsheet. Google emails that person if a nightly run fails.
 *
 * The planning functions are pure, so tests/test_sheet_lock.cjs can run them in
 * Node. Keep it that way.
 */

// Who may still edit locked rows, besides the person running this and the
// spreadsheet owner (Google always keeps both). The address Lukas signs in to
// Google with. Fill it in inside the Apps Script editor, not in the repository.
const LOCK_EDITORS = ['PUT-LUKAS-GOOGLE-ADDRESS-HERE'];

// Columns left open in locked rows: notes that never reach FLoRA. sheet_drift.py
// ignores the same four. Compared without case or surrounding spaces.
const LOCK_OPEN_COLUMNS = ['coder', 'validator_notes', 'prep_notes', 'frq'];

// The statuses the import takes (sources.yml accepted_values), matched exactly,
// as the import matches them. "validated - discarded" is not imported, so it stays
// open.
const LOCK_ACCEPTED = ['validated - chosen', 'validated - changed', 'validated - unchanged'];

// The enabled sources in sources.yml. headerRow counts from 1, as the sheet does
// (sources.yml's header_row counts from 0). gid 984458430 exists in both
// spreadsheets, so a tab is used only if its header row holds the id and status
// columns named here, and exactly one entry matches.
const LOCK_TABS = [
  { name: 'Replications', gid: 863031634, headerRow: 1, idColumn: 'id', statusColumn: 'validation_status' },
  { name: 'Reproductions', gid: 984458430, headerRow: 1, idColumn: 'id', statusColumn: 'validation' },
  { name: 'FReD Replication Success', gid: 984458430, headerRow: 2, idColumn: 'flora_id', statusColumn: 'validation' },
  // No status column: the import takes every row with an id.
  { name: 'SCORE 2025', gid: 1421575264, headerRow: 1, idColumn: 'flora_id', statusColumn: null },
];

// sync_sources.py's UUID_RE: an id that does not match is never imported.
const LOCK_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOCK_TAG = 'FLoRA lock';
const LOCK_DESCRIPTION = LOCK_TAG + ': imported into FLoRA. Fix it in the FLoRA tab on the website.';
const LOCK_HOUR_UTC = 4; // the import starts at 03:00 UTC
// If a tab would keep fewer than this share of the rows it has locked now, it adds
// locks but removes none and says so: a renamed status or a cleared column should
// not unlock a whole tab. The import uses the same floor for row counts.
const LOCK_MIN_KEEP = 0.5;

// ── What to run ─────────────────────────────────────────────────────────────

/** Dry run: logs what lockRowsNow would lock and unlock. Changes nothing. */
function previewLocks() {
  return lockRun_(false);
}

/** Locks the imported rows and removes this file's locks that no longer apply. */
function lockRowsNow() {
  return lockRun_(true);
}

/** Runs lockRowsNow every night between 04:00 and 05:00 UTC. Safe to run again. */
function installNightlyLock() {
  lockDeleteTriggers_();
  ScriptApp.newTrigger('lockRowsNow')
    .timeBased()
    .atHour(LOCK_HOUR_UTC)
    .everyDays(1)
    .inTimezone('Etc/UTC')
    .create();
  const hh = h => String(h).padStart(2, '0') + ':00';
  console.log('lockRowsNow will run every night between ' + hh(LOCK_HOUR_UTC) + ' and ' +
              hh(LOCK_HOUR_UTC + 1) + ' UTC.');
}

/** Undo: removes the nightly run and every lock this file made in this spreadsheet. */
function unlockAll() {
  lockDeleteTriggers_();
  lockNeedSheetsApi_();
  const ssId = SpreadsheetApp.getActiveSpreadsheet().getId();
  const existing = lockExisting_(ssId);
  const requests = [];
  let cannot = 0;
  Object.keys(existing).forEach(gid => existing[gid].forEach(p => {
    if (p.canEdit) requests.push({ deleteProtectedRange: { protectedRangeId: p.id } });
    else cannot++;
  }));
  if (requests.length) Sheets.Spreadsheets.batchUpdate({ requests: requests }, ssId);
  console.log('Removed ' + requests.length + ' locks and the nightly run.' +
              (cannot ? ' ' + cannot + ' locks were made by someone else and are left: they can run unlockAll.' : ''));
}

// ── The run ─────────────────────────────────────────────────────────────────

function lockRun_(apply) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('Another lock run is in progress. Try again in a minute.');
  try {
    lockNeedSheetsApi_();
    const editors = lockEditorList_(Session.getEffectiveUser().getEmail(), LOCK_EDITORS);
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const ssId = ss.getId();
    const existing = lockExisting_(ssId);
    const adds = [];
    const removes = [];
    const lines = [apply ? 'Locking rows.' : 'Preview only: nothing is changed.'];

    ss.getSheets().forEach(sheet => {
      const gid = sheet.getSheetId();
      const candidates = LOCK_TABS.filter(t => t.gid === gid);
      if (!candidates.length) return;
      const lastRow = sheet.getLastRow();
      const lastCol = sheet.getLastColumn();
      if (!lastRow || !lastCol) {
        lines.push('"' + sheet.getName() + '" (gid ' + gid + '): empty. Not changed.');
        return;
      }
      const matches = candidates.filter(t => t.headerRow <= lastRow &&
        lockMatchHeaders_(sheet.getRange(t.headerRow, 1, 1, lastCol).getDisplayValues()[0], t));
      if (matches.length !== 1) {
        lines.push('"' + sheet.getName() + '" (gid ' + gid + '): ' +
          (matches.length ? 'its header fits more than one tab in LOCK_TABS' :
            'no id and status column where LOCK_TABS expects them') + '. Not changed.');
        return;
      }
      const tab = matches[0];
      const headers = sheet.getRange(tab.headerRow, 1, 1, lastCol).getDisplayValues()[0];
      const cols = lockMatchHeaders_(headers, tab);
      const n = lastRow - tab.headerRow;
      const column = idx => n > 0
        ? sheet.getRange(tab.headerRow + 1, idx + 1, n, 1).getDisplayValues().map(r => r[0])
        : [];
      const ids = column(cols.idIdx);
      const statuses = cols.statusIdx === null ? null : column(cols.statusIdx);

      const plan = lockPlanTab_(headers, ids, statuses, tab.headerRow + 1, gid);
      const have = existing[gid] || [];
      const rec = lockReconcile_(plan.ranges, have);
      const before = lockRowsCovered_(have);
      const guarded = rec.remove.length > 0 && plan.rowsToLock < LOCK_MIN_KEEP * before;

      rec.add.forEach(r => adds.push({ addProtectedRange: { protectedRange: {
        range: r,
        description: LOCK_DESCRIPTION,
        warningOnly: false,
        editors: { users: editors },
      } } }));
      if (!guarded) rec.remove.forEach(p => removes.push({ deleteProtectedRange: { protectedRangeId: p.id } }));

      lines.push(lockDescribe_(tab, sheet.getName(), headers, plan, rec, before, guarded));
    });

    // Every new lock first, then the removals, in one request: Google applies all
    // of it or none of it, and no row that should stay locked is ever open.
    const requests = adds.concat(removes);
    if (apply && requests.length) Sheets.Spreadsheets.batchUpdate({ requests: requests }, ssId);
    lines.push((apply ? 'Done: ' : 'Would make: ') + adds.length + ' new locks, ' +
               removes.length + ' removed. Locked rows editable by: ' + editors.join(', ') +
               ' and the spreadsheet owner.');
    console.log(lines.join('\n'));
    return lines;
  } finally {
    lock.releaseLock();
  }
}

function lockDescribe_(tab, sheetName, headers, plan, rec, before, guarded) {
  const open = headers.filter(h => LOCK_OPEN_COLUMNS.indexOf(String(h).trim().toLowerCase()) !== -1);
  const sample = rec.add.slice(0, 3).map(r => sheetName + '!' + lockA1_(r)).join(', ');
  let line = tab.name + ' ("' + sheetName + '"): ' + plan.rowsToLock + ' rows to lock, in ' +
    plan.blocks.length + ' groups of rows x ' + plan.runs.length + ' groups of columns = ' +
    plan.ranges.length + ' locks. Open columns: ' + (open.length ? open.join(', ') : 'none') +
    '. Rows locked now: ' + before + '. Add ' + rec.add.length + ', remove ' + rec.remove.length +
    ', keep ' + rec.keep + '.';
  if (plan.idProblems) line += ' Left open: ' + plan.idProblems + ' validated rows whose id is shared or not a UUID' +
    ' (the import skips them too until the id is fixed).';
  if (sample) line += ' First new: ' + sample + (rec.add.length > 3 ? ', ...' : '') + '.';
  if (rec.cannot.length) line += ' ' + rec.cannot.length + ' old locks were made by someone else: left as they are.';
  if (guarded) line += ' WARNING: this would unlock more than half the rows locked now, so nothing is removed.' +
    ' Check the status column, then run unlockAll and lockRowsNow if the change is right.';
  return line;
}

// ── Google calls ────────────────────────────────────────────────────────────

function lockNeedSheetsApi_() {
  if (typeof Sheets === 'undefined') {
    throw new Error('Turn on the Google Sheets API service first: Services (+) > Google Sheets API > Add.');
  }
}

/** This file's locks per gid: [{id, key, range, canEdit}]. */
function lockExisting_(ssId) {
  const meta = Sheets.Spreadsheets.get(ssId, {
    fields: 'sheets(properties(sheetId),protectedRanges(protectedRangeId,description,range,requestingUserCanEdit))',
  });
  return lockOwnProtections_(meta);
}

function lockDeleteTriggers_() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'lockRowsNow')
    .forEach(t => ScriptApp.deleteTrigger(t));
}

// ── Pure planning (tested in tests/test_sheet_lock.cjs) ─────────────────────

/**
 * Column indexes (from 0) of the tab's id and status columns, or null if missing.
 * Exact names, as the import's gate 4 wants them: a header it would refuse (say
 * "ID " or "Validation") fails the whole sheet's import, so nothing is locked.
 */
function lockMatchHeaders_(headers, tab) {
  const names = headers.map(h => String(h));
  const idIdx = names.indexOf(tab.idColumn);
  if (idIdx === -1) return null;
  if (tab.statusColumn === null) return { idIdx: idIdx, statusIdx: null };
  const statusIdx = names.indexOf(tab.statusColumn);
  if (statusIdx === -1) return null;
  return { idIdx: idIdx, statusIdx: statusIdx };
}

/**
 * Which cells to lock. ids and statuses are the display values of the data rows,
 * starting at sheet row firstDataRow; statuses is null for a tab without one.
 * Returns the ranges as Sheets API GridRanges (from 0, end exclusive).
 */
function lockPlanTab_(headers, ids, statuses, firstDataRow, sheetId) {
  const accepted = {};
  LOCK_ACCEPTED.forEach(s => { accepted[s] = true; });
  // The import's rule (sync_sources.py): an accepted row is taken only if its id
  // is a UUID that no other accepted row shares. A row it skips stays open, so the
  // id can still be fixed in the sheet.
  const isAccepted = ids.map((id, i) => statuses === null || accepted[String(statuses[i])] === true);
  const uses = {};
  ids.forEach((id, i) => {
    const k = String(id).trim();
    if (isAccepted[i] && k) uses[k] = (uses[k] || 0) + 1;
  });
  const blocks = []; // [first, last] sheet rows, inclusive
  let rowsToLock = 0;
  let idProblems = 0;
  ids.forEach((id, i) => {
    const k = String(id).trim();
    if (!isAccepted[i] || !k) return;
    if (uses[k] !== 1 || !LOCK_UUID.test(k)) {
      idProblems++;
      return;
    }
    rowsToLock++;
    const row = firstDataRow + i;
    const last = blocks[blocks.length - 1];
    if (last && last[1] === row - 1) last[1] = row;
    else blocks.push([row, row]);
  });
  const runs = []; // [first, last] sheet columns, inclusive
  headers.forEach((h, j) => {
    if (LOCK_OPEN_COLUMNS.indexOf(String(h).trim().toLowerCase()) !== -1) return;
    const col = j + 1;
    const last = runs[runs.length - 1];
    if (last && last[1] === col - 1) last[1] = col;
    else runs.push([col, col]);
  });
  const ranges = [];
  blocks.forEach(b => runs.forEach(c => ranges.push({
    sheetId: sheetId,
    startRowIndex: b[0] - 1, endRowIndex: b[1],
    startColumnIndex: c[0] - 1, endColumnIndex: c[1],
  })));
  return { rowsToLock: rowsToLock, idProblems: idProblems, blocks: blocks, runs: runs, ranges: ranges };
}

/**
 * The API leaves out fields that are 0 (column A, the first row, gid 0), and the
 * end of an unbounded range. The key spells both out, so a range compares equal
 * to the one planned.
 */
function lockKey_(range) {
  const end = v => (v === undefined || v === null ? 'open' : String(v));
  return [range.startRowIndex || 0, end(range.endRowIndex),
          range.startColumnIndex || 0, end(range.endColumnIndex)].join(':');
}

/** From a Spreadsheets.get answer: this file's protections per gid. */
function lockOwnProtections_(meta) {
  const bySheet = {};
  ((meta && meta.sheets) || []).forEach(s => {
    const gid = (s.properties && s.properties.sheetId) || 0;
    bySheet[gid] = (s.protectedRanges || [])
      .filter(p => String(p.description || '').indexOf(LOCK_TAG) === 0)
      .map(p => ({
        id: p.protectedRangeId,
        key: lockKey_(p.range || {}),
        range: p.range || {},
        // A false boolean is left out of the answer, so only true counts.
        canEdit: p.requestingUserCanEdit === true,
      }));
  });
  return bySheet;
}

/**
 * Planned ranges against this file's existing locks on one tab. A lock whose
 * range is no longer planned (rows unlocked, groups merged, rows inserted) is
 * removed; a second lock on the same range too.
 */
function lockReconcile_(desired, existing) {
  const seen = {};
  const duplicates = [];
  existing.forEach(p => {
    if (seen[p.key]) duplicates.push(p);
    else seen[p.key] = p;
  });
  const want = {};
  desired.forEach(r => { want[lockKey_(r)] = true; });
  const add = desired.filter(r => !seen[lockKey_(r)]);
  const stale = existing.filter(p => !want[p.key] && seen[p.key] === p).concat(duplicates);
  return {
    add: add,
    remove: stale.filter(p => p.canEdit),
    cannot: stale.filter(p => !p.canEdit),
    keep: desired.length - add.length,
  };
}

/** How many sheet rows the existing locks cover. */
function lockRowsCovered_(existing) {
  const rows = {};
  existing.forEach(p => {
    const s = p.range.startRowIndex || 0;
    const e = p.range.endRowIndex;
    if (e === undefined || e === null) return;
    for (let r = s; r < e; r++) rows[r] = true;
  });
  return Object.keys(rows).length;
}

/** Lowercased, without repeats; refuses an unfilled or malformed address. */
function lockEditorList_(me, editors) {
  if (!me) {
    throw new Error('Could not read your Google address. Run this from the Apps Script editor, signed in. ' +
      'If the project settings show appsscript.json with an oauthScopes list, add ' +
      '"https://www.googleapis.com/auth/userinfo.email" to it.');
  }
  const list = [me].concat(editors).map(e => String(e).trim().toLowerCase());
  list.forEach(e => {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) {
      throw new Error('LOCK_EDITORS holds "' + e + '": put a Google address there first.');
    }
  });
  return list.filter((e, i) => list.indexOf(e) === i);
}

function lockA1_(r) {
  const letter = n => {
    let s = '';
    for (n = n + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s;
    return s;
  };
  return letter(r.startColumnIndex) + (r.startRowIndex + 1) + ':' +
         letter(r.endColumnIndex - 1) + r.endRowIndex;
}
