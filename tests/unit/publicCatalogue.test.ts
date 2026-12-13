import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BranchId } from '../../src/types/domain';
import { parseOfferings, parseWindows } from '../../src/modules/publicCatalogue';
import {
  canActivateCatalogueItemForProduction,
  CENTRAL_CATALOGUE_ITEMS,
} from '../../src/modules/centralCatalogue';

const site = BranchId.JHOTWARA;
const item = {
  branch_id: site,
  service_code: 'CLINIC-1',
  title: 'Consultation',
  stream: 'CLINICAL_CONSULT',
  price_paise: 10021,
  is_package: false,
  is_outsourced: false,
  consultation: true,
  glucose_protocol: 'NOT_APPLICABLE',
};

test('public feed rejects duplicate, malformed, cross-branch and unexpected data', () => {
  assert.deepEqual(parseOfferings([item], site), [item]);
  assert.throws(() => parseOfferings([item], BranchId.VAISHALI_NAGAR));
  assert.throws(() => parseOfferings([item, item], site));
  for (const invalid of [
    { price_paise: 0 },
    { price_paise: 1.5 },
    { price_paise: null },
    { title: ' ' },
    { is_outsourced: true },
    { stream: 'DIAGNOSTIC_LAB' },
    { internal: true },
  ]) {
    assert.throws(() => parseOfferings([{ ...item, ...invalid }], site));
  }
  assert.equal(
    parseOfferings([{ ...item, consultation: false, price_paise: null }], site)[0].price_paise,
    null,
  );
});

test('availability must match branch and service, future 30-minute window and capacity', () => {
  const start = Date.now() + 86400000;
  const slot = {
    branch_id: site,
    service_code: item.service_code,
    slot_id: crypto.randomUUID(),
    resource_code: 'RES',
    remaining_capacity: 1,
    version: 1,
    start_at: new Date(start).toISOString(),
    end_at: new Date(start + 1800000).toISOString(),
  };
  const check = (patch: object) => parseWindows([{ ...slot, ...patch }], site, item.service_code);
  assert.deepEqual(check({}), [slot]);
  assert.deepEqual(check({ start_at: '2020-01-01T10:00:00Z', end_at: '2020-01-01T10:30:00Z' }), []);
  for (const patch of [
    { branch_id: BranchId.VAISHALI_NAGAR },
    { service_code: 'OTHER' },
    { remaining_capacity: 0 },
    { end_at: slot.start_at },
  ])
    assert.throws(() => check(patch));
});

test('preview governance denies pending status and invalid prices even when flags are toggled', () => {
  const draft = { ...CENTRAL_CATALOGUE_ITEMS[0], availabilityConfirmed: true, priceConfirmed: true };
  assert.equal(canActivateCatalogueItemForProduction(draft).eligible, false);
  for (const pricePaise of [-1, 0, 0.5, Number.MAX_SAFE_INTEGER + 1])
    assert.equal(
      canActivateCatalogueItemForProduction({
        ...draft,
        pricePaise,
        availabilityStatus: 'CONFIRMED_AVAILABLE',
      }).eligible,
      false,
    );
});
