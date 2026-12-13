-- =============================================================================
-- PRECURE Diagnostic Centre & Dr. Harsh Diet & Nutri Clinic
-- Relational Integrity & Separation Test Migration (Relation.md Compliance)
-- =============================================================================

BEGIN;

-- 1. Enforce explicit separation between Consultation invoices and Diagnostic invoices
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS consultation_appointment_id UUID REFERENCES appointments(id) ON DELETE RESTRICT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS diagnostic_order_id UUID REFERENCES diagnostic_orders(id) ON DELETE RESTRICT;

ALTER TABLE invoices DROP CONSTRAINT IF EXISTS chk_invoice_exclusive_source;
ALTER TABLE invoices ADD CONSTRAINT chk_invoice_exclusive_source CHECK (
    (consultation_appointment_id IS NOT NULL AND diagnostic_order_id IS NULL) OR
    (consultation_appointment_id IS NULL AND diagnostic_order_id IS NOT NULL)
);

-- 2. Prevent cascade deletion of financial, signed clinical, or audit records (RESTRICT)
ALTER TABLE clinical_encounters DROP CONSTRAINT IF EXISTS clinical_encounters_appointment_id_fkey;
ALTER TABLE clinical_encounters ADD CONSTRAINT clinical_encounters_appointment_id_fkey 
    FOREIGN KEY (appointment_id) REFERENCES appointments(id) ON DELETE RESTRICT;

ALTER TABLE payments_attempts DROP CONSTRAINT IF EXISTS payments_attempts_entity_reference_id_fkey;
-- Note: entity_reference_id bridges appointment or diagnostic order without cascade delete.

-- 3. Add relational integrity constraints for family grants and patient isolation
ALTER TABLE family_grants DROP CONSTRAINT IF EXISTS chk_no_self_grant;
ALTER TABLE family_grants ADD CONSTRAINT chk_no_self_grant CHECK (primary_patient_id <> dependent_patient_id);

COMMIT;
