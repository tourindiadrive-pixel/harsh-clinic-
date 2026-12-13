import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '../components/shared/Button';
import { formatCataloguePrice } from '../modules/centralCatalogue';
import {
  consultationForCheckout,
  publicBranches,
  publicOfferings,
  publicWindows,
  type Offering,
  type PublicBranch,
  type PublicSlot,
} from '../modules/publicCatalogue';
import {
  loadPendingBookingIntent,
  savePendingBookingIntent,
  type ScreenRegistryEntry,
} from '../modules/screenRegistry';
import { BranchId, type RoleDefinition } from '../types/domain';
import { ClinicEnquiry } from './PublicHomeScreen';
import { BookingFlowScreen } from './BookingFlowScreen';

type Props = {
  route: ScreenRegistryEntry;
  activeRole: RoleDefinition;
  onNavigate: (path: string) => void;
  sessionRef?:string;
  patientBranches: BranchId[];
  selection: BranchId | 'ALL';
  onSelect: (id: BranchId) => void;
};

// Each request has a keyed component lifetime. An old branch response can never
// populate a new branch, even if the requests finish out of order.
function Read<T>({ load, children }: { load: () => Promise<T>; children: (data: T) => ReactNode }) {
  const [request] = useState(() => load);
  const [attempt, retry] = useState(0);
  const [result, set] = useState<{ data: T } | { error: true }>();
  useEffect(() => {
    let current = true;
    request().then(
      (data) => {
        if (current) set({ data });
      },
      () => {
        if (current) set({ error: true });
      },
    );
    return () => {
      current = false;
    };
  }, [request, attempt]);
  if (!result) return <p role="status">Checking the clinic catalogue…</p>;
  if ('error' in result)
    return (
      <div className="space-y-3">
        <p role="alert">We couldn’t verify these details. Please try again.</p>
        <Button
          variant="outline"
          onClick={() => {
            set(undefined);
            retry(attempt + 1);
          }}
        >
          Try again
        </Button>
      </div>
    );
  return children(result.data);
}

function Times({ item, onNavigate }: { item: Offering; onNavigate: Props['onNavigate'] }) {
  const [revision, refresh] = useState(0);
  const choose = (window: PublicSlot) => {
    if (loadPendingBookingIntent()?.reconciliationRequired) return onNavigate('/checkout');
    const slotUtcIso = new Date(window.start_at).toISOString();
    if (Date.parse(slotUtcIso) <= Date.now()) return refresh(revision + 1);
    savePendingBookingIntent({
      mode: 'APPOINTMENT',
      branchId: item.branch_id,
      itemId: item.service_code,
      practitionerId: window.resource_code,
      datePrefix: slotUtcIso.slice(0, 10),
      slotUtcIso,
      familyMemberId: 'fam-self',
      familyMemberLabel: 'Self',
      rebookingConsent: false,
      returnPath: '/checkout',
      savedAtIso: new Date().toISOString(),
    });
    onNavigate('/checkout');
  };
  return (
    <Read key={revision} load={() => publicWindows(item.branch_id, item.service_code)}>
      {(windows) => (
        <div className="space-y-3">
          <p className="text-sm">
            {windows.length
              ? 'Choose a 30-minute visit (IST). Times are not held until revalidated.'
              : 'No open times at this branch.'}
          </p>
          <div className="flex flex-wrap gap-2">
            {windows.map((w) => (
              <Button key={w.slot_id} variant="outline" onClick={() => choose(w)}>
                {new Date(w.start_at).toLocaleString('en-IN', {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                  timeZone: 'Asia/Kolkata',
                })}{' '}
                · {w.remaining_capacity} open
              </Button>
            ))}
          </div>
          <button className="underline text-sm" onClick={() => refresh(revision + 1)}>
            Refresh times
          </button>
        </div>
      )}
    </Read>
  );
}

