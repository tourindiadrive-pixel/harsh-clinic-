import {
  BRANCH_DEFINITIONS,
  ORGANIZATION_PROFILE,
  SYNTHETIC_RESOURCES,
} from './moduleRegistry';
import { formatInrFromPaise, indianMobile, PaiseAmount } from './sharedPolicies';
import {
  BranchId,
  PractitionerOrResource,
  ResourceCategory,
  UserRole,
} from '../types/domain';

export type CentralCatalogueCategory =
  | 'LAB_TESTS'
  | 'DIAGNOSTIC_PACKAGES'
  | 'DIET_AND_NUTRITION'
  | 'WEIGHT_AND_SPORTS'
  | 'SKIN_AND_HAIR'
  | 'OUTSOURCED_DIAGNOSTICS';

export type CatalogueInvoiceStream = 'CLINICAL_CONSULTATION' | 'DIAGNOSTIC_LAB';

export type CatalogueAvailabilityStatus =
  | 'PENDING_CONFIRMATION'
  | 'UNVERIFIED_AVAILABILITY'
  | 'CONFIRMED_AVAILABLE';

export interface CentralCatalogueItem {
  id: string;
  title: string;
  category: CentralCatalogueCategory;
  stream: CatalogueInvoiceStream;
  branches: readonly BranchId[];
  slotMinutes: 30;
  /** Integer paise when explicitly listed on verified flyer; null renders "Contact for Pricing". */
  pricePaise: PaiseAmount | null;
  priceSourceNote: string;
  isOutsourced: boolean;
  availabilityStatus: CatalogueAvailabilityStatus;
  priceConfirmed: boolean;
  availabilityConfirmed: boolean;
  requiresFastingVsRbsClarification: boolean;
  fastingVsRbsClarified: boolean;
  clarificationNote?: string;
  summary: string;
  packageDetails?: {
    targetAudience: string;
    fastingNote: string;
    turnaroundNote: string;
    contents: readonly string[];
  };
  taxConfigurationVerified: false;
  publishedToLiveProd: boolean;
}

export interface CatalogueCategoryMeta {
  id: 'ALL' | CentralCatalogueCategory;
  label: string;
  shortLabel: string;
}

export const CATALOGUE_CATEGORIES: readonly CatalogueCategoryMeta[] = [
  { id: 'ALL', label: 'All Services & Packages', shortLabel: 'All' },
  { id: 'LAB_TESTS', label: 'Laboratory Tests (8+)', shortLabel: 'Lab Tests' },
  { id: 'DIAGNOSTIC_PACKAGES', label: 'Diagnostic & Health Packages', shortLabel: 'Packages' },
  { id: 'DIET_AND_NUTRITION', label: 'Diet & Nutrition', shortLabel: 'Diet & Nutrition' },
  { id: 'WEIGHT_AND_SPORTS', label: 'Weight & Sports Nutrition', shortLabel: 'Weight & Sports' },
  { id: 'SKIN_AND_HAIR', label: 'Skin Care & Hair Fall', shortLabel: 'Skin & Hair' },
  { id: 'OUTSOURCED_DIAGNOSTICS', label: 'Outsourced Diagnostics', shortLabel: 'Outsourced' },
];

