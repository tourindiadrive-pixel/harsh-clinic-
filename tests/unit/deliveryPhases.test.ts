import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canRunIndependentUiWork,
  EIGHT_PHASE_WORKFLOW,
  evaluatePhaseExitGate,
  SEPARATELY_APPROVED_OPTIONAL_MODULES,
  validateEightPhaseWorkflow,
} from '../../src/modules/deliveryPhases';

test('eight-phase workflow validates sequential dependencies, non-completion, blockers, and inactive optional extensions', () => {
  const validation = validateEightPhaseWorkflow(EIGHT_PHASE_WORKFLOW);
  assert.equal(validation.valid, true, validation.issues.join('; '));
  assert.equal(EIGHT_PHASE_WORKFLOW.length, 8);
  assert.equal(SEPARATELY_APPROVED_OPTIONAL_MODULES.length, 5);
  assert.ok(
    SEPARATELY_APPROVED_OPTIONAL_MODULES.every(
      (opt) => opt.requiresSeparateApproval && !opt.ownerApproved && !opt.activatedInProduction
    )
  );
});

test('phases cannot be marked complete or merged without actual implementation, exit-gate verification, and owner authorization', () => {
  const phase03 = EIGHT_PHASE_WORKFLOW[2];
  const docsOnly = evaluatePhaseExitGate({
    phase: phase03,
    predecessorExitGatesPassed: true,
    actualImplementationVerified: false,
    exitGateTestsPassed: true,
    ownerAuthorizedMerge: false,
  });
  assert.equal(docsOnly.canMarkComplete, false);
  assert.equal(docsOnly.canMergeToProduction, false);
  assert.ok(docsOnly.blockingReasons.some((r) => r.includes('Actual backend/UI implementation')));

  const unapprovedMerge = evaluatePhaseExitGate({
    phase: phase03,
    predecessorExitGatesPassed: true,
    actualImplementationVerified: true,
    exitGateTestsPassed: true,
    ownerAuthorizedMerge: false,
  });
  assert.equal(unapprovedMerge.canMarkComplete, true);
  assert.equal(unapprovedMerge.canMergeToProduction, false);
});

test('independent UI/contract work stays unblocked while unfinished production features stay fail closed', () => {
  const uiPhases = EIGHT_PHASE_WORKFLOW.slice(0, 7);
  for (const phase of uiPhases) {
    const status = canRunIndependentUiWork(phase);
    assert.equal(status.uiContractWorkAllowed, true);
    assert.equal(status.unfinishedProductionFeaturesActive, false);
  }
});
