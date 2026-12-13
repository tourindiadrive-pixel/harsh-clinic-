"""Branch projections and queue isolation for the connected local workspace."""

from alembic import op

revision = "s13_workspace"
down_revision = "s10_notifications"


def upgrade():
    for statement in (ACCESS, QUEUE, WORK, CRM, FINANCE):
        op.execute(statement)


def downgrade():
    raise RuntimeError("Forward only. Restore a reviewed backup.")


ACCESS = """
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_membership ON memberships FOR SELECT TO precure_api USING
 (account_id=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid AND scope_type='BRANCH');
ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_account ON accounts FOR SELECT TO precure_api USING
 (id=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid);
ALTER TABLE idempotency_keys ENABLE ROW LEVEL SECURITY;
CREATE POLICY scoped_retry ON idempotency_keys FOR SELECT TO precure_api USING
 (key=current_setting('request.retry_scope',true));
CREATE POLICY store_retry ON idempotency_keys FOR INSERT TO precure_api WITH CHECK (body_hash IS NOT NULL);
CREATE POLICY appointment_site ON appointments AS RESTRICTIVE TO precure_api USING
 (EXISTS(SELECT FROM memberships m WHERE m.branch_id=appointments.branch_id AND m.org_id=appointments.org_id AND m.role='PATIENT'));
CREATE POLICY diagnostic_site ON diagnostic_orders AS RESTRICTIVE TO precure_api USING
 (EXISTS(SELECT FROM memberships m WHERE m.branch_id=diagnostic_orders.branch_id AND m.role='PATIENT'));
CREATE TABLE local_clients(branch_id uuid REFERENCES branches,patient uuid REFERENCES patients,
    vip boolean NOT NULL DEFAULT false,PRIMARY KEY(branch_id,patient));
ALTER TABLE local_clients ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON local_clients FROM PUBLIC;
CREATE TABLE desk_permissions(membership_id uuid PRIMARY KEY REFERENCES memberships ON DELETE CASCADE,
    cancel_visit boolean NOT NULL DEFAULT false);
REVOKE ALL ON desk_permissions FROM PUBLIC;
CREATE FUNCTION public.workspace_member(site uuid, roles text[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT current_database()='precure_local' AND EXISTS(SELECT FROM public.memberships m
 JOIN public.branches b ON b.id=m.branch_id AND b.org_id=m.org_id AND b.active
 JOIN public.organizations o ON o.id=b.org_id AND o.org_key='org-precure-healthcare'
 JOIN public.accounts a ON a.id=m.account_id AND a.org_id=m.org_id AND a.active AND a.verified_contact
 WHERE b.id=site AND m.scope_type='BRANCH' AND m.role=ANY(roles)
 AND a.id=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid)
$$;
REVOKE ALL ON FUNCTION public.workspace_member(uuid,text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.workspace_member(uuid,text[]) TO precure_api;
CREATE FUNCTION public.desk_cancel(site uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT public.workspace_member(site,ARRAY['STAFF','ADMIN','SUPER_ADMIN']) AND EXISTS(
 SELECT FROM public.memberships m JOIN public.desk_permissions g ON g.membership_id=m.id AND g.cancel_visit
 WHERE m.branch_id=site AND m.scope_type='BRANCH' AND m.role IN ('STAFF','ADMIN','SUPER_ADMIN')
 AND m.account_id=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid)
$$;
REVOKE ALL ON FUNCTION public.desk_cancel(uuid) FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.recovery_scope(tenant uuid,target uuid,operation text) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT a.branch_id FROM public.appointments a JOIN public.patients p ON p.id=a.patient_id AND p.org_id=a.org_id
 JOIN public.branches b ON b.id=a.branch_id AND b.org_id=a.org_id
 WHERE a.org_id=tenant AND a.id=target AND CASE
 WHEN operation='CANCEL' AND public.desk_cancel(a.branch_id) THEN true
 WHEN operation IN ('CANCEL','FULL_REFUND','RESCHEDULE') THEN public.workspace_member(a.branch_id,ARRAY['PATIENT'])
   AND p.primary_account_id=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid
 WHEN operation='UNAVAILABLE' THEN public.workspace_member(a.branch_id,ARRAY['STAFF','ADMIN','SUPER_ADMIN'])
 ELSE public.workspace_member(a.branch_id,ARRAY['ADMIN','SUPER_ADMIN']) END
$$;
"""

