import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { install } from '../ai/install/bootstrap.mjs';

const sourceRoot = fileURLToPath(new URL('../', import.meta.url));
const consumerRoot = '/Users/islamabdallah/Desktop/Work/work/afaqy/vehicle-inspection-frontend';
const receipt = 'ai/install/managed-state.json';
const profileRel = 'ai/project/profile.json';
const reportRel = 'ai/install/conflict-report.json';
const agentsRel = 'AGENTS.md';

const TEN = [
  'ai/validate.mjs',
  'ai/portability-self-test.mjs',
  'ai/adapters/chatgpt.md',
  'ai/adapters/cursor.md',
  'ai/discovery/discover.mjs',
  'ai/discovery/generate-profile.mjs',
  'ai/install/QUICKSTART.md',
  'ai/install/README.md',
  'ai/install/bootstrap.mjs',
  'ai/install/task-branch-guard.mjs',
];

const PRESERVE_TREE = [
  'ai',
  'AGENTS.md',
  '.cursor',
  'rules',
  '.gitignore',
];

const EXPECTED_CONSUMER_HEAD = '0a7328c9b8f117d8b02ce80ff65b0645d3303495';
const EXPECTED_ADK_HEAD = 'd5527d3121e84313ea070f517ed12ecfa921d6c3';
const EXPECTED_CONSUMER_BRANCH = 'dev';

/**
 * Probe whether the machine-local pinned consumer checkout is available.
 * Availability is separate from pin correctness:
 * - unavailable -> skip machine-pinned rehearsal tests with an explicit reason
 * - available -> keep assertBaselinePinned() hard failures when HEADs/branch mismatch
 */
function probeLocalRehearsalAvailability(root = consumerRoot) {
  if (!root || typeof root !== 'string') {
    return {
      available: false,
      reason: 'Local consumer rehearsal baseline unavailable: consumer root path is missing',
    };
  }
  if (!fs.existsSync(root)) {
    return {
      available: false,
      reason:
        'Local consumer rehearsal baseline unavailable at ' +
        root +
        ' (path does not exist on this machine)',
    };
  }
  let stat;
  try {
    stat = fs.statSync(root);
  } catch (err) {
    return {
      available: false,
      reason:
        'Local consumer rehearsal baseline unavailable at ' +
        root +
        ' (cannot stat path: ' +
        (err && err.message ? err.message : String(err)) +
        ')',
    };
  }
  if (!stat.isDirectory()) {
    return {
      available: false,
      reason:
        'Local consumer rehearsal baseline unavailable at ' +
        root +
        ' (path is not a directory)',
    };
  }
  const gitDir = spawnSync('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    encoding: 'utf8',
  });
  if (gitDir.status !== 0 || gitDir.stdout.trim() !== 'true') {
    return {
      available: false,
      reason:
        'Local consumer rehearsal baseline unavailable at ' +
        root +
        ' (not a readable git work tree)',
    };
  }
  return { available: true, reason: null };
}

const localRehearsalAvailability = probeLocalRehearsalAvailability();
const skipLocalRehearsal = localRehearsalAvailability.available
  ? false
  : localRehearsalAvailability.reason;

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function shaFile(file) {
  return sha256(fs.readFileSync(file));
}

function git(root, args, expected = 0) {
  const cmd = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  assert.equal(cmd.status, expected, cmd.stderr || cmd.stdout);
  return cmd.stdout.trim();
}

function normalizeJs(src) {
  let s = src.replace(/\r\n/g, '\n');
  s = s.replace(/\/\*[\s\S]*?\*\//g, '');
  s = s.replace(/(^|[^:\\])\/\/.*$/gm, '$1');
  s = s.replace(/['"`]/g, '"');
  s = s.replace(/,(\s*[\]}])/g, '$1');
  s = s.replace(/\s+/g, '');
  return s;
}

function write(root, relative, bytes) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
}

function copyTree(from, to) {
  fs.cpSync(from, to, { recursive: true });
}

