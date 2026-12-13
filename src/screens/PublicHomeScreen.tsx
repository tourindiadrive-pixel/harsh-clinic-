import { useState } from 'react';
import {
  ArrowRight,
  CalendarCheck2,
  CheckCircle2,
  Eye,
  FlaskConical,
  Instagram,
  MapPin,
  Phone,
  Search,
  ShieldCheck,
  Stethoscope,
} from 'lucide-react';
import { apiClient } from '../api/apiClient';
import { BookingIntentMode } from '../components/shared/BookingCheckoutModal';
import { Button } from '../components/shared/Button';
import { DevelopmentPlaceholderMedia } from '../components/shared/DevelopmentPlaceholderMedia';
import { PackageDetailModal } from '../components/shared/PackageDetailModal';
import { StatusChip } from '../components/shared/StatusChip';
import { useOperationKey } from '../core/useOperationKey';
import {
  buildClinicWhatsAppHref,
  CATALOGUE_CATEGORIES,
  CentralCatalogueCategory,
  CentralCatalogueItem,
  ContactInquiryInput,
  filterCentralCatalogue,
  formatCataloguePrice,
  getPublicPractitionerCards,
  validateContactInquiry,
} from '../modules/centralCatalogue';
import { BRANCH_DEFINITIONS, ORGANIZATION_PROFILE } from '../modules/moduleRegistry';
import { evaluateFeedbackSubmission } from '../modules/policyEngine';
import { AppointmentStatus, BranchId } from '../types/domain';

interface PublicHomeScreenProps {
  catalogueItems: readonly CentralCatalogueItem[];
  selectedBranchFilter: 'ALL' | BranchId;
  onSelectBranchFilter: (branch: 'ALL' | BranchId) => void;
  onOpenBooking: (mode: BookingIntentMode, itemId?: string, branchId?: BranchId) => void;
  onContactFormFocusChange: (focused: boolean) => void;
  onPackageDetailOpenChange: (isOpen: boolean) => void;
}

