"""Retain accounting and consent records across an application rollback."""

from alembic import op

revision = "s15_business"
down_revision = "s14_legacy"


def upgrade():
    op.execute("SET LOCAL search_path=public,pg_temp")
    if (
        not op.get_bind()
        .exec_driver_sql("SELECT to_regnamespace('clinic_ops') IS NOT NULL")
        .scalar()
    ):
        op.execute(
            "CREATE SCHEMA clinic_ops; REVOKE ALL ON SCHEMA clinic_ops FROM PUBLIC;"
        )
        for group in (IDENTITY, FAMILY, MONEY, OFFICE):
            op.execute(group)
        for table in (
            "otp_trials",
            "care_links",
            "cash_shifts",
            "credit_postings",
            "marketing_choices",
            "campaign_outbox",
            "employers",
            "sponsorships",
            "company_bills",
            "company_lines",
        ):
            op.execute(
                f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY; REVOKE ALL ON {table} FROM PUBLIC,precure_api,precure_worker;"
            )
        op.execute(
            "REVOKE ALL ON ALL FUNCTIONS IN SCHEMA clinic_ops FROM PUBLIC; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA clinic_ops TO precure_api;"
        )
    op.execute("GRANT USAGE ON SCHEMA clinic_ops TO precure_api")


def downgrade():
    # Capability rollback. Keep journal locks, restrictive policies and data intact.
    op.execute("REVOKE USAGE ON SCHEMA clinic_ops FROM precure_api")


IDENTITY = """
CREATE TABLE otp_trials(id uuid PRIMARY KEY,site uuid NOT NULL REFERENCES branches, mobile text NOT NULL CHECK(mobile ~ '^000[0-9]{7}$'),
 started timestamptz NOT NULL DEFAULT clock_timestamp(), expires timestamptz NOT NULL DEFAULT clock_timestamp()+interval '5 minutes',
 failures int NOT NULL DEFAULT 0 CHECK(failures BETWEEN 0 AND 5),used boolean NOT NULL DEFAULT false);
CREATE INDEX otp_window ON otp_trials(mobile,started);
CREATE FUNCTION clinic_ops.challenge(site_id uuid,phone_id text,challenge_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(phone_id,15));
 IF NOT EXISTS(SELECT FROM public.branches WHERE id=site_id AND active) OR
 (SELECT count(*)>=3 OR coalesce(sum(failures),0)>=5 OR max(started)>clock_timestamp()-interval '30 seconds' FROM public.otp_trials
 WHERE mobile=phone_id AND started>clock_timestamp()-interval '15 minutes') THEN RETURN false; END IF;
 UPDATE public.otp_trials SET used=true WHERE mobile=phone_id AND NOT used;
 INSERT INTO public.otp_trials(id,site,mobile) VALUES(challenge_id,site_id,phone_id); RETURN true;
END $$;
CREATE FUNCTION clinic_ops.verify(challenge_id uuid,correct boolean,display_name text,fingerprint text) RETURNS TABLE(actor uuid,device uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t public.otp_trials; tenant uuid;
BEGIN
 SELECT * INTO t FROM public.otp_trials WHERE id=challenge_id AND NOT used AND failures<5 FOR UPDATE;
 IF NOT FOUND OR t.expires<=clock_timestamp() OR fingerprint !~ '^[a-f0-9]{64}$' THEN RETURN; END IF;
 IF correct IS NOT TRUE THEN UPDATE public.otp_trials SET failures=failures+1 WHERE id=t.id; RETURN; END IF;
 UPDATE public.otp_trials SET used=true WHERE id=t.id;
 SELECT org_id INTO tenant FROM public.branches WHERE id=t.site AND active;
 IF NOT FOUND THEN RETURN; END IF;
 IF display_name IS NOT NULL THEN
 INSERT INTO public.accounts(org_id,full_name,phone,verified_contact) VALUES(tenant,display_name,t.mobile,true) ON CONFLICT DO NOTHING RETURNING id INTO actor;
 IF actor IS NULL THEN RETURN; END IF;
 INSERT INTO public.account_identities(account_id,provider,provider_subject) VALUES(actor,'sandbox_otp',t.mobile);
 INSERT INTO public.memberships(org_id,account_id,branch_id,role,scope_type) VALUES(tenant,actor,t.site,'PATIENT','BRANCH');
 INSERT INTO public.patients(org_id,primary_account_id,permanent_patient_code,full_name,phone) VALUES(tenant,actor,'LOCAL-'||actor,display_name,t.mobile);
 ELSE
 SELECT a.id INTO actor FROM public.accounts a JOIN public.account_identities i ON i.account_id=a.id AND i.provider='sandbox_otp' AND i.provider_subject=t.mobile
 JOIN public.memberships m ON m.account_id=a.id AND m.org_id=tenant AND m.branch_id=t.site AND m.role='PATIENT' AND m.scope_type='BRANCH'
 WHERE a.phone=t.mobile AND a.org_id=tenant AND a.active AND a.verified_contact AND NOT EXISTS(SELECT FROM public.memberships x WHERE x.account_id=a.id AND x.role<>'PATIENT') FOR UPDATE OF a;
 IF actor IS NULL THEN RETURN; END IF;
 END IF;
 INSERT INTO public.sessions(account_id,token_hash) VALUES(actor,fingerprint) RETURNING id INTO device; RETURN NEXT;
END $$;
CREATE FUNCTION clinic_ops.profile(current_device uuid,new_name text,forget boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE who uuid:=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid;
BEGIN
 IF NOT EXISTS(SELECT FROM public.sessions WHERE id=current_device AND account_id=who AND revoked_at IS NULL) THEN RETURN NULL; END IF;
 IF forget THEN UPDATE public.sessions SET revoked_at=now() WHERE account_id=who AND id<>current_device AND revoked_at IS NULL; END IF;
 IF new_name IS NOT NULL THEN UPDATE public.accounts SET full_name=new_name,updated_at=now() WHERE id=who; END IF;
 RETURN (SELECT jsonb_build_object('name',full_name,'sessions',(SELECT count(*) FROM public.active_sessions WHERE account_id=who)) FROM public.accounts WHERE id=who);
END $$;
"""

