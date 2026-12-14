/**
 * Model-routing policy tests.
 *
 * These tests use mocked model catalogs. They qualify ADK policy/selection
 * logic only. They are NOT Codex runtime qualification.
 *
 * Label: POLICY TESTS — NOT REAL RUNTIME QUALIFICATION
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  MODEL_ROUTING_CAPABILITY,
  classifyComplexity,
  isModelRoutingEnabled,
  mergeProjectOverrides,
  provenanceFromRoutingDecision,
  requiredModelRoutingDependenciesPresent,
  selectModelAndEffort,
  shouldEscalate,
  validateModelRoutingPolicy,
  validateRoutingProvenance,
} from './lib/model-routing.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const policyPath = path.join(root, 'ai', 'core', 'model-routing.json');

let failed = false;

function check(name, actual, expected) {
  const passed = Object.is(actual, expected) || JSON.stringify(actual) === JSON.stringify(expected);
  console.log('ROUTING-TEST', name, passed ? 'PASS' : 'FAIL');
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

const policy = JSON.parse(fs.readFileSync(policyPath, 'utf8'));

console.log('POLICY TESTS — NOT REAL RUNTIME QUALIFICATION');

// Valid routing policy
check('valid-routing-policy', validateModelRoutingPolicy(policy).length, 0);

// Invalid agent references
const badAgentPolicy = clone(policy);
badAgentPolicy.agents['not-a-real-agent'] = clone(policy.agents.implementer);
checkTrue(
  'invalid-agent-references',
  validateModelRoutingPolicy(badAgentPolicy).some((error) => error.includes('unknown agent'))
);

const selectionBadAgent = selectModelAndEffort({
  policy,
  agentId: 'not-a-real-agent',
  catalog: [{ id: 'gpt-6-sol', available: true, capabilities: ['reasoning', 'code-edit'] }],
});
check('invalid-agent-selection-blocked', selectionBadAgent.status, 'BLOCKED');
checkTrue(
  'invalid-agent-selection-reason',
  selectionBadAgent.blockedReasons.some((reason) => reason.includes('invalid-agent-reference'))
);

// Unsupported reasoning effort
const badEffortPolicy = clone(policy);
badEffortPolicy.agents.implementer.defaultReasoningEffort = 'ultra';
checkTrue(
  'unsupported-reasoning-effort-policy',
  validateModelRoutingPolicy(badEffortPolicy).some((error) => error.includes('unsupported defaultReasoningEffort'))
);

const unsupportedEffortSelection = selectModelAndEffort({
  policy,
  agentId: 'implementer',
  catalog: [
    {
      id: 'gpt-6-sol',
      available: true,
      capabilities: ['reasoning', 'code-edit'],
    },
  ],
  parentOverride: { reasoningEffort: 'ultra' },
});
check('unsupported-reasoning-effort-selection', unsupportedEffortSelection.status, 'BLOCKED');
checkTrue(
  'unsupported-reasoning-effort-reason',
  unsupportedEffortSelection.blockedReasons.some((reason) => reason.includes('unsupported-reasoning-effort'))
);

// Missing default model
const missingDefault = clone(policy);
delete missingDefault.agents['test-engineer'].defaultModel;
checkTrue(
  'missing-default-model',
  validateModelRoutingPolicy(missingDefault).some((error) => error.includes('missing defaultModel'))
);

// Complexity classification
const complexity = classifyComplexity(policy, ['security-sensitive', 'database-or-migration']);
check('complexity-classification-count', complexity.matchedIds.length, 2);
checkTrue('complexity-classification-security', complexity.matchedIds.includes('security-sensitive'));
checkFalse('complexity-unknown-rejected-ok', classifyComplexity(policy, ['made-up-signal']).ok);

// Escalation rules
const escalateReview = shouldEscalate(policy, 'code-reviewer', {
  signalIds: ['ambiguous-review-findings'],
});
checkTrue('escalation-rules-trigger', escalateReview.escalate);
check('escalation-rules-reason-prefix', escalateReview.reason.startsWith('complexity:'), true);

const noEscalateLongTask = shouldEscalate(policy, 'implementer', { signalIds: [] });
checkFalse('escalation-not-for-empty-signals', noEscalateLongTask.escalate);

const forceEscalate = shouldEscalate(policy, 'implementer', { forceEscalate: true });
checkTrue('escalation-parent-force', forceEscalate.escalate);

const fullCatalog = [
  {
    id: 'gpt-6-luna',
    available: true,
    capabilities: [
      'reasoning',
      'repository-analysis',
      'code-edit',
      'diff-review',
      'command-execution-planning',
      'ui-accessibility-review',
      'independent-verification',
    ],
  },
  {
    id: 'gpt-6-sol',
    available: true,
    capabilities: [
      'reasoning',
      'repository-analysis',
      'code-edit',
      'diff-review',
      'command-execution-planning',
      'ui-accessibility-review',
      'independent-verification',
    ],
  },
];

const escalatedSelection = selectModelAndEffort({
  policy,
  agentId: 'task-investigator',
  catalog: fullCatalog,
  complexitySignals: ['security-sensitive'],
});
check('escalation-selection-status', escalatedSelection.status, 'SELECTED');
check('escalation-selection-model', escalatedSelection.resolvedModel, 'gpt-6-sol');
check('escalation-selection-effort', escalatedSelection.resolvedReasoningEffort, 'high');
checkTrue('escalation-selection-flag', escalatedSelection.escalationApplied);

// Deterministic fallback selection
const primaryUnavailableCatalog = [
  { id: 'gpt-6-sol', available: false, capabilities: ['reasoning', 'code-edit'] },
  { id: 'gpt-6-luna', available: true, capabilities: ['reasoning', 'code-edit'] },
];
const fallbackOne = selectModelAndEffort({
  policy,
  agentId: 'implementer',
  catalog: primaryUnavailableCatalog,
});
const fallbackTwo = selectModelAndEffort({
  policy,
  agentId: 'implementer',
  catalog: primaryUnavailableCatalog,
});
check('deterministic-fallback-selection', fallbackOne.resolvedModel, 'gpt-6-luna');
check('deterministic-fallback-repeatable', fallbackTwo.resolvedModel, fallbackOne.resolvedModel);
checkTrue('deterministic-fallback-used', fallbackOne.fallbackUsed);
check('deterministic-fallback-reason-type', typeof fallbackOne.fallbackReason, 'string');

// Unavailable primary model
check('unavailable-primary-model-requested', fallbackOne.requestedModel, 'gpt-6-sol');
check('unavailable-primary-model-resolved', fallbackOne.resolvedModel, 'gpt-6-luna');

// Unavailable fallback model / no valid fallback → BLOCKED
const noneAvailable = [
  { id: 'gpt-6-sol', available: false, capabilities: ['reasoning', 'code-edit'] },
  { id: 'gpt-6-luna', available: false, capabilities: ['reasoning', 'code-edit'] },
];
const blockedFallback = selectModelAndEffort({
  policy,
  agentId: 'implementer',
  catalog: noneAvailable,
});
check('unavailable-fallback-model-blocked', blockedFallback.status, 'BLOCKED');
checkTrue(
  'no-valid-fallback-blocked',
  blockedFallback.blockedReasons.some((reason) => reason.includes('no-valid-fallback'))
);
check('blocked-preserves-requested-model', blockedFallback.requestedModel, 'gpt-6-sol');
check('blocked-resolved-model-null', blockedFallback.resolvedModel, null);

// Missing from catalog entirely
const missingPrimary = selectModelAndEffort({
  policy,
  agentId: 'code-reviewer',
  catalog: [{ id: 'gpt-6-luna', available: true, capabilities: ['reasoning', 'diff-review'] }],
});
check('missing-primary-uses-fallback', missingPrimary.status, 'SELECTED');
check('missing-primary-resolved-fallback', missingPrimary.resolvedModel, 'gpt-6-luna');

const missingAll = selectModelAndEffort({
  policy,
  agentId: 'code-reviewer',
  catalog: [{ id: 'other-model', available: true, capabilities: ['reasoning', 'diff-review'] }],
});
check('missing-all-fallback-blocked', missingAll.status, 'BLOCKED');

// Requested versus resolved model
check('requested-versus-resolved-requested', fallbackOne.requestedModel, 'gpt-6-sol');
check('requested-versus-resolved-resolved', fallbackOne.resolvedModel, 'gpt-6-luna');
checkFalse('requested-versus-resolved-equal', fallbackOne.requestedModel === fallbackOne.resolvedModel);

// Unavailable provenance
const unavailableProv = provenanceFromRoutingDecision({
  status: 'BLOCKED',
  requestedModel: 'gpt-6-sol',
  requestedReasoningEffort: 'medium',
});
check('unavailable-provenance-resolved', unavailableProv.resolvedModel.status, 'unavailable');
check('unavailable-provenance-fallback', unavailableProv.fallbackReason.status, 'unavailable');
check('unavailable-provenance-escalation', unavailableProv.escalationReason.status, 'unavailable');
check('unavailable-provenance-usage', unavailableProv.usage.status, 'unavailable');
check('unavailable-provenance-valid', validateRoutingProvenance(unavailableProv).length, 0);

// Available provenance
const availableProv = provenanceFromRoutingDecision(fallbackOne, {
  runtimeSessionId: 'thread-policy-test',
});
check('available-provenance-requested', availableProv.requestedModel, 'gpt-6-sol');
check('available-provenance-resolved', availableProv.resolvedModel, 'gpt-6-luna');
check('available-provenance-fallback', availableProv.fallbackReason, fallbackOne.fallbackReason);
check('available-provenance-runtime', availableProv.runtimeSessionId, 'thread-policy-test');
check('available-provenance-valid', validateRoutingProvenance(availableProv).length, 0);

const availableEscalationProv = provenanceFromRoutingDecision(escalatedSelection);
check(
  'available-provenance-escalation',
  availableEscalationProv.escalationReason,
  escalatedSelection.escalationReason
);

// Capability-enabled behavior
checkFalse('capability-disabled-by-default', isModelRoutingEnabled([]));
checkTrue(
  'capability-enabled-behavior',
  isModelRoutingEnabled(['handoff-v1', 'verification-gates-v1', 'agent-registry-v1', MODEL_ROUTING_CAPABILITY])
);
checkTrue(
  'capability-dependencies-present',
  requiredModelRoutingDependenciesPresent(['handoff-v1', 'verification-gates-v1', 'agent-registry-v1'])
);
checkFalse(
  'capability-dependencies-missing',
  requiredModelRoutingDependenciesPresent([MODEL_ROUTING_CAPABILITY])
);

const enabledSelection = selectModelAndEffort({
  policy,
  agentId: 'test-engineer',
  catalog: fullCatalog,
  capabilityEnabled: true,
});
check('capability-enabled-selects', enabledSelection.status, 'SELECTED');
check('capability-enabled-default-model', enabledSelection.resolvedModel, 'gpt-6-luna');

// Capability-disabled legacy behavior
const disabledSelection = selectModelAndEffort({
  policy,
  agentId: 'implementer',
  catalog: fullCatalog,
  capabilityEnabled: false,
});
check('capability-disabled-legacy-behavior', disabledSelection.status, 'INHERIT');
check('capability-disabled-resolved-unavailable', disabledSelection.resolvedModel.status, 'unavailable');
checkTrue(
  'capability-disabled-preserves-inheritance-note',
  disabledSelection.routingRationale.includes('inheritance')
);

// Parent spawn-time override
const parentOverride = selectModelAndEffort({
  policy,
  agentId: 'implementer',
  catalog: fullCatalog,
  parentOverride: { model: 'gpt-6-luna', reasoningEffort: 'low' },
});
check('parent-override-model', parentOverride.resolvedModel, 'gpt-6-luna');
check('parent-override-effort', parentOverride.resolvedReasoningEffort, 'low');

// Project overrides merge
const overrideMerge = mergeProjectOverrides(policy, {
  agents: {
    implementer: {
      ...policy.agents.implementer,
      defaultModel: 'gpt-6-luna',
      defaultReasoningEffort: 'low',
      fallbackSequence: ['gpt-6-sol'],
    },
  },
});
check('project-override-merge-valid', overrideMerge.errors.length, 0);
check('project-override-default-model', overrideMerge.policy.agents.implementer.defaultModel, 'gpt-6-luna');

const badOverride = mergeProjectOverrides(policy, {
  agents: {
    'mystery-agent': policy.agents.implementer,
  },
});
checkTrue(
  'project-override-rejects-unknown-agent',
  badOverride.errors.some((error) => error.includes('unknown agent'))
);

// Initial matrix smoke (policy defaults only; mocked catalog)
for (const [agentId, expectedModel, expectedEffort] of [
  ['task-investigator', 'gpt-6-luna', 'medium'],
  ['implementer', 'gpt-6-sol', 'medium'],
  ['code-reviewer', 'gpt-6-sol', 'high'],
  ['test-engineer', 'gpt-6-luna', 'medium'],
  ['ui-reviewer', 'gpt-6-sol', 'medium'],
  ['parent-final-verification', 'gpt-6-sol', 'high'],
]) {
  const decision = selectModelAndEffort({
    policy,
    agentId,
    catalog: fullCatalog,
  });
  check(`matrix-${agentId}-model`, decision.resolvedModel, expectedModel);
  check(`matrix-${agentId}-effort`, decision.resolvedReasoningEffort, expectedEffort);
}

if (failed) {
  console.error('MODEL ROUTING SELF-TEST FAILED');
  process.exit(1);
}

console.log('MODEL ROUTING SELF-TEST OK');