function parseAgentsRegions(bytes) {
  const text = bytes.toString('utf8');
  const managedBegin = '<!-- ADK-MANAGED:BEGIN -->';
  const managedEnd = '<!-- ADK-MANAGED:END -->';
  const projectBegin = '<!-- ADK-PROJECT:BEGIN -->';
  const projectEnd = '<!-- ADK-PROJECT:END -->';
  const mb = text.indexOf(managedBegin);
  const me = text.indexOf(managedEnd);
  const pb = text.indexOf(projectBegin);
  const pe = text.indexOf(projectEnd);
  if (mb < 0 || me < 0 || pb < 0 || pe < 0) return null;
  if (!(mb < me && me < pb && pb < pe)) return null;
  const project = Buffer.from(text.slice(pb + projectBegin.length, pe));
  return { project };
}

function assertBaselinePinned() {
  // Hard pin checks: never convert mismatch into a skip.
  assert.equal(git(consumerRoot, ['rev-parse', '--abbrev-ref', 'HEAD']), EXPECTED_CONSUMER_BRANCH);
  assert.equal(git(consumerRoot, ['rev-parse', 'HEAD']), EXPECTED_CONSUMER_HEAD);
  assert.equal(git(sourceRoot, ['rev-parse', 'HEAD']), EXPECTED_ADK_HEAD);
}

function buildExactConsumerFixture(t) {
  assertBaselinePinned();
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'a132-vif-'));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));

  const backup = path.join(parent, 'backup');
  const target = path.join(parent, 'fixture');
  fs.mkdirSync(backup);
  fs.mkdirSync(target);

  for (const item of PRESERVE_TREE) {
    const src = path.join(consumerRoot, item);
    if (!fs.existsSync(src)) continue;
    copyTree(src, path.join(target, item));
  }

  // Preserve ten-path originals and conflict-report HEAD/WT separately.
  const tenBackup = path.join(backup, 'ten-paths');
  fs.mkdirSync(tenBackup, { recursive: true });
  const originalHashes = {};
  for (const rel of TEN) {
    const bytes = fs.readFileSync(path.join(consumerRoot, rel));
    write(tenBackup, rel, bytes);
    originalHashes[rel] = sha256(bytes);
  }

  const reportHead = spawnSync('git', ['-C', consumerRoot, 'show', 'HEAD:' + reportRel], { encoding: null });
  assert.equal(reportHead.status, 0);
  const reportHeadBytes = reportHead.stdout;
  const reportWtBytes = fs.readFileSync(path.join(consumerRoot, reportRel));
  write(backup, 'conflict-report.HEAD.json', reportHeadBytes);
  write(backup, 'conflict-report.WT.json', reportWtBytes);

  const agentsOriginal = fs.readFileSync(path.join(consumerRoot, agentsRel));
  write(backup, agentsRel, agentsOriginal);
  const profileOriginal = fs.readFileSync(path.join(consumerRoot, profileRel));
  write(backup, profileRel, profileOriginal);
  const profileMdOriginal = fs.readFileSync(path.join(consumerRoot, 'ai/project/profile.md'));
  write(backup, 'ai/project/profile.md', profileMdOriginal);
  const gitignoreOriginal = fs.readFileSync(path.join(consumerRoot, '.gitignore'));
  write(backup, '.gitignore', gitignoreOriginal);

  // Git index: track conflict report as in consumer, keep WT modified.
  git(target, ['init', '-q']);
  git(target, ['config', 'user.email', 'rehearsal@example.com']);
  git(target, ['config', 'user.name', 'A132 Rehearsal']);
  write(target, reportRel, reportHeadBytes);
  git(target, ['add', '--', reportRel, agentsRel, profileRel, '.gitignore']);
  // Add a subset of tree so ls-files can prove tracking; avoid huge add.
  git(target, ['add', '--', ...TEN]);
  git(target, ['commit', '-q', '-m', 'fixture baseline with tracked conflict report']);
  write(target, reportRel, reportWtBytes);

  return {
    parent,
    target,
    backup,
    originalHashes,
    agentsOriginal,
    profileOriginal,
    profileMdOriginal,
    gitignoreOriginal,
    reportHeadBytes,
    reportWtBytes,
    reportHeadHash: sha256(reportHeadBytes),
    reportWtHash: sha256(reportWtBytes),
  };
}

