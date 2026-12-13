import { useDialog } from './useDialog';
import { AlertCircle, CheckCircle2, FlaskConical, ShieldAlert, X } from 'lucide-react';
import {
  CentralCatalogueItem,
  formatCataloguePrice,
} from '../../modules/centralCatalogue';
import { BRANCH_DEFINITIONS } from '../../modules/moduleRegistry';
import { BranchId } from '../../types/domain';
import { Button } from './Button';
import { StatusChip } from './StatusChip';

interface PackageDetailModalProps {
  pkg: CentralCatalogueItem | null;
  onClose: () => void;
  onBookNow: (item: CentralCatalogueItem) => void;
}

export function PackageDetailModal({
  pkg,
  onClose,
  onBookNow,
}: PackageDetailModalProps) {
  const dialogRef = useDialog(!!pkg, onClose);
  if (!pkg) return null;

  const getBranchLocality = (id: BranchId) =>
    BRANCH_DEFINITIONS.find((b) => b.id === id)?.locality ?? id;

  const details = pkg.packageDetails;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#082447]/60 backdrop-blur-[2px] p-4 overflow-y-auto"
      ref={dialogRef} role="dialog"
      aria-modal="true"
      aria-labelledby="package-detail-title"
    >
      <div className="w-full max-w-2xl rounded-2xl bg-white border border-[#E2DDD0] shadow-[0_10px_28px_-6px_rgba(8,36,71,0.22)] overflow-hidden my-auto">
        <div className="px-6 py-4 bg-[#082447] text-white flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <FlaskConical className="w-5 h-5 text-[#C99A38] shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <div className="text-[11px] font-mono text-[#E2DDD0]">{pkg.id}</div>
              <h2
                id="package-detail-title"
                className="text-base sm:text-lg font-bold text-white truncate"
              >
                {pkg.title}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close package details"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-white/90 hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[82vh] overflow-y-auto">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-[#E2DDD0]">
            <div>
              <div className="text-xs text-[#4A5D75]">
                {details?.targetAudience ?? 'Diagnostic Health Package'}
              </div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#082447]">
                {formatCataloguePrice(pkg.pricePaise)}
              </div>
              <div className="mt-1 text-xs text-[#4A5D75]">{pkg.priceSourceNote}</div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {pkg.requiresFastingVsRbsClarification && !pkg.fastingVsRbsClarified && (
                <StatusChip tone="warning" label="Fasting vs RBS Clarification Pending" />
              )}
              {pkg.isOutsourced && <StatusChip tone="warning" label="Outsourced Partner" />}
              <StatusChip
                tone={pkg.publishedToLiveProd ? 'success' : 'navy'}
                label={
                  pkg.publishedToLiveProd
                    ? 'Confirmed Catalogue Item'
                    : 'Confirm Before Publishing'
                }
              />
            </div>
          </div>

          <p className="text-sm text-[#334E68] leading-relaxed">{pkg.summary}</p>

          {pkg.clarificationNote && (
            <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3.5 text-xs text-[#78350F] flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{pkg.clarificationNote}</span>
            </div>
          )}

          {details && (
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-[#082447]">
                Included Parameters &amp; Contents ({details.contents.length})
              </h3>
              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs text-[#082447]">
                {details.contents.map((item, idx) => (
                  <li
                    key={item}
                    className="flex items-start gap-2 rounded-xl border border-[#E2DDD0] bg-[#F9F7F1] px-3 py-2.5"
                  >
                    <CheckCircle2
                      className="w-4 h-4 text-[#14532D] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span>
                      <strong className="font-mono text-[#7A5912] mr-1">
                        {String(idx + 1).padStart(2, '0')}.
                      </strong>
                      {item}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="rounded-xl border border-[#E2DDD0] bg-[#F9F7F1] p-4 space-y-2 text-xs text-[#334E68]">
            <div>
              <strong className="text-[#082447]">Branch Coverage:</strong>{' '}
              {pkg.branches.map((b) => getBranchLocality(b)).join(' · ')} (availability pending confirmation)
            </div>
            {details && (
              <>
                <div>
                  <strong className="text-[#082447]">Preparation:</strong> {details.fastingNote}
                </div>
                <div>
                  <strong className="text-[#082447]">Reporting:</strong> {details.turnaroundNote}
                </div>
              </>
            )}
            <div className="pt-2 border-t border-[#E2DDD0] flex items-start gap-2 text-[11px]">
              <ShieldAlert className="w-4 h-4 text-[#7A5912] shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Billed under separate Diagnostic Invoice series. Applicable tax rules require accountant sign-off; NABL/ICMR wording omitted until independently verified.
              </span>
            </div>
          </div>

          <div className="pt-2 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-3">
            <Button variant="outline" onClick={onClose}>
              Close Details
            </Button>
            <Button
              variant="gold"
              onClick={() => {
                onClose();
                onBookNow(pkg);
              }}
            >
              Book Now
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
