import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { install } from '../ai/install/bootstrap.mjs';

const sourceRoot = fileURLToPath(new URL('../', import.meta.url));
const reportRelative = 'ai/install/conflict-report.json';
const journalRelative = 'ai/install/update-journal.json';
const linux = { skip: process.platform !== 'linux' };
const stageName = /^\.agentic-report-.*\.tmp$/;

function fixture(t) {
  const parent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'adk-installer-report-')));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const targetRoot = path.join(parent, 'project');
  const external = path.join(parent, 'outside');
  fs.mkdirSync(targetRoot);
  fs.mkdirSync(external);
  return {
    targetRoot,
    external,
    reportPath: path.join(targetRoot, reportRelative),
    journalPath: path.join(targetRoot, journalRelative),
    run: () => install({ sourceRoot, targetRoot }),
  };
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function assertReportFailure(result, code) {
  assert.equal(result.reportPersistence.status, 'failed');
  assert.equal(result.reportPersistence.error.path, reportRelative);
  assert.ok(result.reportPersistence.error.message);
  if (code) assert.equal(result.reportPersistence.error.code, code);
  assert.equal(Object.hasOwn(result.reportPersistence, 'path'), false);
}

function assertCompleted(f, result) {
  assert.equal(result.migrationStatus, 'succeeded');
  assert.deepEqual(result.errors, []);
  assert.equal(result.rollback, false);
  assert.ok(result.appliedOrder.includes('ai/install/managed-state.json'));
  const profile = readJson(path.join(f.targetRoot, 'ai/project/profile.json'));
  assert.equal(profile.coreVersion, result.newInstalledVersion);
  assert.deepEqual(profile.workflowCapabilities, ['handoff-v1', 'verification-gates-v1']);
  assert.equal(fs.existsSync(f.journalPath), false);
}

function assertPersisted(f, result) {
  assert.deepEqual(result.reportPersistence, { status: 'persisted', path: reportRelative });
  const saved = readJson(f.reportPath);
  for (const key of ['migrationStatus', 'errors', 'conflicts', 'manualActions', 'appliedOrder']) {
    assert.deepEqual(saved[key], result[key]);
  }
}

function interceptReportLink(t, replace) {
  const link = fs.linkSync;
  t.mock.method(fs, 'linkSync', (source, destination) => {
    if (path.basename(destination) === 'conflict-report.json') return replace(link, source, destination);
    return link(source, destination);
  });
}

test('the normal report is published after a completed transaction', linux, (t) => {
  const f = fixture(t);
  const result = f.run();
  assertCompleted(f, result);
  assertPersisted(f, result);
});

test('a conflict report is published with the original conflict result', linux, (t) => {
  const f = fixture(t);
  const conflicting = path.join(f.targetRoot, 'ai/README.md');
  fs.mkdirSync(path.dirname(conflicting));
  fs.writeFileSync(conflicting, 'project notes');
  const result = f.run();
  assert.equal(result.migrationStatus, 'conflicts');
  assert.ok(result.conflicts.includes('ai/README.md'));
  assert.deepEqual(result.appliedOrder, []);
  assert.equal(fs.readFileSync(conflicting, 'utf8'), 'project notes');
  assertPersisted(f, result);
});

test('a recovery error report preserves the journal and recovery diagnostics', linux, (t) => {
  const f = fixture(t);
  fs.mkdirSync(path.dirname(f.journalPath), { recursive: true });
  fs.writeFileSync(f.journalPath, 'invalid journal');
  const result = f.run();
  assert.equal(result.migrationStatus, 'recovery-failed');
  assert.equal(result.errors[0].path, journalRelative);
  assert.equal(result.recoveryPath, f.journalPath);
  assert.equal(fs.readFileSync(f.journalPath, 'utf8'), 'invalid journal');
  assertPersisted(f, result);
});

