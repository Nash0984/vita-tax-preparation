-- Align persisted VITA role identifiers with the canonical product role names.
-- Authorization and qualification policy remain unchanged; historical audit
-- rows are intentionally immutable and are not rewritten.

ALTER TABLE jawn_vita_efile_diy.volunteer_site_assignments
  DROP CONSTRAINT volunteer_assignment_role;

UPDATE jawn_vita_efile_diy.users
SET role = CASE role
      WHEN 'volunteer_preparer' THEN 'vita_preparer'
      WHEN 'quality_reviewer' THEN 'vita_quality_reviewer'
      WHEN 'site_coordinator' THEN 'vita_site_coordinator'
    END,
    session_version = session_version + 1,
    updated_at = now()
WHERE role IN ('volunteer_preparer', 'quality_reviewer', 'site_coordinator');

UPDATE jawn_vita_efile_diy.volunteer_site_assignments
SET role = CASE role
      WHEN 'volunteer_preparer' THEN 'vita_preparer'
      WHEN 'quality_reviewer' THEN 'vita_quality_reviewer'
      WHEN 'site_coordinator' THEN 'vita_site_coordinator'
    END,
    updated_at = now()
WHERE role IN ('volunteer_preparer', 'quality_reviewer', 'site_coordinator');

ALTER TABLE jawn_vita_efile_diy.volunteer_site_assignments
  ADD CONSTRAINT volunteer_assignment_role
  CHECK (role IN ('vita_preparer', 'vita_quality_reviewer', 'vita_site_coordinator'));