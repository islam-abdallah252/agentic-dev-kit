import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { install } from '../ai/install/bootstrap.mjs';

const sourceRoot = fileURLToPath(new URL('../', import.meta.url));
const receipt = 'ai/install/managed-state.json';
const profile = 'ai/project/profile.json';
const report = 'ai/install/conflict-report.json';
const kitFile = 'ai/README.md';
const historicalPaths = [
  'ai/validate.mjs', 'ai/portability-self-test.mjs', 'ai/adapters/chatgpt.md',
  'ai/adapters/cursor.md', 'ai/discovery/discover.mjs', 'ai/discovery/generate-profile.mjs',
  'ai/install/QUICKSTART.md', 'ai/install/README.md', 'ai/install/bootstrap.mjs',
  'ai/install/task-branch-guard.mjs',
];

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adk-consumer-upgrade-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function write(root, relative, bytes) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
}

function run(targetRoot, options) {
  return install({ sourceRoot, targetRoot, ...options });
}

function git(root, args, expected = 0) {
  const cmd = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  assert.equal(cmd.status, expected, cmd.stderr || cmd.stdout);
  return cmd.stdout.trim();
}

function copySource(parent) {
  const source = path.join(parent, 'source');
  fs.mkdirSync(source);
  for (const item of ['ai', '.codex/agents', 'rules', 'AGENTS.md', 'package.json']) {
    fs.cpSync(path.join(sourceRoot, item), path.join(source, item), { recursive: true });
  }
  return source;
}

test('a receipt authorizes updates only in the installation that generated it', (t) => {
  const parent = fixture(t);
  const source = copySource(parent);
  write(source, kitFile, 'Earlier source contents\n');
  const original = path.join(parent, 'original');
  assert.equal(run(original, { sourceRoot: source }).migrationStatus, 'succeeded');
  const receiptBytes = fs.readFileSync(path.join(original, receipt));

  const copied = path.join(parent, 'copied');
  fs.cpSync(original, copied, {
    recursive: true,
    // Model a second checkout without importing the first install's runtime storage.
    filter: (file) => file !== path.join(original, '.adk-transactions'),
  });
  const copiedUpdate = run(copied, { update: true });
  assert.equal(copiedUpdate.migrationStatus, 'conflicts', JSON.stringify(copiedUpdate.errors));
  assert.deepEqual(copiedUpdate.conflicts, [kitFile]);
  assert.deepEqual(copiedUpdate.appliedOrder, []);
  assert.deepEqual(fs.readFileSync(path.join(copied, receipt)), receiptBytes);
  assert.equal(fs.readFileSync(path.join(copied, kitFile), 'utf8'), 'Earlier source contents\n');

  const unbound = JSON.parse(receiptBytes);
  delete unbound.targetId;
  write(copied, receipt, JSON.stringify(unbound));
  assert.deepEqual(run(copied, { update: true }).conflicts, [kitFile]);

  const malformed = { ...JSON.parse(receiptBytes), files: { [kitFile]: [unbound.files[kitFile]] } };
  write(original, receipt, JSON.stringify(malformed));
  assert.deepEqual(run(original, { update: true }).conflicts, [kitFile]);
  write(original, receipt, receiptBytes);

  assert.equal(run(original, { update: true }).migrationStatus, 'succeeded');
  assert.deepEqual(fs.readFileSync(path.join(original, kitFile)), fs.readFileSync(path.join(sourceRoot, kitFile)));
});

test('line ending equivalence preserves malformed UTF-8 and accepts valid text', (t) => {
  const parent = fixture(t);
  const source = copySource(parent);
  const target = path.join(parent, 'target');
  const original = Buffer.from([0x80, 0x0d, 0x0a]);
  write(target, kitFile, original);
  write(source, kitFile, Buffer.from([0x81, 0x0a]));
  assert.deepEqual(run(target, { sourceRoot: source, update: true }).conflicts, [kitFile]);
  assert.deepEqual(fs.readFileSync(path.join(target, kitFile)), original);

  write(target, kitFile, 'Résumé\r\n');
  write(source, kitFile, 'Résumé\n');
  const updated = run(target, { sourceRoot: source, update: true });
  assert.equal(updated.migrationStatus, 'succeeded');
  assert.equal(fs.readFileSync(path.join(target, kitFile), 'utf8'), 'Résumé\n');
});