function appendMinimalRuntimeIgnores(target) {
  const rules = [
    '/.adk-transactions/',
    '/ai/install/update-journal.json',
    '/ai/install/conflict-report.json',
    '/ai/install/managed-state.json',
  ];
  const current = fs.readFileSync(path.join(target, '.gitignore'), 'utf8');
  const missing = rules.filter((line) => !current.split('\n').includes(line));
  if (missing.length) {
    fs.appendFileSync(path.join(target, '.gitignore'), '\n# ADK runtime (fixture rehearsal)\n' + missing.join('\n') + '\n');
  }
  return rules;
}

function ownerRestoreCanonicalTen(target) {
  for (const rel of TEN) {
    write(target, rel, fs.readFileSync(path.join(sourceRoot, rel)));
  }
}

function projectRegionBytes(agentsPath) {
  const parsed = parseAgentsRegions(fs.readFileSync(agentsPath));
  assert.ok(parsed, 'AGENTS.md must contain regions after migration');
  return parsed.project;
}


test('local rehearsal gate skips when baseline path is unavailable', () => {
  const missing = path.join(os.tmpdir(), 'adk-a132-missing-' + crypto.randomBytes(8).toString('hex'));
  const probe = probeLocalRehearsalAvailability(missing);
  assert.equal(probe.available, false);
  assert.equal(typeof probe.reason, 'string');
  assert.match(probe.reason, /unavailable/i);
  assert.match(probe.reason, /does not exist|not a readable git|not a directory/i);
  // Node test skip option must carry the explicit reason string, not a silent boolean.
  const skipOption = probe.available ? false : probe.reason;
  assert.equal(typeof skipOption, 'string');
  assert.equal(skipOption, probe.reason);
});

test('local rehearsal gate runs when expected baseline is present and matching', { skip: skipLocalRehearsal }, () => {
  const probe = probeLocalRehearsalAvailability(consumerRoot);
  assert.equal(probe.available, true);
  assert.equal(probe.reason, null);
  assert.equal(skipLocalRehearsal, false);
  // Pin assertions remain effective: mismatch would fail here, not skip.
  assertBaselinePinned();
});

test('local rehearsal gate does not skip when baseline exists but pins are incorrect', (t) => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'a132-gate-mismatch-'));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const fakeConsumer = path.join(parent, 'consumer');
  fs.mkdirSync(fakeConsumer);
  git(fakeConsumer, ['init', '-q']);
  git(fakeConsumer, ['config', 'user.email', 'gate@example.com']);
  git(fakeConsumer, ['config', 'user.name', 'Gate Test']);
  write(fakeConsumer, 'README.md', 'gate fixture\n');
  git(fakeConsumer, ['add', '--', 'README.md']);
  git(fakeConsumer, ['commit', '-q', '-m', 'gate fixture']);
  git(fakeConsumer, ['branch', '-M', 'main']);

  const probe = probeLocalRehearsalAvailability(fakeConsumer);
  assert.equal(probe.available, true, 'present git work tree must be treated as available');
  assert.equal(probe.reason, null);
  const skipOption = probe.available ? false : probe.reason;
  assert.equal(skipOption, false, 'must not skip when baseline is present but incorrect');

  const branch = git(fakeConsumer, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const head = git(fakeConsumer, ['rev-parse', 'HEAD']);
  assert.notEqual(branch, EXPECTED_CONSUMER_BRANCH);
  assert.notEqual(head, EXPECTED_CONSUMER_HEAD);
  assert.throws(
    () => {
      assert.equal(branch, EXPECTED_CONSUMER_BRANCH);
      assert.equal(head, EXPECTED_CONSUMER_HEAD);
    },
    /dev|0a7328c9/,
    'incorrect pins must fail assertions rather than skip',
  );
});

