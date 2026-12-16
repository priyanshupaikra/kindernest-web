-- Xorbay Play School PostgreSQL Row-Level Security (RLS) Setup
-- Run after initial Prisma migration. App DB role must NOT have BYPASSRLS.

DO $$
DECLARE
  tbl TEXT;
  tenant_tables TEXT[] := ARRAY[
    'memberships', 'rooms', 'programs', 'students', 'guardianships',
    'approved_pickups', 'allergies', 'immunizations', 'room_assignments',
    'attendance_events', 'activities', 'media_assets', 'feed_items',
    'incidents', 'staff_profiles', 'credentials', 'time_entries',
    'tuition_plans', 'invoices', 'payment_methods', 'payments',
    'ledger_entries', 'inquiries', 'threads', 'messages', 'message_reactions', 'feed_reactions', 'audit_log',
    'calendar_events'
  ];
BEGIN
  FOREACH tbl IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_branch_isolation ON %I;', tbl);
    EXECUTE format($p$
      CREATE POLICY tenant_branch_isolation ON %I
        USING (
          organization_id = current_setting('app.org_id', true)::uuid
          AND (
            current_setting('app.role', true) = 'HQ_SUPER_ADMIN'
            OR branch_id = current_setting('app.branch_id', true)::uuid
          )
        );
    $p$, tbl);
  END LOOP;
END $$;

-- Parent/Guardian child-scoped policy on feed_items (requires approved_by_admin = true)
DROP POLICY IF EXISTS parent_child_scope ON feed_items;
CREATE POLICY parent_child_scope ON feed_items
  FOR SELECT
  USING (
    organization_id = current_setting('app.org_id', true)::uuid
    AND branch_id = current_setting('app.branch_id', true)::uuid
    AND (
      current_setting('app.role', true) <> 'PARENT'
      OR audience_scope = 'BRANCH'
      OR (audience_scope = 'STUDENT' AND student_id IN (
            SELECT student_id FROM guardianships
            WHERE guardian_id = current_setting('app.user_id', true)::uuid
              AND can_view = true
              AND approved_by_admin = true
         ))
      OR (audience_scope = 'ROOM' AND room_id IN (
            SELECT room_id FROM room_assignments
            WHERE student_id IN (
              SELECT student_id FROM guardianships
              WHERE guardian_id = current_setting('app.user_id', true)::uuid
                AND can_view = true
                AND approved_by_admin = true
            )
         ))
    )
  );
