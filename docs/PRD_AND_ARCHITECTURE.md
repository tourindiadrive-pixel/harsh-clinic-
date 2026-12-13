# PRECURE Healthcare — Persistent Project Requirements & Architecture Document

**Document Status:** Proposed Development Contract & Merged Specification (Implementation Not Verified)  
**Master Contract:** `public/assets/aistudio/00_MASTER_11cb9cb0.md`  
**Merged PRD:** `public/assets/aistudio/PRD_8e81e934.md`  
**Architecture Contract:** `docs/ARCHITECTURE.md` (`02_Architecture.md` — FastAPI, PostgreSQL/Supabase, Redis, Alembic, Cashfree, Brevo, Render)  
**Baseline Reference:** PATHLAB Enterprise Development Specification rev 1.1 (12 Dec 2026) + User Clinic Extensions  
**Foundation State:** Isolated frontend prototype + API contracts in a greenfield workspace (no existing PATHLAB source repository present).

---

## 1. Executive Mandate & Business Profile

PRECURE Healthcare operates as a **single organization with two physical branches in Jaipur, Rajasthan**, unifying **DR.HARSH DIET & NUTRI CLINIC** and **PRECURE Diagnostic Centre** without duplicating modules or creating a multi-tenant SaaS marketplace.

### 1.1 Jaipur Branch Topology & Verification Status
| Branch Key | Official Branch Name | Jaipur Address | Verification & Service Availability Notes |
| :--- | :--- | :--- | :--- |
| `jhotwara-clinic` | **DR.HARSH DIET & NUTRI CLINIC — Jhotwara** | S-56, Upasana Apna Bazar, Old Lata Cinema, Jhotwara, Jaipur, Rajasthan 302012 | Clinical nutrition & practitioner consultation workflows. Public claims, ratings, photos, and credentials remain unpublished until verified. |
| `vaishali-nagar-centre` | **DR.HARSH DIET & NUTRI CLINIC & PRECURE Diagnostic Centre — Vaishali Nagar** | Shop No. 2, Park Sundaram Apartment, Aditya Vihar, Near ICICI Bank, Gandhi Path, Vaishali Nagar, Jaipur, Rajasthan 302021 | PRECURE Diagnostic Centre is advertised at this address; legal entity and branch-level service availability require formal confirmation before production launch. |

### 1.2 Shared Flyer Contact & Unverified Public Assets
- **Flyer Phone:** `9251130939` (requires owner operational verification for WhatsApp/telephony routing)
- **Instagram Handle:** `@Precurediagnosticcentre`
- **Supplied Map Link:** `https://g.co/kgs/S6xTde` (**branch association unverified** — must not be bound as verified branch map coordinates until confirmed)
- **Publication Gate:** Accreditation badges, practitioner credentials, clinical claims, Google ratings, and clinic photos must remain **unpublished** until verified with usage rights.

### 1.3 Goals & Non-Exposing Operational Metrics
- Deliver a public mobile storefront, branch-specific appointments, patient portal, practitioner workspace, unified laboratory workflow, and owner CRM/POS/finance within one unified application.
- Reduce booking friction, no-shows, and payment discrepancies.
- Measure conversion rate, no-show rate, patient wait time, notification/report delivery rate, payment reconciliation exceptions, and repeat visits **without exposing patient-identifiable data**.

### 1.4 Explicit Exclusions (Out of Scope)
- **Not** a salon/spa clone ("stylist" is replaced throughout with qualified practitioner, dietitian, doctor, or lab resource).
- **Not** a multi-tenant SaaS marketplace or separate multi-app split.
- **No** IPD, ICU, or inpatient ward workflows.
- **No** AI medical diagnosis or AI prescription generation.
- **Optional clinical modules** remain gated until formal clinical and owner review.

---

## 2. Five Primary Roles & Access Architecture

All authentication and authorization operate under single-organization, branch-scoped RBAC with a **2-active-device limit** and **30-day inactivity revocation**:

