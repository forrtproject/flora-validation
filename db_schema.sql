-- db_schema.sql
-- Run against a fresh PostgreSQL database to create all tables.
-- Safe to re-run (all statements are idempotent via IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS validators (
    id                  SERIAL      PRIMARY KEY,
    email               TEXT        UNIQUE,
    code                TEXT        UNIQUE,
    handle              TEXT        UNIQUE NOT NULL,
    level               INTEGER     NOT NULL DEFAULT 1,
    vote_score          INTEGER     NOT NULL DEFAULT 10,
    total_judgements    INTEGER     NOT NULL DEFAULT 0,
    total_points        INTEGER     NOT NULL DEFAULT 0,
    skipped_count       INTEGER     NOT NULL DEFAULT 0,
    accuracy_score      FLOAT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    onboarded_at        TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS validators_email_key
    ON validators(email) WHERE email IS NOT NULL;

-- One row per resolved (doi_r, doi_o) pair.
-- Validator summaries stored as JSONB instead of 30+ flat columns.
CREATE TABLE IF NOT EXISTS unvalidated (
    record_id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    pair_id             TEXT        UNIQUE,        -- MD5 from extracted.csv, for API lookup

    -- Replication paper. study_r is the Stage-3 study number(s) within the
    -- paper (for example '1' or '1, 2'); title_r is the paper title.
    doi_r               TEXT        NOT NULL,
    study_r             TEXT,
    title_r             TEXT,
    year_r              TEXT,
    url_r               TEXT,
    ref_r               TEXT,
    abstract_r          TEXT,

    -- Original paper, with the same study-number/title split.
    doi_o               TEXT,
    study_o             TEXT,
    title_o             TEXT,
    year_o              TEXT,
    url_o               TEXT,
    ref_o               TEXT,

    -- Classification
    type                TEXT        CHECK (type IN ('replication', 'reproduction')),
    outcome             TEXT        CHECK (outcome IN (
                                        'successful', 'failed', 'mixed',
                                        'uninformative', 'descriptive only',
                                        'statistically successful but flawed',
                                        'cannot_be_determined', 'not_a_replication',
                                        'computationally reproducible, robust',
                                        'computationally reproducible, robustness challenges',
                                        'computationally reproducible, not checked',
                                        'computational issues, robust',
                                        'computational issues, robustness challenges',
                                        'computational issues, not checked',
                                        'technical failure, robust',
                                        'technical failure, robustness challenges',
                                        'technical failure, not checked',
                                        'not checked, robust',
                                        'not checked, robustness challenges',
                                        'not checked, not checked')),
    outcome_quote       TEXT,
    out_quote_source    TEXT,

    -- Workflow state
    validation_status   TEXT        NOT NULL DEFAULT 'unvalidated'
                                    CHECK (validation_status IN (
                                        'unvalidated', 'validation_inprogress',
                                        'validated', 'need_review')),
    is_tiebreaker       BOOLEAN     NOT NULL DEFAULT FALSE,

    -- Restricted-access workflow: set when a hard-mode validator can't open the
    -- article. Pulls the record out of circulation until an admin assigns it.
    restricted_access       BOOLEAN     NOT NULL DEFAULT FALSE,
    restricted_reported_by  INTEGER     REFERENCES validators(id),
    restricted_reported_at  TIMESTAMPTZ,

    -- Validator summaries (JSONB — see docs/VALIDATION_DB_SCHEMA.md for shape)
    validator_1         JSONB,      -- null until human_1 slot is completed
    validator_2         JSONB,      -- null until human_2 slot is completed
    llm_validator       JSONB,      -- null until LLM runs

    -- Consensus-resolved final values (written at validation time)
    final_doi_o         TEXT,
    final_title_o       TEXT,
    final_outcome       TEXT,
    final_type          TEXT,

    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Three rows per record_id: human_1, human_2, llm.
CREATE TABLE IF NOT EXISTS validation_queue (
    queue_id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    record_id           UUID        NOT NULL REFERENCES unvalidated(record_id),
    validator_slot      TEXT        NOT NULL
                                    CHECK (validator_slot IN ('human_1', 'human_2', 'llm')),

    is_shown            BOOLEAN     NOT NULL DEFAULT FALSE,
    is_validated        BOOLEAN     NOT NULL DEFAULT FALSE,

    validator_id        INTEGER     REFERENCES validators(id),
    validator_name      TEXT,

    type_check          TEXT        CHECK (type_check     IN ('correct', 'incorrect')),
    original_check      TEXT        CHECK (original_check IN ('correct', 'incorrect')),
    outcome_check       TEXT        CHECK (outcome_check  IN ('correct', 'incorrect')),

    -- Filled only when the corresponding check = 'incorrect'
    corrected_doi_o         TEXT,
    corrected_title_o       TEXT,
    corrected_outcome       TEXT,
    corrected_type          TEXT,
    corrected_outcome_quote TEXT,
    corrected_abstract      TEXT,
    corrected_url_r         TEXT,

    -- Extensible: {"was_unsure_original": true, "not_validation": true, …}
    additional_checks   JSONB,

    validator_notes     TEXT,
    points              INTEGER     NOT NULL DEFAULT 0,
    shown_at            TIMESTAMPTZ,
    validated_at        TIMESTAMPTZ,

    UNIQUE (record_id, validator_slot)
);

-- Application-append-only audit trail for records released with the validator
-- Skip action. The validation_queue slot is cleared and may be claimed again, so
-- skip context must live independently of that mutable slot. Admin escalation is
-- derived from distinct validators: >5 for any reason, or >=2 for
-- eligibility/data-quality. The retire stage (csv_to_db.py --retire) removes these
-- dependent events only with an untouched source record, archived first.
CREATE TABLE IF NOT EXISTS validation_skips (
    skip_id       UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    record_id     UUID        NOT NULL REFERENCES unvalidated(record_id),
    validator_id  INTEGER     NOT NULL REFERENCES validators(id),
    queue_id      UUID        REFERENCES validation_queue(queue_id),
    reason_code   TEXT        NOT NULL,
    comment       TEXT        CHECK (comment IS NULL OR char_length(comment) <= 1000),
    skipped_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Keep the historical value readable on databases that used the old browser
-- recovery path. The public /api/skip model no longer accepts submission_failed;
-- new automatic releases use submission_failure_releases below instead.
DO $validation_skips$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'validation_skips_reason_code_check'
          AND conrelid = 'validation_skips'::regclass
          AND pg_get_constraintdef(oid) LIKE '%submission_failed%'
    ) THEN
        ALTER TABLE validation_skips
            DROP CONSTRAINT IF EXISTS validation_skips_reason_code_check;
        ALTER TABLE validation_skips
            ADD CONSTRAINT validation_skips_reason_code_check
            CHECK (reason_code IN (
                'prefer_another', 'inaccessible',
                'eligibility_unclear', 'data_quality',
                'interpretation_unclear', 'other', 'submission_failed'
            ));
    END IF;
END $validation_skips$;

CREATE INDEX IF NOT EXISTS idx_validation_skips_record_time
    ON validation_skips (record_id, skipped_at DESC);
CREATE INDEX IF NOT EXISTS idx_validation_skips_escalation
    ON validation_skips (record_id, reason_code, validator_id);

-- Server-controlled audit and one-time capability for a judgement that failed
-- before commit. This is deliberately separate from validation_skips: automatic
-- recovery is not a validator choice and must not affect skip statistics or the
-- admin Skipped thresholds. Raw stamps are never persisted, only SHA-256 digests.
CREATE TABLE IF NOT EXISTS submission_failure_releases (
    failure_id      UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    submission_id   UUID        NOT NULL UNIQUE,
    queue_id        UUID        NOT NULL REFERENCES validation_queue(queue_id)
                                ON DELETE CASCADE,
    record_id       UUID        NOT NULL REFERENCES unvalidated(record_id)
                                ON DELETE CASCADE,
    validator_id    INTEGER     NOT NULL REFERENCES validators(id),
    status          TEXT        NOT NULL DEFAULT 'save_failed'
                                CHECK (status IN (
                                    'save_failed', 'released',
                                    'slot_closed', 'expired',
                                    'saved_after_retry'
                                )),
    stamp_hash      TEXT        NOT NULL UNIQUE
                                CHECK (char_length(stamp_hash) = 64),
    failure_code    TEXT        NOT NULL
                                CHECK (char_length(failure_code) <= 100),
    failure_message TEXT        CHECK (
                                    failure_message IS NULL
                                    OR char_length(failure_message) <= 1000
                                ),
    failed_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at      TIMESTAMPTZ NOT NULL,
    released_at     TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_submission_failure_record_time
    ON submission_failure_releases (record_id, failed_at DESC);
CREATE INDEX IF NOT EXISTS idx_submission_failure_open_expiry
    ON submission_failure_releases (expires_at)
    WHERE status = 'save_failed';

-- 'saved_after_retry' records the common, happy outcome: the browser resent the
-- queued judgement with the same submission_id and it committed, so the release
-- capability was never needed. Without this state such a row stayed
-- 'save_failed' until the reaper marked it 'expired', and the audit trail then
-- claimed a validator had lost work they had in fact saved.
DO $submission_failure_status$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'submission_failure_releases_status_check'
          AND conrelid = 'submission_failure_releases'::regclass
          AND pg_get_constraintdef(oid) LIKE '%saved_after_retry%'
    ) THEN
        ALTER TABLE submission_failure_releases
            DROP CONSTRAINT IF EXISTS submission_failure_releases_status_check;
        ALTER TABLE submission_failure_releases
            ADD CONSTRAINT submission_failure_releases_status_check
            CHECK (status IN (
                'save_failed', 'released', 'slot_closed', 'expired',
                'saved_after_retry'
            ));
    END IF;
END $submission_failure_status$;

-- Final consensus records — contains only authoritative validated values.
-- If validators agreed with extraction, values match unvalidated; if corrected, stores corrections.
CREATE TABLE IF NOT EXISTS validated (
    validated_record_id UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    record_id           UUID        NOT NULL REFERENCES unvalidated(record_id),

    -- Replication paper (study_r is the within-paper study number)
    doi_r               TEXT        NOT NULL,
    study_r             TEXT,
    title_r             TEXT,
    year_r              TEXT,
    url_r               TEXT,
    ref_r               TEXT,
    abstract_r          TEXT,

    -- Original paper (study_o is the within-paper study number)
    doi_o               TEXT,
    study_o             TEXT,
    title_o             TEXT,
    year_o              TEXT,
    url_o               TEXT,
    ref_o               TEXT,

    -- Classification (final consensus value)
    type                TEXT,
    outcome             TEXT,
    outcome_quote       TEXT,
    out_quote_source    TEXT,

    validated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Bootstrap key only. Replaced further down by validated_pair_identity_key,
    -- which swaps doi_o for a generated `original_key` (doi_o, or oa_work_id_o when
    -- the original has no registered DOI) — doi_o is '' for every DOI-less original,
    -- so on its own it merges distinct originals that also share a title. It stays
    -- here because oa_work_id_o is added by a later ALTER and cannot be referenced yet.
    UNIQUE (doi_r, study_r, title_r, doi_o, study_o, title_o)
);

-- Explicit duplicate-resolution audit trail. The duplicate row is deliberately
-- retained in unvalidated (along with metadata and validator judgements), while
-- survivor_record_id identifies the one authoritative row kept in validated.
CREATE TABLE IF NOT EXISTS validated_record_merges (
    merge_id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    duplicate_record_id   UUID        NOT NULL UNIQUE REFERENCES unvalidated(record_id),
    survivor_record_id    UUID        NOT NULL REFERENCES unvalidated(record_id),
    merged_by             TEXT        NOT NULL,
    merged_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolution_snapshot   JSONB       NOT NULL DEFAULT '{}'::jsonb,
    CHECK (duplicate_record_id <> survivor_record_id)
);
CREATE INDEX IF NOT EXISTS idx_validated_record_merges_survivor
    ON validated_record_merges (survivor_record_id);

-- Supplementary extraction data from extracted.csv not shown in the main UI.
CREATE TABLE IF NOT EXISTS record_metadata (
    metadata_id             UUID    PRIMARY KEY DEFAULT gen_random_uuid(),
    record_id               UUID    NOT NULL UNIQUE REFERENCES unvalidated(record_id),

    pair_id                 TEXT,   -- MD5 from extracted.csv (provenance)
    work_id                 BIGINT, -- alias-resolved numeric OpenAlex replication id
    release_id              TEXT,   -- filter-engine routing release for this import

    -- Stage 2 filter info
    filter_status           TEXT,
    filter_method           TEXT,
    filter_evidence         TEXT,
    filter_confidence       TEXT,

    -- Stage 3 match-type info
    original_match_type     TEXT,
    original_match_confidence TEXT,

    -- Stage 3 linking info
    link_method             TEXT,
    link_evidence           TEXT,
    link_confidence         TEXT,
    link_llm_model          TEXT,
    screen_categories       TEXT,

    -- Outcome detail
    outcome_confidence      TEXT,
    outcome_reasoning       TEXT,
    outcome_llm_model       TEXT,

    -- Bibliographic info
    authors_r               TEXT,
    authors_o               TEXT,
    journal_r               TEXT,
    openalex_id_r           TEXT,
    source                  TEXT,
    bibtex_ref_o            TEXT,
    bibtex_ref_r            TEXT,

    -- Multi-original bookkeeping
    original_rank           INTEGER,
    n_originals             INTEGER,

    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Add consensus_reached + rejected to validation_status enum (drop + recreate constraint)
ALTER TABLE unvalidated DROP CONSTRAINT IF EXISTS unvalidated_validation_status_check;
ALTER TABLE unvalidated ADD CONSTRAINT unvalidated_validation_status_check
    CHECK (validation_status IN (
        'unvalidated', 'validation_inprogress',
        'validated', 'need_review', 'consensus_reached', 'rejected'));

-- Outcome enum: includes cannot_be_determined (hard-mode records whose outcome can't
-- be determined from the abstract) and the reproduction labels.
--
-- The replication labels were renamed success -> successful and failure -> failed so the
-- stored vocabulary matches what the FLoRA export publishes. The constraint is dropped
-- first so the rename below can run, then re-added with the new vocabulary. All of this
-- executes in one transaction (init_db runs the whole file), so it is atomic; the UPDATEs
-- are idempotent and match zero rows once the rename has been applied.
ALTER TABLE unvalidated DROP CONSTRAINT IF EXISTS unvalidated_outcome_check;

UPDATE unvalidated      SET outcome          = 'successful' WHERE outcome          = 'success';
UPDATE unvalidated      SET outcome          = 'failed'     WHERE outcome          = 'failure';
UPDATE unvalidated      SET final_outcome    = 'successful' WHERE final_outcome    = 'success';
UPDATE unvalidated      SET final_outcome    = 'failed'     WHERE final_outcome    = 'failure';
UPDATE validated        SET outcome          = 'successful' WHERE outcome          = 'success';
UPDATE validated        SET outcome          = 'failed'     WHERE outcome          = 'failure';
UPDATE validation_queue SET corrected_outcome = 'successful' WHERE corrected_outcome = 'success';
UPDATE validation_queue SET corrected_outcome = 'failed'     WHERE corrected_outcome = 'failure';

-- Keep the validation database on the extractor/FLoRA canonical labels. Older
-- app releases stored shortened/underscored aliases.
UPDATE unvalidated      SET outcome           = 'descriptive only' WHERE outcome           = 'descriptive';
UPDATE unvalidated      SET final_outcome     = 'descriptive only' WHERE final_outcome     = 'descriptive';
UPDATE validated        SET outcome           = 'descriptive only' WHERE outcome           = 'descriptive';
UPDATE validation_queue SET corrected_outcome = 'descriptive only' WHERE corrected_outcome = 'descriptive';
UPDATE unvalidated      SET outcome           = 'statistically successful but flawed' WHERE outcome           IN ('statistically_successful_but_flawed', 'statistically_successful_but_fundamentally_flawed');
UPDATE unvalidated      SET final_outcome     = 'statistically successful but flawed' WHERE final_outcome     IN ('statistically_successful_but_flawed', 'statistically_successful_but_fundamentally_flawed');
UPDATE validated        SET outcome           = 'statistically successful but flawed' WHERE outcome           IN ('statistically_successful_but_flawed', 'statistically_successful_but_fundamentally_flawed');
UPDATE validation_queue SET corrected_outcome = 'statistically successful but flawed' WHERE corrected_outcome IN ('statistically_successful_but_flawed', 'statistically_successful_but_fundamentally_flawed');

-- The same label is mirrored inside the validator/LLM JSONB summaries.
UPDATE unvalidated SET validator_1 = jsonb_set(validator_1, '{corrected_outcome}', '"successful"')
    WHERE validator_1->>'corrected_outcome' = 'success';
UPDATE unvalidated SET validator_1 = jsonb_set(validator_1, '{corrected_outcome}', '"failed"')
    WHERE validator_1->>'corrected_outcome' = 'failure';
UPDATE unvalidated SET validator_2 = jsonb_set(validator_2, '{corrected_outcome}', '"successful"')
    WHERE validator_2->>'corrected_outcome' = 'success';
UPDATE unvalidated SET validator_2 = jsonb_set(validator_2, '{corrected_outcome}', '"failed"')
    WHERE validator_2->>'corrected_outcome' = 'failure';
UPDATE unvalidated SET llm_validator = jsonb_set(llm_validator, '{corrected_outcome}', '"successful"')
    WHERE llm_validator->>'corrected_outcome' = 'success';
UPDATE unvalidated SET llm_validator = jsonb_set(llm_validator, '{corrected_outcome}', '"failed"')
    WHERE llm_validator->>'corrected_outcome' = 'failure';

UPDATE unvalidated SET validator_1 = jsonb_set(validator_1, '{corrected_outcome}', '"descriptive only"')
    WHERE validator_1->>'corrected_outcome' = 'descriptive';
UPDATE unvalidated SET validator_2 = jsonb_set(validator_2, '{corrected_outcome}', '"descriptive only"')
    WHERE validator_2->>'corrected_outcome' = 'descriptive';
UPDATE unvalidated SET llm_validator = jsonb_set(llm_validator, '{corrected_outcome}', '"descriptive only"')
    WHERE llm_validator->>'corrected_outcome' = 'descriptive';
UPDATE unvalidated SET validator_1 = jsonb_set(validator_1, '{corrected_outcome}', '"statistically successful but flawed"')
    WHERE validator_1->>'corrected_outcome' IN ('statistically_successful_but_flawed', 'statistically_successful_but_fundamentally_flawed');
UPDATE unvalidated SET validator_2 = jsonb_set(validator_2, '{corrected_outcome}', '"statistically successful but flawed"')
    WHERE validator_2->>'corrected_outcome' IN ('statistically_successful_but_flawed', 'statistically_successful_but_fundamentally_flawed');
UPDATE unvalidated SET llm_validator = jsonb_set(llm_validator, '{corrected_outcome}', '"statistically successful but flawed"')
    WHERE llm_validator->>'corrected_outcome' IN ('statistically_successful_but_flawed', 'statistically_successful_but_fundamentally_flawed');

-- The reproduction labels were relabelled upstream (flora-extractor §8.3):
--   'computationally successful, X' -> 'computationally reproducible, X'
--   'computation not checked, X'    -> 'not checked, X'
-- Stored rows are normalised here and incoming CSV rows at the import boundary
-- (extractor_vocab.OUTCOME_RENAME), so only one spelling ever exists and the
-- constraint below doesn't have to accept both. Driven off a mapping table
-- rather than 28 hand-written UPDATEs; idempotent, matching zero rows once
-- applied. Dropped explicitly at the end so this works whether the file runs in
-- one transaction (init_db) or statement-by-statement (psql).
DROP TABLE IF EXISTS _outcome_relabel;
CREATE TEMP TABLE _outcome_relabel (old_value TEXT PRIMARY KEY, new_value TEXT NOT NULL);
INSERT INTO _outcome_relabel (old_value, new_value) VALUES
    ('computationally successful, robust',                'computationally reproducible, robust'),
    ('computationally successful, robustness challenges', 'computationally reproducible, robustness challenges'),
    ('computationally successful, robustness not checked','computationally reproducible, not checked'),
    ('computational issues, robustness not checked',      'computational issues, not checked'),
    ('computation not checked, robust',                   'not checked, robust'),
    ('computation not checked, robustness challenges',    'not checked, robustness challenges'),
    ('computation not checked, robustness not checked',   'not checked, not checked');

UPDATE unvalidated      u SET outcome           = m.new_value FROM _outcome_relabel m WHERE u.outcome           = m.old_value;
UPDATE unvalidated      u SET final_outcome     = m.new_value FROM _outcome_relabel m WHERE u.final_outcome     = m.old_value;
UPDATE validated        v SET outcome           = m.new_value FROM _outcome_relabel m WHERE v.outcome           = m.old_value;
UPDATE validation_queue q SET corrected_outcome = m.new_value FROM _outcome_relabel m WHERE q.corrected_outcome = m.old_value;

-- Mirrored inside the validator/LLM JSONB summaries, as with the rename above.
UPDATE unvalidated u SET validator_1   = jsonb_set(validator_1,   '{corrected_outcome}', to_jsonb(m.new_value))
    FROM _outcome_relabel m WHERE u.validator_1->>'corrected_outcome'   = m.old_value;
UPDATE unvalidated u SET validator_2   = jsonb_set(validator_2,   '{corrected_outcome}', to_jsonb(m.new_value))
    FROM _outcome_relabel m WHERE u.validator_2->>'corrected_outcome'   = m.old_value;
UPDATE unvalidated u SET llm_validator = jsonb_set(llm_validator, '{corrected_outcome}', to_jsonb(m.new_value))
    FROM _outcome_relabel m WHERE u.llm_validator->>'corrected_outcome' = m.old_value;

DROP TABLE _outcome_relabel;

-- Backfill prerequisites. These target columns must exist before the dynamic
-- joined-outcome migration below executes. The complete six-field schema (which
-- also adds each axis's quote and source) is declared later with IF NOT EXISTS;
-- repeating these four pairs there is intentional and idempotent.
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS outcome_computation TEXT;
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS outcome_robustness  TEXT;
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS final_outcome_computation TEXT;
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS final_outcome_robustness  TEXT;
ALTER TABLE validated ADD COLUMN IF NOT EXISTS outcome_computation TEXT;
ALTER TABLE validated ADD COLUMN IF NOT EXISTS outcome_robustness  TEXT;
ALTER TABLE validation_queue ADD COLUMN IF NOT EXISTS corrected_outcome_computation TEXT;
ALTER TABLE validation_queue ADD COLUMN IF NOT EXISTS corrected_outcome_robustness  TEXT;

-- ---------------------------------------------------------------------------
-- Recover and canonicalise joined reproduction outcomes
-- ---------------------------------------------------------------------------
-- Reproductions are coded on two independent axes. Older databases may only have
-- the joined "<computation>, <robustness>" value, so recover both axes before
-- rebuilding the current canonical flat outcome.
--
-- Split rather than deleted — these are real judgements, and the two halves are
-- exactly what the axis columns want. Only fills an axis that is still NULL, so
-- re-running cannot overwrite a validator's coded value with the extractor's.
-- Mirrors extractor_vocab.split_joined_outcome; the aliases translate the
-- pre-relabelling spellings of each half independently, which covers pairings a
-- whole-string lookup had no entry for.
-- Every column that can hold a joined value, with the axis pair it recovers into.
-- final_outcome and corrected_outcome matter as much as outcome: they have no
-- CHECK constraint, so a stale joined value there would survive silently and reach
-- the export through consensus rather than erroring at the boundary.
DO $$
DECLARE
    t RECORD;
BEGIN
    FOR t IN SELECT * FROM (VALUES
        ('unvalidated',      'outcome',           'outcome_computation',           'outcome_robustness'),
        ('unvalidated',      'final_outcome',     'final_outcome_computation',     'final_outcome_robustness'),
        ('validated',        'outcome',           'outcome_computation',           'outcome_robustness'),
        ('validation_queue', 'corrected_outcome', 'corrected_outcome_computation', 'corrected_outcome_robustness')
    ) AS v(tbl, src, comp_col, rob_col)
    LOOP
        EXECUTE format($f$
            UPDATE %I SET
                %I = COALESCE(%I, CASE split_part(%I, ', ', 1)
                    WHEN 'computationally successful' THEN 'computationally reproducible'
                    WHEN 'computation not checked'    THEN 'not checked'
                    ELSE split_part(%I, ', ', 1) END),
                %I = COALESCE(%I, CASE split_part(%I, ', ', 2)
                    WHEN 'robustness not checked' THEN 'not checked'
                    ELSE split_part(%I, ', ', 2) END)
            WHERE %I LIKE '%%, %%'
              AND split_part(%I, ', ', 2) <> ''
        $f$, t.tbl,
             t.comp_col, t.comp_col, t.src, t.src,
             t.rob_col,  t.rob_col,  t.src, t.src,
             t.src, t.src);
    END LOOP;
END $$;

-- Rebuild the flat reproduction outcome from the authoritative axes. This also
-- repairs deployments where an earlier migration cleared the flat value.
UPDATE unvalidated
   SET outcome = CASE
       WHEN outcome_computation IN ('computationally reproducible', 'computational issues', 'technical failure', 'not checked')
        AND outcome_robustness IN ('robust', 'robustness challenges', 'not checked')
       THEN outcome_computation || ', ' || outcome_robustness
       ELSE 'cannot_be_determined' END
 WHERE type = 'reproduction'
   AND (outcome_computation IS NOT NULL OR outcome_robustness IS NOT NULL);
UPDATE unvalidated
   SET final_outcome = CASE
       WHEN final_outcome_computation IN ('computationally reproducible', 'computational issues', 'technical failure', 'not checked')
        AND final_outcome_robustness IN ('robust', 'robustness challenges', 'not checked')
       THEN final_outcome_computation || ', ' || final_outcome_robustness
       ELSE 'cannot_be_determined' END
 WHERE final_type = 'reproduction'
   AND (final_outcome_computation IS NOT NULL OR final_outcome_robustness IS NOT NULL);
UPDATE validated
   SET outcome = CASE
       WHEN outcome_computation IN ('computationally reproducible', 'computational issues', 'technical failure', 'not checked')
        AND outcome_robustness IN ('robust', 'robustness challenges', 'not checked')
       THEN outcome_computation || ', ' || outcome_robustness
       ELSE 'cannot_be_determined' END
 WHERE type = 'reproduction'
   AND (outcome_computation IS NOT NULL OR outcome_robustness IS NOT NULL);
UPDATE validation_queue
   SET corrected_outcome = CASE
       WHEN corrected_outcome_computation IN ('computationally reproducible', 'computational issues', 'technical failure', 'not checked')
        AND corrected_outcome_robustness IN ('robust', 'robustness challenges', 'not checked')
       THEN corrected_outcome_computation || ', ' || corrected_outcome_robustness
       ELSE 'cannot_be_determined' END
 WHERE corrected_outcome_computation IS NOT NULL
    OR corrected_outcome_robustness IS NOT NULL;

-- Must stay in step with extractor_vocab.STORED_OUTCOMES (Python side) and the
-- vocabulary llm_validator.py shows the model. A value accepted by one and not
-- the other fails the whole import transaction, not just its own row.
--
-- Reproductions retain a derived flat outcome alongside their authoritative
-- independent axes, matching flora-extractor.shared.schema.
ALTER TABLE unvalidated ADD CONSTRAINT unvalidated_outcome_check
    CHECK (outcome IN (
        'successful', 'failed', 'mixed',
        'uninformative', 'descriptive only',
        'statistically successful but flawed',
        'cannot_be_determined', 'not_a_replication',
        'computationally reproducible, robust',
        'computationally reproducible, robustness challenges',
        'computationally reproducible, not checked',
        'computational issues, robust',
        'computational issues, robustness challenges',
        'computational issues, not checked',
        'technical failure, robust',
        'technical failure, robustness challenges',
        'technical failure, not checked',
        'not checked, robust',
        'not checked, robustness challenges',
        'not checked, not checked'));

-- Admin approval column on validated table
ALTER TABLE validated ADD COLUMN IF NOT EXISTS admin_approved BOOLEAN NOT NULL DEFAULT FALSE;

-- Admin columns (idempotent — safe to re-run on existing databases)
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS admin_checked BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS admin_name    TEXT;
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS admin_notes   TEXT;

-- Validator tier: 0 = regular, 1 = trusted, 2 = senior (senior implies trusted)
ALTER TABLE validators ADD COLUMN IF NOT EXISTS validator_tier INTEGER NOT NULL DEFAULT 0;

-- Migrate existing trusted/senior booleans into validator_tier (safe on re-run — skipped if columns already dropped)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'validators' AND column_name = 'senior') THEN
    UPDATE validators SET validator_tier = 2 WHERE senior = TRUE;
    UPDATE validators SET validator_tier = 1 WHERE trusted = TRUE AND senior = FALSE;
  END IF;
END $$;

ALTER TABLE validators DROP COLUMN IF EXISTS trusted;
ALTER TABLE validators DROP COLUMN IF EXISTS senior;

-- Named admin accounts (multiple admins with individual handles).
-- password_hash holds an Argon2id hash, never the password itself. It is
-- nullable on purpose: an account with no usable credential must exist as a
-- state (see admin_auth.verify_password, which fails closed on NULL) so that
-- seeding and future invite flows never have to write a placeholder secret.
CREATE TABLE IF NOT EXISTS admins (
    id            SERIAL PRIMARY KEY,
    handle        TEXT NOT NULL UNIQUE,
    password_hash TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Trusted admin flag (only trusted admins can add/remove admin accounts)
ALTER TABLE admins ADD COLUMN IF NOT EXISTS trusted BOOLEAN NOT NULL DEFAULT FALSE;

-- Databases created before passwords were hashed still have the plaintext
-- `password` column. Add the new one here; app.py then hashes each existing
-- value in place and drops `password` only once every row carries a hash.
-- Admins keep the password they already use — nothing is reset.
ALTER TABLE admins ADD COLUMN IF NOT EXISTS password_hash TEXT;

-- Relax the legacy NOT NULL so the hash can be written before the plaintext
-- column goes away. ALTER COLUMN has no IF EXISTS, so a fresh database — which
-- never had `password` — needs the guard.
DO $admins_password$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_name = 'admins' AND column_name = 'password') THEN
        ALTER TABLE admins ALTER COLUMN password DROP NOT NULL;
    END IF;
END $admins_password$;

-- An administrator is reachable by email so an invitation or recovery link can
-- be sent. Nullable: accounts that predate invitations have no address yet.
ALTER TABLE admins ADD COLUMN IF NOT EXISTS email TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS admins_email_key
    ON admins(email) WHERE email IS NOT NULL;

-- ============================================================================
-- One-time authentication links
-- ============================================================================

-- Single-use, expiring links: an administrator invitation today, password
-- recovery and validator sign-in links as the session work lands. One table
-- because they are one mechanism -- a random secret mailed to a proven address,
-- spendable exactly once.
--
-- Only the SHA-256 digest of the token is stored, the same discipline used by
-- submission_failure_releases: a database dump must not yield a working link.
-- The raw token exists only in the email and in the URL the recipient opens.
CREATE TABLE IF NOT EXISTS auth_links (
    link_id      UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    purpose      TEXT        NOT NULL
                             CHECK (purpose IN ('admin_invite', 'admin_reset')),
    subject_kind TEXT        NOT NULL CHECK (subject_kind IN ('admin')),
    subject_id   INTEGER     NOT NULL,
    email        TEXT        NOT NULL,
    token_hash   TEXT        NOT NULL UNIQUE,
    status       TEXT        NOT NULL
                             CHECK (status IN ('pending', 'used', 'expired', 'revoked')),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at   TIMESTAMPTZ NOT NULL,
    used_at      TIMESTAMPTZ,
    issued_by    TEXT,
    CONSTRAINT auth_links_used_at_matches_status
        CHECK ((status = 'used') = (used_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_auth_links_subject
    ON auth_links (subject_kind, subject_id, status);

-- At most one live invitation or reset per subject and purpose. Issuing a new
-- one revokes the previous, so a superseded link cannot still be spent.
CREATE UNIQUE INDEX IF NOT EXISTS uq_auth_links_one_pending
    ON auth_links (subject_kind, subject_id, purpose)
    WHERE status = 'pending';

-- ============================================================================
-- Server-side sessions
-- ============================================================================

-- Identity is what the server issued, not what the caller claimed. Each login
-- mints an independent random token; only its digest is stored, so a database
-- dump yields no usable session. Expiry and revocation are columns rather than
-- properties of the token, which is what makes logout and password changes take
-- effect immediately instead of waiting a token out.
CREATE TABLE IF NOT EXISTS sessions (
    session_id     UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    principal_kind TEXT        NOT NULL
                               CHECK (principal_kind IN ('validator', 'admin')),
    principal_id   INTEGER     NOT NULL,
    token_hash     TEXT        NOT NULL UNIQUE,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at     TIMESTAMPTZ NOT NULL,
    last_used_at   TIMESTAMPTZ,
    revoked_at     TIMESTAMPTZ,
    user_agent     TEXT
);

-- Every request looks a session up by digest, so that index carries the load;
-- the second supports revoking every session a principal owns.
CREATE INDEX IF NOT EXISTS idx_sessions_principal
    ON sessions (principal_kind, principal_id)
    WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_sessions_expiry
    ON sessions (expires_at);

-- Failed sign-in attempts, so a password or a sign-in link cannot be guessed at
-- machine speed. Recorded per identifier AND per client address: throttling only
-- one of them either lets a botnet through or lets one attacker lock out a whole
-- shared network.
CREATE TABLE IF NOT EXISTS login_attempts (
    attempt_id  BIGSERIAL   PRIMARY KEY,
    identifier  TEXT        NOT NULL,
    client_ip   TEXT,
    succeeded   BOOLEAN     NOT NULL,
    attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_login_attempts_recent
    ON login_attempts (identifier, attempted_at DESC);
CREATE INDEX IF NOT EXISTS idx_login_attempts_ip
    ON login_attempts (client_ip, attempted_at DESC);

-- ============================================================================
-- Security event audit trail
-- ============================================================================

-- Privileged actions, kept where they can be queried a year later. The
-- application log narrates some of this, but it dies with the pod and cannot
-- answer "who removed that administrator, and when?".
--
-- Append-only by intention: nothing in the application updates or deletes a row
-- except the retention prune. The actor is the server's view of the caller, so
-- a row cannot be attributed to somebody the request merely claimed to be.
CREATE TABLE IF NOT EXISTS security_events (
    event_id     BIGSERIAL   PRIMARY KEY,
    occurred_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    action       TEXT        NOT NULL,
    actor_kind   TEXT        CHECK (actor_kind IN ('admin', 'validator', 'system')),
    actor_id     INTEGER,
    actor_handle TEXT,
    target_kind  TEXT,
    target_id    TEXT,
    target_label TEXT,
    client_ip    TEXT,
    user_agent   TEXT,
    detail       JSONB       NOT NULL DEFAULT '{}'::jsonb
);

-- The admin view reads newest-first, usually filtered by action or by actor.
CREATE INDEX IF NOT EXISTS idx_security_events_recent
    ON security_events (occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_action
    ON security_events (action, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_actor
    ON security_events (actor_kind, actor_id, occurred_at DESC);

-- Validators sign in through an emailed link, the same single-use mechanism as
-- administrator invitations.
ALTER TABLE auth_links DROP CONSTRAINT IF EXISTS auth_links_purpose_check;
ALTER TABLE auth_links ADD CONSTRAINT auth_links_purpose_check
    CHECK (purpose IN ('admin_invite', 'admin_reset', 'validator_login'));
ALTER TABLE auth_links DROP CONSTRAINT IF EXISTS auth_links_subject_kind_check;
ALTER TABLE auth_links ADD CONSTRAINT auth_links_subject_kind_check
    CHECK (subject_kind IN ('admin', 'validator'));

-- Stage 3 study identifiers and paper titles are distinct fields. Older
-- deployments stored titles in study_r/study_o and named title corrections
-- corrected_study_*. Add the correct columns, copy the legacy values once (the
-- new title columns are NULL only before this migration), and leave study_* for
-- the extractor's within-paper study numbers.
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS title_r TEXT;
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS title_o TEXT;
ALTER TABLE validated   ADD COLUMN IF NOT EXISTS title_r TEXT;
ALTER TABLE validated   ADD COLUMN IF NOT EXISTS title_o TEXT;
ALTER TABLE validation_queue ADD COLUMN IF NOT EXISTS corrected_title_r TEXT;
ALTER TABLE validation_queue ADD COLUMN IF NOT EXISTS corrected_title_o TEXT;
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS final_title_r TEXT;
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS final_title_o TEXT;
-- Legacy columns are retained only long enough to make upgrades from every
-- previous release safe; current code never writes them.
ALTER TABLE validation_queue ADD COLUMN IF NOT EXISTS corrected_study_r TEXT;
ALTER TABLE validation_queue ADD COLUMN IF NOT EXISTS corrected_study_o TEXT;
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS final_study_r TEXT;
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS final_study_o TEXT;

UPDATE unvalidated
   SET title_r = COALESCE(study_r, ''), study_r = ''
 WHERE title_r IS NULL;
UPDATE unvalidated
   SET title_o = COALESCE(study_o, ''), study_o = ''
 WHERE title_o IS NULL;

-- The equivalent validated-row conversion is deferred to the atomic identity
-- constraint swap below. Keeping the conversion and constraint replacement in
-- one DO statement means PostgreSQL restores both the old values and the old
-- constraint if existing duplicates make the replacement constraint invalid.

-- Existing corrections/final values are titles despite their old names.
UPDATE validation_queue
   SET corrected_title_r = corrected_study_r
 WHERE corrected_title_r IS NULL AND corrected_study_r IS NOT NULL;
UPDATE validation_queue
   SET corrected_title_o = corrected_study_o
 WHERE corrected_title_o IS NULL AND corrected_study_o IS NOT NULL;
UPDATE unvalidated
   SET final_title_r = final_study_r
 WHERE final_title_r IS NULL AND final_study_r IS NOT NULL;
UPDATE unvalidated
   SET final_title_o = final_study_o
 WHERE final_title_o IS NULL AND final_study_o IS NOT NULL;

-- Validator-suggested replication URL (advisory; admin promotes to final_url_r)
ALTER TABLE validation_queue ADD COLUMN IF NOT EXISTS corrected_url_r   TEXT;
ALTER TABLE unvalidated      ADD COLUMN IF NOT EXISTS final_doi_r       TEXT;
ALTER TABLE unvalidated      ADD COLUMN IF NOT EXISTS final_abstract_r  TEXT;
ALTER TABLE unvalidated      ADD COLUMN IF NOT EXISTS final_url_r       TEXT;

-- Restricted-access workflow (hard-mode "I cannot access this article")
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS restricted_access      BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS restricted_reported_by INTEGER REFERENCES validators(id);
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS restricted_reported_at TIMESTAMPTZ;

-- Admin → validator assignments (restricted-access records handed to someone
-- who can open the article). One open assignment per record.
CREATE TABLE IF NOT EXISTS assignments (
    id           SERIAL      PRIMARY KEY,
    record_id    UUID        NOT NULL UNIQUE REFERENCES unvalidated(record_id),
    validator_id INTEGER     NOT NULL REFERENCES validators(id),
    assigned_by  TEXT,
    status       TEXT        NOT NULL DEFAULT 'open',   -- 'open' | 'done'
    assigned_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_assignments_validator ON assignments (validator_id, status);

-- Gate II shows every original coded for the replication under judgement (see
-- _coded_originals in app.py), so each served pair looks up its siblings by doi_r.
-- Serving prefetches a batch of pairs per request; without this index each one of
-- them is a sequential scan of unvalidated.
--
-- Functional index on lower(doi_r): the lookup matches case-insensitively because
-- DOI names are case-insensitive by spec, and the index expression has to match the
-- predicate for the planner to use it. Supersedes a plain (doi_r) index from an
-- earlier revision of this change, dropped here so it is not left behind unused.
DROP INDEX IF EXISTS idx_unvalidated_doi_r;
CREATE INDEX IF NOT EXISTS idx_unvalidated_doi_r_lower ON unvalidated (lower(doi_r));

-- Prefetch buffer + tiered locking.
--   started_at IS NULL  → buffered (prefetched, not opened): short lock
--   started_at IS NOT NULL → started (active pair): 5-day lock
ALTER TABLE validation_queue ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ;
-- Treat any slot currently held (pre-migration) as started so the reaper
-- doesn't immediately drop it as a stale buffered claim.
UPDATE validation_queue SET started_at = COALESCE(shown_at, NOW())
 WHERE is_shown = TRUE AND is_validated = FALSE AND started_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_vq_reaper
    ON validation_queue (is_shown, is_validated, started_at, shown_at);

-- Forgot-handle rate limiting
ALTER TABLE validators ADD COLUMN IF NOT EXISTS forgot_requests_today INTEGER NOT NULL DEFAULT 0;
ALTER TABLE validators ADD COLUMN IF NOT EXISTS forgot_requests_date  DATE;

-- Add 'rejected' status for records both validators agree are not replications
ALTER TABLE unvalidated DROP CONSTRAINT IF EXISTS unvalidated_validation_status_check;
ALTER TABLE unvalidated ADD CONSTRAINT unvalidated_validation_status_check
    CHECK (validation_status IN (
        'unvalidated', 'validation_inprogress',
        'validated', 'need_review', 'consensus_reached', 'rejected'));

-- Store agreed corrected outcome quote so admin_approve can use it
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS final_outcome_quote TEXT;

-- Outcome-quote source: 'abstract' when the final quote is found in the abstract,
-- else 'full_text'. Computed at consensus; the admin can override in the review
-- panel (out_quote_source_by records the admin handle when manually set).
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS final_out_quote_source TEXT;
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS out_quote_source_by    TEXT;
ALTER TABLE validated   ADD COLUMN IF NOT EXISTS out_quote_source_by    TEXT;

-- Admin notes: track who saved the note and when
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS note_saved_by  TEXT;
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS note_saved_at  TIMESTAMPTZ;

-- Admin override flag: set when admin validates a previously-rejected record
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS admin_override BOOLEAN NOT NULL DEFAULT FALSE;

-- Row-local data-quality flags, computed by record_checks.check_record() when a
-- record finishes consensus (see consensus_engine._update_status) and shown on the
-- admin review panel. Advisory by design: they never change validation_status, and
-- an admin decides whether a flagged record should be excluded. The cross-row and
-- time-varying checks (duplicates, conflicting references, retractions, DOI/URL
-- resolution) stay on the pipeline's cron job — see record_checks' docstring.
--
-- Lives on unvalidated, not validated: unvalidated keeps the working row for the
-- life of the record, which is what the admin panel reads.
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS quality_flags      JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS quality_checked_at TIMESTAMPTZ;

-- Partial index: the admin panel filters for flagged records, which are the small
-- minority, so the index only carries those rows.
CREATE INDEX IF NOT EXISTS idx_unvalidated_quality_flagged
    ON unvalidated (quality_checked_at)
    WHERE jsonb_array_length(quality_flags) > 0;

-- Drop obsolete level column superseded by validator_tier
ALTER TABLE validators DROP COLUMN IF EXISTS level;

-- Admin flag on individual validator judgements
ALTER TABLE validation_queue ADD COLUMN IF NOT EXISTS flagged BOOLEAN NOT NULL DEFAULT FALSE;

-- Last login timestamp for validators
ALTER TABLE validators ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;

-- Site-wide admin broadcast banner (single row, id = 1)
CREATE TABLE IF NOT EXISTS site_banner (
    id          INTEGER     PRIMARY KEY DEFAULT 1,
    message     TEXT,
    active      BOOLEAN     NOT NULL DEFAULT FALSE,
    updated_by  TEXT,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO site_banner (id, message, active)
VALUES (1, NULL, FALSE) ON CONFLICT (id) DO NOTHING;

-- Flag reason stored alongside the flag (set when admin flags, cleared on unflag)
ALTER TABLE validation_queue ADD COLUMN IF NOT EXISTS flag_reason TEXT;

-- Validator inbox: system messages created when an admin flags a judgement with a reason
CREATE TABLE IF NOT EXISTS validator_messages (
    id           SERIAL      PRIMARY KEY,
    validator_id INTEGER     NOT NULL REFERENCES validators(id),
    subject      TEXT        NOT NULL,
    body         TEXT        NOT NULL,
    is_read      BOOLEAN     NOT NULL DEFAULT FALSE,
    sent_by      TEXT,
    sent_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Phase 3: two-way messaging
-- 'outbound' = admin → validator  |  'inbound' = validator → admin (reply)
ALTER TABLE validator_messages ADD COLUMN IF NOT EXISTS direction TEXT NOT NULL DEFAULT 'outbound';
-- links a reply to the message it responds to
ALTER TABLE validator_messages ADD COLUMN IF NOT EXISTS parent_id INTEGER REFERENCES validator_messages(id);
-- for inbound messages: has an admin read this reply yet?
ALTER TABLE validator_messages ADD COLUMN IF NOT EXISTS is_read_by_admin BOOLEAN NOT NULL DEFAULT FALSE;

-- Update screen: shown once per version to returning (onboarded) validators
ALTER TABLE validators ADD COLUMN IF NOT EXISTS last_seen_update INTEGER NOT NULL DEFAULT 0;

-- My Judgements: link flag messages back to the specific judgement that triggered them
ALTER TABLE validator_messages ADD COLUMN IF NOT EXISTS queue_id UUID REFERENCES validation_queue(queue_id);

-- Pool serving priority (single-row config). Lets admins bias which records are
-- served for validation — e.g. prioritise 'failed' replications from 2011–2021.
-- Disabled by default → serving stays fully random, exactly like before.
CREATE TABLE IF NOT EXISTS serving_config (
    id                INTEGER     PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    enabled           BOOLEAN     NOT NULL DEFAULT FALSE,
    priority_outcome  TEXT,                              -- 'failed' | 'successful' | 'mixed' | NULL
    priority_year_min INTEGER,
    priority_year_max INTEGER,
    priority_share    INTEGER     NOT NULL DEFAULT 70 CHECK (priority_share BETWEEN 0 AND 100),
    updated_by        TEXT,
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Seed the single row with the "failed · 2011–2021 · 70%" preset PRE-FILLED but
-- DISABLED, so turning it on applies that preset immediately.
INSERT INTO serving_config (id, enabled, priority_outcome, priority_year_min, priority_year_max, priority_share)
VALUES (1, FALSE, 'failed', 2011, 2021, 70)
ON CONFLICT (id) DO NOTHING;

-- OpenAlex work IDs (bare 'W…') carried alongside the DOIs for both the original (_o)
-- and replication (_r) papers. Populated from the extractor CSV going forward, and
-- backfilled from OpenAlex by DOI for existing rows (backfill_oa_work_ids.py).
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS oa_work_id_o TEXT;
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS oa_work_id_r TEXT;
ALTER TABLE validated   ADD COLUMN IF NOT EXISTS oa_work_id_o TEXT;
ALTER TABLE validated   ADD COLUMN IF NOT EXISTS oa_work_id_r TEXT;

-- Published-article DOI for preprint replications (validator-suggested, admin-verified)
-- and free-form alternative identifiers (admin-curated during review; comma separated —
-- another DOI, a different version, a meta paper). alt_identifier_r mirrors the
-- source_records column of the same name.
ALTER TABLE validation_queue ADD COLUMN IF NOT EXISTS doi_r_published  TEXT;
ALTER TABLE unvalidated      ADD COLUMN IF NOT EXISTS doi_r_published  TEXT;
ALTER TABLE validated        ADD COLUMN IF NOT EXISTS doi_r_published  TEXT;
ALTER TABLE unvalidated      ADD COLUMN IF NOT EXISTS alt_identifier_r TEXT;
ALTER TABLE validated        ADD COLUMN IF NOT EXISTS alt_identifier_r TEXT;

-- DOI-less originals (books, chapters, pre-DOI papers): the extractor marks them
-- 'no_doi' in doi_o_verification and ships doi_o = '' with identity in
-- oa_work_id_o / title_o / url_o (an OpenAlex link). NOTE: doi_o stays '' (never
-- NULL) on these rows — the validated natural key and its ON CONFLICT clause rely
-- on equality, and Postgres treats NULLs as never-equal in unique constraints.
ALTER TABLE record_metadata ADD COLUMN IF NOT EXISTS doi_o_verification TEXT;

-- Full-text provenance (flora-extractor #124). pdf_source is the acquisition tier
-- that supplied the document (arxiv, osf, openalex_oa, unpaywall_pdf, core, …);
-- parse_method is the parser whose output went to the LLM (grobid, pdfminer,
-- openalex_xml, …). Both blank on rows that never acquired or parsed a document.
-- These must exist before flora-extractor#124 merges: that side writes through
-- PostgREST, which rejects an entire insert when the payload names a column the
-- table lacks.
ALTER TABLE record_metadata ADD COLUMN IF NOT EXISTS pdf_source   TEXT;
ALTER TABLE record_metadata ADD COLUMN IF NOT EXISTS parse_method TEXT;

-- Extractor provenance and filter-engine lineage. work_id is the numeric
-- OpenAlex identity used to join a validated record back to routing and spend;
-- release_id belongs to the import run and is supplied by csv_to_db --release-id.
ALTER TABLE record_metadata ADD COLUMN IF NOT EXISTS work_id            BIGINT;
ALTER TABLE record_metadata ADD COLUMN IF NOT EXISTS release_id         TEXT;
ALTER TABLE record_metadata ADD COLUMN IF NOT EXISTS screen_categories  TEXT;
ALTER TABLE record_metadata ADD COLUMN IF NOT EXISTS outcome_reasoning  TEXT;
ALTER TABLE record_metadata ADD COLUMN IF NOT EXISTS outcome_llm_model  TEXT;
ALTER TABLE record_metadata ADD COLUMN IF NOT EXISTS bibtex_ref_o       TEXT;
ALTER TABLE record_metadata ADD COLUMN IF NOT EXISTS bibtex_ref_r       TEXT;

-- Backfill lineage for rows imported before work_id was stored. Prefer the
-- canonical bare id already on unvalidated, then the Stage-1 URL-form value.
UPDATE record_metadata m
   SET work_id = substring(COALESCE(u.oa_work_id_r, m.openalex_id_r, '') FROM 'W([0-9]+)')::BIGINT
  FROM unvalidated u
 WHERE u.record_id = m.record_id
   AND m.work_id IS NULL
   AND COALESCE(u.oa_work_id_r, m.openalex_id_r, '') ~ 'W[0-9]+';

CREATE INDEX IF NOT EXISTS record_metadata_work_id_idx
    ON record_metadata(work_id);
CREATE INDEX IF NOT EXISTS record_metadata_release_work_idx
    ON record_metadata(release_id, work_id);

-- ---------------------------------------------------------------------------
-- Reproduction outcomes: two independently coded axes, each with its own quote
-- ---------------------------------------------------------------------------
-- The FLoRA codebook settles the reproduction vocabulary as two independent coded
-- fields. A reproduction can fail computationally and still find the conclusion
-- robust, so each axis is validated separately and carries its own evidence. The
-- flat outcome is derived from the resolved axis pair.
--
-- Replications keep `outcome` / `outcome_quote` / `out_quote_source` unchanged;
-- `type` selects which shape applies.
--
-- Naming matches the codebook and the extractor CSV exactly: the field is
-- `outcome_computation`, its evidence keeps the adjective. Deliberately not tidied.
--
-- These columns land ahead of the UI on purpose. flora-extractor's own writer
-- pushes the six fields "once this side can accept them", and it goes through
-- PostgREST, which rejects an entire insert naming a column the table lacks — so
-- their arrival is gated on this statement, not on the validator interface.
DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY['unvalidated', 'validated'] LOOP
        EXECUTE format('ALTER TABLE %I '
            'ADD COLUMN IF NOT EXISTS outcome_computation            TEXT, '
            'ADD COLUMN IF NOT EXISTS outcome_computational_quote    TEXT, '
            'ADD COLUMN IF NOT EXISTS out_quote_computational_source TEXT, '
            'ADD COLUMN IF NOT EXISTS outcome_robustness             TEXT, '
            'ADD COLUMN IF NOT EXISTS outcome_robustness_quote       TEXT, '
            'ADD COLUMN IF NOT EXISTS out_quote_robust_source        TEXT', tbl);
    END LOOP;
END $$;

-- Consensus results, mirroring final_outcome / final_outcome_quote for the
-- replication shape. Each axis resolves independently: two validators can agree
-- on the computational verdict and disagree on robustness, and collapsing that
-- into one decision would discard the half they agreed on.
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS final_outcome_computation  TEXT;
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS final_computational_quote  TEXT;
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS final_computational_source TEXT;
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS final_outcome_robustness   TEXT;
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS final_robustness_quote     TEXT;
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS final_robustness_source    TEXT;

-- A validator correction per axis. validation_queue already carries a single
-- corrected_outcome_quote for the replication flow; reproductions need one pair
-- per axis so a correction on one does not overwrite the other's evidence.
ALTER TABLE validation_queue ADD COLUMN IF NOT EXISTS corrected_outcome_computation      TEXT;
ALTER TABLE validation_queue ADD COLUMN IF NOT EXISTS corrected_computational_quote      TEXT;
ALTER TABLE validation_queue ADD COLUMN IF NOT EXISTS corrected_computational_source     TEXT;
ALTER TABLE validation_queue ADD COLUMN IF NOT EXISTS corrected_outcome_robustness       TEXT;
ALTER TABLE validation_queue ADD COLUMN IF NOT EXISTS corrected_robustness_quote         TEXT;
ALTER TABLE validation_queue ADD COLUMN IF NOT EXISTS corrected_robustness_source        TEXT;
-- Where a replication's edited quote came from, as the validator said; NULL lets consensus detect it.
ALTER TABLE validation_queue ADD COLUMN IF NOT EXISTS corrected_out_quote_source         TEXT;

-- Vocabulary for the two axes. Kept in step with extractor_vocab.REPRODUCTION_*
-- by test_extractor_vocab.py. 'technical failure' is new and has no equivalent in
-- the old grid — the re-analysis was defeated by missing or unusable data/code,
-- which is the most common real reproduction outcome in economics. It is declared
-- here before the extractor emits it, so the first row carrying it imports rather
-- than tripping the drift check.
ALTER TABLE unvalidated DROP CONSTRAINT IF EXISTS unvalidated_outcome_computation_check;
ALTER TABLE unvalidated ADD CONSTRAINT unvalidated_outcome_computation_check
    CHECK (outcome_computation IS NULL OR outcome_computation IN (
        'computationally reproducible', 'computational issues', 'technical failure',
        'not checked', 'cannot_be_determined'));

ALTER TABLE unvalidated DROP CONSTRAINT IF EXISTS unvalidated_outcome_robustness_check;
ALTER TABLE unvalidated ADD CONSTRAINT unvalidated_outcome_robustness_check
    CHECK (outcome_robustness IS NULL OR outcome_robustness IN (
        'robust', 'robustness challenges', 'not checked', 'cannot_be_determined'));

-- Normalise empty strings to NULL. The seed/backfill below (and the trigger) key on
-- IS NULL, so a stray '' would be treated as 'already filled' and never get an id.
UPDATE unvalidated SET oa_work_id_o = NULL WHERE oa_work_id_o = '';
UPDATE unvalidated SET oa_work_id_r = NULL WHERE oa_work_id_r = '';
UPDATE validated   SET oa_work_id_o = NULL WHERE oa_work_id_o = '';

-- ---------------------------------------------------------------------------
-- validated pair identity: study numbers and doi_o/OpenAlex identity
-- ---------------------------------------------------------------------------
-- The natural key includes both papers and their within-paper study numbers, so
-- two pairs from the same papers no longer collapse when (for example) Study 1
-- and Study 2 are validated separately. Titles remain in the key as a fallback
-- for legacy rows that predate the study-number columns. doi_o is '' for EVERY
-- DOI-less original — books, chapters, pre-DOI papers — so two distinct originals
-- of one replication that also share a title produced an identical key, and the
-- upsert silently overwrote one with the other. csv_to_db flags that case for
-- review but cannot prevent it; the constraint is what has to change.
--
-- oa_work_id_o is the identity the extractor ships for these rows
-- (doi_o = '', oa_work_id_o = 'W2003152982'), so it replaces doi_o in the key when
-- there is no DOI. Expressed as a stored generated column rather than an
-- expression index so the constraint and every ON CONFLICT clause can name it.
--
-- COALESCE ends in '' deliberately: rows imported before the extractor shipped
-- oa_work_id_o have NULL there, and a NULL key column is never equal to itself in
-- a unique constraint — ON CONFLICT would stop matching and duplicates would
-- accumulate on every re-validation. Falling back to '' keeps those rows stable,
-- with study_o/title_o distinguishing the target where possible.
--
-- Not an issue for DOI-bearing rows: their identity is doi_o, and
-- clear_stale_oa_work_id() only nulls the work id when the effective DOI changes,
-- which for a DOI-less original ('' forever) never happens.
ALTER TABLE validated ADD COLUMN IF NOT EXISTS original_key TEXT
    GENERATED ALWAYS AS (COALESCE(NULLIF(doi_o, ''), oa_work_id_o, '')) STORED;

-- Swap the identity atomically. The old constraints, the title/study conversion,
-- and the replacement constraint are one PostgreSQL statement. If duplicates
-- make ADD CONSTRAINT fail, the whole DO statement rolls back: the old constraint
-- remains in place and application startup fails visibly instead of committing a
-- database with no conflict key. On the next start, the migration can be retried
-- after the duplicate rows have been resolved.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'validated_pair_identity_key') THEN
        ALTER TABLE validated DROP CONSTRAINT IF EXISTS validated_doi_r_study_r_doi_o_study_o_key;
        ALTER TABLE validated DROP CONSTRAINT IF EXISTS validated_doi_r_study_r_title_r_doi_o_study_o_title_o_key;
        ALTER TABLE validated DROP CONSTRAINT IF EXISTS validated_original_identity_key;

        UPDATE validated
           SET title_r = COALESCE(study_r, ''), study_r = ''
         WHERE title_r IS NULL;
        UPDATE validated
           SET title_o = COALESCE(study_o, ''), study_o = ''
         WHERE title_o IS NULL;

        ALTER TABLE validated ADD CONSTRAINT validated_pair_identity_key
            UNIQUE (doi_r, study_r, title_r, original_key, study_o, title_o);
    END IF;
END $$;
UPDATE validated   SET oa_work_id_r = NULL WHERE oa_work_id_r = '';

-- Seed the replication work ID from the extractor's record_metadata.openalex_id_r
-- (a full 'https://openalex.org/W…' URL → keep just the bare 'W…'). Idempotent: only
-- fills rows that don't already have one.
--
-- IMPORTANT: this schema re-runs on every startup, and record_metadata.openalex_id_r is
-- extraction-time data that is NEVER updated on a correction. So we must NOT re-seed a
-- replication whose DOI was corrected — the trigger deliberately NULLed its work id, and
-- re-seeding here would restore the STALE id for the old DOI. Rows with a changed doi_r
-- are left for backfill_oa_work_ids.py, which fetches by the corrected DOI.
UPDATE unvalidated u
   SET oa_work_id_r = substring(m.openalex_id_r FROM 'W[0-9]+')
  FROM record_metadata m
 WHERE m.record_id = u.record_id
   AND u.oa_work_id_r IS NULL
   AND (u.final_doi_r IS NULL OR u.final_doi_r = u.doi_r)
   AND m.openalex_id_r ~ 'W[0-9]+';

-- Option A: clear a stale work ID whenever the paper's effective DOI changes (a
-- correction), so the backfill re-fetches it for the new DOI. Centralised in a trigger
-- so every write path (consensus, admin resolve, assignment) is covered automatically.
CREATE OR REPLACE FUNCTION clear_stale_oa_work_id() RETURNS trigger AS $$
BEGIN
    IF COALESCE(NEW.final_doi_o, NEW.doi_o) IS DISTINCT FROM COALESCE(OLD.final_doi_o, OLD.doi_o) THEN
        NEW.oa_work_id_o := NULL;
    END IF;
    IF COALESCE(NEW.final_doi_r, NEW.doi_r) IS DISTINCT FROM COALESCE(OLD.final_doi_r, OLD.doi_r) THEN
        NEW.oa_work_id_r := NULL;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_clear_stale_oa_work_id ON unvalidated;
CREATE TRIGGER trg_clear_stale_oa_work_id
    BEFORE UPDATE ON unvalidated
    FOR EACH ROW EXECUTE FUNCTION clear_stale_oa_work_id();

-- Backfill EXISTING validated rows' work IDs from their unvalidated source (by
-- record_id). Rows validated AFTER the feature set these at insert time; this covers
-- rows validated before the feature existed, so the export (which reads validated) is
-- never blank for a paper whose id we already know. Idempotent: only fills NULLs, and
-- only from a non-NULL source (a source that was NULLed by a DOI correction is left for
-- the backfill to re-fetch, then this copies the corrected id on the next run).
UPDATE validated v
   SET oa_work_id_r = u.oa_work_id_r
  FROM unvalidated u
 WHERE u.record_id = v.record_id
   AND v.oa_work_id_r IS NULL
   AND u.oa_work_id_r IS NOT NULL;
UPDATE validated v
   SET oa_work_id_o = u.oa_work_id_o
  FROM unvalidated u
 WHERE u.record_id = v.record_id
   AND v.oa_work_id_o IS NULL
   AND u.oa_work_id_o IS NOT NULL;

-- ============================================================================
-- Entry-sheet source records (see sources.yml)
-- ============================================================================
-- One row per accepted row of the FLoRA entry sheets (replications /
-- reproductions). Populated by sync_sources.py.
--
-- INSERT-ONLY: a row is written the first time it is seen as accepted and is
-- never updated or deleted by the sync. Upstream sheet edits after that point
-- are ignored — this database is authoritative once a row lands, and changes
-- made in the web app never need to go back to the sheet.
--
-- Identity is the static UUID the sheet carries in its `id` column (written by
-- Apps Script, never regenerated, never reused). Keyed on (source, sheet_row_id)
-- so the two tabs can never collide even if their id spaces overlap.
--
-- Values are stored as the sheet has them — dirty DOIs and implausible years
-- included. Cleaning happens in the downstream transform, so a reviewer can see
-- and fix the real problem rather than having it silently normalised away.
CREATE TABLE IF NOT EXISTS source_records (
    record_id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),

    -- Identity
    source              TEXT        NOT NULL,   -- registry key: replications | reproductions;
                                                -- not sheets: validated | adjudicated | manual
    sheet_row_id        TEXT        NOT NULL,   -- static UUID from the sheet's id column
    display_id          TEXT        UNIQUE,     -- human-facing, e.g. REPL-000847
    type                TEXT        NOT NULL CHECK (type IN ('replication', 'reproduction')),

    -- Shared across both sheets
    ref_o               TEXT,
    doi_o               TEXT,
    url_o               TEXT,
    ref_r               TEXT,
    doi_r               TEXT,
    url_r               TEXT,
    abstract_r          TEXT,

    -- replications only (NULL on reproductions)
    outcome             TEXT,
    outcome_quote       TEXT,
    out_quote_source    TEXT,
    year_r              TEXT,       -- sheet's `year`; text because values are dirty (0, 2366)
    alt_identifier_o    TEXT,
    alt_identifier_r    TEXT,

    -- reproductions only (NULL on replications). The two outcome dimensions are
    -- kept unmerged; the single FLoRA `outcome` label is derived downstream.
    study_o                         TEXT,
    -- The field is `outcome_computation`; its evidence columns keep the adjective
    -- (`_computational_`). That mix is the FLoRA codebook's and the extractor CSV's,
    -- so it is matched rather than tidied — one name repo-wide beats a neater one
    -- that disagrees with both upstreams.
    outcome_computation             TEXT
        CONSTRAINT source_records_outcome_computation_check CHECK (
            outcome_computation IS NULL OR outcome_computation IN (
                'computationally reproducible', 'computational issues',
                'technical failure', 'not checked', 'cannot_be_determined'
            )
        ),
    outcome_computational_quote     TEXT,
    out_quote_computational_source  TEXT,
    outcome_robustness              TEXT
        CONSTRAINT source_records_outcome_robustness_check CHECK (
            outcome_robustness IS NULL OR outcome_robustness IN (
                'robust', 'robustness challenges', 'not checked',
                'cannot_be_determined'
            )
        ),
    outcome_robustness_quote        TEXT,
    out_quote_robust_source         TEXT,

    -- Merged from validation_status (replications) / validation (reproductions)
    validation_status   TEXT,

    -- Derived from OpenAlex by DOI (cache-backed). Cleared by trigger when the
    -- corresponding DOI is edited, so the backfill re-fetches for the new paper.
    oa_work_id_o        TEXT,
    oa_work_id_r        TEXT,

    -- Complete sheet row, verbatim, keys exactly as the header reads. Promoted
    -- columns above are a projection of this, never a replacement — so anything
    -- not promoted (prep_notes, quote validated, Coder, validator_notes, …) is
    -- still here and can be promoted later by backfill instead of re-download.
    raw                 JSONB,

    -- Duplicate detector: normalised doi_o + doi_r/url_r. NOT an identity key —
    -- only used to flag two different UUIDs describing the same paper.
    content_fingerprint TEXT,

    -- Review state (Stage 8). Stamped even when a save changes nothing, so
    -- "checked and correct" is distinguishable from "not yet checked".
    reviewed_by         TEXT,
    reviewed_at         TIMESTAMPTZ,
    version             INTEGER     NOT NULL DEFAULT 1,

    first_seen_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE (source, sheet_row_id)
);

CREATE INDEX IF NOT EXISTS idx_source_records_type       ON source_records (type);
-- Renamed from outcome_computational to match the codebook and the extractor CSV,
-- which both call the field `outcome_computation`. Guarded so the file stays
-- re-runnable: RENAME COLUMN errors both when the old name is already gone and
-- when the new one already exists.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_name = 'source_records' AND column_name = 'outcome_computational')
       AND NOT EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_name = 'source_records' AND column_name = 'outcome_computation')
    THEN
        ALTER TABLE source_records RENAME COLUMN outcome_computational TO outcome_computation;
    END IF;
END $$;

-- Canonicalise values that pre-date the codebook rename. Unknown historical
-- values are deliberately not erased: the NOT VALID constraints below block new
-- bad writes, while transform_sources.py reports old rows for manual correction.
UPDATE source_records
SET outcome_computation = CASE btrim(outcome_computation)
    WHEN '' THEN NULL
    WHEN 'computationally successful' THEN 'computationally reproducible'
    WHEN 'computation not checked' THEN 'not checked'
    ELSE btrim(outcome_computation)
END
WHERE outcome_computation IS NOT NULL;

UPDATE source_records
SET outcome_robustness = CASE btrim(outcome_robustness)
    WHEN '' THEN NULL
    WHEN 'robustness not checked' THEN 'not checked'
    ELSE btrim(outcome_robustness)
END
WHERE outcome_robustness IS NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'source_records_outcome_computation_check'
          AND conrelid = 'source_records'::regclass
    ) THEN
        ALTER TABLE source_records
        ADD CONSTRAINT source_records_outcome_computation_check CHECK (
            outcome_computation IS NULL OR outcome_computation IN (
                'computationally reproducible', 'computational issues',
                'technical failure', 'not checked', 'cannot_be_determined'
            )
        ) NOT VALID;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'source_records_outcome_robustness_check'
          AND conrelid = 'source_records'::regclass
    ) THEN
        ALTER TABLE source_records
        ADD CONSTRAINT source_records_outcome_robustness_check CHECK (
            outcome_robustness IS NULL OR outcome_robustness IN (
                'robust', 'robustness challenges', 'not checked',
                'cannot_be_determined'
            )
        ) NOT VALID;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_source_records_status     ON source_records (validation_status);
CREATE INDEX IF NOT EXISTS idx_source_records_reviewed   ON source_records (reviewed_at NULLS FIRST);
CREATE INDEX IF NOT EXISTS idx_source_records_fingerprint
    ON source_records (content_fingerprint) WHERE content_fingerprint IS NOT NULL;

-- Append-only edit history. reviewed_by/reviewed_at on the row carry the LAST
-- review for cheap rendering; this carries the full history.
CREATE TABLE IF NOT EXISTS source_record_edits (
    edit_id     UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    record_id   UUID        NOT NULL REFERENCES source_records(record_id) ON DELETE CASCADE,
    field       TEXT        NOT NULL,
    old_value   TEXT,
    new_value   TEXT,
    edited_by   TEXT        NOT NULL,   -- admin handle from _require_admin()
    edited_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    note        TEXT
);

CREATE INDEX IF NOT EXISTS idx_source_record_edits_record
    ON source_record_edits (record_id, edited_at DESC);

-- One row per sync run per source. Feeds the freshness banner above the grid —
-- without it nobody can tell whether the table is current, and stale-but-plausible
-- data is worse than obviously-broken data.
CREATE TABLE IF NOT EXISTS source_sync_runs (
    run_id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    source          TEXT        NOT NULL,
    started_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finished_at     TIMESTAMPTZ,
    status          TEXT        NOT NULL CHECK (status IN ('ok', 'unchanged', 'failed', 'skipped')),
    failure_reason  TEXT,               -- which gate failed, and why

    rows_fetched    INTEGER,
    rows_accepted   INTEGER,
    rows_inserted   INTEGER,
    rows_existing   INTEGER,
    rows_skipped    INTEGER,            -- blank sheet_row_id
    dup_ids         INTEGER,            -- same UUID twice within the sheet
    dup_fingerprints INTEGER,           -- same paper under two UUIDs

    payload_sha256  TEXT,               -- gate 6: identical hash => source skipped
    notes           TEXT
);

CREATE INDEX IF NOT EXISTS idx_source_sync_runs_recent
    ON source_sync_runs (source, started_at DESC);

-- Per-source display_id counters. Sequential, assigned once, never reused —
-- a raw UUID is unreadable aloud or in Slack, so rows also get REPL-000847.
-- Manual "Run pipeline" jobs from the admin panel. A click persists a queued row
-- here rather than running inline: a run takes minutes, which an HTTP
-- request cannot hold open, and a durable row survives the pod that accepted the
-- click. A PostgreSQL advisory lock (see source_sync_runner.py) elects one
-- executor across pods; this table is the queue, not the mutex.
--
-- Distinct from source_sync_runs: that records what one SOURCE did during a sync
-- (and is written by the nightly Action too). This records one RUN of the button,
-- with the complete console output.
-- Stable identity for rows of the FLoRA product.
--
-- transform_sources.py is a pure function of source_records — it derives outcomes,
-- cleans DOIs and deduplicates on every run. That makes its output reproducible but
-- ANONYMOUS: nothing in a produced row can be cited, and nothing links a row back to
-- the record it came from. This table supplies both.
--
-- Identity follows PROVENANCE, not content. A FLoRA row is "the same record" when it
-- derives from the same source_records row — so a reviewer correcting a DOI does not
-- silently mint a new id, which a doi_o|doi_r key would.
--
-- The transform collapses duplicates (it keeps the first row by display_id and drops
-- the rest), so one FLoRA row can come from several source records:
--   primary_source_record_id  the survivor — a real foreign key
--   merged_source_record_ids  the ones collapsed into it (no FK: Postgres cannot
--                             constrain array elements)
-- Bibliographic metadata per DOI, from OpenAlex. The cache behind the enrichment
-- columns of the FLoRA output contract (title/author/journal/year/volume/issue/
-- pages/language/oa_url/bibtex), which the R pipeline fetched from CrossRef,
-- OpenAlex and Unpaywall on every render.
--
-- A table rather than the JSON files the R side uses (oa_cache.json et al): CI, the
-- web app and every pod read the same rows, and a cache that lives in one process's
-- filesystem is re-fetched by everything else.
--
-- Keyed on the CLEANED doi (lowercase, bare), which is what transform_sources
-- produces and therefore what the join uses.
CREATE TABLE IF NOT EXISTS work_metadata (
    doi             TEXT PRIMARY KEY,
    oa_work_id      TEXT,
    title           TEXT,
    authors         TEXT,        -- display names, "; "-joined
    journal         TEXT,
    year            TEXT,        -- text: the column it feeds is text on both sides
    volume          TEXT,
    issue           TEXT,
    pages           TEXT,        -- "99-110"
    language        TEXT,
    oa_url          TEXT,
    bibtex_ref      TEXT,
    metadata_source TEXT NOT NULL DEFAULT 'openalex',
    -- A DOI OpenAlex does not hold. Recorded so it is not re-requested on every run;
    -- re-fetched only when the row is older than the refresh window.
    not_found       BOOLEAN NOT NULL DEFAULT FALSE,
    fetched_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_work_metadata_stale
    ON work_metadata (fetched_at) WHERE not_found;

-- Shared reference-provider cache, used by the web worker and nightly pipeline.
ALTER TABLE work_metadata ADD COLUMN IF NOT EXISTS apa_ref TEXT;
ALTER TABLE work_metadata ADD COLUMN IF NOT EXISTS abstract TEXT;
ALTER TABLE work_metadata ADD COLUMN IF NOT EXISTS authors_json TEXT;
ALTER TABLE work_metadata ADD COLUMN IF NOT EXISTS reference_checked_at TIMESTAMPTZ;
-- Advisory original-target screening. Refreshes never invalidate bibliography.
ALTER TABLE work_metadata ADD COLUMN IF NOT EXISTS work_type TEXT;
ALTER TABLE work_metadata ADD COLUMN IF NOT EXISTS work_type_checked_at TIMESTAMPTZ;

-- Size of the FLoRA product over time, one row per day.
--
-- Keyed on the DATE, not the run: several runs a day are normal (a sync, a manual
-- rebuild, the nightly job) and three points stacked on one day would say nothing.
-- The last run of a day wins, which is the value that stood at the end of it.
CREATE TABLE IF NOT EXISTS flora_dataset_history (
    recorded_on   DATE PRIMARY KEY,
    -- NULL on days seeded from source_records.first_seen_at: the product's size on
    -- a past date cannot be reconstructed, because the exclusion and dedup rules
    -- that produce it today did not exist then. A day before this pipeline ran can
    -- carry the size of the flora.csv published that day instead (measured_by).
    total_rows    INTEGER,
    -- NULL where a flora.csv version recorded no type (the old fred-data pipeline's
    -- before 13 Jan 2026): the split is unknown, not 0.
    replications  INTEGER DEFAULT 0,
    reproductions INTEGER DEFAULT 0,
    source_rows   INTEGER NOT NULL DEFAULT 0,   -- source_records behind the product
    recorded_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Where a day's total_rows came from: this pipeline's run, or the row count of the
-- flora.csv published that day in forrtproject/fred-data, for the days before this
-- pipeline existed (backfill_flora_history.py). 'fred-data' is the old fred-data
-- pipeline's root flora.csv, 11 Nov 2025 - 13 Jan 2026. 'flora.csv' is
-- output/flora.csv, from its first version on 20 Jan 2026: before the launch, from
-- the versions kept in pull request 102's history (to 15 Mar 2026) and then the
-- update log in fred-data's README.md (16 Mar - 20 May 2026); from the validator's
-- launch, from fred-data's git history. 14-19 Jan 2026 had no file and no count.
-- NULL on a row with a total means a pipeline run recorded before the column existed.
ALTER TABLE flora_dataset_history ADD COLUMN IF NOT EXISTS measured_by TEXT
    CHECK (measured_by IN ('pipeline', 'flora.csv', 'fred-data'));
-- 'fred-data' and the NULL split came later. Changed only while the table lacks
-- them, so a restart does not lock and re-check it every time.
DO $flora_dataset_history$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_constraint
               WHERE conname = 'flora_dataset_history_measured_by_check'
                 AND conrelid = 'flora_dataset_history'::regclass
                 AND pg_get_constraintdef(oid) NOT LIKE '%fred-data%') THEN
        ALTER TABLE flora_dataset_history DROP CONSTRAINT flora_dataset_history_measured_by_check;
        ALTER TABLE flora_dataset_history ADD CONSTRAINT flora_dataset_history_measured_by_check
            CHECK (measured_by IN ('pipeline', 'flora.csv', 'fred-data'));
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_name = 'flora_dataset_history' AND column_name = 'replications'
                 AND is_nullable = 'NO') THEN
        ALTER TABLE flora_dataset_history
            ALTER COLUMN replications DROP NOT NULL,
            ALTER COLUMN reproductions DROP NOT NULL;
    END IF;
END $flora_dataset_history$;

CREATE TABLE IF NOT EXISTS flora_records (
    flora_record_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    -- The source record's own display_id (REPL-000397, FRED-000001), copied once
    -- and pinned. No separate series: one namespace shared with the Source Records
    -- tab. Pinned rather than read live, because the primary source record can
    -- change underneath a row and an id must not move with it.
    flora_id                 TEXT UNIQUE NOT NULL,
    primary_source_record_id UUID NOT NULL UNIQUE
                                  REFERENCES source_records(record_id) ON DELETE CASCADE,
    merged_source_record_ids UUID[] NOT NULL DEFAULT '{}',
    -- type|doi_o|doi_r|url_r at the last refresh. Diagnostic only — never the
    -- identity, precisely because a DOI correction changes it.
    dedup_key                TEXT,
    first_seen_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- Set when a row stops appearing in the transform output (excluded, ruled a
    -- duplicate, or its source record was merged away). The id is never reused and
    -- the row is never deleted: a published id must keep resolving to what it meant.
    retired_at               TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_flora_records_live
    ON flora_records (flora_id) WHERE retired_at IS NULL;

-- Publication identity and position are pinned once, independently of corrected
-- DOIs and changing dedup survivors. Positions of retired records stay reserved.
ALTER TABLE flora_records ADD COLUMN IF NOT EXISTS export_id TEXT;
ALTER TABLE flora_records ADD COLUMN IF NOT EXISTS export_position BIGINT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_flora_export_id ON flora_records (export_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_flora_export_position ON flora_records (export_position);

-- Historical provenance survives changes in the current deduplication survivor.
ALTER TABLE flora_records ADD COLUMN IF NOT EXISTS historical_source_record_ids UUID[] NOT NULL DEFAULT '{}';
UPDATE flora_records f
   SET historical_source_record_ids = ARRAY(
       SELECT DISTINCT sid FROM unnest(f.historical_source_record_ids
          || ARRAY[f.primary_source_record_id] || f.merged_source_record_ids) sid
       ORDER BY sid)
 WHERE NOT (ARRAY[f.primary_source_record_id] || f.merged_source_record_ids)
           <@ f.historical_source_record_ids;

-- Complete prepared FLoRA rows, separate from source_records and its ID registry.
-- No source foreign key/cascade: a published record outlives its source record.
-- IDs come from the pinned publication registry or the supplied reference CSV.
CREATE TABLE IF NOT EXISTS flora_data (
    id TEXT PRIMARY KEY,
    id_md5 TEXT GENERATED ALWAYS AS (md5(id)) STORED,
    doi_o TEXT,
    alt_identifier_o TEXT,
    doi_o_hash TEXT,
    title_o TEXT,
    author_o TEXT,
    journal_o TEXT,
    year_o TEXT,
    volume_o TEXT,
    issue_o TEXT,
    pages_o TEXT,
    apa_ref_o TEXT,
    bibtex_ref_o TEXT,
    url_o TEXT,
    language_o TEXT,
    doi_r TEXT,
    alt_identifier_r TEXT,
    doi_r_hash TEXT,
    title_r TEXT,
    author_r TEXT,
    journal_r TEXT,
    year_r TEXT,
    volume_r TEXT,
    issue_r TEXT,
    pages_r TEXT,
    apa_ref_r TEXT,
    bibtex_ref_r TEXT,
    url_r TEXT,
    language_r TEXT,
    oa_url_o TEXT,
    oa_url_r TEXT,
    outcome TEXT,
    outcome_quote TEXT,
    outcome_quote_source TEXT,
    type TEXT,
    source TEXT,
    export_position BIGINT NOT NULL UNIQUE CHECK (export_position > 0),
    extra_fields JSONB NOT NULL DEFAULT '{}',
    record_version BIGINT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    retired_at TIMESTAMPTZ,
    CONSTRAINT flora_data_id_not_blank CHECK (btrim(id) <> '' AND id = btrim(id)),
    CONSTRAINT flora_data_hash_unique UNIQUE (id_md5)
);
CREATE INDEX IF NOT EXISTS idx_flora_data_doi_o_normalized ON flora_data
    (regexp_replace(lower(btrim(doi_o)), '^(https?://)?(dx\.)?doi\.org/|^doi:\s*', ''));
CREATE INDEX IF NOT EXISTS idx_flora_data_doi_r_normalized ON flora_data
    (regexp_replace(lower(btrim(doi_r)), '^(https?://)?(dx\.)?doi\.org/|^doi:\s*', ''));
CREATE INDEX IF NOT EXISTS idx_flora_data_titles ON flora_data USING GIN
    (to_tsvector('simple', coalesce(title_o, '') || ' ' || coalesce(title_r, '')));
CREATE INDEX IF NOT EXISTS idx_flora_data_active_order ON flora_data (export_position)
    WHERE retired_at IS NULL;

CREATE TABLE IF NOT EXISTS flora_data_metadata (
    singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    columns JSONB NOT NULL,
    snapshot_sha256 TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION protect_flora_data_identity() RETURNS trigger AS $$
BEGIN
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.export_position IS DISTINCT FROM OLD.export_position THEN
        RAISE EXCEPTION 'FLoRA id and publication position are permanent';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_flora_data_identity ON flora_data;
CREATE TRIGGER trg_flora_data_identity BEFORE UPDATE ON flora_data
    FOR EACH ROW EXECUTE FUNCTION protect_flora_data_identity();

CREATE OR REPLACE FUNCTION protect_flora_registry_identity() RETURNS trigger AS $$
BEGIN
    IF NEW.flora_record_id IS DISTINCT FROM OLD.flora_record_id
       OR NEW.flora_id IS DISTINCT FROM OLD.flora_id
       OR (OLD.export_id IS NOT NULL AND NEW.export_id IS DISTINCT FROM OLD.export_id)
       OR (OLD.export_position IS NOT NULL AND NEW.export_position IS DISTINCT FROM OLD.export_position) THEN
        RAISE EXCEPTION 'Registered FLoRA IDs and publication positions are permanent';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_flora_registry_identity ON flora_records;
CREATE TRIGGER trg_flora_registry_identity BEFORE UPDATE ON flora_records
    FOR EACH ROW EXECUTE FUNCTION protect_flora_registry_identity();

CREATE OR REPLACE FUNCTION protect_source_record_identity() RETURNS trigger AS $$
BEGIN
    IF NEW.record_id IS DISTINCT FROM OLD.record_id
       OR (OLD.display_id IS NOT NULL AND NEW.display_id IS DISTINCT FROM OLD.display_id) THEN
        RAISE EXCEPTION 'Source record IDs are permanent';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_source_record_identity ON source_records;
CREATE TRIGGER trg_source_record_identity BEFORE UPDATE ON source_records
    FOR EACH ROW EXECUTE FUNCTION protect_source_record_identity();

CREATE OR REPLACE FUNCTION prevent_flora_identity_deletion() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'Permanent identities in % cannot be deleted or truncated; retire records instead', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_flora_data_no_delete ON flora_data;
CREATE TRIGGER trg_flora_data_no_delete BEFORE DELETE ON flora_data
    FOR EACH ROW EXECUTE FUNCTION prevent_flora_identity_deletion();
DROP TRIGGER IF EXISTS trg_flora_data_no_truncate ON flora_data;
CREATE TRIGGER trg_flora_data_no_truncate BEFORE TRUNCATE ON flora_data
    FOR EACH STATEMENT EXECUTE FUNCTION prevent_flora_identity_deletion();
DROP TRIGGER IF EXISTS trg_flora_registry_no_delete ON flora_records;
CREATE TRIGGER trg_flora_registry_no_delete BEFORE DELETE ON flora_records
    FOR EACH ROW EXECUTE FUNCTION prevent_flora_identity_deletion();
DROP TRIGGER IF EXISTS trg_flora_registry_no_truncate ON flora_records;
CREATE TRIGGER trg_flora_registry_no_truncate BEFORE TRUNCATE ON flora_records
    FOR EACH STATEMENT EXECUTE FUNCTION prevent_flora_identity_deletion();
DROP TRIGGER IF EXISTS trg_source_records_no_delete ON source_records;
CREATE TRIGGER trg_source_records_no_delete BEFORE DELETE ON source_records
    FOR EACH ROW EXECUTE FUNCTION prevent_flora_identity_deletion();
DROP TRIGGER IF EXISTS trg_source_records_no_truncate ON source_records;
CREATE TRIGGER trg_source_records_no_truncate BEFORE TRUNCATE ON source_records
    FOR EACH STATEMENT EXECUTE FUNCTION prevent_flora_identity_deletion();

-- Changes made to FLoRA records (flora_edits.py), one row per save — the FLoRA
-- counterpart of admin_decisions for website records: who, when, each field changed
-- as [before, after], and a note on each of those changes (`notes`, by field; a
-- restore carries one `note`). The `before` values are the original entries.
-- Source records are never edited; a save rewrites the record's row in flora_data
-- at once, and every build re-applies the corrections of each record's newest row,
-- because the pipeline rebuilds flora_data from the source records.
--
-- `corrections` holds every correction in force once the row was made (field ->
-- value; NULL is a deliberately blank field), so the record can be restored to the
-- state of any row. A restore is itself a row (action 'restore', restored_from the
-- change restored, or NULL for the derived values before any change).
--
-- Keyed on the permanent published id: flora_data.id, which is the registry's
-- export_id. It references the registry rather than flora_data because a row can be
-- corrected before it is first published (a missing title keeps it out). Append-only.
CREATE TABLE IF NOT EXISTS flora_record_changes (
    change_id     BIGSERIAL   PRIMARY KEY,
    export_id     TEXT        NOT NULL REFERENCES flora_records(export_id),
    changed_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    admin_id      INTEGER,
    admin_handle  TEXT        NOT NULL,
    action        TEXT        NOT NULL CHECK (action IN ('edit', 'restore', 'confirm')),
    note          TEXT,
    changes       JSONB       NOT NULL DEFAULT '{}'::jsonb,
    corrections   JSONB       NOT NULL DEFAULT '{}'::jsonb,
    restored_from BIGINT      REFERENCES flora_record_changes(change_id),
    notes         JSONB       NOT NULL DEFAULT '{}'::jsonb
);
-- A note on each field's change came after the table did; databases created
-- before it get the column here.
ALTER TABLE flora_record_changes
    ADD COLUMN IF NOT EXISTS notes JSONB NOT NULL DEFAULT '{}'::jsonb;
-- 'confirm' came later too: an editor settling an outcome clash by confirming the
-- outcome shown (flora_edits.confirm_outcome). Replaced only while it lacks it, so
-- a restart does not lock and re-check the table every time.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_constraint
               WHERE conname = 'flora_record_changes_action_check'
                 AND pg_get_constraintdef(oid) NOT LIKE '%confirm%') THEN
        ALTER TABLE flora_record_changes DROP CONSTRAINT flora_record_changes_action_check;
        ALTER TABLE flora_record_changes ADD CONSTRAINT flora_record_changes_action_check
            CHECK (action IN ('edit', 'restore', 'confirm'));
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_flora_record_changes_record
    ON flora_record_changes (export_id, change_id DESC);

CREATE OR REPLACE FUNCTION prevent_flora_change_rewrite() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'flora_record_changes is append-only: restore a change instead of editing the log';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_flora_record_changes_append_only ON flora_record_changes;
CREATE TRIGGER trg_flora_record_changes_append_only BEFORE UPDATE OR DELETE ON flora_record_changes
    FOR EACH ROW EXECUTE FUNCTION prevent_flora_change_rewrite();
DROP TRIGGER IF EXISTS trg_flora_record_changes_no_truncate ON flora_record_changes;
CREATE TRIGGER trg_flora_record_changes_no_truncate BEFORE TRUNCATE ON flora_record_changes
    FOR EACH STATEMENT EXECUTE FUNCTION prevent_flora_change_rewrite();

CREATE TABLE IF NOT EXISTS source_sync_jobs (
    job_id       UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    trigger      TEXT        NOT NULL CHECK (trigger IN ('admin', 'cli')),
    requested_by TEXT,
    status       TEXT        NOT NULL
                             CHECK (status IN ('queued', 'running', 'success', 'failed')),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at   TIMESTAMPTZ,
    finished_at  TIMESTAMPTZ,
    log_text     TEXT        NOT NULL DEFAULT ''
);

-- The dispatcher polls for queued work every few seconds, and queue_run() checks
-- for an active job on every click.
CREATE INDEX IF NOT EXISTS idx_source_sync_jobs_active
    ON source_sync_jobs (created_at) WHERE status IN ('queued', 'running');

CREATE INDEX IF NOT EXISTS idx_source_sync_jobs_recent
    ON source_sync_jobs (created_at DESC);

-- Per-run artifacts survive restarts and are shared between web/worker pods.
ALTER TABLE source_sync_jobs ADD COLUMN IF NOT EXISTS artifact_csv TEXT;
ALTER TABLE source_sync_jobs ADD COLUMN IF NOT EXISTS recovery_csv TEXT;
ALTER TABLE source_sync_jobs ADD COLUMN IF NOT EXISTS report_json JSONB;
ALTER TABLE source_sync_jobs ADD COLUMN IF NOT EXISTS report_markdown TEXT;

CREATE TABLE IF NOT EXISTS source_display_counters (
    source      TEXT    PRIMARY KEY,
    -- Stores the LAST value handed out, not the next one: _next_display_id
    -- returns the post-increment value. A reader taking "next" at face value
    -- would reissue the id just used and collide on the display_id index.
    last_value  INTEGER NOT NULL DEFAULT 1
);

-- Editing a DOI in the web app makes the derived OpenAlex work id point at the
-- wrong paper. Same guard the unvalidated table already has (trg_clear_stale_oa_work_id).
CREATE OR REPLACE FUNCTION clear_stale_source_oa_work_id() RETURNS trigger AS $$
BEGIN
    IF NEW.doi_o IS DISTINCT FROM OLD.doi_o THEN
        NEW.oa_work_id_o := NULL;
    END IF;
    IF NEW.doi_r IS DISTINCT FROM OLD.doi_r THEN
        NEW.oa_work_id_r := NULL;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_clear_stale_source_oa_work_id ON source_records;
CREATE TRIGGER trg_clear_stale_source_oa_work_id
    BEFORE UPDATE ON source_records
    FOR EACH ROW EXECUTE FUNCTION clear_stale_source_oa_work_id();

-- ============================================================================
-- Source records: duplicate resolution + transform rule tables (phase 4)
-- ============================================================================

-- A paper can arrive under two different sheet UUIDs (re-entered rather than
-- copied). The sync flags these via content_fingerprint but never blocks the
-- insert; a human decides here, and the transform honours the decision.
ALTER TABLE source_records ADD COLUMN IF NOT EXISTS duplicate_status TEXT
    CHECK (duplicate_status IN ('distinct', 'duplicate'));
ALTER TABLE source_records ADD COLUMN IF NOT EXISTS duplicate_of UUID
    REFERENCES source_records(record_id);
ALTER TABLE source_records ADD COLUMN IF NOT EXISTS duplicate_reviewed_by TEXT;
ALTER TABLE source_records ADD COLUMN IF NOT EXISTS duplicate_reviewed_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_source_records_dupstatus
    ON source_records (duplicate_status) WHERE content_fingerprint IS NOT NULL;

-- Rows dropped from the transform output. Replaces the exclusions sheet and the
-- hardcoded manual_exclusion_dois list in the R notebook: these are decisions,
-- not data, and changing one should not require editing R.
CREATE TABLE IF NOT EXISTS transform_exclusions (
    exclusion_id UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    doi_r        TEXT,
    url_r        TEXT,
    reason       TEXT        NOT NULL,
    added_by     TEXT,
    added_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- Replaced by transform_exclusions_keyed, below.
    CHECK (doi_r IS NOT NULL OR url_r IS NOT NULL)
);

-- Step 9b of the R notebook: COS entries a one-off LLM validation judged NOT to be
-- genuine self-identified replications — meta-papers, conceptual extensions,
-- alternative-theory tests. Those are keyed on the PAIR, not on doi_r alone: the
-- same replication DOI can be a valid entry against a different original.
--
-- NULL doi_o keeps the original meaning: exclude on doi_r/url_r regardless of which
-- original it is paired with.
ALTER TABLE transform_exclusions ADD COLUMN IF NOT EXISTS doi_o TEXT;


CREATE INDEX IF NOT EXISTS idx_transform_exclusions_doi ON transform_exclusions (lower(doi_r));
CREATE INDEX IF NOT EXISTS idx_transform_exclusions_url ON transform_exclusions (lower(url_r));

-- The FLoRA record an admin excluded from the FLoRA tab (flora_exclusions.py), by both
-- of its IDs: the rows of one exclusion share them and added_at, and are listed and
-- restored together. NULL for the rows the exclusions sync writes and for rows added
-- by a script. The build does not read them.
ALTER TABLE transform_exclusions ADD COLUMN IF NOT EXISTS flora_id TEXT;
ALTER TABLE transform_exclusions ADD COLUMN IF NOT EXISTS export_id TEXT;

-- "This record only" (flora_exclusions.py): one row per source row a record is built
-- from, whatever its source, keyed on that row rather than on identifiers. The build
-- drops these rows first (transform_sources.py, step 0). entry_record_id, for a row
-- validated on this website, is its entry (unvalidated.record_id, the row's
-- raw->>'record_id'): the row a resolve in Entries writes for the same entry is
-- dropped too. Such a row has no doi_o, doi_r or url_r, so whatever matches on those
-- (step 3, the saves' exclusion checks, a website not yet on this code) passes it by.
ALTER TABLE transform_exclusions ADD COLUMN IF NOT EXISTS source_record_id UUID;
ALTER TABLE transform_exclusions ADD COLUMN IF NOT EXISTS entry_record_id UUID;
CREATE UNIQUE INDEX IF NOT EXISTS idx_transform_exclusions_source_record
    ON transform_exclusions (source_record_id) WHERE source_record_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_transform_exclusions_entry_record
    ON transform_exclusions (entry_record_id) WHERE entry_record_id IS NOT NULL;
-- A row names identifiers, or one source row and nothing else. Replaces the unnamed
-- CHECK the table was created with (doi_r or url_r present), once: only while the
-- named one is missing, so a restart does not lock and re-check the table each time.
DO $$
DECLARE
    old_check name;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conrelid = 'transform_exclusions'::regclass
                     AND conname = 'transform_exclusions_keyed') THEN
        FOR old_check IN
            SELECT conname FROM pg_constraint
            WHERE conrelid = 'transform_exclusions'::regclass AND contype = 'c'
              AND regexp_replace(pg_get_constraintdef(oid), '[()[:space:]]', '', 'g')
                  = 'CHECKdoi_rISNOTNULLORurl_rISNOTNULL'
        LOOP
            EXECUTE format('ALTER TABLE transform_exclusions DROP CONSTRAINT %I', old_check);
        END LOOP;
        ALTER TABLE transform_exclusions ADD CONSTRAINT transform_exclusions_keyed CHECK (
            (source_record_id IS NULL AND entry_record_id IS NULL
             AND (doi_r IS NOT NULL OR url_r IS NOT NULL))
            OR (source_record_id IS NOT NULL
                AND doi_o IS NULL AND doi_r IS NULL AND url_r IS NULL));
    END IF;
END $$;

-- Who excluded a record in the FLoRA tab and who restored it, kept for good: a restore
-- deletes the transform_exclusions rows, and security_events are pruned after a year.
-- One row per action, written in the same transaction as the action by
-- flora_exclusions.py; never updated or deleted. `exclusions` holds the rows the action
-- added or deleted (doi_o, doi_r, url_r; on a restore also their reason, added_by and
-- added_at, so who excluded it stays known). `records` are the FLoRA IDs it took out
-- (excluded) or brought back (restored). `note` is the restore's optional note.
CREATE TABLE IF NOT EXISTS flora_exclusion_log (
    log_id      UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    action      TEXT        NOT NULL CHECK (action IN ('excluded', 'restored')),
    flora_id    TEXT,
    export_id   TEXT,
    scope       TEXT,
    exclusions  JSONB       NOT NULL DEFAULT '[]'::jsonb,
    reason      TEXT,
    note        TEXT,
    records     TEXT[]      NOT NULL DEFAULT '{}',
    done_by     TEXT        NOT NULL,
    done_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_flora_exclusion_log_done ON flora_exclusion_log (done_at DESC);
-- The loop at the end would enable it too; said here so the table never depends on it.
ALTER TABLE flora_exclusion_log ENABLE ROW LEVEL SECURITY;

-- Admin rulings on preprint/publication duplicate pairs, made in the FLoRA tab.
-- Same vocabulary as cache/confirmed_preprint_duplicates.csv, relative to the pair
-- as stored here: keep_1 keeps doi_1, keep_2 keeps doi_2, keep_both = not the same
-- paper. For the same pair a ruling here wins over the file.
CREATE TABLE IF NOT EXISTS preprint_dedup_decisions (
    pair_key    TEXT        PRIMARY KEY,   -- preprint_dedup.pair_key(doi_1, doi_2)
    side        TEXT        NOT NULL,
    doi_1       TEXT        NOT NULL,
    doi_2       TEXT        NOT NULL,
    action      TEXT        NOT NULL CHECK (action IN ('keep_1', 'keep_2', 'keep_both')),
    -- Copied from the candidate when ruled on: a keep_1/keep_2 ruling drops the
    -- losing row before detection runs, so the pair is never detected again and
    -- the decided list would otherwise have nothing but two DOIs to show.
    doi_o_group TEXT,
    title_1     TEXT,
    title_2     TEXT,
    note        TEXT,
    decided_by  TEXT        NOT NULL,
    decided_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Replication outcome spellings drift between sources. Mapped at transform time
-- rather than stored, so fixing a spelling is a row here and a re-run, never a
-- migration over stored data.
CREATE TABLE IF NOT EXISTS outcome_alias (
    raw_value       TEXT PRIMARY KEY,
    canonical_value TEXT NOT NULL
);

INSERT INTO outcome_alias (raw_value, canonical_value) VALUES
    ('successful',      'successful'),
    ('failed',          'failed'),
    ('mixed',           'mixed'),
    ('uninformative',   'uninformative'),
    -- The website stores this for a replication: "Can't tell" on a record with no
    -- extracted outcome, and consensus when no answer settles one. Unmapped, one
    -- such record stopped the whole export (2026-11-26).
    ('cannot_be_determined', 'cannot_be_determined'),
    ('unclear',         'cannot_be_determined'),
    ('descriptive',     'descriptive only'),
    ('descriptive only','descriptive only'),
    -- The flawed category: the result held statistically but the authors flag a
    -- methodological problem that undermines it. A category in its own right, not
    -- a flavour of 'successful' and not 'mixed'. It arrives under three spellings
    -- — the extractor writes the first, the entry sheets the other two — so all
    -- three normalise onto the extractor's, matching extractor_vocab.py.
    ('statistically_successful_but_flawed',                'statistically successful but flawed'),
    ('statistically successful but flawed',                'statistically successful but flawed'),
    ('statistically_successful_but_fundamentally_flawed',  'statistically successful but flawed')
ON CONFLICT (raw_value) DO UPDATE SET canonical_value = EXCLUDED.canonical_value;

-- Rows seeded before the flawed category existed mapped these onto 'mixed'.
-- ON CONFLICT above leaves an existing row alone, so correct them explicitly.
UPDATE outcome_alias SET canonical_value = 'statistically successful but flawed'
 WHERE raw_value IN (
    'statistically_successful_but_flawed',
    'statistically successful but flawed',
    'statistically_successful_but_fundamentally_flawed');

-- reproduction_outcome_map is GONE. It derived a single FLoRA label from
-- (computational, robustness), and that derivation is what the codebook removed:
-- the two axes are independent, so no single label can carry both. Its output was
-- lossy in a way rows could not recover from — ('not checked', 'not checked')
-- became a bare 'cannot_be_determined', and the three 'failed' rows discarded the
-- robustness verdict entirely.
--
-- Both pipelines now export the axes as themselves: transform_sources adds them to
-- FLORA_COLUMNS, and csv_to_db/consensus write them to unvalidated and validated.
DROP TABLE IF EXISTS reproduction_outcome_map;

-- ============================================================================
-- Source records: correctness fixes found in review
-- ============================================================================

-- content_fingerprint must move when a reviewer corrects a DOI. Computing it in
-- Python at insert time froze it to the pre-edit strings, which both hid real
-- duplicates and left false flags a reviewer could act on by marking a good row
-- 'duplicate' (removing it from the transform). The database now owns it, for
-- the same reason trg_clear_stale_source_oa_work_id exists.
-- These mirror _norm_doi / _norm_url / _fingerprint in sync_sources.py.
CREATE OR REPLACE FUNCTION source_norm_doi(v TEXT) RETURNS TEXT AS $$
    SELECT CASE WHEN v IS NULL THEN '' ELSE
        regexp_replace(
            regexp_replace(
                regexp_replace(lower(btrim(v)), '^https?://(dx\.)?doi\.org/', ''),
            '^doi:\s*', ''),
        '\s.*$', '')
    END;
$$ LANGUAGE sql IMMUTABLE;

CREATE OR REPLACE FUNCTION source_norm_url(v TEXT) RETURNS TEXT AS $$
    SELECT CASE WHEN v IS NULL THEN '' ELSE
        rtrim(
            regexp_replace(
                regexp_replace(lower(btrim(v)), '^https?://', ''),
            '^www\.', ''),
        '/')
    END;
$$ LANGUAGE sql IMMUTABLE;

CREATE OR REPLACE FUNCTION source_content_fingerprint(p_doi_o TEXT, p_doi_r TEXT, p_url_r TEXT)
RETURNS TEXT AS $$
DECLARE l TEXT; r TEXT;
BEGIN
    l := source_norm_doi(p_doi_o);
    r := source_norm_doi(p_doi_r);
    IF r = '' THEN r := source_norm_url(p_url_r); END IF;
    IF l = '' AND r = '' THEN RETURN NULL; END IF;
    RETURN md5(l || '|' || r);
END;
$$ LANGUAGE plpgsql IMMUTABLE;

CREATE OR REPLACE FUNCTION set_source_content_fingerprint() RETURNS trigger AS $$
BEGIN
    NEW.content_fingerprint := source_content_fingerprint(NEW.doi_o, NEW.doi_r, NEW.url_r);
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_set_source_content_fingerprint ON source_records;
CREATE TRIGGER trg_set_source_content_fingerprint
    BEFORE INSERT OR UPDATE OF doi_o, doi_r, url_r ON source_records
    FOR EACH ROW EXECUTE FUNCTION set_source_content_fingerprint();

UPDATE source_records
   SET content_fingerprint = source_content_fingerprint(doi_o, doi_r, url_r)
 WHERE content_fingerprint IS DISTINCT FROM source_content_fingerprint(doi_o, doi_r, url_r);

-- Nothing previously stopped two rows from each being marked a duplicate of the
-- other. transform_sources.py excludes every 'duplicate' row and does not follow
-- chains, so that combination deleted the paper from the FLoRA dataset outright.
ALTER TABLE source_records DROP CONSTRAINT IF EXISTS source_records_duplicate_coherent;
ALTER TABLE source_records ADD CONSTRAINT source_records_duplicate_coherent CHECK (
       (duplicate_status IS NULL       AND duplicate_of IS NULL)
    OR (duplicate_status = 'distinct'  AND duplicate_of IS NULL)
    OR (duplicate_status = 'duplicate' AND duplicate_of IS NOT NULL)
);

ALTER TABLE source_records DROP CONSTRAINT IF EXISTS source_records_not_self_duplicate;
ALTER TABLE source_records ADD CONSTRAINT source_records_not_self_duplicate
    CHECK (duplicate_of IS NULL OR duplicate_of <> record_id);

-- Migration for databases created before the column was named honestly. Guarded
-- because db_schema.sql is re-executed by init_db() on every app start.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_name = 'source_display_counters' AND column_name = 'next_value')
    THEN
        ALTER TABLE source_display_counters RENAME COLUMN next_value TO last_value;
    END IF;
END $$;

-- ON DELETE CASCADE destroyed the append-only history along with its parent row —
-- exactly backwards for an audit trail, whose whole purpose is to outlive the
-- record. display_id is denormalised so history stays readable if a row is gone.
ALTER TABLE source_record_edits DROP CONSTRAINT IF EXISTS source_record_edits_record_id_fkey;
ALTER TABLE source_record_edits ADD COLUMN IF NOT EXISTS display_id TEXT;

UPDATE source_record_edits e
   SET display_id = s.display_id
  FROM source_records s
 WHERE s.record_id = e.record_id AND e.display_id IS NULL;

-- ============================================================================
-- Extractor maintenance: durable run history and reservation exclusion
-- ============================================================================

-- The web app runs the nightly sync -> orphan report -> retire routine and lets
-- admins start it (or one of the first two stages) by hand. Every run keeps its
-- complete log here, never deleted, so the history survives pod replacement and
-- a move to another server. Admin requests remain queued here until a polling
-- worker claims them, and a replacement pod can resume abandoned work.
-- 'cleanup' remains in the CHECK only for the history of runs of the orphan
-- cleanup stage, which was removed on 2026-09-30.
CREATE TABLE IF NOT EXISTS extractor_maintenance_runs (
    run_id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    trigger         TEXT        NOT NULL
                                CHECK (trigger IN ('scheduled', 'admin', 'cli')),
    requested_stage TEXT        NOT NULL
                                CHECK (requested_stage IN ('full', 'sync', 'find', 'cleanup')),
    requested_by    TEXT,
    status          TEXT        NOT NULL
                                CHECK (status IN (
                                    'queued', 'running', 'success',
                                    'warning', 'blocked', 'failed'
                                )),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at      TIMESTAMPTZ,
    finished_at     TIMESTAMPTZ,
    -- Written after every stage, not only at finalization. PENDING/FAILED newest
    -- attempts therefore block downstream manual stages after a process restart.
    stage_status    JSONB       NOT NULL DEFAULT '{}'::jsonb,
    -- Also carries run-scoped Part 1/2 completion flags, source_sync/find_run_id
    -- links, the retire summary, per-stage durations, and archive_file/
    -- archive_sha256 of Part 1 imported. The retire stage acts only when the file
    -- it just read hashes to that recorded digest: a run ID alone would let a
    -- replacement pod holding an older CSV pass the gate.
    safety_report   JSONB       NOT NULL DEFAULT '{}'::jsonb,
    log_text        TEXT        NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_extractor_maintenance_runs_recent
    ON extractor_maintenance_runs (created_at DESC);

-- Prevent two queued/running history reservations. The authoritative live-
-- process mutex is the session-level PostgreSQL advisory lock held by
-- extractor_maintenance.py for the complete pipeline lifetime.
CREATE UNIQUE INDEX IF NOT EXISTS uq_extractor_maintenance_one_active
    ON extractor_maintenance_runs ((1))
    WHERE status IN ('queued', 'running');

-- Every extracted.csv the sync imported, kept whole (gzip) and keyed by sha256.
-- The orphan report and the retire stage read the exact bytes a run imported, and
-- each run counts what the new CSV added and dropped against the last one. They
-- used to live only in EXTRACTOR_DATA_DIR, which a Railway redeploy emptied: every
-- nightly sync from 2026-09-13 to 2026-09-30 blocked (a removal limit, since
-- removed, needed them). The database outlives the container and moves with the
-- data, so the pipeline stores each snapshot here and restores it when the
-- working directory has lost it. Unchanged nightly downloads add nothing.
-- source_commit is the flora-extractor commit the CSV was read at. Only the newest
-- EXTRACTOR_SNAPSHOTS_KEPT (default 10, ~4 MB each) are kept; every older one is
-- still that commit in flora-extractor's git history.
CREATE TABLE IF NOT EXISTS extractor_snapshots (
    sha256        TEXT        PRIMARY KEY CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    archive_file  TEXT        NOT NULL,
    source_commit TEXT,
    byte_size     INTEGER     NOT NULL,
    content_gzip  BYTEA       NOT NULL,
    first_run_id  UUID,
    stored_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()   -- last stored or re-imported
);

-- ── Auto-validation, self-approval and the admin decision log ─────────────────
-- Two agreeing validators skip admin review when the AI sanity check agrees too
-- and one of them is Trusted or Senior, or both are experienced (see
-- consensus_engine.auto_validation_rule). The rule that let a record through is
-- kept with it, so auto-validated records can be listed, reported and sent back.
-- A validated record an admin never checked is auto-validated. Before these rules
-- consensus did that too (at first for every agreement, later only a Senior's),
-- without the AI check; those records have no rule recorded.
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS auto_validated_rule TEXT;
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS auto_validated_at   TIMESTAMPTZ;

-- The validator account of the person behind an admin account. An admin who
-- validated an entry may decide it only when the other validator agreed with
-- them; without this link nobody can tell. Two admin accounts may share one.
ALTER TABLE admins ADD COLUMN IF NOT EXISTS validator_id INTEGER
    REFERENCES validators(id) ON DELETE SET NULL;

-- Every admin decision on an entry: who, when, and which stored values it
-- changed ({column: [before, after]}). Approving and editing used to overwrite the
-- values the validators agreed on without a trace. No foreign key: the log
-- outlives the record.
CREATE TABLE IF NOT EXISTS admin_decisions (
    decision_id   BIGSERIAL   PRIMARY KEY,
    record_id     UUID        NOT NULL,
    decided_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    admin_id      INTEGER,
    admin_handle  TEXT,
    action        TEXT        NOT NULL,
    status_before TEXT,
    status_after  TEXT,
    changes       JSONB       NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_admin_decisions_record
    ON admin_decisions (record_id, decided_at DESC);
-- What a decision was, beyond its action: a withdrawal's scope and reason
-- ({"scope": "wrong_original" | "duplicate" | "not_replication", "reason": …}, and
-- "withdrawn_with" on the other pairs of an article withdrawn whole). The import
-- reads the scope: only a wrong original is re-opened when the extractor ships
-- another (csv_to_db._removed_original_was_replaced).
ALTER TABLE admin_decisions ADD COLUMN IF NOT EXISTS detail JSONB NOT NULL DEFAULT '{}'::jsonb;

-- ── Source Records: rows of records that are no longer validated ──────────────
-- A validated record that leaves the validated set (sent back, rejected, merged)
-- is not removed from Source Records but marked deleted: it stops feeding the
-- FLoRA build (transform_sources.load), and its row and display id stay, reserved,
-- as a record of what was there. sync_validated.py also marks a row deleted when
-- the record was validated again under a new row (every admin edit replaces the
-- validated row), naming the row that replaced it.
ALTER TABLE source_records ADD COLUMN IF NOT EXISTS deleted_at     TIMESTAMPTZ;
ALTER TABLE source_records ADD COLUMN IF NOT EXISTS deleted_reason TEXT;

CREATE OR REPLACE FUNCTION retire_validated_source_row() RETURNS trigger AS $$
BEGIN
    -- Run at commit: an edit deletes the validated row and inserts a new one in
    -- the same transaction, and only a record left with none has gone.
    IF NOT EXISTS (SELECT 1 FROM validated WHERE record_id = OLD.record_id) THEN
        UPDATE source_records
           SET deleted_at = NOW(),
               deleted_reason = 'The record is no longer validated.',
               version = version + 1,
               updated_at = NOW()
         WHERE source = 'validated'
           AND sheet_row_id = OLD.validated_record_id::text
           AND deleted_at IS NULL;
    END IF;
    RETURN NULL;
END
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_retire_validated_source_row ON validated;
CREATE CONSTRAINT TRIGGER trg_retire_validated_source_row
    AFTER DELETE ON validated
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION retire_validated_source_row();

-- Records retired because flora-extractor stopped shipping their pair_id: the
-- original changed (a new pair_id), the work was set aside, or routing dropped it.
-- The extractor lists them in data/retired_pairs.csv; `csv_to_db.py --retire`
-- removes only untouched ones (status 'unvalidated', no queue slot shown or
-- judged, no assignment, no validated row) and archives each here WHOLE first, so
-- a retirement is auditable and reversible. An archive table rather than a new
-- validation_status value: status is read by dozens of queries (serving, counts,
-- admin filters, consensus), several as NOT IN lists that would silently count a
-- 'retired' record as open work. No FK to unvalidated: the source row is gone.
CREATE TABLE IF NOT EXISTS retired_records (
    id                  BIGSERIAL   PRIMARY KEY,
    record_id           UUID        NOT NULL,
    pair_id             TEXT        NOT NULL,
    reason              TEXT        NOT NULL,
    detail              TEXT,
    superseded_by       TEXT,
    manifest_retired_at TEXT,
    manifest_release    TEXT,
    unvalidated_row     JSONB       NOT NULL,
    metadata_row        JSONB,
    queue_rows          JSONB       NOT NULL DEFAULT '[]'::jsonb,
    skip_rows           JSONB       NOT NULL DEFAULT '[]'::jsonb,
    retired_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    retired_by          TEXT        NOT NULL DEFAULT 'csv_to_db --retire'
);
CREATE INDEX IF NOT EXISTS retired_records_pair_id_idx ON retired_records(pair_id);
CREATE INDEX IF NOT EXISTS retired_records_record_id_idx ON retired_records(record_id);

-- ── FLoRA entry checks: what the checks found in the stored dataset ────────────
-- The website's scheduler runs the pipeline's checks (validate_flora, the
-- structural part; validate_flora_network, the network part) over the stored
-- dataset and keeps each finding here, by FLoRA record (entry_checks.py). The
-- pipeline still writes its report files; these tables are the website's own copy,
-- which the FLoRA tab shows. The checks only report: they never change data.
--
-- One row per check run. counts holds the numbers (findings by level and check,
-- how many were new, re-opened and resolved); notes holds what a person should read
-- about the run (a network budget that ran out, a check that could not run).
-- dataset_revision is the stored dataset's revision the run checked
-- (flora_store.dataset_revision): a structural run is due when it has moved.
CREATE TABLE IF NOT EXISTS flora_check_runs (
    run_id           BIGSERIAL   PRIMARY KEY,
    part             TEXT        NOT NULL CHECK (part IN ('structural', 'network')),
    started_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finished_at      TIMESTAMPTZ,
    -- 'incomplete': a network run that left targets unanswered (a budget, a
    -- download that failed). It stored what it found and closed only what it checked.
    -- 'abandoned': the process running it ended first (a pod replaced mid-run).
    status           TEXT        NOT NULL
                                 CHECK (status IN ('running', 'finished', 'incomplete',
                                                   'failed', 'abandoned')),
    dataset_revision TEXT,
    counts           JSONB       NOT NULL DEFAULT '{}'::jsonb,
    notes            JSONB       NOT NULL DEFAULT '[]'::jsonb,
    error            TEXT
);
CREATE INDEX IF NOT EXISTS idx_flora_check_runs_recent
    ON flora_check_runs (part, run_id DESC);

-- One row per finding, keyed on validate_flora.finding_key: (check, FLoRA IDs,
-- column, value). The key stays the same while the value it flagged does, so a
-- finding stays open from run to run; once the value changes the run no longer
-- finds it and resolves it, and a new value is a new finding. A finding found again
-- after it was resolved is re-opened under its key, keeping first_seen_at.
-- The dismissal (a person's "Not a problem", from the FLoRA tab) belongs to the key
-- too: re-opening never clears it, and no run writes it.
CREATE TABLE IF NOT EXISTS flora_check_findings (
    finding_key     TEXT        PRIMARY KEY,
    part            TEXT        NOT NULL CHECK (part IN ('structural', 'network')),
    check_code      TEXT        NOT NULL,
    level           TEXT        NOT NULL CHECK (level IN ('problem', 'possible_problem')),
    flora_ids       TEXT[]      NOT NULL,
    column_name     TEXT,
    value           TEXT,
    detail          TEXT,
    first_seen_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_run_id     BIGINT      REFERENCES flora_check_runs(run_id),
    resolved_at     TIMESTAMPTZ,                 -- NULL while open
    resolved_run_id BIGINT      REFERENCES flora_check_runs(run_id),
    dismissed_at    TIMESTAMPTZ,
    dismissed_by    TEXT,
    dismiss_note    TEXT
);
-- A FLoRA record's findings (flora_ids @> ARRAY[id]), and the open ones by check.
CREATE INDEX IF NOT EXISTS idx_flora_check_findings_records
    ON flora_check_findings USING GIN (flora_ids);
CREATE INDEX IF NOT EXISTS idx_flora_check_findings_open
    ON flora_check_findings (part, check_code) WHERE resolved_at IS NULL;

-- ── Wrong paper, no replacement: no outcome to judge ───────────────────────────
-- A validator who marks an original wrong and names no other answers no outcome
-- check. Additive: the constraint only widens, so existing rows stay valid. A
-- rollback is not harmless, though. The previous release's _checks_agree and
-- _corrections_agree count two 'not_applicable' answers as agreement, and its
-- _resolve_final keeps the extracted original and outcome, so such a record can reach
-- consensus_reached and be published with the original both validators called wrong.
-- After a rollback, run the check in docs/PROJECT.md, "Wrong paper, no replacement".
ALTER TABLE validation_queue DROP CONSTRAINT IF EXISTS validation_queue_outcome_check_check;
ALTER TABLE validation_queue ADD CONSTRAINT validation_queue_outcome_check_check
    CHECK (outcome_check IN ('correct', 'incorrect', 'not_applicable'));

-- ── Additional originals ──────────────────────────────────────────────────────
-- A replication or reproduction can have more originals than the extractor
-- coded. An admin adds each one as a record of its own (origin
-- 'admin_extra_original'), linked to the extractor record it extends. Its own
-- record_id because every path that re-publishes a record deletes its validated
-- rows by record_id first: a row sharing the parent's would be wiped by the next
-- approve or resolve. pair_id stays NULL, so the extractor sync (import, re-key,
-- retire), which keys on pair_id, never sees these records. They have no queue
-- slots, so they are never served and consensus never runs on them.
--
-- inherits_outcome: the record publishes its parent's type, outcome and quotes,
-- and follows them when the parent is re-published (extra_originals.sync_children).
-- The replication side (DOI, title, abstract, links) always follows the parent.
-- Defaults keep flora-extractor's PostgREST inserts working unchanged.
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS origin TEXT NOT NULL DEFAULT 'extractor';
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS parent_record_id UUID REFERENCES unvalidated(record_id);
ALTER TABLE unvalidated ADD COLUMN IF NOT EXISTS inherits_outcome BOOLEAN NOT NULL DEFAULT FALSE;
-- Guarded rather than dropped and re-added, so a restart does not re-scan the table.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'unvalidated_origin_shape') THEN
        ALTER TABLE unvalidated ADD CONSTRAINT unvalidated_origin_shape CHECK (
            (origin = 'extractor' AND parent_record_id IS NULL AND NOT inherits_outcome)
         OR (origin = 'admin_extra_original' AND parent_record_id IS NOT NULL
             AND parent_record_id <> record_id AND pair_id IS NULL));
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_unvalidated_parent_record
    ON unvalidated (parent_record_id) WHERE parent_record_id IS NOT NULL;

-- Other originals a validator suggested with a judgement ("This study has more than
-- one original"), one row each. An admin turns a suggestion into a record above, or
-- dismisses it. queue_id is NULL for an assignment judgement, which has no queue
-- row. Written leniently: a suggestion can never make a judgement fail.
CREATE TABLE IF NOT EXISTS extra_original_suggestions (
    suggestion_id      BIGSERIAL   PRIMARY KEY,
    record_id          UUID        NOT NULL REFERENCES unvalidated(record_id),
    queue_id           UUID        REFERENCES validation_queue(queue_id) ON DELETE SET NULL,
    validator_id       INTEGER     REFERENCES validators(id) ON DELETE SET NULL,
    validator_name     TEXT,
    position           SMALLINT    NOT NULL DEFAULT 0,
    doi_o              TEXT,       -- the bare DOI, when the validator gave one
    url_o              TEXT,       -- the link, when it was not a DOI
    title_o            TEXT,       -- title or free-text reference
    study_o            TEXT,
    note               TEXT,
    status             TEXT        NOT NULL DEFAULT 'open'
                                   CHECK (status IN ('open', 'accepted', 'dismissed')),
    resolved_record_id UUID,       -- the record it became; no FK, the log outlives it
    resolved_by        TEXT,
    resolved_at        TIMESTAMPTZ,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (COALESCE(NULLIF(btrim(doi_o), ''), NULLIF(btrim(url_o), ''),
                    NULLIF(btrim(title_o), '')) IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_extra_original_suggestions_record
    ON extra_original_suggestions (record_id, status);

-- ── Records added by hand ─────────────────────────────────────────────────────
-- A replication or reproduction that no source holds, added by an admin in the
-- FLoRA tab (manual_records.py). Every save projects it into source_records, in
-- the same transaction, as source 'manual' with a display id MAN-000001, the way
-- approved answers are published as ADJ- rows. From there the build treats it as
-- any other source row, except that transform_sources.load() puts these rows last:
-- one with another record's identifiers is absorbed into it and only fills blanks,
-- and one that is already a FLoRA record keeps it against rows arriving later.
-- Withdrawn, never deleted: the source row is marked deleted, and a restore brings
-- back the same row and id. Once the registry knows it under a FLoRA ID, its own or
-- that of the record it is absorbed into, the entry is frozen and that record is
-- corrected in the FLoRA tab (flora_edits.py). Neither
-- the note nor the admin's name is published. study_r is left out on purpose: the
-- build reads no such column, so it would never reach FLoRA.
CREATE TABLE IF NOT EXISTS manual_records (
    manual_id        UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    type             TEXT        NOT NULL CHECK (type IN ('replication', 'reproduction')),
    -- The columns transform_sources.load() reads, cleaned at save.
    ref_o            TEXT,
    doi_o            TEXT,
    url_o            TEXT,
    study_o          TEXT,
    alt_identifier_o TEXT,
    ref_r            TEXT,
    doi_r            TEXT,
    url_r            TEXT,
    year_r           TEXT,
    abstract_r       TEXT,
    alt_identifier_r TEXT,
    outcome          TEXT,
    outcome_quote    TEXT,
    out_quote_source TEXT,
    -- Checked against the vocabulary before saving; source_records' own CHECKs
    -- are the backstop.
    outcome_computation            TEXT,
    outcome_computational_quote    TEXT,
    out_quote_computational_source TEXT,
    outcome_robustness             TEXT,
    outcome_robustness_quote       TEXT,
    out_quote_robust_source        TEXT,
    note             TEXT        NOT NULL,   -- where it comes from, why it is added; never published
    -- The admin said it is a different study from the record it matched; the
    -- source row was then ruled 'distinct' (source_records_service.resolve_duplicate).
    keep_distinct    BOOLEAN     NOT NULL DEFAULT FALSE,
    status           TEXT        NOT NULL DEFAULT 'active'
                                 CHECK (status IN ('active', 'withdrawn')),
    -- Set by the form when it opens: a repeated submit returns the entry already
    -- saved instead of adding it twice.
    client_token     TEXT        UNIQUE,
    source_record_id UUID        UNIQUE REFERENCES source_records(record_id),
    display_id       TEXT        UNIQUE,     -- MAN-000001, copied at the first projection
    created_by_id    INTEGER,                -- no FK: the entry outlives the admin account
    created_by       TEXT        NOT NULL,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_by       TEXT,
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    withdrawn_by     TEXT,
    withdrawn_at     TIMESTAMPTZ,
    withdrawn_reason TEXT,
    version          INTEGER     NOT NULL DEFAULT 1,
    CONSTRAINT manual_records_outcome_shape CHECK (
        (type = 'replication' AND outcome_computation IS NULL AND outcome_robustness IS NULL)
     OR (type = 'reproduction' AND outcome IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_manual_records_status
    ON manual_records (status, created_at DESC);

-- One row per create, edit, withdraw or restore: who, when, each field changed as
-- [before, after], and the note. Append-only.
CREATE TABLE IF NOT EXISTS manual_record_events (
    event_id     BIGSERIAL   PRIMARY KEY,
    manual_id    UUID        NOT NULL REFERENCES manual_records(manual_id),
    display_id   TEXT,
    occurred_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    admin_id     INTEGER,
    admin_handle TEXT        NOT NULL,
    action       TEXT        NOT NULL CHECK (action IN ('create', 'edit', 'withdraw', 'restore')),
    changes      JSONB       NOT NULL DEFAULT '{}'::jsonb,
    note         TEXT
);
CREATE INDEX IF NOT EXISTS idx_manual_record_events_record
    ON manual_record_events (manual_id, event_id DESC);

CREATE OR REPLACE FUNCTION prevent_manual_event_rewrite() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'manual_record_events is append-only';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_manual_record_events_append_only ON manual_record_events;
CREATE TRIGGER trg_manual_record_events_append_only BEFORE UPDATE OR DELETE ON manual_record_events
    FOR EACH ROW EXECUTE FUNCTION prevent_manual_event_rewrite();
DROP TRIGGER IF EXISTS trg_manual_record_events_no_truncate ON manual_record_events;
CREATE TRIGGER trg_manual_record_events_no_truncate BEFORE TRUNCATE ON manual_record_events
    FOR EACH STATEMENT EXECUTE FUNCTION prevent_manual_event_rewrite();
-- Withdrawn, never deleted (the guard is defined with the FLoRA registry's above).
DROP TRIGGER IF EXISTS trg_manual_records_no_delete ON manual_records;
CREATE TRIGGER trg_manual_records_no_delete BEFORE DELETE ON manual_records
    FOR EACH ROW EXECUTE FUNCTION prevent_flora_identity_deletion();
DROP TRIGGER IF EXISTS trg_manual_records_no_truncate ON manual_records;
CREATE TRIGGER trg_manual_records_no_truncate BEFORE TRUNCATE ON manual_records
    FOR EACH STATEMENT EXECUTE FUNCTION prevent_flora_identity_deletion();

-- ── Sheet edits: imported rows whose sheet row changed after import ───────────
-- sync_sources.py is insert-only: a row is stored once and later edits in the sheet
-- never reach source_records. So that an edit is not silently lost, every sync that
-- passes its gates compares each imported row's current sheet values with `raw`, the
-- row as imported (sheet_drift.py), and keeps one finding per differing cell here.
-- Source Records > Sheet edits lists them; an admin takes the sheet's value into the
-- FLoRA record (an ordinary correction, flora_edits.py) or keeps FLoRA's value with
-- a note. Neither the sheet nor source_records is ever written by this feature.
--
-- One row per check of a source. payload_sha256 and rules_version let an unchanged
-- sheet skip a check whose answer cannot have changed; counts are new, reopened,
-- changed, resolved, open, missing and ambiguous; notes say what a check left out
-- (a mass deletion above the missing-row cap).
CREATE TABLE IF NOT EXISTS sheet_drift_runs (
    drift_run_id   BIGSERIAL   PRIMARY KEY,
    source         TEXT        NOT NULL,
    sync_run_id    UUID        REFERENCES source_sync_runs(run_id),
    checked_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    payload_sha256 TEXT        NOT NULL,
    rules_version  INTEGER     NOT NULL,
    rows_compared  INTEGER     NOT NULL,
    counts         JSONB       NOT NULL DEFAULT '{}'::jsonb,
    notes          JSONB       NOT NULL DEFAULT '[]'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_sheet_drift_runs_recent
    ON sheet_drift_runs (source, drift_run_id DESC);

-- One row per (sheet row, column) that differs from the import, kept across runs: a
-- later check refreshes it, resolves it once the cell is back to the imported value,
-- and re-opens it if it changes again (first_seen_at and any decision are kept).
-- sheet_column '' is the whole row: kind 'missing', the UUID is gone from the sheet.
-- Values are verbatim; the comparison normalises them (sheet_drift.normalise). A
-- "Keep FLoRA value" decision (kept_*) holds only while value_in_sheet still equals
-- kept_sheet_value: a later edit of the cell asks again. No run writes kept_*.
CREATE TABLE IF NOT EXISTS sheet_drift_findings (
    finding_id            BIGSERIAL   PRIMARY KEY,
    record_id             UUID        NOT NULL REFERENCES source_records(record_id) ON DELETE CASCADE,
    source                TEXT        NOT NULL,
    sheet_row_id          TEXT        NOT NULL,
    sheet_column          TEXT        NOT NULL,   -- header as the sheet reads it; '' = whole row
    record_column         TEXT,                   -- source_records column it is promoted to
    kind                  TEXT        NOT NULL CHECK (kind IN ('edited', 'not_accepted', 'missing')),
    value_at_import       TEXT,
    value_in_sheet        TEXT,                   -- as last fetched; NULL for a missing row
    sheet_row_number      INTEGER,                -- 1-based row in the tab when last seen
    first_seen_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_drift_run_id     BIGINT      REFERENCES sheet_drift_runs(drift_run_id),
    resolved_at           TIMESTAMPTZ,
    resolved_drift_run_id BIGINT      REFERENCES sheet_drift_runs(drift_run_id),
    kept_at               TIMESTAMPTZ,
    kept_by               TEXT,
    kept_note             TEXT,
    kept_sheet_value      TEXT,
    UNIQUE (source, sheet_row_id, sheet_column)
);
CREATE INDEX IF NOT EXISTS idx_sheet_drift_open
    ON sheet_drift_findings (source) WHERE resolved_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_sheet_drift_record
    ON sheet_drift_findings (record_id);
-- The loop below would enable it too; said here so the tables never depend on it.
ALTER TABLE sheet_drift_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE sheet_drift_findings ENABLE ROW LEVEL SECURITY;

-- A validator an admin marked as a FLoRA contributor (Validator Stats), when and by
-- which admin. NULL flora_contributor_at = not a contributor. Nothing is sent on
-- the mark; who set or cleared it is also kept in security_events.
ALTER TABLE validators ADD COLUMN IF NOT EXISTS flora_contributor_at TIMESTAMPTZ;
ALTER TABLE validators ADD COLUMN IF NOT EXISTS flora_contributor_by TEXT;

-- ── Row-level security ────────────────────────────────────────────────────────
-- Every table in public that this role owns has it on, including any added later: a
-- table with no policy then answers only its owner and roles that bypass RLS, not an
-- API role that reaches the schema. The app connects as the owner, and owners bypass
-- RLS (no FORCE here), so it is unaffected. A table of another owner, or one belonging
-- to an extension, is left alone: ALTER TABLE would fail on the first, and boot must
-- not fail over a table this application does not manage.
DO $$
DECLARE
    open_table regclass;
BEGIN
    FOR open_table IN
        SELECT c.oid::regclass
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relkind IN ('r', 'p')
          AND NOT c.relrowsecurity
          AND pg_get_userbyid(c.relowner) = current_user
          AND NOT EXISTS (
              SELECT 1 FROM pg_depend d
              WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e'
          )
    LOOP
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', open_table);
    END LOOP;
END
$$;
