import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  acquireInstallerLock, applyTransaction, digest, journalRelative, recoverInterruptedUpdate, storageRelative,
} from '../ai/install/transaction.mjs';

const original = Buffer.from('original');
const planned = Buffer.from('installer payload');
const relative = 'managed';
const stat = (file) => fs.lstatSync(file, { bigint: true });

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'adk-storage-boundary-')));
  let lock;
  t.after(() => {
    try {
      lock?.release();
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  const storage = path.join(root, storageRelative);
  const live = path.join(root, relative);
  const journal = path.join(root, journalRelative);
  fs.writeFileSync(live, original);
  const originalInode = stat(live).ino;
  lock = acquireInstallerLock(root);
  const result = applyTransaction(root, lock, [{
    path: relative, expectedHash: digest(original), contents: planned,
  }], { failAfterApply: 1, failRollback: true });
  assert.equal(result.rollbackSucceeded, false);
  const journalBytes = fs.readFileSync(journal);
  const transaction = path.join(storage, 'transaction-' + JSON.parse(journalBytes).id);
  const capture = path.join(transaction, 'rollback', relative);
  const archived = path.join(transaction, 'completed-journal.json');

  assert.throws(() => recoverInterruptedUpdate(root, lock, ({ phase }) => {
    if (phase === 'after-recovery-displacement') throw new Error('stop after rollback capture');
  }), /stop after rollback capture/);
  assert.equal(fs.existsSync(live), false);
  assert.deepEqual(fs.readFileSync(capture), planned);
  return { root, storage, live, originalInode, journal, journalBytes, transaction, capture, archived, lock };
}

function assertActive(f) {
  assert.equal(fs.existsSync(f.live), false);
  assert.deepEqual(fs.readFileSync(f.journal), f.journalBytes);
  assert.equal(fs.existsSync(f.archived), false);
}

test('recovery uses the genuine capture, restores the original inode, and is idempotent', (t) => {
  const f = fixture(t);
  const captureInode = stat(f.capture).ino;
  assert.equal(recoverInterruptedUpdate(f.root, f.lock), true);
  assert.equal(stat(f.live).ino, f.originalInode);
  assert.deepEqual(fs.readFileSync(f.live), original);
  assert.equal(stat(f.capture).ino, captureInode);
  assert.deepEqual(fs.readFileSync(f.capture), planned);
  assert.deepEqual(fs.readFileSync(f.archived), f.journalBytes);
  assert.equal(recoverInterruptedUpdate(f.root, f.lock), false);
});

for (const kind of ['same bytes', 'different bytes', 'symlink']) {
  test(`recovery rejects replacement with ${kind} after capture observation`, (t) => {
    const f = fixture(t);
    const saved = f.capture + '.saved';
    const independent = path.join(f.root, 'independent');
    const bytes = kind === 'different bytes' ? Buffer.from('independent bytes') : planned;
    fs.writeFileSync(independent, bytes);
    const independentInode = stat(independent).ino;
    let replaced = false;
    let replacementInode;
    const replace = ({ phase }) => {
      if (phase !== 'before-restoration') return;
      fs.renameSync(f.capture, saved);
      if (kind === 'symlink') fs.symlinkSync(independent, f.capture);
      else fs.linkSync(independent, f.capture);
      replaced = true;
      replacementInode = stat(f.capture).ino;
    };
    assert.throws(() => recoverInterruptedUpdate(f.root, f.lock, replace), { transactionConflict: true });
    assert.equal(replaced, true);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      assertActive(f);
      assert.equal(stat(f.capture).ino, replacementInode);
      assert.equal(stat(independent).ino, independentInode);
      assert.deepEqual(fs.readFileSync(independent), bytes);
      assert.deepEqual(fs.readFileSync(saved), planned);
      if (kind === 'symlink') assert.equal(fs.readlinkSync(f.capture), independent);
      assert.throws(() => recoverInterruptedUpdate(f.root, f.lock), { transactionConflict: true });
    }
  });
}

test('recovery rejects a symlink substituted for the capture parent after observation', (t) => {
  const f = fixture(t);
  const parent = path.dirname(f.capture);
  const saved = parent + '.saved';
  const independent = fs.mkdtempSync(path.join(f.root, 'independent-'));
  const file = path.join(independent, relative);
  fs.writeFileSync(file, planned);
  const inode = stat(file).ino;
  assert.throws(() => recoverInterruptedUpdate(f.root, f.lock, ({ phase }) => {
    if (phase !== 'before-restoration') return;
    fs.renameSync(parent, saved);
    fs.symlinkSync(independent, parent);
  }), { transactionConflict: true });
  assertActive(f);
  assert.equal(fs.readlinkSync(parent), independent);
  assert.equal(stat(file).ino, inode);
  assert.deepEqual(fs.readFileSync(file), planned);
  assert.deepEqual(fs.readFileSync(path.join(saved, relative)), planned);
  assert.throws(() => recoverInterruptedUpdate(f.root, f.lock), { transactionConflict: true });
});

test('recovery preserves a same-byte independent journal substituted before retirement', (t) => {
  const f = fixture(t);
  const saved = f.journal + '.saved';
  let independentInode;
  assert.throws(() => recoverInterruptedUpdate(f.root, f.lock, ({ phase }) => {
    if (phase !== 'before-terminal') return;
    fs.renameSync(f.journal, saved);
    fs.writeFileSync(f.journal, f.journalBytes, { flag: 'wx' });
    independentInode = stat(f.journal).ino;
  }), { transactionConflict: true });
  assert.notEqual(independentInode, stat(saved).ino);
  assert.equal(stat(f.journal).ino, independentInode);
  assert.deepEqual(fs.readFileSync(f.journal), f.journalBytes);
  assert.equal(stat(f.live).ino, f.originalInode);
  assert.deepEqual(fs.readFileSync(f.live), original);
  assert.equal(fs.existsSync(f.archived), false);
});

test('forward publication preserves a same-byte replacement of the active journal', (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'adk-forward-boundary-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const live = path.join(root, relative);
  const journal = path.join(root, journalRelative);
  const saved = journal + '.saved';
  fs.writeFileSync(live, original);
  const originalInode = stat(live).ino;
  const lock = acquireInstallerLock(root);
  let replacementInode;
  let holding;
  try {
    const outcome = applyTransaction(root, lock, [{
      path: relative, expectedHash: digest(original), contents: planned,
    }], {
      onTransactionEvent({ phase, transactionPath }) {
        if (phase !== 'before-publication') return;
        holding = path.join(transactionPath, 'holding', relative);
        fs.renameSync(journal, saved);
        fs.copyFileSync(saved, journal, fs.constants.COPYFILE_EXCL);
        replacementInode = stat(journal).ino;
      },
    });
    assert.equal(outcome.rollbackSucceeded, false);
    assert.equal(outcome.error.transactionConflict, true);
    assert.equal(fs.existsSync(live), false);
    assert.notEqual(replacementInode, stat(saved).ino);
    assert.equal(stat(journal).ino, replacementInode);
    assert.deepEqual(fs.readFileSync(journal), fs.readFileSync(saved));
    assert.equal(stat(holding).ino, originalInode);
    assert.deepEqual(fs.readFileSync(holding), original);
    assert.equal(fs.existsSync(path.join(path.dirname(path.dirname(holding)), 'completed-journal.json')), false);
  } finally {
    lock.release();
  }
});

test('recovery rejects a replacement private storage directory after observation', (t) => {
  const f = fixture(t);
  const saved = f.storage + '.saved';
  const independent = path.join(f.storage, 'independent');
  let replacementInode;
  try {
    assert.throws(() => recoverInterruptedUpdate(f.root, f.lock, ({ phase }) => {
      if (phase !== 'before-restoration') return;
      fs.renameSync(f.storage, saved);
      fs.mkdirSync(f.storage, { mode: 0o700 });
      fs.writeFileSync(independent, planned, { flag: 'wx' });
      replacementInode = stat(independent).ino;
    }), { transactionConflict: true });
    assert.notEqual(replacementInode, undefined);
    assertActive(f);
    assert.equal(stat(independent).ino, replacementInode);
    assert.deepEqual(fs.readFileSync(independent), planned);
    assert.deepEqual(fs.readFileSync(path.join(saved, path.relative(f.storage, f.capture))), planned);
    assert.throws(() => recoverInterruptedUpdate(f.root, f.lock), { transactionConflict: true });
  } finally {
    if (fs.existsSync(saved)) {
      if (fs.existsSync(f.storage)) fs.renameSync(f.storage, f.storage + '.replacement');
      fs.renameSync(saved, f.storage);
    }
  }
});

for (const directory of ['root', 'storage', 'transaction', 'capture parent']) {
  test(`recovery rejects unsafe permissions on the ${directory}`, (t) => {
    const f = fixture(t);
    const target = directory === 'capture parent' ? path.dirname(f.capture) : f[directory];
    const mode = Number(stat(target).mode & 0o777n);
    fs.chmodSync(target, 0o777);
    try {
      assert.throws(() => recoverInterruptedUpdate(f.root, f.lock), { transactionConflict: true });
      assertActive(f);
      assert.deepEqual(fs.readFileSync(f.capture), planned);
    } finally {
      fs.chmodSync(target, mode);
    }
  });
}

test('recovery rejects private storage owned by another effective UID', (t) => {
  const f = fixture(t);
  const lstat = fs.lstatSync;
  fs.lstatSync = (file, ...options) => {
    const result = lstat(file, ...options);
    if (file === f.storage) result.uid = typeof result.uid === 'bigint' ? result.uid + 1n : result.uid + 1;
    return result;
  };
  try {
    assert.throws(() => recoverInterruptedUpdate(f.root, f.lock), { transactionConflict: true });
    assertActive(f);
    assert.deepEqual(fs.readFileSync(f.capture), planned);
  } finally {
    fs.lstatSync = lstat;
  }
});

test('recovery requires the actual active lock and rejects stale lock capabilities', (t) => {
  const f = fixture(t);
  const lockPath = path.join(f.storage, 'lock');
  const saved = path.join(f.storage, 'saved-lock');
  for (const lock of [undefined, { ...f.lock }]) {
    assert.throws(() => recoverInterruptedUpdate(f.root, lock), { transactionConflict: true });
    assertActive(f);
  }
  fs.renameSync(lockPath, saved);
  try {
    assert.throws(() => recoverInterruptedUpdate(f.root, f.lock), { transactionConflict: true });
    assertActive(f);
    assert.deepEqual(fs.readFileSync(f.capture), planned);
  } finally {
    fs.renameSync(saved, lockPath);
  }
});
