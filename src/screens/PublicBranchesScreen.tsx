import { Building2, Clock, ExternalLink, MapPin, Phone, ShieldAlert } from 'lucide-react';
import { Button } from '../components/shared/Button';
import { DevelopmentPlaceholderMedia } from '../components/shared/DevelopmentPlaceholderMedia';
import { ScreenStateShell } from '../components/shared/ScreenStateShell';
import { StatusChip } from '../components/shared/StatusChip';
import { CentralCatalogueItem, filterCentralCatalogue } from '../modules/centralCatalogue';
import { BRANCH_DEFINITIONS, ORGANIZATION_PROFILE } from '../modules/moduleRegistry';
import { ScreenRegistryEntry } from '../modules/screenRegistry';
import { BranchId, RoleDefinition, UserRole } from '../types/domain';

interface PublicBranchesScreenProps {
  route: ScreenRegistryEntry;
  catalogueItems: readonly CentralCatalogueItem[];
  activeRole: RoleDefinition;
  onSelectRole: (role: UserRole) => void;
  onNavigate: (path: string) => void;
  onBookAtBranch: (branchId: BranchId) => void;
}

export function PublicBranchesScreen({
  route,
  catalogueItems,
  activeRole,
  onSelectRole,
  onNavigate,
  onBookAtBranch,
}: PublicBranchesScreenProps) {
  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-[#7A5912]">
            Single-Organization Two-Branch Jaipur Care
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-[#082447]">
            {route.title}
          </h1>
          <p className="mt-2 text-sm text-[#334E68] max-w-3xl">
            Verified street addresses for both Jaipur locations. Facility photos, map link association, operating hours, and Vaishali Nagar legal entity confirmation remain pending owner sign-off.
          </p>
        </div>

        <Button variant="primary" onClick={() => onNavigate('/book')}>
          Book at Either Branch
        </Button>
      </div>

      <ScreenStateShell
        route={route}
        activeRole={activeRole}
        onNavigate={onNavigate}
        onSelectRole={onSelectRole}
      >
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {BRANCH_DEFINITIONS.map((branch) => {
            const branchItems = filterCentralCatalogue({
              items: catalogueItems,
              branchScope: branch.id,
            });
            const outsourcedCount = branchItems.filter((i) => i.isOutsourced).length;
            const packageCount = branchItems.filter(
              (i) => i.category === 'DIAGNOSTIC_PACKAGES'
            ).length;

            return (
              <section
                key={branch.id}
                className="rounded-xl border border-[#E2DDD0] bg-white p-6 space-y-5 flex flex-col justify-between"
              >
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-mono text-[#4A5D75]">
                        {branch.code} · {branch.locality}
                      </div>
                      <h2 className="mt-1 text-xl font-bold text-[#082447]">{branch.name}</h2>
                    </div>
                    <StatusChip
                      tone={branch.legalAndServiceAvailabilityConfirmed ? 'success' : 'warning'}
                      label={
                        branch.legalAndServiceAvailabilityConfirmed
                          ? 'Availability Confirmed'
                          : 'Confirmation Pending'
                      }
                    />
                  </div>

                  <DevelopmentPlaceholderMedia
                    kind="facility"
                    label={`${branch.locality} Facility (No Real Photos Published)`}
                    caption="Facility photography withheld until verified real photographs are supplied."
                  />

                  <div className="space-y-3 text-sm text-[#334E68]">
                    <div className="flex items-start gap-2.5">
                      <MapPin className="w-4 h-4 text-[#082447] shrink-0 mt-1" aria-hidden="true" />
                      <div>
                        <div className="font-semibold text-[#082447]">Street Address</div>
                        <p className="text-xs leading-relaxed mt-0.5">{branch.fullAddress}</p>
                      </div>
                    </div>

                    <div className="flex items-start gap-2.5">
                      <Clock className="w-4 h-4 text-[#082447] shrink-0 mt-1" aria-hidden="true" />
                      <div>
                        <div className="font-semibold text-[#082447]">
                          Hours &amp; Capacity Windows
                        </div>
                        <p className="text-xs leading-relaxed mt-0.5">
                          Standard {branch.capacityWindowMinutes}-minute booking windows (IST). Published clinic opening hours awaiting final branch confirmation.
                        </p>
                      </div>
                    </div>

                    <div className="flex items-start gap-2.5">
                      <Building2
                        className="w-4 h-4 text-[#082447] shrink-0 mt-1"
                        aria-hidden="true"
                      />
                      <div>
                        <div className="font-semibold text-[#082447]">Branch Services</div>
                        <p className="text-xs leading-relaxed mt-0.5">
                          {branch.advertisedServicesNote}
                        </p>
                        <p className="text-xs font-mono text-[#082447] mt-1">
                          {branchItems.length} total catalogue items · {packageCount} packages ·{' '}
                          {outsourcedCount} outsourced imaging items
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3.5 text-xs text-[#78350F] flex items-start gap-2.5">
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <div>
                      <strong className="font-semibold">Map Association Unverified:</strong> Supplied map short link (<span className="font-mono">{ORGANIZATION_PROFILE.suppliedMapLink}</span>) is not yet verified to a specific branch; map embed remains disabled until verified.
                    </div>
                  </div>
                </div>

                <div className="pt-4 border-t border-[#E2DDD0] flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-[#334E68] flex items-center gap-1.5 font-mono">
                    <Phone className="w-3.5 h-3.5 text-[#7A5912]" aria-hidden="true" />
                    <span>+91 {ORGANIZATION_PROFILE.flyerPhone}</span>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      disabled
                      title="Verified Google Map link pending branch verification"
                      className="min-h-[40px] px-3 py-1.5 text-xs"
                    >
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Map Verification Pending</span>
                    </Button>
                    <Button
                      variant="primary"
                      onClick={() => onBookAtBranch(branch.id)}
                      className="min-h-[40px] px-4 py-1.5 text-xs"
                    >
                      Book at {branch.locality}
                    </Button>
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      </ScreenStateShell>
    </div>
  );
}