test('a symlinked ai/install directory cannot redirect a recovery error report', (t) => {
  const f = fixture(t);
  const externalReport = path.join(f.external, 'conflict-report.json');
  fs.writeFileSync(externalReport, 'outside file');
  const before = fs.statSync(externalReport).ino;
  fs.mkdirSync(path.join(f.targetRoot, 'ai'));
  const installDirectory = path.dirname(f.reportPath);
  fs.symlinkSync(f.external, installDirectory, 'dir');

  const result = f.run();
  assert.equal(result.migrationStatus, 'recovery-failed');
  assert.equal(result.errors[0].path, journalRelative);
  assertReportFailure(result);
  assert.equal(fs.readlinkSync(installDirectory), f.external);
  assert.deepEqual(fs.readdirSync(f.external), ['conflict-report.json']);
  assert.equal(fs.readFileSync(externalReport, 'utf8'), 'outside file');
  assert.equal(fs.statSync(externalReport).ino, before);
});

test('a writable report parent fails the isolation check', linux, (t) => {
  const f = fixture(t);
  const directory = path.dirname(f.reportPath);
  fs.mkdirSync(directory, { recursive: true });
  fs.chmodSync(directory, 0o777);
  const result = f.run();
  assert.equal(result.migrationStatus, 'recovery-failed');
  assertReportFailure(result, 'EUNSAFE_REPORT_PATH');
  assert.deepEqual(fs.readdirSync(directory), []);
});

test('a symlink in the requested target path cannot reinterpret the report boundary', linux, (t) => {
  const f = fixture(t);
  const aliasedProject = path.join(f.external, 'project');
  const journal = path.join(aliasedProject, journalRelative);
  fs.mkdirSync(path.dirname(journal), { recursive: true });
  fs.writeFileSync(journal, 'invalid journal');
  const alias = path.join(f.targetRoot, 'alias');
  fs.symlinkSync(f.external, alias, 'dir');
  const result = install({ sourceRoot, targetRoot: path.join(alias, 'project') });
  assert.equal(result.migrationStatus, 'recovery-failed');
  assertReportFailure(result, 'EUNSAFE_REPORT_PATH');
  assert.equal(fs.existsSync(path.join(aliasedProject, reportRelative)), false);
  assert.equal(fs.readFileSync(journal, 'utf8'), 'invalid journal');
});

test('a replacement intermediate parent is rejected before report publication', linux, (t) => {
  const f = fixture(t);
  const ai = path.join(f.targetRoot, 'ai');
  const saved = path.join(f.targetRoot, 'saved-ai');
  fs.mkdirSync(path.join(f.external, 'install'));
  const externalReport = path.join(f.external, 'install', 'conflict-report.json');
  fs.writeFileSync(externalReport, 'outside file');
  const sync = fs.fsyncSync;
  let replaced = false;
  t.mock.method(fs, 'fsyncSync', (fd) => {
    sync(fd);
    if (!stageName.test(path.basename(fs.readlinkSync('/proc/self/fd/' + fd)))) return;
    fs.renameSync(ai, saved);
    fs.symlinkSync(f.external, ai, 'dir');
    replaced = true;
  });
  const result = f.run();
  assert.equal(replaced, true);
  assert.equal(result.migrationStatus, 'succeeded');
  assertReportFailure(result);
  assert.equal(fs.existsSync(path.join(saved, 'install', 'conflict-report.json')), false);
  assert.deepEqual(fs.readdirSync(path.join(f.external, 'install')), ['conflict-report.json']);
  assert.equal(fs.readFileSync(externalReport, 'utf8'), 'outside file');
});

