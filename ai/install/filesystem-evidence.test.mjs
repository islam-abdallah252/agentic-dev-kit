import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { captureFilesystemEvidence, formatEvidenceReport, STATUS } from './filesystem-evidence.mjs';

const target = path.resolve('synthetic-private-home', 'synthetic-private-user', 'synthetic-private-target');
const storage = path.join(target, '.adk-transactions');
const ai = path.join(target, 'ai');
const receiptParent = path.join(ai, 'install');
const observedDirectories = new Set([storage, ai, receiptParent]);
for (let current = target; ; current = path.dirname(current)) {
  observedDirectories.add(current);
  if (path.dirname(current) === current) break;
}

function metadata({ dev = 7n, ino = 2n, ctimeNs = 50n, symlink = false } = {}) {
  return { dev, ino, ctimeNs, isSymbolicLink: () => symlink, isDirectory: () => !symlink };
}

function metadataError(code) {
  return Object.assign(new Error('synthetic raw OS error containing /private/mount and ' + target), { code });
}

function instrumentCapture({ platform = 'linux', stat, statfs } = {}) {
  const operations = [];
  const directorySamples = new Map();
  let typeSamples = 0;
  const readers = {
    lstatSync(directory, options) {
      assert.equal(options.bigint, true);
      assert.ok(observedDirectories.has(directory));
      const count = (directorySamples.get(directory) ?? 0) + 1;
      directorySamples.set(directory, count);
      return stat ? stat(directory, count) : metadata();
    },
    statfsSync(directory, options) {
      assert.equal(directory, target);
      assert.equal(options.bigint, true);
      typeSamples += 1;
      return statfs ? statfs(typeSamples) : { type: 0xef53n };
    },
  };

  // Instrument the real module interface used by capture and transaction code.
  // Every attempted call is recorded before it can succeed or throw.
  const restore = [];
  const promises = fs.promises;
  let evidence;
  try {
    if (typeof fs.statfsSync !== 'function') {
      const original = Object.getOwnPropertyDescriptor(fs, 'statfsSync');
      Object.defineProperty(fs, 'statfsSync', { value: readers.statfsSync, configurable: true });
      restore.push(() => {
        if (original) Object.defineProperty(fs, 'statfsSync', original);
        else delete fs.statfsSync;
      });
    }
    for (const [api, prefix, allowed] of [[fs, '', readers], [promises, 'promises.', {}]]) {
      for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(api))) {
        if (typeof descriptor.value !== 'function') continue;
        const patched = (...args) => {
          operations.push({ name: prefix + name, scope: args[0] });
          if (!Object.hasOwn(allowed, name)) throw new Error('unexpected filesystem operation: ' + prefix + name);
          return allowed[name](...args);
        };
        Object.defineProperty(api, name, { ...descriptor, value: patched });
        restore.push(() => Object.defineProperty(api, name, descriptor));
      }
    }
    evidence = captureFilesystemEvidence({ cwd: path.dirname(target), targetRoot: target, platform });
  } finally {
    for (const restoreMethod of restore.reverse()) restoreMethod();
  }

  assert.deepEqual(
    operations.filter(({ name, scope }) =>
      (name !== 'lstatSync' || !observedDirectories.has(scope)) &&
      (name !== 'statfsSync' || scope !== target)),
    [],
  );
  return { evidence, operations, directorySamples };
}

function testNormalCapture() {
  const { evidence, operations, directorySamples } = instrumentCapture();
  const { filesystem, capture } = evidence;
  assert.equal(capture.activeProbesRun, false);
  assert.equal(capture.filesystemMutationPerformed, false);
  assert.match(capture.qualification, /disposable-environment/);
  assert.equal(operations.length, 3 * (observedDirectories.size - 3) + 8);
  for (const directory of observedDirectories) {
    const count = directory === storage || directory === ai || directory === receiptParent ? 2 : 3;
    assert.equal(directorySamples.get(directory), count);
  }
  assert.equal(filesystem.type.status, STATUS.VERIFIED);
  assert.equal(filesystem.type.value, '0xef53');
  assert.equal(filesystem.type.detail.scope, '<target-root>');
  assert.equal(filesystem.deviceId.status, STATUS.VERIFIED);
  assert.equal(filesystem.transactionStorageDeviceId.status, STATUS.VERIFIED);
  assert.equal(filesystem.transactionStorageDeviceId.detail.scope, '<target-root>/.adk-transactions');
  assert.equal(filesystem.destinationParents.inventoryComplete, false);
  assert.equal(filesystem.destinationParents.observations.length, 1);
  const [observation] = filesystem.destinationParents.observations;
  assert.equal(observation.destination, '<target-root>/ai/install/managed-state.json');
  assert.equal(observation.deviceId.detail.scope, '<target-root>/ai/install');
  assert.equal(observation.sameDeviceAsTransactionStorage.status, STATUS.VERIFIED);
  assert.equal(filesystem.sameDeviceTransactionStorageAndTargetParent.status, STATUS.UNAVAILABLE);
  assert.equal(filesystem.sameDeviceTransactionStorageAndTargetParent.detail.reason, 'destination-inventory-incomplete');
  assert.equal(filesystem.hardLinksSupported.status, STATUS.NOT_APPLICABLE);
  assert.equal(filesystem.exclusiveNoClobber.status, STATUS.NOT_APPLICABLE);
}

function testMissingStorage() {
  const { evidence } = instrumentCapture({
    stat(directory) {
      if (directory === storage) throw metadataError('ENOENT');
      return metadata();
    },
  });
  const { filesystem } = evidence;
  assert.equal(filesystem.transactionStorageDeviceId.status, STATUS.UNAVAILABLE);
  assert.equal(filesystem.transactionStorageDeviceId.detail.reason, 'missing');
  assert.equal(filesystem.sameDeviceTransactionStorageAndTargetParent.status, STATUS.UNAVAILABLE);
}

