"""Sandbox-only appointment payment intents and append-only capture journal."""

from alembic import op

revision = "s5_cashfree"
down_revision = "s4_catalogue"


def upgrade():
    op.execute("""
    ALTER TABLE payment_attempts ADD COLUMN merchant_hash text;
    CREATE UNIQUE INDEX one_sandbox_order ON payment_attempts(entity_reference_id)
      WHERE provider_name='CASHFREE_SANDBOX';
    CREATE TABLE sandbox_captures (
      attempt_id uuid PRIMARY KEY REFERENCES payment_attempts,
      payment_id text UNIQUE NOT NULL,
      amount_paise bigint NOT NULL CHECK(amount_paise>0),
      outcome text NOT NULL CHECK(outcome IN ('SUCCESS','REFUND_REQUIRED')),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp()
    );
    REVOKE ALL ON sandbox_captures FROM PUBLIC;
    GRANT SELECT(id,provider_name,merchant_hash),INSERT(entity_reference_id,provider_ref,provider_name,merchant_hash,amount_paise,status)
      ON payment_attempts TO precure_api;
    CREATE POLICY create_sandbox_attempt ON payment_attempts FOR INSERT TO precure_api WITH CHECK (
      current_database()='precure_local' AND provider_name='CASHFREE_SANDBOX' AND status='INITIATING'
      AND merchant_hash IS NOT NULL AND EXISTS (
        SELECT FROM appointments a JOIN slot_holds h ON h.id=a.hold_id
        WHERE a.id=entity_reference_id AND a.payment_reference=provider_ref AND a.status='PENDING_PAYMENT'
          AND h.status='ACTIVE' AND h.hold_expires_at>clock_timestamp() AND h.price_paise=a.amount_paise
          AND payment_attempts.amount_paise=CASE a.payment_mode
            WHEN 'CASHFREE_ONLINE_30' THEN (a.amount_paise*30+50)/100
            WHEN 'CASHFREE_ONLINE_100' THEN a.amount_paise END));

    -- A signed callback has no patient session. Expose only a fixed sandbox
    -- transition, never general writes to bookings, balances or slot counters.
    CREATE FUNCTION public.apply_sandbox_payment(tenant uuid,merchant text,ref text,paise bigint,
        next_state text,payment text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER
        SET search_path=pg_catalog AS $$
    DECLARE
      attempt public.payment_attempts%ROWTYPE;
      visit public.appointments%ROWTYPE;
      held public.slot_holds%ROWTYPE;
      win public.slots%ROWTYPE;
      result text;
    BEGIN
      IF current_database()<>'precure_local' OR next_state IS NULL OR next_state NOT IN
        ('ACTIVE','FAILED','ABANDONED','EXPIRED','TERMINATED','SUCCESS') THEN RETURN 'INVALID'; END IF;
      SELECT * INTO attempt FROM public.payment_attempts WHERE provider_ref=ref
        AND provider_name='CASHFREE_SANDBOX' AND merchant_hash=merchant FOR UPDATE;
      IF NOT FOUND THEN RETURN 'UNKNOWN_ORDER'; END IF;
      SELECT * INTO visit FROM public.appointments WHERE id=attempt.entity_reference_id
        AND org_id=tenant AND payment_reference=ref AND hold_id IS NOT NULL FOR UPDATE;
      IF NOT FOUND THEN RETURN 'UNKNOWN_ORDER'; END IF;
      IF paise IS DISTINCT FROM attempt.amount_paise OR paise IS DISTINCT FROM
        (CASE visit.payment_mode WHEN 'CASHFREE_ONLINE_30' THEN (visit.amount_paise*30+50)/100
         WHEN 'CASHFREE_ONLINE_100' THEN visit.amount_paise END) THEN RETURN 'PAYMENT_AMOUNT_MISMATCH'; END IF;
      IF attempt.status IN ('SUCCESS','REFUND_REQUIRED') THEN
        IF next_state='SUCCESS' AND NOT EXISTS(SELECT FROM public.sandbox_captures
            WHERE attempt_id=attempt.id AND payment_id=payment) THEN RETURN 'CAPTURE_CONFLICT'; END IF;
        RETURN attempt.status;
      END IF;
      result:=next_state;
      IF next_state='SUCCESS' THEN
        IF payment IS NULL OR payment !~ '^[0-9]{1,40}$' THEN RETURN 'INVALID'; END IF;
        SELECT * INTO held FROM public.slot_holds WHERE id=visit.hold_id FOR UPDATE;
        SELECT * INTO win FROM public.slots WHERE id=held.slot_id FOR UPDATE;
        IF attempt.status NOT IN ('EXPIRED','TERMINATED') AND visit.status='PENDING_PAYMENT' AND visit.advance_paid_paise=0
          AND held.patient_id=visit.patient_id AND held.price_paise=visit.amount_paise
          AND held.status='ACTIVE' AND held.hold_expires_at>clock_timestamp()
          AND win.start_at=visit.slot_start_at AND win.start_at>clock_timestamp()
          AND win.branch_id=visit.branch_id AND win.practitioner_id=visit.practitioner_id
          AND win.booked_count+public.active_hold_count(win.id)<=win.capacity_limit
          AND win.booked_count<win.capacity_limit AND EXISTS (
            SELECT FROM public.catalogue_offerings s JOIN public.resource_services r ON r.service_id=s.id
            JOIN public.practitioners p ON p.id=r.practitioner_id AND p.org_id=s.org_id AND p.branch_id=s.branch_id
            WHERE s.org_id=tenant AND s.branch_id=visit.branch_id AND s.id=held.service_id AND s.consultation
              AND s.price_paise=visit.amount_paise AND p.id=win.practitioner_id AND p.active AND p.credentials_verified
              AND p.category IN ('DOCTOR','DIETITIAN','QUALIFIED_PRACTITIONER')
              AND p.resource_code ~ '^[A-Za-z0-9_-]{1,64}$')
        THEN
          UPDATE public.slot_holds SET status='CONFIRMED' WHERE id=held.id;
          UPDATE public.slots SET booked_count=booked_count+1,version=version+1 WHERE id=win.id;
          UPDATE public.appointments SET status='CONFIRMED',advance_paid_paise=paise,updated_at=clock_timestamp() WHERE id=visit.id;
        ELSE
          result:='REFUND_REQUIRED';
        END IF;
        INSERT INTO public.sandbox_captures(attempt_id,payment_id,amount_paise,outcome)
          VALUES (attempt.id,payment,paise,result);
        INSERT INTO public.outbox_messages(event_type,event_key,payload_json)
          VALUES ('SANDBOX_'||result,'sandbox-capture:'||attempt.id,jsonb_build_object('attempt',attempt.id));
      ELSIF attempt.status IN ('TERMINATED','EXPIRED') OR
           (next_state='ACTIVE' AND attempt.status IN ('FAILED','ABANDONED')) THEN
        RETURN attempt.status;
      END IF;
      IF result<>attempt.status THEN
        UPDATE public.payment_attempts SET status=result WHERE id=attempt.id;
        INSERT INTO public.audit_events(org_id,branch_id,action,target_entity,target_id,metadata_json)
          VALUES (tenant,visit.branch_id,'SANDBOX_'||result,'PAYMENT',attempt.id,jsonb_build_object('from',attempt.status));
      END IF;
      RETURN result;
    END $$;
    REVOKE ALL ON FUNCTION public.apply_sandbox_payment(uuid,text,text,bigint,text,text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.apply_sandbox_payment(uuid,text,text,bigint,text,text) TO precure_api;
    """)


def downgrade():
    raise RuntimeError("Forward-only expansion; restore the reviewed backup.")
