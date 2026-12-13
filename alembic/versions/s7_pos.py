"""Local-only invoice series and balanced settlement journal. No seed approvals."""

from alembic import op

revision = "s7_pos"
down_revision = "s6_refunds"


def upgrade():
    op.execute(SCHEMA)
    op.execute(ACCESS)
    op.execute(SETTLE)
    op.execute(READ)
    op.execute(SUMMARY)


def downgrade():
    raise RuntimeError("Forward only; restore the reviewed backup.")


SCHEMA = """
-- Provisioned outside the API. No automatic entitlement for an existing desk account.
CREATE TABLE pos_permissions (
    membership_id uuid PRIMARY KEY REFERENCES memberships ON DELETE CASCADE,
    authorize_cash boolean NOT NULL DEFAULT false
);
CREATE TABLE pos_tax_rules (
    branch_id uuid NOT NULL,
    service_id uuid NOT NULL,
    basis_points integer NOT NULL CHECK (basis_points BETWEEN 0 AND 2800),
    review_id uuid NOT NULL UNIQUE,
    accountant_approved boolean NOT NULL DEFAULT false,
    PRIMARY KEY(branch_id,service_id),
    FOREIGN KEY(branch_id,service_id) REFERENCES branch_services
);
-- A change of rate requires a new review, including changes to zero.
CREATE FUNCTION public.pos_reset_review() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.accountant_approved:=false;
    RETURN NEW;
END $$;
CREATE TRIGGER reset_pos_review BEFORE UPDATE OF branch_id,service_id,basis_points,review_id
    ON pos_tax_rules FOR EACH ROW EXECUTE FUNCTION public.pos_reset_review();

CREATE FUNCTION public.pos_reset_service_tax() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
    UPDATE public.pos_tax_rules SET accountant_approved=false WHERE service_id=NEW.id;
    RETURN NEW;
END $$;
CREATE TRIGGER reset_service_tax AFTER UPDATE OF org_id,service_code,title,stream,is_outsourced,is_package
    ON services FOR EACH ROW EXECUTE FUNCTION public.pos_reset_service_tax();

-- Offline, operator-imported synthetic evidence only. Never accept a client payment assertion.
CREATE TABLE pos_upi_receipts (
    id uuid PRIMARY KEY,
    branch_id uuid NOT NULL REFERENCES branches,
    kind text NOT NULL CHECK(kind IN ('CONSULTATION','DIAGNOSTIC')),
    source_id uuid NOT NULL,
    amount_paise bigint NOT NULL CHECK(amount_paise BETWEEN 1 AND 9007199254740991),
    verified boolean NOT NULL DEFAULT false,
    UNIQUE (kind,source_id)
);
CREATE TABLE pos_series (
    branch_id uuid REFERENCES branches,
    kind text NOT NULL,
    last_number bigint NOT NULL CHECK(last_number BETWEEN 1 AND 999999999999),
    PRIMARY KEY(branch_id,kind)
);
-- One compound posting: debit cash/UPI/advance, credit service revenue/tax payable.
-- Fixed accounts prevent extra lines being appended to a settled invoice.
CREATE TABLE pos_journal (
    invoice_id uuid PRIMARY KEY REFERENCES invoices DEFERRABLE INITIALLY DEFERRED,
    patient_id uuid NOT NULL REFERENCES patients,
    issued_by uuid NOT NULL REFERENCES accounts,
    gross bigint NOT NULL CHECK(gross BETWEEN 1 AND 9007199254740991),
    cash bigint NOT NULL CHECK(cash>=0),
    upi bigint NOT NULL CHECK(upi>=0),
    advance bigint NOT NULL CHECK(advance>=0),
    revenue bigint NOT NULL CHECK(revenue>0),
    tax bigint NOT NULL CHECK(tax>=0),
    upi_id uuid UNIQUE REFERENCES pos_upi_receipts,
    capture_id uuid UNIQUE REFERENCES sandbox_captures,
    CHECK ((advance>0)=(capture_id IS NOT NULL)),
    CHECK ((upi>0)=(upi_id IS NOT NULL)),
    CHECK (cash+upi+advance=gross AND revenue+tax=gross),
    UNIQUE(invoice_id,gross)
);
ALTER TABLE invoices ADD COLUMN local_journal uuid,
    ADD CONSTRAINT local_pos_total FOREIGN KEY(local_journal,total_paise) REFERENCES pos_journal(invoice_id,gross),
    ADD CONSTRAINT local_pos_source CHECK(local_journal IS NULL OR (local_journal=id AND
        ((invoice_type='CONSULTATION_INVOICE' AND consultation_appointment_id IS NOT NULL AND entity_id=consultation_appointment_id)
        OR (invoice_type='DIAGNOSTIC_INVOICE' AND diagnostic_order_id IS NOT NULL AND entity_id=diagnostic_order_id))));
CREATE UNIQUE INDEX pos_source_once ON invoices(invoice_type,entity_id) WHERE local_journal IS NOT NULL;
CREATE FUNCTION public.pos_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'POSTED_FINANCIAL_RECORD' USING ERRCODE='23514';
END $$;
CREATE TRIGGER lock_pos_journal BEFORE UPDATE OR DELETE ON pos_journal
    FOR EACH ROW EXECUTE FUNCTION public.pos_immutable();
CREATE TRIGGER lock_pos_invoice BEFORE UPDATE OR DELETE ON invoices
    FOR EACH ROW WHEN (OLD.local_journal IS NOT NULL) EXECUTE FUNCTION public.pos_immutable();
REVOKE ALL ON pos_permissions,pos_series,pos_journal,pos_tax_rules,pos_upi_receipts FROM PUBLIC;
ALTER TABLE pos_journal ENABLE ROW LEVEL SECURITY;
"""