export const CENTRAL_CATALOGUE_ITEMS: readonly CentralCatalogueItem[] = [
  // ---------------------------------------------------------------------------
  // 1. All 8 Flyer Laboratory Test Rates (INR, confirm before publishing)
  // ---------------------------------------------------------------------------
  {
    id: 'LAB-URINE-01',
    title: 'Urine Routine & Microscopy',
    category: 'LAB_TESTS',
    stream: 'DIAGNOSTIC_LAB',
    branches: [BranchId.VAISHALI_NAGAR],
    slotMinutes: 30,
    pricePaise: 5_900,
    priceSourceNote: 'Rate flyer transcription (INR 59 · confirm before publishing)',
    isOutsourced: false,
    availabilityStatus: 'PENDING_CONFIRMATION',
    priceConfirmed: false,
    availabilityConfirmed: false,
    requiresFastingVsRbsClarification: false,
    fastingVsRbsClarified: true,
    summary:
      'Routine urinalysis and microscopic examination processed through unified PATHLAB laboratory workflow.',
    taxConfigurationVerified: false,
    publishedToLiveProd: false,
  },
  {
    id: 'LAB-SUGAR-02',
    title: 'Blood Sugar (Fasting / RBS)',
    category: 'LAB_TESTS',
    stream: 'DIAGNOSTIC_LAB',
    branches: [BranchId.VAISHALI_NAGAR],
    slotMinutes: 30,
    pricePaise: 5_900,
    priceSourceNote: 'Rate flyer transcription (INR 59 · clarify fasting vs RBS before activation)',
    isOutsourced: false,
    availabilityStatus: 'PENDING_CONFIRMATION',
    priceConfirmed: false,
    availabilityConfirmed: false,
    requiresFastingVsRbsClarification: true,
    fastingVsRbsClarified: false,
    clarificationNote:
      'Clarify whether Fasting Blood Glucose or Random Blood Sugar (RBS) protocol applies before live activation.',
    summary:
      'Blood glucose estimation; specimen timing (fasting vs random blood sugar) pending owner clarification before catalogue activation.',
    taxConfigurationVerified: false,
    publishedToLiveProd: false,
  },
  {
    id: 'LAB-CBC-03',
    title: 'CBC (Complete Blood Count)',
    category: 'LAB_TESTS',
    stream: 'DIAGNOSTIC_LAB',
    branches: [BranchId.VAISHALI_NAGAR],
    slotMinutes: 30,
    pricePaise: 19_900,
    priceSourceNote: 'Rate flyer transcription (INR 199 · confirm before publishing)',
    isOutsourced: false,
    availabilityStatus: 'PENDING_CONFIRMATION',
    priceConfirmed: false,
    availabilityConfirmed: false,
    requiresFastingVsRbsClarification: false,
    fastingVsRbsClarified: true,
    summary:
      'Complete blood count hematology order with barcode sample tracking and private authenticated report release.',
    taxConfigurationVerified: false,
    publishedToLiveProd: false,
  },
  {
    id: 'LAB-THYROID-04',
    title: 'Thyroid Profile (T3 / T4 / TSH)',
    category: 'LAB_TESTS',
    stream: 'DIAGNOSTIC_LAB',
    branches: [BranchId.VAISHALI_NAGAR],
    slotMinutes: 30,
    pricePaise: 34_900,
    priceSourceNote: 'Rate flyer transcription (INR 349 · confirm before publishing)',
    isOutsourced: false,
    availabilityStatus: 'PENDING_CONFIRMATION',
    priceConfirmed: false,
    availabilityConfirmed: false,
    requiresFastingVsRbsClarification: false,
    fastingVsRbsClarified: true,
    summary:
      'Thyroid hormone panel covering T3, T4, and TSH under separate diagnostic laboratory invoicing.',
    taxConfigurationVerified: false,
    publishedToLiveProd: false,
  },
  {
    id: 'LAB-HBA1C-05',
    title: 'HbA1c (Glycated Hemoglobin)',
    category: 'LAB_TESTS',
    stream: 'DIAGNOSTIC_LAB',
    branches: [BranchId.VAISHALI_NAGAR],
    slotMinutes: 30,
    pricePaise: 39_900,
    priceSourceNote: 'Rate flyer transcription (INR 399 · confirm before publishing)',
    isOutsourced: false,
    availabilityStatus: 'PENDING_CONFIRMATION',
    priceConfirmed: false,
    availabilityConfirmed: false,
    requiresFastingVsRbsClarification: false,
    fastingVsRbsClarified: true,
    summary:
      'Three-month average blood glucose marker processed via the unified PATHLAB diagnostic workflow.',
    taxConfigurationVerified: false,
    publishedToLiveProd: false,
  },
  {
    id: 'LAB-LFT-06',
    title: 'Liver Function Test (LFT)',
    category: 'LAB_TESTS',
    stream: 'DIAGNOSTIC_LAB',
    branches: [BranchId.VAISHALI_NAGAR],
    slotMinutes: 30,
    pricePaise: 43_900,
    priceSourceNote: 'Rate flyer transcription (INR 439 · confirm before publishing)',
    isOutsourced: false,
    availabilityStatus: 'PENDING_CONFIRMATION',
    priceConfirmed: false,
    availabilityConfirmed: false,
    requiresFastingVsRbsClarification: false,
    fastingVsRbsClarified: true,
    summary:
      'Hepatic enzyme and bilirubin laboratory test with verified sign-off prior to private PDF report release.',
    taxConfigurationVerified: false,
    publishedToLiveProd: false,
  },
  {
    id: 'LAB-KFT-07',
    title: 'Kidney Function Test (KFT)',
    category: 'LAB_TESTS',
    stream: 'DIAGNOSTIC_LAB',
    branches: [BranchId.VAISHALI_NAGAR],
    slotMinutes: 30,
    pricePaise: 43_900,
    priceSourceNote: 'Rate flyer transcription (INR 439 · confirm before publishing)',
    isOutsourced: false,
    availabilityStatus: 'PENDING_CONFIRMATION',
    priceConfirmed: false,
    availabilityConfirmed: false,
    requiresFastingVsRbsClarification: false,
    fastingVsRbsClarified: true,
    summary:
      'Renal panel laboratory order with sample barcode tracking and separate diagnostic invoicing.',
    taxConfigurationVerified: false,
    publishedToLiveProd: false,
  },
  {
    id: 'LAB-LIPID-08',
    title: 'Lipid Profile Basic',
    category: 'LAB_TESTS',
    stream: 'DIAGNOSTIC_LAB',
    branches: [BranchId.VAISHALI_NAGAR],
    slotMinutes: 30,
    pricePaise: 44_900,
    priceSourceNote: 'Rate flyer transcription (INR 449 · confirm before publishing)',
    isOutsourced: false,
    availabilityStatus: 'PENDING_CONFIRMATION',
    priceConfirmed: false,
    availabilityConfirmed: false,
    requiresFastingVsRbsClarification: false,
    fastingVsRbsClarified: true,
    summary:
      'Core cholesterol and triglyceride lipid screening panel; overnight fasting instructions confirmed at booking.',
    taxConfigurationVerified: false,
    publishedToLiveProd: false,
  },
  {
    id: 'LAB-PATH-09',
    title: 'Blood Tests & Custom Pathology Panels',
    category: 'LAB_TESTS',
    stream: 'DIAGNOSTIC_LAB',
    branches: [BranchId.VAISHALI_NAGAR],
    slotMinutes: 30,
    pricePaise: null,
    priceSourceNote: 'Individual test rates depend on clinician order — Contact for Pricing',
    isOutsourced: false,
    availabilityStatus: 'PENDING_CONFIRMATION',
    priceConfirmed: false,
    availabilityConfirmed: false,
    requiresFastingVsRbsClarification: false,
    fastingVsRbsClarified: true,
    summary:
      'Additional blood tests and pathology investigations routed through the existing PATHLAB test master.',
    taxConfigurationVerified: false,
    publishedToLiveProd: false,
  },
  {
    id: 'LAB-PFT-10',
    title: 'Pulmonary Function Test (PFT)',
    category: 'LAB_TESTS',
    stream: 'DIAGNOSTIC_LAB',
    branches: [BranchId.VAISHALI_NAGAR],
    slotMinutes: 30,
    pricePaise: null,
    priceSourceNote: 'Advertised on color flyer; price & availability unverified — Contact for Pricing',
    isOutsourced: false,
    availabilityStatus: 'UNVERIFIED_AVAILABILITY',
    priceConfirmed: false,
    availabilityConfirmed: false,
    requiresFastingVsRbsClarification: false,
    fastingVsRbsClarified: true,
    clarificationNote: 'PFT equipment availability and branch schedule unverified; keep blocked from live booking until confirmed.',
    summary:
      'Lung spirometry test listed on clinic color flyer; availability and fee require branch confirmation before activation.',
    taxConfigurationVerified: false,
    publishedToLiveProd: false,
  },

  // ---------------------------------------------------------------------------
  // 2. Diagnostic Packages (Wellness 1,399 · Comprehensive 1,699 · Full Body 2,499)
  //    + Unspecified-Price Health Checkups (Diabetes, Male, Female, Senior Citizen)
  // ---------------------------------------------------------------------------
  {
    id: 'PKG-WELLNESS',
    title: 'Wellness Package',
    category: 'DIAGNOSTIC_PACKAGES',
    stream: 'DIAGNOSTIC_LAB',
    branches: [BranchId.VAISHALI_NAGAR, BranchId.JHOTWARA],
    slotMinutes: 30,
    pricePaise: 139_900,
    priceSourceNote: 'Flyer package transcription (INR 1,399 · clarify fasting vs RBS before publishing)',
    isOutsourced: false,
    availabilityStatus: 'PENDING_CONFIRMATION',
    priceConfirmed: false,
    availabilityConfirmed: false,
    requiresFastingVsRbsClarification: true,
    fastingVsRbsClarified: false,
    clarificationNote:
      'Flyer specifies Blood glucose fasting alongside RBS note; clarify fasting vs random glucose requirement before activation.',
    summary:
      'Foundational preventive blood screen covering blood glucose, CBC, LFT extended, calcium serum, KFT basic, lipid basic, and thyroid T3/T4/TSH.',
    packageDetails: {
      targetAudience: 'Routine preventive baseline screen',
      fastingNote: '8–10 hour fasting recommended pending fasting vs RBS protocol confirmation',
      turnaroundNote: 'Turnaround window confirmed at lab order registration (PATHLAB workflow)',
      contents: [
        'Blood glucose fasting (flyer also mentions RBS — clarification pending)',
        'CBC (Complete Blood Count)',
        'LFT extended (Liver Function Test)',
        'Calcium serum',
        'KFT basic (Kidney Function Test)',
        'Lipid basic',
        'Thyroid T3/T4/TSH',
      ],
    },
    taxConfigurationVerified: false,
    publishedToLiveProd: false,
  },
  {
    id: 'PKG-COMP-WELLNESS',
    title: 'Comprehensive Wellness Package',
    category: 'DIAGNOSTIC_PACKAGES',
    stream: 'DIAGNOSTIC_LAB',
    branches: [BranchId.VAISHALI_NAGAR, BranchId.JHOTWARA],
    slotMinutes: 30,
    pricePaise: 169_900,
    priceSourceNote: 'Flyer package transcription (INR 1,699 · confirm before publishing)',
    isOutsourced: false,
    availabilityStatus: 'PENDING_CONFIRMATION',
    priceConfirmed: false,
    availabilityConfirmed: false,
    requiresFastingVsRbsClarification: false,
    fastingVsRbsClarified: true,
    summary:
      'Expanded preventive check adding HbA1c and urine routine to core metabolic, hepatic, renal, lipid, calcium, and thyroid panels.',
    packageDetails: {
      targetAudience: 'Annual glycemic, renal, hepatic & thyroid assessment',
      fastingNote: '8–10 hour overnight fasting required for fasting glucose & lipid basic',
      turnaroundNote: 'Private authenticated PDF report issued after pathologist sign-off',
      contents: [
        'CBC (Complete Blood Count)',
        'LFT extended (Liver Function Test)',
        'Calcium',
        'Thyroid',
        'KFT basic (Kidney Function Test)',
        'HbA1c',
        'Lipid basic',
        'Urine routine',
        'Fasting glucose',
      ],
    },
    taxConfigurationVerified: false,
    publishedToLiveProd: false,
  },
  {
    id: 'PKG-FULL-BODY',
    title: 'Full Body Care Package',
    category: 'DIAGNOSTIC_PACKAGES',
    stream: 'DIAGNOSTIC_LAB',
    branches: [BranchId.VAISHALI_NAGAR, BranchId.JHOTWARA],
    slotMinutes: 30,
    pricePaise: 249_900,
    priceSourceNote: 'Flyer package transcription (INR 2,499 · confirm before publishing)',
    isOutsourced: false,
    availabilityStatus: 'PENDING_CONFIRMATION',
    priceConfirmed: false,
    availabilityConfirmed: false,
    requiresFastingVsRbsClarification: false,
    fastingVsRbsClarified: true,
    summary:
      'Comprehensive 13-panel package combining organ function, HbA1c, fasting glucose, urine routine, thyroid, Vitamin D3 25-hydroxy, B12, iron/TIBC, and transferrin saturation.',
    packageDetails: {
      targetAudience: 'Complete micronutrient, iron-status, metabolic & organ profile',
      fastingNote: '10–12 hour overnight fasting required for iron/TIBC, lipid & fasting glucose',
      turnaroundNote: 'Private authenticated PDF report issued after pathologist verification',
      contents: [
        'Lipid basic',
        'KFT (Kidney Function Test)',
        'Calcium',
        'LFT extended (Liver Function Test)',
        'CBC (Complete Blood Count)',
        'Fasting glucose',
        'Urine routine',
        'Thyroid',
        'Vitamin D3 25-hydroxy',
        'Vitamin B12',
        'HbA1c',
        'Iron / TIBC',
        'Transferrin saturation',
      ],
    },
    taxConfigurationVerified: false,
    publishedToLiveProd: false,
  },
  {
    id: 'PKG-DIABETES',
    title: 'Diabetes Checkup Package',
    category: 'DIAGNOSTIC_PACKAGES',
    stream: 'DIAGNOSTIC_LAB',
    branches: [BranchId.VAISHALI_NAGAR, BranchId.JHOTWARA],
    slotMinutes: 30,
    pricePaise: null,
    priceSourceNote: 'Package price unspecified on flyers — Contact for Pricing',
    isOutsourced: false,
    availabilityStatus: 'PENDING_CONFIRMATION',
    priceConfirmed: false,
    availabilityConfirmed: false,
    requiresFastingVsRbsClarification: false,
    fastingVsRbsClarified: true,
    summary:
      'Targeted diabetes screening checkup advertised on clinic materials; panel composition and fee configured upon branch confirmation.',
    packageDetails: {
      targetAudience: 'Glycemic monitoring & metabolic review',
      fastingNote: 'Fasting instructions confirmed at scheduling',
      turnaroundNote: 'Confirmed at clinic desk / booking confirmation',
      contents: ['Panel components & verified fee pending branch master configuration (Contact for Pricing)'],
    },
    taxConfigurationVerified: false,
    publishedToLiveProd: false,
  },
  {
    id: 'PKG-MALE',
    title: 'Male Health Checkup Package',
    category: 'DIAGNOSTIC_PACKAGES',
    stream: 'DIAGNOSTIC_LAB',
    branches: [BranchId.VAISHALI_NAGAR, BranchId.JHOTWARA],
    slotMinutes: 30,
    pricePaise: null,
    priceSourceNote: 'Package price unspecified on flyers — Contact for Pricing',
    isOutsourced: false,
    availabilityStatus: 'PENDING_CONFIRMATION',
    priceConfirmed: false,
    availabilityConfirmed: false,
    requiresFastingVsRbsClarification: false,
    fastingVsRbsClarified: true,
    summary:
      'Preventive health package tailored for adult men; exact test composition and pricing verified directly with clinic desk.',
    packageDetails: {
      targetAudience: 'Adult male preventive screening',
      fastingNote: 'Fasting instructions confirmed at scheduling',
      turnaroundNote: 'Confirmed at clinic desk / booking confirmation',
      contents: ['Panel components & verified fee pending branch master configuration (Contact for Pricing)'],
    },
    taxConfigurationVerified: false,
    publishedToLiveProd: false,
  },
  {
    id: 'PKG-FEMALE',
    title: 'Female Health Checkup Package',
    category: 'DIAGNOSTIC_PACKAGES',
    stream: 'DIAGNOSTIC_LAB',
    branches: [BranchId.VAISHALI_NAGAR, BranchId.JHOTWARA],
    slotMinutes: 30,
    pricePaise: null,
    priceSourceNote: 'Package price unspecified on flyers — Contact for Pricing',
    isOutsourced: false,
    availabilityStatus: 'PENDING_CONFIRMATION',
    priceConfirmed: false,
    availabilityConfirmed: false,
    requiresFastingVsRbsClarification: false,
    fastingVsRbsClarified: true,
    summary:
      'Preventive health checkup tailored for adult women; exact parameter breakdown and pricing confirmed prior to booking.',
    packageDetails: {
      targetAudience: 'Adult female preventive screening',
      fastingNote: 'Fasting instructions confirmed at scheduling',
      turnaroundNote: 'Confirmed at clinic desk / booking confirmation',
      contents: ['Panel components & verified fee pending branch master configuration (Contact for Pricing)'],
    },
    taxConfigurationVerified: false,
    publishedToLiveProd: false,
  },
  {
    id: 'PKG-SENIOR',
    title: 'Senior Citizen Health Package',
    category: 'DIAGNOSTIC_PACKAGES',
    stream: 'DIAGNOSTIC_LAB',
    branches: [BranchId.VAISHALI_NAGAR, BranchId.JHOTWARA],
    slotMinutes: 30,
    pricePaise: null,
    priceSourceNote: 'Package price unspecified on flyers — Contact for Pricing',
    isOutsourced: false,
    availabilityStatus: 'PENDING_CONFIRMATION',
    priceConfirmed: false,
    availabilityConfirmed: false,
    requiresFastingVsRbsClarification: false,
    fastingVsRbsClarified: true,
    summary:
      'Preventive diagnostic review for senior citizens; test inclusions and branch availability confirmed directly with desk.',
    packageDetails: {
      targetAudience: 'Senior preventive care & chronic follow-up',
      fastingNote: 'Fasting instructions confirmed at scheduling',
      turnaroundNote: 'Confirmed at clinic desk / booking confirmation',
      contents: ['Panel components & verified fee pending branch master configuration (Contact for Pricing)'],
    },
    taxConfigurationVerified: false,
    publishedToLiveProd: false,
  },

  // ---------------------------------------------------------------------------
  // 3. Diet & Nutrition, Diabetes/Thyroid Nutrition & Lifestyle Guidance
  //    (No invented starting fees or promised clinical outcomes)
  // ---------------------------------------------------------------------------
  {
    id: 'SRV-DIET-01',
    title: 'Diet & Nutrition Consultation',
    category: 'DIET_AND_NUTRITION',
    stream: 'CLINICAL_CONSULTATION',
    branches: [BranchId.JHOTWARA, BranchId.VAISHALI_NAGAR],
    slotMinutes: 30,
    pricePaise: null,
    priceSourceNote: 'Consultation fee not listed on flyers — Contact for Pricing',
    isOutsourced: false,
    availabilityStatus: 'PENDING_CONFIRMATION',
    priceConfirmed: false,
    availabilityConfirmed: false,
    requiresFastingVsRbsClarification: false,
    fastingVsRbsClarified: true,
    summary:
      'Individualized nutrition assessment under DR.HARSH DIET & NUTRI CLINIC within scope-limited dietetics and separate consultation invoicing.',
    taxConfigurationVerified: false,
    publishedToLiveProd: false,
  },
  {
    id: 'SRV-DIAB-THY-02',
    title: 'Diabetes & Thyroid Nutrition',
    category: 'DIET_AND_NUTRITION',
    stream: 'CLINICAL_CONSULTATION',
    branches: [BranchId.JHOTWARA, BranchId.VAISHALI_NAGAR],
    slotMinutes: 30,
    pricePaise: null,
    priceSourceNote: 'Program fee unspecified — Contact for Pricing',
    isOutsourced: false,
    availabilityStatus: 'PENDING_CONFIRMATION',
    priceConfirmed: false,
    availabilityConfirmed: false,
    requiresFastingVsRbsClarification: false,
    fastingVsRbsClarified: true,
    summary:
      'Structured meal planning support for patients managing blood sugar or thyroid conditions alongside clinician oversight.',
    taxConfigurationVerified: false,
    publishedToLiveProd: false,
  },
  {
    id: 'SRV-LIFE-03',
    title: 'Lifestyle Guidance',
    category: 'DIET_AND_NUTRITION',
    stream: 'CLINICAL_CONSULTATION',
    branches: [BranchId.JHOTWARA, BranchId.VAISHALI_NAGAR],
    slotMinutes: 30,
    pricePaise: null,
    priceSourceNote: 'Session fee unspecified — Contact for Pricing',
    isOutsourced: false,
    availabilityStatus: 'PENDING_CONFIRMATION',
    priceConfirmed: false,
    availabilityConfirmed: false,
    requiresFastingVsRbsClarification: false,
    fastingVsRbsClarified: true,
    summary:
      'Practical daily habit, sleep, hydration, and meal-timing consultation with scheduled 30-minute follow-ups.',
    taxConfigurationVerified: false,
    publishedToLiveProd: false,
  },

  // ---------------------------------------------------------------------------
  // 4. Weight Management & Sports Nutrition
  // ---------------------------------------------------------------------------
  {
    id: 'SRV-WEIGHT-04',
    title: 'Weight Management',
    category: 'WEIGHT_AND_SPORTS',
    stream: 'CLINICAL_CONSULTATION',
    branches: [BranchId.JHOTWARA, BranchId.VAISHALI_NAGAR],
    slotMinutes: 30,
    pricePaise: null,
    priceSourceNote: 'Program fee unspecified — Contact for Pricing',
    isOutsourced: false,
    availabilityStatus: 'PENDING_CONFIRMATION',
    priceConfirmed: false,
    availabilityConfirmed: false,
    requiresFastingVsRbsClarification: false,
    fastingVsRbsClarified: true,
    summary:
      'Evidence-aligned dietary planning and follow-up tracking for healthy weight management without unverified outcome guarantees.',
    taxConfigurationVerified: false,
    publishedToLiveProd: false,
  },
  {
    id: 'SRV-SPORTS-05',
    title: 'Sports Nutrition',
    category: 'WEIGHT_AND_SPORTS',
    stream: 'CLINICAL_CONSULTATION',
    branches: [BranchId.JHOTWARA, BranchId.VAISHALI_NAGAR],
    slotMinutes: 30,
    pricePaise: null,
    priceSourceNote: 'Consultation fee unspecified — Contact for Pricing',
    isOutsourced: false,
    availabilityStatus: 'PENDING_CONFIRMATION',
    priceConfirmed: false,
    availabilityConfirmed: false,
    requiresFastingVsRbsClarification: false,
    fastingVsRbsClarified: true,
    summary:
      'Macronutrient, hydration, and recovery nutrition planning tailored to training schedules and athletic goals.',
    taxConfigurationVerified: false,
    publishedToLiveProd: false,
  },

  // ---------------------------------------------------------------------------
  // 5. Skin Care & Hair Fall
  // ---------------------------------------------------------------------------
  {
    id: 'SRV-SKIN-06',
    title: 'Skin Care',
    category: 'SKIN_AND_HAIR',
    stream: 'CLINICAL_CONSULTATION',
    branches: [BranchId.JHOTWARA, BranchId.VAISHALI_NAGAR],
    slotMinutes: 30,
    pricePaise: null,
    priceSourceNote: 'Consultation fee unspecified — Contact for Pricing',
    isOutsourced: false,
    availabilityStatus: 'PENDING_CONFIRMATION',
    priceConfirmed: false,
    availabilityConfirmed: false,
    requiresFastingVsRbsClarification: false,
    fastingVsRbsClarified: true,
    summary:
      'Nutrition and clinical consultation supporting skin wellness within authorized practitioner scope.',
    taxConfigurationVerified: false,
    publishedToLiveProd: false,
  },
  {
    id: 'SRV-HAIR-07',
    title: 'Hair Fall',
    category: 'SKIN_AND_HAIR',
    stream: 'CLINICAL_CONSULTATION',
    branches: [BranchId.JHOTWARA, BranchId.VAISHALI_NAGAR],
    slotMinutes: 30,
    pricePaise: null,
    priceSourceNote: 'Consultation fee unspecified — Contact for Pricing',
    isOutsourced: false,
    availabilityStatus: 'PENDING_CONFIRMATION',
    priceConfirmed: false,
    availabilityConfirmed: false,
    requiresFastingVsRbsClarification: false,
    fastingVsRbsClarified: true,
    summary:
      'Nutritional deficiency evaluation and consultation for hair fall concerns alongside optional iron/vitamin blood tests.',
    taxConfigurationVerified: false,
    publishedToLiveProd: false,
  },

  // ---------------------------------------------------------------------------
  // 6. Outsourced Diagnostic Services (Clearly marked outsourced)
  // ---------------------------------------------------------------------------
  {
    id: 'OUT-XRAY-01',
    title: 'X-Ray (Outsourced Service)',
    category: 'OUTSOURCED_DIAGNOSTICS',
    stream: 'DIAGNOSTIC_LAB',
    branches: [BranchId.VAISHALI_NAGAR],
    slotMinutes: 30,
    pricePaise: null,
    priceSourceNote: 'Outsourced on rate flyer — Contact for Pricing',
    isOutsourced: true,
    availabilityStatus: 'PENDING_CONFIRMATION',
    priceConfirmed: false,
    availabilityConfirmed: false,
    requiresFastingVsRbsClarification: false,
    fastingVsRbsClarified: true,
    clarificationNote: 'Outsourced imaging order coordinated and tracked via MOD-04 partner workflow.',
    summary:
      'Radiography imaging coordinated via an external diagnostic partner; clearly marked and tracked as an outsourced order.',
    taxConfigurationVerified: false,
    publishedToLiveProd: false,
  },
  {
    id: 'OUT-USG-02',
    title: 'Ultrasound / USG (Outsourced Service)',
    category: 'OUTSOURCED_DIAGNOSTICS',
    stream: 'DIAGNOSTIC_LAB',
    branches: [BranchId.VAISHALI_NAGAR],
    slotMinutes: 30,
    pricePaise: null,
    priceSourceNote: 'Outsourced on rate flyer — Contact for Pricing',
    isOutsourced: true,
    availabilityStatus: 'PENDING_CONFIRMATION',
    priceConfirmed: false,
    availabilityConfirmed: false,
    requiresFastingVsRbsClarification: false,
    fastingVsRbsClarified: true,
    clarificationNote: 'Outsourced sonography order coordinated and tracked via MOD-04 partner workflow.',
    summary:
      'Diagnostic ultrasound coordinated through an external partner centre; clearly marked as outsourced before scheduling.',
    taxConfigurationVerified: false,
    publishedToLiveProd: false,
  },
];

