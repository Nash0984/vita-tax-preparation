-- Reject notice clock (Pub 5838 chapter 6: tell the taxpayer within 24 hours).
--
-- rejected_at is set when the MeF acknowledgement settles a return as rejected.
-- reject_notice_due_at is rejected_at plus 24 hours. reject_notice_advised_at is
-- set when staff record that the taxpayer was told. Rows rejected before this
-- migration keep NULL in all three, which the application reads as overdue
-- rather than inventing a time.

ALTER TABLE jawn_vita_efile_diy.federal_tax_returns
  ADD COLUMN IF NOT EXISTS rejected_at timestamp,
  ADD COLUMN IF NOT EXISTS reject_notice_due_at timestamp,
  ADD COLUMN IF NOT EXISTS reject_notice_advised_at timestamp,
  ADD COLUMN IF NOT EXISTS reject_notice_advised_by text;
