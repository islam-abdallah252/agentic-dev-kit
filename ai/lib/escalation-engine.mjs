import { UNAVAILABLE } from './handoff-integrity.mjs';
import {
  MODEL_ROUTING_CAPABILITY,
  selectModelAndEffort,
  shouldEscalate,
  validateModelRoutingPolicy,
} from './model-routing.mjs';

export const DYNAMIC_ESCALATION_CAPABILITY = 'dynamic-escalation-v1';
export const ESCALATION_SCHEMA_VERSION = '1.0.0';
export const ESCALATION_POLICY_VERSION = '1.0.0';

export const ESCALATION_DECISIONS = Object.freeze([
  'NO_ESCALATION',
  'ESCALATE',
  'RETRY_SAME_ROUTE',
  'REWORK_REQUIRED',
  'BLOCKED',
]);

export const ESCALATION_EVENT_KINDS = Object.freeze([
  'none',
  'fallback',
  'escalation',
  'retry',
  'rework',
  'blocked',
]);

const REQUIRED_DEPENDENCIES = Object.freeze([
  'handoff-v1',
  'verification-gates-v1',
  'agent-registry-v1',
  MODEL_ROUTING_CAPABILITY,
]);

const DEFAULT_BUDGETS = Object.freeze({
  maxAttemptsPerStage: 3,
  maxModelEscalationsPerStage: 2,
  maxTotalEscalationsPerTask: 4,
  maxRepeatedIdenticalRoute: 1,
});

const RUNTIME_NOTE = 'NOT VERIFIED — CODEX RUNTIME UNAVAILABLE';

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clone(value) {
  return structuredClone(value);
}

function uniqueStrings(values) {
  const out = [];
  for (const value of values ?? []) {
    if (nonEmptyString(value) && !out.includes(value)) out.push(value);
  }
  return out;
}

function positiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

export function isDynamicEscalationEnabled(workflowCapabilities = []) {
  return Array.isArray(workflowCapabilities) && workflowCapabilities.includes(DYNAMIC_ESCALATION_CAPABILITY);
}

export function requiredDynamicEscalationDependenciesPresent(workflowCapabilities = []) {
  const set = new Set(workflowCapabilities ?? []);
  return REQUIRED_DEPENDENCIES.every((capability) => set.has(capability));
}

/**
 * Validate the escalation policy document.
 * Policy/schema check only — not Codex runtime qualification.
 */
