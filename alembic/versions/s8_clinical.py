"""Local-only clinical contracts on the v1.1 tables. No production PATHLAB mapping."""

from alembic import op

revision = "s8_clinical"
down_revision = "s7_pos"


def upgrade():
    for sql in (SCHEMA, SCOPE, SIGN, REFER, ADVANCE):
        op.execute(sql)


def downgrade():
    raise RuntimeError("Forward only; restore the reviewed backup.")


SCHEMA = """
-- No implicit permission from a role label. Provision per membership and resource.
CREATE TABLE clinical_assignments (
    membership_id uuid REFERENCES memberships ON DELETE CASCADE,
    resource_id uuid REFERENCES practitioners,
    capability text CHECK(capability IN ('SIGN','COLLECT','VERIFY')),
    PRIMARY KEY(membership_id,resource_id,capability)
);
ALTER TABLE clinical_encounters ADD COLUMN local_kind text CHECK(local_kind IN ('CONSULTATION','DIET_PLAN')),
    ADD COLUMN recommended_panels text[];
CREATE UNIQUE INDEX local_signed_version ON clinical_encounters(appointment_id,version) WHERE local_kind IS NOT NULL;
CREATE FUNCTION public.preserve_signed_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'SIGNED_VERSION_IMMUTABLE' USING ERRCODE='23514';
END $$;
CREATE TRIGGER preserve_signed_version BEFORE UPDATE OR DELETE ON clinical_encounters
    FOR EACH ROW WHEN (OLD.local_kind IS NOT NULL) EXECUTE FUNCTION public.preserve_signed_version();
CREATE TABLE clinical_choices (
    encounter_id uuid PRIMARY KEY REFERENCES clinical_encounters,
    account_id uuid NOT NULL REFERENCES accounts,
    accepted boolean NOT NULL,
    total_paise bigint NOT NULL CHECK(total_paise BETWEEN 0 AND 9007199254740991),
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE diagnostic_orders ADD COLUMN local_visit uuid REFERENCES appointments,
    ADD COLUMN local_encounter uuid REFERENCES clinical_choices,
    ADD COLUMN local_slot uuid REFERENCES slots;
CREATE UNIQUE INDEX local_visit_order ON diagnostic_orders(local_visit) WHERE local_visit IS NOT NULL;
ALTER TABLE laboratory_samples ADD COLUMN local_digest text,
    ADD COLUMN local_sample boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX local_order_sample ON laboratory_samples(diagnostic_order_id) WHERE local_sample;
REVOKE ALL ON clinical_choices,clinical_assignments FROM PUBLIC;
ALTER TABLE clinical_choices ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinical_encounters ENABLE ROW LEVEL SECURITY;
-- No key, path, barcode, signed content or digest is granted to the HTTP role.
CREATE POLICY local_release_evidence ON laboratory_samples AS RESTRICTIVE FOR SELECT TO precure_api
    USING (NOT local_sample OR (verified_by_account_id IS NOT NULL AND local_digest ~ '^[a-f0-9]{64}$'));
GRANT SELECT(local_sample) ON laboratory_samples TO precure_api;
"""