| Role | Scope | Core Responsibilities & Guardrails |
| :--- | :--- | :--- |
| **Super Admin** | Organization (Both Jaipur Branches) | System configuration, tax/payment rule setup, feature gating, and **scoped audited support** (all support actions logged). |
| **Admin** | Organization / Branch Operations | Day-to-day branch operations, CRM (visits, net spend, VIP flag, consented bulk announcements, recall, non-clinical loyalty), POS oversight, corporate billing, reporting, CSV exports, and staff targets/tips (only where lawful). |
| **Staff** | Assigned Branch (`permission presets`) | Manual booking, calendar management, check-in, cash register, split payments, offline authorized cash (where permitted), receipts, attendance, inventory, and authorized exports. |
| **Doctor** *(includes Dietitian Workspace)* | Assigned Branch / Authorized Patients | Authorized clinical records, consultation workflows, and clinician appropriateness sign-off for 30-day rebooking. **Dietitian** operates as a qualified practitioner workspace under the `Doctor` role with **scope-limited permissions** and **no authority to prescribe outside credentials**. |
| **Patient** | Self & Authorized Family Profiles | Registration, family profile management, appointment & live-queue status, diagnostic reports, authorized prescriptions (reused from existing systems), Cashfree payments, 5-hour rule refunds, and visit-verified feedback. |

---

## 3. Core Domain Separation & Invoicing Rules

1. **Appointments ≠ Diagnostic Orders:**
   - **Appointments** (`DR.HARSH DIET & NUTRI CLINIC` / scheduled practitioner consultations) allocate qualified practitioners, dietitians, or doctors across **30-minute capacity windows**.
   - **Diagnostic Orders** (`PRECURE Diagnostic Centre` / unified lab workflow) cover lab registration, sample collection, pathology processing, corporate billing, and diagnostic report release.
2. **Separate Invoices:** Diagnostic invoices and consultation invoices must always be generated and accounted for **separately** (branded PDF with line items, discounts, and configurable verified taxes).
3. **Reuse of Existing Systems:** Clinical workflows and lab reports must reuse existing PATHLAB systems once available; no duplicate parallel lab engine may be created.

---

## 4. Application Module Registry

All modules belong to a single unified application (`PRECURE Healthcare`) and must never be duplicated into a second app:

| Module ID | Module Name | Domain Area | Primary Roles | Branch Scope | Current Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `MOD-STOREFRONT` | Public Mobile Storefront & Booking | Patient Acquisition | Public, Patient | Both Branches (Branch-Specific) | Prototype Spec Ready · Public Claims/Photos/Maps Gated |
| `MOD-PATIENT-PORTAL` | Patient & Family Portal | Patient Experience | Patient | Organization-Wide (Patient-Isolated) | Deferred · Requires Auth & Persistence |
| `MOD-PRACTITIONER` | Doctor & Dietitian Workspace | Clinical Operations | Doctor (incl. Scope-Limited Dietitian) | Branch-Scoped | Deferred · Gated for Scope & Existing System Reuse |
| `MOD-LAB-WORKFLOW` | Unified Laboratory & Diagnostic Orders | Diagnostic Operations | Staff, Doctor, Admin | Branch-Scoped (Vaishali Nagar / Unified Lab) | Blocked · Awaits Existing PATHLAB Source |
| `MOD-POS-CASHIER` | Staff Desk, Calendar, POS & Split Payments | Branch Front Desk | Staff, Admin | Branch-Scoped | Deferred · Awaits Cashfree & DB |
| `MOD-CRM-LOYALTY` | Admin CRM, Consented Recall & Loyalty | Retention & Growth | Admin, Super Admin | Organization / Branch | Deferred · Consent & 30-Day Rebook Rules Locked |
| `MOD-FINANCE-INVOICING` | Corporate Billing, Refunds & Branded PDF Invoices | Finance & Compliance | Admin, Super Admin, Staff | Organization / Branch | Deferred · Separate Diagnostic vs. Consult Invoices |
| `MOD-ADMIN-GOVERNANCE` | Super Admin Config, RBAC, Attendance, Inventory & Audit | Platform Governance | Super Admin, Admin | Organization / Branch | Prototype Shell Active · Enforcement Deferred |

