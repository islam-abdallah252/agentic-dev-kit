/**
 * Context optimization / assembler tests.
 *
 * These tests use deterministic fixtures. Mocked token measurements are
 * explicitly labeled as TEST FIXTURES, not real runtime telemetry.
 *
 * Label: POLICY TESTS — NOT REAL RUNTIME QUALIFICATION
 * Label: NOT VERIFIED — CODEX RUNTIME UNAVAILABLE
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  CONTEXT_OPTIMIZATION_CAPABILITY,
  applyContextBudget,
  assembleContextPackage,
  detectStaleWorkingSummary,
  generateWorkingSummary,
  isContextOptimizationEnabled,
  requiredContextOptimizationDependenciesPresent,
  resolveAcceptanceCriteriaRefs,
  traceAcceptanceCriteria,
  validateContextPolicy,
  validateWorkingSummary,
} from './lib/context-assembler.mjs';
import {
  buildDefaultContextManifest,
  createArtifactIdentity,
  createStageHandoff,
  sha256Bytes,
} from './lib/handoff-integrity.mjs';
import { validateAgentRegistry } from './lib/agent-registry.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const policyPath = path.join(root, 'ai', 'core', 'context-policy.json');
const registryPath = path.join(root, 'ai', 'core', 'agent-registry.json');

let failed = false;

function check(name, actual, expected) {
  const passed = Object.is(actual, expected) || JSON.stringify(actual) === JSON.stringify(expected);
  console.log('CONTEXT-TEST', name, passed ? 'PASS' : 'FAIL');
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

console.log('POLICY TESTS — NOT REAL RUNTIME QUALIFICATION');
console.log('NOT VERIFIED — CODEX RUNTIME UNAVAILABLE');
console.log('TOKEN METRICS IN THIS FILE ARE TEST FIXTURES — NOT REAL RUNTIME TELEMETRY');

const policy = JSON.parse(fs.readFileSync(policyPath, 'utf8'));
const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'));

check('valid-context-policy', validateContextPolicy(policy).length, 0);
check('registry-foundation', validateAgentRegistry(registry).length, 0);

checkFalse('capability-disabled-by-default', isContextOptimizationEnabled([]));
checkTrue(
  'capability-dependencies-present',
  requiredContextOptimizationDependenciesPresent([
    'handoff-v1',
    'verification-gates-v1',
    'agent-registry-v1',
    'handoff-integrity-v1',
    CONTEXT_OPTIMIZATION_CAPABILITY,
  ])
);
checkFalse(
  'capability-dependencies-missing-integrity',
  requiredContextOptimizationDependenciesPresent([
    'handoff-v1',
    'verification-gates-v1',
    'agent-registry-v1',
    CONTEXT_OPTIMIZATION_CAPABILITY,
  ])
);

const disabled = assembleContextPackage({
  policy,
  registry,
  agentId: 'code-reviewer',
  capabilityEnabled: false,
});
check('capability-disabled-legacy-behavior', disabled.status, 'DISABLED');
check('capability-disabled-no-inclusions', disabled.inclusions.length, 0);

function identity(relativePath, artifactType, revision, contents, producingStage = 'implementer') {
  return createArtifactIdentity({
    relativePath,
    artifactType,
    revision,
    bytes: contents,
    classification: 'required',
    producingStage,
    taskId: 'task-context-opt',
  });
}

const investigationBytes = '# Investigation\nStatus: PASS\n';
const implementationBytes = '# Implementation\nChanged files: src/a.ts\n';
const reviewBytes = '# Review\nStatus: PASS\n';
const testBytes = '# Test\ncmd: npm test\nexit: 0\n';
const diffBytes = 'diff --git a/src/a.ts b/src/a.ts\n+export const a = 1;\n';
const commandEvidenceBytes = JSON.stringify({
  commands: [{ command: 'npm test', exitCode: 0, output: 'ok' }],
});

const investigation = identity(
  '.agentic/tasks/task-context-opt/01-investigation.md',
  'investigation-report',
  'rev-1',
  investigationBytes,
  'task-investigator'
);
const implementation = identity(
  '.agentic/tasks/task-context-opt/02-implementation.md',
  'implementation-report',
  'rev-1',
  implementationBytes,
  'implementer'
);
const review = identity(
  '.agentic/tasks/task-context-opt/03-code-review.md',
  'code-review-report',
  'rev-1',
  reviewBytes,
  'code-reviewer'
);
const testReport = identity(
  '.agentic/tasks/task-context-opt/04-test-report.md',
  'test-report',
  'rev-1',
  testBytes,
  'test-engineer'
);
const diffRef = identity(
  '.agentic/tasks/task-context-opt/diff.patch',
  'diff-reference',
  'rev-1',
  diffBytes,
  'implementer'
);
const requirements = identity(
  '.agentic/tasks/task-context-opt/requirements.md',
  'requirements-acceptance-criteria',
  'rev-1',
  'AC-1: one\nAC-2: two\n',
  'task-investigator'
);
const taskStateArtifact = identity(
  '.agentic/tasks/task-context-opt/task-state.json',
  'task-state',
  'rev-1',
  '{"taskId":"task-context-opt","currentStage":"code-reviewer"}',
  'implementer'
);
const commandEvidence = identity(
  '.agentic/tasks/task-context-opt/command-evidence.json',
  'command-evidence',
  'rev-1',
  commandEvidenceBytes,
  'test-engineer'
);
const renderedEvidence = identity(
  '.agentic/tasks/task-context-opt/ui-render.json',
  'rendered-evidence',
  'rev-1',
  '{"viewport":"desktop","notes":"ok"}',
  'ui-reviewer'
);

const available = [
  investigation,
  implementation,
  review,
  testReport,
  diffRef,
  requirements,
  taskStateArtifact,
  commandEvidence,
  renderedEvidence,
];

const taskState = {
  taskId: 'task-context-opt',
  currentStage: 'code-reviewer',
  workflowCapabilities: [
    'handoff-v1',
    'verification-gates-v1',
    'agent-registry-v1',
    'handoff-integrity-v1',
    CONTEXT_OPTIMIZATION_CAPABILITY,
  ],
};

const handoff = createStageHandoff({
  taskId: 'task-context-opt',
  stageId: 'implementer',
  agentId: 'implementer',
  stageResult: 'PASS',
  inputArtifacts: [investigation, requirements, taskStateArtifact],
  outputArtifacts: [implementation, diffRef],
  acceptanceCriteriaRefs: ['AC-1', 'AC-2'],
  verificationEvidence: [{ kind: 'diff-ref', summary: 'diff.patch' }],
  markdownReportPath: implementation.relativePath,
});

const reviewerManifest = buildDefaultContextManifest('code-reviewer', registry);

const reviewerPackage = assembleContextPackage({
  policy,
  registry,
  manifest: reviewerManifest,
  taskState,
  stageHandoffs: [handoff],
  agentId: 'code-reviewer',
  availableArtifacts: available,
  acceptanceCriteriaCatalog: ['AC-1', 'AC-2'],
  acceptanceCriteriaRefs: ['AC-1', 'AC-2'],
  capabilityEnabled: true,
});

check('capability-enabled-behavior', reviewerPackage.status, 'OK');
checkTrue(
  'per-agent-context-assembly',
  reviewerPackage.inclusions.some((item) => item.included && item.classification === 'required')
);
checkTrue(
  'required-context-present',
  reviewerPackage.inclusions.some(
    (item) => item.included && item.artifact?.artifactType === 'investigation-report'
  )
);
checkTrue(
  'optional-context-recorded',
  reviewerPackage.inclusions.some((item) => item.classification === 'optional')
);
checkTrue(
  'excluded-context-recorded',
  reviewerPackage.exclusions.length > 0
);
checkTrue(
  'reviewer-access-to-actual-diff',
  reviewerPackage.inclusions.some(
    (item) =>
      item.included &&
      (item.artifact?.artifactType === 'diff-reference' || item.ref?.artifactType === 'git-diff')
  )
);
check(
  'artifact-hash-preserved',
  reviewerPackage.inclusions.find((item) => item.artifact?.artifactType === 'implementation-report')
    ?.artifact?.sha256,
  implementation.sha256
);
check(
  'artifact-revision-preserved',
  reviewerPackage.inclusions.find((item) => item.artifact?.artifactType === 'implementation-report')
    ?.artifact?.revision,
  'rev-1'
);

const withDuplicate = assembleContextPackage({
  policy,
  registry,
  manifest: reviewerManifest,
  taskState,
  stageHandoffs: [handoff],
  agentId: 'code-reviewer',
  availableArtifacts: [...available, clone(implementation)],
  acceptanceCriteriaRefs: ['AC-1'],
  acceptanceCriteriaCatalog: ['AC-1', 'AC-2'],
  capabilityEnabled: true,
});
const implCount = withDuplicate.inclusions.filter(
  (item) => item.included && item.artifact?.relativePath === implementation.relativePath
).length;
check('duplicate-reference-elimination', implCount, 1);
checkTrue(
  'duplicate-reason-recorded',
  withDuplicate.reasons.some((reason) => String(reason).includes('duplicate reference eliminated'))
);

const missingRequired = assembleContextPackage({
  policy,
  registry,
  manifest: reviewerManifest,
  taskState,
  agentId: 'code-reviewer',
  availableArtifacts: [diffRef],
  acceptanceCriteriaRefs: ['AC-1'],
  acceptanceCriteriaCatalog: ['AC-1'],
  capabilityEnabled: true,
});
check('missing-required-artifacts', missingRequired.status, 'BLOCKED');
checkTrue('missing-required-nonempty', missingRequired.missingRequired.length > 0);
checkTrue(
  'missing-required-reported',
  missingRequired.missingRequired.some((item) => item.kind === 'missing-required-artifact')
);

const unknownAc = resolveAcceptanceCriteriaRefs({
  policy,
  refs: ['AC-999'],
  catalog: ['AC-1', 'AC-2'],
});
checkTrue('unknown-ac-ids', unknownAc.unknownIds.includes('AC-999'));
checkTrue(
  'unknown-ac-error-message',
  unknownAc.errors.some((error) => error.includes('unknown acceptance criteria id'))
);

const legacyAc = resolveAcceptanceCriteriaRefs({
  policy,
  refs: [],
  catalog: ['AC-1'],
  legacyInlineDescriptions: ['User can save the form'],
});
checkTrue('legacy-inline-ac-support', legacyAc.legacyMode);
check('legacy-inline-count', legacyAc.legacyInline.length, 1);

const acTrace = traceAcceptanceCriteria({
  applicableIds: ['AC-1', 'AC-2'],
  implementationEvidenceByAc: {
    'AC-1': '02-implementation.md#AC-1',
    'AC-2': '02-implementation.md#AC-2',
  },
  verificationEvidenceByAc: {
    'AC-1': '04-test-report.md#AC-1',
  },
});
checkFalse('ac-traceability-incomplete', acTrace.complete);
checkTrue(
  'ac-traceability-missing-detected',
  acTrace.missing.some((item) => item.id === 'AC-2' && item.missingVerification)
);
const acTraceComplete = traceAcceptanceCriteria({
  applicableIds: ['AC-1'],
  implementationEvidenceByAc: { 'AC-1': '02-implementation.md#AC-1' },
  verificationEvidenceByAc: { 'AC-1': '04-test-report.md#AC-1' },
});
checkTrue('ac-traceability', acTraceComplete.complete);

const testerManifest = buildDefaultContextManifest('test-engineer', registry);
const testerPackage = assembleContextPackage({
  policy,
  registry,
  manifest: testerManifest,
  taskState: { ...taskState, currentStage: 'test-engineer' },
  agentId: 'test-engineer',
  availableArtifacts: available,
  acceptanceCriteriaRefs: ['AC-1'],
  acceptanceCriteriaCatalog: ['AC-1', 'AC-2'],
  capabilityEnabled: true,
});
check('tester-status', testerPackage.status, 'OK');
checkTrue(
  'tester-access-to-command-evidence',
  testerPackage.inclusions.some(
    (item) => item.included && item.artifact?.artifactType === 'command-evidence'
  )
);

const uiNa = assembleContextPackage({
  policy,
  registry,
  agentId: 'ui-reviewer',
  capabilityEnabled: true,
  uiApplicable: false,
});
check('ui-reviewer-conditional-not-applicable', uiNa.status, 'NOT APPLICABLE');

const uiManifest = buildDefaultContextManifest('ui-reviewer', registry);
const uiPackage = assembleContextPackage({
  policy,
  registry,
  manifest: uiManifest,
  taskState: { ...taskState, currentStage: 'ui-reviewer' },
  agentId: 'ui-reviewer',
  availableArtifacts: available,
  acceptanceCriteriaRefs: ['AC-1'],
  acceptanceCriteriaCatalog: ['AC-1'],
  capabilityEnabled: true,
  uiApplicable: true,
});
check('ui-reviewer-conditional-context', uiPackage.status, 'OK');
checkTrue(
  'ui-reviewer-rendered-evidence',
  uiPackage.inclusions.some((item) => item.included && item.artifact?.artifactType === 'rendered-evidence')
);

const finalManifest = buildDefaultContextManifest('parent-final-verification', registry);
const finalPackage = assembleContextPackage({
  policy,
  registry,
  manifest: finalManifest,
  taskState: { ...taskState, currentStage: 'parent-final-verification' },
  agentId: 'parent-final-verification',
  availableArtifacts: available,
  acceptanceCriteriaRefs: ['AC-1', 'AC-2'],
  acceptanceCriteriaCatalog: ['AC-1', 'AC-2'],
  capabilityEnabled: true,
});
check('final-verification-status', finalPackage.status, 'OK');
checkTrue(
  'final-verification-full-evidence-access',
  finalPackage.inclusions.filter((item) => item.included && item.artifact?.sha256).length >= 4
);

// TEST FIXTURE token maps — not real runtime telemetry
const FIXTURE_ESTIMATED_TOKENS = {
  [investigation.relativePath]: 100,
  [implementation.relativePath]: 120,
  [review.relativePath]: 80,
  [requirements.relativePath]: 40,
  [taskStateArtifact.relativePath]: 30,
  [diffRef.relativePath]: 200,
  'ai/core/lifecycle.md': 50,
  'ai/core/handoff-contract.md': 40,
  'ai/core/handoff-integrity.md': 30,
  'ai/agents/code-reviewer.md': 40,
  'recorded-assumptions': 25,
  'working-summary': 20,
};
const FIXTURE_ACTUAL_TOKENS = {
  ...FIXTURE_ESTIMATED_TOKENS,
  [diffRef.relativePath]: 210,
};

const budgetOk = assembleContextPackage({
  policy,
  registry,
  manifest: reviewerManifest,
  taskState,
  stageHandoffs: [handoff],
  agentId: 'code-reviewer',
  availableArtifacts: available,
  acceptanceCriteriaRefs: ['AC-1'],
  acceptanceCriteriaCatalog: ['AC-1'],
  estimatedTokenCounts: FIXTURE_ESTIMATED_TOKENS,
  preferredMaxTokens: 1000,
  capabilityEnabled: true,
});
check('preferred-context-budgets', budgetOk.budget.sizeKind, 'estimated');
check('preferred-budget-status', budgetOk.status, 'OK');

const omitOptional = applyContextBudget({
  inclusions: [
    {
      ref: { name: 'required-a', artifactType: 'investigation-report' },
      classification: 'required',
      included: true,
      artifact: { relativePath: investigation.relativePath },
    },
    {
      ref: { name: 'optional-b', artifactType: 'assumption-list' },
      classification: 'optional',
      included: true,
      artifact: { relativePath: 'optional-b' },
    },
  ],
  preferredMaxTokens: 150,
  estimatedTokenCounts: {
    [investigation.relativePath]: 100,
    'optional-b': 80,
  },
});
check('optional-context-omission', omitOptional.omittedOptional.length, 1);
check(
  'optional-omission-reason',
  omitOptional.omittedOptional[0].reason.includes('preferred budget'),
  true
);

const mandatoryOverflow = applyContextBudget({
  inclusions: [
    {
      ref: { name: 'required-a' },
      classification: 'required',
      included: true,
      artifact: { relativePath: investigation.relativePath },
    },
    {
      ref: { name: 'required-b' },
      classification: 'required',
      included: true,
      artifact: { relativePath: implementation.relativePath },
    },
  ],
  preferredMaxTokens: 150,
  estimatedTokenCounts: {
    [investigation.relativePath]: 100,
    [implementation.relativePath]: 120,
  },
});
check('mandatory-context-overflow', mandatoryOverflow.status, 'BLOCKED');
checkTrue('mandatory-overflow-requires-parent', mandatoryOverflow.requireExplicitParentIntervention);

const estimatedVsActual = assembleContextPackage({
  policy,
  registry,
  manifest: reviewerManifest,
  taskState,
  agentId: 'code-reviewer',
  availableArtifacts: available,
  acceptanceCriteriaRefs: ['AC-1'],
  acceptanceCriteriaCatalog: ['AC-1'],
  estimatedTokenCounts: FIXTURE_ESTIMATED_TOKENS,
  actualTokenCounts: FIXTURE_ACTUAL_TOKENS,
  preferredMaxTokens: 5000,
  capabilityEnabled: true,
});
check('estimated-versus-actual-token-metrics', estimatedVsActual.budget.sizeKind, 'actual');

const summary = generateWorkingSummary({
  taskId: 'task-context-opt',
  goal: 'Optimize context assembly',
  currentStage: 'code-reviewer',
  workflowStatus: 'in-progress',
  relevantDecisions: ['use-ac-ids'],
  openBlockers: [],
  latestValidArtifactRefs: [investigation, implementation],
  currentRevision: '1',
  nextPermittedAction: 'start-code-reviewer',
  sourceArtifactDigests: {
    [investigation.relativePath]: investigation.sha256,
    [implementation.relativePath]: implementation.sha256,
  },
});
check('working-summary-validation', validateWorkingSummary(summary).length, 0);
check('working-summary-generation', summary.taskId, 'task-context-opt');
checkFalse('working-summary-not-authoritative', summary.authoritative);

const fresh = detectStaleWorkingSummary(summary, {
  [investigation.relativePath]: investigation.sha256,
  [implementation.relativePath]: implementation.sha256,
});
checkFalse('working-summary-fresh', fresh.stale);

const stale = detectStaleWorkingSummary(summary, {
  [investigation.relativePath]: investigation.sha256,
  [implementation.relativePath]: sha256Bytes('changed'),
});
checkTrue('stale-summary-detection', stale.stale);
checkTrue('stale-summary-regenerate', stale.regenerate);

const regenerated = generateWorkingSummary({
  taskId: summary.taskId,
  goal: summary.goal,
  currentStage: summary.currentStage,
  workflowStatus: summary.workflowStatus,
  relevantDecisions: summary.relevantDecisions,
  openBlockers: summary.openBlockers,
  latestValidArtifactRefs: summary.latestValidArtifactRefs,
  currentRevision: '2',
  nextPermittedAction: summary.nextPermittedAction,
  sourceArtifactDigests: {
    [investigation.relativePath]: investigation.sha256,
    [implementation.relativePath]: sha256Bytes('changed'),
  },
});
check('reproducibility-task-id', regenerated.taskId, summary.taskId);
check('reproducibility-goal', regenerated.goal, summary.goal);

const packageWithStaleSummary = assembleContextPackage({
  policy,
  registry,
  manifest: reviewerManifest,
  taskState,
  agentId: 'code-reviewer',
  availableArtifacts: available,
  acceptanceCriteriaRefs: ['AC-1'],
  acceptanceCriteriaCatalog: ['AC-1'],
  workingSummary: summary,
  capabilityEnabled: true,
});
// summary digests match available artifacts in this fixture, so it should be includable
checkTrue(
  'working-summary-in-package-when-fresh',
  packageWithStaleSummary.inclusions.some(
    (item) => item.ref?.artifactType === 'working-summary' && item.included
  ) || packageWithStaleSummary.workingSummary != null
);

const implementerManifest = buildDefaultContextManifest('implementer', registry);
const implementerPackage = assembleContextPackage({
  policy,
  registry,
  manifest: implementerManifest,
  taskState: { ...taskState, currentStage: 'implementer' },
  agentId: 'implementer',
  availableArtifacts: [investigation, requirements, taskStateArtifact],
  acceptanceCriteriaRefs: ['AC-1', 'AC-2'],
  acceptanceCriteriaCatalog: ['AC-1', 'AC-2'],
  capabilityEnabled: true,
});
check('implementer-assembly-status', implementerPackage.status, 'OK');
checkTrue(
  'implementer-has-source-context-priority',
  implementerPackage.inclusions.some((item) => item.included)
);

// Ensure explanations exist for included and excluded items
checkTrue(
  'inclusion-reasons-present',
  reviewerPackage.inclusions.every((item) => nonEmptyReason(item.reason))
);
checkTrue(
  'exclusion-reasons-present',
  reviewerPackage.exclusions.every((item) => nonEmptyReason(item.reason))
);

function nonEmptyReason(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

if (failed) {
  console.error('CONTEXT ASSEMBLER SELF-TEST FAILED');
  process.exit(1);
}
console.log('CONTEXT ASSEMBLER SELF-TEST OK');
