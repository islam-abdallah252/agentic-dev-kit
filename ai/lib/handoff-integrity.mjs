import crypto from 'crypto';
import {
  ORCHESTRATION_CAPABILITY,
  STAGE_IDS,
  evaluateWorkflow,
  validateTaskState,
} from './orchestration-engine.mjs';
import { validateAgentRegistry } from './agent-registry.mjs';

export const HANDOFF_INTEGRITY_CAPABILITY = 'handoff-integrity-v1';
export const ARTIFACT_IDENTITY_SCHEMA_VERSION = '1.0.0';
export const STAGE_HANDOFF_SCHEMA_VERSION = '1.0.0';
export const CONTEXT_MANIFEST_SCHEMA_VERSION = '1.0.0';

export const ARTIFACT_CLASSIFICATIONS = ['required', 'optional'];
export const UNAVAILABLE = Object.freeze({ status: 'unavailable' });
export const UNKNOWN = Object.freeze({ status: 'unknown' });

const DEFAULT_REPORT_ARTIFACTS = {
  'task-investigator': 'investigation-report',
  implementer: 'implementation-report',
  'code-reviewer': 'code-review-report',
  'test-engineer': 'test-report',
  'ui-reviewer': 'ui-verification-report',
  'parent-final-verification': 'delivery-report',
};

const DEFAULT_REPORT_PATHS = {
  'task-investigator': '01-investigation.md',
  implementer: '02-implementation.md',
  'code-reviewer': '03-code-review.md',
  'test-engineer': '04-test-report.md',
  'ui-reviewer': '05-ui-review.md',
  'parent-final-verification': '06-delivery.md',
};

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clone(value) {
  return structuredClone(value);
}

function asBytes(input) {
  if (input == null) return null;
  if (Buffer.isBuffer(input)) return input;
  if (input instanceof Uint8Array) return Buffer.from(input);
  if (typeof input === 'string') return Buffer.from(input, 'utf8');
  throw new Error('artifact bytes must be a Buffer, Uint8Array, or string');
}

/**
 * SHA-256 of actual artifact bytes. Does not prove semantic correctness or agent execution.
 */
