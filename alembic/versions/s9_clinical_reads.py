"""Local referral/status reads and revision-bound report authorization. No backfill."""

from alembic import op

revision = "s9_clinical_reads"
down_revision = "s8_clinical"


def upgrade():
    op.execute(RELEASE)
    op.execute(CHOICE)
    op.execute(STATUS)


def downgrade():
    raise RuntimeError("Forward only; restore the reviewed backup.")


RELEASE = """
ALTER TABLE laboratory_samples ADD COLUMN release_revision uuid;
GRANT SELECT(release_revision) ON laboratory_samples TO precure_api;
-- A previously released row or an edited document is never silently approved.
CREATE FUNCTION public.bind_local_release() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
    NEW.release_revision:=NULL;
    IF OLD.local_sample AND NEW.local_sample AND OLD.stage='VERIFIED' AND NEW.stage='RELEASED' THEN
        IF NEW.local_digest IS DISTINCT FROM OLD.local_digest OR NEW.local_digest IS NULL
          OR NEW.verified_by_account_id IS DISTINCT FROM OLD.verified_by_account_id
          OR NEW.private_pdf_object_key IS DISTINCT FROM OLD.private_pdf_object_key
          OR NEW.diagnostic_order_id<>OLD.diagnostic_order_id
          OR NOT EXISTS (
            SELECT FROM public.diagnostic_orders d JOIN public.branches b ON b.id=d.branch_id AND b.active
            JOIN public.memberships m ON m.branch_id=b.id AND m.org_id=b.org_id AND m.scope_type='BRANCH'
            JOIN public.accounts u ON u.id=m.account_id AND u.org_id=b.org_id AND u.active AND u.verified_contact
            JOIN public.clinical_assignments g ON g.membership_id=m.id AND g.resource_id=d.lab_resource_id
            WHERE d.id=NEW.diagnostic_order_id AND d.local_encounter IS NOT NULL AND d.status='REPORT_READY'
              AND u.id=OLD.verified_by_account_id AND m.role IN ('DOCTOR','ADMIN','SUPER_ADMIN') AND g.capability='VERIFY'
          ) THEN RAISE EXCEPTION 'RELEASE_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
        NEW.release_revision:=gen_random_uuid();
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER bind_local_release BEFORE UPDATE OF stage,local_digest,local_sample,private_pdf_object_key,
    diagnostic_order_id,verified_by_account_id,release_revision ON laboratory_samples
    FOR EACH ROW WHEN (OLD.local_sample OR NEW.local_sample) EXECUTE FUNCTION public.bind_local_release();
"""

CHOICE = """
-- Only the primary patient can review a referral for consent. Do not project notes,
-- previous versions, identity fields, object keys or a family member's recommendation.
CREATE FUNCTION public.local_choice_view(tenant uuid,visit uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('site',a.branch_id,'appointmentId',a.id,'encounterId',e.id,'version',e.version,
      'panelCodes',e.recommended_panels,'totalPaise',quote.total,'status',
        CASE WHEN c.encounter_id IS NULL THEN 'PENDING_CHOICE'
             WHEN NOT c.accepted THEN 'EXTERNAL_ONLY'
             WHEN c.total_paise<>quote.total OR c.recorded_at<=clock_timestamp()-interval '24 hours' THEN 'RECONFIRM'
             ELSE 'INTERNAL_ACCEPTED' END)
    FROM public.appointments a
    JOIN LATERAL (SELECT * FROM public.clinical_encounters WHERE appointment_id=a.id ORDER BY version DESC LIMIT 1) e ON true
    LEFT JOIN public.clinical_choices c ON c.encounter_id=e.id AND c.account_id=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid
    JOIN LATERAL (
        SELECT sum(o.price_paise) AS total,count(*) AS matched FROM public.catalogue_offerings o
        WHERE o.branch_id=a.branch_id AND o.org_id=tenant AND o.stream='DIAGNOSTIC_LAB'
          AND o.public_slug='vaishali-nagar-centre' AND NOT o.is_outsourced AND o.price_paise>0
          AND o.service_code=ANY(e.recommended_panels)
    ) quote ON quote.matched=cardinality(e.recommended_panels) AND quote.total BETWEEN 1 AND 9007199254740991
    WHERE a.id=visit AND a.org_id=tenant AND public.clinical_scope(tenant,visit,'CHOICE')=a.branch_id
      AND a.status IN ('IN_CONSULT','COMPLETED') AND e.local_kind='CONSULTATION' AND e.patient_id=a.patient_id
      AND NOT EXISTS (SELECT FROM public.diagnostic_orders WHERE local_visit=a.id)
$$;
REVOKE ALL ON FUNCTION public.local_choice_view(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.local_choice_view(uuid,uuid) TO precure_api;
"""

STATUS = """
-- Use persisted stage pairs rather than treating an idempotency receipt as current state.
CREATE FUNCTION public.local_order_view(tenant uuid,target uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('site',a.branch_id,'orderId',d.id,'stage',coalesce(s.stage,'ORDERED'),
      'reportId',CASE WHEN s.stage='RELEASED' AND s.release_revision IS NOT NULL
        AND public.clinical_scope(tenant,a.id,'CHOICE')=a.branch_id THEN s.id END)
    FROM public.diagnostic_orders d
    JOIN public.appointments a ON a.id=d.local_visit AND a.org_id=tenant AND a.branch_id=d.branch_id AND a.patient_id=d.patient_id
    JOIN public.clinical_encounters e ON e.id=d.local_encounter AND e.appointment_id=a.id AND e.patient_id=a.patient_id
    LEFT JOIN public.laboratory_samples s ON s.diagnostic_order_id=d.id AND s.local_sample
    WHERE d.id=target AND (
      public.clinical_scope(tenant,a.id,'CHOICE')=a.branch_id OR
      (public.clinical_scope(tenant,a.id,'ORDER')=a.branch_id AND e.clinician_account_id=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid) OR
      public.clinical_scope(tenant,d.id,'PROCESSING')=a.branch_id OR public.clinical_scope(tenant,d.id,'VERIFIED')=a.branch_id)
      AND (d.status,coalesce(s.stage,'ORDERED')) IN (('REGISTERED','ORDERED'),('SAMPLE_COLLECTED','BARCODE_COLLECTED'),
         ('PROCESSING','PROCESSING'),('REPORT_READY','VERIFIED'),('RELEASED','RELEASED'))
$$;
REVOKE ALL ON FUNCTION public.local_order_view(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.local_order_view(uuid,uuid) TO precure_api;
"""