---

## 5. Role-Based Navigation Requirements

Navigation must remain single-row or clean sidebar-based without duplicate modules, adapting dynamically to the authenticated role:

| Navigation Group | Target Modules | Visible To Roles | Scoping & Gate Rules |
| :--- | :--- | :--- | :--- |
| **Storefront & Booking** | Public Services/Prices, Branch Selector, Slot Booking, WhatsApp/Contact | Public, Patient | Unverified photos, ratings, credentials, and map coordinates withheld until verified. |
| **My Care (Patient Portal)** | Family Profiles, Appointments & Queue, Lab Reports, Prescriptions, Payments/Refunds, Feedback | Patient | Strictly isolated to own/authorized family records; reviews allowed only after completed visits. |
| **Front Desk & POS** | Calendar, Manual Booking, Check-In, Cash Register, Split Payments, Receipts, Inventory, Attendance | Staff, Admin | Preset-driven permissions; offline cash requires authorization audit. |
| **Clinical & Lab** | Practitioner Queue, Consultation Notes, Dietitian Workspace, Lab Registration, Sample Tracking, Reports | Doctor, Staff (Lab), Admin | Dietitian permissions strictly scoped; zero AI diagnosis/prescription; lab reuses PATHLAB. |
| **CRM & Finance** | Patient Ledger (Visits/Spend/VIP), Consented Announcements, Recall, Non-Clinical Loyalty, Invoices, Corporate Billing, Exports | Admin, Super Admin | Consented messaging only; diagnostic & consultation invoices separated; verified tax config only. |
| **Administration & Audit** | Branch Settings, Role Presets, Payment/Tax Rules, Reminder Policy, Audit Logs, Scoped Support | Super Admin, Admin | Scoped support sessions audited; 2 active devices; 30-day inactivity enforcement. |

---

## 6. Preserved Business Rules, Conflicts & Acceptance Criteria

- **Cashfree Payments:** Online **30%** or **100%** payment, configurable **eligible busy-slot advance**, and **offline authorized cash**; server-side verification required; never fabricate provider success.
- **5-Hour Refund Rule:** Cancellations and refunds must enforce the 5-hour policy with audited reversal tracking.
- **Reminder Timing Conflict:** PATHLAB baseline specifies 30 minutes; user requests 1 hour. Proposed configuration: **60-minute appointment reminder** + optional distinct **30-minute live-queue update** (**pending owner approval before production**).
- **30-Day Rebooking Rule:** Recall/rebooking after 30 days allowed only with explicit patient consent and clinician-approved appropriateness.
- **Acceptance Criteria (PRD):**
  1. Real appointment persisted atomically; confirmation displays ID and status.
  2. Payment verified server-side.
  3. Cancellations and reschedules follow policy.
  4. Notifications reflect actual provider delivery status.
  5. Reviews permitted only from completed visits.
  6. Records isolated by patient and branch.
  7. All **seven failure/reliability audit scenarios** pass before release.
  8. Optional clinical modules remain gated until reviewed.

---

## 7. Known Blockers & Missing Baseline Artifacts

1. **No Existing PATHLAB Source Code in Workspace:** No legacy backend, schema, migrations, or test suite present (`git status` confirms greenfield directory).
2. **Unattached Baseline Sub-Documents:** PATHLAB rev 1.1 schema, API spec, relations, screens, design, and phase prompt docs referenced in `00_MASTER.md` are absent.
3. **Unverified Branch & Business Details:** Confirm legal entity and branch service availability for PRECURE Diagnostic Centre at Vaishali Nagar; verify branch association for map link `https://g.co/kgs/S6xTde`; keep accreditation, credentials, ratings, and photos unpublished until verified.
4. **Unprovisioned Providers & Pending Approvals:** Database, Cashfree, WhatsApp/Email transport, and tax configuration not yet provisioned; owner approval pending on 60-min vs. 30-min reminder split.
