import { z } from 'zod';
import { BranchId, PaymentAllocationMode, UserRole } from '../types/domain';

export type ScreenLayoutMode = 'public' | 'workspace' | 'display';

export type ScreenGroup =
  | 'PUBLIC'
  | 'PATIENT'
  | 'STAFF'
  | 'CLINICAL_LAB'
  | 'ADMIN'
  | 'SUPER_ADMIN'
  | 'DISPLAY'
  | 'SUPPORT'
  | 'FOUNDATION';

export type ScreenUiStateMode = 'ready' | 'loading' | 'empty' | 'error' | 'offline';

export interface ScreenRegistryEntry {
  id: string;
  routePattern: string;
  title: string;
  shortNavLabel: string;
  group: ScreenGroup;
  layout: ScreenLayoutMode;
  requiresAuth: boolean;
  allowedRoles: readonly UserRole[];
  mainActions: readonly string[];
  statesSupported: readonly ('permission' | 'loading' | 'empty' | 'error' | 'retry' | 'offline' | 'success')[];
  backendDependencies: readonly string[];
  contractNotes: string;
}

export const ALL_ROLES: readonly UserRole[] = [
  UserRole.SUPER_ADMIN,
  UserRole.ADMIN,
  UserRole.STAFF,
  UserRole.DOCTOR,
  UserRole.PATIENT,
];

