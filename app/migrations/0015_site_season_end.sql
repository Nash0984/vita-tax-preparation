-- Stage 7: optional per-site filing-season end timestamp used as retain_until
-- for seasonal tables (Form 8879 ceremonies/requests, SSN blind index/lookups,
-- and 2026 encrypted client answers). Nullable for backwards compatibility.
ALTER TABLE jawn_vita_efile_diy.vita_sites
  ADD COLUMN IF NOT EXISTS season_ends_at timestamptz;
