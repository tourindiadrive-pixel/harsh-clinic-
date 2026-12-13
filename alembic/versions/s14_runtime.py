"""Local event, recovery and private storage boundaries."""

from alembic import op

revision = "s14_runtime"
down_revision = "s13_workspace"


def upgrade():
    op.execute("""
    CREATE FUNCTION public.queue_notify() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
    DECLARE site uuid;
    BEGIN
      IF TG_TABLE_NAME='recovery_choices' THEN
        SELECT branch_id INTO site FROM public.appointments WHERE id=coalesce(NEW.appointment_id,OLD.appointment_id);
      ELSE site:=coalesce(NEW.branch_id,OLD.branch_id); END IF;
      IF site IS NOT NULL THEN PERFORM pg_notify('desk_'||replace(site::text,'-',''),''); END IF;
      RETURN NULL;
    END $$;
    CREATE TRIGGER desk_changed AFTER INSERT OR UPDATE OR DELETE ON queue_entries FOR EACH ROW EXECUTE FUNCTION public.queue_notify();
    CREATE TRIGGER resource_changed AFTER UPDATE OF active,credentials_verified,display_label ON practitioners FOR EACH ROW EXECUTE FUNCTION public.queue_notify();
    CREATE TRIGGER availability_changed AFTER INSERT OR UPDATE OR DELETE ON recovery_choices FOR EACH ROW EXECUTE FUNCTION public.queue_notify();
    """)
    op.execute("""CREATE TABLE legacy_stage(batch uuid PRIMARY KEY, payload jsonb NOT NULL);
        ALTER TABLE legacy_stage ENABLE ROW LEVEL SECURITY;
        REVOKE ALL ON legacy_stage FROM PUBLIC;""")
    op.execute(STORAGE)
    op.execute(JOBS)


def downgrade():
    raise RuntimeError("Stop at s14_runtime; do not drop grant or audit history")


STORAGE = """
CREATE TABLE report_redemptions (nonce_hash text PRIMARY KEY, sample uuid NOT NULL REFERENCES laboratory_samples, redeemed timestamptz NOT NULL DEFAULT now());
REVOKE ALL ON report_redemptions FROM PUBLIC;
GRANT INSERT ON report_redemptions TO precure_api;
-- Only a current primary/consented patient under existing RLS, or the actual
-- signing clinician with a current assignment and patient-approved referral.
CREATE FUNCTION public.report_scope(tenant uuid,target uuid) RETURNS TABLE(site uuid, revision uuid, checksum text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT d.branch_id,s.release_revision,s.local_digest FROM public.laboratory_samples s
 JOIN public.diagnostic_orders d ON d.id=s.diagnostic_order_id
 JOIN public.appointments a ON a.id=d.local_visit AND a.patient_id=d.patient_id AND a.branch_id=d.branch_id AND a.org_id=tenant
 JOIN public.clinical_encounters e ON e.id=d.local_encounter AND e.appointment_id=a.id AND e.patient_id=a.patient_id
 JOIN public.clinical_choices c ON c.encounter_id=e.id AND c.accepted
 JOIN public.patients p ON p.id=a.patient_id AND p.org_id=tenant AND p.primary_account_id=c.account_id
 WHERE s.id=target AND s.local_sample AND s.release_revision IS NOT NULL AND s.local_digest IS NOT NULL
 AND s.stage='RELEASED' AND d.status='RELEASED' AND (
   (public.workspace_member(d.branch_id,ARRAY['PATIENT']) AND p.id IN (SELECT public.visible_patient_ids()))
   OR (e.clinician_account_id=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid
     AND public.clinical_scope(tenant,a.id,'ORDER')=d.branch_id))
$$;
REVOKE ALL ON FUNCTION public.report_scope(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.report_scope(uuid,uuid) TO precure_api;
"""

