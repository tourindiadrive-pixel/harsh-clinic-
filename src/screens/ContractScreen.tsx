import { TableCard } from '../components/shared/TableCard';
import {
  DELIVERY_BACKLOG,
  DELIVERY_MEASUREMENT_AND_COST_POLICY,
} from '../modules/deliveryBacklog';
import {
  CENTRALIZED_DOMAIN_POLICIES,
  CENTRALIZED_POLICY_CONFIG,
} from '../modules/policyEngine';
import { SEVEN_SCENARIO_SAFEGUARDS } from '../modules/safeguards';

const ACTIVE_BLOCKERS = [
  {
    code: 'BLK-01',
    title: 'Missing Existing PATHLAB & FastAPI Backend Repository',
    impact: 'High',
    detail:
      'No PATHLAB rev 1.1 source code, Alembic migrations, or git history exists here, and this AI Studio Node/Vite sandbox cannot run FastAPI/PostgreSQL/Redis.',
  },
  {
    code: 'BLK-02',
    title: 'Unverified Vaishali Nagar Legal Entity & Map Association',
    impact: 'High',
    detail:
      'PRECURE Diagnostic Centre is advertised at Vaishali Nagar (Shop No. 2, Park Sundaram Apartment); legal entity, branch service availability, and map link (g.co/kgs/S6xTde) branch association remain unverified.',
  },
  {
    code: 'BLK-03',
    title: 'Unprovisioned PostgreSQL, Redis, Cashfree, Brevo & Storage',
    impact: 'Medium',
    detail:
      'Managed PostgreSQL/Supabase, Redis, Cashfree keys/webhooks, Brevo (Email/WhatsApp/SMS), private object storage, and accountant-approved tax rates are not configured.',
  },
  {
    code: 'BLK-04',
    title: 'Unsupported Production Audit Proof in Sandbox',
    impact: 'High',
    detail:
      'Real PostgreSQL concurrency locks, ASGI exception middleware, live Cashfree webhook event contract drills, CI SBOM/dependency scans, load tests, and backup/restore drills cannot run inside the browser preview runtime.',
  },
];