export function formatCataloguePrice(pricePaise: PaiseAmount | null): string {
  if (pricePaise === null) {
    return 'Contact for Pricing';
  }
  return formatInrFromPaise(pricePaise);
}

export function filterCentralCatalogue(params: {
  items?: readonly CentralCatalogueItem[];
  branchScope: 'ALL' | BranchId;
  category?: 'ALL' | CentralCatalogueCategory;
  searchQuery?: string;
}): readonly CentralCatalogueItem[] {
  const source = params.items ?? CENTRAL_CATALOGUE_ITEMS;
  const normalizedQuery = (params.searchQuery ?? '').trim().toLowerCase();

  return source.filter((item) => {
    if (params.branchScope !== 'ALL' && !item.branches.includes(params.branchScope)) {
      return false;
    }
    if (params.category && params.category !== 'ALL' && item.category !== params.category) {
      return false;
    }
    if (!normalizedQuery) return true;

    const inTitle = item.title.toLowerCase().includes(normalizedQuery);
    const inId = item.id.toLowerCase().includes(normalizedQuery);
    const inSummary = item.summary.toLowerCase().includes(normalizedQuery);
    const inPackage =
      item.packageDetails?.contents.some((c) => c.toLowerCase().includes(normalizedQuery)) ??
      false;
    return inTitle || inId || inSummary || inPackage;
  });
}