ACCESS = """
CREATE FUNCTION public.pos_allowed(tenant uuid,site uuid,needs_cash boolean) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
    SELECT current_database()='precure_local' AND EXISTS (
      SELECT FROM public.memberships m JOIN public.pos_permissions g ON g.membership_id=m.id
      JOIN public.branches b ON b.id=m.branch_id AND b.org_id=m.org_id AND b.active
      JOIN public.accounts u ON u.id=m.account_id AND u.org_id=m.org_id AND u.active AND u.verified_contact
      WHERE m.role IN ('STAFF','ADMIN','SUPER_ADMIN') AND m.scope_type='BRANCH'
        AND m.org_id=tenant AND m.branch_id=site AND (NOT needs_cash OR g.authorize_cash)
        AND m.account_id=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid
    )
$$;
REVOKE ALL ON FUNCTION public.pos_allowed(uuid,uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pos_allowed(uuid,uuid,boolean) TO precure_api;
"""

SETTLE = """
CREATE FUNCTION public.pos_issue(tenant uuid,site uuid,kind text,source_id uuid,quoted bigint,
    expected_tax bigint,cash_paid bigint,upi_receipt uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
    actor uuid:=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid;
    visit public.appointments%ROWTYPE;
    lab public.diagnostic_orders%ROWTYPE;
    receipt public.pos_upi_receipts%ROWTYPE;
    patient uuid;
    item uuid;
    line record;
    gross bigint;
    advance_paid bigint:=0;
    capture uuid;
    upi_paid bigint:=0;
    tax_due bigint;
    seq bigint;
    number text;
    issued uuid:=gen_random_uuid();
BEGIN
    IF NOT public.pos_allowed(tenant,site,cash_paid>0) OR cash_paid IS NULL OR cash_paid<0 OR cash_paid>quoted THEN
        RETURN NULL; END IF;
    -- Take the same appointment lock as payment/recovery before checking prior financial activity.
    IF kind='CONSULTATION' THEN
        SELECT * INTO visit FROM public.appointments a WHERE a.id=source_id AND a.org_id=tenant
            AND a.branch_id=site AND a.status='COMPLETED' FOR UPDATE;
        IF NOT FOUND THEN RETURN NULL; END IF;
        patient:=visit.patient_id;
        gross:=visit.amount_paise;
        advance_paid:=visit.advance_paid_paise;
        SELECT h.service_id INTO item FROM public.slot_holds h
            JOIN public.slots w ON w.id=h.slot_id AND w.branch_id=site AND w.start_at=visit.slot_start_at
            JOIN public.practitioners p ON p.id=w.practitioner_id AND p.id=visit.practitioner_id
                AND p.branch_id=site AND p.org_id=tenant
            WHERE h.id=visit.hold_id
            AND h.patient_id=patient AND h.status='CONFIRMED' AND h.price_paise=gross FOR SHARE;
        IF NOT FOUND THEN RETURN NULL; END IF;
        IF visit.payment_mode IN ('CASHFREE_ONLINE_30','CASHFREE_ONLINE_100') THEN
            SELECT c.attempt_id INTO capture FROM public.sandbox_captures c
                JOIN public.payment_attempts t ON t.id=c.attempt_id
                WHERE t.entity_reference_id=source_id AND t.provider_ref=visit.payment_reference
                  AND t.provider_name='CASHFREE_SANDBOX' AND t.status='SUCCESS' AND c.outcome='SUCCESS'
                  AND t.amount_paise=advance_paid AND c.amount_paise=advance_paid;
            IF NOT FOUND OR advance_paid<>(CASE WHEN visit.payment_mode='CASHFREE_ONLINE_30'
                THEN div(gross::numeric*30+50,100) ELSE gross END) THEN RETURN NULL; END IF;
        ELSIF visit.payment_mode<>'OFFLINE_AUTHORIZED_CASH' OR advance_paid<>0 THEN RETURN NULL; END IF;
    ELSIF kind='DIAGNOSTIC' THEN
        SELECT * INTO lab FROM public.diagnostic_orders d WHERE d.id=source_id AND d.branch_id=site
            AND d.status='RELEASED' AND d.paid_paise=0 AND d.payment_mode='OFFLINE_AUTHORIZED_CASH' FOR UPDATE;
        IF NOT FOUND THEN RETURN NULL; END IF;
        IF NOT EXISTS(SELECT FROM public.practitioners WHERE id=lab.lab_resource_id AND branch_id=site
            AND org_id=tenant AND category='LAB_RESOURCE') THEN RETURN NULL; END IF;
        patient:=lab.patient_id;
        gross:=lab.amount_paise;
        -- No guessing a tax allocation from an aggregate multi-panel price.
        IF (SELECT count(*) FROM public.diagnostic_order_panels WHERE diagnostic_order_id=source_id)<>1 THEN RETURN NULL; END IF;
        SELECT service_id INTO item FROM public.diagnostic_order_panels WHERE diagnostic_order_id=source_id FOR SHARE;
    ELSE RETURN NULL; END IF;
    IF gross IS DISTINCT FROM quoted OR gross NOT BETWEEN 1 AND 9007199254740991
       OR NOT EXISTS(SELECT FROM public.patients WHERE id=patient AND org_id=tenant)
       OR EXISTS(SELECT FROM public.invoices WHERE consultation_appointment_id=visit.id OR diagnostic_order_id=lab.id)
       OR EXISTS(SELECT FROM public.refunds WHERE appointment_id=visit.id OR diagnostic_order_id=lab.id)
       OR EXISTS(SELECT FROM public.payment_attempts WHERE entity_reference_id=source_id AND id IS DISTINCT FROM capture)
       THEN RETURN NULL; END IF;
    SELECT o.service_code,o.title,r.basis_points,r.review_id INTO line FROM public.catalogue_offerings o
        JOIN public.pos_tax_rules r ON r.service_id=o.id AND r.branch_id=o.branch_id
        WHERE o.org_id=tenant AND o.branch_id=site AND o.id=item AND o.price_paise=gross AND r.accountant_approved
          AND ((kind='CONSULTATION' AND o.consultation) OR (kind='DIAGNOSTIC' AND o.stream='DIAGNOSTIC_LAB'))
        FOR SHARE OF r,o;
    IF NOT FOUND THEN RETURN NULL; END IF;
    -- Gross is tax-inclusive. Numeric intermediate, half-up to one paise.
    tax_due:=div(gross::numeric*line.basis_points + (10000+line.basis_points)/2,10000+line.basis_points);
    IF tax_due IS DISTINCT FROM expected_tax THEN RETURN NULL; END IF;
    SELECT * INTO receipt FROM public.pos_upi_receipts u WHERE u.kind=pos_issue.kind AND u.source_id=pos_issue.source_id FOR SHARE;
    IF receipt.id IS DISTINCT FROM upi_receipt THEN RETURN NULL; END IF;
    IF upi_receipt IS NOT NULL THEN
        IF NOT receipt.verified OR receipt.branch_id<>site THEN RETURN NULL; END IF;
        upi_paid:=receipt.amount_paise;
    END IF;
    IF cash_paid+advance_paid+upi_paid<>gross THEN RETURN NULL; END IF;
    INSERT INTO public.pos_series AS counter VALUES(site,kind,1)
        ON CONFLICT ON CONSTRAINT pos_series_pkey DO UPDATE SET last_number=counter.last_number+1 RETURNING last_number INTO seq;
    number:='LOCAL-'||left(kind,1)||'-'||replace(site::text,'-','')||'-'||lpad(seq::text,12,'0');
    INSERT INTO public.pos_journal(invoice_id,patient_id,issued_by,gross,cash,upi,advance,revenue,tax,upi_id,capture_id)
        VALUES(issued,patient,actor,gross,cash_paid,upi_paid,advance_paid,gross-tax_due,tax_due,upi_receipt,capture);
    INSERT INTO public.invoices(id,branch_id,invoice_number,invoice_type,entity_id,total_paise,tax_snapshot_json,
        consultation_appointment_id,diagnostic_order_id,local_journal)
        VALUES(issued,site,number,kind||'_INVOICE',source_id,gross,
            jsonb_build_object('serviceCode',line.service_code,'title',line.title,'reviewId',line.review_id,
              'basisPoints',line.basis_points,'taxPaise',tax_due,'inclusive',true),visit.id,lab.id,issued);
    RETURN issued;
END $$;
REVOKE ALL ON FUNCTION public.pos_issue(uuid,uuid,text,uuid,bigint,bigint,bigint,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pos_issue(uuid,uuid,text,uuid,bigint,bigint,bigint,uuid) TO precure_api;
"""

