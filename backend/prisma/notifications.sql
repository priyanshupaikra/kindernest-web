-- Additive migration: per-user in-app notifications (notification-integration module).
-- Apply manually where migrations are not managed by `prisma migrate`.
-- Safe to re-run.

CREATE TABLE IF NOT EXISTS user_notifications (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  branch_id       UUID,
  user_id         UUID NOT NULL,
  event_type      TEXT NOT NULL,
  title           TEXT NOT NULL,
  body            TEXT NOT NULL,
  link            TEXT,
  entity_type     TEXT,
  entity_id       TEXT,
  delivery_key    TEXT NOT NULL,
  read_at         TIMESTAMP(3),
  created_at      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS user_notifications_user_id_delivery_key_key
  ON user_notifications (user_id, delivery_key);
CREATE INDEX IF NOT EXISTS user_notifications_user_id_read_at_created_at_idx
  ON user_notifications (user_id, read_at, created_at DESC);

-- A user only ever sees/updates their own rows, inside their own organization.
ALTER TABLE user_notifications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS user_owns_notification ON user_notifications;
CREATE POLICY user_owns_notification ON user_notifications
  USING (
    organization_id = current_setting('app.org_id', true)::uuid
    AND user_id = current_setting('app.user_id', true)::uuid
  );