test('A1.3.2 baseline pins and SHA-256 preservation inventory', { skip: skipLocalRehearsal }, (t) => {
  const f = buildExactConsumerFixture(t);
  assert.equal(f.reportHeadHash, '4ca43a1ce04d943b37182c41f249a618845826ceb22cc19234d62d6c2d964e5a');
  assert.equal(f.reportWtHash, '13ead4a2efaaf2f415ea15d5cb67613f6bb19ce2af53241acf73951b4d73e3c5');
  assert.equal(sha256(f.agentsOriginal), 'ea0bd65d6864708a00e3ee3fdf4d031cf8efc1820e5461a742d01499ce909c33');
  assert.equal(sha256(f.profileOriginal), '68cd05997cb5899d90ac351e6c44e8e258016eb8609bdab21fda8baa041d6fdf');
  for (const rel of TEN) {
    assert.equal(f.originalHashes[rel], shaFile(path.join(f.backup, 'ten-paths', rel)));
    assert.notEqual(f.originalHashes[rel], shaFile(path.join(sourceRoot, rel)));
  }
  // Formatting-only verification for claimed paths.
  for (const rel of [
    'ai/discovery/discover.mjs',
    'ai/discovery/generate-profile.mjs',
    'ai/install/task-branch-guard.mjs',
  ]) {
    const a = normalizeJs(fs.readFileSync(path.join(f.backup, 'ten-paths', rel), 'utf8'));
    const b = normalizeJs(fs.readFileSync(path.join(sourceRoot, rel), 'utf8'));
    assert.equal(a, b, rel + ' must be formatting-only');
  }
});

test('A1.3.2 conflict scenario leaves managed files and profile untouched', { skip: skipLocalRehearsal }, (t) => {
  const f = buildExactConsumerFixture(t);
  const beforeProfile = fs.readFileSync(path.join(f.target, profileRel));
  const beforeTen = Object.fromEntries(TEN.map((rel) => [rel, fs.readFileSync(path.join(f.target, rel))]));
  const beforeAgents = fs.readFileSync(path.join(f.target, agentsRel));

  const result = install({ sourceRoot, targetRoot: f.target, update: true });
  assert.equal(result.migrationStatus, 'conflicts');
  assert.deepEqual([...result.conflicts].sort(), [...TEN].sort());
  assert.deepEqual(result.appliedOrder, []);
  assert.equal(fs.existsSync(path.join(f.target, receipt)), false);
  assert.deepEqual(fs.readFileSync(path.join(f.target, profileRel)), beforeProfile);
  assert.deepEqual(fs.readFileSync(path.join(f.target, agentsRel)), beforeAgents);
  for (const rel of TEN) {
    assert.deepEqual(fs.readFileSync(path.join(f.target, rel)), beforeTen[rel]);
  }
  // Occupied report is not overwritten; stdout/result is authoritative.
  assert.deepEqual(fs.readFileSync(path.join(f.target, reportRel)), f.reportWtBytes);
  assert.notEqual(result.migrationStatus, 'succeeded');
  assert.ok(result.reportPersistence);
  assert.notEqual(result.reportPersistence.status, 'persisted');
});

test('A1.3.2 successful migration after owner-approved canonical restore', { skip: skipLocalRehearsal }, (t) => {
  const f = buildExactConsumerFixture(t);
  appendMinimalRuntimeIgnores(f.target);
  ownerRestoreCanonicalTen(f.target);

  const first = install({ sourceRoot, targetRoot: f.target, update: true });
  assert.equal(first.migrationStatus, 'succeeded', JSON.stringify(first.errors));
  assert.equal(first.previousInstalledVersion, '1.3.0');
  assert.equal(first.newInstalledVersion, '2.0.0');
  assert.equal(first.branchBase, 'dev');
  assert.ok(fs.existsSync(path.join(f.target, receipt)));
  assert.ok(first.appliedOrder.includes(receipt));
  assert.ok(first.appliedOrder.includes(profileRel));
  assert.ok(first.appliedOrder.indexOf(receipt) < first.appliedOrder.indexOf(profileRel));

  const updatedProfile = JSON.parse(fs.readFileSync(path.join(f.target, profileRel), 'utf8'));
  assert.equal(updatedProfile.coreVersion, '2.0.0');
  assert.equal(updatedProfile.branch.base, 'dev');
  assert.deepEqual(updatedProfile.activeProfiles, ['angular-typescript', 'angular-html', 'angular-scss']);
  assert.deepEqual(updatedProfile.workflowCapabilities, ['handoff-v1', 'verification-gates-v1']);
  assert.equal(updatedProfile.project.name, 'afaqy-vi');

  // Canonical managed files installed.
  for (const rel of TEN) {
    assert.deepEqual(fs.readFileSync(path.join(f.target, rel)), fs.readFileSync(path.join(sourceRoot, rel)));
  }

  // AGENTS.md project region preserves original unmarked bytes.
  const project = projectRegionBytes(path.join(f.target, agentsRel));
  assert.deepEqual(project, f.agentsOriginal);

  // Conflict report WT preserved (path occupied).
  assert.deepEqual(fs.readFileSync(path.join(f.target, reportRel)), f.reportWtBytes);
  assert.equal(shaFile(path.join(f.backup, 'conflict-report.HEAD.json')), f.reportHeadHash);
  assert.equal(shaFile(path.join(f.backup, 'conflict-report.WT.json')), f.reportWtHash);

  // Project docs / cursor / profile.md preserved.
  assert.deepEqual(
    fs.readFileSync(path.join(f.target, 'ai/project/profile.md')),
    f.profileMdOriginal,
  );
  assert.ok(fs.existsSync(path.join(f.target, 'ai/project/docs/README.md')));
  assert.ok(fs.existsSync(path.join(f.target, '.cursor/settings.json')));

  // Idempotent retry.
  const second = install({ sourceRoot, targetRoot: f.target, update: true });
  assert.equal(second.migrationStatus, 'succeeded');
  assert.deepEqual(projectRegionBytes(path.join(f.target, agentsRel)), f.agentsOriginal);
  assert.deepEqual(
    JSON.parse(fs.readFileSync(path.join(f.target, profileRel), 'utf8')).activeProfiles,
    ['angular-typescript', 'angular-html', 'angular-scss'],
  );
});