export function PublicHomeScreen({
  catalogueItems,
  selectedBranchFilter,
  onSelectBranchFilter,
  onOpenBooking,
  onContactFormFocusChange,
  onPackageDetailOpenChange,
}: PublicHomeScreenProps) {
  const [activeCategory, setActiveCategory] = useState<'ALL' | CentralCatalogueCategory>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedPackageDetail, setSelectedPackageDetail] =
    useState<CentralCatalogueItem | null>(null);

  const [feedbackScenarioStatus, setFeedbackScenarioStatus] = useState<AppointmentStatus>(
    AppointmentStatus.COMPLETED
  );
  const [feedbackSubmittedOnce, setFeedbackSubmittedOnce] = useState(false);



  const filteredCatalogue = filterCentralCatalogue({
    items: catalogueItems,
    branchScope: selectedBranchFilter,
    category: activeCategory,
    searchQuery,
  });

  const labRateTableItems = filterCentralCatalogue({
    items: catalogueItems,
    branchScope: selectedBranchFilter,
    category: 'LAB_TESTS',
    searchQuery,
  }).concat(
    filterCentralCatalogue({
      items: catalogueItems,
      branchScope: selectedBranchFilter,
      category: 'OUTSOURCED_DIAGNOSTICS',
      searchQuery,
    })
  );

  const packageItems = filterCentralCatalogue({
    items: catalogueItems,
    branchScope: selectedBranchFilter,
    category: 'DIAGNOSTIC_PACKAGES',
  });
  const pricedPackages = packageItems.filter((p) => p.pricePaise !== null);
  const customCheckups = packageItems.filter((p) => p.pricePaise === null);

  const practitioners = getPublicPractitionerCards();
  const visiblePractitioners =
    selectedBranchFilter === 'ALL'
      ? practitioners
      : practitioners.filter((p) => p.branchId === selectedBranchFilter);

  const visibleBranches =
    selectedBranchFilter === 'ALL'
      ? BRANCH_DEFINITIONS
      : BRANCH_DEFINITIONS.filter((b) => b.id === selectedBranchFilter);

  const defaultBranchForCta: BranchId =
    selectedBranchFilter === 'ALL' ? BranchId.JHOTWARA : selectedBranchFilter;

  const feedbackEval = evaluateFeedbackSubmission({
    visitStatus: feedbackScenarioStatus,
    feedbackAlreadySubmitted: feedbackSubmittedOnce,
    moderationRule: 'PRIVACY_AND_ABUSE_ONLY',
  });

  const getBranchLocality = (id: BranchId) =>
    BRANCH_DEFINITIONS.find((b) => b.id === id)?.locality ?? id;

  const openPackageDetail = (item: CentralCatalogueItem) => {
    setSelectedPackageDetail(item);
    onPackageDetailOpenChange(true);
  };

  const closePackageDetail = () => {
    setSelectedPackageDetail(null);
    onPackageDetailOpenChange(false);
  };

  const handleBookItem = (item: CentralCatalogueItem) => {
    const mode: BookingIntentMode =
      item.stream === 'CLINICAL_CONSULTATION' ? 'APPOINTMENT' : 'DIAGNOSTIC_TEST';
    const branch = item.branches.includes(defaultBranchForCta)
      ? defaultBranchForCta
      : item.branches[0];
    onOpenBooking(mode, item.id, branch);
  };

  return (
    <div className="pb-16">
      {/* 1. Hero Section */}
      <section className="border-b border-[#E2DDD0] bg-[#F9F7F1]">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14 lg:py-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
            <div className="lg:col-span-7 flex flex-col justify-between space-y-6">
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs sm:text-sm font-medium text-[#7A5912]">
                  <span>PRECURE Diagnostic Centre</span>
                  <span aria-hidden="true">·</span>
                  <span>DR.HARSH DIET &amp; NUTRI CLINIC</span>
                  <span aria-hidden="true">·</span>
                  <span>Jaipur</span>
                </div>

                <h1 className="text-[28px] sm:text-[36px] lg:text-[40px] leading-[1.15] font-bold tracking-tight text-[#082447] text-balance max-w-2xl">
                  Structured diagnostics and clinical nutrition across two Jaipur centres.
                </h1>

                <p className="text-base text-[#334E68] leading-relaxed max-w-2xl">
                  Browse branch-aware diagnostic tests, preventive health packages, dietetics, weight, sports nutrition, skin, and hair consultations with transparent flyer rates, 30-minute capacity protection, and five-hour cancellation refunds.
                </p>

                {/* Branch Selector Toolbar (below header per Top Bar Contract) */}
                <div className="pt-1">
                  <div className="text-xs font-semibold text-[#082447] mb-2">
                    Filter by Jaipur Branch
                  </div>
                  <div
                    className="inline-flex flex-wrap items-center gap-1.5 p-1.5 rounded-2xl bg-[#F3EFE4] border border-[#E2DDD0]"
                    role="group"
                    aria-label="Filter clinic services by Jaipur branch"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectBranchFilter('ALL')}
                      className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                        selectedBranchFilter === 'ALL'
                          ? 'bg-[#082447] text-white'
                          : 'text-[#082447] hover:bg-white/70'
                      }`}
                    >
                      Both Jaipur Centres
                    </button>
                    {BRANCH_DEFINITIONS.map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => onSelectBranchFilter(b.id)}
                        className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                          selectedBranchFilter === b.id
                            ? 'bg-[#082447] text-white'
                            : 'text-[#082447] hover:bg-white/70'
                        }`}
                      >
                        {b.locality.replace(', Jaipur', '')}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                  <Button
                    variant="primary"
                    onClick={() => onOpenBooking('APPOINTMENT', 'SRV-DIET-01', defaultBranchForCta)}
                    className="w-full sm:w-auto"
                  >
                    <CalendarCheck2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Book Appointment</span>
                  </Button>
                  <Button
                    variant="gold"
                    onClick={() =>
                      onOpenBooking('DIAGNOSTIC_TEST', 'PKG-WELLNESS', BranchId.VAISHALI_NAGAR)
                    }
                    className="w-full sm:w-auto"
                  >
                    <FlaskConical className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Book Test</span>
                  </Button>
                </div>

                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#334E68] pt-1">
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-[#14532D] shrink-0" aria-hidden="true" />
                    <span>30-min Capacity Protection</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-[#14532D] shrink-0" aria-hidden="true" />
                    <span>&gt;= 5h Cancellation Auto-Refund</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-[#7A5912] shrink-0" aria-hidden="true" />
                    <span>Verified Scope Only · Accreditations Pending Verification</span>
                  </span>
                </div>
              </div>
            </div>

            <div className="lg:col-span-5 flex flex-col">
              <DevelopmentPlaceholderMedia
                kind="facility"
                label="PRECURE Diagnostic & Nutrition Facility Showcase"
                caption="Development Placeholder: Verified clinic interiors, phlebotomy bays, and independently verified accreditations will be published after branch verification."
                className="flex-1 min-h-[280px] shadow-[0_1px_3px_rgba(8,36,71,0.06)]"
              />
            </div>
          </div>
        </div>
      </section>

      {/* 2. Searchable Branch-Aware Service Catalogue & 8 Lab Rates */}
      <section id="services" className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 pt-12 sm:pt-16">
        <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4 mb-6">
          <div>
            <p className="text-xs sm:text-sm font-semibold text-[#7A5912]">
              01. Central Branch-Aware Catalogue
            </p>
            <h2 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-[#082447]">
              Services, Lab Tests &amp; Consultations
            </h2>
          </div>
          <StatusChip
            tone="warning"
            label="Flyer Rates Transcribed · Confirm Availability & Tax Before Live Publish"
          />
        </div>

        {/* Search + Category Filter Controls */}
        <div className="rounded-2xl border border-[#E2DDD0] bg-white p-4 sm:p-5 shadow-[0_1px_3px_rgba(8,36,71,0.06)] mb-8 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search
                className="w-4 h-4 text-[#4A5D75] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search CBC, HbA1c, Wellness, diet, sports, skin, hair, X-ray..."
                aria-label="Search central service catalogue"
                className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] pl-10 pr-4 py-2 text-sm text-[#082447] placeholder:text-[#4A5D75]"
              />
            </div>
            <div className="text-xs font-mono tabular-nums text-[#4A5D75]">
              Showing {filteredCatalogue.length} of {catalogueItems.length} catalogue items
            </div>
          </div>

          <div
            className="flex flex-wrap items-center gap-2"
            role="group"
            aria-label="Filter services by category"
          >
            {CATALOGUE_CATEGORIES.map((cat) => {
              const isSelected = activeCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setActiveCategory(cat.id)}
                  className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap ${
                    isSelected
                      ? 'bg-[#082447] text-white border-[#082447]'
                      : 'bg-[#F9F7F1] text-[#082447] border-[#E2DDD0] hover:bg-[#F3EFE4]'
                  }`}
                >
                  {cat.shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        {/* Searchable Service Cards Grid */}
        {filteredCatalogue.length === 0 ? (
          <div className="rounded-2xl border border-[#E2DDD0] bg-white p-8 text-center space-y-3 mb-10">
            <p className="text-sm text-[#334E68]">
              No services match your current search and branch filter.
            </p>
            <Button
              variant="outline"
              onClick={() => {
                setSearchQuery('');
                setActiveCategory('ALL');
                onSelectBranchFilter('ALL');
              }}
            >
              Reset Catalogue Filters
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 mb-10">
            {filteredCatalogue.map((item) => {
              const isLab = item.stream === 'DIAGNOSTIC_LAB';
              const priceLabel = formatCataloguePrice(item.pricePaise);
              return (
                <article
                  key={item.id}
                  className="rounded-2xl border border-[#E2DDD0] bg-white p-5 shadow-[0_1px_3px_rgba(8,36,71,0.06)] flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#4A5D75]">
                      <span className="font-mono tabular-nums">{item.id}</span>
                      <span>
                        {item.isOutsourced
                          ? 'Outsourced Diagnostic'
                          : isLab
                            ? 'Diagnostic Lab'
                            : 'Clinical / Nutrition'}
                      </span>
                    </div>

                    <h3 className="text-base sm:text-lg font-bold text-[#082447]">
                      {item.title}
                    </h3>

                    <p className="text-xs sm:text-sm text-[#334E68] leading-relaxed">
                      {item.summary}
                    </p>

                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {item.isOutsourced && (
                        <StatusChip tone="warning" label="Outsourced Partner" />
                      )}
                      {item.availabilityStatus === 'UNVERIFIED_AVAILABILITY' && (
                        <StatusChip tone="danger" label="Availability Unverified" />
                      )}
                      {item.requiresFastingVsRbsClarification &&
                        !item.fastingVsRbsClarified && (
                          <StatusChip tone="warning" label="Clarify Fasting vs RBS" />
                        )}
                    </div>
                  </div>

                  <div className="pt-4 border-t border-[#E2DDD0] space-y-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <div>
                        <div className="text-[11px] text-[#4A5D75]">
                          {item.branches.map((b) => getBranchLocality(b)).join(' · ')}
                        </div>
                        <div className="text-base sm:text-lg font-bold font-mono tabular-nums text-[#082447]">
                          {priceLabel}
                        </div>
                      </div>
                      <span className="text-[11px] text-[#4A5D75] whitespace-nowrap">
                        {item.slotMinutes}m window
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {item.packageDetails && (
                        <Button
                          variant="subtle"
                          onClick={() => openPackageDetail(item)}
                          className="flex-1 min-h-[42px] px-3 py-2 text-xs"
                        >
                          <Eye className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>Details</span>
                        </Button>
                      )}
                      <Button
                        variant={isLab ? 'gold' : 'primary'}
                        onClick={() => handleBookItem(item)}
                        className="flex-1 min-h-[42px] px-3 py-2 text-xs"
                      >
                        <span>Book Now</span>
                        <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Transparent Laboratory & Diagnostic Rate Schedule */}
        <div className="rounded-2xl border border-[#E2DDD0] bg-white shadow-[0_1px_3px_rgba(8,36,71,0.06)] overflow-hidden">
          <div className="px-6 py-4 border-b border-[#E2DDD0] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-[#082447]">
                Laboratory &amp; Diagnostic Rate Schedule (Flyer Transcription · INR)
              </h3>
              <p className="text-xs text-[#4A5D75]">
                Includes all 8 laboratory test rates plus outsourced imaging and PFT availability notes. Confirm prices &amp; fasting vs RBS rule before live activation.
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-[#4A5D75]">
              {labRateTableItems.length} Diagnostic Items
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2DDD0] bg-[#F9F7F1] text-xs font-semibold text-[#082447]">
                  <th className="py-3 px-6 whitespace-nowrap">Test / Service</th>
                  <th className="py-3 px-4 whitespace-nowrap">Fulfillment &amp; Status</th>
                  <th className="py-3 px-4 whitespace-nowrap">Branch</th>
                  <th className="py-3 px-4 whitespace-nowrap text-right">Rate (INR)</th>
                  <th className="py-3 px-6 whitespace-nowrap text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2DDD0] text-sm">
                {labRateTableItems.map((item) => (
                  <tr key={item.id} className="hover:bg-[#F9F7F1]/70">
                    <td className="py-3.5 px-6">
                      <div className="font-semibold text-[#082447]">{item.title}</div>
                      <div className="text-xs text-[#4A5D75]">{item.priceSourceNote}</div>
                    </td>
                    <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                      {item.isOutsourced ? (
                        <StatusChip tone="warning" label="Outsourced" />
                      ) : item.availabilityStatus === 'UNVERIFIED_AVAILABILITY' ? (
                        <StatusChip tone="danger" label="Availability Unverified" />
                      ) : item.requiresFastingVsRbsClarification &&
                        !item.fastingVsRbsClarified ? (
                        <StatusChip tone="warning" label="Clarify Fasting vs RBS" />
                      ) : (
                        <StatusChip tone="navy" label="In-House · Confirm Before Publish" />
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-[#334E68]">
                      {item.branches.map((b) => getBranchLocality(b)).join(' / ')}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold text-[#082447] whitespace-nowrap">
                      {formatCataloguePrice(item.pricePaise)}
                    </td>
                    <td className="py-3.5 px-6 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleBookItem(item)}
                        className="min-h-[38px] px-3 py-1.5 rounded-lg border border-[#082447]/30 text-xs font-semibold text-[#082447] hover:bg-[#082447] hover:text-white transition-colors"
                      >
                        Book Now
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* 3. Diagnostic Packages & Health Checkups */}
      <section id="packages" className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 pt-12 sm:pt-16">
        <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4 mb-8">
          <div>
            <p className="text-xs sm:text-sm font-semibold text-[#7A5912]">
              02. Preventive Panels &amp; Complete Documented Contents
            </p>
            <h2 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-[#082447]">
              Diagnostic Packages &amp; Checkups
            </h2>
          </div>
          <span className="text-xs text-[#4A5D75]">
            Separate Diagnostic Invoices · Unverified NABL/ICMR claims omitted
          </span>
        </div>

        {/* Featured 3 Documented Priced Packages: ₹1,399 / ₹1,699 / ₹2,499 */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-8">
          {pricedPackages.map((pkg) => {
            const contents = pkg.packageDetails?.contents ?? [];
            return (
              <article
                key={pkg.id}
                className="rounded-2xl border border-[#E2DDD0] bg-white p-6 shadow-[0_1px_3px_rgba(8,36,71,0.06)] flex flex-col justify-between gap-6 transition-all duration-300 ease-in-out hover:-translate-y-1 hover:shadow-[0_12px_28px_-6px_rgba(8,36,71,0.14),0_8px_10px_-6px_rgba(8,36,71,0.08)] hover:border-[#082447]/30"
              >
                <div className="space-y-4">
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs text-[#4A5D75]">
                      <span className="font-mono tabular-nums">{pkg.id}</span>
                      <span>{contents.length} Documented Panels</span>
                    </div>
                    <h3 className="mt-2 text-lg font-bold text-[#082447]">{pkg.title}</h3>
                    <div className="mt-2 flex flex-wrap items-baseline gap-2">
                      <span className="text-2xl font-bold font-mono tabular-nums text-[#082447]">
                        {formatCataloguePrice(pkg.pricePaise)}
                      </span>
                      <span className="text-xs text-[#4A5D75]">Flyer Rate (Pending Publish)</span>
                    </div>
                    {pkg.requiresFastingVsRbsClarification && !pkg.fastingVsRbsClarified && (
                      <div className="mt-3">
                        <StatusChip tone="warning" label="Clarify Fasting vs RBS Glucose" />
                      </div>
                    )}
                  </div>

                  <div className="pt-3 border-t border-[#E2DDD0]">
                    <div className="text-xs font-semibold text-[#082447] mb-2">
                      Complete Included Tests:
                    </div>
                    <ul className="space-y-1.5 text-xs text-[#334E68]">
                      {contents.map((item) => (
                        <li key={item} className="flex items-start gap-2">
                          <CheckCircle2
                            className="w-3.5 h-3.5 text-[#14532D] shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5">
                  <Button
                    variant="outline"
                    className="flex-1"
                    onClick={() => openPackageDetail(pkg)}
                  >
                    Package Details
                  </Button>
                  <Button
                    variant="gold"
                    className="flex-1"
                    onClick={() => handleBookItem(pkg)}
                  >
                    Book Now
                  </Button>
                </div>
              </article>
            );
          })}
        </div>

        {/* Unspecified-Price Health Checkups: Diabetes, Male, Female, Senior Citizen */}
        <div className="rounded-2xl border border-[#E2DDD0] bg-white p-6 shadow-[0_1px_3px_rgba(8,36,71,0.06)]">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-4">
            <h3 className="text-base font-bold text-[#082447]">
              Additional Advertised Health Checkups (Unspecified Fees)
            </h3>
            <span className="text-xs text-[#4A5D75]">
              Never displays invented starting fees — contact clinic desk for verified rates
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {customCheckups.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-[#E2DDD0] bg-[#F9F7F1] p-4 flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="text-xs font-mono text-[#4A5D75]">{item.id}</div>
                  <div className="mt-1 text-sm font-bold text-[#082447]">{item.title}</div>
                  <div className="mt-1 text-xs font-semibold text-[#7A5912]">
                    {formatCataloguePrice(item.pricePaise)}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openPackageDetail(item)}
                    className="flex-1 min-h-[38px] px-2.5 py-1.5 rounded-lg border border-[#D8D0BE] bg-white text-xs font-semibold text-[#082447] hover:bg-[#F3EFE4]"
                  >
                    Details
                  </button>
                  <button
                    type="button"
                    onClick={() => handleBookItem(item)}
                    className="flex-1 min-h-[38px] px-2.5 py-1.5 rounded-lg bg-[#082447] text-xs font-semibold text-white hover:bg-[#0D3466]"
                  >
                    Book Now
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 4. Practitioner Profiles (Strict No-Fabrication Placeholder Discipline) */}
      <section
        id="practitioners"
        className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 pt-12 sm:pt-16"
      >
        <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4 mb-8">
          <div>
            <p className="text-xs sm:text-sm font-semibold text-[#7A5912]">
              03. Qualified Care Slots &amp; Dietetics Scoping
            </p>
            <h2 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-[#082447]">
              Practitioner Profiles
            </h2>
          </div>
          <StatusChip
            tone="warning"
            label="Doctor Qualifications & Portraits Unpublished Pending Verification"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {visiblePractitioners.map((doc) => (
            <article
              key={doc.id}
              className="rounded-2xl border border-[#E2DDD0] bg-white p-5 shadow-[0_1px_3px_rgba(8,36,71,0.06)] flex flex-col justify-between gap-4"
            >
              <div className="space-y-4">
                <DevelopmentPlaceholderMedia
                  kind="practitioner"
                  label={doc.displayName}
                  caption={doc.qualificationsStatus}
                />

                <div>
                  <div className="flex items-center gap-2 text-xs text-[#7A5912] font-semibold">
                    <Stethoscope className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{doc.roleTitle}</span>
                  </div>
                  <div className="mt-1.5 text-xs text-[#334E68]">
                    {getBranchLocality(doc.branchId)} · {doc.capacityWindowMinutes}-min slot windows
                  </div>
                </div>
              </div>

              <Button
                variant="primary"
                className="w-full"
                onClick={() => onOpenBooking('APPOINTMENT', 'SRV-DIET-01', doc.branchId)}
              >
                Request Consultation Slot
              </Button>
            </article>
          ))}
        </div>
      </section>

      {/* 5. Branch Locations & Map Verification Boundary */}
      <section id="branches" className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 pt-12 sm:pt-16">
        <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4 mb-8">
          <div>
            <p className="text-xs sm:text-sm font-semibold text-[#7A5912]">
              04. Two Jaipur Centres · Single Organization
            </p>
            <h2 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-[#082447]">
              Branch Locations
            </h2>
          </div>
          <span className="text-xs text-[#4A5D75]">
            Map URL association ({ORGANIZATION_PROFILE.suppliedMapLink}) pending owner confirmation
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {visibleBranches.map((branch) => (
            <article
              key={branch.id}
              className="rounded-2xl border border-[#E2DDD0] bg-white p-6 shadow-[0_1px_3px_rgba(8,36,71,0.06)] flex flex-col justify-between gap-5"
            >
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-mono tabular-nums text-[#4A5D75]">
                    {branch.code} · {branch.locality}
                  </span>
                  <StatusChip
                    tone="warning"
                    label="Entity & Availability Pending Confirmation"
                  />
                </div>

                <h3 className="text-lg font-bold text-[#082447]">{branch.name}</h3>

                <div className="flex items-start gap-2.5 text-sm text-[#334E68] leading-relaxed">
                  <MapPin className="w-4 h-4 text-[#082447] shrink-0 mt-1" aria-hidden="true" />
                  <span>{branch.fullAddress}</span>
                </div>

                <p className="text-xs text-[#4A5D75] leading-relaxed">
                  {branch.advertisedServicesNote}
                </p>
              </div>

              <div className="pt-4 border-t border-[#E2DDD0] flex flex-wrap items-center justify-between gap-3">
                <a
                  href={`tel:+91${ORGANIZATION_PROFILE.flyerPhone}`}
                  className="inline-flex items-center gap-2 min-h-[44px] px-3 py-2 rounded-xl border border-[#E2DDD0] text-xs font-semibold text-[#082447] hover:bg-[#F3EFE4]"
                >
                  <Phone className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Call +91 {ORGANIZATION_PROFILE.flyerPhone}</span>
                </a>
                <a
                  href={buildClinicWhatsAppHref(branch.id, 'directions & slot availability')}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-[#F3EFE4] text-xs font-semibold text-[#082447] hover:bg-[#EAE3D2]"
                >
                  <span>Verify Directions via WhatsApp</span>
                </a>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* 6. Reviews & Completed-Visit Moderation Policy */}
      <section id="reviews" className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 pt-12 sm:pt-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          <div className="lg:col-span-6 flex">
            <DevelopmentPlaceholderMedia
              kind="reviews"
              label="Verified Patient Reviews & Google Ratings"
              caption="Google ratings, clinic reviews, and facility testimonials remain strictly unpublished until verified with owner-confirmed branch listings (no fabricated star counts or testimonials)."
              className="flex-1"
            />
          </div>

          <div className="lg:col-span-6 rounded-2xl border border-[#E2DDD0] bg-white p-6 shadow-[0_1px_3px_rgba(8,36,71,0.06)] flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#7A5912]">
                Completed-Visit Feedback Rule (POL-07)
              </p>
              <h3 className="text-lg font-bold text-[#082447]">
                Privacy &amp; Abuse Moderation Gate Preview
              </h3>
              <p className="text-sm text-[#334E68] leading-relaxed">
                Patients may submit one review strictly after a completed visit. Moderation filters privacy disclosures or abusive content only—never positive-only filtering.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label
                  htmlFor="feedback-visit-status"
                  className="block font-semibold text-[#082447] mb-1"
                >
                  Simulated Visit State
                </label>
                <select
                  id="feedback-visit-status"
                  value={feedbackScenarioStatus}
                  onChange={(e) =>
                    setFeedbackScenarioStatus(e.target.value as AppointmentStatus)
                  }
                  className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-white px-3 py-2 text-[#082447]"
                >
                  <option value={AppointmentStatus.COMPLETED}>Completed Visit</option>
                  <option value={AppointmentStatus.BOOKED}>Upcoming / Booked</option>
                  <option value={AppointmentStatus.CANCELLED}>Cancelled Visit</option>
                </select>
              </div>

              <label className="flex items-center gap-2 min-h-[44px] px-3 rounded-xl border border-[#E2DDD0] bg-[#F9F7F1] cursor-pointer mt-auto">
                <input
                  type="checkbox"
                  checked={feedbackSubmittedOnce}
                  onChange={(e) => setFeedbackSubmittedOnce(e.target.checked)}
                  className="h-4 w-4 accent-[#082447]"
                />
                <span className="text-[#082447] font-medium">Already submitted once</span>
              </label>
            </div>

            <div className="pt-3 border-t border-[#E2DDD0] flex flex-wrap items-center justify-between gap-3">
              <StatusChip
                tone={feedbackEval.allowed ? 'success' : 'danger'}
                label={feedbackEval.allowed ? 'Feedback Eligible' : feedbackEval.code}
              />
              <span className="text-xs text-[#334E68]">{feedbackEval.reason}</span>
            </div>
          </div>
        </div>
      </section>

      {/* 7. Contact & Enquiry Form (Hides Floating WhatsApp When Active) */}
      <ClinicEnquiry onContactFormFocusChange={onContactFormFocusChange} />

      <PackageDetailModal
        pkg={selectedPackageDetail}
        onClose={closePackageDetail}
        onBookNow={handleBookItem}
      />
    </div>
  );
}

export function ClinicEnquiry({verifiedBranches,initialBranch,onContactFormFocusChange=()=>{}}:{
  initialBranch?:BranchId;
  verifiedBranches?:readonly {id:BranchId;locality:string}[];
  onContactFormFocusChange?:(focused:boolean)=>void;
}){
  const branches=verifiedBranches ?? BRANCH_DEFINITIONS;
  const [contactForm, setContactForm] = useState<ContactInquiryInput>({
    fullName: '',
    phone: '',
    branchId: initialBranch ?? branches[0].id,
    preferredTopic: 'APPOINTMENT',
    message: '',
    consentToContact: false,
  });
  const [contactErrors, setContactErrors] = useState<readonly string[]>([]);
  const [contactStatusNotice, setContactStatusNotice] = useState<string | null>(null);
  const inquiryKey = useOperationKey('pub_inq');
  const [isSendingEnquiry, setIsSendingEnquiry] = useState(false);
  const handleContactSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSendingEnquiry) return;
    setContactStatusNotice(null);
    const check = validateContactInquiry(contactForm);
    if (!check.valid) {
      setContactErrors(check.issues);
      return;
    }

    setContactErrors([]);
    setIsSendingEnquiry(true);
    try {
      const response = await apiClient.requestWithTimeout(
        '/api/v1/support/inquiries',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          idempotencyKey: inquiryKey(contactForm),
          body: JSON.stringify({ fullName: contactForm.fullName.trim(), phone: contactForm.phone, branchId: contactForm.branchId, topic: contactForm.preferredTopic, message: contactForm.message.trim(), consentToContact: contactForm.consentToContact }),
        }
      );
      if (!response.ok) {
        setContactStatusNotice(
          `[${response.error.code} · ${response.error.correlationId}] Enquiry not confirmed. ${response.error.safeMessage}${verifiedBranches ? '' : ` Please call +91 ${ORGANIZATION_PROFILE.flyerPhone} directly.`}`
        );
      } else {
        setContactStatusNotice('Enquiry submitted to clinic desk.');
      }
    } finally {
      setIsSendingEnquiry(false);
    }
  };

  return (
      <section id="contact" className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 pt-12 sm:pt-16">
        <div className="rounded-2xl border border-[#E2DDD0] bg-white p-6 sm:p-8 shadow-[0_1px_3px_rgba(8,36,71,0.06)] grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-5 space-y-4">
            <p className="text-xs sm:text-sm font-semibold text-[#7A5912]">
              05. Direct Clinic Desk &amp; Enquiry
            </p>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#082447]">
              Contact &amp; Appointment Desk
            </h2>
            {verifiedBranches ? <p>Ask the clinic about a service, a price or an appointment.</p> : <><p className="text-sm sm:text-base text-[#334E68] leading-relaxed">
              Reach out for slot availability, diagnostic pricing confirmations, nutrition consultations, or outsourced test coordination across Jhotwara and Vaishali Nagar.
            </p>

            <div className="pt-2 space-y-3 text-sm text-[#082447]">
              <div className="flex items-center gap-2.5">
                <Phone className="w-4 h-4 text-[#7A5912] shrink-0" aria-hidden="true" />
                <span className="font-mono tabular-nums font-semibold">
                  +91 {ORGANIZATION_PROFILE.flyerPhone}
                </span>
              </div>
              <div className="flex items-center gap-2.5">
                <Instagram className="w-4 h-4 text-[#7A5912] shrink-0" aria-hidden="true" />
                <span>{ORGANIZATION_PROFILE.instagramHandle}</span>
              </div>
            </div>
            </>}
          </div>

          <form
            onSubmit={handleContactSubmit}
            onFocus={() => onContactFormFocusChange(true)}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                onContactFormFocusChange(false);
              }
            }}
            className="lg:col-span-7 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="contact-full-name"
                  className="block text-xs font-semibold text-[#082447] mb-1.5"
                >
                  Full Name
                </label>
                <input
                  id="contact-full-name"
                  type="text"
                  value={contactForm.fullName}
                  onChange={(e) =>
                    setContactForm((prev) => ({ ...prev, fullName: e.target.value }))
                  }
                  placeholder="Your full name"
                  className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-white px-3.5 py-2 text-sm text-[#082447] placeholder:text-[#4A5D75]"
                />
              </div>

              <div>
                <label
                  htmlFor="contact-phone"
                  className="block text-xs font-semibold text-[#082447] mb-1.5"
                >
                  Mobile Number
                </label>
                <input
                  id="contact-phone"
                  type="tel"
                  value={contactForm.phone}
                  onChange={(e) =>
                    setContactForm((prev) => ({ ...prev, phone: e.target.value }))
                  }
                  placeholder="10-digit Indian mobile"
                  className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-white px-3.5 py-2 text-sm text-[#082447] placeholder:text-[#4A5D75]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="contact-branch"
                  className="block text-xs font-semibold text-[#082447] mb-1.5"
                >
                  Preferred Branch
                </label>
                <select
                  id="contact-branch"
                  value={contactForm.branchId}
                  onChange={(e) =>
                    setContactForm((prev) => ({
                      ...prev,
                      branchId: e.target.value as BranchId,
                    }))
                  }
                  className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-white px-3 py-2 text-sm text-[#082447]"
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.locality}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="contact-topic"
                  className="block text-xs font-semibold text-[#082447] mb-1.5"
                >
                  Enquiry Type
                </label>
                <select
                  id="contact-topic"
                  value={contactForm.preferredTopic}
                  onChange={(e) =>
                    setContactForm((prev) => ({
                      ...prev,
                      preferredTopic: e.target.value as ContactInquiryInput['preferredTopic'],
                    }))
                  }
                  className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-white px-3 py-2 text-sm text-[#082447]"
                >
                  <option value="APPOINTMENT">Clinical / Diet Appointment</option>
                  <option value="DIAGNOSTIC_TEST">Diagnostic Lab Panel</option>
                  <option value="GENERAL">General Clinic Enquiry</option>
                </select>
              </div>
            </div>

            <div>
              <label
                htmlFor="contact-message"
                className="block text-xs font-semibold text-[#082447] mb-1.5"
              >
                Message
              </label>
              <textarea
                id="contact-message"
                rows={3}
                value={contactForm.message}
                onChange={(e) =>
                  setContactForm((prev) => ({ ...prev, message: e.target.value }))
                }
                placeholder="Share preferred slot time or test/package enquiry (do not enter confidential clinical diagnoses here)..."
                className="w-full rounded-xl border border-[#D8D0BE] bg-white px-3.5 py-2.5 text-sm text-[#082447] placeholder:text-[#4A5D75]"
              />
            </div>

            <label className="flex items-start gap-2.5 text-xs text-[#334E68] cursor-pointer">
              <input
                type="checkbox"
                checked={contactForm.consentToContact}
                onChange={(e) =>
                  setContactForm((prev) => ({ ...prev, consentToContact: e.target.checked }))
                }
                className="mt-0.5 h-4 w-4 accent-[#082447]"
              />
              <span>
                I consent to PRECURE Healthcare clinic staff contacting me on this number regarding my enquiry.
              </span>
            </label>

            {contactErrors.length > 0 && (
              <div
                role="alert"
                className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#7F1D1D] space-y-1"
              >
                {contactErrors.map((err) => (
                  <div key={err}>{err}</div>
                ))}
              </div>
            )}

            {contactStatusNotice && (
              <div
                role="status"
                className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#78350F] leading-relaxed"
              >
                {contactStatusNotice}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <span className="text-xs text-[#4A5D75]">
                {verifiedBranches ? 'Please do not include private medical information.' : 'WhatsApp floating button hides automatically while editing this form.'}
              </span>
              <Button type="submit" variant="primary" disabled={isSendingEnquiry}>
                {isSendingEnquiry ? 'Submitting Enquiry...' : 'Submit Clinic Enquiry'}
              </Button>
            </div>
          </form>
        </div>
      </section>

  );
}