export const SCREEN_REGISTRY: readonly ScreenRegistryEntry[] = [
  {
    id: 'SCR-HOME',
    routePattern: '/',
    title: 'PRECURE Healthcare Public Home',
    shortNavLabel: 'Home',
    group: 'PUBLIC',
    layout: 'public',
    requiresAuth: false,
    allowedRoles: ALL_ROLES,
    mainActions: ['Branch select', 'Book appointment / test', 'Contact inquiry', 'Review policy preview', 'Unverified map notice'],
    statesSupported: ['permission', 'loading', 'empty', 'error', 'retry', 'offline', 'success'],
    backendDependencies: ['FastAPI public storefront read API', 'Redis commit-invalidated catalogue cache'],
    contractNotes: 'Withholds unverified facility photos, ratings, credentials, and unverified Google link association.',
  },
  {
    id: 'SCR-SERVICES',
    routePattern: '/services',
    title: 'Clinical, Nutrition & Laboratory Services',
    shortNavLabel: 'Services',
    group: 'PUBLIC',
    layout: 'public',
    requiresAuth: false,
    allowedRoles: ALL_ROLES,
    mainActions: ['Category & branch filter', 'Price / Contact for Pricing lookup', 'Outsourced labels', 'Book service'],
    statesSupported: ['permission', 'loading', 'empty', 'error', 'retry', 'offline', 'success'],
    backendDependencies: ['FastAPI branch-aware central catalogue API'],
    contractNotes: 'All 8 flyer lab rates, diet/nutrition, weight, sports, skin, hair, PFT unverified flag, and outsourced X-Ray/USG.',
  },
  {
    id: 'SCR-PACKAGES',
    routePattern: '/packages',
    title: 'Preventive Diagnostic & Health Packages',
    shortNavLabel: 'Packages',
    group: 'PUBLIC',
    layout: 'public',
    requiresAuth: false,
    allowedRoles: ALL_ROLES,
    mainActions: ['Filter packages', 'View complete package contents', 'Outsourced & fasting notes', 'Book package'],
    statesSupported: ['permission', 'loading', 'empty', 'error', 'retry', 'offline', 'success'],
    backendDependencies: ['FastAPI package catalogue master'],
    contractNotes: 'Covers Wellness ₹1,399, Comprehensive Wellness ₹1,699, Full Body Care ₹2,499, and Contact for Pricing checkups.',
  },
  {
    id: 'SCR-BRANCHES',
    routePattern: '/branches',
    title: 'Jaipur Branch Directory & Locations',
    shortNavLabel: 'Branches',
    group: 'PUBLIC',
    layout: 'public',
    requiresAuth: false,
    allowedRoles: ALL_ROLES,
    mainActions: ['Full street address', 'Map verification status', 'Clinic hours status', 'Branch service scope'],
    statesSupported: ['permission', 'loading', 'empty', 'error', 'retry', 'offline', 'success'],
    backendDependencies: ['Branch master settings & verified map URL config'],
    contractNotes: 'Explicitly marks Vaishali Nagar availability/legal entity and Google map association as pending verification.',
  },
  {
    id: 'SCR-BOOK',
    routePattern: '/book',
    title: 'Schedule Appointment or Diagnostic Test',
    shortNavLabel: 'Book',
    group: 'PUBLIC',
    layout: 'public',
    requiresAuth: false,
    allowedRoles: ALL_ROLES,
    mainActions: ['Select service & practitioner', 'Choose date & 30m window', 'Hold timer', 'Select family member', 'Proceed to checkout'],
    statesSupported: ['permission', 'loading', 'empty', 'error', 'retry', 'offline', 'success'],
    backendDependencies: ['FastAPI slot hold & capacity API', 'PostgreSQL transactional slot lock'],
    contractNotes: 'Enforces 30-min capacity math and hold expiry protection; redirects unauthenticated checkout via /login with booking restore.',
  },
  {
    id: 'SCR-LOGIN',
    routePattern: '/login',
    title: 'Sign In & Patient Registration',
    shortNavLabel: 'Sign In',
    group: 'PUBLIC',
    layout: 'public',
    requiresAuth: false,
    allowedRoles: ALL_ROLES,
    mainActions: ['Google sign-in placeholder', 'OTP development label', 'Registration overlay', 'Restore pending booking'],
    statesSupported: ['permission', 'loading', 'empty', 'error', 'retry', 'offline', 'success'],
    backendDependencies: ['Google OAuth / Identity service', 'OTP gateway (final integration)'],
    contractNotes: 'OTP remains development-labelled and disabled until final integration; restores saved /book intent cleanly.',
  },
  {
    id: 'SCR-CHECKOUT',
    routePattern: '/checkout',
    title: 'Booking Checkout & Payment Reconciliation',
    shortNavLabel: 'Checkout',
    group: 'PUBLIC',
    layout: 'public',
    requiresAuth: false,
    allowedRoles: ALL_ROLES,
    mainActions: ['30% / 100% / Busy-Slot selection', '5-hour policy review', 'Pending/Failed/Retry handling', 'Server confirmation gate'],
    statesSupported: ['permission', 'loading', 'empty', 'error', 'retry', 'offline', 'success'],
    backendDependencies: ['Cashfree Orders API', 'Verified webhook inbox', 'PostgreSQL PG{YYMMDD}_{12 HEX} ledger'],
    contractNotes: 'Fails closed without live Cashfree + FastAPI backend; never simulates confirmed production payments.',
  },
  {
    id: 'SCR-PATIENT-HOME',
    routePattern: '/patient',
    title: 'Patient Care Portal',
    shortNavLabel: 'Patient Portal',
    group: 'PATIENT',
    layout: 'workspace',
    requiresAuth: true,
    allowedRoles: [UserRole.PATIENT, UserRole.ADMIN, UserRole.SUPER_ADMIN],
    mainActions: ['Upcoming & past visits', 'Live queue status', 'Reports & invoices', 'Family profiles', 'Visit-verified feedback'],
    statesSupported: ['permission', 'loading', 'empty', 'error', 'retry', 'offline', 'success'],
    backendDependencies: ['Patient portal API', 'SSE queue stream', 'Family consent grants'],
    contractNotes: 'Strictly isolated to own and authorized family records; feedback allowed once per completed visit.',
  },
  {
    id: 'SCR-PATIENT-BOOKING-DETAIL',
    routePattern: '/patient/bookings/:id',
    title: 'Booking Detail, Cancel & Refund Status',
    shortNavLabel: 'Booking Detail',
    group: 'PATIENT',
    layout: 'workspace',
    requiresAuth: true,
    allowedRoles: [UserRole.PATIENT, UserRole.ADMIN, UserRole.SUPER_ADMIN],
    mainActions: ['Reschedule slot', '5-hour cancellation preview', 'Refund status', 'Separate invoice receipt'],
    statesSupported: ['permission', 'loading', 'empty', 'error', 'retry', 'offline', 'success'],
    backendDependencies: ['Appointment mutation API', 'Cashfree refund reconciliation ledger'],
    contractNotes: 'Evaluates >=5h full paid refund vs <5h zero automatic refund with confirmation via centralized policyEngine.',
  },
  {
    id: 'SCR-PATIENT-REPORTS',
    routePattern: '/patient/reports',
    title: 'Private Diagnostic Reports & Downloads',
    shortNavLabel: 'Patient Reports',
    group: 'PATIENT',
    layout: 'workspace',
    requiresAuth: true,
    allowedRoles: [UserRole.PATIENT, UserRole.ADMIN, UserRole.SUPER_ADMIN],
    mainActions: ['Release status check', 'Short-TTL signed download request', 'Authorized family filter'],
    statesSupported: ['permission', 'loading', 'empty', 'error', 'retry', 'offline', 'success'],
    backendDependencies: ['Private Object Storage signed URL service'],
    contractNotes: 'Never exposes public static report URLs; signed downloads fail closed until object storage is provisioned.',
  },
  {
    id: 'SCR-STAFF-BOOKINGS',
    routePattern: '/staff/bookings',
    title: 'Staff Bookings & Desk Calendar',
    shortNavLabel: 'Staff Bookings',
    group: 'STAFF',
    layout: 'workspace',
    requiresAuth: true,
    allowedRoles: [UserRole.STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN],
    mainActions: ['List & 30m calendar view', 'Status badges (server-sourced)', 'Manual desk create', 'Search records & rates'],
    statesSupported: ['permission', 'loading', 'empty', 'error', 'retry', 'offline', 'success'],
    backendDependencies: ['Staff booking API', 'Branch capacity service'],
    contractNotes: 'Branch-scoped for Staff; reuses central catalogue rate lookup and explicit server-verification state.',
  },
  {
    id: 'SCR-STAFF-QUEUE',
    routePattern: '/staff/queue',
    title: 'Live Queue & Delay Management',
    shortNavLabel: 'Queue Desk',
    group: 'STAFF',
    layout: 'workspace',
    requiresAuth: true,
    allowedRoles: [UserRole.STAFF, UserRole.DOCTOR, UserRole.ADMIN, UserRole.SUPER_ADMIN],
    mainActions: ['Check-in patient', 'Call next T-01+', 'Skip / Hold / Recall', 'Apply delay alert', 'Doctor unavailability lock'],
    statesSupported: ['permission', 'loading', 'empty', 'error', 'retry', 'offline', 'success'],
    backendDependencies: ['Queue token state machine', 'Brevo delay notification outbox'],
    contractNotes: 'Tokens are monotonic per practitioner/IST day; patients ahead reflects actual waiting count.',
  },
  {
    id: 'SCR-DOCTOR',
    routePattern: '/doctor',
    title: 'Doctor & Scope-Limited Dietitian Workspace',
    shortNavLabel: 'Doctor Workspace',
    group: 'CLINICAL_LAB',
    layout: 'workspace',
    requiresAuth: true,
    allowedRoles: [UserRole.DOCTOR, UserRole.ADMIN, UserRole.SUPER_ADMIN],
    mainActions: ['Daily/monthly schedule', 'Encounter summary', 'Vitals preview', 'Scoped prescription/diet plan', 'Order lab tests', '30-day recall review'],
    statesSupported: ['permission', 'loading', 'empty', 'error', 'retry', 'offline', 'success'],
    backendDependencies: ['Clinical encounter API', 'Signed amendment log', 'PATHLAB test order bridge'],
    contractNotes: 'Dietitian workspace enforces credential-limited prescribing boundary; optional clinical modules stay gated.',
  },
  {
    id: 'SCR-LAB',
    routePattern: '/lab',
    title: 'Unified Diagnostic Laboratory & PATHLAB',
    shortNavLabel: 'Laboratory',
    group: 'CLINICAL_LAB',
    layout: 'workspace',
    requiresAuth: true,
    allowedRoles: [UserRole.STAFF, UserRole.DOCTOR, UserRole.ADMIN, UserRole.SUPER_ADMIN],
    mainActions: ['Diagnostic orders queue', 'Barcode assignment', 'Sample collection', 'Processing status', 'Verification & release'],
    statesSupported: ['permission', 'loading', 'empty', 'error', 'retry', 'offline', 'success'],
    backendDependencies: ['PATHLAB unified order workflow', 'Private report storage'],
    contractNotes: 'Marks outsourced X-Ray / USG orders separately; diagnostic invoice stream stays separate from consultations.',
  },
  {
    id: 'SCR-ADMIN',
    routePattern: '/admin',
    title: 'Admin Operations & Branch Overview',
    shortNavLabel: 'Admin Dashboard',
    group: 'ADMIN',
    layout: 'workspace',
    requiresAuth: true,
    allowedRoles: [UserRole.ADMIN, UserRole.SUPER_ADMIN],
    mainActions: ['Branch KPIs', 'Central catalogue publication gates', 'Module readiness', 'Quick settings links'],
    statesSupported: ['permission', 'loading', 'empty', 'error', 'retry', 'offline', 'success'],
    backendDependencies: ['Admin analytics aggregates', 'Versioned branch catalogue API'],
    contractNotes: 'ShopOwnerDashboard equivalent; includes role/branch module matrix and Admin catalogue verification gates.',
  },
  {
    id: 'SCR-ADMIN-CRM',
    routePattern: '/admin/crm',
    title: 'Client CRM & Consented Patient Ledger',
    shortNavLabel: 'Client CRM',
    group: 'ADMIN',
    layout: 'workspace',
    requiresAuth: true,
    allowedRoles: [UserRole.ADMIN, UserRole.SUPER_ADMIN],
    mainActions: ['Patient directory (masked)', 'Booking history', 'Net spend (INR)', 'VIP flags', 'RFC-4180 safe CSV export'],
    statesSupported: ['permission', 'loading', 'empty', 'error', 'retry', 'offline', 'success'],
    backendDependencies: ['CRM summary queries (no raw clinical notes)', 'Authorized CSV exporter'],
    contractNotes: 'Excludes clinical PHI from CRM/financial summaries; VIP discounts stay strictly non-clinical.',
  },
  {
    id: 'SCR-ADMIN-CAMPAIGNS',
    routePattern: '/admin/campaigns',
    title: 'Consented Campaigns & Recall Notices',
    shortNavLabel: 'Campaigns',
    group: 'ADMIN',
    layout: 'workspace',
    requiresAuth: true,
    allowedRoles: [UserRole.ADMIN, UserRole.SUPER_ADMIN],
    mainActions: ['Compose announcement', 'Audience consent filter', 'Opt-in/opt-out verification', 'Owner approve', 'Delivery log'],
    statesSupported: ['permission', 'loading', 'empty', 'error', 'retry', 'offline', 'success'],
    backendDependencies: ['Brevo WhatsApp/SMS/Email outbox', 'Patient consent ledger'],
    contractNotes: 'Blocks unconsented sends via evaluateMarketingAudienceConsent; Brevo unprovisioned in sandbox.',
  },
  {
    id: 'SCR-ADMIN-POS',
    routePattern: '/admin/pos',
    title: 'Front Desk Point of Sale & Refunds',
    shortNavLabel: 'Desk POS',
    group: 'ADMIN',
    layout: 'workspace',
    requiresAuth: true,
    allowedRoles: [UserRole.STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN],
    mainActions: ['Central catalogue line items', 'Split tender (Cash + PG)', 'Shift register check', 'Receipt preview', '5h/partial refund preview'],
    statesSupported: ['permission', 'loading', 'empty', 'error', 'retry', 'offline', 'success'],
    backendDependencies: ['POS register API', 'Cashfree refund API', 'Audit trail'],
    contractNotes: 'Staff cash requires authorization audit; reuses CENTRAL_CATALOGUE_ITEMS without price duplication.',
  },
  {
    id: 'SCR-ADMIN-INVOICES',
    routePattern: '/admin/invoices',
    title: 'Invoices, Tax Configuration & Credit Notes',
    shortNavLabel: 'Invoices',
    group: 'ADMIN',
    layout: 'workspace',
    requiresAuth: true,
    allowedRoles: [UserRole.STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN],
    mainActions: ['Branded PDF preview (Diagnostic vs Consultation)', 'Accountant tax block notice', 'Credit notes', 'Safe CSV export'],
    statesSupported: ['permission', 'loading', 'empty', 'error', 'retry', 'offline', 'success'],
    backendDependencies: ['Server-side escaped PDF generator', 'Accountant-approved tax master'],
    contractNotes: 'Diagnostic and consultation invoices stay strictly separate; tax fields remain unverified pending accountant sign-off.',
  },
  {
    id: 'SCR-ADMIN-STAFF',
    routePattern: '/admin/staff',
    title: 'Staff Permissions, Attendance & Lawful Targets',
    shortNavLabel: 'Staff & Presets',
    group: 'ADMIN',
    layout: 'workspace',
    requiresAuth: true,
    allowedRoles: [UserRole.ADMIN, UserRole.SUPER_ADMIN],
    mainActions: ['Role & permission presets', 'Shift attendance log', 'Lawful non-clinical targets & tips'],
    statesSupported: ['permission', 'loading', 'empty', 'error', 'retry', 'offline', 'success'],
    backendDependencies: ['RBAC permission preset table', 'Attendance ledger'],
    contractNotes: 'Targets and tips must never incentivize unnecessary clinical tests or prescriptions (POL-07).',
  },
  {
    id: 'SCR-ADMIN-REPORTS',
    routePattern: '/admin/reports',
    title: 'Reconciliation, Revenue & Operational Reports',
    shortNavLabel: 'Financial Reports',
    group: 'ADMIN',
    layout: 'workspace',
    requiresAuth: true,
    allowedRoles: [UserRole.ADMIN, UserRole.SUPER_ADMIN],
    mainActions: ['PG & legacy payment reconciliation', 'Branch revenue (paise INR)', 'Practitioner settlements', 'Operational metrics'],
    statesSupported: ['permission', 'loading', 'empty', 'error', 'retry', 'offline', 'success'],
    backendDependencies: ['Immutable payment & refund ledger', 'Settlement queries'],
    contractNotes: 'No clinical PHI in financial reports; reconciliation distinguishes PG{YYMMDD}_{12 HEX} vs LEGACY-PATHLAB refs.',
  },
  {
    id: 'SCR-ADMIN-SETTINGS',
    routePattern: '/admin/settings',
    title: 'Super Admin Settings, Policies & System Health',
    shortNavLabel: 'Super Admin Settings',
    group: 'SUPER_ADMIN',
    layout: 'workspace',
    requiresAuth: true,
    allowedRoles: [UserRole.SUPER_ADMIN, UserRole.ADMIN],
    mainActions: ['Branding tokens', 'Versioned policy rollback/publish', 'Provider circuit breakers & flags', 'Audit log & R1-R7 health'],
    statesSupported: ['permission', 'loading', 'empty', 'error', 'retry', 'offline', 'success'],
    backendDependencies: ['Versioned settings DB table', 'Health probe endpoints'],
    contractNotes: 'VersionedBranchSettings enforces optimistic locking and Super Admin/Admin authorization.',
  },
  {
    id: 'SCR-DISPLAY-QUEUE',
    routePattern: '/display/queue',
    title: 'Waiting-Room Live Queue Display',
    shortNavLabel: 'Queue Display TV',
    group: 'DISPLAY',
    layout: 'display',
    requiresAuth: false,
    allowedRoles: ALL_ROLES,
    mainActions: ['Token, room & practitioner display only', 'Optional Hindi/English speech announce', 'Zero PHI guard'],
    statesSupported: ['permission', 'loading', 'empty', 'error', 'retry', 'offline', 'success'],
    backendDependencies: ['SSE queue event stream with Last-Event-ID'],
    contractNotes: 'Strictly excludes patient names, phone numbers, diagnoses, or test details (POL-05).',
  },
  {
    id: 'SCR-SUPPORT',
    routePattern: '/support',
    title: 'Clinic Support, Inquiries & Human Handoff',
    shortNavLabel: 'Support',
    group: 'SUPPORT',
    layout: 'public',
    requiresAuth: false,
    allowedRoles: ALL_ROLES,
    mainActions: ['Submit branch inquiry', 'Feedback policy check', 'Human desk & WhatsApp handoff'],
    statesSupported: ['permission', 'loading', 'empty', 'error', 'retry', 'offline', 'success'],
    backendDependencies: ['Support ticket API', 'Brevo human handoff alert'],
    contractNotes: 'Automated voice/AI tools remain disabled behind fail-closed P2 flags; routes directly to human desk.',
  },
  {
    id: 'SCR-ARCHITECTURE',
    routePattern: '/admin/architecture',
    title: 'System Architecture, Backlog & 8-Phase Workflow',
    shortNavLabel: 'Architecture Blueprint',
    group: 'FOUNDATION',
    layout: 'workspace',
    requiresAuth: true,
    allowedRoles: [UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.STAFF, UserRole.DOCTOR],
    mainActions: ['Inspect 9-phase roadmap', 'Inspect 8-phase workflow', 'Verify target FastAPI stack'],
    statesSupported: ['permission', 'loading', 'empty', 'error', 'retry', 'offline', 'success'],
    backendDependencies: ['Static architectural blueprint & verification registry'],
    contractNotes: 'Preserves existing Phase 1-10 architectural & workflow contracts.',
  },
  {
    id: 'SCR-CONTRACT',
    routePattern: '/admin/rules',
    title: 'Business Rules, Safeguards & Blockers',
    shortNavLabel: 'Rules & Blockers',
    group: 'FOUNDATION',
    layout: 'workspace',
    requiresAuth: true,
    allowedRoles: ALL_ROLES,
    mainActions: ['Inspect POL-01..POL-08', 'Inspect R1-R7 audit matrix', 'Inspect P0-P2 backlog'],
    statesSupported: ['permission', 'loading', 'empty', 'error', 'retry', 'offline', 'success'],
    backendDependencies: ['Centralized domain policy contracts'],
    contractNotes: 'Preserves existing centralized business rule and production blocker inspector.',
  },
];