FAMILY = """
-- No ambient global family membership for new grants. The guardian presents an
-- invitation; only the dependent's verified primary account can authorize it.
CREATE TABLE care_links(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),site uuid NOT NULL REFERENCES branches,
 guardian uuid NOT NULL REFERENCES accounts,dependent uuid REFERENCES patients,secret text UNIQUE NOT NULL,
 until_at timestamptz NOT NULL DEFAULT now()+interval '10 minutes', revoked boolean NOT NULL DEFAULT false);
CREATE UNIQUE INDEX one_care_link ON care_links(site,guardian,dependent) WHERE NOT revoked AND dependent IS NOT NULL;
CREATE FUNCTION public.proxy_at(site_id uuid,patient uuid,who uuid DEFAULT nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE SET search_path=pg_catalog AS $$
 SELECT has_schema_privilege('precure_api','clinic_ops','USAGE') AND EXISTS(SELECT FROM public.care_links l JOIN public.branches b ON b.id=l.site AND b.active
 JOIN public.patients p ON p.org_id=b.org_id AND p.id=l.dependent
 JOIN public.accounts a ON a.id=l.guardian AND a.org_id=b.org_id AND a.active AND a.verified_contact
 JOIN public.accounts d ON d.id=p.primary_account_id AND d.org_id=b.org_id AND d.active AND d.verified_contact
 JOIN public.memberships m ON m.account_id=a.id AND m.org_id=b.org_id AND m.role='PATIENT' AND m.branch_id=b.id AND m.scope_type='BRANCH'
 JOIN public.memberships n ON n.account_id=d.id AND n.org_id=b.org_id AND n.role='PATIENT' AND n.branch_id=b.id AND n.scope_type='BRANCH'
 WHERE l.site=site_id AND l.guardian=who AND l.dependent=patient AND NOT l.revoked AND l.until_at>clock_timestamp())
$$;
REVOKE ALL ON FUNCTION public.proxy_at(uuid,uuid,uuid) FROM PUBLIC;
CREATE FUNCTION public.is_proxy(site_id uuid,patient uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE SET search_path=pg_catalog AS $$
 SELECT public.proxy_at(site_id,patient)
$$;
REVOKE ALL ON FUNCTION public.is_proxy(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_proxy(uuid,uuid) TO precure_api;
-- A proxy booking must not expose an old invoice, refund or payment history.
CREATE POLICY invoice_grant ON invoices AS RESTRICTIVE FOR SELECT TO precure_api USING(
 consultation_appointment_id IS NULL OR EXISTS(SELECT FROM appointments a WHERE a.id=consultation_appointment_id AND a.patient_id IN (SELECT public.visible_patient_ids())));
CREATE POLICY refund_grant ON refunds AS RESTRICTIVE FOR SELECT TO precure_api USING(
 EXISTS(SELECT FROM appointments a WHERE a.id=appointment_id AND a.patient_id IN (SELECT public.visible_patient_ids())));
CREATE POLICY own_payment ON payment_attempts AS RESTRICTIVE FOR SELECT TO precure_api USING(
 EXISTS(SELECT FROM appointments a WHERE a.id=entity_reference_id AND (a.patient_id IN (SELECT public.visible_patient_ids()) OR EXISTS(SELECT FROM slot_holds h WHERE h.id=a.hold_id AND h.actor_id=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid))));
CREATE POLICY proxy_visit ON appointments FOR SELECT TO precure_api USING(public.is_proxy(branch_id,patient_id));
CREATE POLICY proxy_reserve ON appointments FOR INSERT TO precure_api WITH CHECK(public.is_proxy(branch_id,patient_id) AND status='PENDING_PAYMENT' AND advance_paid_paise=0 AND hold_id IS NOT NULL);
CREATE POLICY proxy_hold ON slot_holds TO precure_api USING(actor_id=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid AND
 EXISTS(SELECT FROM slots w WHERE w.id=slot_id AND public.is_proxy(w.branch_id,patient_id)));
CREATE OR REPLACE FUNCTION public.has_active_hold(target uuid,patient uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM public.slot_holds h JOIN public.slots w ON h.slot_id=w.id WHERE h.slot_id=target AND h.patient_id=patient
 AND (patient IN (SELECT public.visible_patient_ids()) OR public.is_proxy(w.branch_id,patient)) AND h.status='ACTIVE' AND h.hold_expires_at>clock_timestamp())
$$;
CREATE FUNCTION clinic_ops.care(branch uuid,op text,code text,link uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE who uuid:=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid; self uuid; target uuid;
BEGIN
 IF NOT public.workspace_member(branch,ARRAY['PATIENT']) THEN RETURN NULL; END IF;
 SELECT p.id INTO STRICT self FROM public.patients p JOIN public.branches b ON b.org_id=p.org_id AND b.id=branch WHERE p.primary_account_id=who;
 IF op='invite' THEN
 UPDATE public.care_links SET revoked=true WHERE guardian=who AND site=branch AND dependent IS NULL AND NOT revoked;
 INSERT INTO public.care_links(id,site,guardian,secret) VALUES(link,branch,who,code) RETURNING id INTO target;
 ELSIF op='grant' THEN
 UPDATE public.care_links SET revoked=true WHERE site=branch AND dependent=self AND guardian=(SELECT x.guardian FROM public.care_links x WHERE x.site=branch AND x.secret=code AND x.dependent IS NULL AND NOT x.revoked AND x.until_at>now());
 UPDATE public.care_links SET dependent=self,until_at=now()+interval '90 days' WHERE site=branch AND guardian<>who AND secret=code AND dependent IS NULL AND NOT revoked AND until_at>clock_timestamp() RETURNING id INTO target;
 ELSIF op='revoke' THEN UPDATE public.care_links SET revoked=true WHERE id=link AND site=branch AND (dependent=self OR guardian=who) AND NOT revoked RETURNING id INTO target;
 ELSE RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',l.id,'name',CASE WHEN guardian=who THEN p.full_name ELSE a.full_name END,'patient',CASE WHEN guardian=who THEN p.id END,'expires',l.until_at)),'[]')
 FROM public.care_links l JOIN public.patients p ON p.id=l.dependent JOIN public.accounts a ON a.id=l.guardian WHERE site=branch AND (dependent=self OR guardian=who) AND public.proxy_at(branch,p.id,guardian) AND NOT revoked AND until_at>now()); END IF;
 RETURN to_jsonb(target);
END $$;
CREATE OR REPLACE FUNCTION public.report_scope(tenant uuid,target uuid) RETURNS TABLE(site uuid, revision uuid, checksum text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT d.branch_id,s.release_revision,s.local_digest FROM public.laboratory_samples s
 JOIN public.diagnostic_orders d ON d.id=s.diagnostic_order_id
 JOIN public.appointments a ON a.id=d.local_visit AND a.patient_id=d.patient_id AND a.branch_id=d.branch_id AND a.org_id=tenant
 JOIN public.clinical_encounters e ON e.id=d.local_encounter AND e.appointment_id=a.id AND e.patient_id=a.patient_id
 JOIN public.clinical_choices c ON c.encounter_id=e.id AND c.accepted
 JOIN public.patients p ON p.id=a.patient_id AND p.org_id=tenant AND p.primary_account_id=c.account_id
 WHERE s.id=target AND s.local_sample AND s.release_revision IS NOT NULL AND s.local_digest IS NOT NULL
 AND s.stage='RELEASED' AND d.status='RELEASED' AND (
   (public.workspace_member(d.branch_id,ARRAY['PATIENT']) AND (p.id IN (SELECT public.visible_patient_ids()) OR public.is_proxy(d.branch_id,p.id)))
   OR (e.clinician_account_id=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid
     AND public.clinical_scope(tenant,a.id,'ORDER')=d.branch_id))
$$;
CREATE FUNCTION clinic_ops.proxy_rows(branch uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_agg(to_jsonb(row)),'[]') FROM (SELECT a.id,a.patient_id AS patient,a.slot_start_at AS start,a.status,q.token,q.state,
 ARRAY(SELECT s.id FROM public.laboratory_samples s JOIN public.diagnostic_orders d ON d.id=s.diagnostic_order_id WHERE d.local_visit=a.id AND d.patient_id=a.patient_id AND d.branch_id=branch AND EXISTS(SELECT FROM public.report_scope(a.org_id,s.id))) AS reports
 FROM public.appointments a LEFT JOIN public.desk_queue(branch) q ON q.visit=a.id WHERE a.branch_id=branch AND public.is_proxy(branch,a.patient_id) ORDER BY a.slot_start_at DESC LIMIT 100) row
$$;
CREATE FUNCTION clinic_ops.scan(branch uuid,visit uuid,issuer uuid) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE token text; doctor uuid; entry uuid;
BEGIN
 IF NOT public.workspace_member(branch,ARRAY['STAFF','ADMIN']) THEN RETURN NULL; END IF;
 SELECT a.practitioner_id INTO doctor FROM public.appointments a JOIN public.patients p ON p.id=a.patient_id AND p.org_id=a.org_id
 JOIN public.accounts u ON u.id=issuer AND u.org_id=a.org_id AND u.active AND u.verified_contact
 JOIN public.memberships m ON m.account_id=issuer AND m.branch_id=branch AND m.role='PATIENT' AND m.scope_type='BRANCH' AND m.org_id=a.org_id
 WHERE a.id=visit AND a.branch_id=branch AND a.status='CONFIRMED' AND (a.slot_start_at AT TIME ZONE 'Asia/Kolkata')::date=(now() AT TIME ZONE 'Asia/Kolkata')::date
 AND (p.primary_account_id=issuer OR public.proxy_at(branch,p.id,issuer)) AND NOT EXISTS(SELECT FROM public.recovery_choices WHERE appointment_id=visit AND decision IS NULL);
 IF NOT FOUND OR NOT public.lock_lane(branch,doctor) THEN RETURN NULL; END IF;
 SELECT id INTO entry FROM public.queue_entries WHERE branch_id=branch AND appointment_id=visit AND practitioner_id=doctor AND business_date=(now() AT TIME ZONE 'Asia/Kolkata')::date;
 IF NOT FOUND THEN entry:=public.admit_visit(branch,visit); END IF;
 UPDATE public.queue_entries SET state='CHECKED_IN',version=version+1,updated_at=now() WHERE id=entry AND state='WAITING' RETURNING token_number INTO token;
 RETURN token;
END $$;
"""

