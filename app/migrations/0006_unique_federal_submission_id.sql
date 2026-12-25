-- Different federal returns must never share a MeF submission ID. PostgreSQL
-- permits multiple NULLs, so drafts don't need an ID until being sent.
CREATE UNIQUE INDEX fed_return_submission_id_unique
  ON jawn_vita_efile_diy.federal_tax_returns (submission_id);