QUEUE = """
CREATE FUNCTION public.lock_lane(site uuid,doctor uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT public.workspace_member(site,ARRAY['STAFF','ADMIN']) THEN RETURN false; END IF;
 PERFORM p.id FROM public.practitioners p JOIN public.branches b ON b.id=p.branch_id AND b.org_id=p.org_id
 WHERE b.id=site AND p.id=doctor AND p.active AND p.credentials_verified FOR UPDATE OF p;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.lock_lane(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_lane(uuid,uuid) TO precure_api;
-- The booked practitioner is the assignment. Never accept a different resource from a browser.
CREATE FUNCTION public.admit_visit(site uuid,visit uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE doctor uuid; result uuid; seq int; today date:=(now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
 IF NOT public.workspace_member(site,ARRAY['STAFF','ADMIN']) THEN RETURN NULL; END IF;
 SELECT a.practitioner_id INTO doctor FROM public.appointments a JOIN public.branches b ON b.id=a.branch_id AND b.org_id=a.org_id
 JOIN public.practitioners p ON p.id=a.practitioner_id AND p.branch_id=b.id AND p.org_id=b.org_id AND p.active AND p.credentials_verified
 WHERE a.branch_id=site AND a.id=visit AND a.status='CONFIRMED' AND (a.slot_start_at AT TIME ZONE 'Asia/Kolkata')::date=today FOR UPDATE OF a,p;
 IF NOT FOUND OR EXISTS(SELECT FROM public.queue_entries WHERE appointment_id=visit)
 OR EXISTS(SELECT FROM public.recovery_choices WHERE appointment_id=visit AND decision IS NULL) THEN RETURN NULL; END IF;
 SELECT coalesce(max(queue_sequence),0)+1 INTO seq FROM public.queue_entries WHERE practitioner_id=doctor AND business_date=today;
 INSERT INTO public.queue_entries(branch_id,appointment_id,practitioner_id,business_date,queue_sequence,token_number)
 VALUES(site,visit,doctor,today,seq,'T-'||seq) RETURNING id INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.admit_visit(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admit_visit(uuid,uuid) TO precure_api;
CREATE FUNCTION public.queue_progress() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 UPDATE public.appointments SET status=NEW.state,updated_at=clock_timestamp() WHERE id=NEW.appointment_id
 AND branch_id=NEW.branch_id AND practitioner_id=NEW.practitioner_id AND status IN ('BOOKED','CONFIRMED','CHECKED_IN','CALLED','IN_CONSULT');
 IF NOT FOUND THEN RAISE EXCEPTION 'Stale appointment' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER sync_visit AFTER UPDATE OF state ON queue_entries FOR EACH ROW
 WHEN (NEW.state IN ('CHECKED_IN','CALLED','IN_CONSULT','COMPLETED') AND OLD.state<>NEW.state) EXECUTE FUNCTION public.queue_progress();
CREATE FUNCTION public.desk_queue(site uuid) RETURNS TABLE(visit uuid,resource uuid,practitioner text,token text,state text,version bigint,ahead bigint,available boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT q.appointment_id,p.id,p.display_label::text,q.token_number::text,q.state::text,q.version,
 CASE WHEN q.state IN ('CHECKED_IN','WAITING') THEN row_number() OVER(PARTITION BY p.id ORDER BY
 CASE q.state WHEN 'CHECKED_IN' THEN 0 WHEN 'WAITING' THEN 1 ELSE 2 END,q.queue_sequence)-1 ELSE 0 END,
 p.active AND p.credentials_verified AND NOT EXISTS(SELECT FROM public.recovery_choices c WHERE c.appointment_id=q.appointment_id AND c.decision IS NULL)
 FROM public.queue_entries q JOIN public.practitioners p ON p.id=q.practitioner_id AND p.branch_id=q.branch_id
 JOIN public.appointments a ON a.id=q.appointment_id AND a.branch_id=q.branch_id AND a.org_id=p.org_id AND a.practitioner_id=p.id
 JOIN public.branches b ON b.id=q.branch_id AND b.org_id=a.org_id AND b.active
 WHERE q.branch_id=site AND q.business_date=(now() AT TIME ZONE 'Asia/Kolkata')::date
 AND public.queue_source_matches(q.appointment_id,site,p.id) AND q.state IN ('WAITING','CHECKED_IN','CALLED','IN_CONSULT')
$$;
REVOKE ALL ON FUNCTION public.desk_queue(uuid) FROM PUBLIC;
"""

