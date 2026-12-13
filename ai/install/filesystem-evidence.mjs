import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { storageRelative } from './transaction.mjs';

export const STATUS = Object.freeze({
  VERIFIED: 'VERIFIED',
  FAILED: 'FAILED',
  UNAVAILABLE: 'UNAVAILABLE',
  NOT_APPLICABLE: 'NOT_APPLICABLE',
});

const targetScope = '<target-root>';
const storageScope = targetScope + '/' + storageRelative;
const receiptScope = targetScope + '/ai/install/managed-state.json';
const receiptParentScope = targetScope + '/ai/install';
const receiptSource = 'bootstrap.mjs managed-state destination in plans passed to applyTransaction';
const qualification = 'separate disposable-environment filesystem qualification suite';

function finding(status, value, source, scope, reason) {
  const detail = { source, scope };
  if (reason) detail.reason = reason;
  return { status, value, detail };
}

function errorCategory(error) {
  switch (error?.code) {
    case 'ENOENT': return 'missing';
    case 'EACCES':
    case 'EPERM': return 'permission-denied';
    case 'ENOTDIR': return 'not-a-directory';
    case 'ELOOP': return 'symbolic-link';
    case 'ENOSYS':
    case 'ENOTSUP':
    case 'EOPNOTSUPP': return 'unsupported';
    case 'ESTALE': return 'stale-metadata';
    case 'EIO': return 'io-error';
    default: return 'metadata-error';
  }
}

function readDirectoryChain(fsApi, base, parts) {
  let current = base;
  const signatures = [];
  let device;
  for (const part of parts) {
    current = path.join(current, part);
    try {
      const stat = fsApi.lstatSync(current, { bigint: true });
      if (stat.isSymbolicLink()) return { reason: 'symbolic-link' };
      if (!stat.isDirectory()) return { reason: 'not-a-directory' };
      if (typeof stat.dev !== 'bigint' || typeof stat.ino !== 'bigint' ||
          typeof stat.ctimeNs !== 'bigint' || stat.dev < 0n || stat.ino <= 0n) {
        return { reason: 'incomplete-metadata' };
      }
      device = String(stat.dev);
      signatures.push([stat.dev, stat.ino, stat.ctimeNs].join(':'));
    } catch (error) {
      return { reason: errorCategory(error) };
    }
  }
  return { value: device, signature: signatures.join('/') };
}

function readFilesystemType(fsApi, targetRoot, platform) {
  if (platform !== 'linux' || typeof fsApi.statfsSync !== 'function') {
    return { reason: 'no-supported-kernel-type-observation' };
  }
  try {
    const { type } = fsApi.statfsSync(targetRoot, { bigint: true });
    if (typeof type !== 'bigint' || type === 0n || type < -0x80000000n || type > 0xffffffffn) {
      return { reason: 'incomplete-metadata' };
    }
    const value = '0x' + BigInt.asUintN(32, type).toString(16);
    return { value, signature: value };
  } catch (error) {
    return { reason: errorCategory(error) };
  }
}

function readTargetChain(fsApi, targetRoot, platform) {
  // Node's directory metadata does not identify every Windows reparse point.
  if (platform === 'win32') return { reason: 'reparse-point-ambiguity' };
  const base = path.parse(targetRoot).root;
  const components = path.relative(base, targetRoot).split(path.sep).filter(Boolean);
  return readDirectoryChain(fsApi, base, ['', ...components]);
}

function sample(fsApi, targetRoot, platform) {
  const root = readTargetChain(fsApi, targetRoot, platform);
  return {
    root,
    storage: root.reason ? root : readDirectoryChain(fsApi, targetRoot, [storageRelative]),
    receiptParent: root.reason ? root : readDirectoryChain(fsApi, targetRoot, ['ai', 'install']),
    type: root.reason ? root : readFilesystemType(fsApi, targetRoot, platform),
  };
}

function stableFinding(before, after, source, scope, rootReason) {
  if (rootReason) return finding(STATUS.UNAVAILABLE, null, source, scope, rootReason);
  if (before.reason || after.reason) {
    const reason = before.reason === after.reason ? before.reason : 'metadata-changed-during-capture';
    return finding(STATUS.UNAVAILABLE, null, source, scope, reason);
  }
  if (before.signature !== after.signature) {
    return finding(STATUS.UNAVAILABLE, null, source, scope, 'metadata-changed-during-capture');
  }
  return finding(STATUS.VERIFIED, after.value, source, scope);
}