export interface RouteMatchResult {
  entry: ScreenRegistryEntry;
  params: Record<string, string>;
  matchedExact: boolean;
}

export function normalizePathname(rawPath: string): string {
  const withoutQuery = rawPath.split('?')[0].split('#')[0].trim();
  if (!withoutQuery || withoutQuery === '/') return '/';
  return withoutQuery.endsWith('/') ? withoutQuery.slice(0, -1) : withoutQuery;
}

export function matchRoutePath(rawPath: string): RouteMatchResult {
  const normalized = normalizePathname(rawPath);

  const exact = SCREEN_REGISTRY.find((entry) => !entry.routePattern.includes(':') && entry.routePattern === normalized);
  if (exact) {
    return { entry: exact, params: {}, matchedExact: true };
  }

  const bookingPrefix = '/patient/bookings/';
  if (normalized.startsWith(bookingPrefix)) {
    const idSegment = normalized.slice(bookingPrefix.length);
    if (idSegment && !idSegment.includes('/')) {
      let id: string;
      try { id = decodeURIComponent(idSegment); }
      catch { return { entry: SCREEN_REGISTRY[0], params: {}, matchedExact: false }; }
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) return { entry: SCREEN_REGISTRY[0], params: {}, matchedExact: false };
      const entry = SCREEN_REGISTRY.find((e) => e.id === 'SCR-PATIENT-BOOKING-DETAIL')!;
      return {
        entry,
        params: { id },
        matchedExact: true,
      };
    }
  }

  return {
    entry: SCREEN_REGISTRY[0],
    params: {},
    matchedExact: false,
  };
}

