"""Opt-in, local-only notification intents. No real templates or recipients seeded."""

from alembic import op

revision = "s10_notifications"
down_revision = "s9_clinical_reads"


def upgrade():
    for sql in (SCHEMA, ACCESS, CANDIDATE, QUEUE, WORKER):
        op.execute(sql)


def downgrade():
    raise RuntimeError("Forward only; restore the reviewed backup.")


SCHEMA = """
CREATE TABLE notification_preferences (
    membership_id uuid REFERENCES memberships ON DELETE CASCADE,
    channel text CHECK(channel IN ('EMAIL','WHATSAPP','SMS')),
    purpose text CHECK(purpose IN ('APPOINTMENT','RECALL')),
    opted_in boolean NOT NULL DEFAULT false,
    revision uuid NOT NULL DEFAULT gen_random_uuid(),
    changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(membership_id,channel,purpose)
);
-- Only an operator can install a reviewed dry-run template. No arbitrary body/variables.
CREATE TABLE notification_templates (
    branch_id uuid REFERENCES branches,
    channel text CHECK(channel IN ('EMAIL','WHATSAPP','SMS')),
    template text CHECK(template IN ('CONFIRMATION','REMINDER_60','QUEUE_30','DELAY','RECALL_30D')),
    revision uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    owner_reviewed boolean NOT NULL DEFAULT false,
    provider_reviewed boolean NOT NULL DEFAULT false,
    delay_threshold integer CHECK(delay_threshold BETWEEN 0 AND 180),
    PRIMARY KEY(branch_id,channel,template),
    CHECK ((template='DELAY')=(delay_threshold IS NOT NULL))
);
CREATE FUNCTION public.rotate_notification_template() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.revision:=gen_random_uuid();
    IF (NEW.branch_id,NEW.channel,NEW.template,NEW.delay_threshold) IS DISTINCT FROM
       (OLD.branch_id,OLD.channel,OLD.template,OLD.delay_threshold) THEN
        NEW.owner_reviewed:=false;
        NEW.provider_reviewed:=false;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER rotate_notification_template BEFORE UPDATE ON notification_templates
    FOR EACH ROW EXECUTE FUNCTION public.rotate_notification_template();
-- Trusted fixtures, never a delay or a clinician approval asserted by a caller.
CREATE TABLE notification_signals (
    appointment_id uuid PRIMARY KEY REFERENCES appointments,
    slot_start timestamptz NOT NULL,
    delay_minutes integer CHECK(delay_minutes BETWEEN 0 AND 180),
    recall_signer uuid REFERENCES accounts
);
CREATE TABLE notification_intents (
    id uuid PRIMARY KEY,
    event_id uuid NOT NULL UNIQUE REFERENCES outbox_messages,
    appointment_id uuid NOT NULL REFERENCES appointments,
    slot_start timestamptz NOT NULL,
    requester uuid NOT NULL REFERENCES accounts,
    site uuid NOT NULL REFERENCES branches,
    channel text NOT NULL,
    template text NOT NULL,
    consent_revision uuid NOT NULL,
    template_revision uuid NOT NULL,
    UNIQUE(appointment_id,slot_start,channel,template)
);
CREATE TABLE notification_simulations (
    event_id uuid PRIMARY KEY REFERENCES notification_intents(event_id),
    event_key text UNIQUE NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON notification_preferences,notification_templates,notification_signals,notification_intents,notification_simulations FROM PUBLIC;
ALTER TABLE notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_intents ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON notification_simulations TO precure_worker;
CREATE INDEX notification_due ON outbox_messages(next_attempt_at,id) WHERE event_type='LOCAL_NOTIFICATION';
"""

