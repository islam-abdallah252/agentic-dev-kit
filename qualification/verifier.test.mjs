import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { validateResult } from './contract.mjs';

function scenario(platform = 'linux', filesystem = 'ext4') {
  const runner = {
    attemptId: 'attempt-1', instanceId: 'vm-1', sourceRevision: 'a'.repeat(40),
    provider: 'github-actions', runnerClass: 'hosted-fresh-vm', ownerId: 'owner-1',
    runtime: {
      platform, osBuildOrKernel: 'test-build', architecture: 'x64',
      nodeVersion: '20.19.3', libuvVersion: '1.46.0',
    },
  };
  const fixtures = Object.fromEntries(['A', 'B'].map(label => [label, {
    rootId: 'root-' + label, volumeId: 'volume-' + label,
    mountId: 'mount-' + label, resourceId: 'resource-' + label, filesystem,
  }]));
  const current = {
    schemaVersion: 1, runner, fixtures, notBeforeMs: 100, nowMs: 200,
    probeId: 'probe-1', teardownAuthorityId: 'supervisor-1',
  };
  const observed = {
    schemaVersion: 1, capturedAtMs: 150,
    runner: { ...structuredClone(runner), isolation: 'dedicated-guest', lifecycle: 'fresh-per-attempt' },
    volumes: Object.fromEntries(Object.entries(fixtures).map(([label, binding]) => {
      const { rootId, volumeId, mountId, resourceId } = binding;
      return [label, {
        allocation: {
          resourceId, volumeId, attemptId: runner.attemptId, instanceId: runner.instanceId,
          ownerId: runner.ownerId, lifetime: 'attempt', backing: 'guest-local',
          sharing: 'private', synchronization: 'none',
        },
        mount: { volumeId, mountId, filesystem, kind: 'direct', origin: 'guest-local' },
        root: {
          rootId, volumeId, mountId, filesystem, location: 'fixture-allocation', developerPathMatches: 0,
          mountCrossings: 0, links: 0, reparsePoints: 0,
        },
      }];
    })),
    probe: {
      principalId: 'probe-1', privilege: 'unprivileged', controlAccess: 'denied',
      volumeManagement: 'denied', developerPathAccess: 'denied', unrelatedResourceAccess: 'denied',
      fixtureRootIds: ['root-A', 'root-B'],
    },
    teardown: {
      authorityId: 'supervisor-1', actor: 'runner-supervisor', mechanism: 'provider-vm-disposal',
      trigger: 'attempt-end-including-interruption', instanceId: 'vm-1', attemptId: 'attempt-1',
      ownerId: 'owner-1', resourceIds: ['resource-A', 'resource-B'],
    },
  };
  const manifest = {
    schemaVersion: 1, attemptId: runner.attemptId, sourceRevision: runner.sourceRevision,
    provider: runner.provider, runnerClass: runner.runnerClass, runtime: structuredClone(runner.runtime),
    targetFilesystem: filesystem,
    volumes: Object.fromEntries(Object.entries(fixtures).map(([label, { rootId, ...binding }]) =>
      [label, { ...binding, mountScope: 'guest-local' }])),
    ownership: { ownerId: runner.ownerId, cleanupOwner: 'runner', teardownAuthorityId: 'supervisor-1' },
    probePermissions: { unprivileged: true, controlFilesInaccessible: true, noVolumeManagement: true },
  };
  return { manifest, current, observed };
}

await test('import and positive and negative evaluation perform no mutation, probe or process operations', async () => {
  const calls = [];
  const restore = [];
  function guard(target, namespace, names) {
    for (const name of names) {
      if (typeof target[name] !== 'function') continue;
      const original = target[name];
      restore.push(() => { target[name] = original; });
      target[name] = () => {
        calls.push(namespace + '.' + name);
        throw new Error('prohibited operation');
      };
    }
  }

  const fsOperations = [
    'appendFile', 'chmod', 'chown', 'copyFile', 'cp', 'fchmod', 'fchown', 'fdatasync', 'fsync',
    'ftruncate', 'futimes', 'lchmod', 'lchown', 'link', 'lutimes', 'mkdir', 'mkdtemp', 'open',
    'rename', 'rm', 'rmdir', 'symlink', 'truncate', 'unlink', 'utimes', 'write', 'writeFile', 'writev',
  ];
  const inspection = [
    'access', 'exists', 'fstat', 'lstat', 'opendir', 'read', 'readdir', 'readFile', 'readlink', 'realpath',
    'readv', 'stat', 'statfs', 'watch', 'watchFile',
  ];
  const variants = names => names.flatMap(name => [name, name + 'Sync']);

  try {
    guard(fs, 'fs', [...variants(fsOperations), 'createWriteStream']);
    guard(fs.promises, 'fs.promises', fsOperations);
    guard(childProcess, 'child_process', ['exec', 'execFile', 'execFileSync', 'execSync', 'fork', 'spawn', 'spawnSync']);
    guard(childProcess.ChildProcess.prototype, 'ChildProcess', ['spawn']);
    syncBuiltinESMExports();
    const { verifyRunner } = await import('./verifier.mjs');

    // The module loader reads source on import. Evaluation needs no reads.
    guard(fs, 'fs', [...variants(inspection), 'createReadStream']);
    guard(fs.promises, 'fs.promises', inspection);
    syncBuiltinESMExports();
    const { manifest, current, observed } = scenario();
    const json = JSON.stringify(manifest);
    assert.equal((await verifyRunner(json, current, observed)).status, 'PASS');
    observed.probe.controlAccess = 'allowed';
    assert.equal((await verifyRunner(json, current, observed)).status, 'BLOCKED');
    assert.deepEqual(calls, []);
  } finally {
    for (const undo of restore.reverse()) undo();
    syncBuiltinESMExports();
  }
});

