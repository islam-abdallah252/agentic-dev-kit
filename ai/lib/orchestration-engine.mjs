import { validateAgentRegistry } from './agent-registry.mjs';

export const ORCHESTRATION_CAPABILITY = 'orchestration-engine-v1';
export const TASK_STATE_SCHEMA_VERSION = '1.0.0';

export const STAGE_IDS = [
  'task-investigator',
  'implementer',
  'code-reviewer',
  'test-engineer',
  'ui-reviewer',
  'parent-final-verification',
];

export const STAGE_EXECUTION_STATUSES = [
  'pending',
  'running',
  'PASS',
  'FAIL',
  'BLOCKED',
  'NOT APPLICABLE',
  'invalidated',
];

export const FINAL_TASK_STATUSES = ['READY FOR QA', 'BLOCKED', 'NOT READY'];
export const UI_APPLICABILITY = ['pending', 'required', 'NOT APPLICABLE'];

const TERMINAL_SUCCESS = new Set(['PASS', 'NOT APPLICABLE']);
const ACTIVE_BLOCKERS = new Set(['FAIL', 'BLOCKED', 'running']);
const COMPLETION_STATUSES = new Set(['PASS', 'FAIL', 'BLOCKED', 'NOT APPLICABLE']);

const DEFAULT_REPORT_ARTIFACTS = {
  'task-investigator': 'investigation-report',
  implementer: 'implementation-report',
  'code-reviewer': 'code-review-report',
  'test-engineer': 'test-report',
  'ui-reviewer': 'ui-verification-report',
  'parent-final-verification': 'delivery-report',
};

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function clone(value) {
  return structuredClone(value);
}

function stageIndex(stageId) {
  return STAGE_IDS.indexOf(stageId);
}

function emptyStageRecord() {
  return {
    status: 'pending',
    agentId: null,
    revision: 0,
    inputArtifacts: [],
    outputArtifacts: [],
    inputRevisions: {},
    outputRevisions: {},
    startedAt: null,
    completedAt: null,
    invalidationReason: null,
    history: [],
  };
}

function snapshotStage(stage) {
  return {
    status: stage.status,
    agentId: stage.agentId,
    revision: stage.revision,
    inputArtifacts: clone(stage.inputArtifacts ?? []),
    outputArtifacts: clone(stage.outputArtifacts ?? []),
    inputRevisions: clone(stage.inputRevisions ?? {}),
    outputRevisions: clone(stage.outputRevisions ?? {}),
    startedAt: stage.startedAt ?? null,
    completedAt: stage.completedAt ?? null,
    invalidationReason: stage.invalidationReason ?? null,
  };
}

function requiredCapabilitiesPresent(capabilities) {
  const set = new Set(capabilities ?? []);
  return (
    set.has('handoff-v1') &&
    set.has('verification-gates-v1') &&
    set.has('agent-registry-v1') &&
    set.has(ORCHESTRATION_CAPABILITY)
  );
}

function decisionBase(overrides = {}) {
  return {
    engine: ORCHESTRATION_CAPABILITY,
    calculatesOnly: true,
    doesNotSpawnAgents: true,
    trusted: false,
    capabilityEnabled: false,
    currentState: null,
    nextPermittedStage: null,
    requiredPredecessors: [],
    missingPrerequisites: [],
    blockedReasons: [],
    invalidOrStaleResults: [],
    readyForFinalVerification: false,
    taskComplete: false,
    permittedActions: [],
    rejectedTransition: null,
    proposedState: null,
    ...overrides,
  };
}

function pushUnique(list, value) {
  if (value && !list.includes(value)) list.push(value);
}

