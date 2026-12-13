import { useEffect, useState } from 'react';
import { Eye, FlaskConical, Search, Stethoscope } from 'lucide-react';
import { Button } from '../components/shared/Button';
import { PackageDetailModal } from '../components/shared/PackageDetailModal';
import { ScreenStateShell } from '../components/shared/ScreenStateShell';
import { StatusChip } from '../components/shared/StatusChip';
import {
  CATALOGUE_CATEGORIES,
  CentralCatalogueCategory,
  CentralCatalogueItem,
  filterCentralCatalogue,
  formatCataloguePrice,
} from '../modules/centralCatalogue';
import { BRANCH_DEFINITIONS } from '../modules/moduleRegistry';
import { ScreenRegistryEntry } from '../modules/screenRegistry';
import { BranchId, RoleDefinition, UserRole } from '../types/domain';

interface PublicCatalogueRouteScreenProps {
  route: ScreenRegistryEntry;
  mode: 'services' | 'packages';
  catalogueItems: readonly CentralCatalogueItem[];
  selectedBranchFilter: 'ALL' | BranchId;
  onSelectBranchFilter: (branch: 'ALL' | BranchId) => void;
  activeRole: RoleDefinition;
  onSelectRole: (role: UserRole) => void;
  onNavigate: (path: string) => void;
  onStartBooking: (item: CentralCatalogueItem) => void;
  onPackageDetailOpenChange: (isOpen: boolean) => void;
}