export function canActivateCatalogueItemForProduction(item: CentralCatalogueItem): {
  eligible: boolean;
  reason: string;
} {
  if (!item.priceConfirmed || (item.pricePaise !== null && (!Number.isSafeInteger(item.pricePaise) || item.pricePaise <= 0))) {
    return {
      eligible: false,
      reason: 'Pricing confirmation required before live catalogue activation.',
    };
  }
  if (!item.availabilityConfirmed || item.availabilityStatus !== 'CONFIRMED_AVAILABLE') {
    return {
      eligible: false,
      reason: 'Branch availability must be confirmed before live catalogue activation.',
    };
  }
  if (item.requiresFastingVsRbsClarification && !item.fastingVsRbsClarified) {
    return {
      eligible: false,
      reason: 'Clarify fasting vs random glucose (RBS) before catalogue activation.',
    };
  }
  return { eligible: true, reason: 'Eligible for owner-approved catalogue publication.' };
}

export function updateCatalogueGovernanceConfig(params: {
  current: readonly CentralCatalogueItem[];
  actorRole: UserRole;
  itemId: string;
  patch: Partial<
    Pick<
      CentralCatalogueItem,
      | 'priceConfirmed'
      | 'availabilityConfirmed'
      | 'fastingVsRbsClarified'
      | 'availabilityStatus'
      | 'publishedToLiveProd'
    >
  >;
}):
  | { ok: true; next: readonly CentralCatalogueItem[] }
  | { ok: false; code: string; reason: string } {
  if (params.actorRole !== UserRole.SUPER_ADMIN && params.actorRole !== UserRole.ADMIN) {
    return {
      ok: false,
      code: 'UNAUTHORIZED_CATALOGUE_MUTATION',
      reason: 'Only Super Admin or Admin may update branch catalogue verification and publication flags.',
    };
  }

  const target = params.current.find((i) => i.id === params.itemId);
  if (!target) {
    return { ok: false, code: 'ITEM_NOT_FOUND', reason: `Catalogue item ${params.itemId} not found.` };
  }

  const candidate: CentralCatalogueItem = { ...target, ...params.patch };
  if (candidate.publishedToLiveProd) {
    const check = canActivateCatalogueItemForProduction(candidate);
    if (!check.eligible) {
      return { ok: false, code: 'PUBLICATION_GATE_BLOCKED', reason: check.reason };
    }
  }

  return {
    ok: true,
    next: params.current.map((item) => (item.id === params.itemId ? candidate : item)),
  };
}

