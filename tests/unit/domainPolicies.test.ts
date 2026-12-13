import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computePercentagePaise,
  computeSlotCapacity,
  formatInrFromPaise,
  generateCashfreeReference,
  isCashfreeStandardReference,
  isValidOrLegacyPaymentReference,
  toKolkataBusinessDate,
} from '../../src/modules/sharedPolicies';

test('integer paise INR formatting and 30% advance calculation', () => {
  assert.equal(formatInrFromPaise(120_000), '₹1,200');
  assert.equal(formatInrFromPaise(120_050), '₹1,200.50');
  assert.equal(computePercentagePaise(120_000, 30), 36_000);
  assert.equal(computePercentagePaise(120_000, 100), 120_000);
});

test('UTC timestamp converts accurately to Asia/Kolkata business date across midnight boundary', () => {
  // 2026-12-12T19:00:00Z is 2026-12-13 00:30 IST
  assert.equal(toKolkataBusinessDate('2026-12-12T19:00:00.000Z'), '2026-12-13');
  // 2026-12-12T04:30:00Z is 2026-12-12 10:00 IST
  assert.equal(toKolkataBusinessDate('2026-12-12T04:30:00.000Z'), '2026-12-12');
});

test('slot capacity computes floor(30 / averageMinutes) and flags multi-window visits', () => {
  assert.equal(computeSlotCapacity(15).capacityPerWindow, 2);
  assert.equal(computeSlotCapacity(15).requiresExplicitMultiWindow, false);
  assert.equal(computeSlotCapacity(45).requiresExplicitMultiWindow, true);
});

test('Cashfree PG{YYMMDD}_{12 HEX} generator and legacy reference compatibility', () => {
  const ref = generateCashfreeReference(new Date('2026-12-12T04:30:00.000Z'));
  assert.equal(isCashfreeStandardReference(ref), true);
  assert.match(ref, /^PG261212_[0-9A-F]{12}$/);
  assert.equal(isValidOrLegacyPaymentReference('LEGACY-PATHLAB-9042'), true);
});
