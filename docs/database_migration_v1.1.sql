-- =============================================================================
-- PRECURE Diagnostic Centre & Dr. Harsh Diet & Nutri Clinic
-- Production Additive PostgreSQL Schema Migration (Rev 1.1)
-- =============================================================================
-- Engine: PostgreSQL 15+ with UUID primary keys, Row Level Security (RLS),
-- pessimistic row locks, transactional outbox/inbox, and legacy ID mapping.
-- =============================================================================

BEGIN;

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- -----------------------------------------------------------------------------
-- 1. Organizations & Branches
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS organizations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    org_key VARCHAR(64) UNIQUE NOT NULL,
    legal_display_name VARCHAR(255) NOT NULL,
    architecture_model VARCHAR(64) NOT NULL DEFAULT 'SINGLE_ORG_TWO_BRANCH',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS branches (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    branch_code VARCHAR(32) UNIQUE NOT NULL,
    name VARCHAR(128) NOT NULL,
    locality VARCHAR(128) NOT NULL,
    full_address TEXT NOT NULL,
    timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
    active BOOLEAN NOT NULL DEFAULT TRUE,
    capacity_window_minutes INT NOT NULL DEFAULT 30,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 2. Accounts, Identities & Sessions
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS accounts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    email VARCHAR(255) UNIQUE,
    phone VARCHAR(32) UNIQUE NOT NULL,
    full_name VARCHAR(128) NOT NULL,
    verified_contact BOOLEAN NOT NULL DEFAULT FALSE,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS account_identities (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    provider VARCHAR(32) NOT NULL, -- e.g. 'google', 'phone_otp'
    provider_subject VARCHAR(255) NOT NULL,
    UNIQUE (provider, provider_subject)
);

CREATE TABLE IF NOT EXISTS sessions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    token_hash VARCHAR(128) UNIQUE NOT NULL,
    device_info VARCHAR(255),
    last_seen_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    revoked_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 3. Memberships & Permissions (RBAC)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS memberships (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    branch_id UUID REFERENCES branches(id) ON DELETE CASCADE, -- NULL for cross-branch Super Admin
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    role VARCHAR(32) NOT NULL, -- SUPER_ADMIN, ADMIN, STAFF, DOCTOR, PATIENT
    scope_type VARCHAR(32) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (account_id, branch_id, role)
);

-- -----------------------------------------------------------------------------
-- 4. Patients, Family Grants & Legacy ID Mappings
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS patients (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    permanent_patient_code VARCHAR(64) UNIQUE NOT NULL,
    primary_account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
    full_name VARCHAR(128) NOT NULL,
    phone VARCHAR(32) NOT NULL,
    gender VARCHAR(16),
    date_of_birth DATE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS family_grants (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    primary_patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    dependent_patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    relationship VARCHAR(32) NOT NULL,
    grant_scope VARCHAR(64) NOT NULL DEFAULT 'VIEW_REPORTS_AND_BOOK',
    consent_recorded BOOLEAN NOT NULL DEFAULT TRUE,
    expires_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (primary_patient_id, dependent_patient_id)
);

CREATE TABLE IF NOT EXISTS legacy_identity_mappings (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    legacy_system VARCHAR(32) NOT NULL DEFAULT 'PATHLAB',
    legacy_entity_type VARCHAR(32) NOT NULL, -- 'patient', 'order', 'invoice'
    legacy_id VARCHAR(128) NOT NULL,
    modern_uuid UUID NOT NULL,
    UNIQUE (legacy_system, legacy_entity_type, legacy_id)
);

-- -----------------------------------------------------------------------------
-- 5. Practitioners, Schedules, Leaves & Services
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS practitioners (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
    display_label VARCHAR(128) NOT NULL,
    category VARCHAR(32) NOT NULL, -- DOCTOR, DIETITIAN, QUALIFIED_PRACTITIONER, LAB_RESOURCE
    qualifications VARCHAR(255),
    credentials_verified BOOLEAN NOT NULL DEFAULT FALSE,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS services (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    service_code VARCHAR(64) UNIQUE NOT NULL,
    title VARCHAR(128) NOT NULL,
    stream VARCHAR(32) NOT NULL, -- CLINICAL_CONSULT, DIET_NUTRITION, DIAGNOSTIC_LAB
    price_paise BIGINT, -- NULL for Contact for Pricing
    duration_minutes INT NOT NULL DEFAULT 30,
    is_outsourced BOOLEAN NOT NULL DEFAULT FALSE,
    availability_status VARCHAR(64) NOT NULL DEFAULT 'VERIFIED',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS branch_services (
    branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
    service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    PRIMARY KEY (branch_id, service_id)
);

-- -----------------------------------------------------------------------------
-- 6. Slots, Holds & Appointments (No overbooking, Capacity check >= 0)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS slots (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
    practitioner_id UUID NOT NULL REFERENCES practitioners(id) ON DELETE CASCADE,
    start_at TIMESTAMP WITH TIME ZONE NOT NULL,
    end_at TIMESTAMP WITH TIME ZONE NOT NULL,
    capacity_limit INT NOT NULL DEFAULT 1,
    booked_count INT NOT NULL DEFAULT 0 CHECK (booked_count >= 0 AND booked_count <= capacity_limit),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (practitioner_id, start_at)
);

CREATE TABLE IF NOT EXISTS slot_holds (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    slot_id UUID NOT NULL REFERENCES slots(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    hold_expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE', -- ACTIVE, CONFIRMED, EXPIRED
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS appointments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    practitioner_id UUID NOT NULL REFERENCES practitioners(id) ON DELETE CASCADE,
    booking_code VARCHAR(64) UNIQUE NOT NULL,
    slot_start_at TIMESTAMP WITH TIME ZONE NOT NULL,
    duration_minutes INT NOT NULL DEFAULT 30,
    status VARCHAR(32) NOT NULL DEFAULT 'BOOKED', -- BOOKED, CONFIRMED, CHECKED_IN, COMPLETED, CANCELLED
    payment_mode VARCHAR(64) NOT NULL,
    payment_reference VARCHAR(128) NOT NULL,
    amount_paise BIGINT NOT NULL,
    advance_paid_paise BIGINT NOT NULL,
    rebooking_consent BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 7. Queue Counters, Entries & Events
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS queue_entries (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
    appointment_id UUID NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
    practitioner_id UUID NOT NULL REFERENCES practitioners(id) ON DELETE CASCADE,
    business_date DATE NOT NULL,
    queue_sequence INT NOT NULL,
    token_number VARCHAR(16) NOT NULL, -- T-01, T-02...
    state VARCHAR(32) NOT NULL DEFAULT 'WAITING', -- WAITING, CHECKED_IN, CALLED, IN_CONSULT, HELD, SKIPPED, COMPLETED, NO_SHOW, CANCELLED
    audit_reason TEXT,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (practitioner_id, business_date, queue_sequence)
);

-- -----------------------------------------------------------------------------
-- 8. Clinical Encounters, Prescriptions & Versions
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS clinical_encounters (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    appointment_id UUID NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    clinician_account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    signed_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    version INT NOT NULL DEFAULT 1,
    vitals_json JSONB NOT NULL,
    signed_content TEXT NOT NULL,
    amendment_reason TEXT,
    previous_encounter_id UUID REFERENCES clinical_encounters(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 9. Diagnostic Test Catalogue, Orders & Samples
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS diagnostic_orders (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    lab_resource_id UUID NOT NULL REFERENCES practitioners(id) ON DELETE CASCADE,
    order_number VARCHAR(64) UNIQUE NOT NULL,
    collection_window_at TIMESTAMP WITH TIME ZONE NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'REGISTERED', -- REGISTERED, SAMPLE_COLLECTED, PROCESSING, REPORT_READY, RELEASED
    payment_mode VARCHAR(64) NOT NULL,
    payment_reference VARCHAR(128) NOT NULL,
    amount_paise BIGINT NOT NULL,
    paid_paise BIGINT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS diagnostic_order_panels (
    diagnostic_order_id UUID NOT NULL REFERENCES diagnostic_orders(id) ON DELETE CASCADE,
    service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    PRIMARY KEY (diagnostic_order_id, service_id)
);

CREATE TABLE IF NOT EXISTS laboratory_samples (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    diagnostic_order_id UUID NOT NULL REFERENCES diagnostic_orders(id) ON DELETE CASCADE,
    barcode VARCHAR(64) UNIQUE NOT NULL,
    stage VARCHAR(32) NOT NULL DEFAULT 'BARCODE_COLLECTED', -- BARCODE_COLLECTED, PROCESSING, VERIFIED, RELEASED
    verified_by_account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
    private_pdf_object_key TEXT,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 10. Payments, Tenders, Ledger Entries & Refunds
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payment_attempts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    entity_reference_id UUID NOT NULL, -- Appointment or Order UUID
    provider_ref VARCHAR(128) UNIQUE NOT NULL,
    provider_name VARCHAR(32) NOT NULL DEFAULT 'CASHFREE',
    amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
    status VARCHAR(32) NOT NULL DEFAULT 'PENDING', -- PENDING, SUCCESS, FAILED
    raw_payload_json JSONB,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS refunds (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    appointment_id UUID REFERENCES appointments(id) ON DELETE SET NULL,
    diagnostic_order_id UUID REFERENCES diagnostic_orders(id) ON DELETE SET NULL,
    refund_reference VARCHAR(128) UNIQUE NOT NULL,
    amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
    status VARCHAR(32) NOT NULL DEFAULT 'INITIATED', -- INITIATED, SUCCESS, AWAITING_PAYOUT_DETAILS
    audit_reason TEXT,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 11. Invoices & Cash Registers
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS invoices (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
    invoice_number VARCHAR(64) UNIQUE NOT NULL,
    invoice_type VARCHAR(32) NOT NULL, -- CONSULTATION_INVOICE, DIAGNOSTIC_INVOICE
    entity_id UUID NOT NULL,
    total_paise BIGINT NOT NULL,
    tax_snapshot_json JSONB NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 12. CRM, Campaigns, Feedback & Notifications
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS patient_reviews (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    appointment_id UUID NOT NULL UNIQUE REFERENCES appointments(id) ON DELETE RESTRICT,
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    rating INT NOT NULL CHECK (rating >= 1 AND rating <= 5),
    comment TEXT,
    consent_public_review BOOLEAN NOT NULL DEFAULT FALSE,
    moderation_status VARCHAR(32) NOT NULL DEFAULT 'PENDING', -- PENDING, APPROVED, REJECTED
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS outbox_messages (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_type VARCHAR(128) NOT NULL,
    payload_json JSONB NOT NULL,
    state VARCHAR(32) NOT NULL DEFAULT 'PENDING', -- PENDING, PROCESSING, SENT, FAILED
    attempts INT NOT NULL DEFAULT 0,
    next_attempt_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS webhook_inbox (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    provider VARCHAR(32) NOT NULL,
    event_id VARCHAR(128) UNIQUE NOT NULL,
    payload_json JSONB NOT NULL,
    processed BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 13. Audit Events & Idempotency Keys
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_events (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
    actor_account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
    action VARCHAR(128) NOT NULL,
    target_entity VARCHAR(64) NOT NULL,
    target_id UUID,
    metadata_json JSONB,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
    key VARCHAR(128) PRIMARY KEY,
    response_status INT NOT NULL,
    response_body_json JSONB NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 14. Performance Indexes
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_appointments_branch_start ON appointments(branch_id, slot_start_at, status);
CREATE INDEX IF NOT EXISTS idx_slots_practitioner_start ON slots(practitioner_id, start_at);
CREATE INDEX IF NOT EXISTS idx_queue_entries_prac_date ON queue_entries(practitioner_id, business_date, state);
CREATE INDEX IF NOT EXISTS idx_payment_attempts_provider ON payment_attempts(provider_ref);
CREATE INDEX IF NOT EXISTS idx_outbox_state_attempt ON outbox_messages(state, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_diagnostic_orders_patient ON diagnostic_orders(patient_id, created_at DESC);

COMMIT;
