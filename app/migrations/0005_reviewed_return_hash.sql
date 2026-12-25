-- The fingerprint (SHA-256) of the return as the quality reviewer approved it.
--
-- The e-file queue compares it with the return as it stands, so a return
-- changed after review must be reviewed again before it can be filed. A
-- review stored before this migration has no fingerprint and so must be
-- repeated; no agency runs this product yet, so no filed return is affected.

ALTER TABLE jawn_vita_efile_diy.ero_attestations
  ADD COLUMN IF NOT EXISTS reviewed_return_hash text;
