import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { validateAgentRegistry } from './lib/agent-registry.mjs';
import {
  ORCHESTRATION_CAPABILITY,
  createInitialTaskState,
  evaluateWorkflow,
} from './lib/orchestration-engine.mjs';
import {
  HANDOFF_INTEGRITY_CAPABILITY,
  buildDefaultContextManifest,
  createArtifactIdentity,
  createProvenanceRecord,
  createStageHandoff,
  isHandoffIntegrityEnabled,
  performFinalVerification,
  sha256Bytes,
  validateContextManifest,
  validateProvenanceRecord,
  validateStageHandoff,
  verifyArtifactIdentity,
} from './lib/handoff-integrity.mjs';

const aiRoot = path.dirname(fileURLToPath(import.meta.url));
const registry = JSON.parse(fs.readFileSync(path.join(aiRoot, 'core', 'agent-registry.json'), 'utf8'));
let failed = false;

function check(name, actual, expected) {
  const passed = Object.is(actual, expected) || JSON.stringify(actual) === JSON.stringify(expected);
  console.log('INTEGRITY-TEST', name, passed ? 'PASS' : 'FAIL');
  if (!passed) {
    failed = true;
    console.log('  expected:', expected);
    console.log('  actual  :', actual);
  }
}

function checkTrue(name, value) {
  check(name, Boolean(value), true);
}

function checkFalse(name, value) {
  check(name, Boolean(value), false);
}

function checkIncludes(name, haystack, needle) {
  const text = Array.isArray(haystack) ? haystack.join('\n') : String(haystack ?? '');
  checkTrue(name, text.includes(needle));
}

const reportBodies = {
  'task-investigator': '# Investigation\nStatus: PASS\n',
  implementer: '# Implementation\nStatus: PASS\n',
  'code-reviewer': '# Review\nStatus: PASS\n',
  'test-engineer': '# Test\nStatus: PASS\n',
  'ui-reviewer': '# UI\nStatus: PASS\n',
  'parent-final-verification': '# Delivery\nStatus: PASS\n',
};

const reportPaths = {
  'task-investigator': '.agentic/tasks/demo/01-investigation.md',
  implementer: '.agentic/tasks/demo/02-implementation.md',
  'code-reviewer': '.agentic/tasks/demo/03-code-review.md',
  'test-engineer': '.agentic/tasks/demo/04-test-report.md',
  'ui-reviewer': '.agentic/tasks/demo/05-ui-review.md',
  'parent-final-verification': '.agentic/tasks/demo/06-delivery.md',
};

const reportTypes = {
  'task-investigator': 'investigation-report',
  implementer: 'implementation-report',
  'code-reviewer': 'code-review-report',
  'test-engineer': 'test-report',
  'ui-reviewer': 'ui-verification-report',
  'parent-final-verification': 'delivery-report',
};

function identityFor(stageId, { revision = 'rev-1', classification = 'required', bytes = null } = {}) {
  const body = bytes ?? reportBodies[stageId];
  return createArtifactIdentity({
    relativePath: reportPaths[stageId],
    artifactType: reportTypes[stageId],
    revision,
    bytes: body,
    classification,
    producingStage: stageId,
    taskId: 'demo-task',
  });
}

function handoffFor(stageId, { result = 'PASS', outputs = null, inputs = [], provenance = null } = {}) {
  const outputArtifacts = outputs ?? (result === 'PASS' ? [identityFor(stageId)] : []);
  return createStageHandoff({
    taskId: 'demo-task',
    stageId,
    agentId: stageId,
    stageResult: result,
    inputArtifacts: inputs,
    outputArtifacts,
    acceptanceCriteriaRefs: ['AC-1'],
    findings: [],
    unresolvedIssues: [],
    blockedReasons: result === 'BLOCKED' ? ['missing dependency'] : [],
    verificationEvidence: [{ kind: 'report', summary: reportPaths[stageId] }],
    provenance: provenance ?? createProvenanceRecord(),
    markdownReportPath: reportPaths[stageId],
  });
}

function artifactBytesFromIdentities(identities, bodies = reportBodies) {
  const map = {};
  for (const identity of identities) {
    const stageId = identity.producingStage;
    map[identity.relativePath] = bodies[stageId] ?? `content for ${identity.relativePath}`;
  }
  return map;
}

function apply(state, transition, extras = {}) {
  const decision = evaluateWorkflow({
    registry,
    taskState: state,
    capabilityEnabled: true,
    proposedTransition: transition,
    ...extras,
  });
  checkTrue(`orch-apply:${transition.type}:${transition.stageId || transition.status}`, !decision.rejectedTransition);
  return decision.proposedState;
}