WORK = """
CREATE FUNCTION public.workspace_rows(site uuid,area text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid:=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid;
 tenant uuid; today date:=(now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
 SELECT org_id INTO tenant FROM public.branches WHERE id=site AND active;
 IF area IN ('queue','display') AND public.workspace_member(site,ARRAY['STAFF','ADMIN']) THEN
   RETURN (SELECT coalesce(jsonb_agg(CASE WHEN area='display' THEN jsonb_build_object('token',token,'practitioner',practitioner,'state',state)
    ELSE to_jsonb(q) END ORDER BY practitioner,ahead,token),'[]') FROM public.desk_queue(site) q);
 ELSIF (area='visits' AND public.workspace_member(site,ARRAY['PATIENT'])) OR
       (area='bookings' AND public.workspace_member(site,ARRAY['STAFF','ADMIN','SUPER_ADMIN'])) THEN
   RETURN (SELECT coalesce(jsonb_agg(to_jsonb(row)),'[]') FROM (
    SELECT a.id,a.slot_start_at AS start,p.display_label AS practitioner,
     CASE WHEN a.status='PENDING_PAYMENT' AND (h.hold_expires_at IS NULL OR h.hold_expires_at<=now() OR h.status<>'ACTIVE') THEN 'EXPIRED' ELSE a.status END AS status,
     a.advance_paid_paise AS paid,
     a.slot_start_at<clock_timestamp()+interval '5 hours' AS late, (a.slot_start_at AT TIME ZONE 'Asia/Kolkata')::date=today AS today,
     (area='visits' OR public.desk_cancel(site)) AS cancel, q.token,q.ahead,q.state AS queue,
     CASE WHEN c.decision IS NULL THEN c.due_at END AS deadline,
     EXISTS(SELECT FROM public.patient_reviews r WHERE r.appointment_id=a.id) AS reviewed,
     coalesce((SELECT jsonb_agg(jsonb_build_object('status',r.status,'paise',r.amount_paise)) FROM public.refunds r WHERE r.appointment_id=a.id),'[]') AS refunds,
     CASE WHEN c.due_at IS NOT NULL AND c.decision IS NULL AND area='visits' THEN
       (SELECT coalesce(jsonb_agg(to_jsonb(opt)),'[]') FROM (SELECT w.id,w.start_at AS start,pr.display_label AS practitioner FROM public.slots w
        JOIN public.practitioners pr ON pr.id=w.practitioner_id AND pr.branch_id=site AND pr.org_id=tenant AND pr.active AND pr.credentials_verified
        JOIN public.resource_services rs ON rs.practitioner_id=pr.id AND rs.service_id=h.service_id
        JOIN public.catalogue_offerings o ON o.id=h.service_id AND o.branch_id=site AND o.org_id=tenant AND o.consultation
        WHERE w.end_at=w.start_at+interval '30 minutes' AND pr.category IN ('DOCTOR','DIETITIAN','QUALIFIED_PRACTITIONER')
        AND NOT EXISTS(SELECT FROM public.appointments other WHERE other.patient_id=a.patient_id AND other.slot_start_at=w.start_at AND other.status NOT IN ('CANCELLED','NO_SHOW'))
        AND w.branch_id=site AND w.id<>h.slot_id AND w.start_at>now() AND w.booked_count+public.active_hold_count(w.id)<w.capacity_limit
        ORDER BY w.start_at LIMIT 20) opt) ELSE '[]'::jsonb END AS options
    FROM public.appointments a JOIN public.patients pat ON pat.id=a.patient_id AND pat.org_id=tenant
    JOIN public.practitioners p ON p.id=a.practitioner_id AND p.org_id=tenant AND p.branch_id=site
    LEFT JOIN public.recovery_choices c ON c.appointment_id=a.id LEFT JOIN public.slot_holds h ON h.id=a.hold_id
    LEFT JOIN public.desk_queue(site) q ON q.visit=a.id
    WHERE a.branch_id=site AND a.org_id=tenant AND (area='bookings' OR pat.primary_account_id=actor)
    ORDER BY abs(extract(epoch FROM a.slot_start_at-now())),a.id LIMIT 100) row);
 ELSIF area='team' AND public.workspace_member(site,ARRAY['ADMIN','SUPER_ADMIN']) THEN
   RETURN (SELECT coalesce(jsonb_agg(to_jsonb(row)),'[]') FROM (
    SELECT m.role,substr(md5(site::text||m.id::text),1,12) AS ref, u.active AND u.verified_contact AS active,
      g.id IS NOT NULL AS pos,coalesce(g.authorize_cash,false) AS cash,coalesce(d.cancel_visit,false) AS cancellation,
      (SELECT count(*) FROM public.clinical_assignments x WHERE x.membership_id=m.id) AS assignments,
      (SELECT count(*) FROM public.audit_events e WHERE e.branch_id=site AND e.org_id=tenant AND e.actor_account_id=u.id
        AND (e.created_at AT TIME ZONE 'Asia/Kolkata')::date=today AND e.action IN ('QUEUE','ADMIT','POS_SETTLE','MODERATE_REVIEWED','MODERATE_ABUSE','MODERATE_PRIVACY','NOTIFY_QUEUE')) AS actions
    FROM public.memberships m JOIN public.accounts u ON u.id=m.account_id AND u.org_id=tenant
    LEFT JOIN (SELECT membership_id AS id,authorize_cash FROM public.pos_permissions) g ON g.id=m.id
    LEFT JOIN public.desk_permissions d ON d.membership_id=m.id
    WHERE m.branch_id=site AND m.org_id=tenant AND m.scope_type='BRANCH' AND m.role<>'PATIENT' ORDER BY m.role,m.id LIMIT 200) row);
 ELSIF area='doctor' AND public.workspace_member(site,ARRAY['DOCTOR']) THEN
   RETURN (SELECT coalesce(jsonb_agg(to_jsonb(row)),'[]') FROM (
     SELECT a.id,a.slot_start_at AS start,a.status,p.category,p.display_label AS practitioner,e.id AS encounter,e.recommended_panels AS panels,
       c.accepted IS TRUE AND c.recorded_at>now()-interval '24 hours' AND NOT EXISTS(SELECT FROM public.diagnostic_orders WHERE local_visit=a.id) AS ready
     FROM public.appointments a JOIN public.practitioners p ON p.id=a.practitioner_id
     LEFT JOIN LATERAL (SELECT * FROM public.clinical_encounters WHERE appointment_id=a.id ORDER BY version DESC LIMIT 1) e ON e.clinician_account_id=actor
     LEFT JOIN public.clinical_choices c ON c.encounter_id=e.id
     WHERE a.org_id=tenant AND a.branch_id=site AND a.status IN ('IN_CONSULT','COMPLETED')
     AND public.clinical_scope(tenant,a.id,'DIET_PLAN')=site ORDER BY a.slot_start_at DESC LIMIT 100) row);
 ELSIF area='windows' AND public.workspace_member(site,ARRAY['DOCTOR']) THEN
   RETURN (SELECT coalesce(jsonb_agg(to_jsonb(row)),'[]') FROM (SELECT w.id,w.start_at AS start,p.display_label AS practitioner
    FROM public.slots w JOIN public.practitioners p ON p.id=w.practitioner_id AND p.org_id=tenant AND p.branch_id=site AND p.active AND p.credentials_verified
    WHERE p.category='LAB_RESOURCE' AND w.branch_id=site AND w.start_at>now() AND w.booked_count+public.active_hold_count(w.id)<w.capacity_limit ORDER BY w.start_at LIMIT 50) row);
 ELSIF (area='reports' AND public.workspace_member(site,ARRAY['PATIENT'])) OR
       (area='lab' AND public.workspace_member(site,ARRAY['STAFF','DOCTOR','ADMIN','SUPER_ADMIN'])) THEN
   RETURN (SELECT coalesce(jsonb_agg(to_jsonb(row)),'[]') FROM (SELECT d.id,d.order_number AS number,d.collection_window_at AS start,
      v.doc->>'stage' AS stage,CASE WHEN area='reports' THEN v.doc->>'reportId' END AS report,
      public.clinical_scope(tenant,d.id,'PROCESSING') IS NOT NULL AS collect,
      public.clinical_scope(tenant,d.id,'VERIFIED') IS NOT NULL AS verify
     FROM public.diagnostic_orders d CROSS JOIN LATERAL (SELECT public.local_order_view(tenant,d.id) AS doc) v
     WHERE d.branch_id=site AND v.doc IS NOT NULL AND CASE WHEN area='reports' THEN public.clinical_scope(tenant,d.local_visit,'CHOICE')=site
      ELSE public.clinical_scope(tenant,d.id,'PROCESSING')=site OR public.clinical_scope(tenant,d.id,'VERIFIED')=site END
     ORDER BY d.collection_window_at DESC LIMIT 100) row);
 END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.workspace_rows(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.workspace_rows(uuid,text) TO precure_api;
"""