async function verify({ manifest, current, observed }) {
  const { verifyRunner } = await import('./verifier.mjs');
  return verifyRunner(JSON.stringify(manifest), current, observed);
}

for (const [platform, filesystem] of [
  ['linux', 'ext4'], ['linux', 'xfs'], ['darwin', 'apfs'], ['win32', 'ntfs'],
]) {
  test('returns contract-branded PASS for synthetic ' + filesystem + ' metadata', async () => {
    const input = scenario(platform, filesystem);
    const evidence = await verify(input);
    assert.equal(evidence.status, 'PASS');
    assert.deepEqual(evidence.fixtures.B.observed, input.manifest.volumes.B);
    assert.ok(Object.isFrozen(evidence.fixtures.B.observed));
    assert.equal(validateResult({
      schemaVersion: 1, status: 'INCOMPLETE', reason: 'synthetic', preflight: evidence,
      cases: [], child: { status: 'NOT_STARTED' }, teardown: { status: 'NOT_REQUIRED' }, artifacts: [],
    }, evidence), true);
  });
}

for (const [name, change, reason] of [
  ['unknown observed provider', x => { x.observed.runner.provider = 'unknown'; }, 'runner-or-runtime-unverified'],
  ['unknown declared provider', x => { x.manifest.provider = 'unknown'; }, 'invalid-manifest'],
  ['unsupported runner class', x => { x.observed.runner.runnerClass = 'self-hosted'; }, 'runner-or-runtime-unverified'],
  ['missing independent observations', x => { x.observed = undefined; }, 'runner-evidence-unavailable'],
  ['self-declared trust with conflicting runtime', x => {
    x.manifest.trusted = true;
    x.observed.runner.runtime.architecture = 'arm64';
  }, 'runner-or-runtime-unverified'],
  ['self-declared trust without independent evidence', x => {
    x.manifest.trusted = true;
    x.observed = { trusted: true, owned: true, isolated: true };
  }, 'runner-evidence-unavailable'],
  ['ownership boolean in place of allocation', x => {
    x.observed.volumes.A.allocation = { owned: true };
  }, 'volume-evidence-unavailable'],
  ['allocation owner mismatch', x => { x.observed.volumes.A.allocation.ownerId = 'other'; }, 'volume-ownership-unverified'],
  ['shared storage', x => { x.observed.volumes.A.allocation.sharing = 'shared'; }, 'volume-ownership-unverified'],
  ['synchronized storage', x => { x.observed.volumes.A.allocation.synchronization = 'sync'; }, 'volume-ownership-unverified'],
  ['externally managed storage', x => { x.observed.volumes.A.allocation.backing = 'external'; }, 'volume-ownership-unverified'],
  ['persistent volume', x => { x.observed.volumes.A.allocation.lifetime = 'persistent'; }, 'volume-ownership-unverified'],
  ['bind mount', x => { x.observed.volumes.A.mount.kind = 'bind'; }, 'volume-ownership-unverified'],
  ['developer-host path', x => { x.observed.volumes.A.root.developerPathMatches = 1; }, 'fixture-boundary-unverified'],
  ['unexpected mount crossing', x => { x.observed.volumes.A.root.mountCrossings = 1; }, 'fixture-boundary-unverified'],
  ['symbolic link', x => { x.observed.volumes.A.root.links = 1; }, 'fixture-boundary-unverified'],
  ['reparse point', x => { x.observed.volumes.A.root.reparsePoints = 1; }, 'fixture-boundary-unverified'],
  ['unknown filesystem', x => {
    x.manifest.targetFilesystem = 'unknown';
    for (const label of ['A', 'B']) {
      x.manifest.volumes[label].filesystem = 'unknown';
      x.current.fixtures[label].filesystem = 'unknown';
      x.observed.volumes[label].root.filesystem = 'unknown';
      x.observed.volumes[label].mount.filesystem = 'unknown';
    }
  }, 'invalid-manifest'],
  ['filesystem identity mismatch', x => { x.observed.volumes.A.root.filesystem = 'xfs'; }, 'filesystem-identity-mismatch'],
  ['fixture root does not resolve to the approved mount', x => {
    x.observed.volumes.A.root.mountId = 'other';
  }, 'filesystem-identity-mismatch'],
  ['incomplete boundary scan', x => { delete x.observed.volumes.B.root.reparsePoints; }, 'fixture-boundary-unverified'],
  ['insufficient restriction', x => { x.observed.probe.privilege = 'privileged'; }, 'permissions-unverified'],
  ['probe access to runner controls', x => { x.observed.probe.controlAccess = 'allowed'; }, 'permissions-unverified'],
  ['probe volume management', x => { x.observed.probe.volumeManagement = 'allowed'; }, 'permissions-unverified'],
  ['probe access to developer paths', x => { x.observed.probe.developerPathAccess = 'allowed'; }, 'permissions-unverified'],
  ['probe access to unrelated resources', x => { x.observed.probe.unrelatedResourceAccess = 'allowed'; }, 'permissions-unverified'],
  ['missing teardown', x => { delete x.observed.teardown; }, 'ownership-or-teardown-unverified'],
  ['probe is teardown authority', x => {
    x.observed.teardown.authorityId = x.observed.probe.principalId;
    x.current.teardownAuthorityId = x.observed.probe.principalId;
  }, 'ownership-or-teardown-unverified'],
  ['teardown depends on probe cleanup', x => { x.observed.teardown.trigger = 'probe-exit-command'; }, 'ownership-or-teardown-unverified'],
  ['teardown lacks fixture coverage', x => { x.observed.teardown.resourceIds = ['resource-A']; }, 'ownership-or-teardown-unverified'],
  ['stale observation', x => { x.observed.capturedAtMs = 99; }, 'evidence-outside-current-window'],
  ['future observation', x => { x.observed.capturedAtMs = 201; }, 'evidence-outside-current-window'],
  ['attempt mismatch', x => { x.observed.runner.attemptId = 'other'; }, 'runner-or-runtime-unverified'],
  ['attempt mismatch in declaration', x => { x.manifest.attemptId = 'other'; }, 'runner-or-runtime-unverified'],
  ['attempt mismatch in allocation', x => { x.observed.volumes.A.allocation.attemptId = 'other'; }, 'volume-ownership-unverified'],
  ['instance mismatch', x => { x.observed.runner.instanceId = 'other'; }, 'runner-or-runtime-unverified'],
  ['source revision mismatch', x => { x.observed.runner.sourceRevision = 'b'.repeat(40); }, 'runner-or-runtime-unverified'],
  ['declaration contradicts observed volume', x => { x.manifest.volumes.A.resourceId = 'other'; }, 'volume-evidence-mismatch'],
]) {
  test('blocks ' + name, async () => {
    const input = scenario();
    change(input);
    assert.deepEqual(await verify(input), { schemaVersion: 1, status: 'BLOCKED', reason });
  });
}

