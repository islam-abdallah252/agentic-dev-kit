const REQUIRED_ROLE_IDS = [
  'task-investigator',
  'implementer',
  'code-reviewer',
  'test-engineer',
  'ui-reviewer',
  'parent-final-verification',
];

const EXECUTION_STATUSES = ['PASS', 'FAIL', 'BLOCKED'];
const CHECK_STATUSES = ['PASSED', 'FAILED', 'NOT RUN', 'BLOCKED', 'NOT APPLICABLE'];
const FINAL_TASK_STATUSES = ['READY FOR QA', 'BLOCKED', 'NOT READY'];
const EXECUTION_POLICIES = new Set(['mandatory', 'conditional']);
const OWNERSHIP_TYPES = new Set(['custom-agent', 'parent-responsibility']);
const FILE_PERMISSIONS = new Set(['allowed', 'prohibited']);

function sameValues(actual, expected) {
  return Array.isArray(actual) && actual.length === expected.length && expected.every((value) => actual.includes(value));
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function validateArtifacts(role, direction, errors) {
  const contract = role[direction];
  if (!contract || typeof contract !== 'object' || Array.isArray(contract)) {
    errors.push(`${role.id} ${direction} must define required, requiredWhen, and optional arrays`);
    return;
  }
  for (const kind of ['required', 'optional']) {
    if (!Array.isArray(contract[kind])) {
      errors.push(`${role.id} ${direction}.${kind} must be an array`);
      continue;
    }
    if (kind === 'required' && contract[kind].length === 0) {
      errors.push(`${role.id} ${direction}.required must not be empty`);
    }
    for (const artifact of contract[kind]) {
      if (!artifact || !nonEmptyString(artifact.name) || !nonEmptyString(artifact.artifactType)) {
        errors.push(`${role.id} ${direction}.${kind} entries require name and artifactType`);
      }
    }
  }
  if (!Array.isArray(contract.requiredWhen)) {
    errors.push(`${role.id} ${direction}.requiredWhen must be an array`);
  } else {
    for (const requirement of contract.requiredWhen) {
      if (!nonEmptyString(requirement?.condition) || !Array.isArray(requirement?.artifacts) || requirement.artifacts.length === 0) {
        errors.push(`${role.id} ${direction}.requiredWhen entries require a condition and non-empty artifacts`);
        continue;
      }
      for (const artifact of requirement.artifacts) {
        if (!artifact || !nonEmptyString(artifact.name) || !nonEmptyString(artifact.artifactType)) {
          errors.push(`${role.id} ${direction}.requiredWhen artifacts require name and artifactType`);
        }
      }
    }
  }
}

function dependencyIds(role) {
  return Array.isArray(role.dependencies)
    ? role.dependencies.map((dependency) => (typeof dependency === 'string' ? dependency : dependency?.roleId))
    : [];
}

function findCycles(rolesById) {
  const errors = [];
  const visiting = new Set();
  const visited = new Set();

  function visit(roleId, trail) {
    if (visiting.has(roleId)) {
      const start = trail.indexOf(roleId);
      errors.push(`circular dependency: ${[...trail.slice(start), roleId].join(' -> ')}`);
      return;
    }
    if (visited.has(roleId)) return;
    visiting.add(roleId);
    const role = rolesById.get(roleId);
    for (const dependencyId of dependencyIds(role)) {
      if (rolesById.has(dependencyId)) visit(dependencyId, [...trail, roleId]);
    }
    visiting.delete(roleId);
    visited.add(roleId);
  }

  for (const roleId of rolesById.keys()) visit(roleId, []);
  return errors;
}

export function validateAgentRegistry(registry) {
  const errors = [];
  if (!registry || typeof registry !== 'object' || Array.isArray(registry)) {
    return ['registry must be a JSON object'];
  }
  if (registry.schemaVersion !== '1.0.0') errors.push('schemaVersion must be 1.0.0');
  if (registry.capability !== 'agent-registry-v1') errors.push('capability must be agent-registry-v1');
  if (registry.activation?.orchestrationEffect !== 'none') {
    errors.push('agent-registry-v1 must not activate orchestration behavior');
  }
  if (registry.permissionModel?.enforcement !== 'instructional-and-host-dependent') {
    errors.push('permissionModel must state instructional-and-host-dependent enforcement');
  }
  if (!nonEmptyString(registry.permissionModel?.runtimeLimitation)) {
    errors.push('permissionModel must document runtime limitations');
  }
  if (!sameValues(registry.statusVocabulary?.execution, EXECUTION_STATUSES)) {
    errors.push('execution status vocabulary is invalid');
  }
  if (!sameValues(registry.statusVocabulary?.checks, CHECK_STATUSES)) {
    errors.push('check status vocabulary is invalid');
  }
  if (!sameValues(registry.statusVocabulary?.finalTask, FINAL_TASK_STATUSES)) {
    errors.push('final task status vocabulary is invalid');
  }
  for (const semantic of ['skipped', 'notApplicable', 'blocked', 'failed']) {
    if (!nonEmptyString(registry.statusVocabulary?.semantics?.[semantic])) {
      errors.push(`statusVocabulary.semantics.${semantic} is required`);
    }
  }

  const routingPolicies = registry.modelRoutingPolicies;
  if (!routingPolicies || typeof routingPolicies !== 'object' || Array.isArray(routingPolicies)) {
    errors.push('modelRoutingPolicies must be an object');
  } else {
    for (const [policyId, policy] of Object.entries(routingPolicies)) {
      if (!nonEmptyString(policyId) || !nonEmptyString(policy?.reference) || policy?.operative !== false) {
        errors.push(`model routing policy ${policyId} must be a non-operative reference`);
      }
    }
  }

  if (!Array.isArray(registry.roles)) return [...errors, 'roles must be an array'];
  const rolesById = new Map();
  for (const role of registry.roles) {
    if (!role || !nonEmptyString(role.id)) {
      errors.push('every role requires a stable id');
      continue;
    }
    if (rolesById.has(role.id)) errors.push(`duplicate role id ${role.id}`);
    else rolesById.set(role.id, role);
  }
  for (const roleId of REQUIRED_ROLE_IDS) {
    if (!rolesById.has(roleId)) errors.push(`missing required role ${roleId}`);
  }

  for (const role of rolesById.values()) {
    for (const field of ['displayName', 'description', 'responsibility', 'instructionPath']) {
      if (!nonEmptyString(role[field])) errors.push(`${role.id} missing ${field}`);
    }
    if (!Array.isArray(role.outOfScope) || role.outOfScope.length === 0) {
      errors.push(`${role.id} outOfScope must be a non-empty array`);
    }
    if (!OWNERSHIP_TYPES.has(role.ownership)) errors.push(`${role.id} ownership is invalid`);
    if (!EXECUTION_POLICIES.has(role.executionPolicy?.type) || !nonEmptyString(role.executionPolicy?.condition)) {
      errors.push(`${role.id} executionPolicy is invalid`);
    }
    validateArtifacts(role, 'inputs', errors);
    validateArtifacts(role, 'outputs', errors);
    if (!sameValues(role.allowedExecutionStatuses, EXECUTION_STATUSES)) {
      errors.push(`${role.id} allowedExecutionStatuses is invalid`);
    }
    if (!role.handoff || !Array.isArray(role.handoff.requirements) || role.handoff.requirements.length === 0) {
      errors.push(`${role.id} handoff requirements are missing`);
    }
    for (const target of [role.handoff?.onPass, role.handoff?.onFail, role.handoff?.onBlocked]) {
      if (target !== null && target !== undefined && !rolesById.has(target)) {
        errors.push(`${role.id} references unknown handoff role ${target}`);
      }
    }
    const conditionalRoutes = role.handoff?.conditionalRoutes ?? [];
    for (const route of conditionalRoutes) {
      if (!nonEmptyString(route?.condition) || !rolesById.has(route?.target)) {
        errors.push(`${role.id} has an invalid conditional handoff route`);
      }
    }
    if (conditionalRoutes.length > 0) {
      if (role.handoff.onPass !== null) {
        errors.push(`${role.id} conditional PASS routes conflict with an unconditional onPass target`);
      }
      if (role.handoff.conditionalRoutePolicy !== 'mutually-exclusive-exhaustive') {
        errors.push(`${role.id} conditional PASS routes must declare mutually-exclusive-exhaustive policy`);
      }
      if (conditionalRoutes.length < 2 || new Set(conditionalRoutes.map((route) => route.condition)).size !== conditionalRoutes.length) {
        errors.push(`${role.id} conditional PASS routes are incomplete or ambiguous`);
      }
    } else if (role.handoff?.conditionalRoutePolicy !== undefined) {
      errors.push(`${role.id} conditionalRoutePolicy requires conditionalRoutes`);
    }
    if (!Array.isArray(role.verificationEvidence) || role.verificationEvidence.length === 0) {
      errors.push(`${role.id} verificationEvidence must be a non-empty array`);
    }
    if (!Array.isArray(role.dependencies)) errors.push(`${role.id} dependencies must be an array`);
    for (const dependency of role.dependencies ?? []) {
      const dependencyId = typeof dependency === 'string' ? dependency : dependency?.roleId;
      if (!nonEmptyString(dependencyId) || !rolesById.has(dependencyId)) {
        errors.push(`${role.id} references unknown dependency ${dependencyId}`);
      }
      if (typeof dependency !== 'object' || !nonEmptyString(dependency.condition)) {
        errors.push(`${role.id} dependencies require an explicit condition`);
      }
    }
    if (!Array.isArray(role.allowedPredecessorStages)) {
      errors.push(`${role.id} allowedPredecessorStages must be an array`);
    }
    for (const predecessor of role.allowedPredecessorStages ?? []) {
      if (!rolesById.has(predecessor)) errors.push(`${role.id} references unknown predecessor ${predecessor}`);
    }
    if (
      !FILE_PERMISSIONS.has(role.permissions?.productionCode) ||
      !FILE_PERMISSIONS.has(role.permissions?.testFiles) ||
      role.permissions?.enforcement !== 'instructional-policy'
    ) {
      errors.push(`${role.id} permissions must be instructional policy and use allowed/prohibited values`);
    }
    if (!Array.isArray(role.runtimeCapabilities) || role.runtimeCapabilities.length === 0) {
      errors.push(`${role.id} runtimeCapabilities must be a non-empty array`);
    }
    if (!Object.prototype.hasOwnProperty.call(routingPolicies ?? {}, role.modelRoutingPolicyRef)) {
      errors.push(`${role.id} references unknown model routing policy ${role.modelRoutingPolicyRef}`);
    }
    if (role.ownership === 'custom-agent' && !nonEmptyString(role.customAgentConfigPath)) {
      errors.push(`${role.id} custom-agent ownership requires customAgentConfigPath`);
    }
  }

  const uiReviewer = rolesById.get('ui-reviewer');
  if (uiReviewer?.executionPolicy?.type !== 'conditional') errors.push('ui-reviewer must be conditional');
  if (!String(uiReviewer?.executionPolicy?.condition ?? '').includes('NOT APPLICABLE')) {
    errors.push('ui-reviewer condition must distinguish NOT APPLICABLE');
  }
  const finalVerification = rolesById.get('parent-final-verification');
  if (
    finalVerification?.ownership !== 'parent-responsibility' ||
    finalVerification?.customAgentConfigPath !== null
  ) {
    errors.push('parent-final-verification must be a parent responsibility without a custom agent config');
  }
  const testEngineerRoutes = rolesById.get('test-engineer')?.handoff?.conditionalRoutes ?? [];
  const expectedTestEngineerRoutes = new Map([
    ['UI impact is confirmed', 'ui-reviewer'],
    ['UI impact is not confirmed', 'parent-final-verification'],
  ]);
  if (
    testEngineerRoutes.length !== expectedTestEngineerRoutes.size ||
    testEngineerRoutes.some((route) => expectedTestEngineerRoutes.get(route.condition) !== route.target)
  ) {
    errors.push('test-engineer PASS routing must exhaustively choose UI review or parent final verification');
  }

  errors.push(...findCycles(rolesById));
  return errors;
}
