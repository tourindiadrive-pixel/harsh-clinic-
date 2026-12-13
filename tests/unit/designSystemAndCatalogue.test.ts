import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PRECURE_COLORS,
  shouldShowFloatingWhatsApp,
  verifyWcagAaContrast,
} from '../../src/core/designTokens';
import {
  canActivateCatalogueItemForProduction,
  CENTRAL_CATALOGUE_ITEMS,
  filterCentralCatalogue,
  formatCataloguePrice,
  getPublicPractitionerCards,
  updateCatalogueGovernanceConfig,
  validateContactInquiry,
} from '../../src/modules/centralCatalogue';
import { BranchId, UserRole } from '../../src/types/domain';

test('PRECURE design tokens pass WCAG AA contrast on Navy, Ivory, White, and Gold controls', () => {
  assert.equal(PRECURE_COLORS.navy, '#082447');
  assert.equal(PRECURE_COLORS.gold, '#C99A38');
  assert.equal(PRECURE_COLORS.ivory, '#F9F7F1');
  assert.equal(PRECURE_COLORS.white, '#FFFFFF');

  const navyOnIvory = verifyWcagAaContrast(PRECURE_COLORS.navy, PRECURE_COLORS.ivory);
  assert.equal(navyOnIvory.passesAa, true, `Navy on Ivory contrast was ${navyOnIvory.ratio}`);

  const whiteOnNavy = verifyWcagAaContrast(PRECURE_COLORS.white, PRECURE_COLORS.navy);
  assert.equal(whiteOnNavy.passesAa, true, `White on Navy contrast was ${whiteOnNavy.ratio}`);

  const navyOnGold = verifyWcagAaContrast(PRECURE_COLORS.navy, PRECURE_COLORS.gold);
  assert.equal(navyOnGold.passesAa, true, `Navy on Gold CTA contrast was ${navyOnGold.ratio}`);

  const goldInkOnIvory = verifyWcagAaContrast(
    PRECURE_COLORS.goldAccessibleInk,
    PRECURE_COLORS.ivory
  );
  assert.equal(
    goldInkOnIvory.passesAa,
    true,
    `Accessible gold ink on Ivory contrast was ${goldInkOnIvory.ratio}`
  );
});

test('floating WhatsApp control hides during forms, checkout/modals, mobile nav, and workspace views', () => {
  assert.equal(
    shouldShowFloatingWhatsApp({
      viewMode: 'public',
      isBookingOrCheckoutOpen: false,
      isMobileNavOpen: false,
      isContactFormActive: false,
      isAnyModalOpen: false,
    }),
    true
  );

  assert.equal(
    shouldShowFloatingWhatsApp({
      viewMode: 'workspace',
      isBookingOrCheckoutOpen: false,
      isMobileNavOpen: false,
      isContactFormActive: false,
      isAnyModalOpen: false,
    }),
    false
  );

  assert.equal(
    shouldShowFloatingWhatsApp({
      viewMode: 'public',
      isBookingOrCheckoutOpen: true,
      isMobileNavOpen: false,
      isContactFormActive: false,
      isAnyModalOpen: false,
    }),
    false
  );

  assert.equal(
    shouldShowFloatingWhatsApp({
      viewMode: 'public',
      isBookingOrCheckoutOpen: false,
      isMobileNavOpen: true,
      isContactFormActive: false,
      isAnyModalOpen: false,
    }),
    false
  );

  assert.equal(
    shouldShowFloatingWhatsApp({
      viewMode: 'public',
      isBookingOrCheckoutOpen: false,
      isMobileNavOpen: false,
      isContactFormActive: true,
      isAnyModalOpen: false,
    }),
    false
  );

  assert.equal(
    shouldShowFloatingWhatsApp({
      viewMode: 'public',
      isBookingOrCheckoutOpen: false,
      isMobileNavOpen: false,
      isContactFormActive: false,
      isAnyModalOpen: true,
    }),
    false
  );
});

test('central catalogue includes all 8 lab rates, 3 packages with complete contents, and Contact for Pricing for unspecified services', () => {
  const expectedLabRates: Record<string, number> = {
    'LAB-URINE-01': 5_900,
    'LAB-SUGAR-02': 5_900,
    'LAB-CBC-03': 19_900,
    'LAB-THYROID-04': 34_900,
    'LAB-HBA1C-05': 39_900,
    'LAB-LFT-06': 43_900,
    'LAB-KFT-07': 43_900,
    'LAB-LIPID-08': 44_900,
  };

  for (const [id, expectedPaise] of Object.entries(expectedLabRates)) {
    const item = CENTRAL_CATALOGUE_ITEMS.find((i) => i.id === id);
    assert.ok(item, `Missing flyer lab rate ${id}`);
    assert.equal(item.pricePaise, expectedPaise);
    assert.equal(item.taxConfigurationVerified, false);
  }

  const wellness = CENTRAL_CATALOGUE_ITEMS.find((i) => i.id === 'PKG-WELLNESS');
  const comp = CENTRAL_CATALOGUE_ITEMS.find((i) => i.id === 'PKG-COMP-WELLNESS');
  const fullBody = CENTRAL_CATALOGUE_ITEMS.find((i) => i.id === 'PKG-FULL-BODY');

  assert.equal(wellness?.pricePaise, 139_900);
  assert.equal(wellness?.packageDetails?.contents.length, 7);
  assert.equal(comp?.pricePaise, 169_900);
  assert.equal(comp?.packageDetails?.contents.length, 9);
  assert.equal(fullBody?.pricePaise, 249_900);
  assert.equal(fullBody?.packageDetails?.contents.length, 13);
  assert.ok(fullBody?.packageDetails?.contents.includes('Vitamin D3 25-hydroxy'));
  assert.ok(fullBody?.packageDetails?.contents.includes('Transferrin saturation'));

  const contactForPricingIds = [
    'PKG-DIABETES',
    'PKG-MALE',
    'PKG-FEMALE',
    'PKG-SENIOR',
    'SRV-DIET-01',
    'SRV-DIAB-THY-02',
    'SRV-LIFE-03',
    'SRV-WEIGHT-04',
    'SRV-SPORTS-05',
    'SRV-SKIN-06',
    'SRV-HAIR-07',
    'OUT-XRAY-01',
    'OUT-USG-02',
    'LAB-PFT-10',
  ];

  for (const id of contactForPricingIds) {
    const item = CENTRAL_CATALOGUE_ITEMS.find((i) => i.id === id);
    assert.ok(item, `Missing central catalogue item ${id}`);
    assert.equal(item.pricePaise, null);
    assert.equal(formatCataloguePrice(item.pricePaise), 'Contact for Pricing');
  }

  const xray = CENTRAL_CATALOGUE_ITEMS.find((i) => i.id === 'OUT-XRAY-01');
  const usg = CENTRAL_CATALOGUE_ITEMS.find((i) => i.id === 'OUT-USG-02');
  const pft = CENTRAL_CATALOGUE_ITEMS.find((i) => i.id === 'LAB-PFT-10');
  assert.equal(xray?.isOutsourced, true);
  assert.equal(usg?.isOutsourced, true);
  assert.equal(pft?.availabilityStatus, 'UNVERIFIED_AVAILABILITY');
});