SCOPE = """
CREATE FUNCTION public.clinical_scope(tenant uuid,target uuid,operation text) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
    WITH resource AS (
      SELECT a.branch_id,a.patient_id,a.practitioner_id AS resource_id FROM public.appointments a
        WHERE a.id=target AND a.org_id=tenant AND operation IN ('CONSULTATION','DIET_PLAN','CHOICE','ORDER')
      UNION ALL
      SELECT d.branch_id,d.patient_id,d.lab_resource_id FROM public.diagnostic_orders d
        WHERE d.id=target AND d.local_encounter IS NOT NULL AND operation IN ('BARCODE_COLLECTED','PROCESSING','VERIFIED','RELEASED')
    )
    SELECT b.id FROM resource r JOIN public.branches b ON b.id=r.branch_id AND b.org_id=tenant AND b.active
      JOIN public.patients p ON p.id=r.patient_id AND p.org_id=tenant
      JOIN public.memberships m ON m.org_id=tenant AND m.branch_id=b.id AND m.scope_type='BRANCH'
      JOIN public.accounts u ON u.id=m.account_id AND u.org_id=tenant AND u.active AND u.verified_contact
      LEFT JOIN public.clinical_assignments g ON g.membership_id=m.id AND g.resource_id=r.resource_id
      LEFT JOIN public.practitioners c ON c.id=g.resource_id AND c.org_id=tenant AND c.branch_id=b.id
        AND c.active AND c.credentials_verified
      WHERE current_database()='precure_local' AND u.id=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid
      AND CASE
        WHEN operation='CHOICE' THEN m.role='PATIENT' AND p.primary_account_id=u.id
        WHEN operation='DIET_PLAN' THEN m.role='DOCTOR' AND g.capability='SIGN' AND c.category IN ('DOCTOR','DIETITIAN')
        WHEN operation IN ('CONSULTATION','ORDER') THEN m.role='DOCTOR' AND g.capability='SIGN' AND c.category='DOCTOR'
        WHEN operation IN ('BARCODE_COLLECTED','PROCESSING') THEN c.category='LAB_RESOURCE' AND g.capability='COLLECT'
             AND m.role IN ('STAFF','DOCTOR','ADMIN','SUPER_ADMIN')
        ELSE c.category='LAB_RESOURCE' AND g.capability='VERIFY' AND m.role IN ('DOCTOR','ADMIN','SUPER_ADMIN')
      END LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.clinical_scope(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.clinical_scope(uuid,uuid,text) TO precure_api;
"""

SIGN = """
CREATE FUNCTION public.sign_encounter(tenant uuid,visit uuid,kind text,content text,panels text[],previous uuid,reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a public.appointments%ROWTYPE; prior public.clinical_encounters%ROWTYPE; signed uuid; revision int;
BEGIN
    SELECT * INTO a FROM public.appointments WHERE id=visit AND org_id=tenant FOR UPDATE;
    IF NOT FOUND OR a.status NOT IN ('IN_CONSULT','COMPLETED') OR kind NOT IN ('CONSULTATION','DIET_PLAN')
       OR public.clinical_scope(tenant,visit,kind) IS DISTINCT FROM a.branch_id
       OR nullif(trim(content),'') IS NULL OR length(content)>4000 OR panels IS NULL OR cardinality(panels)>12
       OR (kind='DIET_PLAN' AND cardinality(panels)>0) THEN RETURN NULL; END IF;
    SELECT * INTO prior FROM public.clinical_encounters WHERE appointment_id=visit ORDER BY version DESC LIMIT 1;
    IF prior.id IS DISTINCT FROM previous OR (previous IS NULL AND reason IS NOT NULL)
       OR (previous IS NOT NULL AND (prior.local_kind IS DISTINCT FROM kind OR prior.patient_id<>a.patient_id
           OR prior.clinician_account_id<>current_setting('request.jwt.claim.account_id')::uuid
           OR nullif(trim(reason),'') IS NULL)) THEN RETURN NULL; END IF;
    revision:=coalesce(prior.version,0)+1;
    INSERT INTO public.clinical_encounters(appointment_id,patient_id,clinician_account_id,version,vitals_json,signed_content,
        amendment_reason,previous_encounter_id,local_kind,recommended_panels)
        VALUES(visit,a.patient_id,current_setting('request.jwt.claim.account_id')::uuid,revision,'{}',content,
          reason,previous,kind,panels) RETURNING id INTO signed;
    RETURN jsonb_build_object('encounterId',signed,'version',revision,'status','SIGNED_LOCAL');
END $$;
REVOKE ALL ON FUNCTION public.sign_encounter(uuid,uuid,text,text,text[],uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sign_encounter(uuid,uuid,text,text,text[],uuid,text) TO precure_api;
"""