export function sha256Bytes(input) {
  const bytes = asBytes(input);
  if (bytes == null) throw new Error('cannot hash missing bytes');
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function normalizeUnavailable(value, { allowNullAsUnavailable = true } = {}) {
  if (value === undefined || (allowNullAsUnavailable && value === null)) return clone(UNAVAILABLE);
  if (isPlainObject(value) && (value.status === 'unavailable' || value.status === 'unknown')) {
    return { status: value.status };
  }
  return value;
}

export function isHandoffIntegrityEnabled(workflowCapabilities = []) {
  return Array.isArray(workflowCapabilities) && workflowCapabilities.includes(HANDOFF_INTEGRITY_CAPABILITY);
}

export function requiredIntegrityDependenciesPresent(workflowCapabilities = []) {
  const set = new Set(workflowCapabilities ?? []);
  return (
    set.has('handoff-v1') &&
    set.has('verification-gates-v1') &&
    set.has('agent-registry-v1') &&
    set.has(HANDOFF_INTEGRITY_CAPABILITY)
  );
}

/**
 * Artifact identity contract. Hash is always derived from provided bytes when creating.
 */
export function createArtifactIdentity({
  relativePath,
  artifactType,
  revision,
  bytes,
  classification = 'required',
  producingStage,
  taskId,
  sha256 = null,
} = {}) {
  if (!nonEmptyString(relativePath)) throw new Error('relativePath is required');
  if (!nonEmptyString(artifactType)) throw new Error('artifactType is required');
  if (revision === undefined || revision === null || revision === '') {
    throw new Error('revision is required');
  }
  if (!ARTIFACT_CLASSIFICATIONS.includes(classification)) {
    throw new Error('classification must be required or optional');
  }
  if (!nonEmptyString(producingStage)) throw new Error('producingStage is required');
  if (!nonEmptyString(taskId)) throw new Error('taskId is required');

  let digest = sha256;
  if (digest == null) {
    if (bytes == null) throw new Error('bytes are required to compute sha256');
    digest = sha256Bytes(bytes);
  } else if (!nonEmptyString(digest) || !/^[a-f0-9]{64}$/i.test(digest)) {
    throw new Error('sha256 must be a 64-character hex digest');
  } else if (bytes != null) {
    const actual = sha256Bytes(bytes);
    if (actual.toLowerCase() !== String(digest).toLowerCase()) {
      throw new Error('provided sha256 does not match artifact bytes');
    }
    digest = actual;
  }

  return {
    schemaVersion: ARTIFACT_IDENTITY_SCHEMA_VERSION,
    relativePath,
    artifactType,
    revision: String(revision),
    sha256: String(digest).toLowerCase(),
    classification,
    producingStage,
    taskId,
    integrityNote:
      'sha256 verifies byte identity only; it does not prove semantic correctness or that an agent executed',
  };
}

export function validateArtifactIdentity(identity) {
  const errors = [];
  if (!isPlainObject(identity)) return ['artifact identity must be an object'];
  if (identity.schemaVersion !== ARTIFACT_IDENTITY_SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${ARTIFACT_IDENTITY_SCHEMA_VERSION}`);
  }
  for (const field of ['relativePath', 'artifactType', 'revision', 'sha256', 'producingStage', 'taskId']) {
    if (!nonEmptyString(identity[field])) errors.push(`${field} is required`);
  }
  if (identity.sha256 && !/^[a-f0-9]{64}$/i.test(identity.sha256)) {
    errors.push('sha256 must be a 64-character hex digest');
  }
  if (!ARTIFACT_CLASSIFICATIONS.includes(identity.classification)) {
    errors.push('classification must be required or optional');
  }
  return errors;
}

/**
 * Verify an identity against current bytes and optional expected fields.
 * Rejects missing, corrupted, mismatched, or stale required artifacts.
 */
export function verifyArtifactIdentity(
  identity,
  {
    bytes = null,
    expectedTaskId = null,
    expectedStageId = null,
    expectedRevision = null,
    present = true,
  } = {}
) {
  const errors = validateArtifactIdentity(identity);
  const reasons = [];
  for (const error of errors) reasons.push({ kind: 'schema', detail: error });

  if (expectedTaskId != null && identity?.taskId !== expectedTaskId) {
    reasons.push({
      kind: 'task-identity-mismatch',
      detail: `expected taskId ${expectedTaskId}, found ${identity?.taskId}`,
    });
  }
  if (expectedStageId != null && identity?.producingStage !== expectedStageId) {
    reasons.push({
      kind: 'stage-identity-mismatch',
      detail: `expected producingStage ${expectedStageId}, found ${identity?.producingStage}`,
    });
  }
  if (expectedRevision != null && String(identity?.revision) !== String(expectedRevision)) {
    reasons.push({
      kind: 'incorrect-revision',
      detail: `expected revision ${expectedRevision}, found ${identity?.revision}`,
    });
  }

  if (present === false || bytes == null) {
    if (identity?.classification === 'optional') {
      return {
        ok: reasons.length === 0,
        reasons,
        computedSha256: null,
        stale: false,
        optionalAbsent: true,
      };
    }
    reasons.push({
      kind: 'missing-artifact',
      detail: `${identity?.relativePath ?? '<unknown>'} is missing`,
    });
    return {
      ok: false,
      reasons,
      computedSha256: null,
      stale: false,
      optionalAbsent: false,
    };
  }

  let computedSha256 = null;
  try {
    computedSha256 = sha256Bytes(bytes);
  } catch (error) {
    reasons.push({ kind: 'corrupted-artifact', detail: String(error.message ?? error) });
    return { ok: false, reasons, computedSha256: null, stale: false };
  }

  if (identity?.sha256 && computedSha256.toLowerCase() !== String(identity.sha256).toLowerCase()) {
    reasons.push({
      kind: 'hash-mismatch',
      detail: `${identity.relativePath} sha256 does not match current bytes`,
    });
  }

  return {
    ok: reasons.length === 0,
    reasons,
    computedSha256,
    stale: reasons.some((reason) => reason.kind === 'incorrect-revision' || reason.kind === 'hash-mismatch'),
  };
}

/**
 * Runtime provenance. Never infer model identity from TOML or parent config.
 * Never invent token usage. Unavailable values are explicit.
 */
export function createProvenanceRecord({
  requestedModel = UNAVAILABLE,
  resolvedModel = UNAVAILABLE,
  requestedReasoningEffort = UNAVAILABLE,
  resolvedReasoningEffort = UNAVAILABLE,
  fallbackReason = UNAVAILABLE,
  escalationReason = UNAVAILABLE,
  runtimeSessionId = UNAVAILABLE,
  startedAt = UNAVAILABLE,
  endedAt = UNAVAILABLE,
  usage = UNAVAILABLE,
} = {}) {
  return {
    requestedModel: normalizeUnavailable(requestedModel),
    resolvedModel: normalizeUnavailable(resolvedModel),
    requestedReasoningEffort: normalizeUnavailable(requestedReasoningEffort),
    resolvedReasoningEffort: normalizeUnavailable(resolvedReasoningEffort),
    fallbackReason: normalizeUnavailable(fallbackReason),
    escalationReason: normalizeUnavailable(escalationReason),
    runtimeSessionId: normalizeUnavailable(runtimeSessionId),
    startedAt: normalizeUnavailable(startedAt),
    endedAt: normalizeUnavailable(endedAt),
    usage: normalizeUnavailable(usage),
    notes: [
      'resolvedModel and resolvedReasoningEffort are recorded only when the runtime exposes them',
      'model identity must never be inferred from TOML declarations or parent configuration',
      'usage metrics must never be invented',
      'fallbackReason and escalationReason remain unavailable when model-routing did not apply them',
    ],
  };
}

export function validateProvenanceRecord(provenance) {
  const errors = [];
  if (!isPlainObject(provenance)) return ['provenance must be an object'];
  const fields = [
    'requestedModel',
    'resolvedModel',
    'requestedReasoningEffort',
    'resolvedReasoningEffort',
    'fallbackReason',
    'escalationReason',
    'runtimeSessionId',
    'startedAt',
    'endedAt',
    'usage',
  ];
  for (const field of fields) {
    const value = provenance[field];
    if (value === undefined) {
      errors.push(`${field} is required (use unavailable/unknown when not exposed)`);
      continue;
    }
    if (isPlainObject(value) && (value.status === 'unavailable' || value.status === 'unknown')) continue;
    if (field === 'usage') {
      if (value === null || typeof value === 'object') continue;
      errors.push('usage must be an object or unavailable/unknown');
      continue;
    }
    if (typeof value !== 'string' && typeof value !== 'number') {
      errors.push(`${field} must be a scalar or unavailable/unknown`);
    }
  }
  return errors;
}

export function createStageHandoff({
  taskId,
  stageId,
  agentId,
  stageResult,
  inputArtifacts = [],
  outputArtifacts = [],
  acceptanceCriteriaRefs = [],
  findings = [],
  unresolvedIssues = [],
  blockedReasons = [],
  verificationEvidence = [],
  provenance = null,
  markdownReportPath = null,
  notes = [],
} = {}) {
  return {
    schemaVersion: STAGE_HANDOFF_SCHEMA_VERSION,
    capability: HANDOFF_INTEGRITY_CAPABILITY,
    taskId,
    stageId,
    agentId: agentId ?? stageId,
    stageResult,
    inputArtifacts: clone(inputArtifacts),
    outputArtifacts: clone(outputArtifacts),
    acceptanceCriteriaRefs: clone(acceptanceCriteriaRefs),
    findings: clone(findings),
    unresolvedIssues: clone(unresolvedIssues),
    blockedReasons: clone(blockedReasons),
    verificationEvidence: clone(verificationEvidence),
    provenance: provenance ?? createProvenanceRecord(),
    markdownReportPath,
    notes: [
      'Structured handoff references Markdown reports by path; it does not duplicate large report bodies',
      ...notes,
    ],
  };
}

export function validateStageHandoff(handoff) {
  const errors = [];
  if (!isPlainObject(handoff)) return ['handoff must be an object'];
  if (handoff.schemaVersion !== STAGE_HANDOFF_SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${STAGE_HANDOFF_SCHEMA_VERSION}`);
  }
  if (handoff.capability !== HANDOFF_INTEGRITY_CAPABILITY) {
    errors.push(`capability must be ${HANDOFF_INTEGRITY_CAPABILITY}`);
  }
  for (const field of ['taskId', 'stageId', 'agentId', 'stageResult']) {
    if (!nonEmptyString(handoff[field])) errors.push(`${field} is required`);
  }
  if (handoff.stageId && !STAGE_IDS.includes(handoff.stageId)) {
    errors.push(`unknown stageId ${handoff.stageId}`);
  }
  if (handoff.agentId && handoff.stageId && handoff.agentId !== handoff.stageId) {
    errors.push('agentId must match stageId role identity');
  }
  if (handoff.stageResult && !['PASS', 'FAIL', 'BLOCKED', 'NOT APPLICABLE'].includes(handoff.stageResult)) {
    errors.push('stageResult must be PASS, FAIL, BLOCKED, or NOT APPLICABLE');
  }
  for (const field of [
    'inputArtifacts',
    'outputArtifacts',
    'acceptanceCriteriaRefs',
    'findings',
    'unresolvedIssues',
    'blockedReasons',
    'verificationEvidence',
  ]) {
    if (!Array.isArray(handoff[field])) errors.push(`${field} must be an array`);
  }
  for (const artifact of [...(handoff.inputArtifacts ?? []), ...(handoff.outputArtifacts ?? [])]) {
    for (const error of validateArtifactIdentity(artifact)) {
      errors.push(`artifact: ${error}`);
    }
  }
  if (handoff.stageResult === 'PASS') {
    const requiredOutputs = (handoff.outputArtifacts ?? []).filter((item) => item.classification === 'required');
    if (requiredOutputs.length === 0) {
      errors.push('PASS requires at least one required output artifact identity');
    }
    if (!nonEmptyString(handoff.markdownReportPath) && requiredOutputs.length === 0) {
      errors.push('PASS requires markdownReportPath or required output artifacts');
    }
  }
  errors.push(...validateProvenanceRecord(handoff.provenance).map((error) => `provenance: ${error}`));
  return errors;
}