JOBS = """
CREATE TABLE sync_leases(target uuid PRIMARY KEY, token uuid NOT NULL, due timestamptz NOT NULL);
REVOKE ALL ON sync_leases FROM PUBLIC;
CREATE FUNCTION public.sync_claim(merchant text, allow_refund boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE item record; lease uuid;
BEGIN
 IF current_database()<>'precure_local' THEN RETURN NULL; END IF;
 FOR item IN SELECT x.* FROM (
 SELECT t.id,t.provider_ref AS ord,NULL::text AS ref,t.amount_paise AS paise,t.created_at FROM public.payment_attempts t
 JOIN public.appointments a ON a.id=t.entity_reference_id AND a.payment_reference=t.provider_ref
 JOIN public.organizations o ON o.id=a.org_id AND o.org_key='org-precure-healthcare'
 WHERE t.provider_name='CASHFREE_SANDBOX' AND t.merchant_hash=merchant AND t.status IN ('INITIATING','ACTIVE','PENDING','ABANDONED','FAILED') AND a.status='PENDING_PAYMENT'
 UNION ALL
 SELECT r.id,t.provider_ref,r.refund_reference,r.amount_paise,r.created_at FROM public.refunds r
 JOIN public.payment_attempts t ON t.id=r.sandbox_attempt AND t.entity_reference_id=r.appointment_id
 JOIN public.appointments a ON a.id=r.appointment_id AND a.payment_reference=t.provider_ref
 JOIN public.organizations o ON o.id=a.org_id AND o.org_key='org-precure-healthcare'
 WHERE allow_refund AND t.provider_name='CASHFREE_SANDBOX' AND t.merchant_hash=merchant AND r.status IN ('SUBMITTING','PENDING','ONHOLD','REFUND_FAILED_RECONCILE')
 ) x LEFT JOIN public.sync_leases l ON x.id=l.target
 WHERE x.created_at<now()-interval '5 minutes' AND (l.due IS NULL OR l.due<=now()) ORDER BY coalesce(l.due,x.created_at),x.id LIMIT 32 LOOP
  INSERT INTO public.sync_leases VALUES(item.id,gen_random_uuid(),now()+interval '2 minutes')
   ON CONFLICT(target) DO UPDATE SET token=excluded.token,due=excluded.due WHERE public.sync_leases.due<=now() RETURNING token INTO lease;
  IF FOUND THEN RETURN to_jsonb(item)||jsonb_build_object('lease',lease); END IF;
 END LOOP;
 RETURN NULL;
END $$;
CREATE FUNCTION public.sync_finish(target_id uuid,lease uuid,merchant text,proof jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE item record; result text; outcome text;
BEGIN
 UPDATE public.sync_leases SET due=now()+interval '5 minutes',token=gen_random_uuid()
 WHERE target=target_id AND token=lease AND due>clock_timestamp();
 IF NOT FOUND THEN RETURN 'STALE'; END IF;
 SELECT a.org_id,a.branch_id,t.provider_ref,r.refund_reference,coalesce(r.amount_paise,t.amount_paise) AS amount INTO STRICT item
 FROM public.payment_attempts t JOIN public.appointments a ON a.id=t.entity_reference_id
 LEFT JOIN public.refunds r ON r.sandbox_attempt=t.id AND r.id=target_id AND r.appointment_id=a.id
 WHERE (t.id=target_id OR r.id=target_id) AND t.merchant_hash=merchant AND t.provider_name='CASHFREE_SANDBOX';
 IF proof->>'failure' IN ('UNAVAILABLE','MISMATCH') THEN outcome:=proof->>'failure';
 ELSE
  IF item.refund_reference IS NULL THEN
   result:=public.apply_sandbox_payment(item.org_id,merchant,item.provider_ref,item.amount,proof->>'state',proof->>'payment');
  ELSE
   result:=public.apply_sandbox_refund(item.org_id,merchant,item.refund_reference,item.provider_ref,proof->>'payment',proof->>'remote',item.amount,proof->>'state');
  END IF;
  outcome:=CASE WHEN result='SUCCESS' THEN 'MATCHED' WHEN result IN ('ACTIVE','PENDING','ONHOLD') THEN 'PENDING'
    WHEN result IN ('REFUND_REQUIRED','REFUND_FAILED_RECONCILE','FAILED','ABANDONED','EXPIRED','TERMINATED') THEN result ELSE 'MISMATCH' END;
 END IF;
 INSERT INTO public.audit_events(org_id,branch_id,action,target_entity,target_id) VALUES(item.org_id,item.branch_id,'SYNC_'||outcome,
 CASE WHEN item.refund_reference IS NULL THEN 'PAYMENT' ELSE 'REFUND' END,target_id);
 RETURN outcome;
END $$;
REVOKE ALL ON FUNCTION public.sync_claim(text,boolean),public.sync_finish(uuid,uuid,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sync_claim(text,boolean),public.sync_finish(uuid,uuid,text,jsonb) TO precure_worker;
CREATE FUNCTION public.retry_audit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 INSERT INTO public.audit_events(org_id,branch_id,action,target_entity,target_id)
 SELECT a.org_id,a.branch_id,'NOTIFY_'||NEW.state,'NOTIFICATION',i.id FROM public.notification_intents i
 JOIN public.appointments a ON a.id=i.appointment_id WHERE i.event_id=NEW.id;
 RETURN NULL;
END $$;
CREATE TRIGGER retry_audit AFTER UPDATE OF state ON outbox_messages FOR EACH ROW
 WHEN(NEW.event_type='LOCAL_NOTIFICATION' AND OLD.state='PROCESSING' AND NEW.state<>OLD.state) EXECUTE FUNCTION public.retry_audit();
"""
