import { TableCard } from '../components/shared/TableCard';
import {
  CLIENT_RUNTIME_CONFIG,
  FEATURE_FLAGS,
  TARGET_SERVER_ENV_CONTRACT,
} from '../core/config';
import {
  ARCHITECTURE_LAYERS,
  DATABASE_MIGRATION_CONTRACT,
  TARGET_STACK_COMPONENTS,
} from '../core/database';
import {
  CIRCUIT_BREAKER_DEFAULTS,
  DEFAULT_PROVIDER_HTTP_POLICY,
  FASTAPI_ENDPOINT_CONTRACTS,
  PRIVATE_DOCUMENT_POLICY,
  PROPOSED_SLO_TARGETS,
} from '../modules/apiContracts';
import {
  EIGHT_PHASE_WORKFLOW,
  SEPARATELY_APPROVED_OPTIONAL_MODULES,
} from '../modules/deliveryPhases';
import { IMPLEMENTATION_ROADMAP_PHASES } from '../modules/implementationRoadmap';
import { computeSlotCapacity } from '../modules/sharedPolicies';
import {
  DURABLE_WORKER_CONTRACTS,
  PROVIDER_ADAPTER_BOUNDARIES,
} from '../workers/workerContracts';

export function ArchitectureScreen() {
  const sampleSlotCapacity = computeSlotCapacity(15);
  const flagEntries = Object.values(FEATURE_FLAGS);

  return (
    <div className="space-y-8">
      <section className="border border-slate-200 bg-white rounded-md p-6">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div className="max-w-3xl">
            <p className="text-xs font-medium text-slate-500">
              02_Architecture.md + 04_TECHSPEC.md + folder_structures.md · Modular Separation
            </p>
            <h1 className="mt-1.5 text-xl font-bold tracking-tight text-slate-900">
              Target FastAPI, PostgreSQL/Supabase, Redis, Alembic, Cashfree & Render Architecture
            </h1>
            <p className="mt-2 text-xs text-slate-600 leading-relaxed">
              This AI Studio runtime separates layouts, screens, shared UI, core auth/config/errors, shared business policies, API clients, and worker/integration boundaries without duplicating business logic or introducing empty placeholder modules.
            </p>
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-500 shrink-0 lg:text-right space-y-1">
            <div>Env: {CLIENT_RUNTIME_CONFIG.appEnv}</div>
            <div>Timezone: {CLIENT_RUNTIME_CONFIG.businessTimezone}</div>
            <div>DB: {DATABASE_MIGRATION_CONTRACT.engine}</div>
            <div>
              Timeouts: {DEFAULT_PROVIDER_HTTP_POLICY.connectTimeoutMs}ms /{' '}
              {DEFAULT_PROVIDER_HTTP_POLICY.readTimeoutMs}ms
            </div>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="border border-slate-200 bg-white rounded-md p-6">
          <h2 className="text-base font-semibold text-slate-900">
            Fail-Closed Feature Flags & Client Env Validation
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Unconfigured integrations and pending clinical reviews automatically evaluate to disabled.
          </p>
          <div className="mt-4 divide-y divide-slate-200 text-xs">
            {flagEntries.map((flag) => (
              <div key={flag.key} className="py-2.5 flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium text-slate-900">{flag.label}</div>
                  <div className="font-mono text-[11px] text-slate-500">{flag.envVarName}</div>
                </div>
                <div className="text-right shrink-0">
                  <span className="font-mono font-medium text-red-700">
                    {flag.enabled ? 'ENABLED' : 'DISABLED (Fail Closed)'}
                  </span>
                  <div className="text-[11px] text-slate-500">{flag.reason}</div>
                </div>
              </div>
            ))}
          </div>
          {CLIENT_RUNTIME_CONFIG.validationIssues.length > 0 && (
            <div className="mt-4 pt-3 border-t border-slate-200 text-xs text-amber-800 space-y-1">
              {CLIENT_RUNTIME_CONFIG.validationIssues.map((issue) => (
                <div key={issue}>· {issue}</div>
              ))}
            </div>
          )}
        </section>

        <section className="border border-slate-200 bg-white rounded-md p-6">
          <h2 className="text-base font-semibold text-slate-900">
            Technical Standards, Migrations & Proposed Unmeasured SLOs
          </h2>
          <p className="mt-1 text-xs text-slate-500">{PROPOSED_SLO_TARGETS.claimStatusNote}</p>
          <div className="mt-4 space-y-3 text-xs text-slate-700">
            <div className="flex items-center justify-between py-1.5 border-b border-slate-200">
              <span>Slot Capacity (15m avg / 30m window)</span>
              <span className="font-mono tabular-nums text-slate-900">
                floor(30/15) = {sampleSlotCapacity.capacityPerWindow} slots
              </span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-slate-200">
              <span>Alembic Migration Policy</span>
              <span className="font-mono text-slate-900">
                {DATABASE_MIGRATION_CONTRACT.migrationLifecycle.join(' → ')}
              </span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-slate-200">
              <span>Private PDFs (Outside Public Static)</span>
              <span className="font-mono tabular-nums text-slate-900">
                Escaped · No Remote Fetch · TTL {PRIVATE_DOCUMENT_POLICY.signedUrlTtlSeconds}s
              </span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-slate-200">
              <span>Circuit Breakers</span>
              <span className="font-mono tabular-nums text-slate-900">
                {CIRCUIT_BREAKER_DEFAULTS.map((cb) => `${cb.providerName}:${cb.currentState}`).join(' · ')}
              </span>
            </div>
            <div className="flex items-center justify-between py-1.5">
              <span>Proposed SLOs (Unmeasured)</span>
              <span className="font-mono tabular-nums text-slate-900">
                Read &lt;{PROPOSED_SLO_TARGETS.readP95MsTarget}ms · Mut &lt;{PROPOSED_SLO_TARGETS.mutationP95MsExcludingCheckoutTarget}ms · {PROPOSED_SLO_TARGETS.monthlyAvailabilityTargetPct}%
              </span>
            </div>
          </div>
        </section>
      </div>

      <TableCard
        title="Server-Side Environment Contract (Zero Browser Secrets)"
        subtitle="Required environment keys for the target FastAPI + Render backend; never exposed to Vite browser bundles."
        rightMeta={`${TARGET_SERVER_ENV_CONTRACT.length} Server Keys`}
      >
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
              <th className="py-2.5 px-6 whitespace-nowrap">Env Key</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Layer</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Browser Exposed</th>
              <th className="py-2.5 px-6">Purpose</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-xs">
            {TARGET_SERVER_ENV_CONTRACT.map((envVar) => (
              <tr key={envVar.key} className="hover:bg-slate-50/70">
                <td className="py-2.5 px-6 font-mono text-slate-900 whitespace-nowrap">
                  {envVar.key}
                </td>
                <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap">
                  {envVar.layer}
                </td>
                <td className="py-2.5 px-4 font-mono text-emerald-700 whitespace-nowrap">
                  {envVar.browserExposed ? 'YES' : 'NEVER (Server Only)'}
                </td>
                <td className="py-2.5 px-6 text-slate-600">{envVar.description}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableCard>

      <TableCard
        title="Separated Modular Architecture Boundaries (7 Layers)"
        subtitle="Runtime-adapted layout mapping to folder_structures.md without duplicate files or empty placeholder modules."
        rightMeta={`${ARCHITECTURE_LAYERS.length} Layers`}
      >
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
              <th className="py-2.5 px-6 whitespace-nowrap">Layer</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Target Stack</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Target / Runtime Path</th>
              <th className="py-2.5 px-4">Strict Boundary Rule</th>
              <th className="py-2.5 px-6">AI Studio Sandbox State</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-xs">
            {ARCHITECTURE_LAYERS.map((layer) => (
              <tr key={layer.id} className="hover:bg-slate-50/70">
                <td className="py-3 px-6 font-medium text-slate-900 whitespace-nowrap">
                  {layer.layerName}
                </td>
                <td className="py-3 px-4 text-slate-700">{layer.targetStack}</td>
                <td className="py-3 px-4 font-mono text-slate-600">{layer.targetRepoPath}</td>
                <td className="py-3 px-4 text-slate-600">{layer.strictBoundaryRule}</td>
                <td className="py-3 px-6 text-slate-700">{layer.aiStudioPrototypeState}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableCard>

      <TableCard
        title="9-Phase Implementation Roadmap (Prototype Work vs. Real Backend)"
        subtitle="Converted from 07_IMPLEMENTATIONPLAN.md — maps existing files, missing backend modules, additive migrations, API requirements, verification gates, and rollback plans."
        rightMeta={`${IMPLEMENTATION_ROADMAP_PHASES.length} Phases`}
      >
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
              <th className="py-2.5 px-6 whitespace-nowrap">Phase & Deps</th>
              <th className="py-2.5 px-4">Prototype vs. Real Backend State</th>
              <th className="py-2.5 px-4">Additive Migrations & APIs</th>
              <th className="py-2.5 px-6">Verification Gate & Rollback Plan</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-xs">
            {IMPLEMENTATION_ROADMAP_PHASES.map((phase) => (
              <tr key={phase.id} className="hover:bg-slate-50/70">
                <td className="py-3 px-6 align-top whitespace-nowrap">
                  <div className="font-mono font-semibold text-slate-900">{phase.id}</div>
                  <div className="mt-0.5 text-[11px] font-mono text-slate-500">
                    Deps:{' '}
                    {phase.dependsOnPhaseIds.length > 0
                      ? phase.dependsOnPhaseIds.join(', ')
                      : 'Baseline'}
                  </div>
                  <div className="mt-0.5 text-[11px] font-mono text-slate-500">
                    Backlog: {phase.backlogIds.join(', ')}
                  </div>
                </td>
                <td className="py-3 px-4 align-top">
                  <div className="font-medium text-slate-900">{phase.title}</div>
                  <div className="mt-1 text-[11px] text-emerald-700">
                    Prototype ({phase.existingPrototypeFiles.length} files):{' '}
                    {phase.existingPrototypeFiles.join(', ')}
                  </div>
                  <div className="mt-0.5 text-[11px] text-amber-700">
                    Real Backend (Not Started): {phase.missingTargetModules.join('; ')}
                  </div>
                </td>
                <td className="py-3 px-4 align-top text-slate-600">
                  <div>{phase.additiveMigrations}</div>
                  <div className="mt-1 text-[11px] font-mono text-slate-500">
                    APIs: {phase.apiRequirements}
                  </div>
                </td>
                <td className="py-3 px-6 align-top text-slate-600">
                  <div>
                    <strong className="font-medium text-slate-800">Gate:</strong>{' '}
                    {phase.verificationGate}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    Rollback: {phase.rollbackPlan}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableCard>

      <TableCard
        title="Eight-Phase Delivery Workflow (09_Phases.md · Sequential Exit Gates)"
        subtitle={`Independent UI/test work enabled via contracts; unfinished backend features remain fail-closed · Separately approved optional extensions (inactive): ${SEPARATELY_APPROVED_OPTIONAL_MODULES.map((m) => m.name).join(', ')}`}
        rightMeta={`${EIGHT_PHASE_WORKFLOW.length} Phases · None Complete`}
      >
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
              <th className="py-2.5 px-6 whitespace-nowrap">Phase & Seq Dep</th>
              <th className="py-2.5 px-4">Deliverables</th>
              <th className="py-2.5 px-4">Acceptance Tests & Parallel UI</th>
              <th className="py-2.5 px-6">Exit Gate & Blockers</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-xs">
            {EIGHT_PHASE_WORKFLOW.map((phase) => (
              <tr key={phase.id} className="hover:bg-slate-50/70">
                <td className="py-3 px-6 align-top whitespace-nowrap">
                  <div className="font-mono font-semibold text-slate-900">{phase.title}</div>
                  <div className="mt-0.5 text-[11px] font-mono text-slate-500">
                    Dep:{' '}
                    {phase.dependsOnPhaseIds.length > 0
                      ? phase.dependsOnPhaseIds.join(', ')
                      : 'Baseline'}
                  </div>
                  <div className="mt-0.5 text-[11px] font-mono text-red-700">
                    {phase.verifiedImplementationComplete ? 'Complete' : 'Incomplete (Gated)'}
                  </div>
                </td>
                <td className="py-3 px-4 align-top text-slate-700">
                  <ul className="space-y-0.5 text-[11px]">
                    {phase.deliverables.map((d) => (
                      <li key={d}>· {d}</li>
                    ))}
                  </ul>
                </td>
                <td className="py-3 px-4 align-top text-slate-600">
                  <div className="text-[11px] font-medium text-slate-800">
                    {phase.parallelUiContractTrackAllowed
                      ? 'Parallel UI/Contract Track Allowed'
                      : 'Sequential Release Gate Only'}
                  </div>
                  <ul className="mt-0.5 space-y-0.5 text-[11px]">
                    {phase.acceptanceTests.map((t) => (
                      <li key={t}>· {t}</li>
                    ))}
                  </ul>
                </td>
                <td className="py-3 px-6 align-top text-slate-600">
                  <div className="font-medium text-slate-900">Gate: {phase.exitGate}</div>
                  <div className="mt-1 text-[11px] text-amber-700">
                    Blockers: {phase.blockers.join(' ')}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableCard>

      <TableCard
        title="Shared FastAPI Endpoint & SSE Contracts (Zero Duplicate Business Logic)"
        subtitle="All channels—Public Web, Staff/Doctor/Admin, Voice, and WhatsApp—route through the same FastAPI service modules."
        rightMeta={`${FASTAPI_ENDPOINT_CONTRACTS.length} Endpoints`}
      >
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
              <th className="py-2.5 px-6 whitespace-nowrap">Method & Path</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Module</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Cache Policy</th>
              <th className="py-2.5 px-4 whitespace-nowrap">Shared Channels</th>
              <th className="py-2.5 px-6">Contract Behavior</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-xs">
            {FASTAPI_ENDPOINT_CONTRACTS.map((ep) => (
              <tr key={ep.id} className="hover:bg-slate-50/70">
                <td className="py-3 px-6 font-mono text-slate-900 whitespace-nowrap">
                  {ep.method} {ep.path}
                </td>
                <td className="py-3 px-4 font-mono text-slate-700 whitespace-nowrap">
                  {ep.serviceModule}
                </td>
                <td className="py-3 px-4 font-mono text-slate-600 whitespace-nowrap">
                  {ep.cachePolicy === 'REDIS_PUBLIC_CATALOGUE_COMMIT_INVALIDATED'
                    ? 'Redis Public Cache'
                    : 'No Public Cache'}
                </td>
                <td className="py-3 px-4 text-slate-600">
                  {ep.sharedAcrossChannels.join(', ')}
                </td>
                <td className="py-3 px-6 text-slate-600">{ep.summary}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableCard>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="border border-slate-200 bg-white rounded-md p-6">
          <h2 className="text-base font-semibold text-slate-900">
            Preserved Target Infrastructure Stack
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            No extra services added without measured need; dev/staging/prod credentials remain separated.
          </p>
          <div className="mt-4 divide-y divide-slate-200">
            {TARGET_STACK_COMPONENTS.map((item) => (
              <div key={item.id} className="py-3 first:pt-0 last:pb-0">
                <div className="flex items-center justify-between gap-4 text-xs">
                  <span className="font-semibold text-slate-900">{item.component}</span>
                  <span className="font-mono text-slate-500 shrink-0">{item.deploymentTarget}</span>
                </div>
                <p className="mt-1 text-xs text-slate-600">{item.invariant}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="border border-slate-200 bg-white rounded-md p-6">
          <h2 className="text-base font-semibold text-slate-900">
            Durable Workers & Separated Provider Adapters
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Worker leases + SKIP LOCKED + dead-lettering; provider adapters isolated from business rules.
          </p>
          <div className="mt-4 divide-y divide-slate-200">
            {DURABLE_WORKER_CONTRACTS.map((job) => (
              <div key={job.jobType} className="py-2.5 first:pt-0">
                <div className="flex items-center justify-between gap-4 text-xs">
                  <span className="font-mono font-semibold text-slate-900">{job.jobType}</span>
                  <span className="font-mono tabular-nums text-slate-500 shrink-0">
                    {job.workerModule} · Retries: {job.maxRetries}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-600">{job.transactionalGuarantee}</p>
              </div>
            ))}
            {PROVIDER_ADAPTER_BOUNDARIES.map((adapter) => (
              <div key={adapter.adapterId} className="py-2.5 last:pb-0">
                <div className="flex items-center justify-between gap-4 text-xs">
                  <span className="font-mono font-semibold text-slate-900">{adapter.adapterId}</span>
                  <span className="font-mono text-slate-500 shrink-0">{adapter.targetPath}</span>
                </div>
                <p className="mt-0.5 text-xs text-slate-600">{adapter.notes}</p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