ACCESS = """
CREATE FUNCTION public.notification_scope(tenant uuid,site uuid,preference boolean) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
    SELECT m.id FROM public.memberships m JOIN public.branches b ON b.id=m.branch_id AND b.active AND b.org_id=tenant
      JOIN public.accounts u ON u.id=m.account_id AND u.org_id=tenant AND u.active AND u.verified_contact
    WHERE current_database()='precure_local' AND m.scope_type='BRANCH' AND m.org_id=tenant AND m.branch_id=site
      AND m.account_id=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid
      AND CASE WHEN preference THEN m.role='PATIENT' ELSE m.role IN ('STAFF','ADMIN','SUPER_ADMIN') END LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.notification_scope(uuid,uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.notification_scope(uuid,uuid,boolean) TO precure_api;

CREATE FUNCTION public.notification_choice(tenant uuid,site uuid,medium text,category text,allow_contact boolean)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE member uuid:=public.notification_scope(tenant,site,true);
BEGIN
    IF member IS NULL THEN RETURN NULL; END IF;
    INSERT INTO public.notification_preferences AS p(membership_id,channel,purpose,opted_in)
        VALUES(member,medium,category,allow_contact)
        ON CONFLICT(membership_id,channel,purpose) DO UPDATE SET opted_in=allow_contact,
            revision=gen_random_uuid(),changed_at=clock_timestamp() WHERE p.opted_in<>allow_contact;
    INSERT INTO public.audit_events(org_id,branch_id,actor_account_id,action,target_entity,target_id,metadata_json)
      VALUES(tenant,site,current_setting('request.jwt.claim.account_id')::uuid,
        CASE WHEN allow_contact THEN 'NOTIFY_OPT_IN' ELSE 'NOTIFY_OPT_OUT' END,'MEMBERSHIP',member,
        jsonb_build_object('purpose',category,'channel',medium));
    RETURN member;
END $$;
REVOKE ALL ON FUNCTION public.notification_choice(uuid,uuid,text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.notification_choice(uuid,uuid,text,text,boolean) TO precure_api;
"""

CANDIDATE = """
-- Shared at enqueue and immediately before every attempt. No implicit consent from
-- a booking, family relationship, inquiry, review or campaign audience.
CREATE FUNCTION public.notification_candidate(site uuid,actor uuid,visit uuid,medium text,kind text)
RETURNS TABLE(slot_start timestamptz,consent uuid,review uuid,due timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
    SELECT a.slot_start_at,pref.revision,t.revision,
        CASE kind WHEN 'REMINDER_60' THEN a.slot_start_at-interval '60 minutes'
                  WHEN 'QUEUE_30' THEN a.slot_start_at-interval '30 minutes'
                  WHEN 'RECALL_30D' THEN a.slot_start_at+interval '30 days'
                  ELSE a.created_at END
    FROM public.appointments a JOIN public.branches b ON b.id=a.branch_id AND b.org_id=a.org_id AND b.active
      JOIN public.organizations o ON o.id=b.org_id AND o.org_key='org-precure-healthcare'
      JOIN public.patients p ON p.id=a.patient_id AND p.org_id=a.org_id
      JOIN public.accounts u ON u.id=p.primary_account_id AND u.org_id=a.org_id AND u.active AND u.verified_contact
      JOIN public.memberships m ON m.account_id=u.id AND m.org_id=a.org_id AND m.branch_id=site
        AND m.scope_type='BRANCH' AND m.role='PATIENT'
      JOIN public.notification_preferences pref ON pref.membership_id=m.id AND pref.channel=medium AND pref.opted_in
        AND pref.purpose=CASE WHEN kind='RECALL_30D' THEN 'RECALL' ELSE 'APPOINTMENT' END
      JOIN public.notification_templates t ON t.branch_id=site AND t.channel=medium AND t.template=kind
        AND t.owner_reviewed AND t.provider_reviewed
      LEFT JOIN public.notification_signals s ON s.appointment_id=a.id AND s.slot_start=a.slot_start_at
    WHERE current_database()='precure_local' AND a.id=visit AND a.branch_id=site
      AND EXISTS (SELECT FROM public.memberships grantor JOIN public.accounts staff ON staff.id=grantor.account_id
        WHERE grantor.org_id=a.org_id AND grantor.branch_id=site AND grantor.scope_type='BRANCH'
        AND grantor.role IN ('STAFF','ADMIN','SUPER_ADMIN') AND staff.id=actor AND staff.active
        AND staff.verified_contact AND staff.org_id=a.org_id)
      AND CASE WHEN kind='RECALL_30D' THEN
        a.status='COMPLETED' AND a.slot_start_at<=clock_timestamp() AND a.slot_start_at+interval '31 days'>clock_timestamp()
        AND NOT EXISTS(SELECT FROM public.appointments later WHERE later.patient_id=a.patient_id
             AND later.slot_start_at>a.slot_start_at AND later.status NOT IN ('CANCELLED','NO_SHOW'))
        AND EXISTS(SELECT FROM public.memberships clinician JOIN public.clinical_assignments g ON g.membership_id=clinician.id
            JOIN public.practitioners r ON r.id=g.resource_id AND r.active AND r.credentials_verified AND r.branch_id=site AND r.org_id=a.org_id
            JOIN public.accounts signer ON signer.id=clinician.account_id AND signer.active AND signer.verified_contact AND signer.org_id=a.org_id
            WHERE clinician.role='DOCTOR' AND clinician.org_id=a.org_id AND clinician.branch_id=site AND clinician.scope_type='BRANCH'
              AND signer.id=s.recall_signer AND r.id=a.practitioner_id AND g.capability='SIGN')
      WHEN kind='QUEUE_30' THEN a.status IN ('CONFIRMED','CHECKED_IN') AND a.slot_start_at>clock_timestamp()
        AND EXISTS(SELECT FROM public.queue_entries q WHERE q.appointment_id=a.id AND q.branch_id=site
              AND q.practitioner_id=a.practitioner_id AND q.state IN ('WAITING','CHECKED_IN')
              AND q.business_date=(a.slot_start_at AT TIME ZONE 'Asia/Kolkata')::date)
      WHEN kind='DELAY' THEN a.status IN ('CONFIRMED','CHECKED_IN') AND s.delay_minutes>t.delay_threshold
             AND a.slot_start_at+s.delay_minutes*interval '1 minute'>clock_timestamp()
      ELSE a.status='CONFIRMED' AND a.slot_start_at>clock_timestamp() END
$$;
REVOKE ALL ON FUNCTION public.notification_candidate(uuid,uuid,uuid,text,text) FROM PUBLIC;
"""