MONEY = """
CREATE TABLE cash_shifts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), site uuid NOT NULL REFERENCES branches,cashier uuid NOT NULL REFERENCES accounts,
 opened timestamptz NOT NULL DEFAULT clock_timestamp(),closed timestamptz,opening bigint NOT NULL CHECK(opening>=0),expected bigint NOT NULL CHECK(expected BETWEEN 0 AND 9007199254740991),counted bigint CHECK(counted>=0),
 variance bigint GENERATED ALWAYS AS(counted-expected) STORED,CHECK((closed IS NULL)=(counted IS NULL)));
CREATE UNIQUE INDEX open_drawer ON cash_shifts(site,cashier) WHERE closed IS NULL;
CREATE TABLE credit_postings(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),invoice uuid NOT NULL REFERENCES invoices,author uuid NOT NULL REFERENCES accounts,
 reason text NOT NULL,posted timestamptz NOT NULL DEFAULT now(),revenue_debit bigint NOT NULL CHECK(revenue_debit>=0),tax_debit bigint NOT NULL CHECK(tax_debit>=0),
 payable_credit bigint NOT NULL CHECK(payable_credit>0 AND payable_credit=revenue_debit+tax_debit));
CREATE TRIGGER immutable_credit BEFORE UPDATE OR DELETE ON credit_postings FOR EACH ROW EXECUTE FUNCTION public.pos_immutable();
CREATE FUNCTION clinic_ops.drawer(branch uuid,op text,amount bigint,target uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE who uuid:=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid; item public.cash_shifts;
BEGIN
 IF NOT public.pos_allowed((SELECT org_id FROM public.branches WHERE id=branch),branch,true) THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(branch::text||who::text,15));
 IF op='open' THEN INSERT INTO public.cash_shifts(site,cashier,opening,expected) VALUES(branch,who,amount,amount) RETURNING * INTO item;
 ELSIF op='close' THEN UPDATE public.cash_shifts SET closed=clock_timestamp(),counted=amount WHERE id=target AND site=branch AND cashier=who AND closed IS NULL RETURNING * INTO item;
 ELSE SELECT * INTO item FROM public.cash_shifts WHERE site=branch AND cashier=who ORDER BY opened DESC LIMIT 1;
 IF NOT FOUND THEN RETURN '{}'::jsonb; END IF; END IF;
 IF item.id IS NULL THEN RETURN NULL; END IF;
 RETURN to_jsonb(item)-'site'-'cashier';
END $$;
CREATE FUNCTION clinic_ops.credit(branch uuid,target uuid,amount bigint,memo text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE who uuid:=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid; j public.pos_journal; prior bigint; vat bigint; item public.credit_postings;
BEGIN
 IF NOT public.pos_allowed((SELECT org_id FROM public.branches WHERE id=branch),branch,true) THEN RETURN NULL; END IF;
 SELECT p.* INTO j FROM public.invoices i JOIN public.pos_journal p ON p.invoice_id=i.local_journal WHERE i.branch_id=branch AND i.id=target FOR UPDATE OF i;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT coalesce(sum(payable_credit),0),coalesce(sum(tax_debit),0) INTO prior,vat FROM public.credit_postings WHERE invoice=target;
 IF amount IS NULL THEN RETURN (SELECT coalesce(jsonb_agg(to_jsonb(c)-'author'),'[]') FROM public.credit_postings c WHERE c.invoice=target); END IF;
 IF amount>j.gross-prior THEN RETURN NULL; END IF;
 vat:=div((prior+amount)::numeric*j.tax+div(j.gross,2),j.gross)-vat;
 INSERT INTO public.credit_postings(invoice,author,reason,revenue_debit,tax_debit,payable_credit) VALUES(target,who,memo,amount-vat,vat,amount) RETURNING * INTO item;
 RETURN to_jsonb(item)-'author';
END $$;
"""