export function PublicCatalogueRouteScreen({
  route,
  mode,
  catalogueItems,
  selectedBranchFilter,
  onSelectBranchFilter,
  activeRole,
  onSelectRole,
  onNavigate,
  onStartBooking,
  onPackageDetailOpenChange,
}: PublicCatalogueRouteScreenProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<'ALL' | CentralCatalogueCategory>(
    mode === 'packages' ? 'DIAGNOSTIC_PACKAGES' : 'ALL'
  );
  const [selectedPackage, setSelectedPackage] = useState<CentralCatalogueItem | null>(null);

  useEffect(() => {
    setActiveCategory(mode === 'packages' ? 'DIAGNOSTIC_PACKAGES' : 'ALL');
  }, [mode]);

  const filteredItems = filterCentralCatalogue({
    items: catalogueItems,
    branchScope: selectedBranchFilter,
    category: activeCategory,
    searchQuery,
  });

  const openPackage = (item: CentralCatalogueItem) => {
    setSelectedPackage(item);
    onPackageDetailOpenChange(true);
  };

  const closePackage = () => {
    setSelectedPackage(null);
    onPackageDetailOpenChange(false);
  };

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-[#7A5912]">
            {mode === 'packages'
              ? 'Preventive Diagnostic Packages'
              : 'Clinical, Dietetics & Pathology Catalogue'}
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-[#082447]">
            {route.title}
          </h1>
          <p className="mt-2 text-sm text-[#334E68] max-w-3xl">
            Single central branch catalogue with outsourced X-Ray/USG disclosures, unverified PFT availability blocking, and Contact for Pricing where flyer fees are unspecified.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            variant={mode === 'services' ? 'primary' : 'outline'}
            onClick={() => onNavigate('/services')}
          >
            All Services
          </Button>
          <Button
            variant={mode === 'packages' ? 'primary' : 'outline'}
            onClick={() => onNavigate('/packages')}
          >
            Packages
          </Button>
          <Button variant="gold" onClick={() => onNavigate('/book')}>
            Schedule Booking
          </Button>
        </div>
      </div>

      <ScreenStateShell
        route={route}
        activeRole={activeRole}
        onNavigate={onNavigate}
        onSelectRole={onSelectRole}
        emptyTitle="No catalogue entries match your search or branch filter"
        emptyMessage="Clear the search filter or switch to All Jaipur Branches to browse every service and package."
        onEmptyAction={() => {
          setSearchQuery('');
          setActiveCategory('ALL');
          onSelectBranchFilter('ALL');
        }}
      >
        <div className="rounded-xl border border-[#E2DDD0] bg-white p-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="relative flex-1 max-w-md">
              <Search
                className="w-4 h-4 text-[#4A5D75] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search HbA1c, CBC, Vitamin D3, diet, X-ray..."
                aria-label="Search central services and diagnostic packages"
                className="w-full min-h-[44px] rounded-xl border border-[#D8D0BE] bg-[#F9F7F1] pl-10 pr-3.5 py-2 text-sm text-[#082447] placeholder:text-[#4A5D75]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F3EFE4] rounded-xl border border-[#E2DDD0]">
              <button
                type="button"
                onClick={() => onSelectBranchFilter('ALL')}
                className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                  selectedBranchFilter === 'ALL'
                    ? 'bg-[#082447] text-white'
                    : 'text-[#334E68] hover:text-[#082447]'
                }`}
              >
                All Branches
              </button>
              {BRANCH_DEFINITIONS.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => onSelectBranchFilter(b.id)}
                  className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    selectedBranchFilter === b.id
                      ? 'bg-[#082447] text-white'
                      : 'text-[#334E68] hover:text-[#082447]'
                  }`}
                >
                  {b.locality}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Service categories">
            {CATALOGUE_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setActiveCategory(cat.id)}
                className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                  activeCategory === cat.id
                    ? 'bg-[#082447] text-white border-[#082447]'
                    : 'bg-white text-[#334E68] border-[#D8D0BE] hover:bg-[#F3EFE4]'
                }`}
              >
                {cat.shortLabel}
              </button>
            ))}
          </div>
        </div>

        {filteredItems.length === 0 ? (
          <div className="rounded-xl border border-[#E2DDD0] bg-white p-8 text-center space-y-3">
            <h2 className="text-base font-bold text-[#082447]">No matching services found</h2>
            <p className="text-xs text-[#4A5D75]">
              Note: Laboratory and outsourced imaging tests are scoped to Vaishali Nagar while diagnostic packages and consultations serve both branches.
            </p>
            <Button
              variant="outline"
              onClick={() => {
                setSearchQuery('');
                setActiveCategory('ALL');
                onSelectBranchFilter('ALL');
              }}
            >
              Show All Services
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredItems.map((item) => {
              const isUnverifiedAvail = item.availabilityStatus === 'UNVERIFIED_AVAILABILITY';
              return (
                <article
                  key={item.id}
                  className="rounded-xl border border-[#E2DDD0] bg-white p-5 flex flex-col justify-between gap-4 transition-all duration-300 ease-in-out hover:-translate-y-1 hover:shadow-[0_10px_25px_-5px_rgba(8,36,71,0.12),0_8px_10px_-6px_rgba(8,36,71,0.08)] hover:border-[#082447]/30"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="text-xs font-mono text-[#4A5D75]">
                          {item.id} · {item.branches.map((b) => (b === BranchId.JHOTWARA ? 'Jhotwara' : 'Vaishali Nagar')).join(' & ')}
                        </div>
                        <h2 className="text-base font-bold text-[#082447]">{item.title}</h2>
                      </div>
                      <div className="p-2 rounded-lg bg-[#F3EFE4] text-[#082447] shrink-0">
                        {item.stream === 'DIAGNOSTIC_LAB' ? (
                          <FlaskConical className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <Stethoscope className="w-4 h-4" aria-hidden="true" />
                        )}
                      </div>
                    </div>

                    <p className="text-xs text-[#334E68] leading-relaxed">{item.summary}</p>

                    {item.packageDetails && (
                      <div className="text-xs text-[#334E68] border-t border-[#F3EFE4] pt-2.5">
                        <span className="font-semibold text-[#082447]">
                          Includes {item.packageDetails.contents.length} documented items:
                        </span>{' '}
                        {item.packageDetails.contents.slice(0, 4).join(', ')}
                        {item.packageDetails.contents.length > 4
                          ? ` + ${item.packageDetails.contents.length - 4} more`
                          : ''}
                      </div>
                    )}

                    <div className="flex flex-wrap gap-1.5">
                      {item.isOutsourced && (
                        <StatusChip tone="warning" label="Outsourced Service" />
                      )}
                      {isUnverifiedAvail && (
                        <StatusChip tone="danger" label="Availability Unverified" />
                      )}
                      {item.requiresFastingVsRbsClarification && (
                        <StatusChip tone="navy" label="Clarify Fasting vs RBS" />
                      )}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-[#E2DDD0] flex items-center justify-between gap-3">
                    <div>
                      <div className="text-base font-bold font-mono tabular-nums text-[#082447]">
                        {formatCataloguePrice(item.pricePaise)}
                      </div>
                      <div className="text-[11px] text-[#4A5D75]">{item.priceSourceNote}</div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {item.packageDetails && (
                        <button
                          type="button"
                          onClick={() => openPackage(item)}
                          className="min-h-[40px] px-3 py-1.5 rounded-xl border border-[#D8D0BE] text-xs font-semibold text-[#082447] hover:bg-[#F3EFE4] transition-colors inline-flex items-center gap-1"
                        >
                          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Details</span>
                        </button>
                      )}
                      <Button
                        variant={item.stream === 'DIAGNOSTIC_LAB' ? 'gold' : 'primary'}
                        disabled={isUnverifiedAvail}
                        title={
                          isUnverifiedAvail
                            ? 'PFT equipment availability unverified; blocked until confirmed.'
                            : 'Proceed to schedule slot'
                        }
                        onClick={() => onStartBooking(item)}
                        className="min-h-[40px] px-3.5 py-1.5 text-xs"
                      >
                        {isUnverifiedAvail ? 'Unverified' : 'Book'}
                      </Button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </ScreenStateShell>

      <PackageDetailModal
        pkg={selectedPackage}
        onClose={closePackage}
        onBookNow={(item) => {
          closePackage();
          onStartBooking(item);
        }}
      />
    </div>
  );
}