test('A1.3.2 unrecognized modification still conflicts after restore of others', { skip: skipLocalRehearsal }, (t) => {
  const f = buildExactConsumerFixture(t);
  ownerRestoreCanonicalTen(f.target);
  // Introduce one unrecognized modification.
  write(f.target, 'ai/adapters/generic.md', 'unexpected consumer edit\n');
  const result = install({ sourceRoot, targetRoot: f.target, update: true });
  assert.equal(result.migrationStatus, 'conflicts');
  assert.ok(result.conflicts.includes('ai/adapters/generic.md'));
  assert.deepEqual(result.appliedOrder, []);
  assert.equal(fs.existsSync(path.join(f.target, receipt)), false);
  const profile = JSON.parse(fs.readFileSync(path.join(f.target, profileRel), 'utf8'));
  assert.equal(profile.coreVersion, '1.3.0');
  assert.equal(Object.hasOwn(profile, 'workflowCapabilities'), false);
});

test('A1.3.2 apply failure rolls back managed files and leaves no success receipt', { skip: skipLocalRehearsal }, (t) => {
  const f = buildExactConsumerFixture(t);
  ownerRestoreCanonicalTen(f.target);
  const beforeAgents = fs.readFileSync(path.join(f.target, agentsRel));
  const beforeProfile = fs.readFileSync(path.join(f.target, profileRel));
  const beforeReadme = fs.readFileSync(path.join(f.target, 'ai/README.md'));

  const failed = install({
    sourceRoot,
    targetRoot: f.target,
    update: true,
    failAfterApply: 1,
  });
  assert.ok(['failed', 'recovery-failed'].includes(failed.migrationStatus) || failed.rollback === true,
    JSON.stringify({ status: failed.migrationStatus, rollback: failed.rollback, errors: failed.errors }));
  assert.notEqual(failed.migrationStatus, 'succeeded');
  // No false success receipt authorizing a completed migration.
  if (failed.rollbackSucceeded !== false) {
    assert.equal(fs.existsSync(path.join(f.target, receipt)), false);
    assert.deepEqual(fs.readFileSync(path.join(f.target, profileRel)), beforeProfile);
  } else if (fs.existsSync(path.join(f.target, receipt))) {
    const profile = JSON.parse(fs.readFileSync(path.join(f.target, profileRel), 'utf8'));
    assert.equal(Object.hasOwn(profile, 'workflowCapabilities'), false);
  }
  assert.deepEqual(fs.readFileSync(path.join(f.target, agentsRel)), beforeAgents);

  // Retry successfully.
  ownerRestoreCanonicalTen(f.target);
  write(f.target, agentsRel, beforeAgents);
  write(f.target, profileRel, beforeProfile);
  write(f.target, 'ai/README.md', beforeReadme);
  const success = install({ sourceRoot, targetRoot: f.target, update: true });
  assert.equal(success.migrationStatus, 'succeeded', JSON.stringify(success.errors));
  assert.ok(fs.existsSync(path.join(f.target, receipt)));
  assert.deepEqual(projectRegionBytes(path.join(f.target, agentsRel)), f.agentsOriginal);
});