QUEUE = """
CREATE FUNCTION public.queue_notification(tenant uuid,site uuid,visit uuid,medium text,kind text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE candidate record; actor uuid:=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid;
        intent uuid:=gen_random_uuid(); event uuid:=gen_random_uuid();
BEGIN
    IF public.notification_scope(tenant,site,false) IS NULL THEN RETURN NULL; END IF;
    PERFORM id FROM public.appointments WHERE id=visit AND branch_id=site AND org_id=tenant FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    SELECT * INTO candidate FROM public.notification_candidate(site,actor,visit,medium,kind);
    IF NOT FOUND THEN RETURN NULL; END IF;
    INSERT INTO public.outbox_messages(id,event_key,event_type,payload_json,next_attempt_at)
        VALUES(event,'notify:'||intent,'LOCAL_NOTIFICATION',jsonb_build_object('intentId',intent),greatest(clock_timestamp(),candidate.due));
    INSERT INTO public.notification_intents(id,event_id,appointment_id,slot_start,requester,site,channel,template,consent_revision,template_revision)
        VALUES(intent,event,visit,candidate.slot_start,actor,site,medium,kind,candidate.consent,candidate.review);
    RETURN intent;
END $$;
REVOKE ALL ON FUNCTION public.queue_notification(uuid,uuid,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.queue_notification(uuid,uuid,uuid,text,text) TO precure_api;
"""

WORKER = """
CREATE FUNCTION public.notification_dispatch(event uuid,lease uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE item public.notification_intents%ROWTYPE; job public.outbox_messages%ROWTYPE;
BEGIN
    SELECT * INTO job FROM public.outbox_messages WHERE id=event AND event_type='LOCAL_NOTIFICATION'
       AND lease_id=lease AND lease_until>clock_timestamp() AND state='PROCESSING' FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    SELECT * INTO item FROM public.notification_intents WHERE event_id=event;
    IF NOT FOUND OR job.event_key IS DISTINCT FROM 'notify:'||item.id OR
        job.payload_json IS DISTINCT FROM jsonb_build_object('intentId',item.id) THEN
        RETURN jsonb_build_object('status','INVALID_PAYLOAD'); END IF;
    IF NOT EXISTS(SELECT FROM public.notification_candidate(item.site,item.requester,item.appointment_id,item.channel,item.template) c
          WHERE c.slot_start=item.slot_start AND c.consent=item.consent_revision AND c.review=item.template_revision
          AND c.due<=clock_timestamp()) THEN RETURN jsonb_build_object('status','SUPPRESSED'); END IF;
    RETURN jsonb_build_object('status','READY','channel',item.channel,'template',item.template,
        'revision',item.template_revision,'eventKey',job.event_key);
END $$;
REVOKE ALL ON FUNCTION public.notification_dispatch(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.notification_dispatch(uuid,uuid) TO precure_worker;

-- The simulated provider commits its receipt separately from the worker ACK.
-- Check the authoritative lease, payload and consent again at this boundary.
CREATE FUNCTION public.simulate_notification(event uuid,lease uuid,expected_key text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE candidate jsonb:=public.notification_dispatch(event,lease);
BEGIN
    IF candidate->>'status' IS DISTINCT FROM 'READY' OR candidate->>'eventKey' IS DISTINCT FROM expected_key
      THEN RETURN false; END IF;
    INSERT INTO public.notification_simulations(event_id,event_key) VALUES(event,expected_key)
        ON CONFLICT(event_id) DO NOTHING;
    RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.simulate_notification(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.simulate_notification(uuid,uuid,text) TO precure_worker;
"""
