import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  acquireInstallerLock, applyTransaction, digest, journalRelative, recoverInterruptedUpdate, storageRelative,
} from '../ai/install/transaction.mjs';

const relative = 'managed';
const original = Buffer.from('original');
const planned = Buffer.from('planned');
const transactionModule = new URL('../ai/install/transaction.mjs', import.meta.url);

function interruptedRollback(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'adk-restart-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const live = path.join(root, relative);
  fs.writeFileSync(live, original);
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { acquireInstallerLock, applyTransaction, digest } from ${JSON.stringify(transactionModule.href)};
    const [root, relative, original, planned] = process.argv.slice(1);
    const lock = acquireInstallerLock(root);
    applyTransaction(root, lock, [{
      path: relative, expectedHash: digest(Buffer.from(original)), contents: Buffer.from(planned),
    }], {
      failAfterApply: 1,
      onTransactionEvent({ phase }) {
        if (phase === 'after-recovery-displacement') process.exit(91);
      },
    });
  `, root, relative, String(original), String(planned)], { encoding: 'utf8', timeout: 10000 });
  assert.equal(child.status, 91, child.stderr);
  const journal = path.join(root, journalRelative);
  const journalBytes = fs.readFileSync(journal);
  const { id, version } = JSON.parse(journalBytes);
  assert.equal(version, 3);
  const directory = path.join(root, storageRelative, 'transaction-' + id);
  const state = path.join(directory, 'state.json');
  const staged = path.join(directory, 'staged', relative);
  const capture = path.join(directory, 'rollback', relative);
  const archived = path.join(directory, 'completed-journal.json');
  const inode = fs.statSync(capture, { bigint: true }).ino;
  assert.equal(inode, fs.statSync(staged, { bigint: true }).ino);
  assert.equal(JSON.parse(fs.readFileSync(state)).entries[relative].recovery, 'recovery-pending');
  assert.equal(fs.existsSync(live), false);
  const staleLock = path.join(root, storageRelative, 'lock');
  fs.renameSync(staleLock, path.join(root, storageRelative, 'fixture-stale-lock'));
  function restart(hook) {
    const lock = acquireInstallerLock(root);
    try {
      return recoverInterruptedUpdate(root, lock, hook);
    } finally {
      lock.release();
    }
  }
  return { live, journal, journalBytes, state, staged, capture, archived, inode, restart };
}

function substitute(capture, bytes) {
  fs.unlinkSync(capture);
  fs.writeFileSync(capture, bytes, { flag: 'wx' });
  return fs.statSync(capture, { bigint: true }).ino;
}

function checkBlocked(fixture, inode, bytes, hook) {
  assert.throws(() => fixture.restart(hook), (error) => error.transactionConflict === true &&
    /cannot verify installer ownership of rollback capture/.test(error.message));
  assert.equal(fs.statSync(fixture.capture, { bigint: true }).ino, inode);
  assert.deepEqual(fs.readFileSync(fixture.capture), bytes);
  assert.deepEqual(fs.readFileSync(fixture.journal), fixture.journalBytes);
  assert.equal(fs.existsSync(fixture.archived), false);
}

test('V3 restart restores an original from a genuine capture and replays idempotently', (t) => {
  const fixture = interruptedRollback(t);
  assert.equal(fixture.restart(), true);
  assert.deepEqual(fs.readFileSync(fixture.live), original);
  assert.equal(fs.statSync(fixture.capture, { bigint: true }).ino, fixture.inode);
  assert.equal(fs.existsSync(fixture.journal), false);
  assert.deepEqual(fs.readFileSync(fixture.archived), fixture.journalBytes);
  assert.equal(fixture.restart(), false);
});

for (const [description, bytes] of [['same-byte', planned], ['different-byte', Buffer.from('independent')]]) {
  test('V3 restart rejects a ' + description + ' independent capture on every retry', (t) => {
    const fixture = interruptedRollback(t);
    const inode = substitute(fixture.capture, bytes);
    assert.notEqual(inode, fixture.inode);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      checkBlocked(fixture, inode, bytes);
      assert.equal(fs.existsSync(fixture.live), false);
      assert.equal(JSON.parse(fs.readFileSync(fixture.state)).phase, 'conflict');
    }
  });
}

for (const witness of ['missing', 'wrong type', 'unavailable identity']) {
  test('V3 restart rejects a staged witness with ' + witness, (t) => {
    const fixture = interruptedRollback(t);
    const fstat = fs.fstatSync;
    if (witness !== 'unavailable identity') fs.unlinkSync(fixture.staged);
    if (witness === 'wrong type') fs.mkdirSync(fixture.staged);
    if (witness === 'unavailable identity') {
      fs.fstatSync = (fd, options) => {
        const stat = fstat(fd, options);
        if (stat.ino === fixture.inode) stat.ino = 0n;
        return stat;
      };
    }
    try {
      checkBlocked(fixture, fixture.inode, planned);
    } finally {
      fs.fstatSync = fstat;
    }
    assert.equal(fs.existsSync(fixture.live), false);
  });
}

test('V3 rechecks a resumed capture after the before-restoration hook', (t) => {
  const fixture = interruptedRollback(t);
  let inode;
  assert.throws(() => fixture.restart(({ phase }) => {
    if (phase === 'before-restoration') inode = substitute(fixture.capture, planned);
  }), { transactionConflict: true });
  assert.notEqual(inode, fixture.inode);
  checkBlocked(fixture, inode, planned);
  assert.equal(fs.existsSync(fixture.live), false);
});

test('V3 rechecks ownership after original restoration and before terminal state', (t) => {
  const fixture = interruptedRollback(t);
  let inode;
  assert.throws(() => fixture.restart(({ phase }) => {
    if (phase === 'before-terminal') inode = substitute(fixture.capture, planned);
  }), { transactionConflict: true });
  assert.notEqual(inode, fixture.inode);
  checkBlocked(fixture, inode, planned);
  assert.deepEqual(fs.readFileSync(fixture.live), original);
});

function checkMissingCapture(fixture) {
  assert.throws(fixture.restart, (error) => error.transactionConflict === true &&
    /cannot verify installer ownership of rollback capture/.test(error.message));
  assert.deepEqual(fs.readFileSync(fixture.live), original);
  assert.deepEqual(fs.readFileSync(fixture.journal), fixture.journalBytes);
  assert.equal(fs.existsSync(fixture.archived), false);
}

test('V3 refuses to finish if an expected capture disappeared after original restoration', (t) => {
  const fixture = interruptedRollback(t);
  assert.throws(() => fixture.restart(({ phase }) => {
    if (phase === 'after-restoration') throw new Error('interrupt after original restoration');
  }), /interrupt after original restoration/);
  assert.equal(JSON.parse(fs.readFileSync(fixture.state)).entries[relative].recovery, 'publication-pending');
  fs.unlinkSync(fixture.capture);
  checkMissingCapture(fixture);
});

function completedRollback(fixture) {
  const rename = fs.renameSync;
  fs.renameSync = (from, to) => {
    if (from === fixture.journal) throw new Error('interrupt journal retirement');
    return rename(from, to);
  };
  try {
    assert.throws(fixture.restart, /interrupt journal retirement/);
  } finally {
    fs.renameSync = rename;
  }
  // A caught retirement error records conflict. An interrupted process leaves
  // the completed record written just before it attempted retirement.
  const state = JSON.parse(fs.readFileSync(fixture.state));
  assert.equal(state.result, 'rolled-back');
  assert.equal(state.entries[relative].recovery, 'published');
  fs.writeFileSync(fixture.state, JSON.stringify({ ...state, phase: 'completed' }));
}

test('V3 completed replay rechecks capture ownership before journal retirement', (t) => {
  const fixture = interruptedRollback(t);
  completedRollback(fixture);
  const inode = substitute(fixture.capture, planned);
  assert.notEqual(inode, fixture.inode);
  checkBlocked(fixture, inode, planned);
  assert.deepEqual(fs.readFileSync(fixture.live), original);
});

test('V3 completed replay blocks if an expected capture disappeared', (t) => {
  const fixture = interruptedRollback(t);
  completedRollback(fixture);
  fs.unlinkSync(fixture.capture);
  checkMissingCapture(fixture);
});