export function createInitialTaskState({
  taskId,
  workflowCapabilities = [
    'handoff-v1',
    'verification-gates-v1',
    'agent-registry-v1',
    ORCHESTRATION_CAPABILITY,
  ],
  applicability = { uiReviewer: 'pending', reason: null },
  createdAt = null,
} = {}) {
  if (!nonEmptyString(taskId)) {
    throw new Error('taskId is required');
  }
  const stages = {};
  for (const stageId of STAGE_IDS) stages[stageId] = emptyStageRecord();
  return {
    schemaVersion: TASK_STATE_SCHEMA_VERSION,
    capability: ORCHESTRATION_CAPABILITY,
    taskId,
    workflowCapabilities: [...workflowCapabilities],
    currentStage: 'task-investigator',
    currentStageExecutionStatus: 'pending',
    finalTaskStatus: null,
    applicability: {
      uiReviewer: applicability.uiReviewer ?? 'pending',
      reason: applicability.reason ?? null,
    },
    stages,
    reworkHistory: [],
    createdAt,
    updatedAt: createdAt,
  };
}

export function validateTaskState(state) {
  const errors = [];
  if (!state || typeof state !== 'object' || Array.isArray(state)) {
    return ['task state must be a JSON object'];
  }
  if (state.schemaVersion !== TASK_STATE_SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${TASK_STATE_SCHEMA_VERSION}`);
  }
  if (state.capability !== ORCHESTRATION_CAPABILITY) {
    errors.push(`capability must be ${ORCHESTRATION_CAPABILITY}`);
  }
  if (!nonEmptyString(state.taskId)) errors.push('taskId is required');
  if (!Array.isArray(state.workflowCapabilities)) {
    errors.push('workflowCapabilities must be an array');
  } else if (!requiredCapabilitiesPresent(state.workflowCapabilities)) {
    errors.push(
      'workflowCapabilities must include handoff-v1, verification-gates-v1, agent-registry-v1, and orchestration-engine-v1'
    );
  }
  if (!STAGE_IDS.includes(state.currentStage) && state.currentStage !== null) {
    errors.push('currentStage is invalid');
  }
  if (!STAGE_EXECUTION_STATUSES.includes(state.currentStageExecutionStatus)) {
    errors.push('currentStageExecutionStatus is invalid');
  }
  if (state.finalTaskStatus !== null && !FINAL_TASK_STATUSES.includes(state.finalTaskStatus)) {
    errors.push('finalTaskStatus is invalid');
  }
  if (!state.applicability || !UI_APPLICABILITY.includes(state.applicability.uiReviewer)) {
    errors.push('applicability.uiReviewer must be pending, required, or NOT APPLICABLE');
  }
  if (!state.stages || typeof state.stages !== 'object' || Array.isArray(state.stages)) {
    errors.push('stages must be an object');
  } else {
    for (const stageId of STAGE_IDS) {
      const stage = state.stages[stageId];
      if (!stage || typeof stage !== 'object') {
        errors.push(`missing stage record for ${stageId}`);
        continue;
      }
      if (!STAGE_EXECUTION_STATUSES.includes(stage.status)) {
        errors.push(`${stageId} status is invalid`);
      }
      if (stage.status === 'NOT APPLICABLE' && stageId !== 'ui-reviewer') {
        errors.push(`only ui-reviewer may be NOT APPLICABLE (${stageId})`);
      }
      if (stage.agentId !== null && stage.agentId !== stageId) {
        errors.push(`${stageId} agentId must match the stage role identity`);
      }
      if (!Number.isInteger(stage.revision) || stage.revision < 0) {
        errors.push(`${stageId} revision must be a non-negative integer`);
      }
      for (const field of ['inputArtifacts', 'outputArtifacts', 'history']) {
        if (!Array.isArray(stage[field])) errors.push(`${stageId}.${field} must be an array`);
      }
      for (const field of ['inputRevisions', 'outputRevisions']) {
        if (!stage[field] || typeof stage[field] !== 'object' || Array.isArray(stage[field])) {
          errors.push(`${stageId}.${field} must be an object`);
        }
      }
    }
  }
  if (!Array.isArray(state.reworkHistory)) errors.push('reworkHistory must be an array');
  return errors;
}

function stageSatisfied(stage, stageId, applicability) {
  if (!stage) return false;
  if (stageId === 'ui-reviewer' && applicability.uiReviewer === 'NOT APPLICABLE') {
    return stage.status === 'NOT APPLICABLE';
  }
  return stage.status === 'PASS';
}

function requiredPredecessors(stageId, applicability) {
  const index = stageIndex(stageId);
  if (index <= 0) return [];
  return STAGE_IDS.slice(0, index).filter((id) => {
    if (id === 'ui-reviewer') return applicability.uiReviewer === 'required';
    return true;
  });
}

function collectMissingPredecessors(state, stageId) {
  const missing = [];
  for (const predecessor of requiredPredecessors(stageId, state.applicability)) {
    if (!stageSatisfied(state.stages[predecessor], predecessor, state.applicability)) {
      missing.push(predecessor);
    }
  }
  return missing;
}

function artifactEntries(artifactIndex = {}) {
  return artifactIndex && typeof artifactIndex === 'object' ? artifactIndex : {};
}

function inspectArtifacts(state, artifactIndex) {
  const invalidOrStaleResults = [];
  const index = artifactEntries(artifactIndex);

  for (const stageId of STAGE_IDS) {
    const stage = state.stages[stageId];
    if (!stage || !COMPLETION_STATUSES.has(stage.status) || stage.status === 'NOT APPLICABLE') continue;

    const reportKey = DEFAULT_REPORT_ARTIFACTS[stageId];
    const reportRef =
      (stage.outputArtifacts ?? []).find((item) => item?.artifactType === reportKey || item?.name === reportKey) ??
      (stage.outputArtifacts ?? [])[0];

    if (stage.status === 'PASS' && (!reportRef || !nonEmptyString(reportRef.path ?? reportRef.ref ?? reportRef.name))) {
      invalidOrStaleResults.push({
        stageId,
        kind: 'missing-report',
        detail: `${stageId} PASS lacks a report artifact reference`,
      });
      continue;
    }

    const lookupKey = reportRef?.path ?? reportRef?.ref ?? reportRef?.name;
    if (lookupKey && Object.prototype.hasOwnProperty.call(index, lookupKey)) {
      const entry = index[lookupKey];
      if (entry?.corrupted === true) {
        invalidOrStaleResults.push({
          stageId,
          kind: 'corrupted-artifact',
          detail: `${lookupKey} is corrupted`,
        });
      } else if (entry?.present === false) {
        invalidOrStaleResults.push({
          stageId,
          kind: 'missing-artifact',
          detail: `${lookupKey} is missing`,
        });
      } else if (
        entry?.revision !== undefined &&
        stage.outputRevisions?.[lookupKey] !== undefined &&
        String(entry.revision) !== String(stage.outputRevisions[lookupKey])
      ) {
        invalidOrStaleResults.push({
          stageId,
          kind: 'stale-artifact-revision',
          detail: `${lookupKey} revision does not match recorded output revision`,
        });
      }
    } else if (stage.status === 'PASS' && Object.keys(index).length > 0 && lookupKey) {
      invalidOrStaleResults.push({
        stageId,
        kind: 'missing-artifact',
        detail: `${lookupKey} is not present in the artifact index`,
      });
    }

    for (const [inputKey, expectedRevision] of Object.entries(stage.inputRevisions ?? {})) {
      const producer = STAGE_IDS.find((id) => {
        const outputs = state.stages[id]?.outputRevisions ?? {};
        return Object.prototype.hasOwnProperty.call(outputs, inputKey);
      });
      if (!producer) continue;
      const current = state.stages[producer]?.outputRevisions?.[inputKey];
      if (current !== undefined && String(current) !== String(expectedRevision)) {
        invalidOrStaleResults.push({
          stageId,
          kind: 'stale-input-revision',
          detail: `${stageId} input ${inputKey} is stale relative to ${producer}`,
        });
      }
    }
  }

  return invalidOrStaleResults;
}

function findBlockingStage(state) {
  for (const stageId of STAGE_IDS) {
    const status = state.stages[stageId]?.status;
    if (status === 'FAIL' || status === 'BLOCKED' || status === 'running') {
      return { stageId, status };
    }
  }
  return null;
}

function firstIncompleteStage(state) {
  for (const stageId of STAGE_IDS) {
    if (stageId === 'ui-reviewer' && state.applicability.uiReviewer === 'NOT APPLICABLE') {
      const ui = state.stages['ui-reviewer'];
      if (ui.status === 'NOT APPLICABLE') continue;
      if (ui.status === 'pending' || ui.status === 'invalidated') return stageId;
      if (ACTIVE_BLOCKERS.has(ui.status)) return stageId;
      continue;
    }
    const status = state.stages[stageId]?.status;
    if (TERMINAL_SUCCESS.has(status)) continue;
    return stageId;
  }
  return null;
}

function allRequiredGatesPassed(state) {
  for (const stageId of STAGE_IDS) {
    if (stageId === 'parent-final-verification') continue;
    if (stageId === 'ui-reviewer' && state.applicability.uiReviewer === 'NOT APPLICABLE') {
      if (state.stages[stageId]?.status !== 'NOT APPLICABLE') return false;
      continue;
    }
    if (state.stages[stageId]?.status !== 'PASS') return false;
  }
  return true;
}

function syncCurrentPointers(state) {
  const blocker = findBlockingStage(state);
  if (blocker) {
    state.currentStage = blocker.stageId;
    state.currentStageExecutionStatus = blocker.status;
    return;
  }
  const next = firstIncompleteStage(state);
  if (!next) {
    state.currentStage = 'parent-final-verification';
    state.currentStageExecutionStatus = state.stages['parent-final-verification'].status;
    return;
  }
  state.currentStage = next;
  state.currentStageExecutionStatus = state.stages[next].status;
}

function invalidateDownstream(state, fromStageId, reason, at = null) {
  const start = stageIndex(fromStageId);
  const invalidated = [];
  for (let i = start + 1; i < STAGE_IDS.length; i += 1) {
    const stageId = STAGE_IDS[i];
    const stage = state.stages[stageId];
    if (!stage) continue;
    if (stageId === 'ui-reviewer' && state.applicability.uiReviewer === 'NOT APPLICABLE' && stage.status === 'NOT APPLICABLE') {
      continue;
    }
    if (['pending'].includes(stage.status)) continue;
    if (stage.status === 'invalidated') continue;
    stage.history.push(snapshotStage(stage));
    stage.status = 'invalidated';
    stage.invalidationReason = reason;
    stage.agentId = null;
    stage.completedAt = null;
    stage.startedAt = null;
    invalidated.push(stageId);
  }
  state.reworkHistory.push({
    fromStageId,
    reason,
    invalidated,
    at,
  });
  if (state.finalTaskStatus === 'READY FOR QA') state.finalTaskStatus = null;
  return invalidated;
}

function ensureRegistry(registry) {
  const errors = validateAgentRegistry(registry);
  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, errors: [] };
}

function roleExists(registry, stageId) {
  return (registry.roles ?? []).some((role) => role.id === stageId);
}

function computePermittedActions(state) {
  const actions = [];
  const incomplete = firstIncompleteStage(state);
  const blocker = findBlockingStage(state);

  if (blocker?.status === 'running') {
    for (const status of ['PASS', 'FAIL', 'BLOCKED']) {
      actions.push({ type: 'complete', stageId: blocker.stageId, status });
    }
    return actions;
  }

  if (blocker?.status === 'FAIL' || blocker?.status === 'BLOCKED') {
    if (blocker.status === 'FAIL' && blocker.stageId !== 'task-investigator') {
      actions.push({
        type: 'authorize-rework',
        stageId: 'implementer',
        reason: `${blocker.stageId} returned FAIL`,
      });
    }
    return actions;
  }

  if (incomplete) {
    if (
      incomplete === 'ui-reviewer' &&
      state.applicability.uiReviewer === 'NOT APPLICABLE' &&
      state.stages['ui-reviewer'].status !== 'NOT APPLICABLE'
    ) {
      actions.push({ type: 'mark-not-applicable', stageId: 'ui-reviewer' });
    } else if (state.stages[incomplete].status === 'pending' || state.stages[incomplete].status === 'invalidated') {
      actions.push({ type: 'start', stageId: incomplete, agentId: incomplete });
    }
  }

  if (allRequiredGatesPassed(state) && state.stages['parent-final-verification'].status === 'PASS') {
    for (const status of FINAL_TASK_STATUSES) {
      actions.push({ type: 'set-final-status', status });
    }
  }

  return actions;
}

function applyStart(state, transition, at) {
  const stageId = transition.stageId;
  const stage = state.stages[stageId];
  const errors = [];
  if (!STAGE_IDS.includes(stageId)) errors.push(`unknown stage ${stageId}`);
  if (transition.agentId && transition.agentId !== stageId) {
    errors.push('invalid agent identity for stage');
  }
  if (!['pending', 'invalidated'].includes(stage?.status)) {
    errors.push(`cannot start ${stageId} from status ${stage?.status}`);
  }
  const missing = collectMissingPredecessors(state, stageId);
  if (missing.length > 0) errors.push(`missing predecessors: ${missing.join(', ')}`);
  if (
    stageId === 'ui-reviewer' &&
    state.applicability.uiReviewer === 'NOT APPLICABLE'
  ) {
    errors.push('ui-reviewer is NOT APPLICABLE; use mark-not-applicable');
  }
  if (
    stageId === 'ui-reviewer' &&
    state.applicability.uiReviewer === 'pending'
  ) {
    errors.push('ui applicability has not been decided');
  }
  if (errors.length) return { errors };

  stage.history.push(snapshotStage(stage));
  stage.status = 'running';
  stage.agentId = stageId;
  stage.revision += 1;
  stage.startedAt = at ?? null;
  stage.completedAt = null;
  stage.invalidationReason = null;
  stage.inputArtifacts = clone(transition.inputArtifacts ?? stage.inputArtifacts ?? []);
  stage.inputRevisions = clone(transition.inputRevisions ?? stage.inputRevisions ?? {});
  syncCurrentPointers(state);
  state.updatedAt = at ?? state.updatedAt;
  return { errors: [], state };
}

function applyComplete(state, transition, at) {
  const stageId = transition.stageId;
  const stage = state.stages[stageId];
  const status = transition.status;
  const errors = [];
  if (!STAGE_IDS.includes(stageId)) errors.push(`unknown stage ${stageId}`);
  if (!['PASS', 'FAIL', 'BLOCKED'].includes(status)) errors.push('invalid completion status');
  if (stage?.status !== 'running') errors.push(`cannot complete ${stageId} from status ${stage?.status}`);
  if (transition.agentId && transition.agentId !== stageId) errors.push('invalid agent identity for stage');
  if (status === 'PASS') {
    const outputs = transition.outputArtifacts ?? [];
    if (!Array.isArray(outputs) || outputs.length === 0) {
      errors.push('PASS requires output artifact references');
    }
  }
  if (stageId === 'task-investigator' && status === 'PASS') {
    const decision = transition.uiApplicability ?? transition.applicability?.uiReviewer;
    if (decision && !['required', 'NOT APPLICABLE'].includes(decision)) {
      errors.push('investigation PASS requires ui applicability required or NOT APPLICABLE');
    }
  }
  if (errors.length) return { errors };

  stage.status = status;
  stage.agentId = stageId;
  stage.completedAt = at ?? null;
  stage.outputArtifacts = clone(transition.outputArtifacts ?? []);
  stage.outputRevisions = clone(transition.outputRevisions ?? {});
  if (transition.inputArtifacts) stage.inputArtifacts = clone(transition.inputArtifacts);
  if (transition.inputRevisions) stage.inputRevisions = clone(transition.inputRevisions);

  if (stageId === 'task-investigator' && status === 'PASS') {
    const decision =
      transition.uiApplicability ??
      transition.applicability?.uiReviewer ??
      state.applicability.uiReviewer;
    if (decision === 'required' || decision === 'NOT APPLICABLE') {
      state.applicability.uiReviewer = decision;
      state.applicability.reason = transition.uiApplicabilityReason ?? transition.applicability?.reason ?? state.applicability.reason;
    }
  }

  if (status === 'PASS' && stageId === 'parent-final-verification') {
    // Final status remains a separate vocabulary decision.
  }

  syncCurrentPointers(state);
  state.updatedAt = at ?? state.updatedAt;
  return { errors: [], state };
}

function applyNotApplicable(state, transition, at) {
  const errors = [];
  if (transition.stageId !== 'ui-reviewer') {
    errors.push('only ui-reviewer may be marked NOT APPLICABLE');
  }
  if (state.applicability.uiReviewer !== 'NOT APPLICABLE') {
    errors.push('ui applicability must be NOT APPLICABLE before marking the stage');
  }
  if (state.stages['test-engineer']?.status !== 'PASS') {
    errors.push('test-engineer must PASS before UI NOT APPLICABLE can close the UI gate');
  }
  const missing = collectMissingPredecessors(state, 'ui-reviewer');
  if (missing.length) errors.push(`missing predecessors: ${missing.join(', ')}`);
  const stage = state.stages['ui-reviewer'];
  if (!['pending', 'invalidated'].includes(stage.status)) {
    errors.push(`cannot mark ui-reviewer NOT APPLICABLE from status ${stage.status}`);
  }
  if (!nonEmptyString(transition.reason ?? state.applicability.reason)) {
    errors.push('NOT APPLICABLE requires a reason');
  }
  if (errors.length) return { errors };

  stage.history.push(snapshotStage(stage));
  stage.status = 'NOT APPLICABLE';
  stage.agentId = null;
  stage.revision += 1;
  stage.completedAt = at ?? null;
  stage.invalidationReason = null;
  state.applicability.reason = transition.reason ?? state.applicability.reason;
  syncCurrentPointers(state);
  state.updatedAt = at ?? state.updatedAt;
  return { errors: [], state };
}

function applyRework(state, transition, at) {
  const stageId = transition.stageId ?? 'implementer';
  const errors = [];
  if (!STAGE_IDS.includes(stageId)) errors.push(`unknown stage ${stageId}`);
  if (!nonEmptyString(transition.reason)) errors.push('rework requires a reason');
  if (!transition.authorized) errors.push('rework must be explicitly authorized');

  const blocker = findBlockingStage(state);
  const completedOk = state.stages[stageId]?.status === 'PASS';
  if (!blocker && !completedOk && state.stages[stageId]?.status !== 'FAIL') {
    errors.push('rework is not authorized from the current workflow state');
  }
  if (errors.length) return { errors };

  const stage = state.stages[stageId];
  stage.history.push(snapshotStage(stage));
  invalidateDownstream(state, stageId, transition.reason, at);
  stage.status = 'pending';
  stage.agentId = null;
  stage.invalidationReason = transition.reason;
  stage.completedAt = null;
  stage.startedAt = null;
  // Preserve prior outputArtifacts/outputRevisions in history; clear active pointers so PASS cannot be reused silently.
  stage.outputArtifacts = [];
  stage.outputRevisions = {};
  syncCurrentPointers(state);
  state.updatedAt = at ?? state.updatedAt;
  return { errors: [], state };
}

function applyFinalStatus(state, transition) {
  const errors = [];
  if (!FINAL_TASK_STATUSES.includes(transition.status)) errors.push('invalid final task status');
  if (state.stages['parent-final-verification']?.status !== 'PASS') {
    errors.push('final task status requires parent-final-verification PASS');
  }
  if (!allRequiredGatesPassed(state)) {
    errors.push('final task status requires all required gates to have passed');
  }
  if (errors.length) return { errors };
  state.finalTaskStatus = transition.status;
  return { errors: [], state };
}

function applyTransition(state, transition, at = null) {
  switch (transition?.type) {
    case 'start':
      return applyStart(state, transition, at);
    case 'complete':
      return applyComplete(state, transition, at);
    case 'mark-not-applicable':
      return applyNotApplicable(state, transition, at);
    case 'authorize-rework':
      return applyRework(state, { ...transition, authorized: transition.authorized !== false }, at);
    case 'set-final-status':
      return applyFinalStatus(state, transition);
    default:
      return { errors: [`unknown transition type ${transition?.type}`] };
  }
}

/**
 * Deterministic workflow calculator. Does not spawn agents or execute commands.
 */
export function evaluateWorkflow({
  registry,
  taskState,
  capabilityEnabled = false,
  proposedTransition = null,
  artifactIndex = {},
  at = null,
} = {}) {
  if (!capabilityEnabled) {
    return decisionBase({
      capabilityEnabled: false,
      blockedReasons: [`${ORCHESTRATION_CAPABILITY} is not enabled; use the installed lifecycle without this engine`],
      trusted: true,
    });
  }

  const registryCheck = ensureRegistry(registry);
  if (!registryCheck.ok) {
    return decisionBase({
      capabilityEnabled: true,
      blockedReasons: registryCheck.errors.map((error) => `registry: ${error}`),
    });
  }

  const stateErrors = validateTaskState(taskState);
  if (stateErrors.length > 0) {
    return decisionBase({
      capabilityEnabled: true,
      blockedReasons: stateErrors.map((error) => `task-state: ${error}`),
      rejectedTransition: proposedTransition
        ? { transition: proposedTransition, reasons: stateErrors }
        : null,
    });
  }

  for (const stageId of STAGE_IDS) {
    if (!roleExists(registry, stageId)) {
      return decisionBase({
        capabilityEnabled: true,
        blockedReasons: [`registry is missing required role ${stageId}`],
      });
    }
  }

  const working = clone(taskState);
  const invalidOrStaleResults = inspectArtifacts(working, artifactIndex);
  const blockedReasons = [];
  const missingPrerequisites = [];

  if (invalidOrStaleResults.length > 0) {
    for (const item of invalidOrStaleResults) {
      blockedReasons.push(`${item.kind}: ${item.detail}`);
    }
  }

  let rejectedTransition = null;
  let proposedState = null;

  if (proposedTransition) {
    if (invalidOrStaleResults.length > 0 && proposedTransition.type !== 'authorize-rework') {
      rejectedTransition = {
        transition: proposedTransition,
        reasons: ['state contains invalid or stale results; repair or authorize rework before continuing'],
      };
    } else {
      const result = applyTransition(working, proposedTransition, at);
      if (result.errors.length > 0) {
        rejectedTransition = { transition: proposedTransition, reasons: result.errors };
      } else {
        proposedState = result.state;
      }
    }
  }

  const view = proposedState ?? working;
  const blocker = findBlockingStage(view);
  const next = firstIncompleteStage(view);

  if (blocker?.status === 'BLOCKED') {
    pushUnique(blockedReasons, `${blocker.stageId} is BLOCKED`);
  }
  if (blocker?.status === 'FAIL') {
    pushUnique(blockedReasons, `${blocker.stageId} is FAIL`);
  }

  if (next) {
    missingPrerequisites.push(...collectMissingPredecessors(view, next));
  }

  const readyForFinalVerification =
    invalidOrStaleResults.length === 0 &&
    allRequiredGatesPassed(view) &&
    (view.stages['parent-final-verification'].status === 'pending' ||
      view.stages['parent-final-verification'].status === 'invalidated' ||
      view.stages['parent-final-verification'].status === 'running');

  const taskComplete =
    view.stages['parent-final-verification'].status === 'PASS' &&
    view.finalTaskStatus === 'READY FOR QA' &&
    invalidOrStaleResults.length === 0;

  const trusted = stateErrors.length === 0 && (proposedTransition ? rejectedTransition === null : true);

  return decisionBase({
    capabilityEnabled: true,
    trusted: trusted && invalidOrStaleResults.length === 0,
    currentState: {
      taskId: view.taskId,
      currentStage: view.currentStage,
      currentStageExecutionStatus: view.currentStageExecutionStatus,
      finalTaskStatus: view.finalTaskStatus,
      applicability: clone(view.applicability),
      stages: clone(view.stages),
    },
    nextPermittedStage: blocker?.status === 'running' ? blocker.stageId : next,
    requiredPredecessors: next ? requiredPredecessors(next, view.applicability) : [],
    missingPrerequisites: [...new Set(missingPrerequisites)],
    blockedReasons,
    invalidOrStaleResults,
    readyForFinalVerification,
    taskComplete,
    permittedActions: invalidOrStaleResults.length > 0 && !proposedState
      ? computePermittedActions(view).filter((action) => action.type === 'authorize-rework')
      : computePermittedActions(view),
    rejectedTransition,
    proposedState,
  });
}

export function isOrchestrationCapabilityEnabled(workflowCapabilities = []) {
  return Array.isArray(workflowCapabilities) && workflowCapabilities.includes(ORCHESTRATION_CAPABILITY);
}
