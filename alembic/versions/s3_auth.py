"""One-use OAuth state and bounded, non-owner session lifecycle."""

from alembic import op

revision = "s3_auth"
down_revision = "s2_runtime"


def upgrade():
    op.execute("""
    CREATE TABLE oauth_flows (
      state_hash text PRIMARY KEY,
      request_hash text NOT NULL UNIQUE,
      expires_at timestamptz NOT NULL DEFAULT (clock_timestamp()+interval '5 minutes'),
      consumed_at timestamptz
    );
    GRANT SELECT, INSERT, UPDATE(consumed_at) ON oauth_flows TO precure_api;

    CREATE OR REPLACE VIEW active_sessions WITH (security_invoker = true) AS
      SELECT s.* FROM sessions s JOIN accounts a ON s.account_id=a.id
      WHERE a.active AND a.verified_contact AND s.revoked_at IS NULL
        AND s.last_seen_at > now()-interval '30 days'
        AND s.created_at > now()-interval '90 days';

    -- Only the trusted API service may exchange a verified, pre-linked subject.
    -- No direct INSERT/UPDATE on sessions, no account creation or role elevation.
    CREATE FUNCTION public.issue_google_session(tenant uuid, subject text, fingerprint text)
    RETURNS TABLE(actor uuid, device uuid) LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog,public,pg_temp AS $$
    BEGIN
      IF fingerprint IS NULL OR fingerprint !~ '^[0-9a-f]{64}$' THEN RETURN; END IF;
      SELECT a.id INTO actor FROM public.accounts a
      JOIN public.account_identities i ON i.account_id=a.id
      WHERE i.provider='google' AND i.provider_subject=subject AND a.org_id=tenant
        AND a.active AND a.verified_contact AND EXISTS (
          SELECT 1 FROM public.memberships m JOIN public.branches b ON b.id=m.branch_id
          WHERE m.account_id=a.id AND m.org_id=tenant AND b.org_id=tenant AND b.active
          AND b.public_slug IS NOT NULL AND m.role IN ('PATIENT','STAFF','DOCTOR','ADMIN','SUPER_ADMIN'))
      FOR UPDATE OF a;
      IF actor IS NULL THEN RETURN; END IF;
      UPDATE public.sessions SET revoked_at=clock_timestamp() WHERE account_id=actor AND revoked_at IS NULL
        AND (last_seen_at<=now()-interval '30 days' OR created_at<=now()-interval '90 days');
      -- The existing device-cap trigger serializes logins under the account lock.
      INSERT INTO public.sessions(account_id,token_hash) VALUES (actor,fingerprint) RETURNING id INTO device;
      RETURN NEXT;
    END $$;
    REVOKE ALL ON FUNCTION public.issue_google_session(uuid,text,text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.issue_google_session(uuid,text,text) TO precure_api;

    CREATE FUNCTION public.session_action(fingerprint text, tenant uuid, operation text, replacement text)
    RETURNS TABLE(actor uuid,device uuid,expires_at timestamptz,remaining double precision) LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog AS $$
    BEGIN
      -- Lock before checking lifetime, so concurrent refreshes cannot both succeed.
      SELECT s.account_id,s.id INTO actor,device FROM public.sessions s JOIN public.accounts a ON a.id=s.account_id
        WHERE s.token_hash=fingerprint AND a.org_id=tenant AND s.revoked_at IS NULL
          AND a.active AND a.verified_contact FOR UPDATE OF s;
      IF device IS NULL THEN RETURN; END IF;
      SELECT least(s.created_at+interval '90 days',s.last_seen_at+interval '30 days') INTO expires_at
        FROM public.sessions s WHERE s.id=device;
      IF expires_at<=clock_timestamp() THEN RETURN; END IF;
      -- Membership loss cannot be bypassed by extending a session. Still allow sign-out.
      IF operation<>'revoke' AND NOT EXISTS (
          SELECT 1 FROM public.memberships m JOIN public.branches b ON b.id=m.branch_id
          WHERE m.account_id=actor AND m.org_id=tenant AND b.org_id=tenant AND b.active
          AND b.public_slug IS NOT NULL AND m.role IN ('PATIENT','STAFF','DOCTOR','ADMIN','SUPER_ADMIN'))
        THEN RETURN; END IF;
      IF operation='revoke' THEN
        UPDATE public.sessions SET revoked_at=clock_timestamp() WHERE id=device;
      ELSIF operation IN ('refresh','activity') THEN
        IF operation='refresh' AND (replacement IS NULL OR replacement !~ '^[0-9a-f]{64}$') THEN RETURN; END IF;
        UPDATE public.sessions SET last_seen_at=clock_timestamp(),
          token_hash=CASE WHEN operation='refresh' THEN replacement ELSE token_hash END
        WHERE id=device RETURNING least(created_at+interval '90 days',last_seen_at+interval '30 days') INTO expires_at;
      ELSIF operation IS DISTINCT FROM 'inspect' THEN RETURN;
      END IF;
      SELECT extract(epoch FROM (s.created_at+interval '90 days'-clock_timestamp())) INTO remaining
        FROM public.sessions s WHERE s.id=device;
      RETURN NEXT;
    END $$;
    REVOKE ALL ON FUNCTION public.session_action(text,uuid,text,text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.session_action(text,uuid,text,text) TO precure_api;
    REVOKE SELECT ON active_sessions FROM precure_api;
    REVOKE SELECT(id,account_id,token_hash,last_seen_at,revoked_at,created_at,device_info) ON sessions FROM precure_api;
    """)


def downgrade():
    raise RuntimeError("Forward-only migration; use the reviewed restore procedure.")