export interface PublicPractitionerCard {
  id: string;
  displayName: string;
  roleTitle: string;
  branchId: BranchId;
  category: ResourceCategory;
  capacityWindowMinutes: 30;
  qualificationsStatus: 'Qualifications Pending Verification (Unpublished)';
  credentialsVerified: false;
  isSyntheticSlot: true;
}

export function getPublicPractitionerCards(
  resources: readonly PractitionerOrResource[] = SYNTHETIC_RESOURCES
): readonly PublicPractitionerCard[] {
  return resources
    .filter((r) => r.category !== ResourceCategory.LAB_RESOURCE)
    .map((r) => ({
      id: r.id,
      displayName: r.displayLabel,
      roleTitle:
        r.category === ResourceCategory.DIETITIAN
          ? 'Scope-Limited Dietetics & Nutrition Slot'
          : 'Clinical Doctor Consultation Slot',
      branchId: r.branchId,
      category: r.category,
      capacityWindowMinutes: r.capacityWindowMinutes,
      qualificationsStatus: 'Qualifications Pending Verification (Unpublished)',
      credentialsVerified: r.credentialsVerified,
      isSyntheticSlot: true,
    }));
}

export interface ContactInquiryInput {
  fullName: string;
  phone: string;
  branchId: BranchId;
  preferredTopic: 'APPOINTMENT' | 'DIAGNOSTIC_TEST' | 'GENERAL';
  message: string;
  consentToContact: boolean;
}

