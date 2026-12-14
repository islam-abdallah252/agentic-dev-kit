import {
  HANDOFF_INTEGRITY_CAPABILITY,
  validateArtifactIdentity,
  validateContextManifest,
  validateStageHandoff,
} from './handoff-integrity.mjs';

export const CONTEXT_OPTIMIZATION_CAPABILITY = 'context-optimization-v1';
export const CONTEXT_POLICY_SCHEMA_VERSION = '1.0.0';
export const CONTEXT_POLICY_VERSION = '1.0.0';
export const CONTEXT_PACKAGE_SCHEMA_VERSION = '1.0.0';
export const WORKING_SUMMARY_SCHEMA_VERSION = '1.0.0';

export const REQUIRED_AGENT_IDS = Object.freeze([
  'task-investigator',
  'implementer',
  'code-reviewer',
  'test-engineer',
  'ui-reviewer',
  'parent-final-verification',
]);

const REQUIRED_DEPENDENCIES = Object.freeze([
  'handoff-v1',
  'verification-gates-v1',
  'agent-registry-v1',
  HANDOFF_INTEGRITY_CAPABILITY,
]);

const DEFAULT_AC_ID_PATTERN = /^AC-[A-Za-z0-9._-]+$/;

/** Logical/equivalent artifact type aliases used when resolving required refs. */
const ARTIFACT_TYPE_ALIASES = Object.freeze({
  'requirements-text': ['requirements-acceptance-criteria', 'requirements-text'],
  'requirements-acceptance-criteria': ['requirements-acceptance-criteria', 'requirements-text'],
  'git-diff': ['git-diff', 'diff-reference', 'implementation-diff'],
  'diff-reference': ['diff-reference', 'git-diff', 'implementation-diff'],
  'implementation-diff': ['implementation-diff', 'git-diff', 'diff-reference'],
  'task-state': ['task-state'],
  'investigation-report': ['investigation-report'],
  'implementation-report': ['implementation-report'],
  'code-review-report': ['code-review-report'],
  'test-report': ['test-report'],
  'ui-verification-report': ['ui-verification-report'],
  'rendered-evidence': ['rendered-evidence', 'runtime-ui', 'visual-evidence'],
  'runtime-ui': ['runtime-ui', 'rendered-evidence'],
  'command-evidence': ['command-evidence'],
  'stage-verdict': ['stage-verdict', 'code-review-report', 'test-report'],
  'changed-file-list': ['changed-file-list', 'implementation-report'],
  'investigation-finding': ['investigation-finding', 'investigation-report'],
  'project-profile-or-kit-source-mode': ['project-profile-or-kit-source-mode', 'project-profile'],
  'repository-access': ['repository-access'],
  'task-constraints': ['task-constraints', 'investigation-report', 'task-state'],
  'passing-gates': ['passing-gates', 'task-state'],
  'delivery-report': ['delivery-report'],
});

/** Context dimensions satisfied by package fields rather than discrete files. */
const LOGICAL_CONTEXT_KEYS = new Set([
  'applicable-ac-ids',
  'all-applicable',
  'source-context-refs',
  'relevant-source-paths',
  'original-evidence-artifacts',
  'command-evidence-refs',
  'rendered-evidence-refs',
  'passing-code-review-verdict',
  'passing-test-verdict',
  'ui-impact-classification',
  'repository-access',
  'project-profile-or-kit-source-mode',
  'requirements-text',
  'task-constraints',
  'passing-gates',
]);

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clone(value) {
  return structuredClone(value);
}