CRM = """
-- Only consenting completed visits enter the moderation queue. No comments in exports or aggregates.
CREATE FUNCTION public.crm_rows(site uuid,area text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT public.workspace_member(site,ARRAY['ADMIN','SUPER_ADMIN']) THEN RETURN NULL; END IF;
 IF area='clients' THEN
 RETURN (SELECT coalesce(jsonb_agg(to_jsonb(row)),'[]') FROM (
  SELECT 'C-'||substr(md5(site::text||p.id::text),1,12) AS ref,coalesce(c.vip,false) AS vip,
     count(*) FILTER(WHERE a.status='COMPLETED') AS visits,
     coalesce((SELECT sum(j.gross) FROM public.pos_journal j JOIN public.invoices i ON i.local_journal=j.invoice_id WHERE i.branch_id=site AND j.patient_id=p.id),0) AS billed
   FROM public.appointments a JOIN public.branches b ON b.id=a.branch_id AND b.org_id=a.org_id
   JOIN public.patients p ON p.id=a.patient_id AND p.org_id=a.org_id
   LEFT JOIN public.local_clients c ON c.branch_id=site AND c.patient=p.id
   WHERE a.branch_id=site GROUP BY p.id,c.vip ORDER BY max(a.slot_start_at) DESC,p.id LIMIT 500) row);
 ELSIF area='reviews' THEN
 RETURN (SELECT coalesce(jsonb_agg(to_jsonb(row)),'[]') FROM (SELECT r.id,r.comment,r.rating,r.created_at AS submitted
   FROM public.patient_reviews r JOIN public.appointments a ON a.id=r.appointment_id AND a.patient_id=r.patient_id
   JOIN public.branches b ON b.id=a.branch_id AND b.org_id=a.org_id
   WHERE a.branch_id=site AND a.status='COMPLETED' AND r.consent_public_review AND r.moderation_status='PENDING' ORDER BY r.created_at LIMIT 100) row);
 ELSIF area='ratings' THEN
 RETURN (SELECT jsonb_build_array(jsonb_build_object('count',count(*),'average',round(avg(r.rating),2)))
   FROM public.patient_reviews r JOIN public.appointments a ON a.id=r.appointment_id AND a.patient_id=r.patient_id
   JOIN public.branches b ON b.id=a.branch_id AND b.org_id=a.org_id
   WHERE a.branch_id=site AND a.status='COMPLETED' AND r.consent_public_review AND r.moderation_status='APPROVED');
 END IF;
 RETURN NULL;
END $$;
CREATE FUNCTION public.moderate(site uuid,target uuid,decision text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT public.workspace_member(site,ARRAY['ADMIN','SUPER_ADMIN']) OR decision NOT IN ('APPROVED','REJECTED') THEN RETURN false; END IF;
 UPDATE public.patient_reviews r SET moderation_status=decision FROM public.appointments a JOIN public.branches b ON b.id=a.branch_id AND b.org_id=a.org_id
 WHERE a.branch_id=site AND a.status='COMPLETED' AND a.id=r.appointment_id AND r.patient_id=a.patient_id AND r.id=target
 AND r.consent_public_review AND r.moderation_status='PENDING';
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.crm_rows(uuid,text),public.moderate(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.crm_rows(uuid,text),public.moderate(uuid,uuid,text) TO precure_api;
"""