test('a symlink substituted at the link call cannot redirect publication', linux, (t) => {
  const f = fixture(t);
  const ai = path.join(f.targetRoot, 'ai');
  const saved = path.join(f.targetRoot, 'saved-ai');
  fs.mkdirSync(path.join(f.external, 'install'));
  let replaced = false;
  interceptReportLink(t, (link, source, destination) => {
    fs.renameSync(ai, saved);
    fs.symlinkSync(f.external, ai, 'dir');
    replaced = true;
    return link(source, destination);
  });
  const result = f.run();
  assert.equal(replaced, true);
  assert.equal(result.migrationStatus, 'succeeded');
  assertReportFailure(result);
  assert.deepEqual(fs.readdirSync(path.join(f.external, 'install')), []);
});

test('an unrelated file at the report path survives an otherwise successful install', linux, (t) => {
  const f = fixture(t);
  fs.mkdirSync(path.dirname(f.reportPath), { recursive: true });
  fs.writeFileSync(f.reportPath, 'unrelated file');
  const before = fs.statSync(f.reportPath).ino;
  const result = f.run();
  assertCompleted(f, result);
  assertReportFailure(result, 'EEXIST');
  assert.equal(fs.readFileSync(f.reportPath, 'utf8'), 'unrelated file');
  assert.equal(fs.statSync(f.reportPath).ino, before);
});

test('a report symlink created at publication is left in place', linux, (t) => {
  const f = fixture(t);
  const externalFile = path.join(f.external, 'untouched');
  interceptReportLink(t, (link, source, destination) => {
    fs.symlinkSync(externalFile, f.reportPath);
    return link(source, destination);
  });
  const result = f.run();
  assertCompleted(f, result);
  assertReportFailure(result, 'EEXIST');
  assert.equal(fs.readlinkSync(f.reportPath), externalFile);
  assert.deepEqual(fs.readdirSync(f.external), []);
});

test('a collision at the staging filename is preserved', linux, (t) => {
  const f = fixture(t);
  const open = fs.openSync;
  let collision;
  let before;
  t.mock.method(fs, 'openSync', (file, flags, mode) => {
    if (typeof file === 'string' && stageName.test(path.basename(file))) {
      collision = path.join(fs.realpathSync(path.dirname(file)), path.basename(file));
      const fd = open(collision, 'wx');
      try {
        fs.writeFileSync(fd, 'unrelated staging collision');
      } finally {
        fs.closeSync(fd);
      }
      before = fs.statSync(collision).ino;
    }
    return open(file, flags, mode);
  });
  const result = f.run();
  assertCompleted(f, result);
  assertReportFailure(result, 'EEXIST');
  assert.equal(fs.existsSync(f.reportPath), false);
  assert.equal(fs.readFileSync(collision, 'utf8'), 'unrelated staging collision');
  assert.equal(fs.statSync(collision).ino, before);
});

test('a report link error leaves the successful transaction available', linux, (t) => {
  const f = fixture(t);
  interceptReportLink(t, () => {
    throw Object.assign(new Error('injected report link failure'), { code: 'EIO' });
  });
  const result = f.run();
  assertCompleted(f, result);
  assertReportFailure(result, 'EIO');
  assert.match(result.reportPersistence.error.message, /injected report link failure/);
  assert.equal(fs.existsSync(f.reportPath), false);
  assert.deepEqual(fs.readdirSync(path.join(f.targetRoot, '.adk-transactions')).filter((name) => stageName.test(name)), []);
});

test('a report link error leaves the recovery error and journal available', linux, (t) => {
  const f = fixture(t);
  fs.mkdirSync(path.dirname(f.journalPath), { recursive: true });
  fs.writeFileSync(f.journalPath, 'invalid journal');
  interceptReportLink(t, () => {
    throw Object.assign(new Error('injected recovery report link failure'), { code: 'EIO' });
  });
  const result = f.run();
  assert.equal(result.migrationStatus, 'recovery-failed');
  assert.equal(result.errors[0].path, journalRelative);
  assert.equal(result.recoveryPath, f.journalPath);
  assertReportFailure(result, 'EIO');
  assert.equal(fs.readFileSync(f.journalPath, 'utf8'), 'invalid journal');
  assert.equal(fs.existsSync(f.reportPath), false);
});

