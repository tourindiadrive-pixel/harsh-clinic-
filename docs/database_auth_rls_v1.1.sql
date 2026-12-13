-- =============================================================================
-- PRECURE Diagnostic Centre & Dr. Harsh Diet & Nutri Clinic
-- Production Authentication, Session Cap & RLS Migration (Auth.md Compliance)
-- =============================================================================

BEGIN;

-- 1. Enforce 2 active device sessions max per account (revoking oldest on 3rd login)
-- Implemented via session management trigger or function on insert of new active session.
CREATE OR REPLACE FUNCTION enforce_max_two_active_sessions()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.revoked_at IS NOT NULL THEN RETURN NEW; END IF;
    -- Serialize simultaneous logins for the same account. Leave room for NEW.
    PERFORM 1 FROM accounts WHERE id = NEW.account_id FOR UPDATE;
    UPDATE sessions SET revoked_at = NOW()
    WHERE id IN (
        SELECT id FROM sessions
        WHERE account_id = NEW.account_id AND revoked_at IS NULL
        ORDER BY last_seen_at DESC, created_at DESC, id DESC OFFSET 1
    );
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_enforce_session_cap ON sessions;
CREATE TRIGGER trg_enforce_session_cap
    BEFORE INSERT ON sessions
    FOR EACH ROW
    EXECUTE FUNCTION enforce_max_two_active_sessions();

-- 2. Row Level Security (RLS) enforcement on patients and bookings
ALTER TABLE patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE diagnostic_orders ENABLE ROW LEVEL SECURITY;

-- Auth services must use this view, not unfiltered session rows.
CREATE OR REPLACE VIEW active_sessions WITH (security_invoker = true) AS
SELECT s.* FROM sessions s JOIN accounts a ON a.id = s.account_id
WHERE s.revoked_at IS NULL AND s.last_seen_at > NOW() - INTERVAL '30 days' AND a.active;

-- The authenticated service sets the transaction-local account claim. Use a
-- fixed-search-path owner function to avoid recursively querying the patient
-- policy. It has no caller-supplied identity and returns only authorized IDs.
CREATE OR REPLACE FUNCTION public.visible_patient_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    WITH own AS (
        SELECT p.id, p.org_id FROM public.patients p
        JOIN public.accounts a ON a.id = p.primary_account_id AND a.org_id = p.org_id
        WHERE a.active AND a.id = NULLIF(current_setting('request.jwt.claim.account_id', true), '')::uuid
    )
    SELECT id FROM own
    UNION
    SELECT d.id FROM own o
    JOIN public.family_grants g ON g.primary_patient_id = o.id
    JOIN public.patients d ON d.id = g.dependent_patient_id AND d.org_id = o.org_id
    WHERE g.consent_recorded AND g.grant_scope = 'VIEW_REPORTS_AND_BOOK'
      AND (g.expires_at IS NULL OR g.expires_at > NOW());
$$;

DROP POLICY IF EXISTS patient_isolation_policy ON patients;
CREATE POLICY patient_isolation_policy ON patients FOR SELECT
    USING (id IN (SELECT public.visible_patient_ids()));
DROP POLICY IF EXISTS appointment_isolation ON appointments;
CREATE POLICY appointment_isolation ON appointments FOR SELECT
    USING (patient_id IN (SELECT public.visible_patient_ids()));
DROP POLICY IF EXISTS diagnostic_isolation ON diagnostic_orders;
CREATE POLICY diagnostic_isolation ON diagnostic_orders FOR SELECT
    USING (patient_id IN (SELECT public.visible_patient_ids()));

COMMIT;
