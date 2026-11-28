# Validator Stats

Shows how contributors are progressing, their judgement timing and flags, their review tier, and who is ready to be invited as a FLoRA contributor.

[Open interactive guide](../index.html#view=admin&node=admin-stats)

Code snapshot: 24 November 2026, `3cc13da`.

## What goes in

- validators and validation_queue joined with validation outcomes.
- validators.flora_contributor_at and flora_contributor_by: who is already marked a FLoRA contributor.

## What happens

1. Open the tab to fetch totals and a table of validators.
2. Review flagged judgements or change a validator's tier when appropriate.
3. Filter any column from the row under the header: text columns by what they contain, number columns by a number meaning at least, or one led by <=, <, =, >= or >. The filters are kept in this browser and cleared on sign-out.
4. Ready to invite (N) clears the filters and lists validators with at least 20 approved, unflagged records who are not contributors yet. Approved counts every record an admin approved; Approved unflagged leaves out those where any of the validator's judgements was flagged.
5. Tick Contributor once a validator is a FLoRA contributor; untick to undo. The table is not filtered again after a tick, so a mistaken one can be undone in place.

## What is saved, and where

- Only tier changes, the Contributor tick and sent messages write data.
- The Contributor tick saves validators.flora_contributor_at and flora_contributor_by (when, and which admin) and a validator.contributor_changed row in security_events. Nothing is emailed.

## When it updates

- Statistics load when the tab opens; tier cells and the Contributor tick update after success, and the Ready to invite count with them. A failed tick is put back.

## What comes out

- Contributor statistics with email, approved and approved-unflagged counts, tier levels, the contributor mark, flagged-judgement links and direct messages.

## Keep in mind

- Tier changes affect future eligibility/weighting; they do not automatically rerun old decisions.
- Approved unflagged and the contributor mark only show whom to invite; the invitation is sent by hand. The auto-validation rules still use Approved and count flags separately.

## Buttons and actions

### [Level / tier button](admin-stats--level-tier-button.md)

Cycles the contributor tier: regular (0), trusted (1), senior (2).

**Saves:** validators.validator_tier and security_events audit.

**Visible:** After success; later serving/consensus reads the saved tier.

### [Flagged count](admin-stats--flagged-count.md)

Opens the list of that validator's flagged judgements, with reasons and links to the entries.

**Saves:** No write.

**Visible:** On fetch.

### [DM](admin-stats--dm.md)

Composes and sends an in-app message to this validator.

**Saves:** validator_messages.

**Visible:** After Send; the recipient sees it when their inbox refreshes.

## Find it in the code

- [docs/app.js:11137 — fetchAdminStats](https://github.com/forrtproject/flora-validation/blob/3cc13dadec9b51c8e25d03a4b30827300f32ac16/docs/app.js#L11137) · [complete script](https://github.com/forrtproject/flora-validation/blob/3cc13dadec9b51c8e25d03a4b30827300f32ac16/docs/app.js)
- [docs/app.js:11563 — renderAdminStats](https://github.com/forrtproject/flora-validation/blob/3cc13dadec9b51c8e25d03a4b30827300f32ac16/docs/app.js#L11563) · [complete script](https://github.com/forrtproject/flora-validation/blob/3cc13dadec9b51c8e25d03a4b30827300f32ac16/docs/app.js)
- [app.py:3695 — admin_stats](https://github.com/forrtproject/flora-validation/blob/3cc13dadec9b51c8e25d03a4b30827300f32ac16/app.py#L3695) · [complete script](https://github.com/forrtproject/flora-validation/blob/3cc13dadec9b51c8e25d03a4b30827300f32ac16/app.py)
