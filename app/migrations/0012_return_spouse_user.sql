-- Joint returns: the spouse's own taxpayer account (Pub 5838 5-5, both spouses sign).
--
-- spouse_user_id names the account allowed to give the spouse signature on a
-- married_joint return. NULL means no spouse is linked, which the e-file gate
-- reads as not ready. Staff set it through the spouse link step, which also
-- voids earlier approvals.

ALTER TABLE jawn_vita_efile_diy.federal_tax_returns
  ADD COLUMN IF NOT EXISTS spouse_user_id text;
