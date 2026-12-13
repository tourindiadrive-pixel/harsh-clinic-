"""Local appointment recovery. No legacy backfill or executable payout jobs."""

from alembic import op

revision = "s6_refunds"
down_revision = "s5_cashfree"


def upgrade():
    op.execute(SCHEMA)
    op.execute(DECIDE)
    op.execute(PROVIDER)


def downgrade():
    raise RuntimeError("Forward-only expansion; restore the reviewed backup.")


SCHEMA = """
ALTER TABLE refunds ADD COLUMN recovery_kind text,
    ADD COLUMN sandbox_attempt uuid REFERENCES sandbox_captures(attempt_id),
    ADD COLUMN provider_refund_id text UNIQUE;
CREATE UNIQUE INDEX recovery_once ON refunds(appointment_id,recovery_kind) WHERE recovery_kind IS NOT NULL;
CREATE TABLE recovery_choices (
    appointment_id uuid PRIMARY KEY REFERENCES appointments,
    due_at timestamptz NOT NULL,
    decision text CHECK(decision IN ('RESCHEDULE','FULL_REFUND','AUTO')),
    decided_at timestamptz,
    replacement_slot uuid REFERENCES slots
);
CREATE INDEX unresolved_choices ON recovery_choices(due_at) WHERE decision IS NULL;
CREATE TABLE sandbox_refund_postings (
    refund_id uuid PRIMARY KEY REFERENCES refunds,
    amount_paise bigint NOT NULL CHECK(amount_paise>0),
    posted_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON recovery_choices,sandbox_refund_postings FROM PUBLIC;


-- Narrow authorization even for operators who cannot read the patient's clinical rows.
CREATE FUNCTION public.recovery_scope(tenant uuid,target uuid,operation text) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT a.branch_id FROM public.appointments a
    JOIN public.branches b ON b.id=a.branch_id AND b.org_id=a.org_id AND b.active
    JOIN public.patients p ON p.id=a.patient_id AND p.org_id=a.org_id
    JOIN public.memberships m ON m.org_id=a.org_id AND m.branch_id=b.id
    JOIN public.accounts u ON u.id=m.account_id AND u.org_id=a.org_id AND u.active AND u.verified_contact
    WHERE current_database()='precure_local' AND a.org_id=tenant AND a.id=target
      AND u.id=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid
      AND CASE WHEN operation IN ('CANCEL','FULL_REFUND','RESCHEDULE') THEN
                 m.role='PATIENT' AND p.primary_account_id=u.id
               WHEN operation='UNAVAILABLE' THEN m.role IN ('STAFF','ADMIN','SUPER_ADMIN')
               ELSE m.role IN ('ADMIN','SUPER_ADMIN') END LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.recovery_scope(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.recovery_scope(uuid,uuid,text) TO precure_api;
"""