REFER = """
-- Serialize signing, consent changes and order creation on the same visit.
CREATE FUNCTION public.local_referral(tenant uuid,visit uuid,encounter uuid,panels text[],decision boolean,quote bigint,slot uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a public.appointments%ROWTYPE; e public.clinical_encounters%ROWTYPE; w public.slots%ROWTYPE;
    choice public.clinical_choices%ROWTYPE; selected uuid[]; total numeric; created uuid:=gen_random_uuid();
    actor uuid:=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid;
BEGIN
    SELECT * INTO a FROM public.appointments WHERE id=visit AND org_id=tenant FOR UPDATE;
    IF NOT FOUND OR a.status NOT IN ('IN_CONSULT','COMPLETED') OR
       public.clinical_scope(tenant,visit,CASE WHEN decision IS NULL THEN 'ORDER' ELSE 'CHOICE' END) IS DISTINCT FROM a.branch_id
       OR EXISTS(SELECT FROM public.diagnostic_orders WHERE local_visit=visit) THEN RETURN NULL; END IF;
    SELECT * INTO e FROM public.clinical_encounters WHERE appointment_id=visit ORDER BY version DESC LIMIT 1;
    IF NOT FOUND OR e.id IS DISTINCT FROM encounter OR e.local_kind IS DISTINCT FROM 'CONSULTATION'
        OR e.patient_id<>a.patient_id OR e.recommended_panels IS DISTINCT FROM panels
        OR cardinality(panels) NOT BETWEEN 1 AND 12 THEN RETURN NULL; END IF;
    IF decision IS NOT NULL THEN
        INSERT INTO public.clinical_choices(encounter_id,account_id,accepted,total_paise) VALUES(encounter,actor,decision,quote)
          ON CONFLICT(encounter_id) DO UPDATE SET accepted=decision,total_paise=quote,account_id=actor,recorded_at=clock_timestamp();
        INSERT INTO public.audit_events(org_id,branch_id,actor_account_id,action,target_entity,target_id)
            VALUES(tenant,a.branch_id,actor,CASE WHEN decision THEN 'LAB_ACCEPTED' ELSE 'LAB_DECLINED' END,'ENCOUNTER',encounter);
        RETURN jsonb_build_object('encounterId',encounter,'status',CASE WHEN decision THEN 'INTERNAL_ACCEPTED' ELSE 'EXTERNAL_ONLY' END);
    END IF;
    SELECT * INTO choice FROM public.clinical_choices WHERE encounter_id=encounter AND accepted FOR UPDATE;
    IF NOT FOUND OR e.clinician_account_id<>actor OR NOT EXISTS(
        SELECT FROM public.patients p JOIN public.memberships m ON m.account_id=p.primary_account_id
        JOIN public.accounts u ON u.id=m.account_id AND u.active AND u.verified_contact AND u.org_id=tenant
        WHERE p.id=a.patient_id AND p.primary_account_id=choice.account_id AND m.branch_id=a.branch_id
          AND m.org_id=tenant AND m.role='PATIENT' AND m.scope_type='BRANCH') THEN RETURN NULL; END IF;
    SELECT s.* INTO w FROM public.slots s JOIN public.practitioners r ON r.id=s.practitioner_id AND r.org_id=tenant
        AND r.branch_id=s.branch_id AND r.category='LAB_RESOURCE' AND r.active AND r.credentials_verified
        JOIN public.branches b ON b.id=s.branch_id AND b.public_slug='vaishali-nagar-centre'
        WHERE s.id=slot AND s.branch_id=a.branch_id AND s.end_at=s.start_at+interval '30 minutes' FOR UPDATE OF s;
    IF NOT FOUND OR w.start_at<=clock_timestamp() OR w.booked_count+public.active_hold_count(slot)>=w.capacity_limit THEN RETURN NULL; END IF;
    SELECT array_agg(x.id),sum(x.price_paise) INTO selected,total FROM (
        SELECT o.id,o.price_paise FROM public.catalogue_offerings o JOIN public.resource_services r ON r.service_id=o.id
        WHERE o.org_id=tenant AND o.branch_id=a.branch_id AND o.stream='DIAGNOSTIC_LAB' AND NOT o.is_outsourced
          AND o.price_paise>0 AND o.service_code=ANY(panels) AND r.practitioner_id=w.practitioner_id FOR SHARE OF o,r
    ) x;
    IF cardinality(selected) IS DISTINCT FROM cardinality(panels) OR total IS DISTINCT FROM choice.total_paise
       OR choice.recorded_at<=clock_timestamp()-interval '24 hours' THEN RETURN NULL; END IF;
    INSERT INTO public.diagnostic_orders(id,branch_id,patient_id,lab_resource_id,order_number,collection_window_at,
          payment_mode,payment_reference,amount_paise,paid_paise,local_visit,local_encounter,local_slot)
        VALUES(created,a.branch_id,a.patient_id,w.practitioner_id,'LOCAL-'||created,w.start_at,
          'UNSETTLED_LOCAL','LAB-'||created,total,0,visit,encounter,slot);
    INSERT INTO public.diagnostic_order_panels SELECT created,unnest(selected);
    UPDATE public.slots SET booked_count=booked_count+1,version=version+1 WHERE id=slot;
    RETURN jsonb_build_object('orderId',created,'stage','ORDERED','panelCount',cardinality(selected));
END $$;
REVOKE ALL ON FUNCTION public.local_referral(uuid,uuid,uuid,text[],boolean,bigint,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.local_referral(uuid,uuid,uuid,text[],boolean,bigint,uuid) TO precure_api;
"""