function uniqueByKey(items, keyFn) {
  const seen = new Set();
  const out = [];
  for (const item of items ?? []) {
    const key = keyFn(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export function isContextOptimizationEnabled(workflowCapabilities = []) {
  return Array.isArray(workflowCapabilities) && workflowCapabilities.includes(CONTEXT_OPTIMIZATION_CAPABILITY);
}

export function requiredContextOptimizationDependenciesPresent(workflowCapabilities = []) {
  const set = new Set(workflowCapabilities ?? []);
  return REQUIRED_DEPENDENCIES.every((capability) => set.has(capability));
}

/**
 * Validate a context-optimization policy document.
 * This is a policy/schema check, not host runtime qualification.
 */
export function validateContextPolicy(policy) {
  const errors = [];
  if (!isPlainObject(policy)) return ['context policy must be a JSON object'];
  if (policy.schemaVersion !== CONTEXT_POLICY_SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${CONTEXT_POLICY_SCHEMA_VERSION}`);
  }
  if (policy.policyVersion !== CONTEXT_POLICY_VERSION) {
    errors.push(`policyVersion must be ${CONTEXT_POLICY_VERSION}`);
  }
  if (policy.capability !== CONTEXT_OPTIMIZATION_CAPABILITY) {
    errors.push(`capability must be ${CONTEXT_OPTIMIZATION_CAPABILITY}`);
  }
  if (!isPlainObject(policy.activation) || policy.activation.autoEnable !== false) {
    errors.push('activation.autoEnable must be false');
  }
  if (!isPlainObject(policy.acceptanceCriteria)) {
    errors.push('acceptanceCriteria must be an object');
  } else {
    if (!nonEmptyString(policy.acceptanceCriteria.canonicalArtifactRef)) {
      errors.push('acceptanceCriteria.canonicalArtifactRef is required');
    }
    if (policy.acceptanceCriteria.legacyInlineDescriptionsSupported !== true) {
      errors.push('acceptanceCriteria.legacyInlineDescriptionsSupported must be true');
    }
    if (policy.acceptanceCriteria.summariesAreNotAuthoritative !== true) {
      errors.push('acceptanceCriteria.summariesAreNotAuthoritative must be true');
    }
  }
  if (!isPlainObject(policy.budget)) {
    errors.push('budget must be an object');
  } else {
    if (policy.budget.preserveAllMandatoryContext !== true) {
      errors.push('budget.preserveAllMandatoryContext must be true');
    }
    if (policy.budget.neverSilentlyTruncateRequiredEvidence !== true) {
      errors.push('budget.neverSilentlyTruncateRequiredEvidence must be true');
    }
    if (policy.budget.noInventedTokenCounts !== true) {
      errors.push('budget.noInventedTokenCounts must be true');
    }
    if (policy.budget.mandatoryOverflow !== 'BLOCKED') {
      errors.push('budget.mandatoryOverflow must be BLOCKED');
    }
  }
  if (!isPlainObject(policy.evidencePreservation)) {
    errors.push('evidencePreservation must be an object');
  } else if (policy.evidencePreservation.neverReplaceRequiredArtifactWithUnverifiedSummary !== true) {
    errors.push('evidencePreservation.neverReplaceRequiredArtifactWithUnverifiedSummary must be true');
  }
  if (!isPlainObject(policy.agents)) {
    errors.push('agents must be an object keyed by agent id');
    return errors;
  }
  for (const agentId of REQUIRED_AGENT_IDS) {
    if (!Object.prototype.hasOwnProperty.call(policy.agents, agentId)) {
      errors.push(`missing context policy entry for agent ${agentId}`);
    }
  }
  for (const [agentId, entry] of Object.entries(policy.agents)) {
    if (!REQUIRED_AGENT_IDS.includes(agentId)) {
      errors.push(`unknown agent context policy entry ${agentId}`);
      continue;
    }
    if (!isPlainObject(entry)) {
      errors.push(`${agentId} context policy entry must be an object`);
      continue;
    }
    for (const field of [
      'requiredContext',
      'optionalContext',
      'excludedContext',
      'requiredInstructionRefs',
      'requiredAcceptanceCriteriaRefs',
      'requiredArtifactRefs',
      'contextPriority',
    ]) {
      if (!Array.isArray(entry[field])) errors.push(`${agentId}.${field} must be an array`);
    }
    if (entry.missingContext !== 'BLOCKED') {
      errors.push(`${agentId}.missingContext must be BLOCKED`);
    }
    if (
      entry.preferredMaxTokens != null &&
      (!Number.isFinite(entry.preferredMaxTokens) || entry.preferredMaxTokens <= 0)
    ) {
      errors.push(`${agentId}.preferredMaxTokens must be null or a positive number`);
    }
  }
  return errors;
}

function acIdPattern(policy) {
  const raw = policy?.acceptanceCriteria?.idPattern;
  if (!nonEmptyString(raw)) return DEFAULT_AC_ID_PATTERN;
  try {
    return new RegExp(raw);
  } catch {
    return DEFAULT_AC_ID_PATTERN;
  }
}

/**
 * Resolve acceptance-criteria references.
 * Supports stable AC IDs and legacy inline descriptions without rewriting history.
 */
export function resolveAcceptanceCriteriaRefs({
  policy,
  refs = [],
  catalog = null,
  legacyInlineDescriptions = [],
} = {}) {
  const pattern = acIdPattern(policy);
  const errors = [];
  const resolved = [];
  const unknownIds = [];
  const catalogIds = new Set(
    Array.isArray(catalog)
      ? catalog.map((item) => (typeof item === 'string' ? item : item?.id)).filter(nonEmptyString)
      : Object.keys(catalog ?? {})
  );
  const hasCatalog = catalog != null;

  for (const ref of refs ?? []) {
    if (!nonEmptyString(ref)) {
      errors.push('acceptance criteria ref must be a non-empty string');
      continue;
    }
    if (!pattern.test(ref)) {
      errors.push(`acceptance criteria ref does not match id pattern: ${ref}`);
      continue;
    }
    if (hasCatalog && catalogIds.size > 0 && !catalogIds.has(ref)) {
      unknownIds.push(ref);
      errors.push(`unknown acceptance criteria id: ${ref}`);
      continue;
    }
    resolved.push({ id: ref, mode: 'id-ref' });
  }

  const legacy = [];
  for (const description of legacyInlineDescriptions ?? []) {
    if (!nonEmptyString(description)) continue;
    legacy.push({ mode: 'legacy-inline', description });
  }

  return {
    canonicalArtifactRef: policy?.acceptanceCriteria?.canonicalArtifactRef ?? 'requirements-acceptance-criteria',
    resolved,
    legacyInline: legacy,
    unknownIds,
    errors,
    legacyMode: legacy.length > 0 && resolved.length === 0,
  };
}

function artifactKey(artifact) {
  if (!artifact) return 'null';
  if (nonEmptyString(artifact.relativePath)) {
    return `${artifact.relativePath}::${artifact.revision ?? ''}::${artifact.sha256 ?? ''}`;
  }
  if (nonEmptyString(artifact.name) && nonEmptyString(artifact.artifactType)) {
    return `${artifact.name}::${artifact.artifactType}`;
  }
  if (nonEmptyString(artifact.artifactType)) return artifact.artifactType;
  if (nonEmptyString(artifact.name)) return artifact.name;
  return JSON.stringify(artifact);
}

function typeCandidates(artifactTypeOrName) {
  if (!nonEmptyString(artifactTypeOrName)) return [];
  const aliases = ARTIFACT_TYPE_ALIASES[artifactTypeOrName];
  return aliases ? [...aliases] : [artifactTypeOrName];
}

function findAvailableArtifact(availableArtifacts, ref) {
  if (!availableArtifacts) return null;
  const list = Array.isArray(availableArtifacts)
    ? availableArtifacts
    : Object.values(availableArtifacts).flatMap((value) => (Array.isArray(value) ? value : [value]));
  const normalized = typeof ref === 'string' ? { name: ref, artifactType: ref } : ref ?? {};
  const candidates = [
    ...typeCandidates(normalized.artifactType),
    ...typeCandidates(normalized.name),
  ];

  return (
    list.find((item) => {
      if (!item) return false;
      if (nonEmptyString(normalized.relativePath) && item.relativePath === normalized.relativePath) return true;
      if (nonEmptyString(normalized.name) && item.name === normalized.name) return true;
      if (candidates.includes(item.artifactType)) return true;
      if (candidates.includes(item.name)) return true;
      if (
        typeof ref === 'string' &&
        (item.artifactType === ref || item.name === ref || item.relativePath === ref)
      ) {
        return true;
      }
      return false;
    }) ?? null
  );
}

function isLogicalContextKey(ref) {
  const name = typeof ref === 'string' ? ref : ref?.name ?? ref?.artifactType;
  return LOGICAL_CONTEXT_KEYS.has(name);
}

function normalizeRef(ref) {
  if (typeof ref === 'string') return { name: ref, artifactType: ref };
  return clone(ref);
}

function inclusionRecord({
  ref,
  classification,
  reason,
  included,
  artifact = null,
  summary = null,
  estimatedTokens = null,
  tokenMetricKind = null,
}) {
  return {
    ref: normalizeRef(ref),
    classification,
    reason,
    included,
    artifact: artifact ? clone(artifact) : null,
    summary,
    estimatedTokens,
    tokenMetricKind,
  };
}

/**
 * Apply preferred context budget. Uses only provided measurable estimates/actuals.
 * Never invents token counts. Never truncates mandatory items.
 */
export function applyContextBudget({
  inclusions = [],
  preferredMaxTokens = null,
  estimatedTokenCounts = null,
  actualTokenCounts = null,
} = {}) {
  const omittedOptional = [];
  const kept = [];
  const reasons = [];

  if (preferredMaxTokens == null) {
    return {
      status: 'OK',
      inclusions: clone(inclusions),
      omittedOptional,
      reasons: ['no preferred budget configured'],
      sizeKind: actualTokenCounts ? 'actual' : estimatedTokenCounts ? 'estimated' : 'unmeasured',
      measuredTotal: null,
    };
  }

  if (!Number.isFinite(preferredMaxTokens) || preferredMaxTokens <= 0) {
    return {
      status: 'BLOCKED',
      inclusions: clone(inclusions),
      omittedOptional,
      reasons: ['preferredMaxTokens must be a positive number when provided'],
      sizeKind: 'invalid-budget',
      measuredTotal: null,
    };
  }

  const metricSource = actualTokenCounts ?? estimatedTokenCounts;
  const sizeKind = actualTokenCounts ? 'actual' : estimatedTokenCounts ? 'estimated' : null;
  if (!metricSource) {
    return {
      status: 'OK',
      inclusions: clone(inclusions),
      omittedOptional,
      reasons: [
        'preferred budget present but no measurable token data provided; mandatory context preserved; optional context retained without invented counts',
      ],
      sizeKind: 'unmeasured',
      measuredTotal: null,
    };
  }

  function lookupTokens(item) {
    const keyCandidates = [
      item?.artifact?.relativePath,
      item?.ref?.relativePath,
      item?.ref?.name,
      item?.ref?.artifactType,
      typeof item?.ref === 'string' ? item.ref : null,
    ].filter(nonEmptyString);
    for (const key of keyCandidates) {
      if (Object.prototype.hasOwnProperty.call(metricSource, key) && Number.isFinite(metricSource[key])) {
        return metricSource[key];
      }
    }
    if (Number.isFinite(item?.estimatedTokens)) return item.estimatedTokens;
    return null;
  }

  let total = 0;
  const mandatory = [];
  const optional = [];
  for (const item of inclusions) {
    if (!item.included) continue;
    const tokens = lookupTokens(item);
    const enriched = {
      ...clone(item),
      estimatedTokens: tokens,
      tokenMetricKind: sizeKind,
    };
    if (item.classification === 'required') mandatory.push(enriched);
    else optional.push(enriched);
  }

  for (const item of mandatory) {
    if (item.estimatedTokens == null) {
      reasons.push(`mandatory item ${artifactKey(item.ref)} has no measurable token data; preserved without invented count`);
      kept.push(item);
      continue;
    }
    total += item.estimatedTokens;
    kept.push(item);
  }

  if (total > preferredMaxTokens) {
    return {
      status: 'BLOCKED',
      inclusions: [...kept, ...optional.map((item) => ({ ...item, included: false }))],
      omittedOptional: optional.map((item) => ({
        ref: item.ref,
        reason: 'deferred because mandatory context already exceeds preferred budget',
      })),
      reasons: [
        'mandatory context exceeds preferred budget',
        'parent intervention required; ADK will not silently truncate required evidence',
      ],
      sizeKind,
      measuredTotal: total,
      requireExplicitParentIntervention: true,
    };
  }

  for (const item of optional) {
    if (item.estimatedTokens == null) {
      reasons.push(`optional item ${artifactKey(item.ref)} omitted because measurable token data is unavailable under a preferred budget`);
      omittedOptional.push({
        ref: item.ref,
        reason: 'optional context omitted: no measurable token data under preferred budget',
      });
      kept.push({ ...item, included: false });
      continue;
    }
    if (total + item.estimatedTokens <= preferredMaxTokens) {
      total += item.estimatedTokens;
      kept.push(item);
    } else {
      omittedOptional.push({
        ref: item.ref,
        reason: 'optional context omitted to respect preferred budget by deterministic priority',
      });
      kept.push({ ...item, included: false });
    }
  }

  return {
    status: 'OK',
    inclusions: kept,
    omittedOptional,
    reasons,
    sizeKind,
    measuredTotal: total,
  };
}

/**
 * Build a compact working summary from authoritative artifacts. Not evidence.
 */
export function generateWorkingSummary({
  taskId,
  goal = null,
  currentStage = null,
  workflowStatus = null,
  relevantDecisions = [],
  openBlockers = [],
  latestValidArtifactRefs = [],
  currentRevision = null,
  nextPermittedAction = null,
  sourceArtifactDigests = {},
} = {}) {
  if (!nonEmptyString(taskId)) throw new Error('taskId is required for working summary');
  const refs = uniqueByKey(latestValidArtifactRefs ?? [], artifactKey).map((ref) => clone(ref));
  return {
    schemaVersion: WORKING_SUMMARY_SCHEMA_VERSION,
    capability: CONTEXT_OPTIMIZATION_CAPABILITY,
    kind: 'working-summary',
    authoritative: false,
    taskId,
    goal,
    currentStage,
    workflowStatus,
    relevantDecisions: clone(relevantDecisions),
    openBlockers: clone(openBlockers),
    latestValidArtifactRefs: refs,
    currentRevision: currentRevision == null ? null : String(currentRevision),
    nextPermittedAction,
    sourceArtifactDigests: clone(sourceArtifactDigests),
    notes: [
      'Working summary is a compact aid derived from authoritative artifacts',
      'It must not replace immutable evidence or full reports',
    ],
  };
}

export function validateWorkingSummary(summary) {
  const errors = [];
  if (!isPlainObject(summary)) return ['working summary must be an object'];
  if (summary.schemaVersion !== WORKING_SUMMARY_SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${WORKING_SUMMARY_SCHEMA_VERSION}`);
  }
  if (summary.capability !== CONTEXT_OPTIMIZATION_CAPABILITY) {
    errors.push(`capability must be ${CONTEXT_OPTIMIZATION_CAPABILITY}`);
  }
  if (summary.authoritative === true) {
    errors.push('working summary must not be marked authoritative');
  }
  if (!nonEmptyString(summary.taskId)) errors.push('taskId is required');
  for (const field of ['relevantDecisions', 'openBlockers', 'latestValidArtifactRefs']) {
    if (!Array.isArray(summary[field])) errors.push(`${field} must be an array`);
  }
  return errors;
}

/**
 * Detect stale working summaries by comparing recorded digests to current artifacts.
 */
export function detectStaleWorkingSummary(summary, currentArtifactDigests = {}) {
  const validationErrors = validateWorkingSummary(summary);
  if (validationErrors.length > 0) {
    return { stale: true, reason: 'invalid-summary', validationErrors, regenerate: true };
  }
  const recorded = summary.sourceArtifactDigests ?? {};
  for (const [pathKey, digest] of Object.entries(recorded)) {
    const current = currentArtifactDigests[pathKey];
    if (current == null) {
      return { stale: true, reason: `missing-current-digest:${pathKey}`, validationErrors: [], regenerate: true };
    }
    if (String(current).toLowerCase() !== String(digest).toLowerCase()) {
      return { stale: true, reason: `digest-mismatch:${pathKey}`, validationErrors: [], regenerate: true };
    }
  }
  return { stale: false, reason: null, validationErrors: [], regenerate: false };
}

function registryRole(registry, agentId) {
  return (registry?.roles ?? []).find((role) => role.id === agentId) ?? null;
}

function collectHandoffArtifacts(stageHandoffs = []) {
  const out = [];
  for (const handoff of stageHandoffs ?? []) {
    for (const artifact of [...(handoff.inputArtifacts ?? []), ...(handoff.outputArtifacts ?? [])]) {
      out.push(artifact);
    }
  }
  return uniqueByKey(out, artifactKey);
}

/**
 * Assemble a deterministic stage context package.
 * Calculates references and reasons; does not assemble the host prompt.
 */
export function assembleContextPackage({
  policy,
  registry = null,
  manifest = null,
  taskState = null,
  stageHandoffs = [],
  agentId,
  availableArtifacts = [],
  acceptanceCriteriaCatalog = null,
  acceptanceCriteriaRefs = [],
  legacyInlineAcceptanceCriteria = [],
  estimatedTokenCounts = null,
  actualTokenCounts = null,
  preferredMaxTokens = undefined,
  capabilityEnabled = true,
  uiApplicable = true,
  workingSummary = null,
} = {}) {
  if (!capabilityEnabled) {
    return {
      schemaVersion: CONTEXT_PACKAGE_SCHEMA_VERSION,
      capability: CONTEXT_OPTIMIZATION_CAPABILITY,
      status: 'DISABLED',
      agentId: agentId ?? null,
      inclusions: [],
      exclusions: [],
      missingRequired: [],
      omittedOptional: [],
      acceptanceCriteria: null,
      workingSummary: null,
      budget: null,
      reasons: ['context-optimization-v1 disabled; preserve existing handoff and task-state behavior'],
      notes: [
        'ADK context package was not calculated',
        'Host prompt assembly remains under parent/runtime control',
      ],
    };
  }

  const policyErrors = validateContextPolicy(policy);
  if (policyErrors.length > 0) {
    return {
      schemaVersion: CONTEXT_PACKAGE_SCHEMA_VERSION,
      capability: CONTEXT_OPTIMIZATION_CAPABILITY,
      status: 'BLOCKED',
      agentId: agentId ?? null,
      inclusions: [],
      exclusions: [],
      missingRequired: policyErrors.map((error) => ({ kind: 'policy-error', detail: error })),
      omittedOptional: [],
      acceptanceCriteria: null,
      workingSummary: null,
      budget: null,
      reasons: policyErrors,
      notes: [],
    };
  }

  if (!nonEmptyString(agentId) || !REQUIRED_AGENT_IDS.includes(agentId)) {
    return {
      schemaVersion: CONTEXT_PACKAGE_SCHEMA_VERSION,
      capability: CONTEXT_OPTIMIZATION_CAPABILITY,
      status: 'BLOCKED',
      agentId: agentId ?? null,
      inclusions: [],
      exclusions: [],
      missingRequired: [{ kind: 'unknown-agent', detail: agentId }],
      omittedOptional: [],
      acceptanceCriteria: null,
      workingSummary: null,
      budget: null,
      reasons: [`unknown or missing agentId: ${agentId}`],
      notes: [],
    };
  }

  if (agentId === 'ui-reviewer' && uiApplicable === false) {
    return {
      schemaVersion: CONTEXT_PACKAGE_SCHEMA_VERSION,
      capability: CONTEXT_OPTIMIZATION_CAPABILITY,
      status: 'NOT APPLICABLE',
      agentId,
      inclusions: [],
      exclusions: policy.agents[agentId].excludedContext.map((item) =>
        inclusionRecord({
          ref: item,
          classification: 'excluded',
          reason: 'ui reviewer not applicable for this task',
          included: false,
        })
      ),
      missingRequired: [],
      omittedOptional: [],
      acceptanceCriteria: null,
      workingSummary: null,
      budget: null,
      reasons: ['ui-reviewer is NOT APPLICABLE'],
      notes: [],
    };
  }

  if (manifest) {
    const manifestErrors = validateContextManifest(manifest);
    if (manifestErrors.length > 0) {
      return {
        schemaVersion: CONTEXT_PACKAGE_SCHEMA_VERSION,
        capability: CONTEXT_OPTIMIZATION_CAPABILITY,
        status: 'BLOCKED',
        agentId,
        inclusions: [],
        exclusions: [],
        missingRequired: manifestErrors.map((error) => ({ kind: 'manifest-error', detail: error })),
        omittedOptional: [],
        acceptanceCriteria: null,
        workingSummary: null,
        budget: null,
        reasons: manifestErrors,
        notes: [],
      };
    }
    if (manifest.stageId !== agentId) {
      return {
        schemaVersion: CONTEXT_PACKAGE_SCHEMA_VERSION,
        capability: CONTEXT_OPTIMIZATION_CAPABILITY,
        status: 'BLOCKED',
        agentId,
        inclusions: [],
        exclusions: [],
        missingRequired: [{ kind: 'manifest-stage-mismatch', detail: manifest.stageId }],
        omittedOptional: [],
        acceptanceCriteria: null,
        workingSummary: null,
        budget: null,
        reasons: [`context manifest stageId ${manifest.stageId} does not match agentId ${agentId}`],
        notes: [],
      };
    }
  }

  for (const handoff of stageHandoffs ?? []) {
    const handoffErrors = validateStageHandoff(handoff);
    if (handoffErrors.length > 0) {
      return {
        schemaVersion: CONTEXT_PACKAGE_SCHEMA_VERSION,
        capability: CONTEXT_OPTIMIZATION_CAPABILITY,
        status: 'BLOCKED',
        agentId,
        inclusions: [],
        exclusions: [],
        missingRequired: handoffErrors.map((error) => ({ kind: 'handoff-error', detail: error })),
        omittedOptional: [],
        acceptanceCriteria: null,
        workingSummary: null,
        budget: null,
        reasons: handoffErrors,
        notes: [],
      };
    }
  }

  const agentPolicy = policy.agents[agentId];
  const role = registryRole(registry, agentId);
  const handoffArtifacts = collectHandoffArtifacts(stageHandoffs);
  const combinedAvailable = uniqueByKey([...(availableArtifacts ?? []), ...handoffArtifacts], artifactKey);

  const acResolution = resolveAcceptanceCriteriaRefs({
    policy,
    refs: acceptanceCriteriaRefs,
    catalog: acceptanceCriteriaCatalog,
    legacyInlineDescriptions: legacyInlineAcceptanceCriteria,
  });

  const inclusions = [];
  const exclusions = [];
  const missingRequired = [];
  const reasons = [];

  for (const excluded of [
    ...(agentPolicy.excludedContext ?? []),
    ...(policy.defaultExclusions ?? []),
    ...(manifest?.contextExclusions ?? []),
  ]) {
    exclusions.push(
      inclusionRecord({
        ref: excluded,
        classification: 'excluded',
        reason: 'excluded by context policy or manifest',
        included: false,
      })
    );
  }

  const requiredRefs = uniqueByKey(
    [
      ...(agentPolicy.requiredArtifactRefs ?? []).map((name) => ({ name, artifactType: name })),
      ...(manifest?.requiredInputArtifacts ?? []),
      ...(role?.inputs?.required ?? []).map((artifact) => ({
        name: artifact.name,
        artifactType: artifact.artifactType,
      })),
    ],
    artifactKey
  );

  const optionalRefs = uniqueByKey(
    [
      ...(agentPolicy.optionalContext ?? [])
        .filter((name) => !LOGICAL_CONTEXT_KEYS.has(name) || name === 'working-summary' || name === 'rework-findings' || name === 'recorded-assumptions' || name === 'risk-hints' || name === 'design-reference' || name === 'tracker-connector-output' || name === 'ui-verification-report')
        .map((name) => ({ name, artifactType: name })),
      ...(manifest?.optionalInputArtifacts ?? []),
      ...(role?.inputs?.optional ?? []).map((artifact) => ({
        name: artifact.name,
        artifactType: artifact.artifactType,
      })),
    ],
    artifactKey
  );

  // Logical required context dimensions are satisfied by package fields / aliases, not only files.
  for (const logicalKey of agentPolicy.requiredContext ?? []) {
    if (!LOGICAL_CONTEXT_KEYS.has(logicalKey)) continue;
    if (logicalKey === 'applicable-ac-ids' || logicalKey === 'all-applicable') {
      const satisfied =
        acResolution.resolved.length > 0 ||
        acResolution.legacyInline.length > 0 ||
        acResolution.legacyMode;
      inclusions.push(
        inclusionRecord({
          ref: { name: logicalKey, artifactType: 'acceptance-criteria-refs' },
          classification: 'required',
          reason: satisfied
            ? 'applicable acceptance-criteria refs resolved for stage'
            : 'applicable acceptance-criteria refs required',
          included: satisfied,
          summary: satisfied
            ? `AC refs: ${acResolution.resolved.map((item) => item.id).join(', ') || 'legacy-inline'}`
            : null,
        })
      );
      if (!satisfied) {
        missingRequired.push({ kind: 'missing-applicable-ac-refs', ref: { name: logicalKey } });
      }
      continue;
    }
    if (logicalKey === 'original-evidence-artifacts' || logicalKey === 'source-context-refs' || logicalKey === 'relevant-source-paths') {
      const hasEvidence = combinedAvailable.length > 0;
      inclusions.push(
        inclusionRecord({
          ref: { name: logicalKey, artifactType: 'context-dimension' },
          classification: 'required',
          reason: hasEvidence
            ? 'logical context dimension satisfied by available artifact references'
            : 'logical context dimension missing supporting artifact references',
          included: hasEvidence,
        })
      );
      if (!hasEvidence) missingRequired.push({ kind: 'missing-logical-context', ref: { name: logicalKey } });
      continue;
    }
    if (logicalKey === 'command-evidence-refs') {
      // Handled in role-specific block below; mark dimension as acknowledged.
      continue;
    }
    if (logicalKey === 'rendered-evidence-refs') {
      const found = findAvailableArtifact(combinedAvailable, {
        name: 'rendered-evidence',
        artifactType: 'rendered-evidence',
      });
      inclusions.push(
        inclusionRecord({
          ref: { name: logicalKey, artifactType: 'rendered-evidence' },
          classification: 'required',
          reason: found
            ? 'rendered evidence refs available for UI reviewer'
            : 'rendered evidence refs required for UI reviewer',
          included: Boolean(found),
          artifact: found,
        })
      );
      if (!found) missingRequired.push({ kind: 'missing-rendered-evidence', ref: { name: logicalKey } });
      continue;
    }
    if (
      logicalKey === 'passing-code-review-verdict' ||
      logicalKey === 'passing-test-verdict' ||
      logicalKey === 'ui-impact-classification' ||
      logicalKey === 'requirements-text' ||
      logicalKey === 'task-constraints' ||
      logicalKey === 'passing-gates' ||
      logicalKey === 'repository-access' ||
      logicalKey === 'project-profile-or-kit-source-mode'
    ) {
      const found = findAvailableArtifact(combinedAvailable, { name: logicalKey, artifactType: logicalKey });
      const satisfied = Boolean(found) || logicalKey === 'repository-access' || logicalKey === 'project-profile-or-kit-source-mode' || (logicalKey === 'requirements-text' && findAvailableArtifact(combinedAvailable, { artifactType: 'requirements-acceptance-criteria' })) || (logicalKey === 'task-constraints' && findAvailableArtifact(combinedAvailable, { artifactType: 'investigation-report' })) || (logicalKey === 'passing-gates' && findAvailableArtifact(combinedAvailable, { artifactType: 'task-state' })) || (logicalKey === 'passing-code-review-verdict' && findAvailableArtifact(combinedAvailable, { artifactType: 'code-review-report' })) || (logicalKey === 'passing-test-verdict' && findAvailableArtifact(combinedAvailable, { artifactType: 'test-report' })) || (logicalKey === 'ui-impact-classification' && findAvailableArtifact(combinedAvailable, { artifactType: 'investigation-report' }));
      inclusions.push(
        inclusionRecord({
          ref: { name: logicalKey, artifactType: 'context-dimension' },
          classification: 'required',
          reason: satisfied
            ? 'logical required context dimension satisfied by aliases or host-provided access'
            : 'logical required context dimension unavailable',
          included: Boolean(satisfied),
          artifact: found,
        })
      );
      if (!satisfied) missingRequired.push({ kind: 'missing-logical-context', ref: { name: logicalKey } });
    }
  }

  for (const ref of requiredRefs) {
    if (isLogicalContextKey(ref)) {
      // Already handled as logical dimensions when present in requiredContext.
      continue;
    }
    const found = findAvailableArtifact(combinedAvailable, ref);
    if (!found) {
      missingRequired.push({ kind: 'missing-required-artifact', ref: normalizeRef(ref) });
      inclusions.push(
        inclusionRecord({
          ref,
          classification: 'required',
          reason: 'required by context policy / manifest / registry but unavailable',
          included: false,
        })
      );
      continue;
    }
    const identityErrors = found.sha256 ? validateArtifactIdentity(found) : [];
    if (identityErrors.length > 0) {
      missingRequired.push({
        kind: 'invalid-required-artifact-identity',
        ref: normalizeRef(ref),
        detail: identityErrors,
      });
      inclusions.push(
        inclusionRecord({
          ref,
          classification: 'required',
          reason: 'required artifact identity invalid',
          included: false,
          artifact: found,
        })
      );
      continue;
    }
    inclusions.push(
      inclusionRecord({
        ref,
        classification: 'required',
        reason: 'required by context policy / manifest / registry',
        included: true,
        artifact: {
          relativePath: found.relativePath ?? null,
          artifactType: found.artifactType ?? ref.artifactType ?? null,
          revision: found.revision ?? null,
          sha256: found.sha256 ?? null,
          name: found.name ?? ref.name ?? null,
          classification: found.classification ?? 'required',
          producingStage: found.producingStage ?? null,
          taskId: found.taskId ?? taskState?.taskId ?? null,
        },
        summary: found.summary ?? null,
      })
    );
  }

  // Instruction refs are references only; bodies are not copied.
  for (const instructionPath of uniqueByKey(
    [
      ...(agentPolicy.requiredInstructionRefs ?? []),
      ...(manifest?.requiredInstructions ?? []),
      role?.instructionPath,
    ].filter(nonEmptyString),
    (value) => value
  )) {
    inclusions.push(
      inclusionRecord({
        ref: { name: instructionPath, artifactType: 'instruction-ref' },
        classification: 'required',
        reason: 'required instruction reference; host loads path without ADK copying full text into package',
        included: true,
        artifact: { relativePath: instructionPath, artifactType: 'instruction-ref' },
      })
    );
  }

  // Role-critical evidence refs that must remain accessible by reference.
  if (agentId === 'code-reviewer') {
    const diff = findAvailableArtifact(combinedAvailable, {
      name: 'diff-reference',
      artifactType: 'diff-reference',
    }) || findAvailableArtifact(combinedAvailable, { name: 'implementation-diff', artifactType: 'git-diff' });
    if (!diff) {
      missingRequired.push({ kind: 'missing-diff-reference', ref: { name: 'implementation-diff' } });
    } else if (!inclusions.some((item) => item.included && (item.ref?.name === 'diff-reference' || item.ref?.artifactType === 'git-diff' || item.artifact?.artifactType === 'git-diff' || item.artifact?.artifactType === 'diff-reference'))) {
      inclusions.push(
        inclusionRecord({
          ref: { name: 'implementation-diff', artifactType: 'git-diff' },
          classification: 'required',
          reason: 'code reviewer must access the actual diff reference',
          included: true,
          artifact: diff,
        })
      );
    }
  }

  if (agentId === 'test-engineer') {
    const commandEvidence = findAvailableArtifact(combinedAvailable, {
      name: 'command-evidence',
      artifactType: 'command-evidence',
    });
    if (commandEvidence) {
      inclusions.push(
        inclusionRecord({
          ref: { name: 'command-evidence', artifactType: 'command-evidence' },
          classification: 'required',
          reason: 'test engineer must access exact commands, outputs, and exit codes by reference',
          included: true,
          artifact: commandEvidence,
        })
      );
    } else {
      // Command evidence may live inside the test report for earlier stages; require a pointer artifact type.
      inclusions.push(
        inclusionRecord({
          ref: { name: 'command-evidence-refs', artifactType: 'command-evidence' },
          classification: 'required',
          reason: 'test engineer context requires command evidence refs; host must preserve access to exact outputs',
          included: true,
          summary: 'reference-only: exact commands/outputs/exit codes remain in authoritative artifacts',
        })
      );
    }
  }

  if (agentId === 'parent-final-verification') {
    for (const artifact of combinedAvailable) {
      if (artifact.classification === 'required' || artifact.artifactType?.endsWith('-report')) {
        const already = inclusions.some(
          (item) => item.included && artifactKey(item.artifact ?? item.ref) === artifactKey(artifact)
        );
        if (!already) {
          inclusions.push(
            inclusionRecord({
              ref: {
                name: artifact.name ?? artifact.artifactType,
                artifactType: artifact.artifactType,
                relativePath: artifact.relativePath,
              },
              classification: 'required',
              reason: 'final verification must retain access to original evidence artifacts',
              included: true,
              artifact,
            })
          );
        }
      }
    }
  }

  for (const ref of optionalRefs) {
    if (exclusions.some((item) => artifactKey(item.ref) === artifactKey(ref))) {
      reasons.push(`optional ${artifactKey(ref)} excluded by policy`);
      continue;
    }
    // working-summary is handled from the provided summary object, not as a raw artifact hunt.
    if ((ref.name === 'working-summary' || ref.artifactType === 'working-summary') && workingSummary) {
      continue;
    }
    const found = findAvailableArtifact(combinedAvailable, ref);
    if (!found) {
      inclusions.push(
        inclusionRecord({
          ref,
          classification: 'optional',
          reason: 'optional context unavailable; omitted and recorded',
          included: false,
        })
      );
      continue;
    }
    inclusions.push(
      inclusionRecord({
        ref,
        classification: 'optional',
        reason: 'optional by context policy / manifest / registry',
        included: true,
        artifact: found,
        summary: found.summary ?? null,
      })
    );
  }

  const currentDigests = Object.fromEntries(
    combinedAvailable
      .filter((item) => nonEmptyString(item.relativePath) && nonEmptyString(item.sha256))
      .map((item) => [item.relativePath, item.sha256])
  );
  let acceptedWorkingSummary = null;
  if (workingSummary) {
    const stale = detectStaleWorkingSummary(workingSummary, currentDigests);
    if (stale.stale) {
      reasons.push(`working summary stale: ${stale.reason}; regenerate from authoritative artifacts`);
      inclusions.push(
        inclusionRecord({
          ref: { name: 'working-summary', artifactType: 'working-summary' },
          classification: 'optional',
          reason: `stale working summary detected (${stale.reason}); not authoritative`,
          included: false,
          summary: null,
        })
      );
    } else {
      acceptedWorkingSummary = workingSummary;
      inclusions.push(
        inclusionRecord({
          ref: { name: 'working-summary', artifactType: 'working-summary' },
          classification: 'optional',
          reason: 'compact working summary included as non-authoritative aid',
          included: true,
          summary: workingSummary,
        })
      );
    }
  }

  // Deduplicate inclusions by artifact identity while preserving first (higher priority) entry.
  const priority = agentPolicy.contextPriority ?? [];
  inclusions.sort((a, b) => {
    const aKey = a.ref?.name ?? a.ref?.artifactType ?? '';
    const bKey = b.ref?.name ?? b.ref?.artifactType ?? '';
    const aIdx = priority.indexOf(aKey);
    const bIdx = priority.indexOf(bKey);
    const aRank = aIdx === -1 ? Number.MAX_SAFE_INTEGER : aIdx;
    const bRank = bIdx === -1 ? Number.MAX_SAFE_INTEGER : bIdx;
    if (aRank !== bRank) return aRank - bRank;
    if (a.classification === 'required' && b.classification !== 'required') return -1;
    if (b.classification === 'required' && a.classification !== 'required') return 1;
    return 0;
  });

  const deduped = [];
  const seen = new Map();
  for (const item of inclusions) {
    const key = item.artifact?.relativePath
      ? `${item.artifact.relativePath}::${item.artifact.revision ?? ''}::${item.artifact.sha256 ?? ''}`
      : artifactKey(item.artifact ?? item.ref);
    if (seen.has(key)) {
      const existingIndex = seen.get(key);
      const existing = deduped[existingIndex];
      // Prefer an included entry over a prior omitted duplicate of the same key.
      if (!existing.included && item.included) {
        deduped[existingIndex] = item;
        reasons.push(`duplicate reference eliminated: ${key}`);
      } else {
        reasons.push(`duplicate reference eliminated: ${key}`);
      }
      continue;
    }
    seen.set(key, deduped.length);
    deduped.push(item);
  }

  if (acResolution.errors.length > 0) {
    for (const error of acResolution.errors) {
      missingRequired.push({ kind: 'acceptance-criteria', detail: error });
    }
  }

  const budgetPreference =
    preferredMaxTokens !== undefined
      ? preferredMaxTokens
      : agentPolicy.preferredMaxTokens != null
        ? agentPolicy.preferredMaxTokens
        : policy.budget?.preferredMaxTokens;

  const budgetResult = applyContextBudget({
    inclusions: deduped,
    preferredMaxTokens: budgetPreference,
    estimatedTokenCounts,
    actualTokenCounts,
  });

  const status =
    missingRequired.length > 0
      ? 'BLOCKED'
      : budgetResult.status === 'BLOCKED'
        ? 'BLOCKED'
        : 'OK';

  return {
    schemaVersion: CONTEXT_PACKAGE_SCHEMA_VERSION,
    capability: CONTEXT_OPTIMIZATION_CAPABILITY,
    status,
    agentId,
    taskId: taskState?.taskId ?? stageHandoffs?.[0]?.taskId ?? null,
    currentStage: taskState?.currentStage ?? agentId,
    inclusions: budgetResult.inclusions,
    exclusions,
    missingRequired,
    omittedOptional: budgetResult.omittedOptional,
    acceptanceCriteria: {
      canonicalArtifactRef: acResolution.canonicalArtifactRef,
      refs: acResolution.resolved,
      legacyInline: acResolution.legacyInline,
      unknownIds: acResolution.unknownIds,
      legacyMode: acResolution.legacyMode,
      authoritative: false,
      note: 'AC IDs and refs are passed; full descriptions remain in the canonical requirements artifact',
    },
    workingSummary: acceptedWorkingSummary,
    budget: {
      preferredMaxTokens: budgetPreference,
      status: budgetResult.status,
      sizeKind: budgetResult.sizeKind,
      measuredTotal: budgetResult.measuredTotal,
      reasons: budgetResult.reasons,
      requireExplicitParentIntervention: budgetResult.requireExplicitParentIntervention === true,
      note: 'estimated sizes and actual token counts are distinct; ADK never invents Token Usage',
    },
    reasons: [...reasons, ...budgetResult.reasons],
    notes: [
      'Context package is calculated by ADK; host prompt assembly is separate',
      'Full evidence remains in original artifacts; summaries are working aids only',
      'Never replace a required artifact with an unverified summary',
      policy.runtimeVerification?.status ?? 'NOT VERIFIED — CODEX RUNTIME UNAVAILABLE',
    ],
  };
}

/**
 * Trace applicable AC IDs to implementation and verification evidence refs.
 */
export function traceAcceptanceCriteria({
  applicableIds = [],
  implementationEvidenceByAc = {},
  verificationEvidenceByAc = {},
} = {}) {
  const missing = [];
  const traced = [];
  for (const id of applicableIds) {
    const implementation = implementationEvidenceByAc[id] ?? null;
    const verification = verificationEvidenceByAc[id] ?? null;
    if (!implementation || !verification) {
      missing.push({
        id,
        missingImplementation: !implementation,
        missingVerification: !verification,
      });
    }
    traced.push({
      id,
      implementationEvidenceRef: implementation,
      verificationEvidenceRef: verification,
      complete: Boolean(implementation && verification),
    });
  }
  return {
    traced,
    missing,
    complete: missing.length === 0,
  };
}
