import { preflight, SCHEMA_VERSION } from './contract.mjs';

const labels = ['A', 'B'];
const identityFields = ['attemptId', 'instanceId', 'sourceRevision', 'provider', 'runnerClass', 'ownerId'];
const runtimeFields = ['platform', 'osBuildOrKernel', 'architecture', 'nodeVersion', 'libuvVersion'];
const volumeFields = ['volumeId', 'filesystem', 'mountId', 'resourceId'];

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const token = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(value);
const hasFields = (value, fields, valid) => record(value) && fields.every(field => valid(value[field]));
const sameFields = (left, right, fields) => fields.every(field => left[field] === right[field]);
const fixturePair = value => record(value) && Object.keys(value).length === labels.length &&
  labels.every(label => Object.hasOwn(value, label));
const select = (value, fields) => Object.fromEntries(fields.map(field => [field, value[field]]));
const blocked = reason => Object.freeze({ schemaVersion: SCHEMA_VERSION, status: 'BLOCKED', reason });

function sameIds(actual, expected) {
  return Array.isArray(actual) && actual.length === expected.length &&
    expected.every(id => actual.includes(id));
}

function hasDuplicateKeys(json) {
  // JSON.parse has already checked the grammar. A colon identifies member
  // names, and braces outside strings delimit each set of names.
  const objects = [];
  for (const [part, name, colon] of json.matchAll(/("(?:[^"\\]|\\[\s\S])*")(?:\s*(:))?|[{}]/g)) {
    if (part === '{') objects.push(new Set());
    else if (part === '}') objects.pop();
    else if (colon) {
      const keys = objects[objects.length - 1];
      const key = JSON.parse(name);
      if (keys.has(key)) return true;
      keys.add(key);
    }
  }
  return false;
}

function verifyVolume(binding, volume, runner) {
  if (!hasFields(binding, ['rootId', ...volumeFields], token) || !record(volume) ||
      !hasFields(volume.mount, ['volumeId', 'mountId', 'filesystem'], token) ||
      !hasFields(volume.allocation, ['resourceId', 'volumeId', 'attemptId', 'instanceId', 'ownerId'], token) ||
      !hasFields(volume.root, ['rootId', 'volumeId', 'mountId', 'filesystem'], token)) {
    return 'volume-evidence-unavailable';
  }
  const { allocation, root, mount } = volume;
  if (!sameFields(allocation, runner, ['attemptId', 'instanceId', 'ownerId']) ||
      !sameFields(allocation, binding, ['resourceId', 'volumeId']) ||
      allocation.lifetime !== 'attempt' || allocation.backing !== 'guest-local' ||
      allocation.sharing !== 'private' || allocation.synchronization !== 'none' ||
      mount.kind !== 'direct' || mount.origin !== 'guest-local') {
    return 'volume-ownership-unverified';
  }
  if (!sameFields(mount, binding, ['volumeId', 'mountId', 'filesystem']) ||
      !sameFields(root, mount, ['volumeId', 'mountId', 'filesystem']) ||
      root.rootId !== binding.rootId) {
    return 'filesystem-identity-mismatch';
  }
  if (root.location !== 'fixture-allocation' || root.developerPathMatches !== 0 ||
      root.mountCrossings !== 0 || root.links !== 0 || root.reparsePoints !== 0) {
    return 'fixture-boundary-unverified';
  }
  return undefined;
}

/**
 * Verify inert metadata from two supervisor-controlled inputs. The caller must
 * authenticate their provenance outside this module and keep both inputs out of
 * probe/user control. The manifest alone is an untrusted JSON string.
 */
