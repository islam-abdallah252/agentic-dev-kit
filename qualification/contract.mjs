export const SCHEMA_VERSION = 1;
export const CASE_IDS = Object.freeze([
  'hard-link', 'exclusive-publication', 'occupied-destination',
  'device-boundary', 'rename', 'open-handle', 'concurrent-recreation',
  'interrupted-execution',
]);

const filesystems = new Map([
  ['darwin', ['apfs']],
  ['linux', ['ext4', 'xfs']],
  ['win32', ['ntfs']],
]);
const runtimeFields = ['osBuildOrKernel', 'architecture', 'nodeVersion', 'libuvVersion'];
const volumeFields = ['volumeId', 'filesystem', 'mountId', 'mountScope', 'resourceId'];
const rootFields = [
  'insideOwnedStorage', 'outsideDeveloperPaths', 'unshared', 'unsynchronized',
  'linkFreeBoundary', 'noUnexpectedMountCrossing',
];
const permissionFields = ['unprivileged', 'controlFilesInaccessible', 'noVolumeManagement'];
const labels = ['A', 'B'];
const verifiedAttempts = new WeakSet();

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const token = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(value);
const hasText = (value, fields) => record(value) && fields.every(field => nonempty(value[field]));
const confirmed = (value, fields) => record(value) && fields.every(field => value[field] === true);

function validOwnership(ownership) {
  return record(ownership) && token(ownership.ownerId) &&
    ownership.cleanupOwner === 'runner' && token(ownership.teardownAuthorityId);
}

function validManifest(manifest) {
  if (!record(manifest) || manifest.schemaVersion !== SCHEMA_VERSION ||
      !token(manifest.attemptId) || typeof manifest.sourceRevision !== 'string' ||
      !/^[a-f0-9]{40}$/i.test(manifest.sourceRevision) ||
      manifest.provider !== 'github-actions' || manifest.runnerClass !== 'hosted-fresh-vm' ||
      !hasText(manifest.runtime, runtimeFields) ||
      !filesystems.get(manifest.runtime.platform)?.includes(manifest.targetFilesystem) ||
      !record(manifest.volumes) || !validOwnership(manifest.ownership) ||
      !confirmed(manifest.probePermissions, permissionFields)) return false;

  return labels.every(label => {
    const volume = manifest.volumes[label];
    return record(volume) && volumeFields.every(field => token(volume[field])) &&
      volume.filesystem === manifest.targetFilesystem && volume.mountScope === 'guest-local';
  });
}

function blocked(reason) {
  return Object.freeze({ schemaVersion: SCHEMA_VERSION, status: 'BLOCKED', reason });
}

// The verifier belongs to the runner. It independently observes the current job
// and its fixed fixture labels using read-only metadata. Manifest data is never
// passed to the verifier as a source of filesystem or ownership facts.
export async function preflight(manifest, observe) {
  let attempt;
  try {
    attempt = structuredClone(manifest);
  } catch {
    return blocked('invalid-manifest');
  }
  if (!validManifest(attempt)) return blocked('invalid-manifest');
  if (typeof observe !== 'function') return blocked('verifier-unavailable');

  let observed;
  try {
    observed = structuredClone(await observe());
  } catch {
    return blocked('evidence-unavailable');
  }

  if (!record(observed) || observed.freshIsolatedVm !== true ||
      !['attemptId', 'sourceRevision', 'provider', 'runnerClass'].every(field => observed[field] === attempt[field]) ||
      !record(observed.runtime) ||
      !['platform', ...runtimeFields].every(field => observed.runtime[field] === attempt.runtime[field])) {
    return blocked('runner-or-runtime-unverified');
  }

  if (!validOwnership(observed.ownership) || observed.ownership.disposable !== true ||
      !['ownerId', 'cleanupOwner', 'teardownAuthorityId'].every(field =>
        observed.ownership[field] === attempt.ownership[field])) return blocked('ownership-or-teardown-unverified');

  if (!confirmed(observed.probePermissions, permissionFields)) return blocked('permissions-unverified');

  for (const label of labels) {
    const volume = observed.volumes?.[label];
    if (!record(volume) || volume.ownerId !== observed.ownership.ownerId ||
        !confirmed(volume.boundary, rootFields)) return blocked('fixture-boundary-unverified');
    if (!volumeFields.every(field => volume[field] === attempt.volumes[label][field])) {
      return blocked('volume-evidence-mismatch');
    }
  }

  const { A, B } = observed.volumes;
  if (['volumeId', 'mountId', 'resourceId'].some(field => A[field] === B[field])) {
    return blocked('fixture-volumes-not-distinct');
  }

  const fixtures = Object.freeze(Object.fromEntries(labels.map(label => {
    const select = volume => Object.freeze(Object.fromEntries(volumeFields.map(field => [field, volume[field]])));
    return [label, Object.freeze({
      expected: select(attempt.volumes[label]),
      observed: select(observed.volumes[label]),
      boundary: Object.freeze(Object.fromEntries(rootFields.map(field => [field, true]))),
    })];
  })));
  const evidence = Object.freeze({
    schemaVersion: SCHEMA_VERSION,
    status: 'PASS',
    attemptId: attempt.attemptId,
    sourceRevision: attempt.sourceRevision,
    provider: attempt.provider,
    runnerClass: attempt.runnerClass,
    freshIsolatedVm: true,
    runtime: Object.freeze(Object.fromEntries(['platform', ...runtimeFields].map(field =>
      [field, observed.runtime[field]]))),
    targetFilesystem: attempt.targetFilesystem,
    fixtures,
    ownership: Object.freeze({
      disposable: true,
      ownerId: observed.ownership.ownerId,
      cleanupOwner: observed.ownership.cleanupOwner,
      teardownAuthorityId: observed.ownership.teardownAuthorityId,
    }),
    probePermissions: Object.freeze(Object.fromEntries(permissionFields.map(field => [field, true]))),
  });
  verifiedAttempts.add(evidence);
  return evidence;
}

