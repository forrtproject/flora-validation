# Changing or removing a FLoRA record

This guide is for FLoRA admins. It shows how to correct a record (a wrong outcome,
DOI, year, quote…) or take one out of FLoRA. There are two ways, and both save the
same change under your name:

- **[On the website](#on-the-website)**: nothing to install. Start here if unsure.
- **[With a coding agent](#with-a-coding-agent)** (Claude Code, Codex, …): needs
  Python and a small file with your sign-in, set up once. Handy for many changes.

Changed or discarded a row in the entry sheet, and FLoRA did not follow? See
[why editing the entry sheet does not change FLoRA](#why-editing-the-entry-sheet-does-not-change-flora).

The main example is a real request: the replication with DOI `10.1037/a0036079` was
coded **mixed** and should be **failed**.

## Before you start

**You need an admin account** on the validation website. If you don't have one, ask
an admin to invite you (Admins tab → Send invitation).

**Don't look for the record in the entry sheet.** FLoRA combines several sources: the
entry sheets, the imported COS/FRED dataset, studies validated on the website, and
records added by hand. The example comes from the COS/FRED dataset, so no entry sheet
has it. The website's **FLoRA tab** lists every record, whatever its source, and that
is where you fix it.

**Don't edit the entry sheets to fix FLoRA.** Once a row is in FLoRA, changing it in
the sheet does nothing ([why](#why-editing-the-entry-sheet-does-not-change-flora)). A
correction made in the FLoRA tab is kept through every rebuild of FLoRA.

**Have your evidence ready.** Every change gets a short note saying why: the page of
the paper, or the DOI's landing page, so that others can check it.

**Avoid 02:00–05:00 UTC** (03:00–06:00 in Berlin in winter, 04:00–07:00 in summer).
FLoRA is rebuilt every night in that window, and a change saved while it runs can be
published only half done. The script refuses changes then; the website does not stop
you, so watch the clock.

## On the website

### Correct a field

1. Go to <https://validation.forrt.org/?admin=1> and sign in with your admin
   username and password.
2. Click the **FLoRA** tab.
3. Paste the DOI into the search box (*Search record ID, DOI or reference…*). The
   DOI of the replication or of the original both work, and so do a record's IDs.
4. Check that the row is the right pair: its original, its replication and its
   current outcome. If several rows appear, pick the one with the right original.
   Click **Open**.
5. The record opens. Its title is its FLoRA ID (`FRED-000344` in the example), and
   the line below gives its ID in the published `flora.csv` (`CSV ID FLORA-001951`).
   Both name the same record.
6. Find the field. Fields are grouped under **Original**, **Replication** and
   **Outcome**. For the example: under **Outcome**, pick `failed` in the `outcome`
   list instead of `mixed`. Nothing is saved yet.
7. A box appears under the field, *Note on this change (optional)*. The website lets
   you leave it empty, but please always write the reason there. For the example:
   *None of the nine studies finds a significant focal correlation (quotes pp.
   11-26); the abstract reports no evidence across the pooled samples.*
8. Scroll to the bottom and click **Save corrections**. A message starting with
   *Saved* appears.
9. Check it: the field now has a **corrected** badge and *Corrected by* your username.
   Open **Changes** near the bottom to see your change and its note.

If the message says *The stored dataset is updated*, the public data shows the change
now. If it says *It reaches the stored dataset at the next pipeline run*, it shows
after the next rebuild (every night, or sooner if an admin starts one).

**Can't find the record?** Try the other DOI (original or replication) or a few words
of the title. If it was taken out of FLoRA, it is under the **Excluded** filter.

### Undo a correction

- **One field:** open the record and click **Revert to derived value** under the
  field, then **Save corrections**. The *derived value* is what the sources say,
  before anyone corrected it.
- **Several fields, or an older state:** open **Changes** and click **Restore this
  version** on the row to go back to, or **Restore original** to remove every
  correction.

An undo is logged like any other change, so nothing is lost.

## With a coding agent

A coding agent can make the change for you with a script,
[`scripts/flora_admin.py`](../scripts/flora_admin.py). The script signs in to the
website **as you** and makes the same change the buttons make, with the same checks
and the same change log.

It works in two steps:

- First a **dry run**: a preview that shows exactly what would change, and saves
  nothing. It ends with a **plan code**, a short code for exactly that change.
- Then, only after you say yes, the agent runs the same command with that plan code
  to save it. If anything shown in the preview changed in the meantime, the code no
  longer fits and nothing is saved.

### Set up (once)

1. **Python 3.9 or newer.** To check, open a terminal (Windows: Start menu, type
   *PowerShell*; Mac: the *Terminal* app) and type `python --version` (on a Mac,
   `python3 --version`). If it is missing or older, install it from
   <https://www.python.org/downloads/>.
2. **The script.** If you have this repository, it is at `scripts/flora_admin.py`.
   Otherwise open the
   [script on GitHub](https://github.com/forrtproject/flora-validation/blob/main/scripts/flora_admin.py),
   click **Download raw file**, and keep it in a folder of your choice. It works on its
   own.
3. **A file with your sign-in.** Write it yourself in a text editor (Notepad,
   TextEdit in plain-text mode) and save it as `flora-admin.env`:

   ```
   FLORA_ADMIN_HANDLE=your-admin-username
   FLORA_ADMIN_PASSWORD='your-password'
   ```

   Keep the quotes around the password; if the password itself contains a `'`, use
   `"` around it instead. Save the file in your home folder, **not** in a git
   repository and **not** in a folder that syncs (OneDrive, Dropbox, Google Drive).

Never paste your password into the chat with the agent, and never ask the agent to
open or show this file. The script reads it and never prints it.

### Ask for the change

Tell the agent what is wrong, what it should be, and why. Replace the path with
where your file is:

> Use scripts/flora_admin.py with my sign-in file C:\Users\me\flora-admin.env.
> The FLoRA record with replication DOI 10.1037/a0036079 is coded mixed but should be
> failed. Evidence: none of the nine studies finds a significant focal correlation
> (quotes pp. 11-26); the abstract reports no evidence across the pooled samples.
> Show me the dry run and wait for my yes before you apply anything. Don't open my
> sign-in file, and if the sign-in fails, stop and tell me.

If the agent works in this repository, it already knows the steps from
[AGENTS.md](../AGENTS.md). Elsewhere, give it the link to the script: the help at
the top of the script explains every command.

### What happens

1. **The agent finds the record and checks it is the right one.** It runs, for
   example:

   ```
   python scripts/flora_admin.py --env C:\Users\me\flora-admin.env find 10.1037/a0036079
   python scripts/flora_admin.py --env C:\Users\me\flora-admin.env show FLORA-001951
   ```

2. **It does the dry run:**

   ```
   python scripts/flora_admin.py --env C:\Users\me\flora-admin.env edit FLORA-001951 --set outcome=failed --note "None of the nine studies finds a significant focal correlation (quotes pp. 11-26); the abstract reports no evidence across the pooled samples."
   ```

   The script prints something like this. Your version number and plan code will
   differ, and a change can show extra lines, for example a value the website
   changes along with it:

   ```
   FRED-000344 (CSV FLORA-001951), version 4:
     outcome: mixed  ->  failed
     note: None of the nine studies finds a significant focal correlation (quotes pp. 11-26); the abstract reports no evidence across the pooled samples.

   Nothing was changed. To make this change, run the same command with --apply --plan 3f9c0a71b2de.
   ```

3. **You read it and say yes**, or say what is wrong, and nothing is saved.
4. **The agent saves it**, with the same command plus `--apply --plan 3f9c0a71b2de`.
   The answer is *Saved as change #… under your handle* (your handle is your admin
   username). If the record changed since the dry run, the script refuses and saves
   nothing; the agent then shows you a new dry run.

You can also type these commands yourself in a terminal. If you downloaded the
script on its own, go to its folder first (`cd` and the folder's path) and write
`python flora_admin.py` instead of `python scripts/flora_admin.py`.

### Other things the script does

The agent picks the command; you only need to say what you want. `ID` is the record's
FLoRA ID or CSV ID, as above.

| To… | The agent runs… |
|---|---|
| Undo a correction | `edit ID --revert outcome --note "…"` |
| Take a record out of FLoRA | `exclude ID --scope record --reason "…"` |
| Put it back | `exclusions --history` to find the exclusion, then `restore-exclusion EXCLUSION_ID --note "…"` |
| Make many changes with one yes | `batch FILE.json` |

Each one shows a dry run first and waits for your yes.

### If something goes wrong

- **Sign-in refused:** check the username and password in your file. Don't let the
  agent try again and again: after 8 failures in 15 minutes the website makes you
  wait.
- **Refused between 02:00 and 05:00 UTC:** saving waits until after 05:00 UTC. The dry
  run still works.
- **Refused by the website** with a reason: that is the answer. Read it, and ask
  another admin if it is unclear. Don't look for a way around it.

## Taking a record out of FLoRA

Do this only when the record should not be in FLoRA at all, for example when the
paper is not a replication. If only a value is wrong, correct it instead (above).

**On the website:** open the record and click **Exclude from FLoRA…**. Keep **This
record only**, check the records the dialog says would leave, write the reason with
your evidence (required), and click **Exclude**. Its source data is not touched.

The record leaves the FLoRA tab at once, and the public data and `flora.csv` at the
next rebuild (every night from 03:00 UTC). The FLoRA Atlas reloads `flora.csv` at
05:30 UTC, after that rebuild, and drops the record then.

**This record only** takes out just this record. If someone enters the same paper
again later, that new entry is not excluded. If the whole paper is not a replication
of anything and the record comes from an entry sheet, **The whole replication paper**
also keeps out later entries of it in any entry sheet, though not one validated on the
website. The dialog explains each choice and says when one cannot be used.

**To undo:** click the **Excluded** filter in the FLoRA tab, click **Restore…** on its
row, add a note if you like, and click **Restore**.

**With a coding agent:** ask it to exclude the record, with your reason. It shows you
the dry run and waits for your yes, as above.

## Why editing the entry sheet does not change FLoRA

Every night, FLoRA copies each new row marked *validated - chosen*, *validated -
changed* or *validated - unchanged* in the entry sheets, **once**. It never reads that
row again. So a change made in the sheet afterwards does not reach FLoRA, `flora.csv`
or the FLoRA Atlas: not a new outcome or DOI, and not setting the row to *validated -
discarded* either. The copy in FLoRA stays as it was.

For this reason copied rows are meant to be locked in the sheets, so that most people
cannot change them. If you can still edit one, your edit still does not reach FLoRA.

For example, a row of the Replications sheet was set to *validated - discarded* after
it had been copied. Its record, FLORA-000679 (replication DOI `10.1128/jvi.00068-12`),
stayed in `flora.csv` and on the Atlas.

**What to do instead:** make the change in the FLoRA tab, as above. To take a record
out, [exclude it](#taking-a-record-out-of-flora). To change a value,
[correct the field](#correct-a-field).

**Admins can see such sheet edits and act on them.** The nightly import compares every
copied row with its sheet and lists the differences in the admin panel, under **Source
Records → Sheet edits**. Each one shows the value when the row was copied, the sheet's
value now, and FLoRA's value:

- **A changed value:** click **Use sheet value** to open the record with the sheet's
  value filled in, check it, and click **Save corrections**. Or click **Keep FLoRA
  value** and say why FLoRA is right.
- **A row no longer marked validated** (discarded, for example): exclude the record in
  the FLoRA tab, or click **Keep in FLoRA** and say why it stays.

A sheet edit shows up there after the next nightly import (03:00 UTC).

## Other fixes

- **Wrong type** (a replication that is really a reproduction, or the reverse): open
  **Change study type** in the record, fill in the new type's outcome, and click
  **Change to a reproduction** (or **replication**). A reproduction has two outcomes,
  computational and robustness, set in the same step.
- **Sources that disagree on the outcome:** the **Conflicts** filter lists records
  whose sources give different outcomes. Open one and confirm the outcome shown or
  choose another. Sources that disagree are sometimes combined as *mixed* by a rule
  instead, as in the example; correct those by hand, as above.
- **A preprint and its journal version both in FLoRA, the same pair entered twice, or
  a whole paper that should never be in FLoRA:** each has its own tool. The table in
  [AGENTS.md](../AGENTS.md#fixing-flora-data-which-tool) says which.