DECIDE = """
-- Same locked decision for HTTP and timer. The private implementation is never granted
-- to API or worker; only the worker wrapper can supply the AUTO operation.
CREATE FUNCTION public.decide_recovery(tenant uuid,target uuid,operation text,quoted bigint,
                                      zero_accepted boolean,reason text,destination uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  a public.appointments%ROWTYPE;
  h public.slot_holds%ROWTYPE;
  old_slot public.slots%ROWTYPE;
  dest public.slots%ROWTYPE;
  choice public.recovery_choices%ROWTYPE;
  cap public.sandbox_captures%ROWTYPE;
  paid bigint;
  remaining bigint;
  requested bigint;
  previous int;
  outcome text;
  ref text;
  actor uuid;
  decision_time timestamptz;
  late boolean;
BEGIN
  IF current_database()<>'precure_local' OR operation IS NULL OR operation NOT IN
      ('CANCEL','UNAVAILABLE','FULL_REFUND','RESCHEDULE','AUTO','PARTIAL','REMAINDER','LATE_EXCEPTION','LATE_CAPTURE')
    THEN RAISE EXCEPTION 'INVALID_OPERATION' USING ERRCODE='P6001'; END IF;
  SELECT * INTO a FROM public.appointments WHERE id=target AND org_id=tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_VISIT' USING ERRCODE='P6001'; END IF;
  IF operation<>'AUTO' THEN
    IF public.recovery_scope(tenant,target,operation) IS DISTINCT FROM a.branch_id THEN
      RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='P6001'; END IF;
    actor:=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid;
  END IF;
  IF EXISTS(SELECT FROM public.queue_entries WHERE appointment_id=target) THEN
    RAISE EXCEPTION 'QUEUE_REVIEW_REQUIRED' USING ERRCODE='P6001'; END IF;
  SELECT * INTO choice FROM public.recovery_choices WHERE appointment_id=target;
  SELECT * INTO h FROM public.slot_holds WHERE id=a.hold_id FOR UPDATE;
  IF h.id IS NULL OR h.patient_id<>a.patient_id OR h.price_paise IS DISTINCT FROM a.amount_paise THEN
    RAISE EXCEPTION 'UNVERIFIED_RESERVATION' USING ERRCODE='P6001'; END IF;
  -- Lock both windows in one stable order when moving capacity.
  PERFORM id FROM public.slots WHERE id IN (h.slot_id,destination) ORDER BY id FOR UPDATE;
  SELECT * INTO old_slot FROM public.slots WHERE id=h.slot_id;
  IF old_slot.branch_id<>a.branch_id OR old_slot.practitioner_id<>a.practitioner_id OR old_slot.start_at<>a.slot_start_at THEN
    RAISE EXCEPTION 'SLOT_MISMATCH' USING ERRCODE='P6001'; END IF;
  decision_time:=clock_timestamp();
  late:=a.slot_start_at<decision_time+interval '5 hours';
  SELECT c.* INTO cap FROM public.sandbox_captures c JOIN public.payment_attempts t ON t.id=c.attempt_id
     WHERE t.entity_reference_id=target AND t.provider_ref=a.payment_reference
       AND t.provider_name='CASHFREE_SANDBOX' AND t.status=c.outcome AND t.amount_paise=c.amount_paise;
  paid:=a.advance_paid_paise;
  IF operation='LATE_CAPTURE' THEN
    IF cap.outcome IS DISTINCT FROM 'REFUND_REQUIRED' OR a.status<>'PENDING_PAYMENT' OR paid<>0 THEN
      RAISE EXCEPTION 'NOT_LATE_CAPTURE' USING ERRCODE='P6001'; END IF;
    paid:=cap.amount_paise;
  ELSE
    IF a.payment_mode='OFFLINE_AUTHORIZED_CASH' THEN
      IF cap.attempt_id IS NOT NULL THEN RAISE EXCEPTION 'TENDER_MISMATCH' USING ERRCODE='P6001'; END IF;
    ELSIF a.payment_mode NOT IN ('CASHFREE_ONLINE_30','CASHFREE_ONLINE_100') OR cap.outcome IS DISTINCT FROM 'SUCCESS' OR cap.amount_paise<>paid THEN
      RAISE EXCEPTION 'UNVERIFIED_PAYMENT' USING ERRCODE='P6001'; END IF;
    IF operation<>'REMAINDER' AND (a.status<>'CONFIRMED' OR h.status<>'CONFIRMED' OR old_slot.booked_count<1) THEN
      RAISE EXCEPTION 'INVALID_VISIT_STATE' USING ERRCODE='P6001'; END IF;
  END IF;
  IF paid<=0 OR paid>a.amount_paise OR paid>9007199254740991 THEN
    RAISE EXCEPTION 'INVALID_PAID_BALANCE' USING ERRCODE='P6001'; END IF;
  -- Never guess about legacy, failed, pending or ambiguous reversals.
  IF EXISTS(SELECT FROM public.refunds WHERE appointment_id=target AND
        (recovery_kind IS NULL OR status<>'SUCCESS')) THEN
    RAISE EXCEPTION 'REFUND_UNRESOLVED' USING ERRCODE='P6001'; END IF;
  SELECT count(*),paid-coalesce(sum(amount_paise),0) INTO previous,remaining
    FROM public.refunds WHERE appointment_id=target;
  IF remaining<=0 THEN RAISE EXCEPTION 'NOT_REFUNDABLE' USING ERRCODE='P6001'; END IF;
  requested:=remaining;
  IF operation IN ('FULL_REFUND','AUTO','RESCHEDULE') THEN
    IF choice.appointment_id IS NULL OR choice.decision IS NOT NULL THEN
      RAISE EXCEPTION 'CHOICE_UNAVAILABLE' USING ERRCODE='P6001'; END IF;
    IF (operation='AUTO' AND choice.due_at>decision_time) OR
       (operation='RESCHEDULE' AND choice.due_at<=decision_time) THEN
      RAISE EXCEPTION 'CHOICE_DEADLINE' USING ERRCODE='P6001'; END IF;
  ELSIF choice.appointment_id IS NOT NULL AND (choice.decision IS DISTINCT FROM 'RESCHEDULE' OR operation='UNAVAILABLE') THEN
    RAISE EXCEPTION 'CHOICE_LOCKED' USING ERRCODE='P6001';
  ELSIF operation='REMAINDER' THEN
    IF a.status<>'CANCELLED' OR previous<>1 OR NOT EXISTS(SELECT FROM public.refunds
       WHERE appointment_id=target AND recovery_kind='PARTIAL' AND status='SUCCESS') THEN
      RAISE EXCEPTION 'NO_PARTIAL_BALANCE' USING ERRCODE='P6001'; END IF;
  ELSIF operation<>'LATE_CAPTURE' THEN
    IF previous<>0 OR a.slot_start_at<=decision_time THEN RAISE EXCEPTION 'INVALID_VISIT_STATE' USING ERRCODE='P6001'; END IF;
    IF operation='UNAVAILABLE' THEN
      IF old_slot.booked_count<>1 OR public.active_hold_count(old_slot.id)>0 THEN
        RAISE EXCEPTION 'SHARED_SLOT_REVIEW_REQUIRED' USING ERRCODE='P6001'; END IF;
      UPDATE public.slots SET capacity_limit=booked_count,version=version+1 WHERE id=h.slot_id;
      INSERT INTO public.recovery_choices(appointment_id,due_at) VALUES(target,decision_time+interval '5 hours');
      outcome:='PENDING_PATIENT_CHOICE';
      requested:=0;
    ELSIF operation='PARTIAL' THEN
      IF late OR quoted IS NULL OR quoted<=0 OR quoted>=remaining OR reason IS NULL THEN
        RAISE EXCEPTION 'INVALID_PARTIAL' USING ERRCODE='P6001'; END IF;
      requested:=quoted;
    ELSIF operation='LATE_EXCEPTION' THEN
      IF NOT late OR nullif(trim(reason),'') IS NULL THEN RAISE EXCEPTION 'INVALID_EXCEPTION' USING ERRCODE='P6001'; END IF;
    ELSIF late THEN
      IF zero_accepted IS NOT TRUE THEN RAISE EXCEPTION 'ZERO_CONFIRMATION_REQUIRED' USING ERRCODE='P6001'; END IF;
      requested:=0;
      outcome:='ZERO_AUTOMATIC_REFUND';
    END IF;
  END IF;
  IF operation='RESCHEDULE' THEN
    requested:=0;
    SELECT * INTO dest FROM public.slots WHERE id=destination;
    IF dest.id IS NULL OR dest.id=h.slot_id OR dest.branch_id<>a.branch_id OR dest.start_at<=decision_time
       OR dest.end_at<>dest.start_at+interval '30 minutes'
       OR dest.booked_count+public.active_hold_count(dest.id)>=dest.capacity_limit
       OR EXISTS(SELECT FROM public.appointments WHERE patient_id=a.patient_id AND slot_start_at=dest.start_at
         AND status NOT IN ('CANCELLED','NO_SHOW'))
       OR NOT EXISTS(SELECT FROM public.catalogue_offerings s JOIN public.resource_services r ON r.service_id=s.id
         JOIN public.practitioners p ON p.id=r.practitioner_id AND p.branch_id=s.branch_id AND p.org_id=s.org_id
         WHERE s.branch_id=a.branch_id AND s.org_id=tenant AND s.id=h.service_id AND s.consultation
           AND p.active AND p.credentials_verified AND p.id=dest.practitioner_id
           AND p.category IN ('DOCTOR','DIETITIAN','QUALIFIED_PRACTITIONER')) THEN
      RAISE EXCEPTION 'INVALID_REPLACEMENT' USING ERRCODE='P6001'; END IF;
    outcome:='FREE_RESCHEDULED';
  END IF;
  IF operation<>'AUTO' AND requested IS DISTINCT FROM quoted THEN
    RAISE EXCEPTION 'REFUND_QUOTE_CHANGED' USING ERRCODE='P6001'; END IF;
  IF operation IN ('FULL_REFUND','AUTO','RESCHEDULE') THEN
    UPDATE public.recovery_choices SET decision=operation,decided_at=decision_time,replacement_slot=destination
      WHERE appointment_id=target;
  END IF;
  IF operation NOT IN ('REMAINDER','UNAVAILABLE') THEN
    IF operation<>'LATE_CAPTURE' THEN
      UPDATE public.slots SET booked_count=booked_count-1,version=version+1,
        capacity_limit=CASE WHEN operation IN ('FULL_REFUND','AUTO','RESCHEDULE') THEN 0 ELSE capacity_limit END WHERE id=h.slot_id;
    END IF;
    IF operation='RESCHEDULE' THEN
      UPDATE public.slots SET booked_count=booked_count+1,version=version+1 WHERE id=destination;
      UPDATE public.slot_holds SET slot_id=destination WHERE id=h.id;
      UPDATE public.appointments SET slot_start_at=dest.start_at,practitioner_id=dest.practitioner_id,
          updated_at=decision_time WHERE id=target;
    ELSE
      UPDATE public.slot_holds SET status='EXPIRED' WHERE id=h.id;
      UPDATE public.appointments SET status='CANCELLED',updated_at=decision_time WHERE id=target;
    END IF;
  END IF;
  IF requested>0 THEN
    ref:='RF'||replace(gen_random_uuid()::text,'-','');
    outcome:=CASE WHEN cap.attempt_id IS NULL THEN 'AWAITING_PAYOUT_DETAILS' ELSE 'INITIATED' END;
    INSERT INTO public.refunds(appointment_id,refund_reference,amount_paise,status,audit_reason,recovery_kind,sandbox_attempt)
      VALUES(target,ref,requested,outcome,coalesce(reason,operation),operation,cap.attempt_id);
  END IF;
  INSERT INTO public.audit_events(org_id,branch_id,actor_account_id,action,target_entity,target_id,metadata_json)
    VALUES(tenant,a.branch_id,actor,'RECOVERY_'||operation,'APPOINTMENT',target,
          jsonb_build_object('reason',reason,'paise',requested,'state',outcome));
  INSERT INTO public.outbox_messages(event_type,event_key,payload_json)
    VALUES('LOCAL_RECOVERY_'||outcome,'recovery:'||target||':'||operation,
      jsonb_build_object('appointmentId',target,'refundReference',ref));
  RETURN jsonb_build_object('status',outcome,'refundReference',ref,'amountPaise',requested);
END $$;
REVOKE ALL ON FUNCTION public.decide_recovery(uuid,uuid,text,bigint,boolean,text,uuid) FROM PUBLIC;
CREATE FUNCTION public.request_recovery(tenant uuid,target uuid,operation text,quoted bigint,
    zero_accepted boolean,reason text,destination uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path=pg_catalog AS $$
BEGIN
  IF operation='AUTO' THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='P6001'; END IF;
  RETURN public.decide_recovery(tenant,target,operation,quoted,zero_accepted,reason,destination);
END $$;
REVOKE ALL ON FUNCTION public.request_recovery(uuid,uuid,text,bigint,boolean,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.request_recovery(uuid,uuid,text,bigint,boolean,text,uuid) TO precure_api;
CREATE FUNCTION public.recovery_tick() RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE work record;
BEGIN
  SELECT a.id,a.org_id INTO work FROM public.recovery_choices c JOIN public.appointments a ON a.id=c.appointment_id
    JOIN public.organizations o ON o.id=a.org_id AND o.org_key='org-precure-healthcare'
    WHERE c.decision IS NULL AND c.due_at<=clock_timestamp() ORDER BY c.due_at LIMIT 1 FOR UPDATE OF a SKIP LOCKED;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM public.decide_recovery(work.org_id,work.id,'AUTO',NULL,false,NULL,NULL);
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.recovery_tick() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.recovery_tick() TO precure_worker;
"""