FINANCE = """
CREATE FUNCTION public.pos_rows(site uuid,area text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE tenant uuid;
BEGIN
 SELECT org_id INTO tenant FROM public.branches WHERE id=site AND active;
 IF NOT public.pos_allowed(tenant,site,false) THEN RETURN NULL; END IF;
 IF area='invoices' THEN
 RETURN (SELECT coalesce(jsonb_agg(to_jsonb(row)),'[]') FROM (SELECT i.id,i.invoice_number AS number,i.total_paise AS gross,i.created_at AS issued
   FROM public.invoices i WHERE i.branch_id=site AND i.local_journal IS NOT NULL ORDER BY i.created_at DESC LIMIT 100) row);
 ELSIF area='pos' THEN
 RETURN (WITH sources AS (
   SELECT a.id,'CONSULTATION' AS kind,a.amount_paise AS gross,a.advance_paid_paise AS advance,h.service_id,a.slot_start_at AS start
   FROM public.appointments a JOIN public.slot_holds h ON h.id=a.hold_id AND h.patient_id=a.patient_id AND h.status='CONFIRMED'
   WHERE a.branch_id=site AND a.org_id=tenant AND a.status='COMPLETED'
   UNION ALL SELECT d.id,'DIAGNOSTIC',d.amount_paise,0,l.service_id,d.collection_window_at
   FROM public.diagnostic_orders d JOIN public.diagnostic_order_panels l ON l.diagnostic_order_id=d.id
   WHERE d.branch_id=site AND d.status='RELEASED' AND d.payment_mode='OFFLINE_AUTHORIZED_CASH' AND d.paid_paise=0
   AND (SELECT count(*) FROM public.diagnostic_order_panels WHERE diagnostic_order_id=d.id)=1)
  SELECT coalesce(jsonb_agg(to_jsonb(row)),'[]') FROM (SELECT s.id,s.start,s.kind,o.title,s.gross,s.advance,
    div(s.gross::numeric*r.basis_points+(10000+r.basis_points)/2,10000+r.basis_points) AS tax,
    u.id AS receipt,coalesce(u.amount_paise,0) AS upi,s.gross-s.advance-coalesce(u.amount_paise,0) AS cash,
    public.pos_allowed(tenant,site,true) AS cashier
    FROM sources s JOIN public.catalogue_offerings o ON o.id=s.service_id AND o.branch_id=site AND o.org_id=tenant AND o.price_paise=s.gross
    JOIN public.pos_tax_rules r ON r.service_id=o.id AND r.branch_id=site AND r.accountant_approved
    LEFT JOIN public.pos_upi_receipts u ON u.kind=s.kind AND u.source_id=s.id AND u.branch_id=site AND u.verified
    WHERE NOT EXISTS(SELECT FROM public.invoices WHERE consultation_appointment_id=s.id OR diagnostic_order_id=s.id)
    AND NOT EXISTS(SELECT FROM public.refunds WHERE appointment_id=s.id OR diagnostic_order_id=s.id)
    ORDER BY s.start DESC LIMIT 100) row);
 END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.pos_rows(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pos_rows(uuid,text) TO precure_api;
"""
