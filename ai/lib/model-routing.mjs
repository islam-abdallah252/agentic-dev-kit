import { UNAVAILABLE, createProvenanceRecord } from './handoff-integrity.mjs';

export const MODEL_ROUTING_CAPABILITY = 'model-routing-v1';
export const MODEL_ROUTING_SCHEMA_VERSION = '1.0.0';
export const MODEL_ROUTING_POLICY_VERSION = '1.0.0';

export const SUPPORTED_REASONING_EFFORTS = Object.freeze(['low', 'medium', 'high', 'xhigh']);

export const REQUIRED_AGENT_IDS = Object.freeze([
  'task-investigator',
  'implementer',
  'code-reviewer',
  'test-engineer',
  'ui-reviewer',
  'parent-final-verification',
]);

const REQUIRED_DEPENDENCIES = Object.freeze(['handoff-v1', 'verification-gates-v1', 'agent-registry-v1']);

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

export function isModelRoutingEnabled(workflowCapabilities = []) {
  return Array.isArray(workflowCapabilities) && workflowCapabilities.includes(MODEL_ROUTING_CAPABILITY);
}

export function requiredModelRoutingDependenciesPresent(workflowCapabilities = []) {
  const set = new Set(workflowCapabilities ?? []);
  return REQUIRED_DEPENDENCIES.every((capability) => set.has(capability));
}

/**
 * Validate a model-routing policy document.
 * This is a policy/schema check, not Codex runtime qualification.
 */