OFFICE = """
CREATE TABLE marketing_choices(membership_id uuid REFERENCES memberships,channel text CHECK(channel IN ('EMAIL','SMS','WHATSAPP')),
 opted_in boolean NOT NULL, revision uuid NOT NULL DEFAULT gen_random_uuid(),changed_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(membership_id,channel));
CREATE FUNCTION clinic_ops.marketing_choice(tenant uuid,branch uuid,medium text,allow_contact boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE member uuid:=public.notification_scope(tenant,branch,true);
BEGIN
 IF member IS NULL OR NOT public.workspace_member(branch,ARRAY['PATIENT']) THEN RETURN NULL; END IF;
 INSERT INTO public.marketing_choices AS p(membership_id,channel,opted_in) VALUES(member,medium,allow_contact)
 ON CONFLICT(membership_id,channel) DO UPDATE SET opted_in=allow_contact,revision=gen_random_uuid(),changed_at=clock_timestamp() WHERE p.opted_in<>allow_contact;
 INSERT INTO public.audit_events(org_id,branch_id,actor_account_id,action,target_entity,target_id,metadata_json)
 VALUES(tenant,branch,current_setting('request.jwt.claim.account_id')::uuid,CASE WHEN allow_contact THEN 'MARKETING_OPT_IN' ELSE 'MARKETING_OPT_OUT' END,'MEMBERSHIP',member,jsonb_build_object('channel',medium));
 RETURN member;
END $$;
CREATE TABLE campaign_outbox(batch uuid,site uuid NOT NULL REFERENCES branches,recipient uuid REFERENCES memberships,revision uuid NOT NULL,
 channel text NOT NULL,segment text NOT NULL,template text NOT NULL DEFAULT 'BRANCH_ANNOUNCEMENT',state text NOT NULL DEFAULT 'DRY_RUN' CHECK(state='DRY_RUN'),PRIMARY KEY(batch,recipient));
CREATE FUNCTION clinic_ops.audience(branch uuid,medium text,cohort text,dispatch uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 IF NOT public.workspace_member(branch,ARRAY['ADMIN','SUPER_ADMIN']) OR cohort NOT IN ('ALL','VIP') THEN RETURN NULL; END IF;
 WITH candidates AS (SELECT DISTINCT m.id FROM public.memberships m JOIN public.accounts u ON u.id=m.account_id AND u.active AND u.verified_contact AND u.org_id=m.org_id
 JOIN public.branches b ON b.id=m.branch_id AND b.org_id=m.org_id JOIN public.patients p ON p.primary_account_id=u.id AND p.org_id=b.org_id
 JOIN public.appointments a ON a.branch_id=b.id AND a.org_id=b.org_id AND a.patient_id=p.id AND a.status='COMPLETED'
 LEFT JOIN public.local_clients c ON c.branch_id=b.id AND c.patient=p.id WHERE b.id=branch AND m.role='PATIENT' AND m.scope_type='BRANCH' AND (cohort='ALL' OR c.vip)),
 eligible AS (SELECT n.membership_id,n.revision FROM public.marketing_choices n JOIN candidates c ON n.membership_id=c.id WHERE n.channel=medium AND n.opted_in FOR SHARE OF n),
 queued AS (INSERT INTO public.campaign_outbox(batch,site,recipient,revision,channel,segment) SELECT dispatch,branch,membership_id,revision,medium,cohort FROM eligible WHERE dispatch IS NOT NULL RETURNING batch)
 SELECT jsonb_build_object('candidates',(SELECT count(*) FROM candidates),'eligible',(SELECT count(*) FROM eligible),'queued',(SELECT count(*) FROM queued),'mode','dry-run') INTO result; RETURN result;
END $$;
CREATE TABLE employers(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),site uuid NOT NULL REFERENCES branches,label text NOT NULL,discount int NOT NULL CHECK(discount BETWEEN 0 AND 9900),
 ceiling bigint NOT NULL CHECK(ceiling BETWEEN 1 AND 9007199254740991), UNIQUE(site,label),UNIQUE(site,id));
CREATE TABLE sponsorships(site uuid,company uuid NOT NULL,patient uuid REFERENCES patients,PRIMARY KEY(site,patient),FOREIGN KEY(site,company) REFERENCES employers(site,id));
CREATE TABLE company_bills(id uuid PRIMARY KEY,company uuid NOT NULL REFERENCES employers,issued timestamptz NOT NULL DEFAULT now(),total bigint NOT NULL CHECK(total>0));
CREATE TABLE company_lines(visit uuid PRIMARY KEY REFERENCES appointments,bill uuid NOT NULL REFERENCES company_bills,list_price bigint NOT NULL,charge bigint NOT NULL CHECK(charge BETWEEN 1 AND list_price));
CREATE TRIGGER immutable_bill BEFORE UPDATE OR DELETE ON company_bills FOR EACH ROW EXECUTE FUNCTION public.pos_immutable();
CREATE TRIGGER immutable_line BEFORE UPDATE OR DELETE ON company_lines FOR EACH ROW EXECUTE FUNCTION public.pos_immutable();
CREATE FUNCTION clinic_ops.unsponsored(branch uuid) RETURNS jsonb LANGUAGE sql SECURITY DEFINER STABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN public.pos_allowed((SELECT org_id FROM public.branches WHERE id=branch),branch,false) THEN coalesce(jsonb_agg(item),'[]') END FROM jsonb_array_elements(public.pos_rows(branch,'pos')) item
 WHERE NOT EXISTS(SELECT FROM public.company_lines l WHERE l.visit=(item->>'id')::uuid)
$$;
CREATE FUNCTION clinic_ops.record_sale() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE j public.pos_journal;
BEGIN
 IF EXISTS(SELECT FROM public.company_lines WHERE visit=NEW.consultation_appointment_id) THEN RAISE EXCEPTION 'Already billed' USING ERRCODE='23514'; END IF;
 SELECT * INTO j FROM public.pos_journal WHERE invoice_id=NEW.local_journal;
 IF j.cash>0 THEN
 PERFORM pg_advisory_xact_lock(hashtextextended(NEW.branch_id::text||j.issued_by::text,15));
 UPDATE public.cash_shifts SET expected=expected+j.cash WHERE site=NEW.branch_id AND cashier=j.issued_by AND closed IS NULL;
 IF NOT FOUND AND EXISTS(SELECT FROM public.cash_shifts WHERE site=NEW.branch_id AND cashier=j.issued_by) THEN RAISE EXCEPTION 'Drawer closed' USING ERRCODE='23514'; END IF;
 END IF; RETURN NEW;
END $$;
CREATE TRIGGER track_drawer BEFORE INSERT ON invoices FOR EACH ROW EXECUTE FUNCTION clinic_ops.record_sale();
CREATE FUNCTION clinic_ops.company(branch uuid,op text,target uuid,label_in text,rate int,cap bigint,ref text,visits uuid[]) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE tenant uuid; firm public.employers; member uuid; bill_id uuid:=gen_random_uuid(); price bigint; lines jsonb; outstanding bigint;
BEGIN
 SELECT org_id INTO tenant FROM public.branches WHERE id=branch;
 IF NOT public.workspace_member(branch,ARRAY['ADMIN','SUPER_ADMIN']) OR NOT public.pos_allowed(tenant,branch,true) THEN RETURN NULL; END IF;
 IF op='create' THEN INSERT INTO public.employers(site,label,discount,ceiling) VALUES(branch,label_in,rate,cap) RETURNING * INTO firm; RETURN to_jsonb(firm); END IF;
 IF op='list' THEN RETURN (SELECT coalesce(jsonb_agg(to_jsonb(e)||jsonb_build_object('bills',(SELECT coalesce(jsonb_agg(to_jsonb(i)||jsonb_build_object('lines',(SELECT jsonb_agg(to_jsonb(l)) FROM public.company_lines l WHERE l.bill=i.id))),'[]') FROM public.company_bills i WHERE i.company=e.id),
 'visits',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.id,'gross',a.amount_paise,'ref','C-'||substr(md5(branch::text||a.patient_id::text),1,12))),'[]') FROM public.appointments a JOIN public.sponsorships s ON s.patient=a.patient_id AND s.site=a.branch_id AND s.company=e.id WHERE a.branch_id=branch AND a.org_id=tenant AND a.status='COMPLETED' AND a.payment_mode='OFFLINE_AUTHORIZED_CASH' AND a.advance_paid_paise=0 AND NOT EXISTS(SELECT FROM public.pos_upi_receipts WHERE source_id=a.id) AND NOT EXISTS(SELECT FROM public.refunds WHERE appointment_id=a.id) AND NOT EXISTS(SELECT FROM public.payment_attempts WHERE entity_reference_id=a.id) AND NOT EXISTS(SELECT FROM public.company_lines WHERE visit=a.id) AND NOT EXISTS(SELECT FROM public.invoices WHERE consultation_appointment_id=a.id)))),'[]') FROM public.employers e WHERE site=branch); END IF;
 SELECT * INTO firm FROM public.employers WHERE id=target AND site=branch FOR UPDATE; IF NOT FOUND THEN RETURN NULL; END IF;
 IF op='link' THEN
 SELECT DISTINCT a.patient_id INTO STRICT member FROM public.appointments a JOIN public.patients p ON p.id=a.patient_id AND p.org_id=tenant WHERE a.branch_id=branch AND a.org_id=tenant AND 'C-'||substr(md5(branch::text||p.id::text),1,12)=ref;
 INSERT INTO public.sponsorships VALUES(branch,target,member); RETURN jsonb_build_object('id',target); END IF;
 PERFORM 1 FROM public.appointments WHERE id=ANY(visits) AND branch_id=branch ORDER BY id FOR UPDATE;
 SELECT sum(charge),jsonb_agg(to_jsonb(row)) INTO price,lines FROM (SELECT a.id AS visit,a.amount_paise AS list_price,div(a.amount_paise::numeric*(10000-firm.discount)+5000,10000) AS charge
 FROM public.appointments a JOIN public.sponsorships s ON s.site=a.branch_id AND s.patient=a.patient_id AND s.company=target
 JOIN public.slot_holds h ON h.id=a.hold_id AND h.patient_id=a.patient_id AND h.status='CONFIRMED' AND h.price_paise=a.amount_paise
 JOIN public.slots w ON w.id=h.slot_id AND w.branch_id=branch AND w.practitioner_id=a.practitioner_id AND w.start_at=a.slot_start_at
 JOIN public.catalogue_offerings o ON o.id=h.service_id AND o.branch_id=branch AND o.org_id=tenant AND o.consultation AND o.price_paise=a.amount_paise
 WHERE a.id=ANY(visits) AND a.org_id=tenant AND a.branch_id=branch AND a.status='COMPLETED' AND a.payment_mode='OFFLINE_AUTHORIZED_CASH' AND a.advance_paid_paise=0
 AND NOT EXISTS(SELECT FROM public.invoices WHERE consultation_appointment_id=a.id) AND NOT EXISTS(SELECT FROM public.company_lines WHERE visit=a.id)
 AND NOT EXISTS(SELECT FROM public.pos_upi_receipts WHERE source_id=a.id) AND NOT EXISTS(SELECT FROM public.refunds WHERE appointment_id=a.id) AND NOT EXISTS(SELECT FROM public.payment_attempts WHERE entity_reference_id=a.id)) row;
 SELECT coalesce(sum(total),0) INTO outstanding FROM public.company_bills WHERE company=target;
 IF price IS NULL OR jsonb_array_length(lines)<>cardinality(visits) OR price>firm.ceiling-outstanding THEN RETURN NULL; END IF;
 INSERT INTO public.company_bills VALUES(bill_id,target,now(),price);
 INSERT INTO public.company_lines SELECT visit,bill_id,list_price,charge FROM jsonb_to_recordset(lines) AS x(visit uuid,list_price bigint,charge bigint);
 RETURN jsonb_build_object('id',bill_id,'total',price,'lines',lines);
EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN NULL;
END $$;
"""