export function createContextManifest({
  stageId,
  requiredInputArtifacts = [],
  optionalInputArtifacts = [],
  relevantAcceptanceCriteria = [],
  requiredInstructions = [],
  contextExclusions = [],
  expectedOutputArtifacts = [],
  notes = [],
} = {}) {
  if (!nonEmptyString(stageId)) throw new Error('stageId is required');
  return {
    schemaVersion: CONTEXT_MANIFEST_SCHEMA_VERSION,
    capability: HANDOFF_INTEGRITY_CAPABILITY,
    stageId,
    requiredInputArtifacts: clone(requiredInputArtifacts),
    optionalInputArtifacts: clone(optionalInputArtifacts),
    relevantAcceptanceCriteria: clone(relevantAcceptanceCriteria),
    requiredInstructions: clone(requiredInstructions),
    contextExclusions: clone(contextExclusions),
    expectedOutputArtifacts: clone(expectedOutputArtifacts),
    notes: [
      'A context manifest describes intended inputs; it does not guarantee the runtime sends only those files unless the parent integration enforces it',
      'This manifest does not select models or pack context automatically',
      ...notes,
    ],
  };
}

export function validateContextManifest(manifest) {
  const errors = [];
  if (!isPlainObject(manifest)) return ['context manifest must be an object'];
  if (manifest.schemaVersion !== CONTEXT_MANIFEST_SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${CONTEXT_MANIFEST_SCHEMA_VERSION}`);
  }
  if (manifest.capability !== HANDOFF_INTEGRITY_CAPABILITY) {
    errors.push(`capability must be ${HANDOFF_INTEGRITY_CAPABILITY}`);
  }
  if (!nonEmptyString(manifest.stageId)) errors.push('stageId is required');
  if (manifest.stageId && !STAGE_IDS.includes(manifest.stageId)) {
    errors.push(`unknown stageId ${manifest.stageId}`);
  }
  for (const field of [
    'requiredInputArtifacts',
    'optionalInputArtifacts',
    'relevantAcceptanceCriteria',
    'requiredInstructions',
    'contextExclusions',
    'expectedOutputArtifacts',
  ]) {
    if (!Array.isArray(manifest[field])) errors.push(`${field} must be an array`);
  }
  return errors;
}

/**
 * Default per-stage context manifests derived from registry contracts when available.
 */
export function buildDefaultContextManifest(stageId, registry = null) {
  const role = (registry?.roles ?? []).find((entry) => entry.id === stageId) ?? null;
  const requiredInputArtifacts = (role?.inputs?.required ?? []).map((artifact) => ({
    name: artifact.name,
    artifactType: artifact.artifactType,
  }));
  const optionalInputArtifacts = (role?.inputs?.optional ?? []).map((artifact) => ({
    name: artifact.name,
    artifactType: artifact.artifactType,
  }));
  const expectedOutputArtifacts = (role?.outputs?.required ?? []).map((artifact) => ({
    name: artifact.name,
    artifactType: artifact.artifactType,
  }));

  const requiredInstructions = [
    'ai/core/lifecycle.md',
    'ai/core/handoff-contract.md',
    'ai/core/handoff-integrity.md',
  ];
  if (role?.instructionPath) requiredInstructions.push(role.instructionPath);

  return createContextManifest({
    stageId,
    requiredInputArtifacts,
    optionalInputArtifacts,
    relevantAcceptanceCriteria: [{ ref: 'task-acceptance-criteria', required: true }],
    requiredInstructions,
    contextExclusions: [
      'full prior report bodies when markdownReportPath / artifact paths are sufficient',
      'unrelated repository trees outside the stage scope hints',
    ],
    expectedOutputArtifacts:
      expectedOutputArtifacts.length > 0
        ? expectedOutputArtifacts
        : [
            {
              name: DEFAULT_REPORT_ARTIFACTS[stageId],
              artifactType: DEFAULT_REPORT_ARTIFACTS[stageId],
              relativePathHint: DEFAULT_REPORT_PATHS[stageId],
            },
          ],
  });
}

function lookupBytes(artifactBytes, relativePath) {
  if (!artifactBytes) return null;
  if (typeof artifactBytes === 'function') return artifactBytes(relativePath);
  if (Object.prototype.hasOwnProperty.call(artifactBytes, relativePath)) {
    return artifactBytes[relativePath];
  }
  return null;
}

/**
 * Build an orchestration artifactIndex from verified identities + current bytes.
 */
export function buildVerifiedArtifactIndex({
  identities = [],
  artifactBytes = {},
  expectedTaskId = null,
} = {}) {
  const index = {};
  const verification = [];

  for (const identity of identities) {
    const path = identity.relativePath;
    const bytes = lookupBytes(artifactBytes, path);
    const result = verifyArtifactIdentity(identity, {
      bytes,
      expectedTaskId: expectedTaskId ?? identity.taskId,
      expectedStageId: identity.producingStage,
      expectedRevision: identity.revision,
      present: bytes != null,
    });
    verification.push({ relativePath: path, ...result });
    index[path] = {
      present: bytes != null && result.reasons.every((reason) => reason.kind !== 'missing-artifact'),
      revision: identity.revision,
      sha256: identity.sha256,
      computedSha256: result.computedSha256,
      corrupted: result.reasons.some(
        (reason) => reason.kind === 'hash-mismatch' || reason.kind === 'corrupted-artifact'
      ),
      classification: identity.classification,
      producingStage: identity.producingStage,
      taskId: identity.taskId,
    };
  }

  return { artifactIndex: index, verification };
}

function collectIdentitiesFromHandoffs(handoffs = []) {
  const identities = [];
  for (const handoff of handoffs) {
    for (const artifact of [...(handoff.inputArtifacts ?? []), ...(handoff.outputArtifacts ?? [])]) {
      identities.push(artifact);
    }
  }
  return identities;
}

function stageRequired(stageId, applicability) {
  if (stageId === 'ui-reviewer') return applicability?.uiReviewer === 'required';
  return true;
}

/**
 * Independent final verification. Agent PASS alone is never sufficient.
 */
export function performFinalVerification({
  registry,
  taskState,
  handoffs = [],
  artifactBytes = {},
  capabilityEnabled = false,
  orchestrationCapabilityEnabled = false,
  at = null,
} = {}) {
  const blockedReasons = [];
  const findings = [];

  if (!capabilityEnabled) {
    return {
      capability: HANDOFF_INTEGRITY_CAPABILITY,
      capabilityEnabled: false,
      eligible: false,
      taskComplete: false,
      finalTaskStatusAllowed: false,
      blockedReasons: [
        `${HANDOFF_INTEGRITY_CAPABILITY} is not enabled; use installed handoff/orchestration contracts without integrity checks`,
      ],
      findings: [],
      orchestration: null,
      artifactVerification: [],
    };
  }

  const registryErrors = validateAgentRegistry(registry);
  if (registryErrors.length > 0) {
    return {
      capability: HANDOFF_INTEGRITY_CAPABILITY,
      capabilityEnabled: true,
      eligible: false,
      taskComplete: false,
      finalTaskStatusAllowed: false,
      blockedReasons: registryErrors.map((error) => `registry: ${error}`),
      findings: [],
      orchestration: null,
      artifactVerification: [],
    };
  }

  const stateErrors = validateTaskState(taskState);
  if (stateErrors.length > 0) {
    return {
      capability: HANDOFF_INTEGRITY_CAPABILITY,
      capabilityEnabled: true,
      eligible: false,
      taskComplete: false,
      finalTaskStatusAllowed: false,
      blockedReasons: stateErrors.map((error) => `task-state: ${error}`),
      findings: [],
      orchestration: null,
      artifactVerification: [],
    };
  }

  for (const handoff of handoffs) {
    const handoffErrors = validateStageHandoff(handoff);
    if (handoffErrors.length > 0) {
      blockedReasons.push(`handoff:${handoff.stageId ?? 'unknown'}: ${handoffErrors.join('; ')}`);
    }
    if (handoff.taskId !== taskState.taskId) {
      blockedReasons.push(
        `task-identity-mismatch: handoff ${handoff.stageId} taskId ${handoff.taskId} != ${taskState.taskId}`
      );
    }
  }

  const identities = collectIdentitiesFromHandoffs(handoffs);
  const { artifactIndex, verification } = buildVerifiedArtifactIndex({
    identities,
    artifactBytes,
    expectedTaskId: taskState.taskId,
  });
  for (const item of verification) {
    if (item.optionalAbsent) {
      findings.push({
        kind: 'optional-artifact-absent',
        detail: `${item.relativePath} optional artifact is absent`,
      });
    }
    for (const reason of item.reasons) {
      blockedReasons.push(`${reason.kind}: ${reason.detail}`);
    }
  }

  // Required stage completion + conditional applicability + predecessor results.
  for (const stageId of STAGE_IDS) {
    if (stageId === 'parent-final-verification') continue;
    const stage = taskState.stages[stageId];
    const required = stageRequired(stageId, taskState.applicability);

    if (!required) {
      if (stage.status !== 'NOT APPLICABLE') {
        blockedReasons.push(
          `conditional-applicability: ${stageId} must be NOT APPLICABLE when marked not required`
        );
      }
      continue;
    }

    if (stage.status === 'PASS') {
      const handoff = handoffs.find((entry) => entry.stageId === stageId);
      if (!handoff) {
        blockedReasons.push(`missing-required-evidence: no structured handoff for ${stageId}`);
      } else if (handoff.stageResult !== 'PASS') {
        blockedReasons.push(
          `stage-result-mismatch: ${stageId} state is PASS but handoff stageResult is ${handoff.stageResult}`
        );
      }

      const reportType = DEFAULT_REPORT_ARTIFACTS[stageId];
      const outputs = stage.outputArtifacts ?? [];
      const hasReportRef =
        outputs.some((item) => item?.artifactType === reportType || item?.name === reportType) ||
        outputs.length > 0;
      if (!hasReportRef) {
        blockedReasons.push(`missing-report: ${stageId} PASS lacks report artifact reference`);
      }

      // Agent PASS is insufficient without byte-verified required outputs.
      const handoffOutputs = (handoff?.outputArtifacts ?? []).filter(
        (artifact) => artifact.classification === 'required'
      );
      if (handoff && handoffOutputs.length === 0) {
        blockedReasons.push(
          `missing-required-evidence: ${stageId} PASS handoff has no required output artifact identities`
        );
      }
      for (const artifact of handoffOutputs) {
        const check = verifyArtifactIdentity(artifact, {
          bytes: lookupBytes(artifactBytes, artifact.relativePath),
          expectedTaskId: taskState.taskId,
          expectedStageId: stageId,
          expectedRevision: artifact.revision,
        });
        if (!check.ok) {
          for (const reason of check.reasons) {
            pushUniqueReason(blockedReasons, `${reason.kind}: ${reason.detail}`);
          }
        }
      }
    } else if (stage.status === 'FAIL' || stage.status === 'BLOCKED') {
      blockedReasons.push(`unresolved-blocker: ${stageId} is ${stage.status}`);
    } else if (stage.status === 'invalidated') {
      blockedReasons.push(
        `rework-invalidation: ${stageId} is invalidated${
          stage.invalidationReason ? ` (${stage.invalidationReason})` : ''
        }`
      );
    } else if (stage.status === 'running' || stage.status === 'pending') {
      blockedReasons.push(`incomplete-gate: ${stageId} is ${stage.status}`);
    } else {
      blockedReasons.push(`incomplete-gate: ${stageId} status ${stage.status} is not a successful completion`);
    }
  }

  // Stale evidence after rework: active PASS stages must not rely on cleared/invalidated pointer sets.
  for (const entry of taskState.reworkHistory ?? []) {
    for (const invalidated of entry.invalidated ?? []) {
      const stage = taskState.stages[invalidated];
      if (stage?.status === 'PASS' && Object.keys(stage.outputRevisions ?? {}).length === 0) {
        blockedReasons.push(
          `stale-evidence-after-rework: ${invalidated} PASS lacks active output revisions after rework`
        );
      }
    }
  }

  let orchestration = null;
  if (orchestrationCapabilityEnabled || taskState.workflowCapabilities?.includes(ORCHESTRATION_CAPABILITY)) {
    orchestration = evaluateWorkflow({
      registry,
      taskState,
      capabilityEnabled: true,
      artifactIndex,
      at,
    });
    for (const reason of orchestration.blockedReasons ?? []) {
      pushUniqueReason(blockedReasons, reason);
    }
    for (const item of orchestration.invalidOrStaleResults ?? []) {
      pushUniqueReason(blockedReasons, `${item.kind}: ${item.detail}`);
    }
  }

  const unresolvedBlockers = blockedReasons.filter(
    (reason) =>
      reason.startsWith('unresolved-blocker:') ||
      reason.startsWith('incomplete-gate:') ||
      reason.startsWith('rework-invalidation:') ||
      reason.startsWith('missing-required-evidence:') ||
      reason.startsWith('hash-mismatch:') ||
      reason.startsWith('missing-artifact:') ||
      reason.startsWith('corrupted-artifact:') ||
      reason.startsWith('incorrect-revision:') ||
      reason.startsWith('task-identity-mismatch:') ||
      reason.startsWith('stage-identity-mismatch:') ||
      reason.startsWith('missing-report:') ||
      reason.startsWith('stale-')
  );

  const gatesComplete = STAGE_IDS.filter((stageId) => stageId !== 'parent-final-verification').every(
    (stageId) => {
      if (!stageRequired(stageId, taskState.applicability)) {
        return taskState.stages[stageId].status === 'NOT APPLICABLE';
      }
      return taskState.stages[stageId].status === 'PASS';
    }
  );

  const eligible =
    gatesComplete &&
    unresolvedBlockers.length === 0 &&
    blockedReasons.length === 0 &&
    (orchestration ? orchestration.readyForFinalVerification || orchestration.taskComplete || taskState.stages['parent-final-verification'].status === 'PASS' : true);

  // Independent eligibility: never accept agent PASS alone.
  const finalTaskStatusAllowed =
    eligible &&
    taskState.stages['parent-final-verification'].status === 'PASS' &&
    handoffs.some(
      (handoff) =>
        handoff.stageId === 'parent-final-verification' &&
        handoff.stageResult === 'PASS' &&
        validateStageHandoff(handoff).length === 0
    );

  const preciseReason =
    blockedReasons[0] ??
    (eligible
      ? null
      : 'final verification blocked: required evidence integrity checks did not pass');

  return {
    capability: HANDOFF_INTEGRITY_CAPABILITY,
    capabilityEnabled: true,
    eligible,
    taskComplete: Boolean(finalTaskStatusAllowed && taskState.finalTaskStatus === 'READY FOR QA'),
    finalTaskStatusAllowed,
    blockedReasons: blockedReasons.length > 0 ? blockedReasons : preciseReason ? [preciseReason] : [],
    preciseBlockedReason: preciseReason,
    findings,
    orchestration,
    artifactVerification: verification,
    notes: [
      'Final verification recomputes stage completion, applicability, predecessors, hashes, revisions, stale evidence, missing reports, blockers, and rework invalidation',
      'An agent PASS is never sufficient evidence by itself',
      'Artifact hashes prove byte identity only',
    ],
  };
}

function pushUniqueReason(list, value) {
  if (value && !list.includes(value)) list.push(value);
}