PROVIDER = """
CREATE FUNCTION public.prepare_sandbox_refund(tenant uuid,target uuid,merchant text,ref text,
  quoted bigint,dispatch boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE item record; submit boolean:=false;
BEGIN
  IF public.recovery_scope(tenant,target,'PROVIDER') IS NULL THEN RETURN NULL; END IF;
  SELECT r.id,r.status,r.amount_paise,t.provider_ref INTO item FROM public.refunds r
    JOIN public.payment_attempts t ON t.id=r.sandbox_attempt AND t.entity_reference_id=r.appointment_id
    JOIN public.sandbox_captures c ON c.attempt_id=t.id
    WHERE r.appointment_id=target AND r.refund_reference=ref AND r.amount_paise=quoted AND quoted<=c.amount_paise
      AND t.provider_name='CASHFREE_SANDBOX' AND t.merchant_hash=merchant FOR UPDATE OF r;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF item.status='INITIATED' THEN
    IF NOT dispatch THEN RETURN NULL; END IF;
    UPDATE public.refunds SET status='SUBMITTING' WHERE id=item.id;
    submit:=true;
  END IF;
  RETURN jsonb_build_object('id',item.id,'order',item.provider_ref,'submit',submit);
END $$;
REVOKE ALL ON FUNCTION public.prepare_sandbox_refund(uuid,uuid,text,text,bigint,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.prepare_sandbox_refund(uuid,uuid,text,text,bigint,boolean) TO precure_api;

CREATE FUNCTION public.apply_sandbox_refund(tenant uuid,merchant text,ref text,order_ref text,
    payment text,remote_id text,paise bigint,evidence text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE item record; result text;
BEGIN
  IF current_database()<>'precure_local' OR evidence IS NULL OR remote_id IS NULL OR
      evidence NOT IN ('SUCCESS','PENDING','ONHOLD','CANCELLED','FAILED') THEN RETURN NULL; END IF;
  SELECT r.id,r.status,r.provider_refund_id,r.appointment_id,a.branch_id,c.amount_paise AS paid INTO item
    FROM public.refunds r JOIN public.appointments a ON a.id=r.appointment_id AND a.org_id=tenant
    JOIN public.payment_attempts t ON t.id=r.sandbox_attempt AND t.entity_reference_id=a.id
    JOIN public.sandbox_captures c ON c.attempt_id=t.id AND c.payment_id=payment
    WHERE r.refund_reference=ref AND r.amount_paise=paise AND t.provider_ref=order_ref AND a.payment_reference=order_ref
      AND t.provider_name='CASHFREE_SANDBOX' AND t.merchant_hash=merchant
    FOR UPDATE OF a,r;
  IF NOT FOUND OR item.status='INITIATED' OR (item.provider_refund_id IS NOT NULL AND item.provider_refund_id<>remote_id)
    THEN RETURN NULL; END IF;
  IF item.status='SUCCESS' OR (item.status='REFUND_FAILED_RECONCILE' AND evidence<>'SUCCESS') THEN RETURN item.status; END IF;
  result:=CASE WHEN evidence IN ('FAILED','CANCELLED') THEN 'REFUND_FAILED_RECONCILE' ELSE evidence END;
  IF result='SUCCESS' THEN
    IF paise+(SELECT coalesce(sum(amount_paise),0) FROM public.refunds WHERE appointment_id=item.appointment_id
        AND status='SUCCESS')>item.paid THEN RETURN NULL; END IF;
    INSERT INTO public.sandbox_refund_postings(refund_id,amount_paise) VALUES (item.id,paise);
  END IF;
  IF result<>item.status THEN
    UPDATE public.refunds SET status=result,provider_refund_id=remote_id WHERE id=item.id;
    INSERT INTO public.audit_events(org_id,branch_id,action,target_entity,target_id,metadata_json)
      VALUES(tenant,item.branch_id,'SANDBOX_REFUND_'||result,'REFUND',item.id,jsonb_build_object('from',item.status));
    IF result IN ('SUCCESS','REFUND_FAILED_RECONCILE') THEN
      INSERT INTO public.outbox_messages(event_type,event_key,payload_json)
        VALUES('SANDBOX_REFUND_'||result,'refund:'||item.id||':'||result,jsonb_build_object('id',item.id));
    END IF;
  END IF;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.apply_sandbox_refund(uuid,text,text,text,text,text,bigint,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.apply_sandbox_refund(uuid,text,text,text,text,text,bigint,text) TO precure_api;
"""
