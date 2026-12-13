import assert from 'node:assert/strict';
import test from 'node:test';
import { sanitizePublicQueueEntry } from '../../src/modules/policyEngine';
import {
  buildBookingDetailPath,
  canAccessRoute,
  clearPendingBookingIntent,
  loadPendingBookingIntent,
  matchRoutePath,
  savePendingBookingIntent,
  SCREEN_REGISTRY,
} from '../../src/modules/screenRegistry';
import { BranchId, UserRole } from '../../src/types/domain';

test('screen registry covers all 24 specified routes plus foundation views with non-empty actions and states', () => {
  const requiredRoutes = [
    '/',
    '/services',
    '/packages',
    '/branches',
    '/book',
    '/login',
    '/checkout',
    '/patient',
    '/patient/bookings/:id',
    '/patient/reports',
    '/staff/bookings',
    '/staff/queue',
    '/doctor',
    '/lab',
    '/admin',
    '/admin/crm',
    '/admin/campaigns',
    '/admin/pos',
    '/admin/invoices',
    '/admin/staff',
    '/admin/reports',
    '/admin/settings',
    '/display/queue',
    '/support',
  ];

  for (const routePattern of requiredRoutes) {
    const entry = SCREEN_REGISTRY.find((s) => s.routePattern === routePattern);
    assert.ok(entry, `Missing screen registry route: ${routePattern}`);
    assert.ok(entry.mainActions.length >= 2, `Missing actions on ${routePattern}`);
    for (const reqState of [
      'permission',
      'loading',
      'empty',
      'error',
      'retry',
      'offline',
      'success',
    ] as const) {
      assert.ok(
        entry.statesSupported.includes(reqState),
        `${routePattern} missing required state ${reqState}`
      );
    }
  }
});

test('route matcher resolves static routes, parameterized /patient/bookings/:id, and unknown fallback cleanly', () => {
  assert.equal(matchRoutePath('/services').entry.id, 'SCR-SERVICES');
  assert.equal(matchRoutePath('/admin/settings/').entry.id, 'SCR-ADMIN-SETTINGS');

  const bookingPath = buildBookingDetailPath('APT-SYN-01');
  const bookingMatch = matchRoutePath(bookingPath);
  assert.equal(bookingMatch.matchedExact, true);
  assert.equal(bookingMatch.entry.id, 'SCR-PATIENT-BOOKING-DETAIL');
  assert.equal(bookingMatch.params.id, 'APT-SYN-01');

  const unknown = matchRoutePath('/non-existent-path');
  assert.equal(unknown.matchedExact, false);
  assert.equal(unknown.entry.id, 'SCR-HOME');
});

test('protected route boundaries enforce strict RBAC across patient, staff, doctor, lab, admin, and super admin routes', () => {
  const staffQueue = matchRoutePath('/staff/queue').entry;
  assert.equal(canAccessRoute(UserRole.PATIENT, staffQueue).allowed, false);
  assert.equal(canAccessRoute(UserRole.STAFF, staffQueue).allowed, true);

  const doctorRoute = matchRoutePath('/doctor').entry;
  assert.equal(canAccessRoute(UserRole.STAFF, doctorRoute).allowed, false);
  assert.equal(canAccessRoute(UserRole.DOCTOR, doctorRoute).allowed, true);

  const adminCrm = matchRoutePath('/admin/crm').entry;
  assert.equal(canAccessRoute(UserRole.STAFF, adminCrm).allowed, false);
  assert.equal(canAccessRoute(UserRole.DOCTOR, adminCrm).allowed, false);
  assert.equal(canAccessRoute(UserRole.ADMIN, adminCrm).allowed, true);
  assert.equal(canAccessRoute(UserRole.SUPER_ADMIN, adminCrm).allowed, true);

  const adminSettings = matchRoutePath('/admin/settings').entry;
  assert.equal(canAccessRoute(UserRole.PATIENT, adminSettings).allowed, false);
  assert.equal(canAccessRoute(UserRole.SUPER_ADMIN, adminSettings).allowed, true);
});

test('pending booking intent persists across /login redirect and clears cleanly, and queue display strips PHI', () => {
  clearPendingBookingIntent();
  assert.equal(loadPendingBookingIntent(), null);

  savePendingBookingIntent({
    mode: 'DIAGNOSTIC_TEST',
    branchId: BranchId.VAISHALI_NAGAR,
    itemId: 'PKG-WELLNESS',
    practitionerId: 'res-syn-04',
    datePrefix: '2026-12-13',
    slotUtcIso: '2026-12-13T04:00:00.000Z',
    familyMemberId: 'fam-self',
    familyMemberLabel: 'Self',
    rebookingConsent: false,
    returnPath: '/checkout',
    savedAtIso: '2026-12-12T10:00:00.000Z',
  });

  const restored = loadPendingBookingIntent();
  assert.equal(restored?.itemId, 'PKG-WELLNESS');
  assert.equal(restored?.practitionerId, 'res-syn-04');
  assert.equal(restored?.datePrefix, '2026-12-13');
  assert.equal(restored?.returnPath, '/checkout');
  clearPendingBookingIntent();

  const publicDisplay = sanitizePublicQueueEntry({
    token: 'T-02',
    statusLabel: 'NOW CALLING',
    patientsAhead: 1,
    patientName: 'Aarav Sharma',
    clinicalNotes: 'Hypothyroid follow-up',
    diagnosis: 'E03',
  }) as unknown as Record<string, unknown>;

  assert.equal(publicDisplay.token, 'T-02');
  assert.equal('patientName' in publicDisplay, false);
  assert.equal('clinicalNotes' in publicDisplay, false);
  assert.equal('diagnosis' in publicDisplay, false);
});