READ = """
CREATE FUNCTION public.pos_document(tenant uuid,target uuid,ledger boolean) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('invoiceId',i.id,'branchId',b.id,'invoiceNumber',i.invoice_number,
        'invoiceType',i.invoice_type,'sourceId',i.entity_id,'issuedAt',i.created_at,'environment','local',
        'currency','INR','totalPaise',j.gross,'line',i.tax_snapshot_json,
        'tenders',jsonb_build_object('cashPaise',j.cash,'upiPaise',j.upi,'advancePaise',j.advance))
      || CASE WHEN ledger THEN jsonb_build_object('ledger',jsonb_build_object(
           'debits',jsonb_build_object('cash',j.cash,'upiClearing',j.upi,'advanceApplied',j.advance),
           'credits',jsonb_build_object('revenue',j.revenue,'taxPayable',j.tax),
           'differencePaise',j.cash+j.upi+j.advance-j.revenue-j.tax)) ELSE '{}'::jsonb END
    FROM public.invoices i JOIN public.pos_journal j ON j.invoice_id=i.local_journal
    JOIN public.branches b ON b.id=i.branch_id AND b.active AND b.org_id=tenant
    WHERE current_database()='precure_local' AND i.id=target AND (
        public.pos_allowed(tenant,b.id,false) OR (NOT ledger AND EXISTS (
            SELECT FROM public.patients p JOIN public.memberships m ON m.account_id=p.primary_account_id
            WHERE p.id=j.patient_id AND p.org_id=tenant AND m.org_id=tenant AND m.branch_id=b.id AND m.role='PATIENT'
              AND m.account_id=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid)))
$$;
REVOKE ALL ON FUNCTION public.pos_document(uuid,uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pos_document(uuid,uuid,boolean) TO precure_api;
"""