test('report cleanup preserves a file substituted for the staged report', linux, (t) => {
  const f = fixture(t);
  let replacement;
  let before;
  interceptReportLink(t, (_link, source) => {
    replacement = path.join(fs.realpathSync(path.dirname(source)), path.basename(source));
    fs.renameSync(replacement, replacement + '.saved');
    fs.writeFileSync(replacement, 'unrelated replacement', { flag: 'wx' });
    before = fs.statSync(replacement).ino;
    throw Object.assign(new Error('injected report link failure'), { code: 'EIO' });
  });
  const result = f.run();
  assertCompleted(f, result);
  assertReportFailure(result);
  assert.equal(fs.existsSync(f.reportPath), false);
  assert.equal(fs.readFileSync(replacement, 'utf8'), 'unrelated replacement');
  assert.equal(fs.statSync(replacement).ino, before);
  assert.equal(readJson(replacement + '.saved').migrationStatus, 'succeeded');
});

test('the CLI returns transaction success and warns when the report cannot be saved', (t) => {
  const f = fixture(t);
  fs.mkdirSync(path.dirname(f.reportPath), { recursive: true });
  fs.writeFileSync(f.reportPath, 'unrelated file');
  const result = spawnSync(process.execPath, [path.join(sourceRoot, 'ai/install/bootstrap.mjs'),
    '--source', sourceRoot, '--target', f.targetRoot], { encoding: 'utf8', timeout: 15000 });
  assert.equal(result.status, 0, result.stderr);
  const outcome = JSON.parse(result.stdout);
  assertCompleted(f, outcome);
  assertReportFailure(outcome);
  assert.match(result.stderr, /report/i);
  assert.doesNotMatch(result.stderr, /migration did not activate|retry/i);
  assert.equal(fs.readFileSync(f.reportPath, 'utf8'), 'unrelated file');
});

test('the CLI delivers a large structured conflict result when the report cannot be saved', (t) => {
  const f = fixture(t);
  const source = path.join(path.dirname(f.targetRoot), 'kit');
  fs.mkdirSync(source);
  fs.mkdirSync(path.join(source, '.codex'));
  for (const entry of ['ai', '.codex/agents', 'rules', 'AGENTS.md', 'package.json']) {
    fs.cpSync(path.join(sourceRoot, entry), path.join(source, entry), { recursive: true });
  }
  fs.mkdirSync(path.dirname(f.reportPath), { recursive: true });
  fs.writeFileSync(f.reportPath, 'unrelated file');
  fs.mkdirSync(path.join(f.targetRoot, 'ai', 'core'));
  const count = 750;
  for (let index = 0; index < count; index += 1) {
    const name = String(index) + '-long-conflict-name'.repeat(10);
    fs.writeFileSync(path.join(source, 'ai', 'core', name), 'kit version');
    fs.writeFileSync(path.join(f.targetRoot, 'ai', 'core', name), 'project version');
  }

  const run = spawnSync(process.execPath, [path.join(sourceRoot, 'ai/install/bootstrap.mjs'),
    '--source', source, '--target', f.targetRoot], { encoding: 'utf8', timeout: 30000 });
  assert.ifError(run.error);
  assert.equal(run.status, 3);
  const result = JSON.parse(run.stdout);
  assert.equal(result.migrationStatus, 'conflicts');
  assert.equal(result.conflicts.length, count);
  assert.deepEqual(result.appliedOrder, []);
  assertReportFailure(result);
  assert.equal(fs.readFileSync(f.reportPath, 'utf8'), 'unrelated file');
});

test('unsupported runtime reports failure without losing a completed transaction', { skip: process.platform === 'linux' }, (t) => {
  const f = fixture(t);
  const result = f.run();
  assertCompleted(f, result);
  assertReportFailure(result, 'ENOTSUP');
  assert.equal(fs.existsSync(f.reportPath), false);
});