test('A1.3.2 runtime git exclusions without untracking conflict report', { skip: skipLocalRehearsal }, (t) => {
  const f = buildExactConsumerFixture(t);
  const rules = appendMinimalRuntimeIgnores(f.target);
  // --no-index verifies ignore rules even for already-tracked paths.
  for (const rel of [
    '.adk-transactions/lock/owner.json',
    'ai/install/update-journal.json',
    reportRel,
    receipt,
  ]) {
    assert.equal(git(f.target, ['check-ignore', '--no-index', '--', rel]), rel);
  }
  // Intended ADK source and nested similar names remain trackable.
  git(f.target, ['check-ignore', '--no-index', '--', 'ai/install/bootstrap.mjs', 'ai/project/docs/README.md'], 1);
  write(f.target, 'src/.adk-transactions/example.mjs', 'x\n');
  write(f.target, 'src/conflict-report.json', '{}\n');
  git(f.target, ['check-ignore', '--no-index', '--', 'src/.adk-transactions/example.mjs', 'src/conflict-report.json'], 1);

  // Already-tracked conflict report remains in the index (ignore alone does not untrack).
  const tracked = git(f.target, ['ls-files', '--', reportRel]);
  assert.equal(tracked, reportRel);
  // Default check-ignore skips tracked paths; that must not be mistaken for "not ignored".
  git(f.target, ['check-ignore', '--', reportRel], 1);
  assert.ok(rules.every((line) => fs.readFileSync(path.join(f.target, '.gitignore'), 'utf8').includes(line)));
});

test('A1.3.2 formatting-only discovery scripts behave after canonical replace', { skip: skipLocalRehearsal }, (t) => {
  const f = buildExactConsumerFixture(t);
  ownerRestoreCanonicalTen(f.target);
  // Syntax check.
  for (const rel of [
    'ai/discovery/discover.mjs',
    'ai/discovery/generate-profile.mjs',
    'ai/install/task-branch-guard.mjs',
  ]) {
    const check = spawnSync(process.execPath, ['--check', path.join(f.target, rel)], { encoding: 'utf8' });
    assert.equal(check.status, 0, check.stderr);
  }
  // discover CLI dry behavior against fixture root with package.json stub.
  write(f.target, 'package.json', JSON.stringify({ name: 'afaqy-vi', dependencies: { '@angular/core': '17.3.0' } }, null, 2) + '\n');
  write(f.target, 'angular.json', '{}\n');
  write(f.target, 'package-lock.json', '{}\n');
  const discover = spawnSync(
    process.execPath,
    [path.join(f.target, 'ai/discovery/discover.mjs'), '--cli', '--root', f.target],
    { encoding: 'utf8' },
  );
  assert.equal(discover.status, 0, discover.stderr);
  const report = JSON.parse(discover.stdout);
  assert.ok(report.verified || report.inferred || report.unknown);
});

test('A1.3.2 real consumer checkout remains unchanged', { skip: skipLocalRehearsal }, () => {
  assert.equal(git(consumerRoot, ['rev-parse', '--abbrev-ref', 'HEAD']), 'dev');
  assert.equal(git(consumerRoot, ['rev-parse', 'HEAD']), EXPECTED_CONSUMER_HEAD);
  const status = git(consumerRoot, ['status', '--porcelain=v1']);
  assert.match(status, /^\s*M ai\/install\/conflict-report\.json$/m);
  assert.equal(shaFile(path.join(consumerRoot, agentsRel)), 'ea0bd65d6864708a00e3ee3fdf4d031cf8efc1820e5461a742d01499ce909c33');
  assert.equal(shaFile(path.join(consumerRoot, profileRel)), '68cd05997cb5899d90ac351e6c44e8e258016eb8609bdab21fda8baa041d6fdf');
  assert.equal(shaFile(path.join(consumerRoot, '.gitignore')), 'b6d9457f1d7ad949a8a4f56db99e217174abbd71b3347daa983a79267ceba001');
  assert.equal(shaFile(path.join(consumerRoot, reportRel)), '13ead4a2efaaf2f415ea15d5cb67613f6bb19ce2af53241acf73951b4d73e3c5');
});
