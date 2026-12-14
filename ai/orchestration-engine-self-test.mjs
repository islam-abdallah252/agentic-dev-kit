import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { validateAgentRegistry } from './lib/agent-registry.mjs';
import {
  ORCHESTRATION_CAPABILITY,
  createInitialTaskState,
  evaluateWorkflow,
  validateTaskState,
} from './lib/orchestration-engine.mjs';

const aiRoot = path.dirname(fileURLToPath(import.meta.url));
const registry = JSON.parse(fs.readFileSync(path.join(aiRoot, 'core', 'agent-registry.json'), 'utf8'));
let failed = false;

function check(name, actual, expected) {
  const passed = Object.is(actual, expected) || JSON.stringify(actual) === JSON.stringify(expected);
  console.log('ORCH-TEST', name, passed ? 'PASS' : 'FAIL');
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

function report(stageId, revision = 1) {
  const name = {
    'task-investigator': 'investigation-report',
    implementer: 'implementation-report',
    'code-reviewer': 'code-review-report',
    'test-engineer': 'test-report',
    'ui-reviewer': 'ui-verification-report',
    'parent-final-verification': 'delivery-report',
  }[stageId];
  const file = `.agentic/tasks/demo/${stageId}-r${revision}.md`;
  return {
    outputArtifacts: [{ name, artifactType: name, path: file }],
    outputRevisions: { [file]: `rev-${revision}` },
  };
}

function artifactIndexFromState(state) {
  const index = {};
  for (const stageId of Object.keys(state.stages)) {
    for (const [file, revision] of Object.entries(state.stages[stageId].outputRevisions ?? {})) {
      index[file] = { present: true, revision };
    }
  }
  return index;
}

function evaluate(state, extras = {}) {
  return evaluateWorkflow({
    registry,
    taskState: state,
    capabilityEnabled: true,
    artifactIndex: artifactIndexFromState(state),
    ...extras,
  });
}

function apply(state, transition, extras = {}) {
  const decision = evaluate(state, { proposedTransition: transition, ...extras });
  checkTrue(`apply:${transition.type}:${transition.stageId || transition.status}:accepted`, !decision.rejectedTransition);
  return decision.proposedState;
}

function reject(state, transition, fragment, extras = {}) {
  const decision = evaluate(state, { proposedTransition: transition, ...extras });
  checkTrue(`reject:${transition.type}:${fragment}`, Boolean(decision.rejectedTransition));
  const reasons = decision.rejectedTransition?.reasons?.join('; ') ?? '';
  checkTrue(`reject-reason:${fragment}`, reasons.includes(fragment));
  return decision;
}

check('registry-foundation', validateAgentRegistry(registry).length, 0);

const initial = createInitialTaskState({ taskId: 'demo-task' });
check('valid-initial-state', validateTaskState(initial).length, 0);
check('initial-stage', initial.currentStage, 'task-investigator');
check('initial-status', initial.currentStageExecutionStatus, 'pending');

const disabled = evaluateWorkflow({
  registry,
  taskState: initial,
  capabilityEnabled: false,
});
checkTrue('capability-disabled-blocks-engine', disabled.blockedReasons[0].includes('not enabled'));
check('capability-disabled-no-next', disabled.nextPermittedStage, null);

let state = initial;
state = apply(state, { type: 'start', stageId: 'task-investigator', agentId: 'task-investigator' });
check('pending-to-running', state.stages['task-investigator'].status, 'running');

state = apply(state, {
  type: 'complete',
  stageId: 'task-investigator',
  agentId: 'task-investigator',
  status: 'PASS',
  uiApplicability: 'NOT APPLICABLE',
  uiApplicabilityReason: 'no frontend or UI impact',
  ...report('task-investigator'),
});
check('running-to-pass', state.stages['task-investigator'].status, 'PASS');
check('ui-applicability-not-applicable', state.applicability.uiReviewer, 'NOT APPLICABLE');

reject(
  createInitialTaskState({ taskId: 'illegal-pass' }),
  {
    type: 'complete',
    stageId: 'task-investigator',
    status: 'PASS',
    ...report('task-investigator'),
  },
  'cannot complete'
);

reject(
  state,
  { type: 'start', stageId: 'code-reviewer', agentId: 'code-reviewer' },
  'missing predecessors'
);

reject(
  state,
  { type: 'start', stageId: 'implementer', agentId: 'wrong-agent' },
  'invalid agent identity'
);

reject(
  state,
  {
    type: 'mark-not-applicable',
    stageId: 'implementer',
    reason: 'nope',
  },
  'only ui-reviewer'
);

state = apply(state, { type: 'start', stageId: 'implementer', agentId: 'implementer' });
state = apply(state, {
  type: 'complete',
  stageId: 'implementer',
  agentId: 'implementer',
  status: 'PASS',
  ...report('implementer'),
});

{
  const resume = evaluate(state);
  check('resume-after-implementer', resume.nextPermittedStage, 'code-reviewer');
  checkTrue('resume-preserves-investigation', state.stages['task-investigator'].status === 'PASS');
}

state = apply(state, { type: 'start', stageId: 'code-reviewer', agentId: 'code-reviewer' });
state = apply(state, {
  type: 'complete',
  stageId: 'code-reviewer',
  agentId: 'code-reviewer',
  status: 'PASS',
  ...report('code-reviewer'),
});
check('resume-after-review', evaluate(state).nextPermittedStage, 'test-engineer');

state = apply(state, { type: 'start', stageId: 'test-engineer', agentId: 'test-engineer' });
state = apply(state, {
  type: 'complete',
  stageId: 'test-engineer',
  agentId: 'test-engineer',
  status: 'PASS',
  ...report('test-engineer'),
});
check('resume-after-test-without-ui', evaluate(state).nextPermittedStage, 'ui-reviewer');

state = apply(state, {
  type: 'mark-not-applicable',
  stageId: 'ui-reviewer',
  reason: 'no frontend or UI impact',
});
check('conditional-ui-not-applicable', state.stages['ui-reviewer'].status, 'NOT APPLICABLE');
checkTrue('ready-for-final-after-gates', evaluate(state).readyForFinalVerification);

state = apply(state, { type: 'start', stageId: 'parent-final-verification', agentId: 'parent-final-verification' });
state = apply(state, {
  type: 'complete',
  stageId: 'parent-final-verification',
  agentId: 'parent-final-verification',
  status: 'PASS',
  ...report('parent-final-verification'),
});
state = apply(state, { type: 'set-final-status', status: 'READY FOR QA' });
check('final-task-completion', state.finalTaskStatus, 'READY FOR QA');
checkTrue('task-complete-flag', evaluate(state).taskComplete);

reject(
  createInitialTaskState({ taskId: 'final-too-early' }),
  { type: 'set-final-status', status: 'READY FOR QA' },
  'final task status requires'
);

// Running → FAIL / BLOCKED and resume-from-BLOCKED / rework paths
let failPath = createInitialTaskState({ taskId: 'fail-path' });
failPath = apply(failPath, { type: 'start', stageId: 'task-investigator', agentId: 'task-investigator' });
failPath = apply(failPath, {
  type: 'complete',
  stageId: 'task-investigator',
  agentId: 'task-investigator',
  status: 'PASS',
  uiApplicability: 'required',
  uiApplicabilityReason: 'UI screens change',
  ...report('task-investigator'),
});
failPath = apply(failPath, { type: 'start', stageId: 'implementer', agentId: 'implementer' });
failPath = apply(failPath, {
  type: 'complete',
  stageId: 'implementer',
  agentId: 'implementer',
  status: 'PASS',
  ...report('implementer'),
});
failPath = apply(failPath, { type: 'start', stageId: 'code-reviewer', agentId: 'code-reviewer' });
failPath = apply(failPath, {
  type: 'complete',
  stageId: 'code-reviewer',
  agentId: 'code-reviewer',
  status: 'FAIL',
  outputArtifacts: [{ name: 'code-review-report', path: '.agentic/tasks/fail-path/03-code-review.md' }],
  outputRevisions: { '.agentic/tasks/fail-path/03-code-review.md': 'rev-1' },
});
check('running-to-fail', failPath.stages['code-reviewer'].status, 'FAIL');
checkFalse('fail-is-not-pass', evaluate(failPath).readyForFinalVerification);
checkTrue(
  'fail-permits-rework',
  evaluate(failPath).permittedActions.some((action) => action.type === 'authorize-rework')
);

failPath = apply(failPath, {
  type: 'authorize-rework',
  stageId: 'implementer',
  reason: 'code-reviewer returned FAIL',
  authorized: true,
});
check('rework-after-review-resets-implementer', failPath.stages.implementer.status, 'pending');
check('rework-invalidates-review', failPath.stages['code-reviewer'].status, 'invalidated');
checkTrue('rework-preserves-investigation', failPath.stages['task-investigator'].status === 'PASS');
checkTrue('rework-history-recorded', failPath.reworkHistory.length === 1);
checkTrue(
  'history-preserves-failed-review',
  failPath.stages['code-reviewer'].history.some((entry) => entry.status === 'FAIL')
);

let blockedPath = createInitialTaskState({ taskId: 'blocked-path' });
blockedPath = apply(blockedPath, { type: 'start', stageId: 'task-investigator', agentId: 'task-investigator' });
blockedPath = apply(blockedPath, {
  type: 'complete',
  stageId: 'task-investigator',
  agentId: 'task-investigator',
  status: 'BLOCKED',
  outputArtifacts: [{ name: 'investigation-report', path: '.agentic/tasks/blocked-path/01.md' }],
});
check('running-to-blocked', blockedPath.stages['task-investigator'].status, 'BLOCKED');
const blockedDecision = evaluate(blockedPath);
checkTrue('resume-from-blocked', blockedDecision.blockedReasons.some((reason) => reason.includes('BLOCKED')));
check('resume-from-blocked-stage', blockedDecision.nextPermittedStage, 'task-investigator');

// Rework after implementation and testing, with UI required path
let uiPath = createInitialTaskState({ taskId: 'ui-path' });
uiPath = apply(uiPath, { type: 'start', stageId: 'task-investigator', agentId: 'task-investigator' });
uiPath = apply(uiPath, {
  type: 'complete',
  stageId: 'task-investigator',
  agentId: 'task-investigator',
  status: 'PASS',
  uiApplicability: 'required',
  ...report('task-investigator'),
});
uiPath = apply(uiPath, { type: 'start', stageId: 'implementer', agentId: 'implementer' });
uiPath = apply(uiPath, {
  type: 'complete',
  stageId: 'implementer',
  agentId: 'implementer',
  status: 'PASS',
  ...report('implementer'),
});
uiPath = apply(uiPath, {
  type: 'authorize-rework',
  stageId: 'implementer',
  reason: 'authorized implementation revision',
  authorized: true,
});
check('rework-after-implementation', uiPath.stages.implementer.status, 'pending');
check('downstream-invalidation-review', uiPath.stages['code-reviewer'].status, 'pending');

uiPath = apply(uiPath, { type: 'start', stageId: 'implementer', agentId: 'implementer' });
uiPath = apply(uiPath, {
  type: 'complete',
  stageId: 'implementer',
  agentId: 'implementer',
  status: 'PASS',
  ...report('implementer', 2),
});
uiPath = apply(uiPath, { type: 'start', stageId: 'code-reviewer', agentId: 'code-reviewer' });
uiPath = apply(uiPath, {
  type: 'complete',
  stageId: 'code-reviewer',
  agentId: 'code-reviewer',
  status: 'PASS',
  ...report('code-reviewer', 2),
});
uiPath = apply(uiPath, { type: 'start', stageId: 'test-engineer', agentId: 'test-engineer' });
uiPath = apply(uiPath, {
  type: 'complete',
  stageId: 'test-engineer',
  agentId: 'test-engineer',
  status: 'PASS',
  ...report('test-engineer', 2),
});
check('resume-after-test-with-ui', evaluate(uiPath).nextPermittedStage, 'ui-reviewer');

uiPath = apply(uiPath, {
  type: 'authorize-rework',
  stageId: 'implementer',
  reason: 'test-engineer requested fix',
  authorized: true,
});
check('rework-after-testing-invalidates-test', uiPath.stages['test-engineer'].status, 'invalidated');
checkTrue('unaffected-investigation-preserved', uiPath.stages['task-investigator'].status === 'PASS');

uiPath = apply(uiPath, { type: 'start', stageId: 'implementer', agentId: 'implementer' });
uiPath = apply(uiPath, {
  type: 'complete',
  stageId: 'implementer',
  agentId: 'implementer',
  status: 'PASS',
  ...report('implementer', 3),
});
uiPath = apply(uiPath, { type: 'start', stageId: 'code-reviewer', agentId: 'code-reviewer' });
uiPath = apply(uiPath, {
  type: 'complete',
  stageId: 'code-reviewer',
  agentId: 'code-reviewer',
  status: 'PASS',
  ...report('code-reviewer', 3),
});
uiPath = apply(uiPath, { type: 'start', stageId: 'test-engineer', agentId: 'test-engineer' });
uiPath = apply(uiPath, {
  type: 'complete',
  stageId: 'test-engineer',
  agentId: 'test-engineer',
  status: 'PASS',
  ...report('test-engineer', 3),
});
uiPath = apply(uiPath, { type: 'start', stageId: 'ui-reviewer', agentId: 'ui-reviewer' });
uiPath = apply(uiPath, {
  type: 'complete',
  stageId: 'ui-reviewer',
  agentId: 'ui-reviewer',
  status: 'PASS',
  ...report('ui-reviewer', 3),
});
checkTrue('final-verification-eligibility-with-ui', evaluate(uiPath).readyForFinalVerification);

// Missing report / corrupted / stale artifact
let evidence = createInitialTaskState({ taskId: 'evidence' });
evidence = apply(evidence, { type: 'start', stageId: 'task-investigator', agentId: 'task-investigator' });
reject(
  evidence,
  {
    type: 'complete',
    stageId: 'task-investigator',
    agentId: 'task-investigator',
    status: 'PASS',
    uiApplicability: 'NOT APPLICABLE',
    outputArtifacts: [],
  },
  'PASS requires output artifact'
);

evidence = apply(evidence, {
  type: 'complete',
  stageId: 'task-investigator',
  agentId: 'task-investigator',
  status: 'PASS',
  uiApplicability: 'NOT APPLICABLE',
  uiApplicabilityReason: 'no UI',
  ...report('task-investigator'),
});

{
  const reportPath = '.agentic/tasks/demo/task-investigator-r1.md';
  const missingArtifact = evaluateWorkflow({
    registry,
    taskState: evidence,
    capabilityEnabled: true,
    artifactIndex: {
      [reportPath]: { present: false, revision: 'rev-1' },
    },
  });
  checkTrue(
    'missing-report-artifact-index',
    missingArtifact.invalidOrStaleResults.some((item) => item.kind === 'missing-artifact')
  );
}

{
  const corrupted = evaluateWorkflow({
    registry,
    taskState: evidence,
    capabilityEnabled: true,
    artifactIndex: {
      '.agentic/tasks/demo/task-investigator-r1.md': { present: true, corrupted: true, revision: 'rev-1' },
    },
  });
  checkTrue(
    'corrupted-artifact',
    corrupted.invalidOrStaleResults.some((item) => item.kind === 'corrupted-artifact')
  );
}

evidence = apply(evidence, { type: 'start', stageId: 'implementer', agentId: 'implementer' });
evidence = apply(evidence, {
  type: 'complete',
  stageId: 'implementer',
  agentId: 'implementer',
  status: 'PASS',
  inputRevisions: { '.agentic/tasks/demo/task-investigator-r1.md': 'rev-1' },
  ...report('implementer'),
});
evidence.stages['task-investigator'].outputRevisions['.agentic/tasks/demo/task-investigator-r1.md'] = 'rev-changed';
{
  const stale = evaluate(evidence);
  checkTrue(
    'stale-artifact-revision',
    stale.invalidOrStaleResults.some((item) => item.kind === 'stale-input-revision')
  );
  checkFalse('stale-state-not-trusted', stale.trusted);
}

reject(
  createInitialTaskState({ taskId: 'bad-status' }),
  {
    type: 'complete',
    stageId: 'task-investigator',
    agentId: 'task-investigator',
    status: 'PASSED',
  },
  'invalid completion status'
);

const invalidState = createInitialTaskState({ taskId: 'invalid-status-field' });
invalidState.stages.implementer.status = 'SKIPPED';
checkTrue(
  'invalid-status-rejected-by-schema',
  validateTaskState(invalidState).some((error) => error.includes('status is invalid'))
);

// Illegal silent skip of mandatory stage
const skip = createInitialTaskState({ taskId: 'skip' });
reject(skip, { type: 'start', stageId: 'test-engineer', agentId: 'test-engineer' }, 'missing predecessors');

// Capability-enabled happy path already covered; confirm enabled decision shape
checkTrue('capability-enabled-behavior', evaluate(initial).capabilityEnabled);

if (failed) process.exit(1);
console.log('ORCHESTRATION ENGINE SELF-TEST OK');