export function captureFilesystemEvidence(options = {}) {
  const fsApi = options.fs ?? fs;
  const platform = options.platform ?? process.platform;
  const targetRoot = path.resolve(options.targetRoot ?? options.cwd ?? process.cwd());
  const capturedAt = new Date().toISOString();
  const before = sample(fsApi, targetRoot, platform);
  const after = sample(fsApi, targetRoot, platform);
  const closingRoot = readTargetChain(fsApi, targetRoot, platform);
  const deviceSource = 'fs.lstatSync directory-chain device and identity metadata';
  const initialDevice = stableFinding(before.root, after.root, deviceSource, targetScope);
  const deviceId = stableFinding(after.root, closingRoot, deviceSource, targetScope, initialDevice.detail.reason);
  const rootReason = deviceId.detail.reason;
  const storage = stableFinding(before.storage, after.storage, deviceSource, storageScope, rootReason);
  const receiptParent = stableFinding(
    before.receiptParent, after.receiptParent, deviceSource, receiptParentScope, rootReason,
  );
  const comparisonSource = 'fs.lstatSync device IDs and ' + receiptSource;
  const comparisonScope = [storageScope, receiptParentScope];
  const available = storage.status === STATUS.VERIFIED && receiptParent.status === STATUS.VERIFIED;
  const mismatch = available && storage.value !== receiptParent.value;
  const comparison = available
    ? finding(mismatch ? STATUS.FAILED : STATUS.VERIFIED, !mismatch, comparisonSource, comparisonScope)
    : finding(STATUS.UNAVAILABLE, null, comparisonSource, comparisonScope, 'device-observation-unavailable');

  return {
    capturedAt,
    capture: {
      activeProbesRun: false,
      filesystemMutationPerformed: false,
      qualification,
    },
    runtime: {
      platform: finding(STATUS.VERIFIED, process.platform, 'process.platform', 'capture process'),
      arch: finding(STATUS.VERIFIED, process.arch, 'process.arch', 'capture process'),
      nodeVersion: finding(STATUS.VERIFIED, process.version, 'process.version', 'capture process'),
      cwd: finding(STATUS.VERIFIED, '<cwd>', 'configured or process working directory', 'path label'),
      targetRoot: finding(STATUS.VERIFIED, targetScope, 'capture target selection', 'path label'),
    },
    filesystem: {
      type: stableFinding(before.type, after.type, 'Linux fs.statfsSync kernel type', targetScope, rootReason),
      deviceId,
      transactionStorageDeviceId: storage,
      destinationParents: {
        inventoryComplete: false,
        observations: [{
          destination: receiptScope,
          deviceId: receiptParent,
          sameDeviceAsTransactionStorage: comparison,
        }],
      },
      sameDeviceTransactionStorageAndTargetParent: finding(
        mismatch ? STATUS.FAILED : STATUS.UNAVAILABLE,
        mismatch ? false : null,
        comparisonSource,
        comparisonScope,
        mismatch ? 'observed-destination-device-mismatch' : 'destination-inventory-incomplete',
      ),
      hardLinksSupported: finding(
        STATUS.NOT_APPLICABLE, null, qualification, 'production capture', 'active-probe-deferred',
      ),
      exclusiveNoClobber: finding(
        STATUS.NOT_APPLICABLE, null, qualification, 'production capture', 'active-probe-deferred',
      ),
    },
  };
}

export function formatEvidenceReport(evidence) {
  return JSON.stringify(evidence, null, 2) + '\n';
}

const isMain = Boolean(process.argv[1]) &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  const args = process.argv.slice(2);
  let targetRoot = process.cwd();
  const targetFlag = args.indexOf('--target');
  if (targetFlag >= 0) {
    const value = args[targetFlag + 1];
    if (!value || value.startsWith('-')) {
      console.error('Usage: node ai/install/filesystem-evidence.mjs [--target <repository>]');
      process.exit(1);
    }
    targetRoot = path.resolve(value);
  }
  process.stdout.write(formatEvidenceReport(captureFilesystemEvidence({ targetRoot })));
}
