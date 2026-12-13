import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  IMPLEMENTATION_ROADMAP_PHASES,
  updateVersionedBranchSettings,
  validateImplementationRoadmap,
  validateLegacyIdentityMapping,
  VersionedBranchSettings,
} from '../../src/modules/implementationRoadmap';
import { BranchId, UserRole } from '../../src/types/domain';

test('9-phase implementation roadmap validates cleanly and all mapped prototype files exist on disk', () => {
  const check = validateImplementationRoadmap(IMPLEMENTATION_ROADMAP_PHASES);
  assert.equal(check.valid, true, check.issues.join('; '));
  assert.equal(IMPLEMENTATION_ROADMAP_PHASES.length, 9);

  for (const phase of IMPLEMENTATION_ROADMAP_PHASES) {
    assert.equal(phase.realBackendState, 'NOT_STARTED_MISSING_TARGET_REPO');
    for (const relPath of phase.existingPrototypeFiles) {
      const absPath = path.resolve(process.cwd(), relPath);
      assert.equal(
        fs.existsSync(absPath),
        true,
        `${phase.id} references missing prototype file: ${relPath}`
      );
    }
  }
});

test('Phase 2 foundation: versioned settings enforce admin authorization and optimistic locking', () => {
  const current: VersionedBranchSettings = {
    orgId: 'org-precure-healthcare',
    branchId: BranchId.JHOTWARA,
    version: 3,
    reminderLeadMinutes: 60,
    liveQueueUpdateMinutes: 30,
    delayAlertThresholdMinutes: 15,
    ownerApprovalRecorded: false,
    updatedAtUtc: '2026-12-12T04:00:00.000Z',
  };

  const deniedStaff = updateVersionedBranchSettings({
    current,
    actorRole: UserRole.STAFF,
    expectedVersion: 3,
    patch: { delayAlertThresholdMinutes: 20 },
    nowUtc: '2026-12-12T05:00:00.000Z',
  });
  assert.equal(deniedStaff.ok, false);
  if (!deniedStaff.ok) {
    assert.equal(deniedStaff.code, 'UNAUTHORIZED_SETTINGS_MUTATION');
  }

  const staleVersion = updateVersionedBranchSettings({
    current,
    actorRole: UserRole.ADMIN,
    expectedVersion: 2,
    patch: { delayAlertThresholdMinutes: 20 },
    nowUtc: '2026-12-12T05:00:00.000Z',
  });
  assert.equal(staleVersion.ok, false);
  if (!staleVersion.ok) {
    assert.equal(staleVersion.code, 'SETTINGS_VERSION_CONFLICT');
  }

  const updated = updateVersionedBranchSettings({
    current,
    actorRole: UserRole.SUPER_ADMIN,
    expectedVersion: 3,
    patch: { ownerApprovalRecorded: true },
    nowUtc: '2026-12-12T05:00:00.000Z',
  });
  assert.equal(updated.ok, true);
  if (updated.ok) {
    assert.equal(updated.next.version, 4);
    assert.equal(updated.next.ownerApprovalRecorded, true);
  }
});

test('Phase 2 foundation: legacy identity mappings preserve PATHLAB IDs alongside PG references', () => {
  const validPgAndLegacy = validateLegacyIdentityMapping({
    entityType: 'PAYMENT',
    targetUuid: '550e8400-e29b-41d4-a716-446655440000',
    legacyPathlabId: 'PATHLAB-INV-9042',
    paymentReference: 'PG261212_A1B2C3D4E5F6',
  });
  assert.equal(validPgAndLegacy.valid, true);
  assert.equal(validPgAndLegacy.preservesLegacyId, true);

  const validLegacy = validateLegacyIdentityMapping({
    entityType: 'PAYMENT',
    targetUuid: '550e8400-e29b-41d4-a716-446655440001',
    legacyPathlabId: 'PATHLAB-INV-7719',
    paymentReference: 'LEGACY-PATHLAB-7719',
  });
  assert.equal(validLegacy.valid, true);
  assert.equal(validLegacy.preservesLegacyId, true);

  const invalidRef = validateLegacyIdentityMapping({
    entityType: 'PAYMENT',
    targetUuid: '550e8400-e29b-41d4-a716-446655440000',
    legacyPathlabId: null,
    paymentReference: 'xx',
  });
  assert.equal(invalidRef.valid, false);
});