export function ContractScreen() {
  return (
    <div className="space-y-8">
      <TableCard
        title="Centralized Domain Policy Contracts (06_RULES.md)"
        subtitle="Single canonical policy source in src/modules/policyEngine.ts — zero duplicated policy definitions across screens"
        rightMeta={`${CENTRALIZED_DOMAIN_POLICIES.length} Policies`}
      >
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
              <th className="py-2.5 px-6 whitespace-nowrap">Policy ID</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Policy</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Contract Specification</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Governance Status</th>
              <th className="py-2.5 px-6">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-xs">
            {CENTRALIZED_DOMAIN_POLICIES.map((rule) => (
              <tr key={rule.id} className="hover:bg-slate-50/70">
                <td className="py-3 px-6 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                  {rule.id}
                </td>
                <td className="py-3 px-4 font-medium text-slate-900 whitespace-nowrap">
                  {rule.title}
                </td>
                <td className="py-3 px-4 font-mono text-slate-700 whitespace-nowrap">
                  {rule.contractValue}
                </td>
                <td
                  className={`py-3 px-4 font-medium whitespace-nowrap ${
                    rule.status === 'LOCKED_IN_CONTRACT'
                      ? 'text-emerald-700'
                      : rule.status === 'PENDING_OWNER_APPROVAL'
                        ? 'text-amber-700'
                        : 'text-red-700'
                  }`}
                >
                  {rule.status === 'LOCKED_IN_CONTRACT'
                    ? 'Locked in Contract'
                    : rule.status === 'PENDING_OWNER_APPROVAL'
                      ? 'Pending Approval / Config'
                      : 'Blocked (External Provider)'}
                </td>
                <td className="py-3 px-6 text-slate-600">{rule.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableCard>

      <TableCard
        title="Seven-Scenario Engineering Safeguards & Release Audit (R1–R7)"
        subtitle="Reusable prototype guards verified by unit/security tests; target production FastAPI/PostgreSQL controls remain NOT VERIFIED until repo provisioning."
        rightMeta="7 Scenarios · Prod Release Blocked"
      >
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
              <th className="py-2.5 px-6 whitespace-nowrap">ID</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Failure Scenario</th>
              <th className="py-2.5 px-4">Prototype Safeguard Module</th>
              <th className="py-2.5 px-4">Required Production Control</th>
              <th className="py-2.5 px-6">Sandbox Verification & Blocker</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-xs">
            {SEVEN_SCENARIO_SAFEGUARDS.map((item) => (
              <tr key={item.id} className="hover:bg-slate-50/70">
                <td className="py-3 px-6 font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                  {item.id}
                </td>
                <td className="py-3 px-4 font-medium text-slate-900">{item.scenario}</td>
                <td className="py-3 px-4 font-mono text-slate-600">
                  {item.prototypeSafeguardPath}
                </td>
                <td className="py-3 px-4 text-slate-600">{item.targetProductionControl}</td>
                <td className="py-3 px-6 text-slate-700">
                  <span className="block font-medium text-amber-700">
                    Prototype Verified · Prod Not Verified
                  </span>
                  <span className="block text-[11px] text-slate-500 mt-0.5">
                    Unsupported here: {item.unsupportedInSandbox}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableCard>

      <TableCard
        title="Dependency-Based Delivery Backlog (P0 → P1 → P2 · Plan.md)"
        subtitle={`P0 reliability & financial integrity first · P1 storefront/CRM/notifications · P2 AI voice & optional modules behind fail-closed feature flags · Consent required for patient marketing analytics`}
        rightMeta={`${DELIVERY_BACKLOG.length} Backlog Items`}
      >
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
              <th className="py-2.5 px-6 whitespace-nowrap">Priority & ID</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Stage & Modules</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Depends On & Flag</th>
              <th className="py-2.5 px-6">Scope & Acceptance Criteria</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-xs">
            {DELIVERY_BACKLOG.map((item) => (
              <tr key={item.id} className="hover:bg-slate-50/70">
                <td className="py-3 px-6 font-mono tabular-nums whitespace-nowrap align-top">
                  <span
                    className={`font-semibold ${
                      item.priority === 'P0'
                        ? 'text-red-700'
                        : item.priority === 'P1'
                          ? 'text-slate-900'
                          : 'text-amber-700'
                    }`}
                  >
                    {item.priority}
                  </span>{' '}
                  · {item.id}
                </td>
                <td className="py-3 px-4 whitespace-nowrap align-top">
                  <div className="font-mono text-slate-700">{item.stage}</div>
                  <div className="mt-0.5 text-[11px] font-mono text-slate-500">
                    {item.moduleIds.join(', ')}
                  </div>
                </td>
                <td className="py-3 px-4 font-mono text-slate-600 whitespace-nowrap align-top">
                  <div>
                    Deps:{' '}
                    {item.dependsOnIds.length > 0 ? item.dependsOnIds.join(', ') : 'None (Start)'}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    {item.featureFlagKey ? `Flag: ${item.featureFlagKey} (Off)` : 'No Flag Gate'}
                    {item.ownerApprovalRequired ? ' · Owner Gate' : ''}
                  </div>
                </td>
                <td className="py-3 px-6 text-slate-700 align-top">
                  <div className="font-medium text-slate-900">{item.title}</div>
                  <ul className="mt-1 space-y-0.5 text-[11px] text-slate-600">
                    {item.acceptanceCriteria.map((ac) => (
                      <li key={ac}>· {ac}</li>
                    ))}
                  </ul>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableCard>

      <TableCard
        title="Configurable Unresolved Business Decisions (Blocked From Production Activation)"
        subtitle={`Cost reuse & owner approval gates · Metrics: ${DELIVERY_MEASUREMENT_AND_COST_POLICY.measuredMetrics.join(', ')}`}
        rightMeta={`${CENTRALIZED_POLICY_CONFIG.unresolvedDecisions.length} Blocked Decisions`}
      >
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
              <th className="py-2.5 px-6 whitespace-nowrap">Decision ID</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Topic</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Approval Gate</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Prod Activation</th>
              <th className="py-2.5 px-6">Proposed Config & Blocking Reason</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-xs">
            {CENTRALIZED_POLICY_CONFIG.unresolvedDecisions.map((dec) => (
              <tr key={dec.id} className="hover:bg-slate-50/70">
                <td className="py-3 px-6 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                  {dec.id}
                </td>
                <td className="py-3 px-4 font-medium text-slate-900 whitespace-nowrap">
                  {dec.title}
                </td>
                <td className="py-3 px-4 font-mono text-amber-700 whitespace-nowrap">
                  {dec.approvalStatus}
                </td>
                <td className="py-3 px-4 font-mono text-red-700 whitespace-nowrap">
                  {dec.productionActivationBlocked ? 'BLOCKED' : 'ALLOWED'}
                </td>
                <td className="py-3 px-6 text-slate-600">
                  <strong className="font-medium text-slate-800">{dec.proposedConfiguration}</strong> —{' '}
                  {dec.blockingReason}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableCard>

      <section className="border border-slate-200 bg-white rounded-md p-6">
        <h2 className="text-base font-semibold text-slate-900">
          Active Blockers & Unverified Profile / Runtime Items
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          Items requiring legacy code, provider setup, owner verification, or target infrastructure before release.
        </p>
        <div className="mt-4 grid grid-cols-1 lg:grid-cols-2 gap-6">
          {ACTIVE_BLOCKERS.map((blocker) => (
            <div key={blocker.code} className="border border-slate-200 rounded-md p-4">
              <div className="flex items-center justify-between gap-4 text-xs">
                <span className="font-semibold text-slate-900">
                  {blocker.code} · {blocker.title}
                </span>
                <span className="font-mono text-red-700 shrink-0">Impact: {blocker.impact}</span>
              </div>
              <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">{blocker.detail}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