export async function verifyRunner(manifestJson, currentAttempt, observations) {
  if (typeof manifestJson !== 'string') return blocked('invalid-manifest');

  let manifest;
  try {
    manifest = JSON.parse(manifestJson);
    if (hasDuplicateKeys(manifestJson)) return blocked('invalid-manifest');
  } catch {
    return blocked('invalid-manifest');
  }

  let current;
  let observed;
  try {
    current = structuredClone(currentAttempt);
    observed = structuredClone(observations);
  } catch {
    return blocked('evidence-unavailable');
  }

  if (!record(current) || !record(observed) || current.schemaVersion !== SCHEMA_VERSION ||
      observed.schemaVersion !== SCHEMA_VERSION ||
      !hasFields(current.runner, identityFields, token) ||
      !hasFields(observed.runner, identityFields, token) ||
      !hasFields(current.runner.runtime, runtimeFields, nonempty) ||
      !hasFields(observed.runner.runtime, runtimeFields, nonempty)) {
    return blocked('runner-evidence-unavailable');
  }

  const { runner, volumes, probe, teardown, capturedAtMs } = observed;
  if (runner.provider !== 'github-actions' || runner.runnerClass !== 'hosted-fresh-vm' ||
      runner.isolation !== 'dedicated-guest' || runner.lifecycle !== 'fresh-per-attempt' ||
      !sameFields(runner, current.runner, identityFields) ||
      !sameFields(runner.runtime, current.runner.runtime, runtimeFields)) {
    return blocked('runner-or-runtime-unverified');
  }

  if (![current.notBeforeMs, current.nowMs, capturedAtMs].every(
    time => Number.isSafeInteger(time) && time >= 0,
  ) || capturedAtMs < current.notBeforeMs || capturedAtMs > current.nowMs) {
    return blocked('evidence-outside-current-window');
  }

  if (!fixturePair(current.fixtures) || !fixturePair(volumes)) {
    return blocked('fixture-evidence-unavailable');
  }
  for (const label of labels) {
    const reason = verifyVolume(current.fixtures[label], volumes[label], runner);
    if (reason) return blocked(reason);
  }

  const { A, B } = current.fixtures;
  if (['rootId', 'volumeId', 'mountId', 'resourceId'].some(field => A[field] === B[field])) {
    return blocked('fixture-volumes-not-distinct');
  }

  if (!token(current.probeId) || !record(probe) || probe.principalId !== current.probeId ||
      probe.principalId === runner.ownerId || probe.privilege !== 'unprivileged' ||
      probe.controlAccess !== 'denied' || probe.volumeManagement !== 'denied' ||
      probe.developerPathAccess !== 'denied' || probe.unrelatedResourceAccess !== 'denied' ||
      !sameIds(probe.fixtureRootIds, [A.rootId, B.rootId])) {
    return blocked('permissions-unverified');
  }

  if (!token(current.teardownAuthorityId) || !record(teardown) ||
      teardown.authorityId !== current.teardownAuthorityId || teardown.authorityId === probe.principalId ||
      !sameFields(teardown, runner, ['attemptId', 'instanceId', 'ownerId']) ||
      teardown.actor !== 'runner-supervisor' || teardown.mechanism !== 'provider-vm-disposal' ||
      teardown.trigger !== 'attempt-end-including-interruption' ||
      !sameIds(teardown.resourceIds, [A.resourceId, B.resourceId])) {
    return blocked('ownership-or-teardown-unverified');
  }

  return preflight(manifest, () => ({
    ...select(runner, ['attemptId', 'sourceRevision', 'provider', 'runnerClass']),
    runtime: select(runner.runtime, runtimeFields),
    freshIsolatedVm: true,
    ownership: {
      disposable: true, ownerId: runner.ownerId, cleanupOwner: 'runner',
      teardownAuthorityId: teardown.authorityId,
    },
    probePermissions: { unprivileged: true, controlFilesInaccessible: true, noVolumeManagement: true },
    volumes: Object.fromEntries(labels.map(label => {
      const { allocation, mount } = volumes[label];
      return [label, {
        ...select(mount, ['volumeId', 'mountId', 'filesystem']),
        resourceId: allocation.resourceId,
        mountScope: mount.origin,
        ownerId: allocation.ownerId,
        boundary: {
          insideOwnedStorage: true, outsideDeveloperPaths: true, unshared: true,
          unsynchronized: true, linkFreeBoundary: true, noUnexpectedMountCrossing: true,
        },
      }];
    })),
  }));
}
