-- Form 8879 on a married filing jointly return: the spouse's signature.
--
-- The spouse signs the same return snapshot as the taxpayer, through a second
-- signature request. The ceremony row keeps that request id, the signing time
-- and the typed name, the same way it keeps the taxpayer's. NULL on a single
-- filer's row. The ERO step and the transmission gate read these for a joint
-- return, so a ceremony without a spouse signature never counts as complete.

ALTER TABLE jawn_vita_efile_diy.form8879_ceremonies
  ADD COLUMN IF NOT EXISTS spouse_signature_request_id text
    REFERENCES jawn_vita_efile_diy.form8879_signature_requests (id),
  ADD COLUMN IF NOT EXISTS spouse_signed_at timestamptz,
  ADD COLUMN IF NOT EXISTS spouse_typed_name text;