function completeStage(state, stageId, revision = 1) {
  const file = reportPaths[stageId];
  state = apply(state, { type: 'start', stageId, agentId: stageId });
  const extras = {};
  if (stageId === 'task-investigator') {
    extras.uiApplicability = 'NOT APPLICABLE';
    extras.uiApplicabilityReason = 'no UI impact';
  }
  return apply(state, {
    type: 'complete',
    stageId,
    agentId: stageId,
    status: 'PASS',
    outputArtifacts: [{ name: reportTypes[stageId], artifactType: reportTypes[stageId], path: file }],
    outputRevisions: { [file]: `rev-${revision}` },
    ...extras,
  });
}

check('registry-foundation', validateAgentRegistry(registry).length, 0);

// Correct artifact hash
const bytes = 'report-bytes-v1';
const identity = createArtifactIdentity({
  relativePath: '.agentic/tasks/demo/01-investigation.md',
  artifactType: 'investigation-report',
  revision: 'rev-1',
  bytes,
  classification: 'required',
  producingStage: 'task-investigator',
  taskId: 'demo-task',
});
check('correct-artifact-hash', identity.sha256, sha256Bytes(bytes));
checkTrue('verify-correct-hash', verifyArtifactIdentity(identity, { bytes }).ok);

// Modified artifact detection
const modified = verifyArtifactIdentity(identity, { bytes: 'report-bytes-v2' });
checkFalse('modified-artifact-detection', modified.ok);
checkIncludes('modified-artifact-kind', modified.reasons.map((r) => r.kind), 'hash-mismatch');

// Missing artifact
const missing = verifyArtifactIdentity(identity, { bytes: null, present: false });
checkFalse('missing-artifact', missing.ok);
checkIncludes('missing-artifact-kind', missing.reasons.map((r) => r.kind), 'missing-artifact');

// Incorrect revision
const wrongRevision = verifyArtifactIdentity(identity, { bytes, expectedRevision: 'rev-2' });
checkFalse('incorrect-revision', wrongRevision.ok);
checkIncludes('incorrect-revision-kind', wrongRevision.reasons.map((r) => r.kind), 'incorrect-revision');

// Task identity mismatch
const wrongTask = verifyArtifactIdentity(identity, { bytes, expectedTaskId: 'other-task' });
checkFalse('task-identity-mismatch', wrongTask.ok);
checkIncludes('task-identity-kind', wrongTask.reasons.map((r) => r.kind), 'task-identity-mismatch');

// Stage identity mismatch
const wrongStage = verifyArtifactIdentity(identity, { bytes, expectedStageId: 'implementer' });
checkFalse('stage-identity-mismatch', wrongStage.ok);
checkIncludes('stage-identity-kind', wrongStage.reasons.map((r) => r.kind), 'stage-identity-mismatch');

// Handoff schema validation
const validHandoff = handoffFor('implementer', { inputs: [identityFor('task-investigator')] });
check('handoff-schema-validation', validateStageHandoff(validHandoff).length, 0);
const invalidHandoff = { ...validHandoff, stageResult: 'MAYBE' };
checkTrue('handoff-schema-rejects-invalid-result', validateStageHandoff(invalidHandoff).length > 0);

// Missing required evidence
const passWithoutOutputs = createStageHandoff({
  taskId: 'demo-task',
  stageId: 'implementer',
  agentId: 'implementer',
  stageResult: 'PASS',
  outputArtifacts: [],
  provenance: createProvenanceRecord(),
  markdownReportPath: null,
});
checkTrue('missing-required-evidence', validateStageHandoff(passWithoutOutputs).length > 0);

// Optional artifact absence does not fail integrity
const optionalIdentity = createArtifactIdentity({
  relativePath: '.agentic/tasks/demo/optional-note.md',
  artifactType: 'note',
  revision: 'rev-1',
  bytes: 'optional',
  classification: 'optional',
  producingStage: 'implementer',
  taskId: 'demo-task',
});
const optionalMissing = verifyArtifactIdentity(optionalIdentity, { bytes: null, present: false });
checkTrue('optional-artifact-absence', optionalMissing.ok);
checkTrue('optional-artifact-absence-flag', optionalMissing.optionalAbsent === true);

