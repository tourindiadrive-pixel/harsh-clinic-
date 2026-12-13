-- =============================================================================
-- PRECURE Diagnostic Centre & Dr. Harsh Diet & Nutri Clinic
-- Production Authentication, Session Cap & RLS Migration (Auth.md Compliance)
-- =============================================================================

BEGIN;

-- 1. Enforce 2 active device sessions max per account (revoking oldest on 3rd login)
-- Implemented via session management trigger or function on insert of new active session.
CREATE OR REPLACE FUNCTION enforce_max_two_active_sessions()
RETURNS TRIGGER AS $$
DECLARE
    excess_count INT;
BEGIN
    -- Count existing non-revoked sessions for this account
    SELECT COUNT(*) INTO excess_count
    FROM sessions
    WHERE account_id = NEW.account_id AND revoked_at IS NULL;

    -- If there are already 2 or more, revoke the oldest active session(s)
    IF excess_count >= 2 THEN
        UPDATE sessions
        SET revoked_at = NOW()
        WHERE id IN (
            SELECT id FROM sessions
            WHERE account_id = NEW.account_id AND revoked_at IS NULL
            ORDER BY last_seen_at ASC
            LIMIT (excess_count - 1 + 1)
        );
    END IF;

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

-- Policy: Patients can view only their own records or valid family grants
DROP POLICY IF EXISTS patient_isolation_policy ON patients;
CREATE POLICY patient_isolation_policy ON patients
    FOR ALL
    USING (
        primary_account_id = current_setting('request.jwt.claim.account_id', true)::uuid
        OR id IN (
            SELECT dependent_patient_id FROM family_grants
            WHERE primary_patient_id IN (
                SELECT id FROM patients WHERE primary_account_id = current_setting('request.jwt.claim.account_id', true)::uuid
            )
            AND (expires_at IS NULL OR expires_at > NOW())
        )
    );

COMMIT;
