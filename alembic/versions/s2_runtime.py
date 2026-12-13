"""Add runtime boundaries to the supplied v1.1 baseline; no production seeds."""

from alembic import op

revision = "s2_runtime"
down_revision = None


def upgrade():
    op.execute("""
    ALTER TABLE branches ADD COLUMN public_slug text UNIQUE;
    ALTER TABLE branch_services ADD COLUMN published boolean NOT NULL DEFAULT false;
    ALTER TABLE practitioners ADD COLUMN resource_code text UNIQUE;
    CREATE TABLE resource_services (
      practitioner_id uuid REFERENCES practitioners NOT NULL,
      service_id uuid REFERENCES services NOT NULL,
      PRIMARY KEY(practitioner_id,service_id)
    );
    ALTER TABLE slots ADD COLUMN version bigint NOT NULL DEFAULT 1;
    ALTER TABLE slot_holds ADD COLUMN service_id uuid REFERENCES services,
      ADD COLUMN price_paise bigint CHECK (price_paise > 0),
      ADD COLUMN actor_id uuid REFERENCES accounts;
    CREATE INDEX active_holds ON slot_holds(slot_id,hold_expires_at) WHERE status='ACTIVE';
    ALTER TABLE appointments ADD COLUMN hold_id uuid UNIQUE REFERENCES slot_holds;
    CREATE UNIQUE INDEX local_payment_reference ON appointments(payment_reference) WHERE hold_id IS NOT NULL;
    ALTER TABLE idempotency_keys ADD COLUMN body_hash text;
    ALTER TABLE outbox_messages ADD COLUMN event_key text UNIQUE,
      ADD COLUMN lease_until timestamptz, ADD COLUMN lease_id uuid;
    CREATE TABLE worker_dead_letters (
      event_id uuid PRIMARY KEY REFERENCES outbox_messages,
      reason varchar(48) NOT NULL, failed_at timestamptz NOT NULL DEFAULT now()
    );
    GRANT SELECT ON outbox_messages TO precure_worker;
    GRANT UPDATE(lease_id,lease_until,state,attempts,next_attempt_at) ON outbox_messages TO precure_worker;
    GRANT INSERT ON worker_dead_letters TO precure_worker;
    ALTER TABLE webhook_inbox ADD COLUMN body_hash text;
    CREATE TABLE support_inquiries (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), branch_id uuid NOT NULL REFERENCES branches,
      full_name varchar(128) NOT NULL, phone varchar(10) NOT NULL, topic varchar(32) NOT NULL,
      message varchar(1000) NOT NULL, consent_to_contact boolean NOT NULL CHECK(consent_to_contact),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE inquiry_quota (bucket_id text PRIMARY KEY, attempts int NOT NULL);

    ALTER TABLE refunds ENABLE ROW LEVEL SECURITY;
    CREATE POLICY visible_refund ON refunds FOR SELECT TO precure_api USING (
      diagnostic_order_id IS NULL AND EXISTS (SELECT FROM appointments a WHERE a.id=appointment_id));
    GRANT SELECT(appointment_id,status,amount_paise) ON refunds TO precure_api;
    ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
    CREATE POLICY visible_invoice ON invoices FOR SELECT TO precure_api USING (
      EXISTS (SELECT FROM appointments a WHERE a.id=consultation_appointment_id AND a.branch_id=invoices.branch_id)
      OR EXISTS (SELECT FROM diagnostic_orders d WHERE d.id=diagnostic_order_id AND d.branch_id=invoices.branch_id));
    GRANT SELECT(consultation_appointment_id,invoice_type,total_paise) ON invoices TO precure_api;
    ALTER TABLE laboratory_samples ENABLE ROW LEVEL SECURITY;
    CREATE POLICY released_sample ON laboratory_samples FOR SELECT TO precure_api USING (
      stage='RELEASED' AND EXISTS (SELECT FROM diagnostic_orders d WHERE d.id=diagnostic_order_id AND d.status='RELEASED'));
    ALTER TABLE slot_holds ENABLE ROW LEVEL SECURITY;
    CREATE POLICY personal_holds ON slot_holds TO precure_api
      USING (actor_id = nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid
         AND patient_id IN (SELECT public.visible_patient_ids()));
    -- Capacity must include holds invisible to the patient. Only expose a count.
    CREATE FUNCTION public.active_hold_count(target uuid) RETURNS bigint LANGUAGE sql
      SECURITY DEFINER SET search_path = pg_catalog AS $$
      SELECT count(*) FROM public.slot_holds WHERE slot_id=target AND status='ACTIVE'
        AND hold_expires_at > clock_timestamp()
    $$;
    REVOKE EXECUTE ON FUNCTION public.active_hold_count(uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.active_hold_count(uuid) TO precure_api;
    -- A guardian and the patient must not reserve the same window twice. This
    -- routine returns only existence, and only for a currently visible patient.
    CREATE FUNCTION public.has_active_hold(target uuid, patient uuid) RETURNS boolean LANGUAGE sql
      SECURITY DEFINER SET search_path = pg_catalog AS $$
      SELECT EXISTS (SELECT FROM public.slot_holds WHERE slot_id=target AND patient_id=patient
        AND patient IN (SELECT public.visible_patient_ids()) AND status='ACTIVE'
        AND hold_expires_at>clock_timestamp())
    $$;
    REVOKE EXECUTE ON FUNCTION public.has_active_hold(uuid,uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.has_active_hold(uuid,uuid) TO precure_api;
    CREATE POLICY patient_booking ON appointments FOR INSERT TO precure_api
      WITH CHECK (patient_id IN (SELECT public.visible_patient_ids()) AND status='PENDING_PAYMENT'
        AND advance_paid_paise=0 AND hold_id IS NOT NULL);
    ALTER TABLE payment_attempts ENABLE ROW LEVEL SECURITY;
    CREATE POLICY visible_payment ON payment_attempts FOR SELECT TO precure_api
      USING (EXISTS (SELECT FROM appointments a WHERE a.id=entity_reference_id
          AND a.payment_reference=provider_ref));
    ALTER TABLE patient_reviews ENABLE ROW LEVEL SECURITY;
    CREATE POLICY completed_visit ON patient_reviews FOR INSERT TO precure_api WITH CHECK (
      moderation_status='PENDING' AND EXISTS (SELECT FROM appointments a JOIN patients p ON p.id=a.patient_id
      WHERE a.id=appointment_id AND a.patient_id=patient_reviews.patient_id AND a.status='COMPLETED'
      AND p.primary_account_id=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid));
    ALTER TABLE queue_entries ENABLE ROW LEVEL SECURITY;
    CREATE POLICY desk_scope ON queue_entries TO precure_api USING (EXISTS (
      SELECT FROM memberships m JOIN branches b ON b.id=m.branch_id AND b.org_id=m.org_id
      WHERE b.active AND b.id=queue_entries.branch_id AND m.role IN ('STAFF','ADMIN')
        AND m.account_id=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid));
    CREATE POLICY queue_branch_binding ON queue_entries AS RESTRICTIVE TO precure_api USING (
      EXISTS (SELECT FROM practitioners p WHERE p.id=practitioner_id AND p.branch_id=queue_entries.branch_id));
    ALTER TABLE queue_entries ADD COLUMN version bigint NOT NULL DEFAULT 1;
    CREATE FUNCTION public.queue_source_matches(entry_id uuid, site uuid, doctor uuid) RETURNS boolean
      LANGUAGE sql SECURITY DEFINER STABLE SET search_path = pg_catalog AS $$
      SELECT EXISTS (SELECT FROM public.appointments a JOIN public.branches b ON b.id=a.branch_id
        WHERE a.id=entry_id AND a.branch_id=site AND a.practitioner_id=doctor AND a.org_id=b.org_id
        AND a.status IN ('BOOKED','CONFIRMED','CHECKED_IN','CALLED','IN_CONSULT'))
    $$;
    REVOKE EXECUTE ON FUNCTION public.queue_source_matches(uuid,uuid,uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.queue_source_matches(uuid,uuid,uuid) TO precure_api;
    CREATE POLICY eligible_source ON queue_entries AS RESTRICTIVE TO precure_api
      USING (public.queue_source_matches(appointment_id,branch_id,practitioner_id));
    ALTER TABLE support_inquiries ENABLE ROW LEVEL SECURITY;
    CREATE POLICY consented_inquiry ON support_inquiries FOR INSERT TO precure_api
      WITH CHECK (consent_to_contact AND EXISTS (SELECT FROM branches b WHERE b.id=branch_id AND b.active));
    GRANT SELECT ON organizations,branches,branch_services,services,resource_services,practitioners,
      slots,active_sessions,memberships,slot_holds,appointments,queue_entries,idempotency_keys,
      inquiry_quota TO precure_api;
    GRANT SELECT(id,account_id,token_hash,last_seen_at,revoked_at,created_at,device_info) ON sessions TO precure_api;
    GRANT SELECT(id,org_id,active,verified_contact) ON accounts TO precure_api;
    GRANT SELECT(id,org_id,primary_account_id) ON patients TO precure_api;
    GRANT SELECT(entity_reference_id,provider_ref,status,amount_paise) ON payment_attempts TO precure_api;
    GRANT SELECT(id,patient_id,branch_id,status) ON diagnostic_orders TO precure_api;
    GRANT SELECT(id,diagnostic_order_id,stage) ON laboratory_samples TO precure_api;
    GRANT SELECT(event_id,body_hash) ON webhook_inbox TO precure_api;
    GRANT UPDATE(version) ON slots TO precure_api;
    GRANT UPDATE(state,version,updated_at) ON queue_entries TO precure_api;
    GRANT UPDATE(attempts) ON inquiry_quota TO precure_api;
    GRANT INSERT ON appointments,slot_holds,audit_events,idempotency_keys,outbox_messages,
      support_inquiries,inquiry_quota,patient_reviews,webhook_inbox TO precure_api;
    """)


def downgrade():
    raise RuntimeError("Forward-only expansion; restore from reviewed backup instead.")