function List({ items, onNavigate }: { items: Offering[]; onNavigate: Props['onNavigate'] }) {
  const [expanded, open] = useState('');
  const [query, search] = useState('');
  const visible = items.filter((item) => item.title.toLowerCase().includes(query.trim().toLowerCase()));
  if (!items.length) return <p role="status">No published services for this selection.</p>;
  return (
    <div className="space-y-4">
      <input
        type="search"
        className="rounded-xl border border-[#D8D0BE] bg-white p-3 w-full"
        aria-label="Search services"
        placeholder="Search services"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      {!visible.length && <p role="status">No matching services.</p>}
      {visible.map((item) => (
        <article
          key={item.service_code}
          className="rounded-2xl border border-[#E2DDD0] bg-white p-5 space-y-4"
        >
          <div className="flex flex-wrap justify-between gap-3 items-start">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#7A5912]">
                {item.is_package
                  ? 'Diagnostic package'
                  : item.stream === 'DIAGNOSTIC_LAB'
                    ? 'Laboratory test'
                    : 'Consultation'}
                {item.is_outsourced ? ' · Outsourced' : ''}
              </p>
              <h2 className="text-xl font-bold break-words">{item.title}</h2>
              {item.glucose_protocol !== 'NOT_APPLICABLE' && (
                <p>Glucose protocol: {item.glucose_protocol === 'FASTING' ? 'Fasting' : 'Random (RBS)'}</p>
              )}
            </div>
            <strong>{formatCataloguePrice(item.price_paise)}</strong>
          </div>
          {item.consultation ? (
            <>
              <Button onClick={() => open(expanded === item.service_code ? '' : item.service_code)}>
                {expanded === item.service_code ? 'Hide times' : 'View times'}
              </Button>
              {expanded === item.service_code && <Times item={item} onNavigate={onNavigate} />}
            </>
          ) : (
            <Button variant="outline" onClick={() => onNavigate('/support')}>
              Enquire with the clinic
            </Button>
          )}
        </article>
      ))}
    </div>
  );
}

function Storefront({
  branches,
  route,
  onNavigate,
  activeRole,
  sessionRef,
  patientBranches,
  selection,
  onSelect,
}: Props & { branches: PublicBranch[] }) {
  const draft = loadPendingBookingIntent();
  const branch = branches.find((b) => b.id === selection)?.id ?? branches[0]?.id;
  if (!branches.length) return <p role="status">No verified branches are available.</p>;
  if (route.id === 'SCR-SUPPORT') return <ClinicEnquiry verifiedBranches={branches} initialBranch={branch} />;
  if (route.id === 'SCR-CHECKOUT' && !draft)
    return <Button onClick={() => onNavigate('/book')}>Choose a service and time</Button>;
  if (route.id === 'SCR-CHECKOUT' && draft) {
    if (!patientBranches.includes(draft.branchId))
      return <p role="alert">This booking requires patient access at the selected branch.</p>;
    return (
      <Read key={draft.branchId} load={() => publicOfferings(draft.branchId)}>
        {(rows) => {
          const consultation = consultationForCheckout(rows, draft);
          if (!consultation)
            return (
              <div role="alert">
                This service is no longer available.{' '}
                {draft.reconciliationRequired ? (
                  'Contact the clinic before trying another booking.'
                ) : (
                  <Button onClick={() => onNavigate('/book')}>Choose a service</Button>
                )}
              </div>
            );
          return (
            <BookingFlowScreen
              sessionRef={sessionRef}
              consultation={consultation}
              route={route}
              activeRole={activeRole}
              initialBranchId={draft.branchId}
              catalogueItems={[]}
              stepMode="checkout"
              onNavigate={onNavigate}
              onSelectRole={() => {}}
            />
          );
        }}
      </Read>
    );
  }
  const packages = route.id === 'SCR-PACKAGES';
  return (
    <>
      <div className="space-y-2">
        <p className="text-sm font-semibold text-[#7A5912]">Clinic catalogue</p>
        <h1 className="text-3xl font-bold">
          {packages
            ? 'Diagnostic packages'
            : route.id === 'SCR-BRANCHES'
              ? 'Browse by branch'
              : 'Services & appointments'}
        </h1>
        <p className="text-[#334E68]">Select a branch to see its published services and prices.</p>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Branch">
        {branches.map((b) => (
          <Button
            key={b.id}
            variant={branch === b.id ? 'primary' : 'outline'}
            aria-pressed={branch === b.id}
            onClick={() => onSelect(b.id)}
          >
            {b.locality}
          </Button>
        ))}
      </div>
      {draft?.reconciliationRequired && (
        <Button onClick={() => onNavigate('/checkout')}>Resume pending request</Button>
      )}
      <Read key={branch} load={() => publicOfferings(branch)}>
        {(rows) => (
          <List items={packages ? rows.filter((r) => r.is_package) : rows} onNavigate={onNavigate} />
        )}
      </Read>
      {route.id === 'SCR-HOME' && <ClinicEnquiry verifiedBranches={branches} />}
    </>
  );
}

export function PublishedCatalogueScreen(props: Props) {
  return (
    <section className="max-w-5xl min-h-[55vh] mx-auto p-5 sm:p-10 space-y-6">
      <Read load={publicBranches}>{(branches) => <Storefront {...props} branches={branches} />}</Read>
    </section>
  );
}