test('central catalogue filtering, RBAC governance, and publication readiness block unverified rates and fasting/RBS ambiguity', () => {
  const vitaminMatches = filterCentralCatalogue({
    branchScope: BranchId.JHOTWARA,
    category: 'DIAGNOSTIC_PACKAGES',
    searchQuery: 'Vitamin D3',
  });
  assert.deepEqual(
    vitaminMatches.map((m) => m.id),
    ['PKG-FULL-BODY']
  );

  const jhotwaraOutsourced = filterCentralCatalogue({
    branchScope: BranchId.JHOTWARA,
    category: 'OUTSOURCED_DIAGNOSTICS',
  });
  assert.equal(jhotwaraOutsourced.length, 0);

  const vaishaliOutsourced = filterCentralCatalogue({
    branchScope: BranchId.VAISHALI_NAGAR,
    category: 'OUTSOURCED_DIAGNOSTICS',
  });
  assert.equal(vaishaliOutsourced.length, 2);

  // Unverified PFT cannot publish
  const pft = CENTRAL_CATALOGUE_ITEMS.find((i) => i.id === 'LAB-PFT-10')!;
  assert.equal(canActivateCatalogueItemForProduction(pft).eligible, false);

  // Staff cannot mutate catalogue governance
  const deniedStaff = updateCatalogueGovernanceConfig({
    current: CENTRAL_CATALOGUE_ITEMS,
    actorRole: UserRole.STAFF,
    itemId: 'PKG-WELLNESS',
    patch: { priceConfirmed: true },
  });
  assert.equal(deniedStaff.ok, false);
  if (!deniedStaff.ok) {
    assert.equal(deniedStaff.code, 'UNAUTHORIZED_CATALOGUE_MUTATION');
  }

  // Admin cannot publish Wellness until priceConfirmed, availabilityConfirmed, AND fastingVsRbsClarified are true
  const blockedPublish = updateCatalogueGovernanceConfig({
    current: CENTRAL_CATALOGUE_ITEMS,
    actorRole: UserRole.ADMIN,
    itemId: 'PKG-WELLNESS',
    patch: {
      priceConfirmed: true,
      availabilityConfirmed: true,
      publishedToLiveProd: true,
    },
  });
  assert.equal(blockedPublish.ok, false);
  if (!blockedPublish.ok) {
    assert.equal(blockedPublish.code, 'PUBLICATION_GATE_BLOCKED');
  }

  const allowedPublish = updateCatalogueGovernanceConfig({
    current: CENTRAL_CATALOGUE_ITEMS,
    actorRole: UserRole.SUPER_ADMIN,
    itemId: 'PKG-WELLNESS',
    patch: {
      priceConfirmed: true,
      availabilityConfirmed: true,
      availabilityStatus: 'CONFIRMED_AVAILABLE',
      fastingVsRbsClarified: true,
      publishedToLiveProd: true,
    },
  });
  assert.equal(allowedPublish.ok, true);
});

test('public practitioner placeholders keep credentials unverified and contact inquiry requires consent', () => {
  const practitioners = getPublicPractitionerCards();
  assert.ok(practitioners.length >= 3);
  for (const doc of practitioners) {
    assert.equal(doc.credentialsVerified, false);
    assert.equal(doc.isSyntheticSlot, true);
  }

  const missingConsent = validateContactInquiry({
    fullName: 'Aarav Sharma',
    phone: '9876543210',
    branchId: BranchId.JHOTWARA,
    preferredTopic: 'APPOINTMENT',
    message: 'Need morning dietitian slot details.',
    consentToContact: false,
  });
  assert.equal(missingConsent.valid, false);

  const valid = validateContactInquiry({
    fullName: 'Aarav Sharma',
    phone: '9876543210',
    branchId: BranchId.JHOTWARA,
    preferredTopic: 'APPOINTMENT',
    message: 'Need morning dietitian slot details.',
    consentToContact: true,
  });
  assert.equal(valid.valid, true);
});