test('legacy conflicts preserve all ten files, project configuration and a tracked-style report', (t) => {
  const target = fixture(t);
  git(target, ['init', '-q']);
  git(target, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/develop']);
  const profileBytes = JSON.stringify({ coreVersion: '1.3.0', branch: { base: 'dev' },
    activeProfiles: ['angular-typescript', 'angular-html', 'angular-scss'] });
  const projectFiles = {
    [profile]: profileBytes,
    [report]: 'Existing report bytes\n',
    'AGENTS.md': 'Read ai/README.md and ai/core/lifecycle.md. Use Single-agent fallback.\n',
    '.cursor/hooks.json': '{"version":1,"hooks":{"preToolUse":[{"command":"local-hook"}]}}\n',
    'ai/project/discovery-report.json': '{"local":true}\n',
    'ai/project/drafts/notes.md': 'Local draft\n',
    'ai/project/docs/README.md': 'Project documentation\n',
    'ai/profiles/angular-typescript.md': fs.readFileSync(path.join(sourceRoot, 'ai/profiles/angular-typescript.md')),
    'ai/profiles/angular-html.md': fs.readFileSync(path.join(sourceRoot, 'ai/profiles/angular-html.md')),
    'ai/profiles/angular-scss.md': fs.readFileSync(path.join(sourceRoot, 'ai/profiles/angular-scss.md')),
  };
  const originals = new Map(Object.entries(projectFiles));
  for (const file of historicalPaths) originals.set(file, 'Consumer customization for ' + file + '\n');
  for (const [file, bytes] of originals) write(target, file, bytes);

  const first = run(target, { update: true });
  const second = run(target, { update: true });
  assert.equal(first.migrationStatus, 'conflicts');
  assert.deepEqual([...first.conflicts].sort(), [...historicalPaths].sort());
  assert.deepEqual(first.conflicts, second.conflicts);
  assert.equal(first.branchBase, 'dev');
  assert.equal(first.profileAction, 'left-existing');
  assert.deepEqual(first.appliedOrder, []);
  assert.equal(fs.existsSync(path.join(target, receipt)), false);
  for (const [file, bytes] of originals) assert.deepEqual(fs.readFileSync(path.join(target, file)), Buffer.from(bytes));

  // Simulate an owner-reviewed restoration by using known kit bytes in this disposable target.
  for (const file of historicalPaths) write(target, file, fs.readFileSync(path.join(sourceRoot, file)));
  const success = run(target, { update: true });
  assert.equal(success.migrationStatus, 'succeeded');
  assert.equal(success.branchBase, 'dev');
  assert.equal(success.appliedOrder.at(-1), profile);
  assert.ok(success.appliedOrder.indexOf(receipt) < success.appliedOrder.indexOf(profile));
  const updated = JSON.parse(fs.readFileSync(path.join(target, profile)));
  assert.deepEqual(updated.workflowCapabilities, ['handoff-v1', 'verification-gates-v1']);
  assert.deepEqual(updated.branch, { base: 'dev' });
  assert.deepEqual(updated.activeProfiles, JSON.parse(profileBytes).activeProfiles);
  assert.ok(fs.readFileSync(path.join(target, 'AGENTS.md')).includes(Buffer.from(projectFiles['AGENTS.md'])));
  for (const [file, bytes] of Object.entries(projectFiles)) {
    if ([profile, 'AGENTS.md'].includes(file)) continue;
    assert.deepEqual(fs.readFileSync(path.join(target, file)), Buffer.from(bytes));
  }
});

test('runtime exclusions are root-anchored and source remains visible to Git', (t) => {
  const target = fixture(t);
  git(target, ['init', '-q']);
  const ignore = fs.readFileSync(path.join(sourceRoot, '.gitignore'), 'utf8');
  const exclusions = ignore.split('\n').filter((line) => line.startsWith('/.adk-transactions/') || line.startsWith('/ai/install/'));
  write(target, '.gitignore', exclusions.join('\n') + '\n');
  const runtime = ['.adk-transactions/lock/owner.json', '.adk-transactions/archive/displaced',
    receipt, report, 'ai/install/update-journal.json'];
  const trackable = ['ai/install/bootstrap.mjs', 'ai/project/discovery-report.json',
    'ai/project/drafts/notes.md', 'src/.adk-transactions/example.mjs', 'src/conflict-report.json'];
  for (const file of runtime) assert.equal(git(target, ['check-ignore', '--', file]), file);
  git(target, ['check-ignore', '--', ...trackable], 1);
});