function testUnreadableMetadataAndRedaction() {
  const { evidence } = instrumentCapture({
    stat(directory) {
      if (directory === storage || directory === receiptParent) throw metadataError('EACCES');
      return metadata();
    },
    statfs() {
      throw metadataError('/private/mount/synthetic-private-user');
    },
  });
  const { filesystem } = evidence;
  assert.equal(filesystem.type.status, STATUS.UNAVAILABLE);
  assert.equal(filesystem.type.detail.reason, 'metadata-error');
  assert.equal(filesystem.transactionStorageDeviceId.detail.reason, 'permission-denied');
  const [observation] = filesystem.destinationParents.observations;
  assert.equal(observation.sameDeviceAsTransactionStorage.status, STATUS.UNAVAILABLE);
  assert.equal(observation.deviceId.detail.reason, 'permission-denied');
  assert.equal(filesystem.sameDeviceTransactionStorageAndTargetParent.status, STATUS.UNAVAILABLE);
  assert.doesNotMatch(formatEvidenceReport(evidence), /synthetic-private|\/private\/mount|raw OS error|EACCES/);
}

function testAmbiguousPaths() {
  const symlink = instrumentCapture({
    stat: (directory) => metadata({ symlink: directory === storage || directory === ai }),
  });
  assert.equal(symlink.evidence.filesystem.transactionStorageDeviceId.detail.reason, 'symbolic-link');
  const [observation] = symlink.evidence.filesystem.destinationParents.observations;
  assert.equal(observation.deviceId.status, STATUS.UNAVAILABLE);
  assert.equal(observation.deviceId.detail.reason, 'symbolic-link');
  assert.equal(symlink.directorySamples.has(receiptParent), false);

  const windows = instrumentCapture({ platform: 'win32' });
  assert.deepEqual(windows.operations, []);
  assert.equal(windows.evidence.filesystem.transactionStorageDeviceId.status, STATUS.UNAVAILABLE);
  assert.equal(windows.evidence.filesystem.deviceId.detail.reason, 'reparse-point-ambiguity');
}

function testChangedMetadata() {
  const changedStorage = instrumentCapture({
    stat: (directory, count) => metadata({ ino: directory === storage ? BigInt(count) : 2n, dev: 8n }),
  });
  const { filesystem } = changedStorage.evidence;
  assert.equal(filesystem.transactionStorageDeviceId.status, STATUS.UNAVAILABLE);
  assert.equal(filesystem.transactionStorageDeviceId.detail.reason, 'metadata-changed-during-capture');
  assert.equal(filesystem.sameDeviceTransactionStorageAndTargetParent.status, STATUS.UNAVAILABLE);

  const changedTarget = instrumentCapture({
    stat: (directory, count) => metadata({ ctimeNs: directory === target && count === 3 ? 51n : 50n }),
  });
  assert.equal(changedTarget.evidence.filesystem.type.status, STATUS.UNAVAILABLE);
  assert.equal(changedTarget.evidence.filesystem.type.detail.reason, 'metadata-changed-during-capture');
  assert.equal(changedTarget.evidence.filesystem.transactionStorageDeviceId.status, STATUS.UNAVAILABLE);

  const changedType = instrumentCapture({ statfs: (count) => ({ type: BigInt(count) }) });
  assert.equal(changedType.evidence.filesystem.type.status, STATUS.UNAVAILABLE);
}

function testFilesystemTypeUnavailable() {
  const mac = instrumentCapture({ platform: 'darwin' });
  assert.equal(mac.evidence.filesystem.type.status, STATUS.UNAVAILABLE);
  assert.equal(mac.operations.some(({ name }) => name === 'statfsSync'), false);

  const unknown = instrumentCapture({ statfs: () => ({ type: 0n }) });
  assert.equal(unknown.evidence.filesystem.type.status, STATUS.UNAVAILABLE);
}

function testObservedMismatchWithIncompleteInventory() {
  const { evidence } = instrumentCapture({
    stat: (directory) => metadata({ dev: directory === storage ? 9n : 7n }),
  });
  const { filesystem } = evidence;
  assert.equal(filesystem.transactionStorageDeviceId.value, '9');
  assert.equal(filesystem.destinationParents.inventoryComplete, false);
  const [observation] = filesystem.destinationParents.observations;
  assert.equal(observation.sameDeviceAsTransactionStorage.status, STATUS.FAILED);
  assert.equal(filesystem.sameDeviceTransactionStorageAndTargetParent.status, STATUS.FAILED);
  assert.equal(filesystem.sameDeviceTransactionStorageAndTargetParent.value, false);
}

export function runFilesystemEvidenceSelfTest() {
  const tests = [
    testNormalCapture,
    testMissingStorage,
    testUnreadableMetadataAndRedaction,
    testAmbiguousPaths,
    testChangedMetadata,
    testFilesystemTypeUnavailable,
    testObservedMismatchWithIncompleteInventory,
  ];
  let failed = 0;
  for (const test of tests) {
    try {
      test();
      console.log('FS-EVIDENCE', test.name, 'PASS');
    } catch (error) {
      failed += 1;
      console.error('FS-EVIDENCE', test.name, 'FAIL', error.message);
    }
  }
  console.log('FS-EVIDENCE SUMMARY passed=' + (tests.length - failed) + ' failed=' + failed);
  return failed > 0;
}

const isMain = Boolean(process.argv[1]) &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  process.exitCode = runFilesystemEvidenceSelfTest() ? 1 : 0;
}