export function buildBookingDetailPath(bookingId: string): string {
  return `/patient/bookings/${encodeURIComponent(bookingId)}`;
}

export function canAccessRoute(
  role: UserRole,
  entry: ScreenRegistryEntry
): { allowed: boolean; reason: string } {
  if (entry.allowedRoles.includes(role)) {
    return { allowed: true, reason: 'Authorized for route boundary.' };
  }
  return {
    allowed: false,
    reason: `Protected route ${entry.routePattern} requires ${entry.allowedRoles.join(' / ')} access; active role is ${role}.`,
  };
}

const draftId = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const draft = z.object({
  mode: z.enum(['APPOINTMENT', 'DIAGNOSTIC_TEST']), branchId: z.enum(BranchId),
  itemId: draftId, practitionerId: draftId, datePrefix: z.iso.date(), slotUtcIso: z.iso.datetime(),
  familyMemberId: z.union([z.uuid(),z.string().regex(/^fam-(self|spouse|parent)$/)]), familyMemberLabel: z.string().max(100),
  rebookingConsent: z.boolean(), pendingBookingReference: z.string().max(128).nullish(),
  returnPath: z.enum(['/book','/checkout']), savedAtIso: z.iso.datetime(),
  quotedPaise: z.int().positive().optional(), reconciliationRequired: z.boolean().optional(), requestKey: draftId.optional(), holdId: draftId.optional(), paymentMode: z.enum(PaymentAllocationMode).optional(), expiresAt: z.int().positive().optional(),
}).refine(d => d.slotUtcIso.startsWith(d.datePrefix) && d.paymentMode !== PaymentAllocationMode.OFFLINE_AUTHORIZED_CASH);
export type PendingBookingIntent = z.infer<typeof draft>;