export function validateContactInquiry(input: ContactInquiryInput): {
  valid: boolean;
  issues: readonly string[];
} {
  const issues: string[] = [];
  if (input.fullName.trim().length < 2) {
    issues.push('Please enter your full name (at least 2 characters).');
  }
  if (!indianMobile(input.phone)) {
    issues.push('Please enter a valid 10-digit Indian mobile number.');
  }
  if (!BRANCH_DEFINITIONS.some((b) => b.id === input.branchId)) {
    issues.push('Please select a valid Jaipur branch.');
  }
  if (input.message.trim().length < 8) {
    issues.push('Please enter a brief enquiry message (at least 8 characters).');
  }
  if (!input.consentToContact) {
    issues.push('Explicit consent is required so clinic staff can contact you regarding this enquiry.');
  }
  return { valid: issues.length === 0, issues };
}

export function buildClinicWhatsAppHref(branchId: BranchId, topicLabel: string): string {
  const branch = BRANCH_DEFINITIONS.find((b) => b.id === branchId);
  const branchName = branch?.locality ?? 'Jaipur';
  const text = encodeURIComponent(
    `Hello PRECURE Healthcare / DR.HARSH DIET & NUTRI CLINIC (${branchName}), I would like information about ${topicLabel}.`
  );
  return `https://wa.me/91${ORGANIZATION_PROFILE.flyerPhone}?text=${text}`;
}

export function bookingResources(item: CentralCatalogueItem, branch: BranchId | 'ALL') {
  return SYNTHETIC_RESOURCES.filter(r => item.branches.includes(r.branchId) &&
    (branch === 'ALL' || branch === r.branchId) &&
    (r.category === ResourceCategory.LAB_RESOURCE) === (item.stream === 'DIAGNOSTIC_LAB'));
}