for (const field of ['rootId', 'volumeId', 'mountId', 'resourceId']) {
  test('blocks duplicate ' + field + ' despite consistent binding and observation', async () => {
    const input = scenario();
    const { current, observed } = input;
    current.fixtures.B[field] = current.fixtures.A[field];
    for (const record of Object.values(observed.volumes.B)) {
      if (Object.hasOwn(record, field)) record[field] = current.fixtures.B[field];
    }
    assert.equal((await verify(input)).reason, 'fixture-volumes-not-distinct');
  });
}

test('blocks missing and unknown fields required for proof', async () => {
  for (const field of ['runner', 'volumes', 'probe', 'teardown', 'capturedAtMs']) {
    const input = scenario();
    delete input.observed[field];
    assert.equal((await verify(input)).status, 'BLOCKED', field);
  }
});

test('rejects non-JSON manifest inputs without evaluating getters', async () => {
  const { verifyRunner } = await import('./verifier.mjs');
  const { current, observed } = scenario();
  let getterCalled = false;
  const manifest = { get trusted() { getterCalled = true; } };
  assert.equal((await verifyRunner(manifest, current, observed)).reason, 'invalid-manifest');
  assert.equal((await verifyRunner('{', current, observed)).reason, 'invalid-manifest');
  assert.equal(getterCalled, false);
});

test('blocks duplicate manifest declarations, including escaped nested keys', async () => {
  const { verifyRunner } = await import('./verifier.mjs');
  const { manifest, current, observed } = scenario();
  const json = JSON.stringify(manifest);
  const duplicateProvider = '{"provider":"unsupported",' + json.slice(1);
  const duplicateMount = json.replace('"mountId":"mount-A"', String.raw`"\u006dountId":"other","mountId":"mount-A"`);
  for (const input of [duplicateProvider, duplicateMount]) {
    assert.notEqual(input, json);
    assert.equal((await verifyRunner(input, current, observed)).reason, 'invalid-manifest');
  }
});
