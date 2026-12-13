import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const journalRelative = 'ai/install/update-journal.json';
export const storageRelative = '.adk-transactions';
const hashPattern = /^[a-f0-9]{64}$/;
const idPattern = /^[a-f0-9-]{36}$/;

function validHash(value) {
  return typeof value === 'string' && hashPattern.test(value);
}
const installerLocks = new WeakMap();

export function digest(bytes) {
  return bytes === null ? null : crypto.createHash('sha256').update(bytes).digest('hex');
}

export function resolveInside(root, relative) {
  if (typeof relative !== 'string' || relative.includes('\\') || path.isAbsolute(relative) ||
      relative.split('/').some((part) => !part || part === '.' || part === '..' || part.includes(':'))) {
    throw new Error('invalid transaction path: ' + relative);
  }
  return path.join(root, relative);
}

function statEntry(file) {
  return fs.lstatSync(file, { throwIfNoEntry: false });
}

function syncDirectory(directory) {
  // Windows file handles and directory flush behavior require platform qualification.
  if (process.platform === 'win32') return;
  const fd = fs.openSync(directory, 'r');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function ensureDirectory(directory, mode = 0o755) {
  const stat = statEntry(directory);
  if (stat?.isDirectory()) return stat;
  if (stat) throw new Error('unexpected directory type or symbolic link: ' + directory);
  ensureDirectory(path.dirname(directory), mode);
  try {
    fs.mkdirSync(directory, { mode });
    syncDirectory(path.dirname(directory));
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const created = fs.lstatSync(directory);
  if (!created.isDirectory()) throw new Error('unexpected directory type or symbolic link: ' + directory);
  return created;
}

function directoryIdentity(directory) {
  let stat;
  try {
    stat = fs.lstatSync(directory, { bigint: true, throwIfNoEntry: false });
  } catch {
    throw isolationConflict(directory);
  }
  if (stat && (!stat.isDirectory() || !hasFileIdentity(stat))) {
    throw isolationConflict(directory);
  }
  return stat;
}

function isolationConflict(directory) {
  return conflict(directory, 'cannot establish private transaction storage isolation');
}

function repositoryIdentity(root) {
  if (typeof process.geteuid !== 'function' || !path.isAbsolute(root)) {
    throw isolationConflict(root);
  }
  const uid = BigInt(process.geteuid());
  const identity = directoryIdentity(root);
  if (!identity || identity.uid !== uid || (identity.mode & 0o022n) !== 0n) {
    throw isolationConflict(root);
  }
  // Every component must be controlled by the installer principal or privileged
  // system owner. A sticky parent protects its already trusted child by UID.
  for (let child = root; path.dirname(child) !== child; ) {
    const parent = path.dirname(child);
    const stat = directoryIdentity(parent);
    if (!stat || (stat.uid !== uid && stat.uid !== 0n) ||
        ((stat.mode & 0o022n) !== 0n && (stat.mode & 0o1000n) === 0n)) {
      throw isolationConflict(parent);
    }
    child = parent;
  }
  return identity;
}

function privateDirectory(directory, owner, device, mask, expected) {
  const stat = directoryIdentity(directory);
  if ((stat && (stat.uid !== owner || stat.dev !== device || (stat.mode & mask) !== 0n)) ||
      (expected && !sameFile({ stat: expected }, { stat }))) {
    throw isolationConflict(directory);
  }
  return stat;
}

function syncRename(source, destination) {
  fs.renameSync(source, destination);
  syncDirectory(path.dirname(destination));
  if (path.dirname(source) !== path.dirname(destination)) syncDirectory(path.dirname(source));
}

function writeExclusive(file, bytes, mode = 0o600) {
  ensureDirectory(path.dirname(file));
  const fd = fs.openSync(file, 'wx', mode);
  try {
    fs.writeFileSync(fd, bytes);
    fs.fchmodSync(fd, mode);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  syncDirectory(path.dirname(file));
}

function writeJson(file, value) {
  writeExclusive(file, JSON.stringify(value, null, 2) + '\n');
}

function readRecord(root, relative, required = true) {
  let record;
  try {
    record = readState(root, relative);
  } catch {
    throw isolationConflict(path.join(root, relative));
  }
  if (!record && !required) return null;
  if (!record || record.stat.uid !== BigInt(process.geteuid()) || (record.stat.mode & 0o022n) !== 0n) {
    throw isolationConflict(path.join(root, relative));
  }
  return record;
}

export function acquireInstallerLock(root) {
  const rootIdentity = repositoryIdentity(root);
  const storage = path.join(root, storageRelative);
  if (!privateDirectory(storage, rootIdentity.uid, rootIdentity.dev, 0o077n)) {
    ensureDirectory(storage, 0o700);
  }
  const storageIdentity = privateDirectory(storage, rootIdentity.uid, rootIdentity.dev, 0o077n);
  if (!storageIdentity) throw isolationConflict(storage);
  const directory = path.join(storage, 'lock');
  const id = crypto.randomUUID();
  try {
    fs.mkdirSync(directory, { mode: 0o700 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw conflict(directory, 'installer lock is active or ambiguous. Verify the owner has stopped and archive the lock before retrying');
  }
  const identity = privateDirectory(directory, rootIdentity.uid, rootIdentity.dev, 0o077n);
  if (!identity) throw isolationConflict(directory);
  const owner = path.join(directory, 'owner.json');
  writeJson(owner, { id, pid: process.pid, host: os.hostname(), root, startedAt: new Date().toISOString() });
  syncDirectory(storage);
  const lock = Object.freeze({
    id, storage,
    release() {
      requireInstallerLock(root, lock);
      const released = path.join(storage, 'released-lock-' + id);
      if (statEntry(released)) throw isolationConflict(released);
      syncRename(directory, released);
      installerLocks.delete(lock);
      fs.rmSync(released, { recursive: true });
      syncDirectory(storage);
    },
  });
  installerLocks.set(lock, { root, rootIdentity, storageIdentity, directory, identity });
  return lock;
}

function requireInstallerLock(root, lock) {
  const held = installerLocks.get(lock);
  if (!held || held.root !== root) throw conflict(root, 'a current installer lock is required');
  const currentRoot = repositoryIdentity(root);
  if (!sameFile({ stat: currentRoot }, { stat: held.rootIdentity })) throw isolationConflict(root);
  const { uid, dev } = currentRoot;
  privateDirectory(lock.storage, uid, dev, 0o077n, held.storageIdentity);
  privateDirectory(held.directory, uid, dev, 0o077n, held.identity);
  try {
    const owner = JSON.parse(readRecord(held.directory, 'owner.json').bytes);
    if (owner.id !== lock.id || owner.root !== root || owner.pid !== process.pid || owner.host !== os.hostname()) {
      throw new Error('lock owner record changed');
    }
  } catch {
    throw conflict(held.directory, 'installer lock ownership changed');
  }
  return currentRoot;
}

function destinationParent(root, relative, create) {
  const target = resolveInside(root, relative);
  let current = root;
  for (const part of relative.split('/').slice(0, -1)) {
    current = path.join(current, part);
    const stat = create ? ensureDirectory(current) : statEntry(current);
    if (!stat) return null;
    if (!stat.isDirectory()) throw new Error('unexpected directory type or symbolic link: ' + relative);
  }
  return path.dirname(target);
}

function readState(root, relative) {
  if (!destinationParent(root, relative, false)) return null;
  const target = resolveInside(root, relative);
  const stat = fs.lstatSync(target, { bigint: true, throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile()) throw new Error('unexpected file type or symbolic link: ' + relative);
  // A no-follow descriptor protects the final component on platforms that expose it.
  const fd = fs.openSync(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) |
    (fs.constants.O_NONBLOCK ?? 0));
  try {
    const opened = fs.fstatSync(fd, { bigint: true });
    if (!opened.isFile() || !sameFile({ stat }, { stat: opened })) {
      throw conflict(relative, 'file changed while opening transaction evidence');
    }
    return { bytes: fs.readFileSync(fd), stat: opened };
  } finally {
    fs.closeSync(fd);
  }
}

export function readDestination(root, relative) {
  return readState(root, relative)?.bytes ?? null;
}

function hasFileIdentity(identity) {
  return typeof identity?.dev === 'bigint' && identity.dev >= 0n &&
    typeof identity.ino === 'bigint' && identity.ino > 0n;
}

function sameFile(first, second) {
  const identity = first?.stat;
  return hasFileIdentity(identity) && identity.dev === second?.stat?.dev && identity.ino === second?.stat?.ino;
}

function stateHash(state) {
  return digest(state?.bytes ?? null);
}

function checkedParent(tx, relative, create) {
  const { uid, dev } = requireInstallerLock(tx.root, tx.lock);
  let current = tx.root;
  for (const part of relative.split('/').slice(0, -1)) {
    current = path.join(current, part);
    const stat = directoryIdentity(current);
    if (!stat) break;
    if ((stat.uid !== uid && stat.uid !== 0n) || (stat.mode & 0o022n) !== 0n || stat.dev !== dev) {
      throw isolationConflict(current);
    }
  }
  const parent = destinationParent(tx.root, relative, create);
  if (parent && fs.statSync(parent).dev !== tx.device) {
    throw new Error('transaction storage and destination must share a filesystem: ' + relative);
  }
}

function publish(source, target) {
  // linkSync creates the new directory entry only when vacant.
  fs.linkSync(source, target);
  syncDirectory(path.dirname(target));
}

function saveState(tx) {
  assertTransactionStorage(tx);
  const next = path.join(tx.directory, 'state-' + crypto.randomUUID() + '.json');
  writeJson(next, tx.state);
  syncRename(next, path.join(tx.directory, 'state.json'));
}

function transition(tx, entry, phase, recovery = false) {
  if (entry) tx.state.entries[entry.path][recovery ? 'recovery' : 'apply'] = phase;
  else tx.state.phase = phase;
  saveState(tx);
}

function emit(tx, phase, entry) {
  tx.hook?.({
    phase, path: entry?.path,
    target: entry && resolveInside(tx.root, entry.path),
    holdingPath: entry && resolveInside(tx.directory, 'holding/' + entry.path),
    journalPath: tx.active, transactionPath: tx.directory,
  });
}

function newTransaction(root, lock, hook, id) {
  requireInstallerLock(root, lock);
  id ??= lock.id;
  const directory = path.join(lock.storage, 'transaction-' + id);
  return {
    id, root, lock, directory, hook, active: resolveInside(root, journalRelative),
    device: fs.statSync(lock.storage).dev, directories: new Map(), state: { phase: 'prepared', entries: {} },
  };
}

function assertTransactionStorage(tx, directory = tx.directory) {
  const { uid, dev } = requireInstallerLock(tx.root, tx.lock);
  const relative = path.relative(tx.directory, directory);
  let current = tx.directory;
  const root = privateDirectory(current, uid, dev, 0o077n, tx.directories.get(current));
  if (!root) throw isolationConflict(current);
  tx.directories.set(current, root);
  for (const part of relative ? relative.split(path.sep) : []) {
    current = path.join(current, part);
    const stat = privateDirectory(current, uid, dev, 0o022n, tx.directories.get(current));
    if (!stat) return;
    tx.directories.set(current, stat);
  }
}

function readPrivateState(tx, relative) {
  assertTransactionStorage(tx, path.dirname(resolveInside(tx.directory, relative)));
  const state = readState(tx.directory, relative);
  if (state && state.stat.dev !== tx.directories.get(tx.directory).dev) {
    throw isolationConflict(resolveInside(tx.directory, relative));
  }
  return state;
}

function operationPath(tx, name, entry) {
  return resolveInside(tx.directory, name + '/' + entry.path);
}

function capture(tx, entry, name) {
  const holding = operationPath(tx, name, entry);
  assertTransactionStorage(tx, path.dirname(holding));
  assertActiveJournal(tx);
  ensureDirectory(path.dirname(holding), 0o700);
  checkedParent(tx, entry.path, false);
  assertTransactionStorage(tx, path.dirname(holding));
  if (statEntry(holding)) throw conflict(entry.path, 'holding slot already exists');
  syncRename(resolveInside(tx.root, entry.path), holding);
}

function restore(tx, entry, from, verify) {
  const source = operationPath(tx, from, entry);
  emit(tx, 'before-restoration', entry);
  checkedParent(tx, entry.path, true);
  verify?.();
  assertTransactionStorage(tx, path.dirname(source));
  assertActiveJournal(tx);
  publish(source, resolveInside(tx.root, entry.path));
  emit(tx, 'after-restoration', entry);
}

function conflict(pathname, reason) {
  const error = new Error(reason + ': ' + pathname);
  error.transactionConflict = true;
  return error;
}

function finish(tx, result, verify) {
  emit(tx, 'before-terminal');
  verify?.();
  tx.state.result = result;
  transition(tx, null, 'completed');
  retireJournal(tx, verify);
}

function assertActiveJournal(tx) {
  checkedParent(tx, journalRelative, false);
  const active = readRecord(tx.root, journalRelative);
  if (!sameFile(active, tx.journal) || !active.bytes.equals(tx.journal.bytes)) {
    throw conflict(tx.active, 'active journal ownership changed');
  }
}

function retireJournal(tx, verify) {
  const archived = path.join(tx.directory, 'completed-journal.json');
  verify?.();
  assertTransactionStorage(tx);
  assertActiveJournal(tx);
  if (statEntry(archived)) throw conflict(archived, 'archive destination is already occupied');
  syncRename(tx.active, archived);
}

function markConflict(tx, error) {
  tx.state.reason = String(error.message ?? error);
  try {
    transition(tx, null, 'conflict');
  } catch (persistenceError) {
    // A boundary change can make the state path unsafe. Leave existing evidence
    // untouched and surface the original conflict rather than writing to it.
    if (!error.transactionConflict) throw persistenceError;
  }
}

function verifyLinkSemantics(tx) {
  const probe = path.join(tx.directory, 'link-probe');
  const linked = path.join(tx.directory, 'link-probe-published');
  writeExclusive(probe, 'transaction filesystem check');
  publish(probe, linked);
  try {
    publish(probe, linked);
  } catch (error) {
    if (error.code === 'EEXIST') return;
    throw error;
  }
  throw new Error('filesystem does not preserve an occupied publication path');
}

function applyEntry(tx, entry) {
  const target = resolveInside(tx.root, entry.path);
  if (entry.originalHash !== null) {
    transition(tx, entry, 'displacement-pending');
    emit(tx, 'before-displacement', entry);
    try {
      capture(tx, entry, 'holding');
    } catch (error) {
      if (error.code === 'ENOENT') throw conflict(entry.path, 'destination disappeared before displacement');
      throw error;
    }
    emit(tx, 'after-displacement', entry);
    transition(tx, entry, 'displaced');
    let displaced;
    try {
      displaced = readPrivateState(tx, 'holding/' + entry.path);
    } catch {
      throw conflict(entry.path, 'unsupported displaced file type, held for reconciliation');
    }
    if (stateHash(displaced) !== entry.originalHash) {
      try {
        restore(tx, entry, 'holding');
      } catch (error) {
        throw conflict(entry.path, 'displaced bytes changed and restoration could not publish: ' + error.code);
      }
      throw conflict(entry.path, 'displaced bytes changed during update and were restored');
    }
  } else {
    transition(tx, entry, 'displacement-pending');
    emit(tx, 'before-displacement', entry);
  }
  transition(tx, entry, 'publication-pending');
  emit(tx, 'before-publication', entry);
  checkedParent(tx, entry.path, true);
  const staged = readPrivateState(tx, 'staged/' + entry.path);
  if (stateHash(staged) !== entry.plannedHash) throw conflict(entry.path, 'staged payload changed');
  assertActiveJournal(tx);
  try {
    publish(operationPath(tx, 'staged', entry), target);
  } catch (error) {
    if (error.code === 'EEXIST') throw conflict(entry.path, 'destination occupied before publication');
    throw error;
  }
  emit(tx, 'after-publication', entry);
  transition(tx, entry, 'published');
}

function readRollbackEvidence(tx, entry, slot) {
  try {
    return readPrivateState(tx, slot + '/' + entry.path);
  } catch (error) {
    throw conflict(entry.path, 'cannot verify installer ownership of rollback capture: ' + error.message);
  }
}

function verifyRollbackCapture(tx, entry, required = false) {
  const captured = readRollbackEvidence(tx, entry, 'rollback');
  // The retained staged link pins the published inode. Compare current
  // identities so filesystem identity renumbering across restarts is safe.
  if (captured ? !sameFile(captured, readRollbackEvidence(tx, entry, 'staged')) ||
      stateHash(captured) !== entry.plannedHash : required) {
    throw conflict(entry.path, 'cannot verify installer ownership of rollback capture');
  }
  return captured !== null;
}

function applyMayHavePublished({ apply }) {
  return apply === 'publication-pending' || apply === 'published';
}

function recoveryPlan(tx, entry) {
  checkedParent(tx, entry.path, false);
  const current = readState(tx.root, entry.path);
  const phase = tx.state.entries[entry.path];
  const mayHavePublished = applyMayHavePublished(phase);
  const captureRequired = phase.recovery === 'displaced' ||
    (mayHavePublished && ['publication-pending', 'published'].includes(phase.recovery));
  const rolledBack = verifyRollbackCapture(tx, entry, captureRequired);
  if (rolledBack && !mayHavePublished) {
    throw conflict(entry.path, 'rollback capture contradicts recorded apply progress');
  }

  const currentHash = stateHash(current);
  if (!mayHavePublished && currentHash === entry.originalHash) {
    if (current && phase.apply !== 'prepared') {
      const original = readPrivateState(tx, 'holding/' + entry.path);
      if ((original || phase.apply === 'displaced' || phase.recovery !== null) && !sameFile(current, original)) {
        throw conflict(entry.path, 'destination does not match the held original');
      }
    }
    return { action: null, rolledBack };
  }
  if (phase.apply === 'prepared') throw conflict(entry.path, 'unapplied destination changed');

  if (mayHavePublished && !rolledBack) {
    // An old publication-pending record does not show whether the forward
    // link happened. Vacancy or original bytes do not establish that no
    // capture was made and subsequently lost.
    if (currentHash !== entry.plannedHash || !sameFile(current, readRollbackEvidence(tx, entry, 'staged'))) {
      throw conflict(entry.path, 'cannot verify installer ownership of changed destination or missing rollback capture');
    }
  }
  const original = readPrivateState(tx, 'holding/' + entry.path);
  if (stateHash(original) !== entry.originalHash) {
    throw conflict(entry.path, 'missing or changed held original');
  }
  if (rolledBack && currentHash === entry.originalHash && (current === null || sameFile(current, original))) {
    return { action: null, rolledBack };
  }
  if (phase.recovery === 'published') {
    throw conflict(entry.path, 'destination does not match recorded rollback publication');
  }
  if (current === null) return { action: 'restore', rolledBack };
  if (mayHavePublished && !rolledBack) return { action: 'capture', rolledBack };
  throw conflict(entry.path, 'cannot verify installer ownership of changed destination');
}

function recoverTransaction(tx, entries) {
  try {
    // Preserve the legacy behavior of checking all paths for ambiguity before reversing any.
    const plans = [...entries].reverse().map((entry) => ({ entry, ...recoveryPlan(tx, entry) }));
    transition(tx, null, 'recovery-pending');
    for (const { entry, action, rolledBack } of plans) {
      if (!action) continue;
      if (action === 'capture') {
        transition(tx, entry, 'recovery-pending', true);
        emit(tx, 'before-recovery-displacement', entry);
        capture(tx, entry, 'rollback');
        const captured = readRollbackEvidence(tx, entry, 'rollback');
        emit(tx, 'after-recovery-displacement', entry);
        const displaced = readRollbackEvidence(tx, entry, 'rollback');
        const staged = readRollbackEvidence(tx, entry, 'staged');
        if (!sameFile(displaced, captured) || !hasFileIdentity(staged?.stat)) {
          throw conflict(entry.path, 'cannot verify installer ownership of rollback capture');
        }
        if (stateHash(displaced) !== entry.plannedHash || !sameFile(displaced, staged)) {
          try {
            restore(tx, entry, 'rollback', () => {
              if (!sameFile(captured, readRollbackEvidence(tx, entry, 'rollback'))) {
                throw conflict(entry.path, 'rollback capture changed before restoration');
              }
            });
          } catch (error) {
            throw conflict(entry.path, 'recovery captured an unexpected edit and could not restore it: ' + error.code);
          }
          throw conflict(entry.path, 'recovery captured and restored an unexpected edit');
        }
        transition(tx, entry, 'displaced', true);
      }
      if (entry.originalHash !== null) {
        const original = readPrivateState(tx, 'holding/' + entry.path);
        if (stateHash(original) !== entry.originalHash) {
          throw conflict(entry.path, 'held original changed during recovery');
        }
        transition(tx, entry, 'publication-pending', true);
        restore(tx, entry, 'holding', () => {
          verifyRollbackCapture(tx, entry, rolledBack || action === 'capture');
          const currentOriginal = readPrivateState(tx, 'holding/' + entry.path);
          if (!sameFile(currentOriginal, original) || stateHash(currentOriginal) !== entry.originalHash) {
            throw conflict(entry.path, 'held original changed before restoration');
          }
        });
      }
      transition(tx, entry, 'published', true);
    }
    finish(tx, 'rolled-back', () => {
      for (const { entry, action, rolledBack } of plans) {
        const terminal = recoveryPlan(tx, entry);
        if (terminal.action !== null || ((rolledBack || action === 'capture') && !terminal.rolledBack)) {
          throw conflict(entry.path, 'destination changed before recovery completed');
        }
      }
    });
  } catch (error) {
    markConflict(tx, error);
    throw error;
  }
}

function checkedEntries(root, entries, legacy = false) {
  if (!Array.isArray(entries) || !entries.length) throw new Error('invalid update journal entries');
  const paths = new Set();
  for (const entry of entries) {
    resolveInside(root, entry?.path);
    if (entry.path === journalRelative || entry.path.startsWith(storageRelative + '/') ||
        entry.path === storageRelative || paths.has(entry.path) ||
        (!legacy && (!validHash(entry.plannedHash) ||
          !(entry.originalHash === null || validHash(entry.originalHash))))) {
      throw new Error('invalid or duplicate recovery entry: ' + entry.path);
    }
    paths.add(entry.path);
  }
  return entries;
}

function validateRecordedState(tx, entries, current = false) {
  const operations = ['prepared', 'displacement-pending', 'displaced', 'publication-pending', 'published'];
  const recovery = ['recovery-pending', 'displaced', 'publication-pending', 'published'];
  if (!['prepared', 'recovery-pending', 'conflict', 'completed'].includes(tx.state?.phase) ||
      !tx.state.entries || Object.keys(tx.state.entries).length !== entries.length ||
      entries.some(({ path: relative, originalHash }) => {
        if (!Object.hasOwn(tx.state.entries, relative)) return true;
        const phase = tx.state.entries[relative];
        return !operations.includes(phase?.apply) || !(phase.recovery === null || recovery.includes(phase.recovery)) ||
          (current && ((phase.recovery !== null && (phase.apply === 'prepared' || tx.state.phase === 'prepared')) ||
            (originalHash === null && (phase.apply === 'displaced' || phase.recovery === 'publication-pending'))));
      })) {
    throw new Error('invalid transaction progress record');
  }
}

function verifyAppliedTransaction(tx, entries) {
  for (const entry of entries) {
    checkedParent(tx, entry.path, false);
    const staged = readPrivateState(tx, 'staged/' + entry.path);
    const current = readState(tx.root, entry.path);
    const original = readPrivateState(tx, 'holding/' + entry.path);
    if (tx.state.entries[entry.path].apply !== 'published' || tx.state.entries[entry.path].recovery !== null ||
        verifyRollbackCapture(tx, entry) || stateHash(current) !== entry.plannedHash ||
        !sameFile(current, staged) || stateHash(original) !== entry.originalHash) {
      throw conflict(entry.path, 'destination or held original changed before update completed');
    }
  }
}

function recoverCurrent(root, lock, journal, activeManifest, hook) {
  if (typeof journal.id !== 'string' || !idPattern.test(journal.id)) {
    throw conflict(journalRelative, 'invalid transaction identifier');
  }
  const tx = newTransaction(root, lock, hook, journal.id);
  try {
    assertTransactionStorage(tx);
    const recordedManifest = readRecord(tx.directory, 'manifest.json');
    if (!sameFile(recordedManifest, activeManifest) || !recordedManifest.bytes.equals(activeManifest.bytes)) {
      throw conflict(journalRelative, 'active transaction journal does not match its manifest');
    }
    tx.journal = activeManifest;
    assertActiveJournal(tx);
    let entries;
    try {
      entries = checkedEntries(root, journal.entries);
      tx.state = JSON.parse(readRecord(tx.directory, 'state.json').bytes);
      validateRecordedState(tx, entries, true);
    } catch {
      throw conflict(journalRelative, 'invalid transaction progress record');
    }
    if (tx.state.phase === 'completed') {
      retireJournal(tx, () => {
        if (tx.state.result === 'applied') {
          verifyAppliedTransaction(tx, entries);
          return;
        }
        if (tx.state.result !== 'rolled-back') {
          throw conflict(journalRelative, 'missing or invalid completed transaction result');
        }
        for (const entry of entries) {
          if (recoveryPlan(tx, entry).action !== null) {
            throw conflict(entry.path, 'missing recovery evidence for completed transaction');
          }
        }
      });
    } else {
      recoverTransaction(tx, entries);
    }
    return true;
  } catch (error) {
    error.backupPath = tx.directory;
    throw error;
  }
}

function legacyBackupRoot(value) {
  const resolved = path.resolve(String(value ?? ''));
  if (path.dirname(resolved) !== path.resolve(os.tmpdir()) ||
      !path.basename(resolved).startsWith('agentic-dev-kit-backup-') ||
      statEntry(resolved)?.isSymbolicLink()) {
    throw new Error('invalid update backup path');
  }
  return resolved;
}

function recoverLegacy(root, lock, journal, active, hook) {
  const backup = legacyBackupRoot(journal.backupRoot);
  try {
    const tx = newTransaction(root, lock, hook, 'legacy-' + digest(active.bytes));
    tx.journal = active;
    assertActiveJournal(tx);
    const { uid, dev } = requireInstallerLock(root, lock);
    privateDirectory(tx.directory, uid, dev, 0o077n);
    ensureDirectory(tx.directory, 0o700);
    assertTransactionStorage(tx);
    const statePath = path.join(tx.directory, 'state.json');
    const savedState = statEntry(statePath);
    const entries = checkedEntries(root, journal.entries, true).map((entry) => {
      if (typeof entry.existed !== 'boolean' ||
          (journal.version === 2 && (!hashPattern.test(entry.plannedHash) ||
            (!entry.existed && entry.originalHash !== null)))) {
        throw new Error('invalid recovery entry: ' + entry.path);
      }
      const original = entry.existed ? readState(backup, entry.path) : null;
      const originalHash = stateHash(original);
      if (entry.existed && (!original || (journal.version === 2 && originalHash !== entry.originalHash))) {
        throw new Error('missing or changed recovery backup: ' + entry.path);
      }
      return { path: entry.path, original, originalHash };
    });
    if (savedState) {
      tx.state = JSON.parse(readRecord(tx.directory, 'state.json').bytes);
      validateRecordedState(tx, entries);
    } else {
      for (const entry of entries) {
        checkedParent(tx, entry.path, false);
        if (entry.original) {
          const held = operationPath(tx, 'holding', entry);
          assertTransactionStorage(tx, path.dirname(held));
          if (!statEntry(held)) writeExclusive(held, entry.original.bytes, Number(entry.original.stat.mode) & 0o777);
          if (stateHash(readPrivateState(tx, 'holding/' + entry.path)) !== entry.originalHash) {
            throw new Error('invalid legacy recovery holding file: ' + entry.path);
          }
        }
        tx.state.entries[entry.path] = { apply: 'published', recovery: null };
      }
      saveState(tx);
    }
    // Legacy journals record content but lack the staged inode needed to attribute
    // a live file or an earlier rollback capture to the interrupted installer.
    function verifyRestored() {
      for (const entry of entries) {
        const capture = operationPath(tx, 'rollback', entry);
        assertTransactionStorage(tx, path.dirname(capture));
        if (statEntry(capture)) {
          throw conflict(entry.path, 'cannot verify installer ownership of an earlier legacy rollback capture');
        }
        if (stateHash(readState(root, entry.path)) !== entry.originalHash) {
          throw conflict(entry.path, 'cannot verify installer ownership of changed destination');
        }
      }
    }
    try {
      verifyRestored();
      if (tx.state.phase === 'completed') retireJournal(tx);
      else {
        transition(tx, null, 'recovery-pending');
        finish(tx, 'rolled-back', verifyRestored);
      }
    } catch (error) {
      // The legacy journal and backups remain live. Additional captured objects are
      // recorded in the private sidecar for manual reconciliation.
      error.message += '; additional recovery evidence: ' + tx.directory;
      if (error.transactionConflict) markConflict(tx, error);
      throw error;
    }
    return true;
  } catch (error) {
    error.backupPath = backup;
    throw error;
  }
}

export function recoverInterruptedUpdate(root, lock, hook) {
  const { dev } = requireInstallerLock(root, lock);
  checkedParent({ root, lock, device: Number(dev) }, journalRelative, false);
  const active = readRecord(root, journalRelative, false);
  if (active === null) return false;
  let journal;
  try {
    journal = JSON.parse(active.bytes);
  } catch {
    throw conflict(journalRelative, 'invalid update journal');
  }
  if (journal?.version === 3) return recoverCurrent(root, lock, journal, active, hook);
  if ([1, 2].includes(journal?.version)) return recoverLegacy(root, lock, journal, active, hook);
  throw conflict(journalRelative, 'invalid or unsupported update journal version');
}

export function applyTransaction(root, lock, changes, { failAfterApply, failRollback, onTransactionEvent } = {}) {
  const tx = newTransaction(root, lock, onTransactionEvent);
  const entries = [];
  const appliedPaths = [];
  let active = false;
  try {
    fs.mkdirSync(tx.directory, { mode: 0o700 });
    syncDirectory(lock.storage);
    assertTransactionStorage(tx);
    verifyLinkSemantics(tx);
    for (const change of changes) {
      checkedParent(tx, change.path, true);
      const live = readState(root, change.path);
      const originalHash = stateHash(live);
      if (originalHash !== change.expectedHash) {
        throw new Error('destination changed after preflight: ' + change.path);
      }
      const entry = { path: change.path, originalHash, plannedHash: digest(change.contents) };
      const staged = operationPath(tx, 'staged', entry);
      // New files use the process's normal creation mode. Replacements keep POSIX
      // permission bits, with ownership and richer metadata subject to platform support.
      writeExclusive(staged, change.contents, live ? Number(live.stat.mode) & 0o777 : 0o666 & ~process.umask());
      if (stateHash(readState(tx.directory, 'staged/' + entry.path)) !== entry.plannedHash) {
        throw new Error('could not verify staged payload: ' + entry.path);
      }
      entries.push(entry);
      tx.state.entries[entry.path] = { apply: 'prepared', recovery: null };
    }
    const manifest = path.join(tx.directory, 'manifest.json');
    writeJson(manifest, { version: 3, id: tx.id, entries });
    tx.journal = readRecord(tx.directory, 'manifest.json');
    saveState(tx);
    checkedParent(tx, journalRelative, true);
    // If directory sync fails after the link, recovery still recognizes the active
    // manifest. Mark our ownership as soon as the link itself succeeds.
    fs.linkSync(manifest, tx.active);
    active = true;
    syncDirectory(path.dirname(tx.active));
    emit(tx, 'journal-published');
    for (const entry of entries) {
      applyEntry(tx, entry);
      appliedPaths.push(entry.path);
      if (failAfterApply !== null && failAfterApply !== undefined && appliedPaths.length >= failAfterApply) {
        throw new Error('injected apply failure');
      }
    }
    finish(tx, 'applied', () => verifyAppliedTransaction(tx, entries));
    return { rollbackAttempted: false, rollbackSucceeded: null, appliedPaths, archivePath: tx.directory };
  } catch (error) {
    if (!active) {
      return { rollbackAttempted: true, rollbackSucceeded: true, appliedPaths, error };
    }
    try {
      if (error.transactionConflict || failRollback || tx.state.phase === 'completed') {
        if (tx.state.phase !== 'completed') markConflict(tx, error);
        throw error.transactionConflict ? error : new Error(failRollback ? 'injected rollback failure' : 'transaction recorded but journal retirement failed');
      }
      recoverTransaction(tx, entries);
      return { rollbackAttempted: true, rollbackSucceeded: true, appliedPaths, archivePath: tx.directory, error };
    } catch (rollbackError) {
      return {
        rollbackAttempted: true, rollbackSucceeded: false, appliedPaths, error, rollbackError,
        recoveryPath: tx.active, backupPath: tx.directory,
      };
    }
  }
}
