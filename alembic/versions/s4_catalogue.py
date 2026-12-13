"""Explicit publication review, never infer approval from legacy defaults."""

from alembic import op

revision = "s4_catalogue"
down_revision = "s3_auth"


def upgrade():
    op.execute("""
    ALTER TABLE branches ADD COLUMN public_details_verified boolean NOT NULL DEFAULT false;
    ALTER TABLE services
      ADD COLUMN active boolean NOT NULL DEFAULT true,
      ADD COLUMN is_package boolean NOT NULL DEFAULT false,
      ADD COLUMN glucose_protocol text CHECK(glucose_protocol IN ('NOT_APPLICABLE','FASTING','RANDOM'));
    ALTER TABLE branch_services
      ADD COLUMN availability_confirmed boolean NOT NULL DEFAULT false,
      ADD COLUMN price_confirmed boolean NOT NULL DEFAULT false,
      ADD COLUMN approved_price_paise bigint CHECK (approved_price_paise BETWEEN 1 AND 9007199254740991);

    -- Keep approval bound to the reviewed business data. Only a trusted operator
    -- can restore it; the API receives no publication or review write grants.
    CREATE FUNCTION public.reset_branch_review() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      NEW.public_details_verified := false;
      RETURN NEW;
    END $$;
    CREATE TRIGGER branch_details_changed BEFORE UPDATE OF org_id,public_slug,name,locality,full_address,timezone,capacity_window_minutes
      ON branches FOR EACH ROW EXECUTE FUNCTION public.reset_branch_review();
    CREATE FUNCTION public.reset_service_review() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
    BEGIN
      UPDATE public.branch_services SET published=false,price_confirmed=false,availability_confirmed=false
        WHERE service_id=NEW.id;
      RETURN NEW;
    END $$;
    CREATE TRIGGER service_details_changed AFTER UPDATE OF org_id,service_code,title,stream,duration_minutes,is_outsourced,is_package,glucose_protocol
      ON services FOR EACH ROW EXECUTE FUNCTION public.reset_service_review();

    CREATE FUNCTION public.reset_mapping_review() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      NEW.published := false;
      NEW.availability_confirmed := false;
      NEW.price_confirmed := false;
      NEW.approved_price_paise := NULL;
      RETURN NEW;
    END $$;
    CREATE TRIGGER mapping_reassigned BEFORE UPDATE OF branch_id,service_id ON branch_services
      FOR EACH ROW EXECUTE FUNCTION public.reset_mapping_review();

    CREATE VIEW public.catalogue_branches WITH (security_invoker=true) AS
      SELECT id,org_id,public_slug,locality,capacity_window_minutes FROM public.branches
      WHERE active AND public_details_verified AND capacity_window_minutes=30 AND timezone='Asia/Kolkata'
        AND public_slug IN ('jhotwara-clinic','vaishali-nagar-centre')
        AND locality ~ '[^[:space:]]' AND locality !~ '[[:cntrl:]]';

    CREATE VIEW public.catalogue_offerings WITH (security_invoker=true) AS
      SELECT s.id,s.org_id,b.id AS branch_id,b.public_slug,s.service_code,s.title,s.stream,
             s.price_paise,s.is_package,s.is_outsourced,s.glucose_protocol,
             (s.stream IN ('CLINICAL_CONSULT','DIET_NUTRITION') AND NOT s.is_outsourced
               AND NOT s.is_package AND s.price_paise IS NOT NULL) AS consultation
      FROM public.catalogue_branches b JOIN public.branch_services m ON m.branch_id=b.id
      JOIN public.services s ON s.id=m.service_id AND s.org_id=b.org_id
      WHERE m.active AND m.published AND m.availability_confirmed AND m.price_confirmed
        AND s.active AND s.availability_status='VERIFIED' AND s.duration_minutes=30
        AND s.stream IN ('CLINICAL_CONSULT','DIET_NUTRITION','DIAGNOSTIC_LAB')
        AND (NOT s.is_package OR s.stream='DIAGNOSTIC_LAB')
        AND s.glucose_protocol IS NOT NULL
        AND s.service_code ~ '^[A-Za-z0-9_-]{1,64}$' AND s.title ~ '[^[:space:]]' AND s.title !~ '[[:cntrl:]]'
        AND s.price_paise IS NOT DISTINCT FROM m.approved_price_paise;
    GRANT SELECT ON public.catalogue_branches,public.catalogue_offerings TO precure_api;
    """)


def downgrade():
    raise RuntimeError("Forward-only migration; use the reviewed restore procedure.")