const PENDING_INTENT_STORAGE_KEY = 'precure_pending_booking_intent_v1';
let memoryPendingIntent: PendingBookingIntent | null = null;

export function savePendingBookingIntent(intent: PendingBookingIntent): void {
  memoryPendingIntent = intent;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(PENDING_INTENT_STORAGE_KEY, JSON.stringify(intent));
    }
  } catch {
    // Fallback to in-memory copy when storage is unavailable.
  }
}

export function loadPendingBookingIntent(): PendingBookingIntent | null {
  if (memoryPendingIntent) return memoryPendingIntent;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const raw = window.sessionStorage.getItem(PENDING_INTENT_STORAGE_KEY);
      if (!raw) return null;
      const parsed = draft.safeParse(JSON.parse(raw));
      if (parsed.success) {
        memoryPendingIntent = parsed.data;
        return parsed.data;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function clearPendingBookingIntent(): void {
  memoryPendingIntent = null;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(PENDING_INTENT_STORAGE_KEY);
    }
  } catch {
    // Ignore storage cleanup errors.
  }
}

// Preview roles intentionally have broader navigation than the local API.
// Server-side branch grants and resource assignments are still required.
export function connectedRouteAllowed(entry: ScreenRegistryEntry, role: UserRole) {
  if (!entry.allowedRoles.includes(role)) return false;
  if (entry.id === 'SCR-CHECKOUT' || entry.group === 'PATIENT') return role === UserRole.PATIENT;
  if (entry.id === 'SCR-DOCTOR') return role === UserRole.DOCTOR;
  if (entry.id === 'SCR-STAFF-QUEUE' || entry.layout === 'display')
    return role === UserRole.STAFF || role === UserRole.ADMIN;
  return !['/admin/settings', '/admin/architecture', '/admin/rules'].includes(entry.routePattern);
}