ADVANCE = """
CREATE FUNCTION public.advance_sample(tenant uuid,target uuid,prior text,destination text,scan text,fingerprint text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE d public.diagnostic_orders%ROWTYPE; sample public.laboratory_samples%ROWTYPE; next_status text;
BEGIN
    SELECT * INTO d FROM public.diagnostic_orders WHERE id=target AND local_visit IS NOT NULL FOR UPDATE;
    IF NOT FOUND OR public.clinical_scope(tenant,target,destination) IS DISTINCT FROM d.branch_id
       OR scan IS NULL OR scan !~ '^[A-Z0-9-]{8,64}$' THEN RETURN NULL; END IF;
    SELECT status INTO next_status FROM (VALUES
      ('REGISTERED','ORDERED','BARCODE_COLLECTED','SAMPLE_COLLECTED'),
      ('SAMPLE_COLLECTED','BARCODE_COLLECTED','PROCESSING','PROCESSING'),
      ('PROCESSING','PROCESSING','VERIFIED','REPORT_READY'),
      ('REPORT_READY','VERIFIED','RELEASED','RELEASED')
    ) AS steps(current_status,from_stage,to_stage,status)
      WHERE current_status=d.status AND from_stage=prior AND to_stage=destination;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF prior='ORDERED' THEN
        IF EXISTS(SELECT FROM public.laboratory_samples WHERE diagnostic_order_id=target) THEN RETURN NULL; END IF;
        INSERT INTO public.laboratory_samples(diagnostic_order_id,barcode,stage,local_sample)
            VALUES(target,scan,destination,true) RETURNING * INTO sample;
    ELSE
        SELECT * INTO sample FROM public.laboratory_samples WHERE diagnostic_order_id=target AND local_sample FOR UPDATE;
        IF NOT FOUND OR sample.barcode<>scan OR sample.stage<>prior THEN RETURN NULL; END IF;
        IF destination IN ('VERIFIED','RELEASED') AND (fingerprint IS NULL OR fingerprint !~ '^[a-f0-9]{64}$') THEN RETURN NULL; END IF;
        IF destination='RELEASED' AND (sample.verified_by_account_id IS NULL OR sample.local_digest IS DISTINCT FROM fingerprint)
           THEN RETURN NULL; END IF;
        UPDATE public.laboratory_samples SET stage=destination,
           verified_by_account_id=CASE WHEN destination='VERIFIED' THEN current_setting('request.jwt.claim.account_id')::uuid ELSE verified_by_account_id END,
           local_digest=CASE WHEN destination='VERIFIED' THEN fingerprint ELSE local_digest END WHERE id=sample.id;
    END IF;
    UPDATE public.diagnostic_orders SET status=next_status,updated_at=clock_timestamp() WHERE id=target;
    RETURN jsonb_build_object('orderId',target,'sampleId',sample.id,'stage',destination);
END $$;
REVOKE ALL ON FUNCTION public.advance_sample(uuid,uuid,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.advance_sample(uuid,uuid,text,text,text,text) TO precure_api;
"""