# Group in the branch business timezone, not the web server's timezone.
SUMMARY = """
CREATE FUNCTION public.pos_day(tenant uuid,site uuid,day_key date) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
    SELECT CASE WHEN public.pos_allowed(tenant,site,false) AND EXISTS (
      SELECT FROM public.memberships m JOIN public.pos_permissions g ON g.membership_id=m.id
       WHERE m.org_id=tenant AND m.branch_id=site AND m.scope_type='BRANCH'
         AND m.role IN ('ADMIN','SUPER_ADMIN')
         AND m.account_id=nullif(current_setting('request.jwt.claim.account_id',true),'')::uuid
    ) THEN (SELECT coalesce(jsonb_agg(to_jsonb(totals) ORDER BY totals.kind),'[]'::jsonb)
      FROM (
        SELECT i.invoice_type AS kind,count(*) AS invoices,sum(i.total_paise) AS gross,
          sum(j.cash) AS cash,sum(j.upi) AS upi,sum(j.advance) AS advance,
          sum(j.revenue) AS revenue,sum(j.tax) AS tax,
          sum(i.total_paise-j.cash-j.upi-j.advance) AS tender_difference,
          sum(i.total_paise-j.revenue-j.tax) AS credit_difference
        FROM public.invoices i JOIN public.pos_journal j ON j.invoice_id=i.local_journal
        WHERE i.branch_id=site AND i.created_at >= (day_key::timestamp AT TIME ZONE 'Asia/Kolkata')
          AND i.created_at < ((day_key+1)::timestamp AT TIME ZONE 'Asia/Kolkata')
        GROUP BY i.invoice_type
      ) totals) END
$$;
REVOKE ALL ON FUNCTION public.pos_day(uuid,uuid,date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pos_day(uuid,uuid,date) TO precure_api;
CREATE INDEX pos_day_lookup ON invoices(branch_id,created_at) WHERE local_journal IS NOT NULL;
"""
