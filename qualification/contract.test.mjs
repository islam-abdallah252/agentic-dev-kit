import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CASE_IDS, preflight, validateResult } from './contract.mjs';

function scenario(platform = 'linux', filesystem = 'ext4') {
  const makeVolume = label => ({
    volumeId: 'volume-' + label,
    filesystem,
    mountId: 'mount-' + label,
    mountScope: 'guest-local',
    resourceId: 'resource-' + label,
  });
  const manifest = {
    schemaVersion: 1,
    attemptId: 'attempt-001',
    sourceRevision: 'a'.repeat(40),
    provider: 'github-actions',
    runnerClass: 'hosted-fresh-vm',
    runtime: {
      platform, osBuildOrKernel: 'test-build', architecture: 'x64',
      nodeVersion: '20.19.3', libuvVersion: '1.46.0',
    },
    targetFilesystem: filesystem,
    volumes: { A: makeVolume('A'), B: makeVolume('B') },
    ownership: { ownerId: 'job-1', cleanupOwner: 'runner', teardownAuthorityId: 'controller-1' },
    probePermissions: { unprivileged: true, controlFilesInaccessible: true, noVolumeManagement: true },
  };
  const observed = structuredClone(manifest);
  observed.freshIsolatedVm = true;
  observed.ownership.disposable = true;
  for (const volume of Object.values(observed.volumes)) {
    volume.ownerId = 'job-1';
    volume.boundary = {
      insideOwnedStorage: true, outsideDeveloperPaths: true, unshared: true,
      unsynchronized: true, linkFreeBoundary: true, noUnexpectedMountCrossing: true,
    };
  }
  return { manifest, observed };
}

for (const [platform, filesystem] of [
  ['linux', 'ext4'], ['linux', 'xfs'], ['darwin', 'apfs'], ['win32', 'ntfs'],
]) {
  test('verifies an independently observed ' + filesystem + ' attempt', async () => {
    const { manifest, observed } = scenario(platform, filesystem);
    const evidence = await preflight(manifest, () => observed);
    assert.equal(evidence.status, 'PASS');
    assert.deepEqual(evidence.fixtures.B.observed, manifest.volumes.B);
    assert.ok(Object.isFrozen(evidence.fixtures.B.observed));
  });
}

for (const [name, change, reason] of [
  ['missing volume identity', ({ manifest }) => delete manifest.volumes.A.volumeId, 'invalid-manifest'],
  ['duplicate volume identity', ({ manifest, observed }) => {
    manifest.volumes.B.volumeId = manifest.volumes.A.volumeId;
    observed.volumes.B.volumeId = observed.volumes.A.volumeId;
  }, 'fixture-volumes-not-distinct'],
  ['unknown filesystem', ({ manifest }) => { manifest.targetFilesystem = 'overlay'; }, 'invalid-manifest'],
  ['unexpected filesystem', ({ observed }) => { observed.volumes.A.filesystem = 'xfs'; }, 'volume-evidence-mismatch'],
  ['missing teardown authority', ({ observed }) => delete observed.ownership.teardownAuthorityId, 'ownership-or-teardown-unverified'],
  ['missing disposable ownership', ({ observed }) => delete observed.ownership.disposable, 'ownership-or-teardown-unverified'],
  ['shared mount', ({ observed }) => { observed.volumes.A.boundary.unshared = false; }, 'fixture-boundary-unverified'],
  ['path boundary ambiguity', ({ observed }) => delete observed.volumes.B.boundary.linkFreeBoundary, 'fixture-boundary-unverified'],
  ['invalid schema version', ({ manifest }) => { manifest.schemaVersion = 2; }, 'invalid-manifest'],
  ['missing runtime metadata', ({ manifest }) => delete manifest.runtime.libuvVersion, 'invalid-manifest'],
  ['unknown runner class', ({ manifest }) => { manifest.runnerClass = 'self-hosted'; }, 'invalid-manifest'],
  ['unrestricted process', ({ observed }) => { observed.probePermissions.noVolumeManagement = false; }, 'permissions-unverified'],
]) {
  test('blocks ' + name, async () => {
    const input = scenario();
    change(input);
    const evidence = await preflight(input.manifest, () => input.observed);
    assert.equal(evidence.status, 'BLOCKED');
    assert.equal(evidence.reason, reason);
  });
}

test('blocks unavailable and failed verifiers', async () => {
  const { manifest } = scenario();
  assert.equal((await preflight(manifest)).reason, 'verifier-unavailable');
  assert.equal((await preflight(manifest, () => { throw new Error('private path'); })).reason, 'evidence-unavailable');
});

test('validates result states and rejects incomplete passing evidence', async () => {
  const { manifest, observed } = scenario();
  const evidence = await preflight(manifest, () => observed);
  const cases = CASE_IDS.map(id => ({
    id, status: 'PASS', fixtures: ['A', 'B'],
    operations: [{ name: 'example', expected: 'success', observed: 'success' }],
  }));
  const result = {
    schemaVersion: 1, status: 'PASS', preflight: evidence, cases,
    child: { status: 'EXITED', code: 0 },
    teardown: { status: 'DISPOSED' }, artifacts: ['artifact-1'],
  };
  assert.equal(validateResult(result, evidence), true);
  for (const change of [
    { schemaVersion: 2 },
    { cases: cases.slice(1) },
    { cases: [...cases.slice(1), cases[1]] },
    { cases: [{ ...cases[0], operations: [] }, ...cases.slice(1)] },
    { child: { status: 'TERMINATED', reason: 'timeout' } },
    { teardown: { status: 'UNKNOWN' } },
    { artifacts: [] },
  ]) assert.equal(validateResult({ ...result, ...change }, evidence), false);

  const copied = structuredClone(evidence);
  assert.equal(validateResult({ ...result, preflight: copied }, copied), false);
  assert.equal(validateResult({
    ...result, status: 'FAIL', cases: [{ ...cases[0], status: 'FAIL' }],
  }, evidence), true);
  assert.equal(validateResult({
    ...result, status: 'INCOMPLETE', reason: 'timeout', cases: [], artifacts: [],
    child: { status: 'TERMINATED', reason: 'timeout' }, teardown: { status: 'PENDING' },
  }, evidence), true);

  const blocked = await preflight(manifest);
  assert.equal(validateResult({
    ...result, status: 'BLOCKED', reason: blocked.reason, preflight: blocked, cases: [],
    child: { status: 'NOT_STARTED' }, teardown: { status: 'NOT_REQUIRED' }, artifacts: [],
  }, blocked), true);
});
