/**
 * Consumer enablement / capability-level tests for Efficiency Initiative Phase 2.
 *
 * Qualifies profile schema, dependency closure, policy availability, and
 * installer opt-in defaults using the isolated fixture under
 * `.qa/efficiency-enablement/`.
 *
 * Label: CONFIGURATION AND POLICY TESTS — NOT LIVE CURSOR/CODEX RUNTIME QUALIFICATION
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { install } from './install/bootstrap.mjs';
import {
  ORCHESTRATION_CAPABILITY,
  evaluateWorkflow,
} from './lib/orchestration-engine.mjs';
import {
  HANDOFF_INTEGRITY_CAPABILITY,
  isHandoffIntegrityEnabled,
  requiredIntegrityDependenciesPresent,
} from './lib/handoff-integrity.mjs';
import {
  MODEL_ROUTING_CAPABILITY,
  isModelRoutingEnabled,
  mergeProjectOverrides,
  requiredModelRoutingDependenciesPresent,
  selectModelAndEffort,
  validateModelRoutingPolicy,
} from './lib/model-routing.mjs';
import {
  DYNAMIC_ESCALATION_CAPABILITY,
  isDynamicEscalationEnabled,
  requiredDynamicEscalationDependenciesPresent,
} from './lib/escalation-engine.mjs';
import {
  CONTEXT_OPTIMIZATION_CAPABILITY,
  assembleContextPackage,
  isContextOptimizationEnabled,
  requiredContextOptimizationDependenciesPresent,
  validateContextPolicy,
} from './lib/context-assembler.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtureRoot = path.join(root, '.qa', 'efficiency-enablement');
const profilesDir = path.join(fixtureRoot, 'profiles');

const BASE_THREE = Object.freeze(['handoff-v1', 'verification-gates-v1', 'agent-registry-v1']);
const EFFICIENCY_CAPS = Object.freeze([
  ...BASE_THREE,
  ORCHESTRATION_CAPABILITY,
  HANDOFF_INTEGRITY_CAPABILITY,
  MODEL_ROUTING_CAPABILITY,
  DYNAMIC_ESCALATION_CAPABILITY,
  CONTEXT_OPTIMIZATION_CAPABILITY,
]);
const OPT_IN_CAPS = Object.freeze([
  ORCHESTRATION_CAPABILITY,
  HANDOFF_INTEGRITY_CAPABILITY,
  MODEL_ROUTING_CAPABILITY,
  DYNAMIC_ESCALATION_CAPABILITY,
  CONTEXT_OPTIMIZATION_CAPABILITY,
]);

let failed = false;

function check(name, actual, expected) {
  const passed = Object.is(actual, expected) || JSON.stringify(actual) === JSON.stringify(expected);
  console.log('ENABLEMENT-TEST', name, passed ? 'PASS' : 'FAIL');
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

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

function clone(value) {
  return structuredClone(value);
}

function sameCapabilitySet(actual, expected) {
  return JSON.stringify([...(actual ?? [])].sort()) === JSON.stringify([...expected].sort());
}

function runValidate(targetRoot) {
  return spawnSync(process.execPath, [path.join(targetRoot, 'ai', 'validate.mjs')], {
    cwd: targetRoot,
    encoding: 'utf8',
  });
}

console.log('CONFIGURATION AND POLICY TESTS — NOT LIVE CURSOR/CODEX RUNTIME QUALIFICATION');

checkTrue('fixture-root-exists', fs.existsSync(fixtureRoot));
checkTrue('fixture-profile-exists', fs.existsSync(path.join(fixtureRoot, 'ai', 'project', 'profile.json')));
checkTrue(
  'fixture-overrides-exist',
  fs.existsSync(path.join(fixtureRoot, 'ai', 'project', 'model-routing.overrides.json'))
);
checkTrue('fixture-basic-profile-exists', fs.existsSync(path.join(profilesDir, 'basic.profile.json')));
checkTrue(
  'fixture-complete-profile-exists',
  fs.existsSync(path.join(profilesDir, 'complete-verification.profile.json'))
);
checkTrue(
  'fixture-efficiency-profile-exists',
  fs.existsSync(path.join(profilesDir, 'efficiency-enabled.profile.json'))
);

const fixtureProfile = readJson(path.join(fixtureRoot, 'ai', 'project', 'profile.json'));
const basicProfile = readJson(path.join(profilesDir, 'basic.profile.json'));
const completeProfile = readJson(path.join(profilesDir, 'complete-verification.profile.json'));
const efficiencyProfile = readJson(path.join(profilesDir, 'efficiency-enabled.profile.json'));
const fixtureOverrides = readJson(path.join(fixtureRoot, 'ai', 'project', 'model-routing.overrides.json'));
const coreVersion = fs.readFileSync(path.join(root, 'ai', 'CORE_VERSION'), 'utf8').trim();
const routingPolicy = readJson(path.join(root, 'ai', 'core', 'model-routing.json'));
const contextPolicy = readJson(path.join(root, 'ai', 'core', 'context-policy.json'));

check('fixture-core-version', fixtureProfile.coreVersion, coreVersion);
check('basic-core-version', basicProfile.coreVersion, coreVersion);
check('complete-core-version', completeProfile.coreVersion, coreVersion);
check('efficiency-core-version', efficiencyProfile.coreVersion, coreVersion);

checkTrue('basic-omits-workflow-capabilities', basicProfile.workflowCapabilities === undefined);
checkTrue(
  'complete-matches-installer-default-set',
  sameCapabilitySet(completeProfile.workflowCapabilities, BASE_THREE)
);
checkTrue(
  'efficiency-fixture-matches-recommended-set',
  sameCapabilitySet(fixtureProfile.workflowCapabilities, EFFICIENCY_CAPS)
);
checkTrue(
  'efficiency-profile-copy-matches-fixture',
  sameCapabilitySet(efficiencyProfile.workflowCapabilities, fixtureProfile.workflowCapabilities)
);

// Dependency helpers
checkFalse('basic-model-routing-disabled', isModelRoutingEnabled(basicProfile.workflowCapabilities ?? []));
checkFalse(
  'complete-model-routing-disabled',
  isModelRoutingEnabled(completeProfile.workflowCapabilities)
);
checkTrue('efficiency-model-routing-enabled', isModelRoutingEnabled(fixtureProfile.workflowCapabilities));
checkTrue(
  'efficiency-integrity-enabled',
  isHandoffIntegrityEnabled(fixtureProfile.workflowCapabilities)
);
checkTrue(
  'efficiency-escalation-enabled',
  isDynamicEscalationEnabled(fixtureProfile.workflowCapabilities)
);
checkTrue(
  'efficiency-context-enabled',
  isContextOptimizationEnabled(fixtureProfile.workflowCapabilities)
);

checkTrue(
  'efficiency-integrity-deps-closed',
  requiredIntegrityDependenciesPresent(fixtureProfile.workflowCapabilities)
);
checkTrue(
  'efficiency-model-routing-deps-closed',
  requiredModelRoutingDependenciesPresent(fixtureProfile.workflowCapabilities)
);
checkTrue(
  'efficiency-escalation-deps-closed',
  requiredDynamicEscalationDependenciesPresent(fixtureProfile.workflowCapabilities)
);
checkTrue(
  'efficiency-context-deps-closed',
  requiredContextOptimizationDependenciesPresent(fixtureProfile.workflowCapabilities)
);

checkFalse(
  'escalation-without-routing-deps-open',
  requiredDynamicEscalationDependenciesPresent([...BASE_THREE, DYNAMIC_ESCALATION_CAPABILITY])
);
checkFalse(
  'context-without-integrity-deps-open',
  requiredContextOptimizationDependenciesPresent([...BASE_THREE, CONTEXT_OPTIMIZATION_CAPABILITY])
);
checkFalse(
  'routing-without-base-deps-open',
  requiredModelRoutingDependenciesPresent([MODEL_ROUTING_CAPABILITY])
);

// Policy availability (files + validators)
check('model-routing-policy-valid', validateModelRoutingPolicy(routingPolicy).length, 0);
check('context-policy-valid', validateContextPolicy(contextPolicy).length, 0);
checkTrue(
  'model-routing-policy-file-present',
  fs.existsSync(path.join(root, 'ai', 'core', 'model-routing.json'))
);
checkTrue(
  'handoff-integrity-lib-present',
  fs.existsSync(path.join(root, 'ai', 'lib', 'handoff-integrity.mjs'))
);
checkTrue(
  'context-policy-file-present',
  fs.existsSync(path.join(root, 'ai', 'core', 'context-policy.json'))
);
checkTrue(
  'escalation-policy-file-present',
  fs.existsSync(path.join(root, 'ai', 'core', 'escalation-engine.json'))
);

const overrideMerge = mergeProjectOverrides(routingPolicy, fixtureOverrides);
check('fixture-overrides-merge-errors', overrideMerge.errors.length, 0);

const disabledRouting = selectModelAndEffort({
  policy: routingPolicy,
  agentId: 'implementer',
  capabilityEnabled: false,
  catalog: [{ id: 'gpt-6-sol', available: true, capabilities: ['reasoning', 'code-edit'] }],
});
check('disabled-routing-inherits', disabledRouting.status, 'INHERIT');

const disabledContext = assembleContextPackage({
  policy: contextPolicy,
  registry: { roles: [] },
  manifest: { agentId: 'implementer', requiredContext: [] },
  taskState: { taskId: 'enablement', workflowCapabilities: BASE_THREE },
  stageHandoffs: [],
  agentId: 'implementer',
  availableArtifacts: [],
  capabilityEnabled: false,
});
check('disabled-context-optimization', disabledContext.status, 'DISABLED');

const disabledOrchestration = evaluateWorkflow({ capabilityEnabled: false });
checkFalse('disabled-orchestration-capability', disabledOrchestration.capabilityEnabled);

const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'adk-efficiency-enablement-'));
try {
  const installed = path.join(parent, 'fresh-install');
  const installResult = install({ sourceRoot: root, targetRoot: installed });
  check('fresh-install-errors', installResult.errors.length, 0);
  check('fresh-install-conflicts', installResult.conflicts.length, 0);

  const installedProfilePath = path.join(installed, 'ai', 'project', 'profile.json');
  checkTrue('fresh-install-wrote-profile', fs.existsSync(installedProfilePath));
  const installedProfile = readJson(installedProfilePath);
  checkTrue(
    'fresh-install-default-capabilities',
    sameCapabilitySet(installedProfile.workflowCapabilities, BASE_THREE)
  );
  for (const capability of OPT_IN_CAPS) {
    checkFalse(
      `fresh-install-does-not-auto-enable-${capability}`,
      installedProfile.workflowCapabilities.includes(capability)
    );
  }

  checkTrue(
    'fresh-install-copies-consumer-enablement-guide',
    fs.existsSync(path.join(installed, 'ai', 'install', 'consumer-enablement.md'))
  );
  checkTrue(
    'fresh-install-copies-enablement-self-test',
    fs.existsSync(path.join(installed, 'ai', 'efficiency-enablement-self-test.mjs'))
  );

  // Preserve an existing customized profile across re-install without --update.
  const customized = clone(installedProfile);
  customized.project.name = 'consumer-owned-name';
  customized.branch.base = 'release';
  customized.workflowCapabilities = [...BASE_THREE];
  writeJson(installedProfilePath, customized);
  const reinstall = install({ sourceRoot: root, targetRoot: installed });
  check('reinstall-errors', reinstall.errors.length, 0);
  const afterReinstall = readJson(installedProfilePath);
  check('existing-consumer-profile-name-preserved', afterReinstall.project.name, 'consumer-owned-name');
  check('existing-consumer-profile-base-preserved', afterReinstall.branch.base, 'release');
  checkTrue(
    'existing-consumer-profile-capabilities-preserved',
    sameCapabilitySet(afterReinstall.workflowCapabilities, BASE_THREE)
  );
  check('reinstall-profile-action', reinstall.profileAction, 'left-existing');

  function overlayAndValidate(name, profile) {
    const target = path.join(parent, name);
    fs.cpSync(installed, target, { recursive: true });
    const profileForTarget = clone(profile);
    profileForTarget.coreVersion = coreVersion;
    writeJson(path.join(target, 'ai', 'project', 'profile.json'), profileForTarget);
    if (name === 'efficiency-enabled') {
      fs.copyFileSync(
        path.join(fixtureRoot, 'ai', 'project', 'model-routing.overrides.json'),
        path.join(target, 'ai', 'project', 'model-routing.overrides.json')
      );
    }
    const validation = runValidate(target);
    check(`${name}-profile-validates`, validation.status ?? 1, 0);
    return { target, validation };
  }

  overlayAndValidate('basic', basicProfile);
  overlayAndValidate('complete-verification', completeProfile);
  const efficiencyRun = overlayAndValidate('efficiency-enabled', efficiencyProfile);

  // Policy availability inside the efficiency consumer tree
  checkTrue(
    'efficiency-consumer-routing-policy-present',
    fs.existsSync(path.join(efficiencyRun.target, 'ai', 'core', 'model-routing.json'))
  );
  checkTrue(
    'efficiency-consumer-context-policy-present',
    fs.existsSync(path.join(efficiencyRun.target, 'ai', 'core', 'context-policy.json'))
  );
  checkTrue(
    'efficiency-consumer-integrity-lib-present',
    fs.existsSync(path.join(efficiencyRun.target, 'ai', 'lib', 'handoff-integrity.mjs'))
  );
  checkTrue(
    'efficiency-consumer-escalation-policy-present',
    fs.existsSync(path.join(efficiencyRun.target, 'ai', 'core', 'escalation-engine.json'))
  );
  checkTrue(
    'efficiency-consumer-overrides-present',
    fs.existsSync(path.join(efficiencyRun.target, 'ai', 'project', 'model-routing.overrides.json'))
  );

  // Missing dependency rejection
  const missingDep = path.join(parent, 'missing-dependency');
  fs.cpSync(installed, missingDep, { recursive: true });
  writeJson(path.join(missingDep, 'ai', 'project', 'profile.json'), {
    ...clone(completeProfile),
    coreVersion,
    workflowCapabilities: [ORCHESTRATION_CAPABILITY],
  });
  const missingDepValidation = runValidate(missingDep);
  checkTrue('missing-dependency-rejected', (missingDepValidation.status ?? 0) !== 0);
  checkTrue(
    'missing-dependency-mentions-requirement',
    `${missingDepValidation.stdout}\n${missingDepValidation.stderr}`.includes(
      `${ORCHESTRATION_CAPABILITY} requires`
    )
  );

  // Invalid capability rejection
  const invalidCap = path.join(parent, 'invalid-capability');
  fs.cpSync(installed, invalidCap, { recursive: true });
  writeJson(path.join(invalidCap, 'ai', 'project', 'profile.json'), {
    ...clone(completeProfile),
    coreVersion,
    workflowCapabilities: [...BASE_THREE, 'not-a-real-capability-v1'],
  });
  const invalidCapValidation = runValidate(invalidCap);
  checkTrue('invalid-capability-rejected', (invalidCapValidation.status ?? 0) !== 0);
  checkTrue(
    'invalid-capability-message',
    `${invalidCapValidation.stdout}\n${invalidCapValidation.stderr}`.includes(
      'unknown workflow capability'
    )
  );

  // Model-routing requires base deps; escalation requires routing
  const routingMissing = path.join(parent, 'routing-missing-deps');
  fs.cpSync(installed, routingMissing, { recursive: true });
  writeJson(path.join(routingMissing, 'ai', 'project', 'profile.json'), {
    ...clone(completeProfile),
    coreVersion,
    workflowCapabilities: [MODEL_ROUTING_CAPABILITY],
  });
  checkTrue('model-routing-missing-deps-rejected', (runValidate(routingMissing).status ?? 0) !== 0);

  const escalationMissingRouting = path.join(parent, 'escalation-missing-routing');
  fs.cpSync(installed, escalationMissingRouting, { recursive: true });
  writeJson(path.join(escalationMissingRouting, 'ai', 'project', 'profile.json'), {
    ...clone(completeProfile),
    coreVersion,
    workflowCapabilities: [...BASE_THREE, DYNAMIC_ESCALATION_CAPABILITY],
  });
  checkTrue(
    'dynamic-escalation-missing-routing-rejected',
    (runValidate(escalationMissingRouting).status ?? 0) !== 0
  );

  const contextMissingIntegrity = path.join(parent, 'context-missing-integrity');
  fs.cpSync(installed, contextMissingIntegrity, { recursive: true });
  writeJson(path.join(contextMissingIntegrity, 'ai', 'project', 'profile.json'), {
    ...clone(completeProfile),
    coreVersion,
    workflowCapabilities: [...BASE_THREE, CONTEXT_OPTIMIZATION_CAPABILITY],
  });
  checkTrue(
    'context-optimization-missing-integrity-rejected',
    (runValidate(contextMissingIntegrity).status ?? 0) !== 0
  );

  // Activation checks for individual efficiency capabilities with closed deps
  for (const [label, capabilities] of [
    ['orchestration-activation', [...BASE_THREE, ORCHESTRATION_CAPABILITY]],
    ['integrity-activation', [...BASE_THREE, HANDOFF_INTEGRITY_CAPABILITY]],
    ['model-routing-activation', [...BASE_THREE, MODEL_ROUTING_CAPABILITY]],
    [
      'dynamic-escalation-activation',
      [...BASE_THREE, MODEL_ROUTING_CAPABILITY, DYNAMIC_ESCALATION_CAPABILITY],
    ],
    [
      'context-optimization-activation',
      [...BASE_THREE, HANDOFF_INTEGRITY_CAPABILITY, CONTEXT_OPTIMIZATION_CAPABILITY],
    ],
  ]) {
    const target = path.join(parent, label);
    fs.cpSync(installed, target, { recursive: true });
    writeJson(path.join(target, 'ai', 'project', 'profile.json'), {
      ...clone(completeProfile),
      coreVersion,
      workflowCapabilities: capabilities,
    });
    check(`${label}-validates`, runValidate(target).status ?? 1, 0);
  }
} finally {
  fs.rmSync(parent, { recursive: true, force: true });
}

if (failed) {
  console.error('EFFICIENCY ENABLEMENT SELF-TEST FAILED');
  process.exit(1);
}

console.log('EFFICIENCY ENABLEMENT SELF-TEST OK');