// Unavailable runtime provenance
const unavailableProvenance = createProvenanceRecord();
check('unavailable-runtime-provenance', validateProvenanceRecord(unavailableProvenance).length, 0);
check('unavailable-resolved-model', unavailableProvenance.resolvedModel.status, 'unavailable');
check('unavailable-usage', unavailableProvenance.usage.status, 'unavailable');

// Available runtime provenance
const availableProvenance = createProvenanceRecord({
  requestedModel: 'gpt-test',
  resolvedModel: 'gpt-test-resolved',
  requestedReasoningEffort: 'medium',
  resolvedReasoningEffort: 'medium',
  runtimeSessionId: 'thread-123',
  startedAt: '2026-05-01T10:00:00Z',
  endedAt: '2026-05-01T10:05:00Z',
  usage: { inputTokens: 10, outputTokens: 4 },
});
check('available-runtime-provenance', validateProvenanceRecord(availableProvenance).length, 0);
check('available-resolved-model', availableProvenance.resolvedModel, 'gpt-test-resolved');
check('available-usage-input', availableProvenance.usage.inputTokens, 10);

// Context manifest
const manifest = buildDefaultContextManifest('code-reviewer', registry);
check('context-manifest-schema', validateContextManifest(manifest).length, 0);
check('context-manifest-stage', manifest.stageId, 'code-reviewer');
checkTrue('context-manifest-has-required-inputs', manifest.requiredInputArtifacts.length > 0);

// Capability activation helpers
checkFalse('capability-inactive-by-default', isHandoffIntegrityEnabled([]));
checkTrue(
  'capability-activation',
  isHandoffIntegrityEnabled(['handoff-v1', 'verification-gates-v1', 'agent-registry-v1', HANDOFF_INTEGRITY_CAPABILITY])
);
checkFalse(
  'capability-rollback-removes-activation',
  isHandoffIntegrityEnabled(['handoff-v1', 'verification-gates-v1', 'agent-registry-v1'])
);

// Build a complete orchestration state for final verification cases
let state = createInitialTaskState({
  taskId: 'demo-task',
  workflowCapabilities: [
    'handoff-v1',
    'verification-gates-v1',
    'agent-registry-v1',
    ORCHESTRATION_CAPABILITY,
    HANDOFF_INTEGRITY_CAPABILITY,
  ],
  applicability: { uiReviewer: 'pending', reason: null },
});

for (const stageId of [
  'task-investigator',
  'implementer',
  'code-reviewer',
  'test-engineer',
]) {
  state = completeStage(state, stageId);
}
state = apply(state, {
  type: 'mark-not-applicable',
  stageId: 'ui-reviewer',
  reason: 'no UI impact',
});
state = completeStage(state, 'parent-final-verification');
state = apply(state, { type: 'set-final-status', status: 'READY FOR QA' });

const stageOrder = [
  'task-investigator',
  'implementer',
  'code-reviewer',
  'test-engineer',
  'parent-final-verification',
];
const goodHandoffs = stageOrder.map((stageId, index) =>
  handoffFor(stageId, {
    inputs: index === 0 ? [] : [identityFor(stageOrder[index - 1])],
  })
);
const goodBytes = artifactBytesFromIdentities(goodHandoffs.flatMap((h) => h.outputArtifacts));

const goodFinal = performFinalVerification({
  registry,
  taskState: state,
  handoffs: goodHandoffs,
  artifactBytes: goodBytes,
  capabilityEnabled: true,
  orchestrationCapabilityEnabled: true,
});
checkTrue('final-verification-complete-eligible', goodFinal.eligible);
checkTrue('final-verification-complete-final-allowed', goodFinal.finalTaskStatusAllowed);

// Final verification with incomplete gates
const incompleteState = createInitialTaskState({
  taskId: 'demo-task',
  workflowCapabilities: state.workflowCapabilities,
});
const incomplete = performFinalVerification({
  registry,
  taskState: incompleteState,
  handoffs: [],
  artifactBytes: {},
  capabilityEnabled: true,
  orchestrationCapabilityEnabled: true,
});
checkFalse('final-verification-incomplete-gates', incomplete.eligible);
checkIncludes('final-verification-incomplete-reason', incomplete.blockedReasons, 'incomplete-gate');

// Final verification with corrupted artifacts
const corruptedBytes = { ...goodBytes };
corruptedBytes[reportPaths.implementer] = 'tampered-implementation-report';
const corrupted = performFinalVerification({
  registry,
  taskState: state,
  handoffs: goodHandoffs,
  artifactBytes: corruptedBytes,
  capabilityEnabled: true,
  orchestrationCapabilityEnabled: true,
});
checkFalse('final-verification-corrupted-artifacts', corrupted.eligible);
checkIncludes('final-verification-corrupted-reason', corrupted.blockedReasons, 'hash-mismatch');

