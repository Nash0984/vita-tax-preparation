-- IRC 7216 consent details for taxpayer consents to use or disclose tax
-- return information (26 CFR 301.7216-3; Rev. Proc. 2013-14).
--
-- Each 'use' or 'disclosure' consent names the preparer, the purpose and the
-- information covered, carries the taxpayer's typed signature and an end
-- date, and records when the taxpayer was given a copy. A disclosure consent
-- also names the recipient.
--
-- A 'use' or 'disclosure' row stored before this migration has none of these
-- details. It is not a valid IRC 7216 consent, but it stays as a record and
-- its taxpayer can still revoke it (an UPDATE re-checks the row). So the
-- checks exempt a row granted before this migration ran with every detail
-- column empty. The cutoff is the time this migration runs, written into the
-- checks as a literal, so every row granted later must carry its details.
-- Older rows meet the checks, so the checks are validated at the end.

ALTER TABLE jawn_vita_efile_diy.consent_records
  ADD COLUMN IF NOT EXISTS preparer_name text,
  ADD COLUMN IF NOT EXISTS purpose text,
  ADD COLUMN IF NOT EXISTS recipient_name text,
  ADD COLUMN IF NOT EXISTS information_covered text,
  ADD COLUMN IF NOT EXISTS expires_at timestamp,
  ADD COLUMN IF NOT EXISTS signed_name text,
  ADD COLUMN IF NOT EXISTS copy_given_at timestamp;

DO $migration$
DECLARE
  -- A row from before this migration: granted earlier, no detail stored.
  stored_before text := format(
    $sql$(granted_at < %L::timestamp
      AND preparer_name IS NULL AND purpose IS NULL AND recipient_name IS NULL
      AND information_covered IS NULL AND expires_at IS NULL
      AND signed_name IS NULL AND copy_given_at IS NULL)$sql$,
    -- Every row before 0004 got granted_at from the column default, now()
    -- in the session time zone; localtimestamp is that same value now.
    localtimestamp
  );
BEGIN
  EXECUTE format(
    $sql$ALTER TABLE jawn_vita_efile_diy.consent_records
      ADD CONSTRAINT consent_records_taxpayer_consent_details
      CHECK (
        consent_type NOT IN ('use', 'disclosure')
        OR %s
        OR (
          NULLIF(btrim(preparer_name), '') IS NOT NULL
          AND NULLIF(btrim(purpose), '') IS NOT NULL
          AND NULLIF(btrim(information_covered), '') IS NOT NULL
          AND NULLIF(btrim(signed_name), '') IS NOT NULL
          AND expires_at IS NOT NULL
          AND expires_at > granted_at
          AND copy_given_at IS NOT NULL
          AND user_id IS NOT NULL
        )
      ) NOT VALID$sql$,
    stored_before
  );
  EXECUTE format(
    $sql$ALTER TABLE jawn_vita_efile_diy.consent_records
      ADD CONSTRAINT consent_records_disclosure_recipient
      CHECK (
        consent_type <> 'disclosure'
        OR %s
        OR NULLIF(btrim(recipient_name), '') IS NOT NULL
      ) NOT VALID$sql$,
    stored_before
  );
END
$migration$;

ALTER TABLE jawn_vita_efile_diy.consent_records
  ADD CONSTRAINT consent_records_recipient_only_on_disclosure
  CHECK (recipient_name IS NULL OR consent_type = 'disclosure') NOT VALID;

ALTER TABLE jawn_vita_efile_diy.consent_records
  VALIDATE CONSTRAINT consent_records_taxpayer_consent_details;
ALTER TABLE jawn_vita_efile_diy.consent_records
  VALIDATE CONSTRAINT consent_records_disclosure_recipient;
ALTER TABLE jawn_vita_efile_diy.consent_records
  VALIDATE CONSTRAINT consent_records_recipient_only_on_disclosure;
