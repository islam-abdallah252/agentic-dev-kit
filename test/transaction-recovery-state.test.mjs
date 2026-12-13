import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  acquireInstallerLock, journalRelative, recoverInterruptedUpdate, storageRelative,
} from '../ai/install/transaction.mjs';

const transactionModule = new URL('../ai/install/transaction.mjs', import.meta.url);
const relative = 'managed';
const originalBytes = Buffer.from('original');
const stagedBytes = Buffer.from('staged');

function snapshot(file) {
  try {
    const stat = fs.statSync(file, { bigint: true });
    return { device: stat.dev, inode: stat.ino, bytes: fs.readFileSync(file) };
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function fixture(t, {
  state = 'recovery-pending',
  apply = 'publication-pending',
  recovery = 'recovery-pending',
  live = 'vacant',
  capture = 'retained',
  result = 'rolled-back',
  malformed = false,
  malformedHash,
  originalExists = true,
} = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'adk-v3-state-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const target = path.join(root, relative);
  if (originalExists) fs.writeFileSync(target, originalBytes);
  const original = snapshot(target);
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { acquireInstallerLock, applyTransaction, digest } from ${JSON.stringify(transactionModule.href)};
    const [root, relative, original, staged, originalExists] = process.argv.slice(1);
    applyTransaction(root, acquireInstallerLock(root), [{
      path: relative, expectedHash: originalExists === 'true' ? digest(Buffer.from(original)) : null,
      contents: Buffer.from(staged),
    }], {
      failAfterApply: 1,
      onTransactionEvent({ phase }) {
        if (phase === 'after-recovery-displacement') process.exit(91);
      },
    });
  `, root, relative, String(originalBytes), String(stagedBytes), String(originalExists)], { encoding: 'utf8', timeout: 10000 });
  assert.equal(child.status, 91, child.stderr);

  const journal = path.join(root, journalRelative);
  const journalBytes = fs.readFileSync(journal);
  const { id, version } = JSON.parse(journalBytes);
  assert.equal(version, 3);
  if (malformedHash) {
    const manifest = JSON.parse(journalBytes);
    manifest.entries[0][malformedHash] = [manifest.entries[0][malformedHash]];
    fs.writeFileSync(journal, JSON.stringify(manifest));
  }
  const storage = path.join(root, storageRelative);
  const directory = path.join(storage, 'transaction-' + id);
  const stateFile = path.join(directory, 'state.json');
  const rollback = path.join(directory, 'rollback', relative);
  const staged = path.join(directory, 'staged', relative);
  const holding = path.join(directory, 'holding', relative);
  const archive = path.join(directory, 'completed-journal.json');
  assert.deepEqual(snapshot(holding), original);
  assert.deepEqual(snapshot(rollback), snapshot(staged));
  assert.equal(snapshot(target), null);
  assert.equal(JSON.parse(fs.readFileSync(stateFile)).entries[relative].recovery, 'recovery-pending');

  fs.renameSync(path.join(storage, 'lock'), path.join(storage, 'fixture-stale-lock'));
  const progress = { phase: state, entries: { [relative]: { apply, recovery } } };
  if (state === 'completed' && result !== null) progress.result = result;
  if (malformed) delete progress.entries[relative].apply;
  fs.writeFileSync(stateFile, JSON.stringify(progress));
  if (capture !== 'retained') fs.unlinkSync(rollback);
  if (capture === 'independent') fs.writeFileSync(rollback, stagedBytes, { flag: 'wx' });
  if (live === 'original') fs.linkSync(holding, target);
  if (live === 'staged') fs.linkSync(staged, target);
  if (live === 'independent') fs.writeFileSync(target, originalBytes, { flag: 'wx' });
  const independent = path.join(root, 'independent-evidence');
  fs.writeFileSync(independent, stagedBytes);
  return {
    recover() {
      const lock = acquireInstallerLock(root);
      try {
        return recoverInterruptedUpdate(root, lock);
      } finally {
        lock.release();
      }
    },
    evidence() {
      return {
        journal: snapshot(journal), archive: snapshot(archive), target: snapshot(target),
        rollback: snapshot(rollback), independent: snapshot(independent), holding: snapshot(holding),
        staged: snapshot(staged), progress: JSON.parse(fs.readFileSync(stateFile)),
      };
    },
    original,
  };
}

const cases = [
  ['recovery-pending permits capture of a staged live inode', { live: 'staged', capture: 'absent' }, true],
  ['recovery-pending resumes with a retained capture', {}, true],
  ['recovery-pending blocks vacancy with absent capture after forward publication intent', { capture: 'absent' }, false],
  ['recovery-pending permits absent capture before forward publication intent', { apply: 'displaced', capture: 'absent' }, true],
  ['displaced blocks absent capture', { recovery: 'displaced', capture: 'absent' }, false],
  ['displaced resumes with a retained capture', { recovery: 'displaced' }, true],
  ['publication-pending resumes with a retained capture', { recovery: 'publication-pending' }, true],
  ['publication-pending permits absent capture before forward intent with held original', { apply: 'displaced', recovery: 'publication-pending', live: 'original', capture: 'absent' }, true],
  ['publication-pending before forward intent rejects an independent original-byte inode', { apply: 'displaced', recovery: 'publication-pending', live: 'independent', capture: 'absent' }, false],
  ['publication-pending verifies an already-restored original', { recovery: 'publication-pending', live: 'original' }, true],
  ['publication-pending blocks original bytes without a capture', { recovery: 'publication-pending', live: 'original', capture: 'absent' }, false],
  ['publication-pending blocks vacancy without a capture', { recovery: 'publication-pending', capture: 'absent' }, false],
  ['publication-pending preserves an independent original-byte inode', { recovery: 'publication-pending', live: 'independent' }, false],
  ['published verifies an already-restored original', { recovery: 'published', live: 'original' }, true],
  ['published blocks absent capture', { recovery: 'published', live: 'original', capture: 'absent' }, false],
  ['published blocks loss of a restored original', { recovery: 'published' }, false],
  ['published before forward intent blocks loss of a restored original', { apply: 'displaced', recovery: 'published', capture: 'absent' }, false],
  ['completed rollback checks genuine retained capture', { state: 'completed', recovery: 'published', live: 'original' }, true],
  ['completed rollback blocks unexpected capture', { state: 'completed', recovery: 'published', live: 'original', capture: 'independent' }, false],
  ['completed rollback blocks absent capture', { state: 'completed', recovery: 'published', live: 'original', capture: 'absent' }, false],
  ['completed rollback blocks contradictory vacancy', { state: 'completed', recovery: 'published' }, false],
  ['completed forward replay verifies published staged inode', { state: 'completed', apply: 'published', recovery: null, result: 'applied', live: 'staged', capture: 'absent' }, true],
  ['completed forward replay blocks a rollback slot', { state: 'completed', apply: 'published', recovery: null, result: 'applied', live: 'staged' }, false],
  ['new-file vacancy is valid before forward publication intent', { apply: 'displacement-pending', originalExists: false, capture: 'absent' }, true],
  ['new-file vacancy is ambiguous after forward publication intent', { originalExists: false, capture: 'absent' }, false],
  ['new-file vacancy is valid with a retained capture', { originalExists: false }, true],
  ['completed new-file rollback blocks an absent capture', { state: 'completed', recovery: 'published', originalExists: false, capture: 'absent' }, false],
  ['malformed progress preserves transaction evidence', { malformed: true }, false],
  ['prepared entry rejects a non-string planned hash', { state: 'prepared', apply: 'prepared', recovery: null, live: 'original', capture: 'absent', malformedHash: 'plannedHash' }, false],
  ['prepared entry rejects a non-string original hash', { state: 'prepared', apply: 'prepared', recovery: null, live: 'original', capture: 'absent', malformedHash: 'originalHash' }, false],
  ['completed progress without a result preserves transaction evidence', { state: 'completed', result: null }, false],
];

for (const [name, options, succeeds] of cases) {
  test('older V3 ' + name, (t) => {
    const example = fixture(t, options);
    const before = example.evidence();
    const retained = before.rollback ?? (options.live === 'staged' && options.result !== 'applied' ? before.staged : null);
    if (succeeds) {
      assert.equal(example.recover(), true);
      assert.equal(example.recover(), false);
    } else {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        assert.throws(example.recover, { transactionConflict: true });
      }
    }
    const after = example.evidence();
    assert.deepEqual(after.independent, before.independent);
    assert.deepEqual(after.holding, before.holding);
    assert.deepEqual(after.staged, before.staged);
    if (succeeds) {
      assert.equal(after.progress.phase, 'completed');
      assert.equal(after.progress.result, options.result ?? 'rolled-back');
      assert.equal(after.journal, null);
      assert.deepEqual(after.archive, before.journal);
      assert.deepEqual(after.target, options.result === 'applied' ? before.staged : example.original);
      assert.deepEqual(after.rollback, retained);
    } else {
      assert.deepEqual(after.journal, before.journal);
      assert.equal(after.archive, null);
      assert.deepEqual(after.target, before.target);
      assert.deepEqual(after.rollback, before.rollback);
      const validationFailed = options.malformed || options.malformedHash;
      const expectedPhase = options.state === 'completed' || validationFailed ? before.progress.phase : 'conflict';
      assert.equal(after.progress.phase, expectedPhase);
    }
  });
}