// Final verification with unresolved blockers
const blockedState = structuredClone(state);
blockedState.stages['test-engineer'].status = 'BLOCKED';
blockedState.finalTaskStatus = null;
const blocked = performFinalVerification({
  registry,
  taskState: blockedState,
  handoffs: goodHandoffs.filter((h) => h.stageId !== 'test-engineer').concat([
    handoffFor('test-engineer', { result: 'BLOCKED' }),
  ]),
  artifactBytes: goodBytes,
  capabilityEnabled: true,
  orchestrationCapabilityEnabled: true,
});
checkFalse('final-verification-unresolved-blockers', blocked.eligible);
checkIncludes('final-verification-blocker-reason', blocked.blockedReasons, 'unresolved-blocker');

// Stale evidence after rework
let reworkState = createInitialTaskState({
  taskId: 'demo-task',
  workflowCapabilities: state.workflowCapabilities,
});
reworkState = completeStage(reworkState, 'task-investigator');
reworkState = completeStage(reworkState, 'implementer');
reworkState = apply(reworkState, { type: 'start', stageId: 'code-reviewer', agentId: 'code-reviewer' });
reworkState = apply(reworkState, {
  type: 'complete',
  stageId: 'code-reviewer',
  agentId: 'code-reviewer',
  status: 'FAIL',
  outputArtifacts: [
    {
      name: reportTypes['code-reviewer'],
      artifactType: reportTypes['code-reviewer'],
      path: reportPaths['code-reviewer'],
    },
  ],
  outputRevisions: { [reportPaths['code-reviewer']]: 'rev-1' },
});
reworkState = apply(reworkState, {
  type: 'authorize-rework',
  stageId: 'implementer',
  reason: 'review FAIL',
  authorized: true,
});
check('stale-after-rework-implementer-pending', reworkState.stages.implementer.status, 'pending');
check('stale-after-rework-review-invalidated', reworkState.stages['code-reviewer'].status, 'invalidated');
const staleFinal = performFinalVerification({
  registry,
  taskState: reworkState,
  handoffs: [
    handoffFor('task-investigator'),
    handoffFor('implementer'),
    handoffFor('code-reviewer', { result: 'FAIL' }),
  ],
  artifactBytes: artifactBytesFromIdentities([
    identityFor('task-investigator'),
    identityFor('implementer'),
    identityFor('code-reviewer'),
  ]),
  capabilityEnabled: true,
  orchestrationCapabilityEnabled: true,
});
checkFalse('stale-evidence-after-rework-blocks-final', staleFinal.eligible);
checkTrue(
  'stale-evidence-after-rework-reason',
  staleFinal.blockedReasons.some(
    (reason) => reason.includes('rework-invalidation') || reason.includes('incomplete-gate') || reason.includes('unresolved-blocker')
  )
);

// Legacy compatibility: capability disabled does not break orchestration path
const legacyDisabled = performFinalVerification({
  registry,
  taskState: state,
  handoffs: goodHandoffs,
  artifactBytes: goodBytes,
  capabilityEnabled: false,
});
checkFalse('legacy-compatibility-disabled-not-eligible', legacyDisabled.eligible);
checkIncludes('legacy-compatibility-disabled-reason', legacyDisabled.blockedReasons, 'not enabled');

const orchWithoutIntegrity = evaluateWorkflow({
  registry,
  taskState: createInitialTaskState({ taskId: 'legacy-demo' }),
  capabilityEnabled: true,
});
checkTrue('legacy-orchestration-still-works', orchWithoutIntegrity.nextPermittedStage === 'task-investigator');

// Missing required evidence in final verification (PASS without handoff)
const missingEvidence = performFinalVerification({
  registry,
  taskState: state,
  handoffs: [],
  artifactBytes: goodBytes,
  capabilityEnabled: true,
  orchestrationCapabilityEnabled: true,
});
checkFalse('final-missing-required-evidence', missingEvidence.eligible);
checkIncludes('final-missing-required-evidence-reason', missingEvidence.blockedReasons, 'missing-required-evidence');

if (failed) {
  console.error('HANDOFF INTEGRITY SELF-TEST FAILED');
  process.exit(1);
}
console.log('HANDOFF INTEGRITY SELF-TEST OK');
