/**
 * Dynamic escalation policy tests.
 *
 * These tests use mocked catalogs and deterministic fixtures. They qualify ADK
 * escalation lifecycle policy only. They are NOT Codex runtime qualification.
 *
 * Label: POLICY TESTS — NOT REAL RUNTIME QUALIFICATION
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  DYNAMIC_ESCALATION_CAPABILITY,
  attachEscalationAudit,
  computeRemainingBudget,
  createEmptyEscalationState,
  createEscalationAuditRecord,
  createEscalationHistoryEntry,
  decideEscalation,
  ensureEscalationState,
  isDynamicEscalationEnabled,
  mergeEscalationOverrides,
  recordEscalationDecision,
  requiredDynamicEscalationDependenciesPresent,
  validateEscalationAuditRecord,
  validateEscalationPolicy,
} from './lib/escalation-engine.mjs';
import { selectModelAndEffort } from './lib/model-routing.mjs';
import { createProvenanceRecord, UNAVAILABLE } from './lib/handoff-integrity.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const escalationPolicyPath = path.join(root, 'ai', 'core', 'escalation-engine.json');
const routingPolicyPath = path.join(root, 'ai', 'core', 'model-routing.json');

let failed = false;

function check(name, actual, expected) {
  const passed = Object.is(actual, expected) || JSON.stringify(actual) === JSON.stringify(expected);
  console.log('ESCALATION-TEST', name, passed ? 'PASS' : 'FAIL');
  if (!passed) {
    console.log('  EXPECTED', expected);
    console.log('  ACTUAL  ', actual);
    failed = true;
  }
}

function checkTrue(name, value) {
  check(name, Boolean(value), true);
}

function checkFalse(name, value) {
  check(name, Boolean(value), false);
}

function clone(value) {
  return structuredClone(value);
}

const escalationPolicy = JSON.parse(fs.readFileSync(escalationPolicyPath, 'utf8'));
const routingPolicy = JSON.parse(fs.readFileSync(routingPolicyPath, 'utf8'));

const catalog = [
  { id: 'gpt-6-sol', available: true, capabilities: ['reasoning', 'code-edit', 'diff-review', 'repository-analysis', 'command-execution-planning', 'ui-accessibility-review', 'independent-verification'] },
  { id: 'gpt-6-luna', available: true, capabilities: ['reasoning', 'code-edit', 'diff-review', 'repository-analysis', 'command-execution-planning', 'ui-accessibility-review', 'independent-verification'] },
];

const unavailablePrimaryCatalog = [
  { id: 'gpt-6-sol', available: false, capabilities: ['reasoning', 'code-edit'] },
  { id: 'gpt-6-luna', available: true, capabilities: ['reasoning', 'code-edit'] },
];

console.log('POLICY TESTS — NOT REAL RUNTIME QUALIFICATION');
console.log('NOT VERIFIED — CODEX RUNTIME UNAVAILABLE');

check('valid-escalation-policy', validateEscalationPolicy(escalationPolicy).length, 0);

const badPolicy = clone(escalationPolicy);
badPolicy.budgets.maxAttemptsPerStage = 0;
checkTrue(
  'invalid-budget-rejected',
  validateEscalationPolicy(badPolicy).some((error) => error.includes('maxAttemptsPerStage'))
);

const baseRoute = selectModelAndEffort({
  policy: routingPolicy,
  agentId: 'implementer',
  catalog,
  complexitySignals: [],
});

function decide(overrides = {}) {
  return decideEscalation({
    policy: escalationPolicy,
    routingPolicy,
    agentId: 'implementer',
    stageId: 'implementer',
    routingDecision: baseRoute,
    attemptNumber: 1,
    escalationHistory: [],
    stageResult: 'PASS',
    findings: [],
    evidenceRefs: ['ev-1'],
    evidenceTriggers: [],
    failureCategory: 'none',
    catalog,
    capabilityEnabled: true,
    ...overrides,
  });
}

// No escalation when evidence is sufficient
const noEsc = decide();
check('no-escalation-when-evidence-sufficient', noEsc.decision, 'NO_ESCALATION');
check('no-escalation-reason', noEsc.reasonCode, 'evidence-sufficient');
checkFalse('no-escalation-requires-invocation', noEsc.requiresNewInvocation);

// Complexity-triggered escalation
const complexityEsc = decide({
  stageResult: 'FAIL',
  complexitySignals: ['security-sensitive'],
  failureCategory: 'none',
  evidenceRefs: ['ev-security'],
});
check('complexity-triggered-escalation', complexityEsc.decision, 'ESCALATE');
check('complexity-triggered-reason', complexityEsc.reasonCode, 'complexity-trigger');
checkTrue('complexity-triggered-new-invocation', complexityEsc.requiresNewInvocation);
checkTrue('complexity-triggered-is-escalation', complexityEsc.isEscalation);
check('complexity-triggered-proposed-effort', complexityEsc.proposedEffort, 'high');

// Evidence-triggered escalation
const evidenceEsc = decide({
  stageResult: 'FAIL',
  evidenceTriggers: ['contradictory-evidence'],
  evidenceRefs: ['ev-a', 'ev-b'],
});
check('evidence-triggered-escalation', evidenceEsc.decision, 'ESCALATE');
check('evidence-triggered-reason', evidenceEsc.reasonCode, 'evidence-trigger');
checkTrue('evidence-triggered-new-invocation', evidenceEsc.requiresNewInvocation);

// Repeated failure escalation
const repeatedEsc = decide({
  stageResult: 'FAIL',
  evidenceTriggers: ['repeated-implementation-failure'],
  attemptNumber: 2,
  escalationHistory: [
    {
      stageId: 'implementer',
      decisionType: 'RETRY_SAME_ROUTE',
      reasonCode: 'retry-operation-failed',
    },
  ],
});
check('repeated-failure-escalation', repeatedEsc.decision, 'ESCALATE');
check('repeated-failure-reason', repeatedEsc.reasonCode, 'repeated-failure');

// Unavailable model fallback versus complexity escalation
const fallbackRoute = selectModelAndEffort({
  policy: routingPolicy,
  agentId: 'implementer',
  catalog: unavailablePrimaryCatalog,
  complexitySignals: [],
});
checkTrue('fixture-fallback-used', fallbackRoute.fallbackUsed);
const fallbackOnly = decide({
  routingDecision: fallbackRoute,
  stageResult: 'PASS',
});
check('fallback-is-not-escalation', fallbackOnly.decision, 'NO_ESCALATION');
check('fallback-reason-code', fallbackOnly.reasonCode, 'model-unavailable-fallback');
check('fallback-event-kind', fallbackOnly.eventKind, 'fallback');
checkTrue('fallback-flag', fallbackOnly.isModelFallback);
checkFalse('fallback-is-escalation-flag', fallbackOnly.isEscalation);

const fallbackPlusComplexity = decide({
  routingDecision: fallbackRoute,
  stageResult: 'FAIL',
  complexitySignals: ['cross-module-impact'],
});
check('fallback-plus-complexity-escalates', fallbackPlusComplexity.decision, 'ESCALATE');
check('fallback-plus-complexity-event', fallbackPlusComplexity.eventKind, 'escalation');

// Retry without model escalation
const retry = decide({
  stageResult: 'FAIL',
  failureCategory: 'operation-failed',
  evidenceChanged: true,
  evidenceRefs: ['ev-retry-1'],
});
check('retry-without-model-escalation', retry.decision, 'RETRY_SAME_ROUTE');
check('retry-reason', retry.reasonCode, 'retry-operation-failed');
check('retry-proposed-model', retry.proposedModel, baseRoute.resolvedModel);
checkTrue('retry-requires-new-invocation', retry.requiresNewInvocation);
checkFalse('retry-is-escalation', retry.isEscalation);

// Rework-required
const rework = decide({
  stageResult: 'FAIL',
  failureCategory: 'implementation-defect',
  evidenceRefs: ['defect-1'],
});
check('rework-required-decision', rework.decision, 'REWORK_REQUIRED');
check('rework-reason', rework.reasonCode, 'rework-defect-found');
check('rework-orchestration-hint', rework.orchestrationHint.type, 'authorize-rework');
checkFalse('rework-is-escalation', rework.isEscalation);

// Missing user input → BLOCKED
const missingInput = decide({
  stageResult: 'BLOCKED',
  failureCategory: 'missing-user-input',
});
check('missing-user-input-blocked', missingInput.decision, 'BLOCKED');
check('missing-user-input-reason', missingInput.reasonCode, 'missing-user-input');

// Missing permissions → BLOCKED
const missingPerms = decide({
  failureCategory: 'missing-permissions',
  stageResult: 'BLOCKED',
});
check('missing-permissions-blocked', missingPerms.decision, 'BLOCKED');
check('missing-permissions-reason', missingPerms.reasonCode, 'missing-permissions');

// Runtime unavailable → BLOCKED
const runtimeBlocked = decide({
  failureCategory: 'runtime-unavailable',
  stageResult: 'BLOCKED',
});
check('runtime-unavailable-blocked', runtimeBlocked.decision, 'BLOCKED');
check('runtime-unavailable-reason', runtimeBlocked.reasonCode, 'runtime-unavailable');

// Existing baseline test failures
const baseline = decide({
  stageResult: 'FAIL',
  failureCategory: 'baseline-preexisting',
  evidenceRefs: ['baseline-suite'],
});
check('baseline-failure-no-escalation', baseline.decision, 'NO_ESCALATION');
check('baseline-failure-reason', baseline.reasonCode, 'baseline-failure-no-regression');

// Maximum stage attempts
const maxAttempts = decide({
  attemptNumber: 4,
  escalationHistory: [
    { stageId: 'implementer', decisionType: 'RETRY_SAME_ROUTE' },
    { stageId: 'implementer', decisionType: 'RETRY_SAME_ROUTE' },
    { stageId: 'implementer', decisionType: 'RETRY_SAME_ROUTE' },
  ],
  stageResult: 'FAIL',
  failureCategory: 'operation-failed',
  evidenceChanged: true,
});
check('max-stage-attempts-blocked', maxAttempts.decision, 'BLOCKED');
check('max-stage-attempts-reason', maxAttempts.reasonCode, 'max-stage-attempts');

// Maximum escalation count
const maxEscalations = decide({
  stageResult: 'FAIL',
  complexitySignals: ['security-sensitive'],
  escalationHistory: [
    { stageId: 'implementer', decisionType: 'ESCALATE' },
    { stageId: 'implementer', decisionType: 'ESCALATE' },
  ],
});
check('max-escalation-count-blocked', maxEscalations.decision, 'BLOCKED');
check('max-escalation-count-reason', maxEscalations.reasonCode, 'max-model-escalations-stage');

const maxTaskEscalations = decide({
  stageResult: 'FAIL',
  complexitySignals: ['security-sensitive'],
  escalationHistory: [
    { stageId: 'code-reviewer', decisionType: 'ESCALATE' },
    { stageId: 'test-engineer', decisionType: 'ESCALATE' },
    { stageId: 'ui-reviewer', decisionType: 'ESCALATE' },
    { stageId: 'task-investigator', decisionType: 'ESCALATE' },
  ],
  budgetOverrides: {
    maxModelEscalationsPerStage: 5,
    maxTotalEscalationsPerTask: 4,
  },
});
check('max-total-escalations-blocked', maxTaskEscalations.decision, 'BLOCKED');
check('max-total-escalations-reason', maxTaskEscalations.reasonCode, 'max-total-escalations-task');

// Repeated identical route rejection
const priorEsc = decide({
  stageResult: 'FAIL',
  complexitySignals: ['security-sensitive'],
  evidenceRefs: ['same-ev'],
  newAttemptId: 'attempt-1',
});
const historyEntry = createEscalationHistoryEntry(priorEsc, {
  attemptId: 'attempt-1',
  stageId: 'implementer',
  evidenceFingerprintValue: 'same-ev',
});
const repeatedIdentical = decide({
  stageResult: 'FAIL',
  complexitySignals: ['security-sensitive'],
  evidenceRefs: ['same-ev'],
  evidenceChanged: false,
  authorizeIdenticalRouteRetry: false,
  escalationHistory: [historyEntry],
  attemptNumber: 2,
  previousAttemptId: 'attempt-1',
});
check('repeated-identical-route-rejected', repeatedIdentical.decision, 'BLOCKED');
check('repeated-identical-route-reason', repeatedIdentical.reasonCode, 'repeated-identical-route');

const authorizedRepeat = decide({
  stageResult: 'FAIL',
  complexitySignals: ['security-sensitive'],
  evidenceRefs: ['same-ev'],
  evidenceChanged: false,
  authorizeIdenticalRouteRetry: true,
  escalationHistory: [historyEntry],
  attemptNumber: 2,
});
check('repeated-identical-route-authorized', authorizedRepeat.decision, 'ESCALATE');

// New invocation requirements
checkTrue('escalate-invocation-present', Boolean(complexityEsc.invocation));
checkTrue('escalate-invocation-parent-spawns', complexityEsc.invocation.parentMustSpawnNewInvocation);
checkTrue(
  'escalate-invocation-no-self-change',
  complexityEsc.invocation.activeAgentMustNotSelfChangeModel
);
check('escalate-invocation-preserves-previous-model', complexityEsc.invocation.previouslyResolvedModel, baseRoute.resolvedModel);

// Provenance preservation
const provenance = createProvenanceRecord({
  requestedModel: baseRoute.requestedModel,
  resolvedModel: baseRoute.resolvedModel,
  requestedReasoningEffort: baseRoute.requestedReasoningEffort,
  resolvedReasoningEffort: baseRoute.resolvedReasoningEffort,
});
const withAudit = attachEscalationAudit(provenance, complexityEsc, { runtimeSessionId: UNAVAILABLE });
checkTrue('provenance-preserves-requested-model', withAudit.requestedModel === baseRoute.requestedModel);
checkTrue('provenance-adds-escalation-audit', Boolean(withAudit.escalationAudit));
check('provenance-audit-decision', withAudit.escalationAudit.decisionType, 'ESCALATE');
check('provenance-audit-runtime-unavailable', withAudit.escalationAudit.runtimeSessionId, UNAVAILABLE);
check('provenance-audit-valid', validateEscalationAuditRecord(withAudit.escalationAudit).length, 0);
const auditOnly = createEscalationAuditRecord(complexityEsc);
checkTrue('audit-budget-before-present', Boolean(auditOnly.budgetBefore));
checkTrue('audit-budget-after-present', Boolean(auditOnly.budgetAfter));

// No escalation loops: budget shrinks and eventually blocks
let loopHistory = [];
let loopBlocked = false;
for (let attempt = 1; attempt <= 6; attempt += 1) {
  const loopDecision = decide({
    stageResult: 'FAIL',
    complexitySignals: ['security-sensitive'],
    evidenceRefs: [`loop-ev-${attempt}`],
    evidenceChanged: true,
    attemptNumber: attempt,
    escalationHistory: loopHistory,
    newAttemptId: `loop-${attempt}`,
  });
  if (loopDecision.decision === 'BLOCKED') {
    loopBlocked = true;
    checkTrue('no-escalation-loops-blocked', true);
    checkTrue(
      'no-escalation-loops-budget-reason',
      loopDecision.reasonCode === 'max-model-escalations-stage' ||
        loopDecision.reasonCode === 'max-stage-attempts' ||
        loopDecision.reasonCode === 'max-total-escalations-task'
    );
    break;
  }
  loopHistory = [...loopHistory, createEscalationHistoryEntry(loopDecision, { attemptId: `loop-${attempt}` })];
}
checkTrue('no-escalation-loops', loopBlocked);

// Capability disabled legacy behavior
checkFalse('capability-disabled-by-default', isDynamicEscalationEnabled([]));
checkTrue(
  'capability-dependencies-present',
  requiredDynamicEscalationDependenciesPresent([
    'handoff-v1',
    'verification-gates-v1',
    'agent-registry-v1',
    'model-routing-v1',
  ])
);
checkFalse(
  'capability-dependencies-missing-routing',
  requiredDynamicEscalationDependenciesPresent([
    'handoff-v1',
    'verification-gates-v1',
    'agent-registry-v1',
  ])
);

const disabled = decide({
  capabilityEnabled: false,
  stageResult: 'FAIL',
  complexitySignals: ['security-sensitive'],
});
check('capability-disabled-legacy-behavior', disabled.decision, 'NO_ESCALATION');
check('capability-disabled-reason', disabled.reasonCode, 'capability-disabled');
checkFalse('capability-disabled-no-new-invocation', disabled.requiresNewInvocation);

const enabled = decide({
  capabilityEnabled: true,
  stageResult: 'FAIL',
  complexitySignals: ['security-sensitive'],
});
check('capability-enabled-behavior', enabled.decision, 'ESCALATE');

// Task-state additive helpers (no silent migration of missing field)
const bareState = { taskId: 't1', currentStage: 'implementer' };
checkFalse('bare-state-has-no-escalation-field', Object.prototype.hasOwnProperty.call(bareState, 'escalation'));
const ensured = ensureEscalationState(bareState);
checkTrue('ensure-escalation-state-adds-slice', Boolean(ensured.escalation));
check('empty-escalation-state-capability', createEmptyEscalationState().capability, DYNAMIC_ESCALATION_CAPABILITY);
const recorded = recordEscalationDecision(ensured, enabled, { attemptId: 'a1' });
check('record-escalation-increments-total', recorded.escalation.totalEscalations, 1);
checkTrue('record-preserves-history', recorded.escalation.history.length === 1);

// Budget helper
const budget = computeRemainingBudget({
  policy: escalationPolicy,
  stageId: 'implementer',
  attemptNumber: 1,
  escalationHistory: [],
});
check('budget-remaining-stage-attempts', budget.remaining.stageAttempts, 3);
check('budget-remaining-escalations-stage', budget.remaining.modelEscalationsStage, 2);

// Override merge
const merged = mergeEscalationOverrides(escalationPolicy, {
  budgets: { maxAttemptsPerStage: 5 },
});
check('override-merge-valid', merged.errors.length, 0);
check('override-merge-budget', merged.policy.budgets.maxAttemptsPerStage, 5);

const badOverride = mergeEscalationOverrides(escalationPolicy, {
  budgets: { maxAttemptsPerStage: 0 },
});
checkTrue('override-merge-rejects-invalid', badOverride.errors.length > 0);

// Cosmetic and task-length must not escalate
check('cosmetic-no-escalation', decide({ failureCategory: 'cosmetic', stageResult: 'FAIL' }).decision, 'NO_ESCALATION');
check(
  'task-length-no-escalation',
  decide({ failureCategory: 'task-length', stageResult: 'FAIL' }).decision,
  'NO_ESCALATION'
);

// Stronger model does not auto-pass: decision stays escalate/rework, never invents PASS conversion
checkTrue(
  'stronger-model-does-not-convert-fail',
  complexityEsc.decision === 'ESCALATE' && complexityEsc.stageResult === 'FAIL'
);

if (failed) {
  console.error('ESCALATION ENGINE SELF-TEST FAILED');
  process.exit(1);
}
console.log('ESCALATION ENGINE SELF-TEST OK');
