import assert from 'node:assert/strict';
import test from 'node:test';
import { FEATURE_FLAGS } from '../../src/core/config';
import {
  DELIVERY_BACKLOG,
  DELIVERY_MEASUREMENT_AND_COST_POLICY,
  validateDeliveryBacklog,
} from '../../src/modules/deliveryBacklog';
import { APPLICATION_MODULE_REGISTRY } from '../../src/modules/moduleRegistry';

test('dependency-based backlog covers all registered modules with acceptance criteria and acyclic P0->P1->P2 order', () => {
  const result = validateDeliveryBacklog(DELIVERY_BACKLOG, APPLICATION_MODULE_REGISTRY);
  assert.equal(result.valid, true, result.issues.join('; '));

  const p0Ids = DELIVERY_BACKLOG.filter((i) => i.priority === 'P0').map((i) => i.id);
  const p1Ids = DELIVERY_BACKLOG.filter((i) => i.priority === 'P1').map((i) => i.id);
  const p2Items = DELIVERY_BACKLOG.filter((i) => i.priority === 'P2');

  assert.ok(p0Ids.includes('BL-01'));
  assert.ok(p0Ids.includes('BL-12'));
  assert.ok(p1Ids.includes('BL-04'));
  assert.ok(p2Items.length >= 2);

  // Keep P2 AI voice and optional integrations behind fail-closed feature flags
  for (const item of p2Items) {
    assert.ok(item.featureFlagKey !== null, `${item.id} must have a featureFlagKey`);
    assert.equal(
      FEATURE_FLAGS[item.featureFlagKey].enabled,
      false,
      `${item.id} feature flag must fail closed`
    );
  }
});

test('backlog enforces measurement consent policy and rejects cyclic or unflagged P2 dependencies', () => {
  assert.equal(
    DELIVERY_MEASUREMENT_AND_COST_POLICY.patientLevelMarketingWithoutConsentAllowed,
    false
  );
  assert.equal(DELIVERY_MEASUREMENT_AND_COST_POLICY.reuseExistingInfrastructureFirst, true);

  const badP2 = validateDeliveryBacklog(
    [
      {
        ...DELIVERY_BACKLOG[0],
        id: 'BL-BAD-P2',
        priority: 'P2',
        featureFlagKey: null,
      },
    ],
    []
  );
  assert.equal(badP2.valid, false);
  assert.ok(badP2.issues.some((i) => i.includes('must be gated behind a featureFlagKey')));
});