function validCase(entry) {
  return record(entry) && CASE_IDS.includes(entry.id) &&
    Array.isArray(entry.fixtures) && entry.fixtures.length > 0 &&
    entry.fixtures.every(label => labels.includes(label)) &&
    ['PASS', 'FAIL', 'INCOMPLETE'].includes(entry.status) &&
    Array.isArray(entry.operations) && (entry.status === 'INCOMPLETE' || entry.operations.length > 0) &&
    Array.from(entry.operations).every(operation => record(operation) &&
      token(operation.name) && token(operation.expected) && token(operation.observed) &&
      (entry.status !== 'PASS' || operation.expected === operation.observed));
}

function validChild(child) {
  if (!record(child)) return false;
  if (child.status === 'EXITED') return Number.isSafeInteger(child.code) && child.code >= 0;
  if (child.status === 'TERMINATED') return token(child.reason);
  return ['NOT_STARTED', 'UNKNOWN'].includes(child.status);
}

function validTeardown(teardown) {
  if (!record(teardown)) return false;
  if (teardown.status === 'RETAINED') {
    return token(teardown.ownerId) && Array.isArray(teardown.resourceIds) &&
      teardown.resourceIds.length > 0 && Array.from(teardown.resourceIds).every(token);
  }
  return ['DISPOSED', 'PENDING', 'UNKNOWN', 'NOT_REQUIRED'].includes(teardown.status);
}

// Validate a result against the original in-process preflight decision. A JSON
// report is evidence for inspection, not a transferable approval to execute.
export function validateResult(result, evidence) {
  if (!record(result) || result.schemaVersion !== SCHEMA_VERSION ||
      !['PASS', 'FAIL', 'BLOCKED', 'INCOMPLETE'].includes(result.status) ||
      !record(evidence) || result.preflight !== evidence ||
      !Array.isArray(result.cases) || !Array.from(result.cases).every(validCase) ||
      new Set(result.cases.map(entry => entry.id)).size !== result.cases.length ||
      !validChild(result.child) || !validTeardown(result.teardown) ||
      !Array.isArray(result.artifacts) || !Array.from(result.artifacts).every(token)) return false;

  if (result.status === 'BLOCKED') {
    return ['BLOCKED', 'PASS'].includes(evidence.status) && token(result.reason) &&
      (evidence.status !== 'BLOCKED' ||
        (result.cases.length === 0 && result.child.status === 'NOT_STARTED'));
  }

  if (!verifiedAttempts.has(evidence)) return false;
  if (result.status === 'INCOMPLETE') return token(result.reason);
  if (result.status === 'FAIL') return result.cases.some(entry => entry.status === 'FAIL');

  return result.cases.length === CASE_IDS.length &&
    result.cases.every(entry => entry.status === 'PASS') &&
    result.child.status === 'EXITED' && result.child.code === 0 &&
    result.teardown.status === 'DISPOSED' && result.artifacts.length > 0;
}
