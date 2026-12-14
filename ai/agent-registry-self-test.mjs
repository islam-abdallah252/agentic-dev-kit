import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { validateAgentRegistry } from './lib/agent-registry.mjs';

const aiRoot = path.dirname(fileURLToPath(import.meta.url));
const registryPath = path.join(aiRoot, 'core', 'agent-registry.json');
const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
let failed = false;

function clone(value) {
  return structuredClone(value);
}

function check(name, candidate, expectedFragment = null) {
  const errors = validateAgentRegistry(candidate);
  const passed = expectedFragment === null ? errors.length === 0 : errors.some((error) => error.includes(expectedFragment));
  console.log('REGISTRY-TEST', name, passed ? 'PASS' : 'FAIL');
  if (!passed) {
    failed = true;
    console.log('  errors:', errors.join('; ') || 'none');
  }
}

check('valid-registry', registry);

const duplicate = clone(registry);
duplicate.roles.push(clone(duplicate.roles[0]));
check('duplicate-id', duplicate, 'duplicate role id');

const missingDependency = clone(registry);
missingDependency.roles.find((role) => role.id === 'implementer').dependencies[0].roleId = 'missing-role';
check('missing-dependency', missingDependency, 'unknown dependency');

const unknownOnPass = clone(registry);
unknownOnPass.roles.find((role) => role.id === 'implementer').handoff.onPass = 'missing-role';
check('unknown-on-pass-target', unknownOnPass, 'unknown handoff role');

const unknownOnFail = clone(registry);
unknownOnFail.roles.find((role) => role.id === 'code-reviewer').handoff.onFail = 'missing-role';
check('unknown-on-fail-target', unknownOnFail, 'unknown handoff role');

const unknownConditionalRoute = clone(registry);
unknownConditionalRoute.roles.find((role) => role.id === 'test-engineer').handoff.conditionalRoutes[0].target = 'missing-role';
check('unknown-conditional-route-target', unknownConditionalRoute, 'invalid conditional handoff route');

const unknownPredecessor = clone(registry);
unknownPredecessor.roles.find((role) => role.id === 'code-reviewer').allowedPredecessorStages[0] = 'missing-role';
check('unknown-allowed-predecessor', unknownPredecessor, 'unknown predecessor');

const circular = clone(registry);
circular.roles.find((role) => role.id === 'task-investigator').dependencies.push({
  roleId: 'parent-final-verification',
  condition: 'invalid test cycle',
});
check('circular-dependency', circular, 'circular dependency');

const invalidPolicy = clone(registry);
invalidPolicy.roles.find((role) => role.id === 'implementer').executionPolicy.type = 'sometimes';
check('invalid-execution-policy', invalidPolicy, 'executionPolicy is invalid');

const ambiguousPassRouting = clone(registry);
ambiguousPassRouting.roles.find((role) => role.id === 'test-engineer').handoff.onPass = 'parent-final-verification';
check('ambiguous-pass-routing', ambiguousPassRouting, 'conflict with an unconditional onPass target');

const incompletePassRouting = clone(registry);
incompletePassRouting.roles.find((role) => role.id === 'test-engineer').handoff.conditionalRoutes.pop();
check('incomplete-pass-routing', incompletePassRouting, 'incomplete or ambiguous');

const unconditionalUi = clone(registry);
unconditionalUi.roles.find((role) => role.id === 'ui-reviewer').executionPolicy.type = 'mandatory';
check('ui-reviewer-is-conditional', unconditionalUi, 'ui-reviewer must be conditional');

const customFinal = clone(registry);
customFinal.roles.find((role) => role.id === 'parent-final-verification').ownership = 'custom-agent';
check('final-verification-is-parent', customFinal, 'parent-final-verification must be a parent responsibility');

const missingRequiredInput = clone(registry);
missingRequiredInput.roles.find((role) => role.id === 'implementer').inputs.required = [];
check('required-inputs-defined', missingRequiredInput, 'inputs.required must not be empty');

const missingRequiredOutput = clone(registry);
missingRequiredOutput.roles.find((role) => role.id === 'implementer').outputs.required = [];
check('required-outputs-defined', missingRequiredOutput, 'outputs.required must not be empty');

const overstatedEnforcement = clone(registry);
overstatedEnforcement.permissionModel.enforcement = 'technically-enforced';
check('permission-enforcement-honesty', overstatedEnforcement, 'instructional-and-host-dependent');

if (failed) process.exit(1);
console.log('AGENT REGISTRY SELF-TEST OK');