export function validateEscalationPolicy(policy) {
  const errors = [];
  if (!isPlainObject(policy)) return ['escalation policy must be a JSON object'];
  if (policy.schemaVersion !== ESCALATION_SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${ESCALATION_SCHEMA_VERSION}`);
  }
  if (policy.policyVersion !== ESCALATION_POLICY_VERSION) {
    errors.push(`policyVersion must be ${ESCALATION_POLICY_VERSION}`);
  }
  if (policy.capability !== DYNAMIC_ESCALATION_CAPABILITY) {
    errors.push(`capability must be ${DYNAMIC_ESCALATION_CAPABILITY}`);
  }
  if (!Array.isArray(policy.decisions) || policy.decisions.length === 0) {
    errors.push('decisions must be a non-empty array');
  } else {
    for (const decision of ESCALATION_DECISIONS) {
      if (!policy.decisions.includes(decision)) {
        errors.push(`decisions must include ${decision}`);
      }
    }
    for (const decision of policy.decisions) {
      if (!ESCALATION_DECISIONS.includes(decision)) {
        errors.push(`unknown decision ${decision}`);
      }
    }
  }
  if (!isPlainObject(policy.budgets)) {
    errors.push('budgets must be an object');
  } else {
    for (const key of Object.keys(DEFAULT_BUDGETS)) {
      if (!positiveInteger(policy.budgets[key])) {
        errors.push(`budgets.${key} must be a positive integer`);
      }
    }
  }
  if (!isPlainObject(policy.reasonCodes)) {
    errors.push('reasonCodes must be an object');
  }
  if (!Array.isArray(policy.evidenceTriggers)) {
    errors.push('evidenceTriggers must be an array');
  } else {
    const ids = new Set();
    for (const trigger of policy.evidenceTriggers) {
      if (!nonEmptyString(trigger?.id) || !nonEmptyString(trigger?.mapsTo) || !nonEmptyString(trigger?.reasonCode)) {
        errors.push('each evidence trigger requires id, mapsTo, and reasonCode');
        continue;
      }
      if (!ESCALATION_DECISIONS.includes(trigger.mapsTo)) {
        errors.push(`evidence trigger ${trigger.id} has unknown mapsTo ${trigger.mapsTo}`);
      }
      if (ids.has(trigger.id)) errors.push(`duplicate evidence trigger ${trigger.id}`);
      ids.add(trigger.id);
    }
  }
  if (!isPlainObject(policy.failureCategoryMap)) {
    errors.push('failureCategoryMap must be an object');
  } else {
    for (const [key, value] of Object.entries(policy.failureCategoryMap)) {
      if (value == null) continue;
      if (!isPlainObject(value) || !ESCALATION_DECISIONS.includes(value.decision) || !nonEmptyString(value.reasonCode)) {
        errors.push(`failureCategoryMap.${key} must be null or {decision, reasonCode}`);
      }
    }
  }
  if (!Array.isArray(policy.activation?.requires)) {
    errors.push('activation.requires must be an array');
  } else {
    for (const required of REQUIRED_DEPENDENCIES) {
      if (!policy.activation.requires.includes(required)) {
        errors.push(`activation.requires must include ${required}`);
      }
    }
  }
  return errors;
}

/**
 * Merge optional project overrides without mutating the generic policy.
 */
export function mergeEscalationOverrides(basePolicy, overrides = null) {
  const merged = clone(basePolicy);
  if (overrides == null) {
    return { policy: merged, errors: [] };
  }
  if (!isPlainObject(overrides)) {
    return { policy: merged, errors: ['project overrides must be a JSON object'] };
  }
  const errors = [];
  if (overrides.budgets != null) {
    if (!isPlainObject(overrides.budgets)) {
      errors.push('project overrides.budgets must be an object');
    } else {
      for (const [key, value] of Object.entries(overrides.budgets)) {
        if (!(key in DEFAULT_BUDGETS)) {
          errors.push(`unknown budget override ${key}`);
          continue;
        }
        if (!positiveInteger(value)) {
          errors.push(`budget override ${key} must be a positive integer`);
          continue;
        }
        merged.budgets[key] = value;
      }
    }
  }
  if (overrides.evidenceTriggers != null) {
    if (!Array.isArray(overrides.evidenceTriggers)) {
      errors.push('project overrides.evidenceTriggers must be an array');
    } else {
      const existing = new Map((merged.evidenceTriggers ?? []).map((item) => [item.id, item]));
      for (const trigger of overrides.evidenceTriggers) {
        if (!nonEmptyString(trigger?.id) || !nonEmptyString(trigger?.mapsTo) || !nonEmptyString(trigger?.reasonCode)) {
          errors.push('project override evidence triggers require id, mapsTo, and reasonCode');
          continue;
        }
        if (!ESCALATION_DECISIONS.includes(trigger.mapsTo)) {
          errors.push(`project override evidence trigger ${trigger.id} has unknown mapsTo`);
          continue;
        }
        existing.set(trigger.id, clone(trigger));
      }
      merged.evidenceTriggers = [...existing.values()];
    }
  }
  if (overrides.failureCategoryMap != null) {
    if (!isPlainObject(overrides.failureCategoryMap)) {
      errors.push('project overrides.failureCategoryMap must be an object');
    } else {
      for (const [key, value] of Object.entries(overrides.failureCategoryMap)) {
        if (value == null) {
          merged.failureCategoryMap[key] = null;
          continue;
        }
        if (!isPlainObject(value) || !ESCALATION_DECISIONS.includes(value.decision) || !nonEmptyString(value.reasonCode)) {
          errors.push(`project override failureCategoryMap.${key} is invalid`);
          continue;
        }
        merged.failureCategoryMap[key] = clone(value);
      }
    }
  }
  if (errors.length === 0) {
    errors.push(...validateEscalationPolicy(merged));
  }
  return { policy: merged, errors };
}

export function resolveBudgets(policy, budgetOverrides = null) {
  const base = {
    maxAttemptsPerStage: policy?.budgets?.maxAttemptsPerStage ?? DEFAULT_BUDGETS.maxAttemptsPerStage,
    maxModelEscalationsPerStage:
      policy?.budgets?.maxModelEscalationsPerStage ?? DEFAULT_BUDGETS.maxModelEscalationsPerStage,
    maxTotalEscalationsPerTask:
      policy?.budgets?.maxTotalEscalationsPerTask ?? DEFAULT_BUDGETS.maxTotalEscalationsPerTask,
    maxRepeatedIdenticalRoute:
      policy?.budgets?.maxRepeatedIdenticalRoute ?? DEFAULT_BUDGETS.maxRepeatedIdenticalRoute,
  };
  if (budgetOverrides == null) return base;
  if (!isPlainObject(budgetOverrides)) {
    throw new Error('budgetOverrides must be an object when provided');
  }
  const out = { ...base };
  for (const [key, value] of Object.entries(budgetOverrides)) {
    if (!(key in DEFAULT_BUDGETS)) {
      throw new Error(`unknown budget override ${key}`);
    }
    if (!positiveInteger(value)) {
      throw new Error(`budget override ${key} must be a positive integer`);
    }
    out[key] = value;
  }
  return out;
}

function countHistory(history = [], stageId) {
  const list = Array.isArray(history) ? history : [];
  const stageAttempts = list.filter((item) => item?.stageId === stageId).length;
  const stageEscalations = list.filter(
    (item) => item?.stageId === stageId && item?.decisionType === 'ESCALATE'
  ).length;
  const totalEscalations = list.filter((item) => item?.decisionType === 'ESCALATE').length;
  const identicalRouteRetries = list.filter(
    (item) => item?.stageId === stageId && item?.decisionType === 'RETRY_SAME_ROUTE'
  ).length;
  return { stageAttempts, stageEscalations, totalEscalations, identicalRouteRetries };
}

export function computeRemainingBudget({
  policy,
  stageId,
  escalationHistory = [],
  attemptNumber = 1,
  budgetOverrides = null,
} = {}) {
  const budgets = resolveBudgets(policy, budgetOverrides);
  const counts = countHistory(escalationHistory, stageId);
  // Current attempt is not yet recorded in history.
  const projectedStageAttempts = Math.max(counts.stageAttempts, attemptNumber - 1) + 1;
  return {
    limits: budgets,
    used: {
      stageAttempts: Math.max(counts.stageAttempts, attemptNumber - 1),
      modelEscalationsStage: counts.stageEscalations,
      totalEscalationsTask: counts.totalEscalations,
      identicalRouteRetries: counts.identicalRouteRetries,
    },
    remaining: {
      stageAttempts: Math.max(0, budgets.maxAttemptsPerStage - Math.max(counts.stageAttempts, attemptNumber - 1)),
      modelEscalationsStage: Math.max(0, budgets.maxModelEscalationsPerStage - counts.stageEscalations),
      totalEscalationsTask: Math.max(0, budgets.maxTotalEscalationsPerTask - counts.totalEscalations),
      identicalRouteRetries: Math.max(0, budgets.maxRepeatedIdenticalRoute - counts.identicalRouteRetries),
    },
    projectedStageAttempts,
  };
}

function routeFingerprint(routingDecision) {
  if (!routingDecision || typeof routingDecision !== 'object') return null;
  return [
    routingDecision.requestedModel ?? '',
    routingDecision.resolvedModel ?? '',
    routingDecision.requestedReasoningEffort ?? '',
    routingDecision.resolvedReasoningEffort ?? '',
    routingDecision.escalationApplied ? 'esc' : 'base',
  ].join('|');
}

function evidenceFingerprint(evidenceRefs = [], findings = []) {
  const refs = uniqueStrings(evidenceRefs);
  const findingIds = uniqueStrings(
    (findings ?? []).map((item) => (nonEmptyString(item?.id) ? item.id : nonEmptyString(item) ? item : null))
  );
  return [...refs, ...findingIds].sort().join('||');
}

function explanationFor(reasonCode, policy, detail = null) {
  const base = policy?.reasonCodes?.[reasonCode] ?? reasonCode;
  return detail ? `${base} (${detail})` : base;
}

function decisionBase(overrides = {}) {
  return {
    capability: DYNAMIC_ESCALATION_CAPABILITY,
    policyTestOnly: true,
    runtimeQualified: false,
    runtimeVerification: RUNTIME_NOTE,
    decision: 'BLOCKED',
    reasonCode: 'invalid-input',
    explanation: explanationFor('invalid-input', null),
    eventKind: 'blocked',
    isModelFallback: false,
    isEscalation: false,
    currentModel: null,
    currentEffort: null,
    proposedModel: null,
    proposedEffort: null,
    proposedRoutingDecision: null,
    evidenceRefs: [],
    attemptNumber: 1,
    previousAttemptId: null,
    newAttemptId: null,
    remainingBudget: null,
    budgetBefore: null,
    budgetAfter: null,
    requiresNewInvocation: false,
    invocation: null,
    orchestrationHint: {
      type: 'none',
      note: 'Parent remains responsible for workflow transitions and spawning.',
    },
    notes: [
      'Escalation decisions do not spawn agents or execute commands.',
      'Model fallback is distinct from complexity/evidence escalation.',
      'A stronger model does not convert FAIL into PASS.',
      RUNTIME_NOTE,
    ],
    ...overrides,
  };
}

function buildInvocation({
  decision,
  routingDecision,
  proposedRoutingDecision,
  previousAttemptId,
  newAttemptId,
  reasonCode,
}) {
  if (decision !== 'ESCALATE' && decision !== 'RETRY_SAME_ROUTE') return null;
  return {
    originalRequestedModel: routingDecision?.requestedModel ?? UNAVAILABLE,
    previouslyResolvedModel: routingDecision?.resolvedModel ?? UNAVAILABLE,
    newlyRequestedModel:
      proposedRoutingDecision?.requestedModel ??
      proposedRoutingDecision?.resolvedModel ??
      routingDecision?.requestedModel ??
      UNAVAILABLE,
    newReasoningEffort:
      proposedRoutingDecision?.requestedReasoningEffort ??
      proposedRoutingDecision?.resolvedReasoningEffort ??
      routingDecision?.resolvedReasoningEffort ??
      UNAVAILABLE,
    escalationReason: decision === 'ESCALATE' ? reasonCode : UNAVAILABLE,
    previousAttemptReference: previousAttemptId ?? UNAVAILABLE,
    newAttemptIdentifier: newAttemptId ?? UNAVAILABLE,
    parentMustSpawnNewInvocation: true,
    activeAgentMustNotSelfChangeModel: true,
  };
}

function orchestrationHintFor(decision) {
  switch (decision) {
    case 'REWORK_REQUIRED':
      return {
        type: 'authorize-rework',
        note: 'Use existing orchestration authorize-rework and downstream invalidation rules. Escalation does not bypass gates.',
      };
    case 'BLOCKED':
      return {
        type: 'complete-blocked',
        note: 'Record stage BLOCKED. Do not treat routing or runtime blockers as agent execution FAIL.',
      };
    case 'RETRY_SAME_ROUTE':
      return {
        type: 'retry-stage',
        note: 'Parent starts a new stage attempt on the same route with new evidence.',
      };
    case 'ESCALATE':
      return {
        type: 'retry-stage-with-escalation',
        note: 'Parent starts a new invocation with the escalated model/effort. Do not self-change model mid-invocation.',
      };
    case 'NO_ESCALATION':
    default:
      return {
        type: 'continue',
        note: 'No escalation lifecycle action. Continue with existing workflow gates.',
      };
  }
}

function applyBudgetAfter(budgetBefore, decision) {
  const used = clone(budgetBefore.used);
  const remaining = clone(budgetBefore.remaining);
  used.stageAttempts += 1;
  remaining.stageAttempts = Math.max(0, remaining.stageAttempts - 1);
  if (decision === 'ESCALATE') {
    used.modelEscalationsStage += 1;
    used.totalEscalationsTask += 1;
    remaining.modelEscalationsStage = Math.max(0, remaining.modelEscalationsStage - 1);
    remaining.totalEscalationsTask = Math.max(0, remaining.totalEscalationsTask - 1);
  }
  if (decision === 'RETRY_SAME_ROUTE') {
    used.identicalRouteRetries += 1;
    remaining.identicalRouteRetries = Math.max(0, remaining.identicalRouteRetries - 1);
  }
  return {
    limits: clone(budgetBefore.limits),
    used,
    remaining,
  };
}

function findEvidenceTrigger(policy, triggerId) {
  return (policy.evidenceTriggers ?? []).find((item) => item.id === triggerId) ?? null;
}

/**
 * Deterministic escalation / retry / rework / blocked decision.
 * Does not spawn agents or execute commands.
 */
export function decideEscalation({
  policy,
  routingPolicy = null,
  agentId,
  stageId = null,
  routingDecision = null,
  complexitySignals = [],
  complexityClassification = null,
  currentStage = null,
  attemptNumber = 1,
  escalationHistory = [],
  stageResult = null,
  findings = [],
  evidenceRefs = [],
  evidenceTriggers = [],
  failureCategory = 'none',
  remainingBudget = null,
  budgetOverrides = null,
  catalog = null,
  authorizeIdenticalRouteRetry = false,
  evidenceChanged = true,
  previousAttemptId = null,
  newAttemptId = null,
  forceEscalate = false,
  capabilityEnabled = true,
} = {}) {
  const resolvedStageId = stageId ?? currentStage ?? agentId ?? null;

  if (!capabilityEnabled) {
    return decisionBase({
      decision: 'NO_ESCALATION',
      reasonCode: 'capability-disabled',
      explanation: explanationFor('capability-disabled', policy),
      eventKind: 'none',
      attemptNumber,
      previousAttemptId,
      newAttemptId,
      currentModel: routingDecision?.resolvedModel ?? routingDecision?.requestedModel ?? UNAVAILABLE,
      currentEffort:
        routingDecision?.resolvedReasoningEffort ?? routingDecision?.requestedReasoningEffort ?? UNAVAILABLE,
      proposedModel: routingDecision?.resolvedModel ?? UNAVAILABLE,
      proposedEffort: routingDecision?.resolvedReasoningEffort ?? UNAVAILABLE,
      evidenceRefs: uniqueStrings(evidenceRefs),
      requiresNewInvocation: false,
      orchestrationHint: orchestrationHintFor('NO_ESCALATION'),
      notes: [
        'Capability disabled: preserve existing model-routing and host inheritance behavior.',
        'No escalation lifecycle mutation is applied.',
        RUNTIME_NOTE,
      ],
    });
  }

  const policyErrors = validateEscalationPolicy(policy);
  if (policyErrors.length > 0) {
    return decisionBase({
      decision: 'BLOCKED',
      reasonCode: 'invalid-input',
      explanation: explanationFor('invalid-input', policy, policyErrors.join('; ')),
      attemptNumber,
      previousAttemptId,
      newAttemptId,
      evidenceRefs: uniqueStrings(evidenceRefs),
      orchestrationHint: orchestrationHintFor('BLOCKED'),
    });
  }

  if (!nonEmptyString(agentId)) {
    return decisionBase({
      decision: 'BLOCKED',
      reasonCode: 'invalid-input',
      explanation: explanationFor('invalid-input', policy, 'agentId is required'),
      attemptNumber,
      previousAttemptId,
      newAttemptId,
      orchestrationHint: orchestrationHintFor('BLOCKED'),
    });
  }

  let budgetBefore;
  try {
    budgetBefore =
      remainingBudget != null
        ? {
            limits: resolveBudgets(policy, budgetOverrides),
            used: remainingBudget.used ?? computeRemainingBudget({
              policy,
              stageId: resolvedStageId,
              escalationHistory,
              attemptNumber,
              budgetOverrides,
            }).used,
            remaining: remainingBudget.remaining ?? remainingBudget,
          }
        : computeRemainingBudget({
            policy,
            stageId: resolvedStageId,
            escalationHistory,
            attemptNumber,
            budgetOverrides,
          });
  } catch (error) {
    return decisionBase({
      decision: 'BLOCKED',
      reasonCode: 'invalid-input',
      explanation: explanationFor('invalid-input', policy, String(error.message ?? error)),
      attemptNumber,
      previousAttemptId,
      newAttemptId,
      orchestrationHint: orchestrationHintFor('BLOCKED'),
    });
  }

  const refs = uniqueStrings(evidenceRefs);
  const triggerIds = uniqueStrings(evidenceTriggers);
  const currentModel = routingDecision?.resolvedModel ?? routingDecision?.requestedModel ?? null;
  const currentEffort =
    routingDecision?.resolvedReasoningEffort ?? routingDecision?.requestedReasoningEffort ?? null;

  const finish = ({
    decision,
    reasonCode,
    detail = null,
    eventKind,
    isModelFallback = false,
    isEscalation = false,
    proposedModel = currentModel,
    proposedEffort = currentEffort,
    proposedRoutingDecision = null,
    requiresNewInvocation = false,
  }) => {
    const budgetAfter = applyBudgetAfter(budgetBefore, decision);
    return decisionBase({
      decision,
      reasonCode,
      explanation: explanationFor(reasonCode, policy, detail),
      eventKind,
      isModelFallback,
      isEscalation,
      currentModel,
      currentEffort,
      proposedModel,
      proposedEffort,
      proposedRoutingDecision,
      evidenceRefs: refs,
      attemptNumber,
      previousAttemptId,
      newAttemptId: requiresNewInvocation ? newAttemptId ?? UNAVAILABLE : newAttemptId,
      remainingBudget: budgetAfter.remaining,
      budgetBefore,
      budgetAfter,
      requiresNewInvocation,
      invocation: buildInvocation({
        decision,
        routingDecision,
        proposedRoutingDecision,
        previousAttemptId,
        newAttemptId,
        reasonCode,
      }),
      orchestrationHint: orchestrationHintFor(decision),
      matchedEvidenceTriggers: triggerIds,
      matchedComplexity:
        complexityClassification?.matchedIds ??
        routingDecision?.matchedComplexity ??
        uniqueStrings(complexitySignals),
      failureCategory: failureCategory ?? 'none',
      stageResult,
      stageId: resolvedStageId,
      agentId,
    });
  };

  // --- Hard blockers first (never escalate) ---
  if (failureCategory === 'runtime-unavailable' || triggerIds.includes('runtime-failure-prevents-start')) {
    return finish({
      decision: 'BLOCKED',
      reasonCode: 'runtime-unavailable',
      eventKind: 'blocked',
    });
  }
  if (failureCategory === 'missing-user-input' || triggerIds.includes('missing-user-input')) {
    return finish({
      decision: 'BLOCKED',
      reasonCode: 'missing-user-input',
      eventKind: 'blocked',
    });
  }
  if (failureCategory === 'missing-permissions' || triggerIds.includes('missing-permissions')) {
    return finish({
      decision: 'BLOCKED',
      reasonCode: 'missing-permissions',
      eventKind: 'blocked',
    });
  }
  if (
    failureCategory === 'external-service-unavailable' ||
    triggerIds.includes('unavailable-external-services')
  ) {
    return finish({
      decision: 'BLOCKED',
      reasonCode: 'external-service-unavailable',
      eventKind: 'blocked',
    });
  }

  // Routing fallback / unavailable are not complexity escalations.
  if (routingDecision?.status === 'BLOCKED') {
    return finish({
      decision: 'BLOCKED',
      reasonCode: 'model-unavailable-blocked',
      detail: (routingDecision.blockedReasons ?? []).join('; ') || null,
      eventKind: 'blocked',
      isModelFallback: Boolean(routingDecision.fallbackReason && routingDecision.fallbackReason !== UNAVAILABLE),
    });
  }
  if (routingDecision?.fallbackUsed && stageResult !== 'FAIL' && !forceEscalate && triggerIds.length === 0) {
    // Observing fallback alone is not an escalation request.
    if (stageResult === 'PASS' || stageResult == null) {
      return finish({
        decision: 'NO_ESCALATION',
        reasonCode: 'model-unavailable-fallback',
        detail: typeof routingDecision.fallbackReason === 'string' ? routingDecision.fallbackReason : null,
        eventKind: 'fallback',
        isModelFallback: true,
        proposedModel: routingDecision.resolvedModel,
        proposedEffort: routingDecision.resolvedReasoningEffort,
      });
    }
  }

  // Non-escalation conditions.
  if (failureCategory === 'cosmetic' || triggerIds.includes('cosmetic-wording')) {
    return finish({
      decision: 'NO_ESCALATION',
      reasonCode: 'cosmetic-only',
      eventKind: 'none',
    });
  }
  if (failureCategory === 'task-length' || triggerIds.includes('task-length-alone')) {
    return finish({
      decision: 'NO_ESCALATION',
      reasonCode: 'task-length-alone',
      eventKind: 'none',
    });
  }
  if (
    failureCategory === 'baseline-preexisting' ||
    triggerIds.includes('baseline-preexisting-no-regression')
  ) {
    return finish({
      decision: 'NO_ESCALATION',
      reasonCode: 'baseline-failure-no-regression',
      eventKind: 'none',
    });
  }

  // Budget gates.
  if (budgetBefore.remaining.stageAttempts <= 0) {
    return finish({
      decision: 'BLOCKED',
      reasonCode: 'max-stage-attempts',
      detail: `limit=${budgetBefore.limits.maxAttemptsPerStage}`,
      eventKind: 'blocked',
    });
  }

  // Rework for confirmed defects (before escalation).
  const failureMapped = policy.failureCategoryMap?.[failureCategory] ?? null;
  if (failureMapped?.decision === 'REWORK_REQUIRED') {
    return finish({
      decision: 'REWORK_REQUIRED',
      reasonCode: failureMapped.reasonCode,
      eventKind: 'rework',
      requiresNewInvocation: false,
    });
  }

  // Explicit evidence triggers.
  const escalateTrigger = triggerIds
    .map((id) => findEvidenceTrigger(policy, id))
    .find((item) => item && item.mapsTo === 'ESCALATE');

  // Complexity via existing model-routing rules (do not duplicate criteria).
  let complexityEscalation = { escalate: false, reason: null, matchedCriteria: [] };
  if (routingPolicy) {
    const routingErrors = validateModelRoutingPolicy(routingPolicy);
    if (routingErrors.length > 0) {
      return finish({
        decision: 'BLOCKED',
        reasonCode: 'invalid-input',
        detail: `routing-policy:${routingErrors.join('; ')}`,
        eventKind: 'blocked',
      });
    }
    complexityEscalation = shouldEscalate(routingPolicy, agentId, {
      signalIds: complexitySignals,
      forceEscalate,
    });
    if (complexityEscalation.error) {
      return finish({
        decision: 'BLOCKED',
        reasonCode: 'invalid-input',
        detail: complexityEscalation.error,
        eventKind: 'blocked',
      });
    }
  } else if (forceEscalate) {
    complexityEscalation = { escalate: true, reason: 'parent-requested-escalation', matchedCriteria: [] };
  }

  const wantsEscalation = Boolean(
    forceEscalate || complexityEscalation.escalate || escalateTrigger || failureCategory === 'repeated-failure'
  );

  if (wantsEscalation) {
    if (budgetBefore.remaining.modelEscalationsStage <= 0) {
      return finish({
        decision: 'BLOCKED',
        reasonCode: 'max-model-escalations-stage',
        detail: `limit=${budgetBefore.limits.maxModelEscalationsPerStage}`,
        eventKind: 'blocked',
      });
    }
    if (budgetBefore.remaining.totalEscalationsTask <= 0) {
      return finish({
        decision: 'BLOCKED',
        reasonCode: 'max-total-escalations-task',
        detail: `limit=${budgetBefore.limits.maxTotalEscalationsPerTask}`,
        eventKind: 'blocked',
      });
    }

    let proposedRoutingDecision = null;
    if (routingPolicy) {
      proposedRoutingDecision = selectModelAndEffort({
        policy: routingPolicy,
        agentId,
        catalog,
        complexitySignals,
        forceEscalate: true,
        capabilityEnabled: true,
      });
      if (proposedRoutingDecision.status === 'BLOCKED') {
        return finish({
          decision: 'BLOCKED',
          reasonCode: 'model-unavailable-blocked',
          detail: (proposedRoutingDecision.blockedReasons ?? []).join('; ') || null,
          eventKind: 'blocked',
          proposedRoutingDecision,
          isModelFallback: Boolean(proposedRoutingDecision.fallbackUsed),
        });
      }
    }

    // Reject repeated identical escalated route when evidence is unchanged.
    const fingerprint = routeFingerprint(proposedRoutingDecision ?? routingDecision);
    const evidenceFp = evidenceFingerprint(refs, findings);
    const priorSame = (escalationHistory ?? []).filter(
      (item) =>
        item?.stageId === resolvedStageId &&
        item?.decisionType === 'ESCALATE' &&
        item?.routeFingerprint === fingerprint &&
        item?.evidenceFingerprint === evidenceFp
    );
    if (priorSame.length > 0 && !evidenceChanged && !authorizeIdenticalRouteRetry) {
      return finish({
        decision: 'BLOCKED',
        reasonCode: 'repeated-identical-route',
        eventKind: 'blocked',
        proposedRoutingDecision,
      });
    }

    let reasonCode = 'complexity-trigger';
    let detail = complexityEscalation.reason;
    if (escalateTrigger) {
      reasonCode = escalateTrigger.reasonCode === 'repeated-failure' ? 'repeated-failure' : 'evidence-trigger';
      detail = escalateTrigger.id;
    } else if (failureCategory === 'repeated-failure') {
      reasonCode = 'repeated-failure';
      detail = 'failureCategory=repeated-failure';
    } else if (forceEscalate && !complexityEscalation.escalate) {
      reasonCode = 'complexity-trigger';
      detail = 'parent-requested-escalation';
    }

    return finish({
      decision: 'ESCALATE',
      reasonCode,
      detail,
      eventKind: 'escalation',
      isEscalation: true,
      isModelFallback: Boolean(proposedRoutingDecision?.fallbackUsed),
      proposedModel: proposedRoutingDecision?.resolvedModel ?? null,
      proposedEffort: proposedRoutingDecision?.resolvedReasoningEffort ?? null,
      proposedRoutingDecision,
      requiresNewInvocation: true,
    });
  }

  // Retry same route for recoverable operation failures.
  if (failureMapped?.decision === 'RETRY_SAME_ROUTE' || failureCategory === 'operation-failed') {
    if (!evidenceChanged && !authorizeIdenticalRouteRetry) {
      return finish({
        decision: 'BLOCKED',
        reasonCode: 'repeated-identical-route',
        eventKind: 'blocked',
      });
    }
    if (budgetBefore.remaining.identicalRouteRetries <= 0) {
      return finish({
        decision: 'BLOCKED',
        reasonCode: 'repeated-identical-route',
        detail: `identical-route-budget=${budgetBefore.limits.maxRepeatedIdenticalRoute}`,
        eventKind: 'blocked',
      });
    }
    return finish({
      decision: 'RETRY_SAME_ROUTE',
      reasonCode: 'retry-operation-failed',
      eventKind: 'retry',
      proposedModel: currentModel,
      proposedEffort: currentEffort,
      proposedRoutingDecision: routingDecision,
      requiresNewInvocation: true,
    });
  }

  // Sufficient evidence / PASS / no action.
  if (stageResult === 'PASS' || failureCategory === 'none' || failureCategory == null) {
    return finish({
      decision: 'NO_ESCALATION',
      reasonCode: 'evidence-sufficient',
      eventKind: 'none',
      isModelFallback: Boolean(routingDecision?.fallbackUsed),
    });
  }

  // FAIL without a mapped category: do not invent escalation.
  if (stageResult === 'FAIL') {
    return finish({
      decision: 'REWORK_REQUIRED',
      reasonCode: 'rework-defect-found',
      detail: 'unmapped-fail-defaults-to-rework',
      eventKind: 'rework',
    });
  }

  if (stageResult === 'BLOCKED') {
    return finish({
      decision: 'BLOCKED',
      reasonCode: 'runtime-unavailable',
      detail: 'stageResult=BLOCKED',
      eventKind: 'blocked',
    });
  }

  return finish({
    decision: 'NO_ESCALATION',
    reasonCode: 'evidence-sufficient',
    eventKind: 'none',
  });
}

/**
 * Build an additive escalation audit record for provenance.
 * Never invents runtime ids, token usage, or timestamps.
 */
export function createEscalationAuditRecord(decision, {
  runtimeSessionId = UNAVAILABLE,
} = {}) {
  return {
    decisionType: decision?.decision ?? UNAVAILABLE,
    reasonCode: decision?.reasonCode ?? UNAVAILABLE,
    eventKind: decision?.eventKind ?? UNAVAILABLE,
    previousAttempt: decision?.previousAttemptId ?? UNAVAILABLE,
    newAttempt: decision?.newAttemptId ?? UNAVAILABLE,
    requestedModel: decision?.invocation?.newlyRequestedModel ?? decision?.proposedModel ?? UNAVAILABLE,
    resolvedModel: decision?.proposedRoutingDecision?.resolvedModel ?? decision?.proposedModel ?? UNAVAILABLE,
    requestedReasoningEffort:
      decision?.invocation?.newReasoningEffort ?? decision?.proposedEffort ?? UNAVAILABLE,
    resolvedReasoningEffort:
      decision?.proposedRoutingDecision?.resolvedReasoningEffort ?? decision?.proposedEffort ?? UNAVAILABLE,
    isModelFallback: Boolean(decision?.isModelFallback),
    isEscalation: Boolean(decision?.isEscalation),
    evidenceRefs: clone(decision?.evidenceRefs ?? []),
    budgetBefore: decision?.budgetBefore ? clone(decision.budgetBefore) : UNAVAILABLE,
    budgetAfter: decision?.budgetAfter ? clone(decision.budgetAfter) : UNAVAILABLE,
    runtimeSessionId: runtimeSessionId ?? UNAVAILABLE,
    runtimeVerification: RUNTIME_NOTE,
    notes: [
      'fallback versus escalation are distinct event kinds',
      'Unavailable runtime metadata remains explicit',
      'ADK never invents model identity, token usage, cost, or execution timestamps',
    ],
  };
}

export function validateEscalationAuditRecord(record) {
  const errors = [];
  if (!isPlainObject(record)) return ['escalation audit must be an object'];
  for (const field of [
    'decisionType',
    'reasonCode',
    'eventKind',
    'previousAttempt',
    'newAttempt',
    'requestedModel',
    'resolvedModel',
    'isModelFallback',
    'isEscalation',
    'runtimeSessionId',
  ]) {
    if (record[field] === undefined) {
      errors.push(`${field} is required (use unavailable when not exposed)`);
    }
  }
  if (
    nonEmptyString(record.decisionType) &&
    !ESCALATION_DECISIONS.includes(record.decisionType)
  ) {
    errors.push(`decisionType is invalid: ${record.decisionType}`);
  }
  if (
    isPlainObject(record.decisionType) &&
    record.decisionType.status !== 'unavailable' &&
    record.decisionType.status !== 'unknown'
  ) {
    errors.push('decisionType object must be unavailable/unknown or a decision string');
  }
  return errors;
}

/**
 * Attach escalation audit onto an existing provenance object without removing prior fields.
 */
export function attachEscalationAudit(provenance, decision, options = {}) {
  const next = isPlainObject(provenance) ? clone(provenance) : {};
  next.escalationAudit = createEscalationAuditRecord(decision, options);
  if (decision?.isEscalation && decision?.reasonCode) {
    next.escalationReason = decision.reasonCode;
  }
  if (decision?.isModelFallback && decision?.proposedRoutingDecision?.fallbackReason) {
    next.fallbackReason = decision.proposedRoutingDecision.fallbackReason;
  } else if (decision?.eventKind === 'fallback' && decision?.explanation) {
    next.fallbackReason = decision.reasonCode;
  }
  next.notes = uniqueStrings([
    ...(Array.isArray(next.notes) ? next.notes : []),
    'escalationAudit distinguishes fallback, escalation, retry, rework, and blocked events',
  ]);
  return next;
}

/**
 * History entry helper for parents that persist attempt records.
 */
export function createEscalationHistoryEntry(decision, {
  attemptId = null,
  stageId = null,
  evidenceFingerprintValue = null,
} = {}) {
  return {
    attemptId: attemptId ?? decision?.newAttemptId ?? null,
    stageId: stageId ?? decision?.stageId ?? null,
    decisionType: decision?.decision ?? null,
    reasonCode: decision?.reasonCode ?? null,
    eventKind: decision?.eventKind ?? null,
    requestedModel: decision?.proposedModel ?? null,
    resolvedModel: decision?.proposedRoutingDecision?.resolvedModel ?? decision?.proposedModel ?? null,
    effort: decision?.proposedEffort ?? null,
    routeFingerprint: routeFingerprint(decision?.proposedRoutingDecision ?? {
      requestedModel: decision?.currentModel,
      resolvedModel: decision?.currentModel,
      requestedReasoningEffort: decision?.currentEffort,
      resolvedReasoningEffort: decision?.currentEffort,
      escalationApplied: decision?.isEscalation,
    }),
    evidenceFingerprint: evidenceFingerprintValue ?? evidenceFingerprint(decision?.evidenceRefs ?? []),
  };
}

/**
 * Optional additive task-state escalation slice. Never migrates legacy states automatically.
 */
export function createEmptyEscalationState() {
  return {
    schemaVersion: ESCALATION_SCHEMA_VERSION,
    capability: DYNAMIC_ESCALATION_CAPABILITY,
    totalEscalations: 0,
    attemptsByStage: {},
    history: [],
  };
}

export function ensureEscalationState(taskState) {
  const next = clone(taskState);
  if (!isPlainObject(next.escalation)) {
    next.escalation = createEmptyEscalationState();
  }
  return next;
}

export function recordEscalationDecision(taskState, decision, { attemptId = null } = {}) {
  const next = ensureEscalationState(taskState);
  const stageId = decision?.stageId ?? next.currentStage ?? null;
  const entry = createEscalationHistoryEntry(decision, { attemptId, stageId });
  next.escalation.history.push(entry);
  if (!next.escalation.attemptsByStage[stageId]) {
    next.escalation.attemptsByStage[stageId] = {
      attempts: 0,
      escalations: 0,
      retries: 0,
    };
  }
  next.escalation.attemptsByStage[stageId].attempts += 1;
  if (decision?.decision === 'ESCALATE') {
    next.escalation.attemptsByStage[stageId].escalations += 1;
    next.escalation.totalEscalations += 1;
  }
  if (decision?.decision === 'RETRY_SAME_ROUTE') {
    next.escalation.attemptsByStage[stageId].retries += 1;
  }
  return next;
}