export function validateModelRoutingPolicy(policy) {
  const errors = [];
  if (!isPlainObject(policy)) return ['model routing policy must be a JSON object'];
  if (policy.schemaVersion !== MODEL_ROUTING_SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${MODEL_ROUTING_SCHEMA_VERSION}`);
  }
  if (policy.policyVersion !== MODEL_ROUTING_POLICY_VERSION) {
    errors.push(`policyVersion must be ${MODEL_ROUTING_POLICY_VERSION}`);
  }
  if (policy.capability !== MODEL_ROUTING_CAPABILITY) {
    errors.push(`capability must be ${MODEL_ROUTING_CAPABILITY}`);
  }
  if (!Array.isArray(policy.supportedReasoningEfforts) || policy.supportedReasoningEfforts.length === 0) {
    errors.push('supportedReasoningEfforts must be a non-empty array');
  } else {
    for (const effort of policy.supportedReasoningEfforts) {
      if (!SUPPORTED_REASONING_EFFORTS.includes(effort)) {
        errors.push(`unsupported reasoning effort in policy catalog: ${effort}`);
      }
    }
  }
  if (!Array.isArray(policy.complexityCriteria) || policy.complexityCriteria.length === 0) {
    errors.push('complexityCriteria must be a non-empty array');
  }
  const criteriaIds = new Set();
  for (const criterion of policy.complexityCriteria ?? []) {
    if (!nonEmptyString(criterion?.id) || !nonEmptyString(criterion?.description)) {
      errors.push('each complexity criterion requires id and description');
      continue;
    }
    if (criteriaIds.has(criterion.id)) errors.push(`duplicate complexity criterion ${criterion.id}`);
    criteriaIds.add(criterion.id);
  }
  if (!isPlainObject(policy.escalationRules)) {
    errors.push('escalationRules must be an object');
  }
  if (!isPlainObject(policy.fallbackRules)) {
    errors.push('fallbackRules must be an object');
  } else if (policy.fallbackRules.silentSubstitution !== false) {
    errors.push('fallbackRules.silentSubstitution must be false');
  }
  if (!isPlainObject(policy.agents)) {
    errors.push('agents must be an object keyed by agent id');
    return errors;
  }

  for (const agentId of REQUIRED_AGENT_IDS) {
    if (!Object.prototype.hasOwnProperty.call(policy.agents, agentId)) {
      errors.push(`missing routing entry for agent ${agentId}`);
    }
  }

  for (const [agentId, entry] of Object.entries(policy.agents)) {
    if (!REQUIRED_AGENT_IDS.includes(agentId)) {
      errors.push(`unknown agent routing entry ${agentId}`);
      continue;
    }
    if (!isPlainObject(entry)) {
      errors.push(`${agentId} routing entry must be an object`);
      continue;
    }
    if (!nonEmptyString(entry.defaultModel)) {
      errors.push(`${agentId} missing defaultModel`);
    }
    if (!nonEmptyString(entry.defaultReasoningEffort)) {
      errors.push(`${agentId} missing defaultReasoningEffort`);
    } else if (!(policy.supportedReasoningEfforts ?? []).includes(entry.defaultReasoningEffort)) {
      errors.push(`${agentId} has unsupported defaultReasoningEffort ${entry.defaultReasoningEffort}`);
    }
    if (!nonEmptyString(entry.escalationModel)) {
      errors.push(`${agentId} missing escalationModel`);
    }
    if (!nonEmptyString(entry.escalationReasoningEffort)) {
      errors.push(`${agentId} missing escalationReasoningEffort`);
    } else if (!(policy.supportedReasoningEfforts ?? []).includes(entry.escalationReasoningEffort)) {
      errors.push(`${agentId} has unsupported escalationReasoningEffort ${entry.escalationReasoningEffort}`);
    }
    if (!Array.isArray(entry.fallbackSequence)) {
      errors.push(`${agentId} fallbackSequence must be an array`);
    } else {
      for (const model of entry.fallbackSequence) {
        if (!nonEmptyString(model)) errors.push(`${agentId} fallbackSequence entries must be non-empty strings`);
      }
    }
    if (!Array.isArray(entry.minimumRequiredCapabilities) || entry.minimumRequiredCapabilities.length === 0) {
      errors.push(`${agentId} minimumRequiredCapabilities must be a non-empty array`);
    }
    if (!nonEmptyString(entry.availabilityRequirement)) {
      errors.push(`${agentId} availabilityRequirement is required`);
    }
    if (!nonEmptyString(entry.routingRationale)) {
      errors.push(`${agentId} routingRationale is required`);
    }
    if (!Array.isArray(entry.complexityEscalationCriteria)) {
      errors.push(`${agentId} complexityEscalationCriteria must be an array`);
    } else {
      for (const criterionId of entry.complexityEscalationCriteria) {
        if (!criteriaIds.has(criterionId)) {
          errors.push(`${agentId} references unknown complexity criterion ${criterionId}`);
        }
      }
    }
  }

  return errors;
}

/**
 * Merge optional project overrides without mutating the generic policy.
 * Agent entries replace matching defaults entirely. Criteria may append by id.
 */
export function mergeProjectOverrides(basePolicy, overrides = null) {
  const merged = clone(basePolicy);
  if (overrides == null) {
    return { policy: merged, errors: [] };
  }
  if (!isPlainObject(overrides)) {
    return { policy: merged, errors: ['project overrides must be a JSON object'] };
  }
  const errors = [];
  if (overrides.agents != null) {
    if (!isPlainObject(overrides.agents)) {
      errors.push('project overrides.agents must be an object');
    } else {
      for (const [agentId, entry] of Object.entries(overrides.agents)) {
        if (!REQUIRED_AGENT_IDS.includes(agentId)) {
          errors.push(`project override references unknown agent ${agentId}`);
          continue;
        }
        merged.agents[agentId] = clone(entry);
      }
    }
  }
  if (overrides.complexityCriteria != null) {
    if (!Array.isArray(overrides.complexityCriteria)) {
      errors.push('project overrides.complexityCriteria must be an array');
    } else {
      const existing = new Set((merged.complexityCriteria ?? []).map((item) => item.id));
      for (const criterion of overrides.complexityCriteria) {
        if (!nonEmptyString(criterion?.id) || !nonEmptyString(criterion?.description)) {
          errors.push('project override complexity criteria require id and description');
          continue;
        }
        if (existing.has(criterion.id)) {
          const index = merged.complexityCriteria.findIndex((item) => item.id === criterion.id);
          merged.complexityCriteria[index] = clone(criterion);
        } else {
          merged.complexityCriteria.push(clone(criterion));
          existing.add(criterion.id);
        }
      }
    }
  }
  if (errors.length === 0) {
    errors.push(...validateModelRoutingPolicy(merged));
  }
  return { policy: merged, errors };
}

/**
 * Classify task complexity from explicit signal ids.
 * Signals must name known criteria; unknown ids are rejected rather than ignored silently.
 */
export function classifyComplexity(policy, signalIds = []) {
  const known = new Map((policy.complexityCriteria ?? []).map((criterion) => [criterion.id, criterion]));
  const matched = [];
  const unknown = [];
  for (const signalId of uniqueStrings(signalIds)) {
    if (!known.has(signalId)) {
      unknown.push(signalId);
      continue;
    }
    matched.push(clone(known.get(signalId)));
  }
  return {
    matched,
    matchedIds: matched.map((item) => item.id),
    unknown,
    ok: unknown.length === 0,
  };
}

export function shouldEscalate(policy, agentId, { signalIds = [], forceEscalate = false } = {}) {
  if (forceEscalate) {
    return {
      escalate: true,
      reason: 'parent-requested-escalation',
      matchedCriteria: [],
    };
  }
  const entry = policy.agents?.[agentId];
  if (!entry) {
    return { escalate: false, reason: null, matchedCriteria: [], error: `unknown agent ${agentId}` };
  }
  const classification = classifyComplexity(policy, signalIds);
  if (!classification.ok) {
    return {
      escalate: false,
      reason: null,
      matchedCriteria: [],
      error: `unknown complexity signals: ${classification.unknown.join(', ')}`,
    };
  }
  const eligible = new Set(entry.complexityEscalationCriteria ?? []);
  const matched = classification.matchedIds.filter((id) => eligible.has(id));
  if (matched.length === 0) {
    return { escalate: false, reason: null, matchedCriteria: [] };
  }
  return {
    escalate: true,
    reason: `complexity:${matched.join(',')}`,
    matchedCriteria: matched,
  };
}

function modelSatisfiesCapabilities(modelEntry, requiredCapabilities = []) {
  if (!modelEntry) return false;
  if (modelEntry.available === false) return false;
  const provided = new Set(modelEntry.capabilities ?? []);
  return requiredCapabilities.every((capability) => provided.has(capability));
}

function resolveCatalogIndex(catalog) {
  if (catalog == null) return null;
  if (!Array.isArray(catalog)) {
    throw new Error('model catalog must be an array when provided');
  }
  const byId = new Map();
  for (const entry of catalog) {
    if (!nonEmptyString(entry?.id)) {
      throw new Error('model catalog entries require id');
    }
    byId.set(entry.id, entry);
  }
  return byId;
}

function pickAvailable(modelId, catalogById, requiredCapabilities) {
  if (catalogById == null) {
    return { available: true, reason: 'catalog-not-provided-policy-only' };
  }
  const entry = catalogById.get(modelId);
  if (!entry) {
    return { available: false, reason: `model-not-in-catalog:${modelId}` };
  }
  if (entry.available === false) {
    return { available: false, reason: `model-marked-unavailable:${modelId}` };
  }
  if (!modelSatisfiesCapabilities(entry, requiredCapabilities)) {
    return { available: false, reason: `model-missing-capabilities:${modelId}` };
  }
  return { available: true, reason: null, entry };
}

function decisionBase(overrides = {}) {
  return {
    capability: MODEL_ROUTING_CAPABILITY,
    policyTestOnly: true,
    runtimeQualified: false,
    runtimeVerification: 'NOT VERIFIED — CODEX RUNTIME UNAVAILABLE',
    status: 'BLOCKED',
    agentId: null,
    requestedModel: null,
    resolvedModel: null,
    requestedReasoningEffort: null,
    resolvedReasoningEffort: null,
    fallbackUsed: false,
    fallbackReason: UNAVAILABLE,
    escalationApplied: false,
    escalationReason: UNAVAILABLE,
    matchedComplexity: [],
    routingRationale: null,
    blockedReasons: [],
    notes: [
      'Policy selection is deterministic and catalog-aware when a catalog is supplied.',
      'A TOML model declaration alone does not prove runtime selection.',
      'Unavailable models are routing BLOCKED outcomes, not agent execution FAIL.',
    ],
    ...overrides,
  };
}

/**
 * Select model and reasoning effort for one parent-controlled spawn attempt.
 *
 * @param {object} options
 * @param {object} options.policy validated/merged routing policy
 * @param {string} options.agentId registry agent id
 * @param {Array<{id:string,available?:boolean,capabilities?:string[]}>|null} options.catalog
 *   Mock or runtime catalog. Tests using mocks are policy tests, not runtime qualification.
 * @param {string[]} [options.complexitySignals]
 * @param {boolean} [options.forceEscalate]
 * @param {{model?:string,reasoningEffort?:string}|null} [options.parentOverride]
 *   Parent spawn-time override. Still validated against catalog and supported efforts.
 * @param {boolean} [options.capabilityEnabled=true]
 */
export function selectModelAndEffort({
  policy,
  agentId,
  catalog = null,
  complexitySignals = [],
  forceEscalate = false,
  parentOverride = null,
  capabilityEnabled = true,
} = {}) {
  if (!capabilityEnabled) {
    return decisionBase({
      status: 'INHERIT',
      agentId: agentId ?? null,
      requestedModel: UNAVAILABLE,
      resolvedModel: UNAVAILABLE,
      requestedReasoningEffort: UNAVAILABLE,
      resolvedReasoningEffort: UNAVAILABLE,
      routingRationale: 'model-routing-v1 disabled; preserve host runtime model inheritance',
      notes: [
        'Capability disabled: ADK does not select or substitute a model.',
        'Existing host/runtime inheritance remains in force.',
      ],
    });
  }

  const policyErrors = validateModelRoutingPolicy(policy);
  if (policyErrors.length > 0) {
    return decisionBase({
      status: 'BLOCKED',
      agentId: agentId ?? null,
      blockedReasons: policyErrors.map((error) => `invalid-policy:${error}`),
    });
  }

  if (!REQUIRED_AGENT_IDS.includes(agentId)) {
    return decisionBase({
      status: 'BLOCKED',
      agentId,
      blockedReasons: [`invalid-agent-reference:${agentId}`],
    });
  }

  const entry = policy.agents[agentId];
  let catalogById;
  try {
    catalogById = resolveCatalogIndex(catalog);
  } catch (error) {
    return decisionBase({
      status: 'BLOCKED',
      agentId,
      blockedReasons: [String(error.message ?? error)],
    });
  }

  const escalation = shouldEscalate(policy, agentId, {
    signalIds: complexitySignals,
    forceEscalate,
  });
  if (escalation.error) {
    return decisionBase({
      status: 'BLOCKED',
      agentId,
      blockedReasons: [escalation.error],
    });
  }

  const requestedModel = nonEmptyString(parentOverride?.model)
    ? parentOverride.model
    : escalation.escalate
      ? entry.escalationModel
      : entry.defaultModel;
  const requestedEffort = nonEmptyString(parentOverride?.reasoningEffort)
    ? parentOverride.reasoningEffort
    : escalation.escalate
      ? entry.escalationReasoningEffort
      : entry.defaultReasoningEffort;

  if (!policy.supportedReasoningEfforts.includes(requestedEffort)) {
    return decisionBase({
      status: 'BLOCKED',
      agentId,
      requestedModel,
      resolvedModel: null,
      requestedReasoningEffort: requestedEffort,
      resolvedReasoningEffort: null,
      escalationApplied: escalation.escalate,
      escalationReason: escalation.escalate ? escalation.reason : UNAVAILABLE,
      matchedComplexity: escalation.matchedCriteria ?? [],
      blockedReasons: [`unsupported-reasoning-effort:${requestedEffort}`],
      routingRationale: entry.routingRationale,
    });
  }

  const requiredCapabilities = entry.minimumRequiredCapabilities ?? [];
  const primary = pickAvailable(requestedModel, catalogById, requiredCapabilities);
  if (primary.available) {
    return decisionBase({
      status: 'SELECTED',
      agentId,
      requestedModel,
      resolvedModel: requestedModel,
      requestedReasoningEffort: requestedEffort,
      resolvedReasoningEffort: requestedEffort,
      fallbackUsed: false,
      fallbackReason: UNAVAILABLE,
      escalationApplied: escalation.escalate,
      escalationReason: escalation.escalate ? escalation.reason : UNAVAILABLE,
      matchedComplexity: escalation.matchedCriteria ?? [],
      routingRationale: entry.routingRationale,
      blockedReasons: [],
    });
  }

  const fallbackSequence = uniqueStrings(entry.fallbackSequence ?? []);
  for (const fallbackModel of fallbackSequence) {
    if (fallbackModel === requestedModel) continue;
    const candidate = pickAvailable(fallbackModel, catalogById, requiredCapabilities);
    if (!candidate.available) continue;
    return decisionBase({
      status: 'SELECTED',
      agentId,
      requestedModel,
      resolvedModel: fallbackModel,
      requestedReasoningEffort: requestedEffort,
      resolvedReasoningEffort: requestedEffort,
      fallbackUsed: true,
      fallbackReason: primary.reason,
      escalationApplied: escalation.escalate,
      escalationReason: escalation.escalate ? escalation.reason : UNAVAILABLE,
      matchedComplexity: escalation.matchedCriteria ?? [],
      routingRationale: entry.routingRationale,
      blockedReasons: [],
      notes: [
        'Fallback selected deterministically from the configured sequence.',
        'Originally requested model is preserved separately from the resolved fallback.',
        'Silent substitution is forbidden; fallbackReason records why fallback occurred.',
      ],
    });
  }

  return decisionBase({
    status: 'BLOCKED',
    agentId,
    requestedModel,
    resolvedModel: null,
    requestedReasoningEffort: requestedEffort,
    resolvedReasoningEffort: null,
    fallbackUsed: false,
    fallbackReason: primary.reason,
    escalationApplied: escalation.escalate,
    escalationReason: escalation.escalate ? escalation.reason : UNAVAILABLE,
    matchedComplexity: escalation.matchedCriteria ?? [],
    routingRationale: entry.routingRationale,
    blockedReasons: [
      `no-valid-fallback:${primary.reason}`,
      'routing-blocked-model-unavailable',
    ],
  });
}

/**
 * Map a routing decision into handoff provenance fields.
 * Never fabricates runtime session ids or token usage.
 */
export function provenanceFromRoutingDecision(decision, {
  runtimeSessionId = UNAVAILABLE,
  startedAt = UNAVAILABLE,
  endedAt = UNAVAILABLE,
  usage = UNAVAILABLE,
} = {}) {
  const provenance = createProvenanceRecord({
    requestedModel: decision?.requestedModel ?? UNAVAILABLE,
    resolvedModel: decision?.status === 'SELECTED' ? decision.resolvedModel : UNAVAILABLE,
    requestedReasoningEffort: decision?.requestedReasoningEffort ?? UNAVAILABLE,
    resolvedReasoningEffort: decision?.status === 'SELECTED' ? decision.resolvedReasoningEffort : UNAVAILABLE,
    runtimeSessionId,
    startedAt,
    endedAt,
    usage,
  });

  provenance.fallbackReason =
    decision?.fallbackUsed && decision?.fallbackReason != null ? decision.fallbackReason : UNAVAILABLE;
  provenance.escalationReason =
    decision?.escalationApplied && decision?.escalationReason != null
      ? decision.escalationReason
      : UNAVAILABLE;
  provenance.routingStatus = decision?.status ?? 'BLOCKED';
  provenance.routingCapability = MODEL_ROUTING_CAPABILITY;
  provenance.notes = [
    ...(provenance.notes ?? []),
    'fallbackReason and escalationReason remain unavailable when not applicable',
    'Token Usage is recorded only when the host exposes it; ADK never invents usage',
  ];
  return provenance;
}

export function validateRoutingProvenance(provenance) {
  const errors = [];
  if (!isPlainObject(provenance)) return ['routing provenance must be an object'];
  for (const field of [
    'requestedModel',
    'resolvedModel',
    'requestedReasoningEffort',
    'resolvedReasoningEffort',
    'fallbackReason',
    'escalationReason',
    'runtimeSessionId',
  ]) {
    if (provenance[field] === undefined) {
      errors.push(`${field} is required (use unavailable when not exposed)`);
    }
  }
  return errors;
}
