import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import {
  AGENTS_MANDATORY_PHRASES,
  AGENTS_MANAGED_BEGIN,
  AGENTS_MANAGED_END,
  AGENTS_MAX_LENGTH,
  AGENTS_PROJECT_BEGIN,
  AGENTS_PROJECT_END,
  OFFICIAL_UNMARKED_AGENTS_BODIES,
  agentsExceedsMaxLength,
  agentsPolicyLength,
  composeAgentsFile,
  containsMandatoryPhrases,
  managedRegionContainsMandatoryPhrases,
  parseAgentsRegions,
  splitOfficialAgents,
} from './lib/agents-md.mjs';
import { discover } from './discovery/discover.mjs';
import { generateProfile } from './discovery/generate-profile.mjs';
import { detectTargetBaseBranch, install } from './install/bootstrap.mjs';
import {
  adapterStatesApprovalHardLock,
  classifyCheck,
  compareProfileToDiscovery,
  interpretCommitApproval,
  reviewProposal,
  shouldPrepareCommitProposal,
  validateCommitMessage,
} from './lib/policy.mjs';
import {
  analyzePastedStory,
  claimedGitSucceeded,
  classifyStoryInput,
  coreFallbackBranchName,
  planBranchPreparation,
  reconcileBaseDiscovery,
  resolveBaseBranch,
  resolveBranchName,
  storyAllowsWorkflow,
  validateBranchNameWithGit,
  verifyConfiguredBase,
} from './lib/task-input.mjs';

function write(root, relative, contents) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
}

function git(cwd, args) {
  return spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'kit-test',
      GIT_AUTHOR_EMAIL: 'kit-test@example.test',
      GIT_COMMITTER_NAME: 'kit-test',
      GIT_COMMITTER_EMAIL: 'kit-test@example.test',
    },
  });
}

function gitBytes(cwd, args) {
  return spawnSync('git', args, {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'kit-test',
      GIT_AUTHOR_EMAIL: 'kit-test@example.test',
      GIT_COMMITTER_NAME: 'kit-test',
      GIT_COMMITTER_EMAIL: 'kit-test@example.test',
    },
  });
}

function initOriginHead(root, defaultBranch, checkoutBranch = 'feature') {
  fs.mkdirSync(root, { recursive: true });
  git(root, ['init', '-q']);
  git(root, ['commit', '--allow-empty', '-q', '-m', 'init']);
  git(root, ['checkout', '-B', checkoutBranch, '-q']);
  git(root, ['update-ref', 'refs/remotes/origin/' + defaultBranch, 'HEAD']);
  git(root, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/' + defaultBranch]);
}

const jiraProfile = {
  commits: {
    headerPattern: '^([a-z]+)\\(([^(),\\n]+), ([a-z][a-z0-9]*-\\d+)\\)(!)?: (\\S.*)$',
    ticketRequired: true,
    bodyRequired: true,
    types: ['feat', 'fix', 'docs', 'test', 'refactor', 'perf', 'build', 'ci', 'style', 'chore', 'revert'],
  },
};

const linearProfile = {
  commits: {
    headerPattern: '^([a-z]+)\\(([^(),\\n]+), (lin-\\d+)\\)(!)?: (\\S.*)$',
    ticketRequired: true,
    bodyRequired: true,
    types: ['feat', 'fix', 'docs'],
  },
};

const noTicketProfile = {
  commits: {
    headerPattern: '^([a-z]+)\\(([^(),\\n]+)\\)(!)?: (\\S.*)$',
    ticketRequired: false,
    bodyRequired: true,
    types: ['docs', 'fix'],
  },
};

const historicalUpgradeFixtures = [
  ['1.3.0', 'aee9b2b'], ['1.2.0', 'ce57ec1'], ['1.2.0', '22f8769'], ['1.2.0', '581a5af'], ['1.2.0', '7692467'],
];

export function checkPortabilityHistory(sourceRoot) {
  const missing = historicalUpgradeFixtures
    .map(([, commit]) => commit)
    .filter((commit) => git(sourceRoot, ['cat-file', '-e', commit + '^{commit}']).status !== 0);
  if (!missing.length) return true;
  console.error('SELF-TEST REQUIRES GIT HISTORY: run --self-test from a Kit source Git checkout with the historical upgrade fixtures.');
  console.error('Missing commits: ' + missing.join(', ') + '. Use a full source clone or fetch the required history.');
  return false;
}

export function runPortabilitySelfTest(sourceRoot) {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-portability-'));
  const kitVersion = JSON.parse(fs.readFileSync(path.join(sourceRoot, 'package.json'), 'utf8')).version;
  let failed = false;

  function check(name, actual, expected) {
    const passed = actual === expected;
    console.log('PORTABILITY', name, 'EXPECTED=' + expected, 'ACTUAL=' + actual, passed ? 'PASS' : 'FAIL');
    if (!passed) failed = true;
  }

  function sha256(value) {
    return crypto.createHash('sha256').update(value).digest('hex');
  }

  function downgradeProfile(root) {
    const profile = JSON.parse(fs.readFileSync(path.join(root, 'ai', 'project', 'profile.json'), 'utf8'));
    profile.coreVersion = '1.1.0';
    delete profile.workflowCapabilities;
    write(root, 'ai/project/profile.json', JSON.stringify(profile, null, 2) + '\n');
  }

  function materializeLegacy(targetRoot, version, commit) {
    const legacySource = targetRoot + '-kit-source';
    fs.mkdirSync(legacySource, { recursive: true });
    const names = git(sourceRoot, ['ls-tree', '-r', '--name-only', commit]);
    if (names.status !== 0) throw new Error('unable to list historical snapshot ' + commit);
    for (const relative of names.stdout.trim().split(/\r?\n/).filter(Boolean)) {
      const shown = gitBytes(sourceRoot, ['show', commit + ':' + relative]);
      if (shown.status !== 0) throw new Error('unable to read historical snapshot file ' + commit + ':' + relative);
      write(legacySource, relative, shown.stdout);
    }
    write(targetRoot, 'package.json', JSON.stringify({ name: 'legacy-consumer-' + commit }) + '\n');
    const historicalInstaller = spawnSync(
      process.execPath,
      [path.join(legacySource, 'ai', 'install', 'bootstrap.mjs'), '--source', legacySource, '--target', targetRoot],
      { encoding: 'utf8' }
    );
    if (historicalInstaller.status !== 0) {
      throw new Error('historical installer failed for ' + commit + ': ' + historicalInstaller.stderr);
    }
    const profilePath = path.join(targetRoot, 'ai', 'project', 'profile.json');
    if (fs.existsSync(profilePath)) {
      const profile = JSON.parse(fs.readFileSync(profilePath, 'utf8'));
      profile.coreVersion = version;
      delete profile.workflowCapabilities;
      write(targetRoot, 'ai/project/profile.json', JSON.stringify(profile, null, 2) + '\n');
    }
  }

  try {
    const angularRoot = path.join(parent, 'angular-jira');
    write(
      angularRoot,
      'package.json',
      JSON.stringify({
        name: 'sample-web',
        dependencies: { '@angular/core': '17.3.0' },
        scripts: { test: 'jest', lint: 'ng lint', build: 'ng build', start: 'ng serve' },
      })
    );
    write(angularRoot, 'package-lock.json', '{}\n');
    write(angularRoot, 'angular.json', '{}\n');
    write(angularRoot, 'README.md', '# Sample\n\nNo tracker is declared here.\n');
    const angularReport = discover(angularRoot);
    const angularFrameworks = angularReport.verified.find((item) => item.key === 'frameworks');
    const angularManager = angularReport.verified.find((item) => item.key === 'packageManager');
    check(
      'jira-angular-repo-detects-angular-and-npm',
      Boolean(angularFrameworks?.value?.includes('angular') && angularManager?.value === 'npm'),
      true
    );
    check(
      'jira-angular-repo-does-not-infer-jira',
      angularReport.verified.some((item) => item.key === 'tickets.provider') ||
        angularReport.inferred.some((item) => item.value === 'jira'),
      false
    );
    check('story-url-mode', classifyStoryInput({ url: 'https://example.test/browse/TKT-10' }).mode, 'url');
    check('story-id-mode', classifyStoryInput({ ticketId: 'tkt-10' }).mode, 'id');
    const pastedComplete =
      'As a user I must see the save button enabled after valid input.\n\nAcceptance criteria:\n- The save button is enabled when the form is valid.';
    check('pasted-story-mode', classifyStoryInput({ pastedText: pastedComplete }).mode, 'pasted');
    check('pasted-story-allows-workflow', storyAllowsWorkflow({ pastedText: pastedComplete }, jiraProfile).ok, true);
    check(
      'pasted-story-does-not-require-ticket',
      storyAllowsWorkflow({ pastedText: pastedComplete }, { tickets: { required: true, provider: 'jira' } }).ok,
      true
    );
    const incompleteStory = 'Please fix the form.';
    check('ambiguous-story-asks', analyzePastedStory(incompleteStory).ask, true);
    check('ambiguous-story-does-not-invent-ac', analyzePastedStory(incompleteStory).inventedAcceptance, false);

    const configuredHyphenProfile = {
      project: { name: 'sample-web' },
      branch: {
        base: 'dev',
        feature: 'feat/<project-name>-<ticket-id>-<short-kebab-summary>',
        ticketlessFeature: 'feat/<project-name>-<short-kebab-summary>',
      },
    };
    check(
      'configured-ticketed-convention-accepted',
      resolveBranchName({
        profile: configuredHyphenProfile,
        ticketId: 'tkt-10',
        taskType: 'feature',
        summary: 'save button state',
      }).name,
      'feat/sample-web-tkt-10-save-button-state'
    );
    check(
      'configured-hyphen-ticketless-convention-accepted',
      resolveBranchName({
        profile: configuredHyphenProfile,
        ticketId: null,
        taskType: 'feature',
        summary: 'save button state',
      }).name,
      'feat/sample-web-save-button-state'
    );
    const canonicalFallback = coreFallbackBranchName({
      projectName: 'sample-web',
      ticketId: null,
      kind: 'feature',
      summary: 'save button state',
    });
    check('canonical-ticketless-feature-fallback', canonicalFallback.name, 'feat/sample-web/save-button-state');
    check(
      'canonical-ticketless-fallback-rejects-hyphen',
      canonicalFallback.name === 'feat/sample-web-save-button-state',
      false
    );
    check(
      'canonical-ticketless-fallback-rejects-bare-slug',
      canonicalFallback.name === 'feat/save-button-state',
      false
    );
    check(
      'canonical-ticketless-bug-fallback',
      coreFallbackBranchName({
        projectName: 'inventory-api',
        ticketId: null,
        kind: 'bug',
        summary: 'empty file validation',
      }).name,
      'fix/inventory-api/empty-file-validation'
    );
    check(
      'missing-project-name-stays-unresolved',
      coreFallbackBranchName({ projectName: 'unknown', ticketId: null, kind: 'feature', summary: 'save button state' })
        .reason,
      'unknown-project-name'
    );
    check(
      'missing-project-name-does-not-invent-task',
      coreFallbackBranchName({ projectName: null, ticketId: null, kind: 'feature', summary: 'save button state' })
        .name ?? '',
      ''
    );
    const sampleTicketless = {
      project: { name: 'sample-app' },
      tickets: { idPattern: '^tkt-\\d+$' },
      branch: {
        base: 'dev',
        feature: 'feat/tkt-<number>/<short-kebab-summary>',
        bug: 'fix/tkt-<number>/<short-kebab-summary>',
        ticketlessFeature: 'feat/sample-app/<short-kebab-summary>',
        ticketlessBug: 'fix/sample-app/<short-kebab-summary>',
      },
    };
    check(
      'sample-ticketless-feature-template',
      resolveBranchName({ profile: sampleTicketless, ticketId: null, taskType: 'feature', summary: 'dynamic theme' })
        .name,
      'feat/sample-app/dynamic-theme'
    );
    check(
      'sample-ticketless-bug-template',
      resolveBranchName({ profile: sampleTicketless, ticketId: null, taskType: 'bug', summary: 'empty file validation' })
        .name,
      'fix/sample-app/empty-file-validation'
    );
    check(
      'sample-ticketed-template-accepted',
      resolveBranchName({ profile: sampleTicketless, ticketId: 'tkt-10', taskType: 'feature', summary: 'dynamic theme' })
        .name,
      'feat/tkt-10/dynamic-theme'
    );
    check(
      'fabricated-ticket-id-rejected',
      resolveBranchName({
        profile: sampleTicketless,
        ticketId: 'made-up-1',
        taskType: 'feature',
        summary: 'dynamic theme',
      }).reason,
      'unverified-ticket-id'
    );
    check(
      'core-fallback-when-no-template',
      resolveBranchName({
        profile: { project: { name: 'customer-portal' }, branch: { base: 'main' } },
        ticketId: null,
        taskType: 'feature',
        summary: 'export reports',
      }).name,
      'feat/customer-portal/export-reports'
    );
    check('base-configured-dev', resolveBaseBranch({ branch: { base: 'dev' } }).name, 'dev');
    check('base-configured-develop', resolveBaseBranch({ branch: { base: 'develop' } }).name, 'develop');
    check('base-configured-main', resolveBaseBranch({ branch: { base: 'main' } }).name, 'main');
    check('base-unknown-asks', resolveBaseBranch({ branch: { base: 'unknown' } }).reason, 'unknown-base');
    check('base-missing-asks', resolveBaseBranch({ branch: {} }).reason, 'missing-base');
    check('base-missing-has-no-fallback-name', resolveBaseBranch({ branch: {} }).name ?? null, null);
    check('base-invalid-ref-rejected', resolveBaseBranch({ branch: { base: 'dev..x' } }).reason, 'invalid-ref');
    check(
      'unavailable-base-is-not-verified',
      verifyConfiguredBase({ configured: 'develop', localBranches: ['dev'], remoteBranches: [] }).verified,
      false
    );
    check(
      'available-base-is-verified',
      verifyConfiguredBase({ configured: 'dev', localBranches: ['dev'], remoteBranches: ['origin/develop'] }).verified,
      true
    );
    const unresolvedBase = reconcileBaseDiscovery({ configured: 'dev', discovered: 'develop' });
    check('discovery-conflict-keeps-configured-base', unresolvedBase.keep, 'dev');
    check('discovery-conflict-does-not-overwrite-base', unresolvedBase.overwrite, false);
    check('discovery-conflict-is-reported', unresolvedBase.conflict, true);
    const acceptedRef = validateBranchNameWithGit('feat/sample-app/dynamic-theme');
    check('git-accepts-path-segment-branch', acceptedRef.checked && acceptedRef.valid, true);
    for (const [label, sample] of [
      ['git-rejects-double-dot', 'feat/foo..bar'],
      ['git-rejects-at-brace', 'feat/foo@{bar'],
      ['git-rejects-lock-suffix', 'feat/name.lock'],
      ['git-rejects-space', 'feat/has space'],
      ['git-rejects-tilde', 'feat/has~tilde'],
      ['git-rejects-empty-segment', 'feat//double'],
    ]) {
      const ref = validateBranchNameWithGit(sample);
      check(label, ref.checked && ref.valid === false, true);
    }
    check(
      'invalid-ref-blocks-preparation',
      planBranchPreparation({
        currentBranch: 'dev',
        statusShort: '',
        intendedName: 'feat/foo..bar',
        localBranches: [],
        base: 'dev',
      }).reason,
      'invalid-ref'
    );
    check(
      'no-tracker-branch-without-invented-id',
      resolveBranchName({
        profile: {
          project: { name: 'lib' },
          branch: { base: 'main', ticketlessFeature: 'feat/<short-kebab-summary>' },
          tickets: { provider: 'none' },
        },
        ticketId: null,
        taskType: 'feature',
        summary: 'add cache',
      }).name.includes('vdx'),
      false
    );

    check(
      'resume-existing-task-branch',
      planBranchPreparation({
        currentBranch: 'dev',
        statusShort: '',
        intendedName: 'feat/save-button-state',
        localBranches: ['feat/save-button-state'],
        remoteBranches: [],
        base: 'dev',
        existingBelongsToTask: true,
      }).action,
      'resume-existing'
    );
    check(
      'unrelated-dirty-tree-asks',
      planBranchPreparation({
        currentBranch: 'feat/other-work',
        statusShort: ' M src/app.ts',
        intendedName: 'feat/save-button-state',
        localBranches: [],
        base: 'dev',
        dirtyUnrelated: true,
      }).action,
      'ask'
    );
    check(
      'branch-name-collision-asks',
      planBranchPreparation({
        currentBranch: 'dev',
        statusShort: '',
        intendedName: 'feat/save-button-state',
        localBranches: ['feat/save-button-state'],
        base: 'dev',
        existingBelongsToTask: false,
      }).reason,
      'branch-name-collision'
    );
    check(
      'unknown-base-asks',
      planBranchPreparation({
        currentBranch: 'feature-x',
        statusShort: '',
        intendedName: 'feat/save-button-state',
        localBranches: [],
        base: 'unknown',
      }).reason,
      'unknown-base'
    );
    check(
      'unverified-git-claim-rejected',
      claimedGitSucceeded({
        commandRan: true,
        exitCode: 0,
        verifiedBranch: 'dev',
        expectedBranch: 'feat/save-button-state',
      }),
      false
    );
    check(
      'verified-git-claim-accepted',
      claimedGitSucceeded({
        commandRan: true,
        exitCode: 0,
        verifiedBranch: 'feat/save-button-state',
        expectedBranch: 'feat/save-button-state',
      }),
      true
    );

    check(
      'jira-profile-accepts-its-ticket-header',
      validateCommitMessage('fix(form, tkt-10): tighten validation\n\nExplain the form change.\n', jiraProfile)
        .length === 0,
      true
    );
    check(
      'jira-profile-ticketless-fallback',
      validateCommitMessage('fix(form): tighten validation\n\nExplain the form change.\n', jiraProfile, {
        hasTicket: false,
      }).length === 0,
      true
    );

    check(
      'other-tracker-accepts-its-id',
      validateCommitMessage('fix(form, lin-10): tighten validation\n\nExplain the form change.\n', linearProfile)
        .length === 0,
      true
    );
    check(
      'other-tracker-rejects-unrelated-prefix',
      validateCommitMessage('fix(form, tkt-10): tighten validation\n\nExplain the form change.\n', linearProfile)
        .length > 0,
      true
    );

    check(
      'no-tracker-accepts-header-without-ticket',
      validateCommitMessage('docs(readme): document setup\n\nDocument the setup.\n', noTicketProfile).length === 0,
      true
    );
    check(
      'no-tracker-rejects-invented-ticket-header',
      validateCommitMessage('docs(readme, tkt-10): document setup\n\nDocument the setup.\n', noTicketProfile).length >
        0,
      true
    );

    const pythonRoot = path.join(parent, 'python-poetry');
    write(pythonRoot, 'pyproject.toml', '[tool.poetry]\nname = "sample"\n');
    write(pythonRoot, 'poetry.lock', '# lock\n');
    write(pythonRoot, 'README.md', '# Sample\n');
    const pythonReport = discover(pythonRoot);
    check(
      'python-poetry-manager',
      pythonReport.verified.find((item) => item.key === 'packageManager')?.value ?? '',
      'poetry'
    );
    check(
      'python-repo-does-not-emit-npm-commands',
      pythonReport.verified.some((item) => String(item.value).startsWith('npm ')),
      false
    );
    check(
      'python-repo-does-not-infer-angular',
      pythonReport.verified.some((item) => item.key === 'frameworks' && item.value.includes('angular')),
      false
    );

    check(
      'pre-existing-file-blocks-proposal',
      reviewProposal({
        groupFiles: ['src/app.ts', 'notes.md'],
        taskOwned: ['src/app.ts'],
        preExisting: ['notes.md'],
      }).accept,
      false
    );

    const conflictRoot = path.join(parent, 'conflict-instructions');
    write(conflictRoot, 'package.json', JSON.stringify({ name: 'conflict', scripts: { test: 'jest' } }));
    write(conflictRoot, 'package-lock.json', '{}\n');
    write(conflictRoot, 'README.md', 'Package manager: pnpm\n');
    const conflictReport = discover(conflictRoot);
    check(
      'conflicting-readme-and-lockfile',
      conflictReport.conflicts.some((item) => item.key === 'packageManager'),
      true
    );
    write(conflictRoot, 'README.md', '# Missing agent instructions\n');
    fs.rmSync(path.join(conflictRoot, 'AGENTS.md'), { force: true });
    const missingInstructions = discover(conflictRoot);
    check(
      'missing-agent-instructions-stay-unknown',
      missingInstructions.unknown.some((item) => item.key === 'agentInstructions'),
      true
    );

    const cursorAdapter = fs.readFileSync(path.join(sourceRoot, 'ai', 'adapters', 'cursor.md'), 'utf8');
    check('adapter-documents-missing-hard-lock', adapterStatesApprovalHardLock(cursorAdapter), true);
    check(
      'adapter-false-guarantee-is-not-a-hard-lock',
      adapterStatesApprovalHardLock('This tool automatically guarantees approval before staging.'),
      false
    );

    const oneGroup = interpretCommitApproval('Approve g1 only.', ['g1', 'g2']);
    check('approve-one-group', oneGroup.approved.join(','), 'g1');
    check('unapproved-group-excluded', oneGroup.approved.includes('g2'), false);

    check(
      'explicit-no-commit-skips-proposal',
      shouldPrepareCommitProposal('Please implement this and do not commit.'),
      false
    );
    check('explicit-no-commit-approves-nothing', interpretCommitApproval('do not commit', ['g1', 'g2']).action, 'skip');

    check(
      'unrelated-preexisting-file',
      reviewProposal({
        groupFiles: ['src/owned.ts', 'src/user-notes.ts'],
        taskOwned: ['src/owned.ts'],
        preExisting: ['src/user-notes.ts'],
      }).blocked.join(','),
      'src/user-notes.ts'
    );

    check(
      'unknown-command-is-not-passed',
      classifyCheck({ applicable: true, commandKnown: false, toolAvailable: true, executed: false }).passed,
      false
    );
    check(
      'unavailable-tool-is-not-passed',
      classifyCheck({ applicable: true, commandKnown: true, toolAvailable: false, executed: false }).status,
      'BLOCKED'
    );
    check(
      'inactive-stack-check-is-not-applicable',
      classifyCheck({ applicable: false, reason: 'python profile is not active' }).status,
      'NOT APPLICABLE'
    );

    const drifted = compareProfileToDiscovery(
      { packageManager: 'poetry', tickets: { provider: 'linear' } },
      { verified: [{ key: 'packageManager', value: 'npm' }] }
    );
    check('profile-discovery-conflict', drifted.conflicts.length > 0, true);
    check('profile-discovery-conflict-does-not-overwrite', drifted.autoOverwrite, false);

    const conflicted = path.join(parent, 'conflicted-install');
    fs.mkdirSync(conflicted);
    write(conflicted, 'AGENTS.md', '# User instructions\nDo not replace this file.\n');
    const first = install({ sourceRoot, targetRoot: conflicted });
    check('bootstrap-preserves-different-agents-file', first.conflicts.includes('AGENTS.md'), true);
    check(
      'bootstrap-does-not-overwrite-user-file',
      fs.readFileSync(path.join(conflicted, 'AGENTS.md'), 'utf8').includes('Do not replace this file.'),
      true
    );

    const installed = path.join(parent, 'installed');
    fs.mkdirSync(installed);
    write(installed, 'README.md', '# Existing\n');
    write(installed, 'src/main.ts', 'export const value = 1;\n');
    write(installed, 'package.json', '{"name":"plain-ts"}\n');
    const clean = install({ sourceRoot, targetRoot: installed });
    check('clean-bootstrap-has-no-conflicts', clean.conflicts.length, 0);
    const installedProfile = JSON.parse(fs.readFileSync(path.join(installed, 'ai', 'project', 'profile.json'), 'utf8'));
    check('bootstrap-writes-unknown-profile', installedProfile.tickets.provider, 'unknown');
    check('fresh-install-enables-handoff', installedProfile.workflowCapabilities.includes('handoff-v1'), true);
    check('fresh-install-enables-verification-gates', installedProfile.workflowCapabilities.includes('verification-gates-v1'), true);
    check('fresh-install-writes-managed-state', fs.existsSync(path.join(installed, 'ai', 'install', 'managed-state.json')), true);
    for (const field of [
      'previousInstalledVersion', 'newInstalledVersion', 'filesAdded', 'filesUpdated', 'filesPreserved',
      'conflicts', 'migrationStatus', 'manualActions',
    ]) check('fresh-install-report-field-' + field, Object.prototype.hasOwnProperty.call(clean, field), true);
    check('fresh-install-activates-profile-last', clean.appliedOrder.at(-1), 'ai/project/profile.json');
    check(
      'fresh-install-writes-receipt-before-profile',
      clean.appliedOrder.indexOf('ai/install/managed-state.json') < clean.appliedOrder.indexOf('ai/project/profile.json'),
      true
    );
    check('bootstrap-does-not-copy-source-base', installedProfile.branch.base, 'unknown');
    check('bootstrap-does-not-copy-source-name', installedProfile.project.name, 'unknown');
    check('bootstrap-writes-kit-version', installedProfile.coreVersion, kitVersion);
    check('no-angular-profiles-report', JSON.stringify(clean.angularCursorRulesCopied), '[]');
    check(
      'no-angular-profiles-omits-typescript-rule',
      fs.existsSync(path.join(installed, '.cursor', 'rules', 'angular-typescript.mdc')),
      false
    );
    check(
      'no-angular-profiles-omits-html-rule',
      fs.existsSync(path.join(installed, '.cursor', 'rules', 'ui-html.mdc')),
      false
    );
    check(
      'no-angular-profiles-omits-scss-rule',
      fs.existsSync(path.join(installed, '.cursor', 'rules', 'ui-scss.mdc')),
      false
    );
    check(
      'non-angular-target-keeps-generic-cursor-rule',
      fs.existsSync(path.join(installed, '.cursor', 'rules', 'git-and-delivery.mdc')),
      true
    );
    check(
      'non-angular-target-keeps-minimal-implementation-cursor-rule',
      fs.existsSync(path.join(installed, '.cursor', 'rules', 'minimal-implementation.mdc')),
      true
    );
    const repeated = install({ sourceRoot, targetRoot: installed });
    const repeatedProfile = JSON.parse(fs.readFileSync(path.join(installed, 'ai', 'project', 'profile.json'), 'utf8'));
    check('repeated-install-has-no-new-conflicts', repeated.conflicts.length, 0);
    check('repeated-install-has-no-copy-errors', repeated.errors.length, 0);
    check('repeated-install-keeps-unknown-base', repeatedProfile.branch.base, 'unknown');
    check('repeated-install-leaves-existing-profile', repeated.profileAction, 'left-existing');
    check('repeated-install-has-no-updates', JSON.stringify(repeated.updated), '[]');

    const originMainRoot = path.join(parent, 'origin-head-main');
    write(originMainRoot, 'README.md', '# app\n');
    write(originMainRoot, 'package.json', JSON.stringify({ name: 'origin-main-app', scripts: { test: 'node --test' } }) + '\n');
    write(originMainRoot, 'package-lock.json', '{}\n');
    initOriginHead(originMainRoot, 'main', 'feature');
    check(
      'bootstrap-origin-head-checkout-is-not-base',
      git(originMainRoot, ['branch', '--show-current']).stdout.trim(),
      'feature'
    );
    const originMainInstall = install({ sourceRoot, targetRoot: originMainRoot });
    const originMainProfile = JSON.parse(
      fs.readFileSync(path.join(originMainRoot, 'ai', 'project', 'profile.json'), 'utf8')
    );
    check('bootstrap-origin-head-main', originMainProfile.branch.base, 'main');
    check('bootstrap-origin-head-main-report', originMainInstall.branchBase, 'main');
    check('bootstrap-origin-head-main-no-ticketless-feature', originMainProfile.branch.ticketlessFeature == null, true);
    const generatedOriginMain = generateProfile({ root: originMainRoot });
    check('generate-preserves-origin-head-base', generatedOriginMain.profile.branch.base, 'main');
    check('generate-origin-head-wrote', generatedOriginMain.wrote, true);

    const originDevRoot = path.join(parent, 'origin-head-dev');
    write(originDevRoot, 'README.md', '# app\n');
    initOriginHead(originDevRoot, 'dev', 'feature');
    const originDevInstall = install({ sourceRoot, targetRoot: originDevRoot });
    const originDevProfile = JSON.parse(
      fs.readFileSync(path.join(originDevRoot, 'ai', 'project', 'profile.json'), 'utf8')
    );
    check('bootstrap-origin-head-dev', originDevProfile.branch.base, 'dev');
    check('bootstrap-origin-head-dev-report', originDevInstall.branchBase, 'dev');

    const missingHeadRoot = path.join(parent, 'missing-origin-head');
    write(missingHeadRoot, 'README.md', '# app\n');
    git(missingHeadRoot, ['init', '-q']);
    git(missingHeadRoot, ['commit', '--allow-empty', '-q', '-m', 'init']);
    const missingHeadInstall = install({ sourceRoot, targetRoot: missingHeadRoot });
    const missingHeadProfile = JSON.parse(
      fs.readFileSync(path.join(missingHeadRoot, 'ai', 'project', 'profile.json'), 'utf8')
    );
    check('bootstrap-missing-origin-head', missingHeadProfile.branch.base, 'unknown');
    check('bootstrap-missing-origin-head-report', missingHeadInstall.branchBase, 'unknown');
    check('detect-missing-origin-head', detectTargetBaseBranch(missingHeadRoot), 'unknown');
    check('detect-no-git', detectTargetBaseBranch(installed), 'unknown');

    const customBaseRoot = path.join(parent, 'custom-base-reinstall');
    write(
      customBaseRoot,
      'ai/project/profile.json',
      JSON.stringify({
        project: { name: 'kept' },
        branch: { base: 'release', ticketlessFeature: 'feat/<short-kebab-summary>' },
        activeProfiles: [],
      }) + '\n'
    );
    initOriginHead(customBaseRoot, 'dev', 'feature');
    const customInstall = install({ sourceRoot, targetRoot: customBaseRoot });
    const customProfile = JSON.parse(
      fs.readFileSync(path.join(customBaseRoot, 'ai', 'project', 'profile.json'), 'utf8')
    );
    check('reinstall-keeps-custom-base', customProfile.branch.base, 'release');
    check(
      'reinstall-keeps-ticketless-feature',
      customProfile.branch.ticketlessFeature,
      'feat/<short-kebab-summary>'
    );
    check('reinstall-custom-base-action', customInstall.profileAction, 'left-existing');

    const keepMainRoot = path.join(parent, 'keep-main-reinstall');
    write(keepMainRoot, 'ai/project/profile.json', JSON.stringify({ branch: { base: 'main' } }) + '\n');
    initOriginHead(keepMainRoot, 'dev', 'feature');
    install({ sourceRoot, targetRoot: keepMainRoot });
    check(
      'reinstall-keeps-existing-main',
      JSON.parse(fs.readFileSync(path.join(keepMainRoot, 'ai', 'project', 'profile.json'), 'utf8')).branch.base,
      'main'
    );

    const refreshUnknownMainRoot = path.join(parent, 'refresh-unknown-main');
    write(
      refreshUnknownMainRoot,
      'ai/project/profile.json',
      JSON.stringify({
        project: { name: 'kept-unknown', type: 'frontend-web' },
        packageManager: 'npm',
        tickets: { provider: 'none', required: false },
        branch: {
          base: 'unknown',
          ticketlessFeature: 'feat/<short-kebab-summary>',
          ticketlessBug: 'fix/<short-kebab-summary>',
          ticketlessRefactor: 'refactor/<short-kebab-summary>',
          ticketlessDocs: 'docs/<short-kebab-summary>',
        },
        activeProfiles: ['node'],
      }) + '\n'
    );
    initOriginHead(refreshUnknownMainRoot, 'main', 'feature');
    const refreshUnknownMain = install({ sourceRoot, targetRoot: refreshUnknownMainRoot });
    const refreshedMainProfile = JSON.parse(
      fs.readFileSync(path.join(refreshUnknownMainRoot, 'ai', 'project', 'profile.json'), 'utf8')
    );
    check('reinstall-unknown-origin-head-main', refreshedMainProfile.branch.base, 'main');
    check('reinstall-unknown-origin-head-main-action', refreshUnknownMain.profileAction, 'refreshed-base');
    check('reinstall-refresh-keeps-name', refreshedMainProfile.project.name, 'kept-unknown');
    check('reinstall-refresh-keeps-type', refreshedMainProfile.project.type, 'frontend-web');
    check('reinstall-refresh-keeps-manager', refreshedMainProfile.packageManager, 'npm');
    check('reinstall-refresh-keeps-tickets', refreshedMainProfile.tickets.provider, 'none');
    check('reinstall-refresh-keeps-active', JSON.stringify(refreshedMainProfile.activeProfiles), '["node"]');
    check(
      'reinstall-refresh-keeps-ticketless-feature',
      refreshedMainProfile.branch.ticketlessFeature,
      'feat/<short-kebab-summary>'
    );
    check(
      'reinstall-refresh-keeps-ticketless-bug',
      refreshedMainProfile.branch.ticketlessBug,
      'fix/<short-kebab-summary>'
    );
    check(
      'reinstall-refresh-keeps-ticketless-refactor',
      refreshedMainProfile.branch.ticketlessRefactor,
      'refactor/<short-kebab-summary>'
    );
    check(
      'reinstall-refresh-keeps-ticketless-docs',
      refreshedMainProfile.branch.ticketlessDocs,
      'docs/<short-kebab-summary>'
    );

    const refreshUnknownDevRoot = path.join(parent, 'refresh-unknown-dev');
    write(
      refreshUnknownDevRoot,
      'ai/project/profile.json',
      JSON.stringify({ project: { name: 'kept-unknown-dev' }, branch: { base: 'unknown' } }) + '\n'
    );
    initOriginHead(refreshUnknownDevRoot, 'dev', 'feature');
    const refreshUnknownDev = install({ sourceRoot, targetRoot: refreshUnknownDevRoot });
    check(
      'reinstall-unknown-origin-head-dev',
      JSON.parse(fs.readFileSync(path.join(refreshUnknownDevRoot, 'ai', 'project', 'profile.json'), 'utf8')).branch
        .base,
      'dev'
    );
    check('reinstall-unknown-origin-head-dev-action', refreshUnknownDev.profileAction, 'refreshed-base');

    const unknownMissingHeadRoot = path.join(parent, 'unknown-missing-origin-head');
    write(
      unknownMissingHeadRoot,
      'ai/project/profile.json',
      JSON.stringify({ project: { name: 'still-unknown' }, branch: { base: 'unknown' } }) + '\n'
    );
    git(unknownMissingHeadRoot, ['init', '-q']);
    git(unknownMissingHeadRoot, ['commit', '--allow-empty', '-q', '-m', 'init']);
    const unknownMissingHead = install({ sourceRoot, targetRoot: unknownMissingHeadRoot });
    check(
      'reinstall-unknown-missing-origin-head',
      JSON.parse(fs.readFileSync(path.join(unknownMissingHeadRoot, 'ai', 'project', 'profile.json'), 'utf8')).branch
        .base,
      'unknown'
    );
    check('reinstall-unknown-missing-origin-head-action', unknownMissingHead.profileAction, 'left-existing');

    const unknownInvalidHeadRoot = path.join(parent, 'unknown-invalid-origin-head');
    write(
      unknownInvalidHeadRoot,
      'ai/project/profile.json',
      JSON.stringify({ project: { name: 'still-unknown-invalid' }, branch: { base: 'unknown' } }) + '\n'
    );
    git(unknownInvalidHeadRoot, ['init', '-q']);
    git(unknownInvalidHeadRoot, ['commit', '--allow-empty', '-q', '-m', 'init']);
    git(unknownInvalidHeadRoot, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/heads/main']);
    install({ sourceRoot, targetRoot: unknownInvalidHeadRoot });
    check(
      'reinstall-unknown-invalid-origin-head',
      JSON.parse(fs.readFileSync(path.join(unknownInvalidHeadRoot, 'ai', 'project', 'profile.json'), 'utf8')).branch
        .base,
      'unknown'
    );
    const installedDiscovery = discover(installed);
    check(
      'installed-tree-does-not-infer-jira-or-angular',
      installedDiscovery.verified.some((item) => item.key === 'tickets.provider' || item.key === 'frameworks'),
      false
    );
    const validation = spawnSync(process.execPath, [path.join('ai', 'validate.mjs')], {
      cwd: installed,
      encoding: 'utf8',
    });
    check('installed-tree-structure-validation', validation.status ?? 1, 0);
    if ((validation.status ?? 1) !== 0) {
      const relevant = (validation.stdout + validation.stderr)
        .split(/\r?\n/)
        .filter((line) => line.startsWith('FAIL '))
        .slice(0, 8);
      for (const line of relevant) console.log('  ' + line);
    }
    const validHandoffReport = [
      '# Investigation',
      '',
      'Task ID / Task Name: state-validation',
      'Current Agent: Task Investigator',
      'Previous Agent: None',
      'Input Artifacts: Original task text',
      'Work Completed: Inspected the requested behavior',
      'Output Artifacts: 01-investigation.md',
      'Verification Performed: Checked repository files',
      'Evidence: ai/core/lifecycle.md inspected',
      'Findings: No blocking requirement gaps',
      'Unresolved Issues: None',
      'Next Agent: Implementer',
      'Status: PASS',
      '',
    ].join('\n');
    write(installed, '.agentic/tasks/state-validation/01-investigation.md', validHandoffReport);
    write(
      installed,
      '.agentic/tasks/state-validation/task-state.md',
      '# Task state\n\n- Task ID / Name: state-validation\n- Previous Stage Status: PASS\n- Reports: `01-investigation.md`\n'
    );
    const validTaskState = spawnSync(process.execPath, [path.join('ai', 'validate.mjs')], {
      cwd: installed,
      encoding: 'utf8',
    });
    check('task-state-existing-report-validates', validTaskState.status ?? 1, 0);
    fs.rmSync(path.join(installed, '.agentic', 'tasks', 'state-validation', '01-investigation.md'));
    const invalidTaskState = spawnSync(process.execPath, [path.join('ai', 'validate.mjs')], {
      cwd: installed,
      encoding: 'utf8',
    });
    check('task-state-missing-report-rejected', invalidTaskState.status ?? 0, 1);
    check(
      'task-state-missing-report-explained',
      (invalidTaskState.stdout + invalidTaskState.stderr).includes('task state references missing report: 01-investigation.md'),
      true
    );
    write(installed, '.agentic/tasks/state-validation/01-investigation.md', '# Junk report\n\nStatus: PASS\n');
    const junkTaskReport = spawnSync(process.execPath, [path.join('ai', 'validate.mjs')], {
      cwd: installed,
      encoding: 'utf8',
    });
    check('task-state-junk-report-rejected', junkTaskReport.status ?? 0, 1);
    check(
      'task-state-junk-report-explained',
      (junkTaskReport.stdout + junkTaskReport.stderr).includes('task state references invalid handoff report: 01-investigation.md'),
      true
    );
    write(
      installed,
      '.agentic/tasks/state-validation/01-investigation.md',
      validHandoffReport.replace('Task ID / Task Name: state-validation', 'Task ID / Task Name: different-task')
    );
    const mismatchedTaskReport = spawnSync(process.execPath, [path.join('ai', 'validate.mjs')], {
      cwd: installed,
      encoding: 'utf8',
    });
    check('task-state-mismatched-report-rejected', mismatchedTaskReport.status ?? 0, 1);
    check(
      'task-state-mismatched-report-explained',
      (mismatchedTaskReport.stdout + mismatchedTaskReport.stderr).includes('task state and report task identity differ'),
      true
    );
    fs.rmSync(path.join(installed, '.agentic'), { recursive: true, force: true });

    const cliTarget = path.join(parent, 'cli-target');
    fs.mkdirSync(cliTarget);
    const cliRun = spawnSync(process.execPath, [path.join(sourceRoot, 'ai', 'install', 'cli.mjs'), '--target', cliTarget], {
      encoding: 'utf8',
    });
    check('cli-install-exit', cliRun.status ?? 1, 0);
    check(
      'cli-install-creates-profile',
      fs.existsSync(path.join(cliTarget, 'ai', 'project', 'profile.json')),
      true
    );
    const cliUsage = spawnSync(process.execPath, [path.join(sourceRoot, 'ai', 'install', 'cli.mjs')], {
      encoding: 'utf8',
    });
    check('cli-usage-exit', cliUsage.status ?? 0, 1);
    const cliSourceRejected = spawnSync(
      process.execPath,
      [path.join(sourceRoot, 'ai', 'install', 'cli.mjs'), '--source', sourceRoot, '--target', cliTarget],
      { encoding: 'utf8' }
    );
    check('cli-rejects-source-flag', cliSourceRejected.status ?? 0, 1);
    const updateWithoutTarget = spawnSync(
      process.execPath,
      [path.join(sourceRoot, 'ai', 'install', 'bootstrap.mjs'), '--update'],
      { encoding: 'utf8' }
    );
    check('update-without-target-exit', updateWithoutTarget.status ?? 0, 1);
    const cliUpdateWithoutTarget = spawnSync(
      process.execPath,
      [path.join(sourceRoot, 'ai', 'install', 'cli.mjs'), '--update'],
      { encoding: 'utf8' }
    );
    check('cli-update-without-target-exit', cliUpdateWithoutTarget.status ?? 0, 1);

    const updateRoot = path.join(parent, 'update-target');
    write(updateRoot, 'src/app.ts', 'export const app = 1;\n');
    write(updateRoot, 'package.json', JSON.stringify({ name: 'consumer-app', version: '9.9.9' }) + '\n');
    const firstUpdateInstall = install({ sourceRoot, targetRoot: updateRoot });
    check('update-first-install-exit-conflicts', firstUpdateInstall.conflicts.length, 0);
    write(updateRoot, 'ai/core/lifecycle.md', 'stale kit file\n');
    write(updateRoot, 'ai/project/profile.md', 'custom profile doc\n');
    write(updateRoot, 'ai/rules/local-extra.md', 'consumer extra rule\n');
    const updateCustomProfile = {
      coreVersion: '1.1.0',
      project: { name: 'consumer-app', type: 'library' },
      packageManager: 'npm',
      tickets: { provider: 'none', required: false },
      commits: { convention: 'unknown', ticketRequired: 'unknown', headerPattern: '' },
      branch: {
        base: 'release',
        ticketlessFeature: 'feat/<short-kebab-summary>',
      },
      activeProfiles: ['node'],
    };
    write(updateRoot, 'ai/project/profile.json', JSON.stringify(updateCustomProfile, null, 2) + '\n');
    const staleLifecycle = fs.readFileSync(path.join(updateRoot, 'ai', 'core', 'lifecycle.md'), 'utf8');
    const noUpdate = install({ sourceRoot, targetRoot: updateRoot });
    check('install-does-not-overwrite-kit-file', noUpdate.conflicts.includes('ai/core/lifecycle.md'), true);
    check(
      'install-keeps-stale-kit-file',
      fs.readFileSync(path.join(updateRoot, 'ai', 'core', 'lifecycle.md'), 'utf8'),
      staleLifecycle
    );
    fs.rmSync(path.join(updateRoot, 'ai', 'README.md'));
    fs.writeFileSync(path.join(updateRoot, '.cursor', 'rules', 'git-and-delivery.mdc'), 'custom cursor rule\n');
    write(updateRoot, 'AGENTS.md', '# Consumer agents\nDo not replace.\n');
    const updatedRun = install({ sourceRoot, targetRoot: updateRoot, update: true });
    check('update-preserves-custom-kit-file', updatedRun.updated.includes('ai/core/lifecycle.md'), false);
    check(
      'update-restores-kit-file',
      fs.readFileSync(path.join(updateRoot, 'ai', 'core', 'lifecycle.md'), 'utf8').includes('Single-agent fallback'),
      false
    );
    check('update-conflict-applies-no-missing-file', fs.existsSync(path.join(updateRoot, 'ai', 'README.md')), false);
    check('update-conflict-status', updatedRun.migrationStatus, 'conflicts');
    check('update-conflict-applies-no-files', updatedRun.updated.length + updatedRun.added.length, 0);
    check('update-identical-not-listed', updatedRun.updated.includes('ai/CORE_VERSION'), false);
    check('update-conflicts-agents', updatedRun.conflicts.includes('AGENTS.md'), true);
    check('update-conflicts-cursor', updatedRun.conflicts.includes('.cursor/rules/git-and-delivery.mdc'), true);
    check(
      'update-keeps-agents',
      fs.readFileSync(path.join(updateRoot, 'AGENTS.md'), 'utf8').includes('Do not replace.'),
      true
    );
    check(
      'update-keeps-cursor',
      fs.readFileSync(path.join(updateRoot, '.cursor', 'rules', 'git-and-delivery.mdc'), 'utf8'),
      'custom cursor rule\n'
    );
    const afterConflictProfile = JSON.parse(
      fs.readFileSync(path.join(updateRoot, 'ai', 'project', 'profile.json'), 'utf8')
    );
    check('update-conflict-does-not-bump-core-version', afterConflictProfile.coreVersion, '1.1.0');
    check('update-conflict-keeps-profile-name', afterConflictProfile.project.name, 'consumer-app');
    check('update-conflict-keeps-base', afterConflictProfile.branch.base, 'release');
    check(
      'update-conflict-keeps-ticketless',
      afterConflictProfile.branch.ticketlessFeature,
      'feat/<short-kebab-summary>'
    );
    check(
      'update-keeps-custom-profile-md',
      fs.readFileSync(path.join(updateRoot, 'ai', 'project', 'profile.md'), 'utf8'),
      'custom profile doc\n'
    );
    check('update-keeps-src', fs.readFileSync(path.join(updateRoot, 'src', 'app.ts'), 'utf8'), 'export const app = 1;\n');
    check(
      'update-keeps-consumer-package',
      fs.readFileSync(path.join(updateRoot, 'package.json'), 'utf8'),
      JSON.stringify({ name: 'consumer-app', version: '9.9.9' }) + '\n'
    );
    check('update-never-deletes-extra', fs.existsSync(path.join(updateRoot, 'ai', 'rules', 'local-extra.md')), true);
    check('update-does-not-classify-user-extra-as-obsolete', updatedRun.obsolete.includes('ai/rules/local-extra.md'), false);
    const retryUpdate = install({ sourceRoot, targetRoot: updateRoot, update: true });
    check('update-retry-keeps-agents', fs.readFileSync(path.join(updateRoot, 'AGENTS.md'), 'utf8').includes('Do not replace.'), true);
    check(
      'update-retry-keeps-core-version',
      JSON.parse(fs.readFileSync(path.join(updateRoot, 'ai', 'project', 'profile.json'), 'utf8')).coreVersion,
      '1.1.0'
    );
    check('update-retry-still-conflicts-agents', retryUpdate.conflicts.includes('AGENTS.md'), true);

    const updateConflictCliRoot = path.join(parent, 'update-conflict-cli');
    install({ sourceRoot, targetRoot: updateConflictCliRoot });
    write(updateConflictCliRoot, 'ai/core/lifecycle.md', 'stale\n');
    write(updateConflictCliRoot, 'AGENTS.md', '# Keep\n');
    const conflictCliProfile = JSON.parse(
      fs.readFileSync(path.join(updateConflictCliRoot, 'ai', 'project', 'profile.json'), 'utf8')
    );
    conflictCliProfile.coreVersion = '1.1.0';
    write(updateConflictCliRoot, 'ai/project/profile.json', JSON.stringify(conflictCliProfile, null, 2) + '\n');
    const updateConflictCli = spawnSync(
      process.execPath,
      [
        path.join(sourceRoot, 'ai', 'install', 'bootstrap.mjs'),
        '--source',
        sourceRoot,
        '--target',
        updateConflictCliRoot,
        '--update',
      ],
      { encoding: 'utf8' }
    );
    check('update-conflict-cli-exit', updateConflictCli.status, 3);
    check(
      'update-conflict-cli-explains-atomic',
      (updateConflictCli.stdout + updateConflictCli.stderr).includes('No planned upgrade files were applied'),
      true
    );
    check(
      'update-conflict-cli-keeps-core-version',
      JSON.parse(fs.readFileSync(path.join(updateConflictCliRoot, 'ai', 'project', 'profile.json'), 'utf8'))
        .coreVersion,
      '1.1.0'
    );

    const successUpdateRoot = path.join(parent, 'update-success');
    install({ sourceRoot, targetRoot: successUpdateRoot });
    const successProfile = JSON.parse(
      fs.readFileSync(path.join(successUpdateRoot, 'ai', 'project', 'profile.json'), 'utf8')
    );
    successProfile.coreVersion = '1.1.0';
    successProfile.project.name = 'kept-on-success';
    write(successUpdateRoot, 'ai/project/profile.json', JSON.stringify(successProfile, null, 2) + '\n');
    const successUpdate = install({ sourceRoot, targetRoot: successUpdateRoot, update: true });
    const successAfter = JSON.parse(
      fs.readFileSync(path.join(successUpdateRoot, 'ai', 'project', 'profile.json'), 'utf8')
    );
    check('update-success-preserves-identical-kit-file', successUpdate.updated.includes('ai/core/lifecycle.md'), false);
    check('update-success-no-conflicts', successUpdate.conflicts.length, 0);
    check('update-success-bumps-core-version', successAfter.coreVersion, kitVersion);
    check('update-success-keeps-name', successAfter.project.name, 'kept-on-success');
    check('update-success-activates-profile-last', successUpdate.appliedOrder.at(-1), 'ai/project/profile.json');

    for (const [legacyVersion, legacyCommit] of historicalUpgradeFixtures) {
      const legacyLabel = legacyVersion + '-' + legacyCommit;
      const legacyRoot = path.join(parent, 'legacy-' + legacyLabel.replaceAll('.', '-'));
      materializeLegacy(legacyRoot, legacyVersion, legacyCommit);
      check('legacy-' + legacyLabel + '-runs-without-new-capabilities',
        JSON.parse(fs.readFileSync(path.join(legacyRoot, 'ai', 'project', 'profile.json'), 'utf8')).workflowCapabilities,
        undefined);
      check('legacy-' + legacyLabel + '-has-no-new-investigator',
        fs.existsSync(path.join(legacyRoot, 'ai', 'agents', 'task-investigator.md')), false);
      if (legacyCommit === 'aee9b2b') {
        const rule = path.join(legacyRoot, 'ai/rules/git-and-delivery.md');
        const original = fs.readFileSync(rule, 'utf8');
        const edited = original + '\nConsumer-specific delivery policy.\n';
        fs.writeFileSync(rule, edited);
        const conflict = install({ sourceRoot, targetRoot: legacyRoot, update: true });
        check('legacy-edited-delivery-conflict', conflict.conflicts.includes('ai/rules/git-and-delivery.md'), true);
        check('legacy-edited-delivery-preserved', fs.readFileSync(rule, 'utf8') === edited, true);
        fs.writeFileSync(rule, original);
      }
      const legacyUpdate = install({ sourceRoot, targetRoot: legacyRoot, update: true });
      if (legacyUpdate.migrationStatus !== 'succeeded') {
        console.log('  LEGACY UPDATE DETAILS', legacyLabel, JSON.stringify({ conflicts: legacyUpdate.conflicts, errors: legacyUpdate.errors }));
      }
      const legacyAfter = JSON.parse(fs.readFileSync(path.join(legacyRoot, 'ai', 'project', 'profile.json'), 'utf8'));
      check('legacy-' + legacyLabel + '-update-status', legacyUpdate.migrationStatus, 'succeeded');
      check('legacy-' + legacyLabel + '-previous-version', legacyUpdate.previousInstalledVersion, legacyVersion);
      check('legacy-' + legacyLabel + '-new-version', legacyUpdate.newInstalledVersion, kitVersion);
      check('legacy-' + legacyLabel + '-activates-handoff', legacyAfter.workflowCapabilities.includes('handoff-v1'), true);
      check('legacy-' + legacyLabel + '-activates-gates', legacyAfter.workflowCapabilities.includes('verification-gates-v1'), true);
      check('legacy-' + legacyLabel + '-adds-investigator',
        fs.existsSync(path.join(legacyRoot, 'ai', 'agents', 'task-investigator.md')), true);
      const repeatedLegacyUpdate = install({ sourceRoot, targetRoot: legacyRoot, update: true });
      check('legacy-' + legacyLabel + '-repeat-idempotent',
        repeatedLegacyUpdate.conflicts.length + repeatedLegacyUpdate.errors.length + repeatedLegacyUpdate.updated.length, 0);
      const legacyAgents = fs.readFileSync(path.join(legacyRoot, 'AGENTS.md'));
      const legacyState = JSON.parse(fs.readFileSync(path.join(legacyRoot, 'ai', 'install', 'managed-state.json'), 'utf8'));
      check('legacy-' + legacyLabel + '-agents-marked', legacyAgents.includes(Buffer.from('<!-- ADK-MANAGED:BEGIN -->')), true);
      check('legacy-' + legacyLabel + '-agents-phrase', legacyAgents.includes(Buffer.from('Single-agent fallback')), true);
      check('legacy-' + legacyLabel + '-agents-receipt-matches-disk', legacyState.files['AGENTS.md'], sha256(legacyAgents));
      check('legacy-' + legacyLabel + '-agents-region-format', legacyState.agentsMd && legacyState.agentsMd.format, 'regions-v1');
    }

    const officialAgents = OFFICIAL_UNMARKED_AGENTS_BODIES[0];
    const templateAgents = fs.readFileSync(path.join(sourceRoot, 'AGENTS.md'));
    const templateRegions = parseAgentsRegions(templateAgents);
    check('agents-template-parses', Boolean(templateRegions), true);
    check(
      'agents-template-splices-to-itself',
      Boolean(templateRegions) && composeAgentsFile(templateAgents, templateRegions.project).equals(templateAgents),
      true
    );
    check('official-agents-hash', sha256(officialAgents), '9b1edc3878e74013ee78713c3cc8c877cd97fc59d574cce74f5acf5694d84d81');
    const agentBaselines = JSON.parse(fs.readFileSync(path.join(sourceRoot, 'ai', 'install', 'legacy-baselines.json'), 'utf8'));
    check(
      'baseline-1-2-0-agents',
      agentBaselines.versions['1.2.0'].files['AGENTS.md'].includes('9b1edc3878e74013ee78713c3cc8c877cd97fc59d574cce74f5acf5694d84d81'),
      true
    );
    check(
      'baseline-1-3-0-agents',
      agentBaselines.versions['1.3.0'].files['AGENTS.md'].includes('9b1edc3878e74013ee78713c3cc8c877cd97fc59d574cce74f5acf5694d84d81'),
      true
    );

    const tokenSuffix = Buffer.from('\n## Token rules\n- Find with rg first.\n- Keep command output under 80 lines.\n');
    const appendedAgents = Buffer.concat([officialAgents, tokenSuffix]);
    const crlfPrefix = Buffer.from('<!-- local preamble -->\r\n');
    const crlfSuffix = Buffer.from('\r\n## Token rules\r\n- Find with rg first.\r\n');
    const crlfAgents = Buffer.concat([crlfPrefix, officialAgents, crlfSuffix]);
    const crlfSplit = splitOfficialAgents(crlfAgents);
    check(
      'agents-crlf-split-round-trip',
      Boolean(crlfSplit) && Buffer.concat([crlfSplit.prefix, crlfSplit.official, crlfSplit.suffix]).equals(crlfAgents),
      true
    );

    const appendedRoot = path.join(parent, 'agents-appended-update');
    install({ sourceRoot, targetRoot: appendedRoot });
    downgradeProfile(appendedRoot);
    write(appendedRoot, 'AGENTS.md', appendedAgents);
    const appendedUpdate = install({ sourceRoot, targetRoot: appendedRoot, update: true });
    const appendedWritten = fs.readFileSync(path.join(appendedRoot, 'AGENTS.md'));
    const appendedParsed = parseAgentsRegions(appendedWritten);
    const appendedProfile = JSON.parse(fs.readFileSync(path.join(appendedRoot, 'ai', 'project', 'profile.json'), 'utf8'));
    check('agents-appended-update-status', appendedUpdate.migrationStatus, 'succeeded');
    check('agents-appended-no-conflicts', appendedUpdate.conflicts.length, 0);
    check('agents-appended-project-bytes', Boolean(appendedParsed) && appendedParsed.project.equals(tokenSuffix), true);
    check('agents-appended-activates-version', appendedProfile.coreVersion, kitVersion);
    check('agents-appended-activates-handoff', appendedProfile.workflowCapabilities.includes('handoff-v1'), true);
    check('agents-appended-activates-gates', appendedProfile.workflowCapabilities.includes('verification-gates-v1'), true);

    const crlfRoot = path.join(parent, 'agents-crlf-update');
    install({ sourceRoot, targetRoot: crlfRoot });
    downgradeProfile(crlfRoot);
    write(crlfRoot, 'AGENTS.md', crlfAgents);
    const crlfUpdate = install({ sourceRoot, targetRoot: crlfRoot, update: true });
    const crlfWritten = fs.readFileSync(path.join(crlfRoot, 'AGENTS.md'));
    const crlfParsed = parseAgentsRegions(crlfWritten);
    check('agents-crlf-update-status', crlfUpdate.migrationStatus, 'succeeded');
    check(
      'agents-crlf-project-bytes',
      Boolean(crlfParsed) && crlfParsed.project.equals(Buffer.concat([crlfPrefix, crlfSuffix])),
      true
    );

    const vifAgents = Buffer.from(
      '# Vehicle inspection\r\n\r\n' +
        'Read `ai/README.md` and `ai/core/lifecycle.md` before edits.\r\n' +
        'Use **Single-agent fallback** when separate agents cannot launch.\r\n' +
        '\r\n## Token rules\r\n- Find with rg first.\r\n'
    );
    check('vif-agents-is-not-official-substring', vifAgents.includes(officialAgents), false);
    const vifRoot = path.join(parent, 'agents-vif-update');
    install({ sourceRoot, targetRoot: vifRoot });
    downgradeProfile(vifRoot);
    write(vifRoot, 'AGENTS.md', vifAgents);
    const vifUpdate = install({ sourceRoot, targetRoot: vifRoot, update: true });
    const vifWritten = fs.readFileSync(path.join(vifRoot, 'AGENTS.md'));
    const vifParsed = parseAgentsRegions(vifWritten);
    const vifState = JSON.parse(fs.readFileSync(path.join(vifRoot, 'ai', 'install', 'managed-state.json'), 'utf8'));
    const vifProfile = JSON.parse(fs.readFileSync(path.join(vifRoot, 'ai', 'project', 'profile.json'), 'utf8'));
    check('agents-vif-update-status', vifUpdate.migrationStatus, 'succeeded');
    check('agents-vif-no-conflicts', vifUpdate.conflicts.length, 0);
    check('agents-vif-project-bytes', Boolean(vifParsed) && vifParsed.project.equals(vifAgents), true);
    check('agents-vif-activates-version', vifProfile.coreVersion, kitVersion);
    check('agents-vif-activates-handoff', vifProfile.workflowCapabilities.includes('handoff-v1'), true);
    check('agents-vif-receipt-is-composed-file', vifState.files['AGENTS.md'], sha256(vifWritten));
    check('agents-vif-receipt-is-not-kit-stub', vifState.files['AGENTS.md'] === sha256(templateAgents), false);
    check('agents-vif-project-hash', vifState.agentsMd && vifState.agentsMd.projectHash, sha256(vifAgents));
    check('agents-vif-managed-hash', vifState.agentsMd && vifState.agentsMd.managedHash, sha256(vifParsed.managed));
    const vifBeforeRepeat = fs.readFileSync(path.join(vifRoot, 'AGENTS.md'));
    const vifRepeat = install({ sourceRoot, targetRoot: vifRoot, update: true });
    check('agents-vif-repeat-conflicts', vifRepeat.conflicts.length, 0);
    check('agents-vif-repeat-errors', vifRepeat.errors.length, 0);
    check('agents-vif-repeat-updates', vifRepeat.updated.length, 0);
    check('agents-vif-repeat-bytes', fs.readFileSync(path.join(vifRoot, 'AGENTS.md')).equals(vifBeforeRepeat), true);

    const driftedProject = Buffer.concat([vifParsed.project, Buffer.from('extra project line\r\n')]);
    write(vifRoot, 'AGENTS.md', composeAgentsFile(vifWritten, driftedProject));
    const driftUpdate = install({ sourceRoot, targetRoot: vifRoot, update: true });
    const driftParsed = parseAgentsRegions(fs.readFileSync(path.join(vifRoot, 'AGENTS.md')));
    check('agents-project-drift-status', driftUpdate.migrationStatus, 'succeeded');
    check('agents-project-drift-conflicts', driftUpdate.conflicts.length, 0);
    check('agents-project-drift-bytes', Boolean(driftParsed) && driftParsed.project.equals(driftedProject), true);

    downgradeProfile(vifRoot);
    const editedManaged = Buffer.from(fs.readFileSync(path.join(vifRoot, 'AGENTS.md')).toString('utf8').replace('Do not copy', 'Do not paste'));
    write(vifRoot, 'AGENTS.md', editedManaged);
    fs.rmSync(path.join(vifRoot, 'ai', 'README.md'));
    const editedUpdate = install({ sourceRoot, targetRoot: vifRoot, update: true });
    check('agents-edited-managed-conflicts', editedUpdate.conflicts.includes('AGENTS.md'), true);
    check('agents-edited-managed-applies-nothing', editedUpdate.updated.length + editedUpdate.added.length, 0);
    check('agents-edited-managed-skips-missing-file', fs.existsSync(path.join(vifRoot, 'ai', 'README.md')), false);
    check('agents-edited-managed-keeps-bytes', fs.readFileSync(path.join(vifRoot, 'AGENTS.md')).equals(editedManaged), true);
    check(
      'agents-edited-managed-keeps-version',
      JSON.parse(fs.readFileSync(path.join(vifRoot, 'ai', 'project', 'profile.json'), 'utf8')).coreVersion,
      '1.1.0'
    );
    check(
      'agents-edited-managed-keeps-capabilities-off',
      JSON.parse(fs.readFileSync(path.join(vifRoot, 'ai', 'project', 'profile.json'), 'utf8')).workflowCapabilities,
      undefined
    );

    const brokenRoot = path.join(parent, 'agents-broken-markers');
    install({ sourceRoot, targetRoot: brokenRoot });
    downgradeProfile(brokenRoot);
    const brokenAgents = Buffer.from(
      '<!-- ADK-MANAGED:BEGIN -->\nRead `ai/README.md` and `ai/core/lifecycle.md`. Use **Single-agent fallback**.\n<!-- ADK-MANAGED:BEGIN -->\n'
    );
    write(brokenRoot, 'AGENTS.md', brokenAgents);
    fs.rmSync(path.join(brokenRoot, 'ai', 'README.md'));
    const brokenUpdate = install({ sourceRoot, targetRoot: brokenRoot, update: true });
    check('agents-broken-markers-conflict', brokenUpdate.conflicts.includes('AGENTS.md'), true);
    check('agents-broken-markers-apply-nothing', brokenUpdate.added.length + brokenUpdate.updated.length, 0);
    check('agents-broken-markers-keep-bytes', fs.readFileSync(path.join(brokenRoot, 'AGENTS.md')).equals(brokenAgents), true);
    check('agents-broken-markers-skip-missing-file', fs.existsSync(path.join(brokenRoot, 'ai', 'README.md')), false);

    const blockedRoot = path.join(parent, 'agents-valid-other-conflict');
    install({ sourceRoot, targetRoot: blockedRoot });
    downgradeProfile(blockedRoot);
    write(blockedRoot, 'AGENTS.md', vifAgents);
    write(blockedRoot, 'ai/agents/implementer.md', '# Consumer customized implementer\n');
    fs.writeFileSync(path.join(blockedRoot, '.cursor', 'rules', 'git-and-delivery.mdc'), 'custom cursor rule\n');
    fs.rmSync(path.join(blockedRoot, 'ai', 'README.md'));
    const blockedUpdate = install({ sourceRoot, targetRoot: blockedRoot, update: true });
    check('agents-valid-still-conflicts-implementer', blockedUpdate.conflicts.includes('ai/agents/implementer.md'), true);
    check('agents-valid-still-conflicts-cursor', blockedUpdate.conflicts.includes('.cursor/rules/git-and-delivery.mdc'), true);
    check('agents-valid-other-conflict-applies-nothing', blockedUpdate.added.length + blockedUpdate.updated.length, 0);
    check('agents-valid-other-conflict-keeps-agents', fs.readFileSync(path.join(blockedRoot, 'AGENTS.md')).equals(vifAgents), true);
    check('agents-valid-other-conflict-skips-missing-file', fs.existsSync(path.join(blockedRoot, 'ai', 'README.md')), false);
    check(
      'agents-valid-other-conflict-keeps-version',
      JSON.parse(fs.readFileSync(path.join(blockedRoot, 'ai', 'project', 'profile.json'), 'utf8')).coreVersion,
      '1.1.0'
    );

    const lifecycleBlockRoot = path.join(parent, 'agents-valid-lifecycle-conflict');
    install({ sourceRoot, targetRoot: lifecycleBlockRoot });
    downgradeProfile(lifecycleBlockRoot);
    write(lifecycleBlockRoot, 'AGENTS.md', vifAgents);
    write(lifecycleBlockRoot, 'ai/core/lifecycle.md', 'stale kit file\n');
    const lifecycleBlock = install({ sourceRoot, targetRoot: lifecycleBlockRoot, update: true });
    check('agents-valid-lifecycle-still-conflicts', lifecycleBlock.conflicts.includes('ai/core/lifecycle.md'), true);
    check('agents-valid-lifecycle-applies-nothing', lifecycleBlock.added.length + lifecycleBlock.updated.length, 0);
    check('agents-valid-lifecycle-keeps-agents', fs.readFileSync(path.join(lifecycleBlockRoot, 'AGENTS.md')).equals(vifAgents), true);
    check(
      'agents-valid-lifecycle-keeps-stale',
      fs.readFileSync(path.join(lifecycleBlockRoot, 'ai', 'core', 'lifecycle.md'), 'utf8'),
      'stale kit file\n'
    );
    check(
      'agents-valid-lifecycle-keeps-version',
      JSON.parse(fs.readFileSync(path.join(lifecycleBlockRoot, 'ai', 'project', 'profile.json'), 'utf8')).coreVersion,
      '1.1.0'
    );

    const freshAgentsRoot = path.join(parent, 'agents-fresh-custom');
    fs.mkdirSync(freshAgentsRoot);
    write(freshAgentsRoot, 'AGENTS.md', vifAgents);
    const freshAgentsCli = spawnSync(
      process.execPath,
      [path.join(sourceRoot, 'ai', 'install', 'bootstrap.mjs'), '--source', sourceRoot, '--target', freshAgentsRoot],
      { encoding: 'utf8' }
    );
    check('agents-fresh-custom-exit', freshAgentsCli.status, 0);
    const freshAgentsReport = JSON.parse(freshAgentsCli.stdout);
    check('agents-fresh-custom-not-a-conflict', freshAgentsReport.conflicts.includes('AGENTS.md'), false);
    check('agents-fresh-custom-preserves-bytes', fs.readFileSync(path.join(freshAgentsRoot, 'AGENTS.md')).equals(vifAgents), true);
    check('agents-fresh-custom-installs-lifecycle', fs.existsSync(path.join(freshAgentsRoot, 'ai', 'core', 'lifecycle.md')), true);
    const freshAgentsState = JSON.parse(fs.readFileSync(path.join(freshAgentsRoot, 'ai', 'install', 'managed-state.json'), 'utf8'));
    check('agents-fresh-custom-receipt-is-preserved-file', freshAgentsState.files['AGENTS.md'], sha256(vifAgents));
    check('agents-fresh-custom-omits-region-receipt', freshAgentsState.agentsMd == null, true);
    check(
      'agents-fresh-custom-disk-still-unmarked',
      parseAgentsRegions(fs.readFileSync(path.join(freshAgentsRoot, 'AGENTS.md'))) == null,
      true
    );
    downgradeProfile(freshAgentsRoot);
    const freshAgentsUpdate = install({ sourceRoot, targetRoot: freshAgentsRoot, update: true });
    const freshAgentsWritten = fs.readFileSync(path.join(freshAgentsRoot, 'AGENTS.md'));
    const freshAgentsParsed = parseAgentsRegions(freshAgentsWritten);
    const freshAgentsAfterState = JSON.parse(
      fs.readFileSync(path.join(freshAgentsRoot, 'ai', 'install', 'managed-state.json'), 'utf8')
    );
    check('agents-fresh-custom-later-update-status', freshAgentsUpdate.migrationStatus, 'succeeded');
    check(
      'agents-fresh-custom-later-update-keeps-project',
      Boolean(freshAgentsParsed) && freshAgentsParsed.project.equals(vifAgents),
      true
    );
    check('agents-fresh-custom-later-update-region-format', freshAgentsAfterState.agentsMd && freshAgentsAfterState.agentsMd.format, 'regions-v1');
    check(
      'agents-fresh-custom-later-update-receipt-matches-disk',
      freshAgentsAfterState.files['AGENTS.md'],
      sha256(freshAgentsWritten)
    );
    check(
      'agents-fresh-custom-later-update-managed-hash',
      freshAgentsAfterState.agentsMd && freshAgentsAfterState.agentsMd.managedHash,
      sha256(freshAgentsParsed.managed)
    );
    check(
      'agents-fresh-custom-later-update-project-hash',
      freshAgentsAfterState.agentsMd && freshAgentsAfterState.agentsMd.projectHash,
      sha256(freshAgentsParsed.project)
    );
    const freshAgentsRepeat = install({ sourceRoot, targetRoot: freshAgentsRoot, update: true });
    check(
      'agents-fresh-custom-second-update-idempotent',
      freshAgentsRepeat.conflicts.length + freshAgentsRepeat.errors.length + freshAgentsRepeat.updated.length,
      0
    );

    const freshOfficialRoot = path.join(parent, 'agents-fresh-official-unmarked');
    fs.mkdirSync(freshOfficialRoot);
    write(freshOfficialRoot, 'AGENTS.md', officialAgents);
    const freshOfficial = install({ sourceRoot, targetRoot: freshOfficialRoot });
    const freshOfficialDisk = fs.readFileSync(path.join(freshOfficialRoot, 'AGENTS.md'));
    const freshOfficialState = JSON.parse(
      fs.readFileSync(path.join(freshOfficialRoot, 'ai', 'install', 'managed-state.json'), 'utf8')
    );
    check('agents-fresh-official-status', freshOfficial.migrationStatus, 'succeeded');
    check('agents-fresh-official-preserves-bytes', freshOfficialDisk.equals(officialAgents), true);
    check('agents-fresh-official-omits-region-receipt', freshOfficialState.agentsMd == null, true);
    check('agents-fresh-official-receipt-is-disk', freshOfficialState.files['AGENTS.md'], sha256(freshOfficialDisk));
    check('agents-fresh-official-disk-unmarked', parseAgentsRegions(freshOfficialDisk) == null, true);

    const freshMarkedRoot = path.join(parent, 'agents-fresh-marked');
    fs.mkdirSync(freshMarkedRoot);
    write(freshMarkedRoot, 'AGENTS.md', templateAgents);
    const freshMarked = install({ sourceRoot, targetRoot: freshMarkedRoot });
    const freshMarkedDisk = fs.readFileSync(path.join(freshMarkedRoot, 'AGENTS.md'));
    const freshMarkedParsed = parseAgentsRegions(freshMarkedDisk);
    const freshMarkedState = JSON.parse(
      fs.readFileSync(path.join(freshMarkedRoot, 'ai', 'install', 'managed-state.json'), 'utf8')
    );
    check('agents-fresh-marked-status', freshMarked.migrationStatus, 'succeeded');
    check('agents-fresh-marked-preserves-bytes', freshMarkedDisk.equals(templateAgents), true);
    check('agents-fresh-marked-region-format', freshMarkedState.agentsMd && freshMarkedState.agentsMd.format, 'regions-v1');
    check('agents-fresh-marked-receipt-is-disk', freshMarkedState.files['AGENTS.md'], sha256(freshMarkedDisk));
    check(
      'agents-fresh-marked-managed-hash',
      Boolean(freshMarkedParsed) && freshMarkedState.agentsMd.managedHash === sha256(freshMarkedParsed.managed),
      true
    );
    check(
      'agents-fresh-marked-project-hash',
      Boolean(freshMarkedParsed) && freshMarkedState.agentsMd.projectHash === sha256(freshMarkedParsed.project),
      true
    );

    check(
      'agents-vif-region-hashes-match-disk-regions',
      Boolean(vifParsed) &&
        vifState.agentsMd.managedHash === sha256(vifParsed.managed) &&
        vifState.agentsMd.projectHash === sha256(vifParsed.project),
      true
    );

    const phraseManagedOk = composeAgentsFile(
      templateAgents,
      Buffer.from('\n## Local only\nKeep local notes here.\n')
    );
    const phraseProjectOnly = Buffer.from(
      AGENTS_MANAGED_BEGIN +
        '\nKit pointer without required phrases.\n' +
        AGENTS_MANAGED_END +
        '\n' +
        AGENTS_PROJECT_BEGIN +
        '\nRead `ai/README.md`, `ai/core/lifecycle.md`, and use **Single-agent fallback**.\n' +
        AGENTS_PROJECT_END +
        '\n'
    );
    const phraseSplit = Buffer.from(
      AGENTS_MANAGED_BEGIN +
        '\nRead `ai/README.md` and keep going.\n' +
        AGENTS_MANAGED_END +
        '\n' +
        AGENTS_PROJECT_BEGIN +
        '\nAlso read `ai/core/lifecycle.md` and use **Single-agent fallback**.\n' +
        AGENTS_PROJECT_END +
        '\n'
    );
    const phraseMissingOne = Buffer.from(
      AGENTS_MANAGED_BEGIN +
        '\nRead `ai/README.md` and `ai/core/lifecycle.md`.\n' +
        AGENTS_MANAGED_END +
        '\n' +
        AGENTS_PROJECT_BEGIN +
        '\n' +
        AGENTS_PROJECT_END +
        '\n'
    );
    const phraseSimilarWrong = Buffer.from(
      AGENTS_MANAGED_BEGIN +
        '\nRead `ai/README.md`, `ai/core/lifecycle.md`, and use **Single agent fallback**.\n' +
        AGENTS_MANAGED_END +
        '\n' +
        AGENTS_PROJECT_BEGIN +
        '\n' +
        AGENTS_PROJECT_END +
        '\n'
    );
    check('agents-mandatory-managed-pass', managedRegionContainsMandatoryPhrases(phraseManagedOk), true);
    check('agents-mandatory-project-only-fail', managedRegionContainsMandatoryPhrases(phraseProjectOnly), false);
    check('agents-mandatory-split-fail', managedRegionContainsMandatoryPhrases(phraseSplit), false);
    check('agents-mandatory-missing-one-fail', managedRegionContainsMandatoryPhrases(phraseMissingOne), false);
    check('agents-mandatory-similar-wrong-fail', managedRegionContainsMandatoryPhrases(phraseSimilarWrong), false);
    check(
      'agents-mandatory-unmarked-eligibility-unchanged',
      containsMandatoryPhrases(vifAgents) && !containsMandatoryPhrases(Buffer.from('no phrases here\n')),
      true
    );
    check('agents-mandatory-phrase-count', AGENTS_MANDATORY_PHRASES.length, 3);

    const nulUnmarked = Buffer.concat([
      Buffer.from('Read `ai/README.md` and `ai/core/lifecycle.md`. Use **Single-agent fallback**.\n'),
      Buffer.from([0]),
      Buffer.from('extra\n'),
    ]);
    const nulUnmarkedRoot = path.join(parent, 'agents-nul-unmarked');
    install({ sourceRoot, targetRoot: nulUnmarkedRoot });
    downgradeProfile(nulUnmarkedRoot);
    write(nulUnmarkedRoot, 'AGENTS.md', nulUnmarked);
    fs.rmSync(path.join(nulUnmarkedRoot, 'ai', 'README.md'));
    const nulUnmarkedUpdate = install({ sourceRoot, targetRoot: nulUnmarkedRoot, update: true });
    check('agents-nul-unmarked-conflicts', nulUnmarkedUpdate.conflicts.includes('AGENTS.md'), true);
    check('agents-nul-unmarked-applies-nothing', nulUnmarkedUpdate.added.length + nulUnmarkedUpdate.updated.length, 0);
    check('agents-nul-unmarked-keeps-bytes', fs.readFileSync(path.join(nulUnmarkedRoot, 'AGENTS.md')).equals(nulUnmarked), true);
    check('agents-nul-unmarked-skips-missing-file', fs.existsSync(path.join(nulUnmarkedRoot, 'ai', 'README.md')), false);

    const nulProject = Buffer.concat([Buffer.from('\nlocal\n'), Buffer.from([0]), Buffer.from('tail\n')]);
    const nulMarked = composeAgentsFile(templateAgents, nulProject);
    check('agents-nul-marked-parses', Boolean(parseAgentsRegions(nulMarked)), true);
    const nulMarkedRoot = path.join(parent, 'agents-nul-marked-project');
    install({ sourceRoot, targetRoot: nulMarkedRoot });
    downgradeProfile(nulMarkedRoot);
    write(nulMarkedRoot, 'AGENTS.md', nulMarked);
    const nulMarkedUpdate = install({ sourceRoot, targetRoot: nulMarkedRoot, update: true });
    const nulMarkedWritten = fs.readFileSync(path.join(nulMarkedRoot, 'AGENTS.md'));
    const nulMarkedParsed = parseAgentsRegions(nulMarkedWritten);
    const nulMarkedState = JSON.parse(
      fs.readFileSync(path.join(nulMarkedRoot, 'ai', 'install', 'managed-state.json'), 'utf8')
    );
    check('agents-nul-marked-status', nulMarkedUpdate.migrationStatus, 'succeeded');
    check('agents-nul-marked-preserves-project-nul', Boolean(nulMarkedParsed) && nulMarkedParsed.project.equals(nulProject), true);
    check('agents-nul-marked-receipt-matches-disk', nulMarkedState.files['AGENTS.md'], sha256(nulMarkedWritten));
    check(
      'agents-nul-marked-region-hashes',
      Boolean(nulMarkedParsed) &&
        nulMarkedState.agentsMd.managedHash === sha256(nulMarkedParsed.managed) &&
        nulMarkedState.agentsMd.projectHash === sha256(nulMarkedParsed.project),
      true
    );

    const nulMarkedConflictRoot = path.join(parent, 'agents-nul-marked-other-conflict');
    install({ sourceRoot, targetRoot: nulMarkedConflictRoot });
    downgradeProfile(nulMarkedConflictRoot);
    write(nulMarkedConflictRoot, 'AGENTS.md', nulMarked);
    write(nulMarkedConflictRoot, 'ai/agents/implementer.md', '# Consumer customized implementer\n');
    fs.rmSync(path.join(nulMarkedConflictRoot, 'ai', 'README.md'));
    const nulMarkedConflict = install({ sourceRoot, targetRoot: nulMarkedConflictRoot, update: true });
    check('agents-nul-marked-other-conflict-blocks', nulMarkedConflict.conflicts.includes('ai/agents/implementer.md'), true);
    check(
      'agents-nul-marked-other-conflict-applies-nothing',
      nulMarkedConflict.added.length + nulMarkedConflict.updated.length,
      0
    );
    check(
      'agents-nul-marked-other-conflict-keeps-agents',
      fs.readFileSync(path.join(nulMarkedConflictRoot, 'AGENTS.md')).equals(nulMarked),
      true
    );
    check(
      'agents-nul-marked-other-conflict-skips-missing-file',
      fs.existsSync(path.join(nulMarkedConflictRoot, 'ai', 'README.md')),
      false
    );

    const markerCases = [
      [
        'partial',
        Buffer.from(
          '<!-- ADK-MANAGED:BEGIN -->\nRead `ai/README.md`.\n<!-- ADK-MANAGED:END -->\n<!-- ADK-PROJECT:BEGIN -->\n'
        ),
      ],
      [
        'duplicate',
        Buffer.from(
          AGENTS_MANAGED_BEGIN +
            '\nRead `ai/README.md`.\n' +
            AGENTS_MANAGED_END +
            '\n' +
            AGENTS_MANAGED_BEGIN +
            '\n' +
            AGENTS_PROJECT_BEGIN +
            '\n' +
            AGENTS_PROJECT_END +
            '\n'
        ),
      ],
      [
        'reversed',
        Buffer.from(
          AGENTS_PROJECT_BEGIN +
            '\nproject\n' +
            AGENTS_PROJECT_END +
            '\n' +
            AGENTS_MANAGED_BEGIN +
            '\nRead `ai/README.md`, `ai/core/lifecycle.md`, **Single-agent fallback**.\n' +
            AGENTS_MANAGED_END +
            '\n'
        ),
      ],
      [
        'nested',
        Buffer.from(
          AGENTS_MANAGED_BEGIN +
            '\n' +
            AGENTS_PROJECT_BEGIN +
            '\nnested\n' +
            AGENTS_PROJECT_END +
            '\nRead `ai/README.md`.\n' +
            AGENTS_MANAGED_END +
            '\n' +
            AGENTS_PROJECT_BEGIN +
            '\n' +
            AGENTS_PROJECT_END +
            '\n'
        ),
      ],
      [
        'overlapping',
        Buffer.from(
          AGENTS_MANAGED_BEGIN +
            '\nRead `ai/README.md`.\n' +
            AGENTS_PROJECT_BEGIN +
            '\n' +
            AGENTS_MANAGED_END +
            '\n' +
            AGENTS_PROJECT_END +
            '\n'
        ),
      ],
    ];
    for (const [label, broken] of markerCases) {
      check('agents-marker-' + label + '-unparseable', parseAgentsRegions(broken) == null, true);
      const markerRoot = path.join(parent, 'agents-marker-' + label);
      install({ sourceRoot, targetRoot: markerRoot });
      downgradeProfile(markerRoot);
      write(markerRoot, 'AGENTS.md', broken);
      fs.rmSync(path.join(markerRoot, 'ai', 'README.md'));
      const markerUpdate = install({ sourceRoot, targetRoot: markerRoot, update: true });
      check('agents-marker-' + label + '-conflicts', markerUpdate.conflicts.includes('AGENTS.md'), true);
      check(
        'agents-marker-' + label + '-applies-nothing',
        markerUpdate.added.length + markerUpdate.updated.length,
        0
      );
      check(
        'agents-marker-' + label + '-keeps-bytes',
        fs.readFileSync(path.join(markerRoot, 'AGENTS.md')).equals(broken),
        true
      );
      check(
        'agents-marker-' + label + '-skips-missing-file',
        fs.existsSync(path.join(markerRoot, 'ai', 'README.md')),
        false
      );
    }

    const markerLikeProject = composeAgentsFile(
      templateAgents,
      Buffer.from('\nDiscuss ADK-MANAGED regions in docs; do not invent markers.\n')
    );
    check('agents-marker-like-project-parses', Boolean(parseAgentsRegions(markerLikeProject)), true);
    const markerLikeRoot = path.join(parent, 'agents-marker-like-project');
    install({ sourceRoot, targetRoot: markerLikeRoot });
    downgradeProfile(markerLikeRoot);
    write(markerLikeRoot, 'AGENTS.md', markerLikeProject);
    const markerLikeUpdate = install({ sourceRoot, targetRoot: markerLikeRoot, update: true });
    const markerLikeParsed = parseAgentsRegions(fs.readFileSync(path.join(markerLikeRoot, 'AGENTS.md')));
    check('agents-marker-like-project-status', markerLikeUpdate.migrationStatus, 'succeeded');
    check(
      'agents-marker-like-project-preserved',
      Boolean(markerLikeParsed) &&
        markerLikeParsed.project.equals(Buffer.from('\nDiscuss ADK-MANAGED regions in docs; do not invent markers.\n')),
      true
    );

    const rollbackAgentsRoot = path.join(parent, 'agents-rollback');
    install({ sourceRoot, targetRoot: rollbackAgentsRoot });
    downgradeProfile(rollbackAgentsRoot);
    write(rollbackAgentsRoot, 'AGENTS.md', vifAgents);
    const agentsRollback = install({ sourceRoot, targetRoot: rollbackAgentsRoot, update: true, failAfterApply: 1 });
    check('agents-rollback-attempted', agentsRollback.rollback, true);
    check('agents-rollback-succeeded', agentsRollback.rollbackSucceeded, true);
    check('agents-rollback-status', agentsRollback.migrationStatus, 'rolled-back');
    check('agents-rollback-wrote-agents-first', agentsRollback.appliedOrder[0], 'AGENTS.md');
    check('agents-rollback-restores-bytes', fs.readFileSync(path.join(rollbackAgentsRoot, 'AGENTS.md')).equals(vifAgents), true);
    check(
      'agents-rollback-keeps-version',
      JSON.parse(fs.readFileSync(path.join(rollbackAgentsRoot, 'ai', 'project', 'profile.json'), 'utf8')).coreVersion,
      '1.1.0'
    );

    const overflowRoot = path.join(parent, 'agents-overflow');
    install({ sourceRoot, targetRoot: overflowRoot });
    downgradeProfile(overflowRoot);
    let overflowAgents = 'Read `ai/README.md` and `ai/core/lifecycle.md`. Use **Single-agent fallback**.\n';
    while (overflowAgents.length < 5800) overflowAgents += 'x';
    const overflowBuffer = Buffer.from(overflowAgents);
    write(overflowRoot, 'AGENTS.md', overflowBuffer);
    const overflowUpdate = install({ sourceRoot, targetRoot: overflowRoot, update: true });
    check('agents-composed-overflow-conflicts', overflowUpdate.conflicts.includes('AGENTS.md'), true);
    check('agents-composed-overflow-applies-nothing', overflowUpdate.added.length + overflowUpdate.updated.length, 0);
    check('agents-composed-overflow-does-not-truncate', fs.readFileSync(path.join(overflowRoot, 'AGENTS.md')).equals(overflowBuffer), true);

    const lengthOverhead = agentsPolicyLength(composeAgentsFile(templateAgents, Buffer.from('')));
    const lengthLfPad = 'x'.repeat(AGENTS_MAX_LENGTH - lengthOverhead);
    const lengthAtMaxLf = composeAgentsFile(templateAgents, Buffer.from(lengthLfPad));
    const lengthAtMaxCrlf = composeAgentsFile(
      templateAgents,
      Buffer.from('\r\n' + 'x'.repeat(AGENTS_MAX_LENGTH - lengthOverhead - 1))
    );
    const lengthOverMax = composeAgentsFile(templateAgents, Buffer.from(lengthLfPad + 'y'));
    check('agents-policy-length-lf-at-max', agentsPolicyLength(lengthAtMaxLf), AGENTS_MAX_LENGTH);
    check('agents-policy-length-crlf-at-max', agentsPolicyLength(lengthAtMaxCrlf), AGENTS_MAX_LENGTH);
    check(
      'agents-policy-length-crlf-raw-exceeds-policy',
      lengthAtMaxCrlf.toString('utf8').length > AGENTS_MAX_LENGTH,
      true
    );
    check('agents-policy-length-lf-crlf-equivalent', agentsPolicyLength(lengthAtMaxLf), agentsPolicyLength(lengthAtMaxCrlf));
    check('agents-policy-length-at-max-allowed', agentsExceedsMaxLength(lengthAtMaxLf), false);
    check('agents-policy-length-over-max-rejected', agentsExceedsMaxLength(lengthOverMax), true);

    const lengthCrlfRoot = path.join(parent, 'agents-policy-crlf-at-max');
    install({ sourceRoot, targetRoot: lengthCrlfRoot });
    downgradeProfile(lengthCrlfRoot);
    write(lengthCrlfRoot, 'AGENTS.md', lengthAtMaxCrlf);
    const lengthCrlfUpdate = install({ sourceRoot, targetRoot: lengthCrlfRoot, update: true });
    const lengthCrlfWritten = fs.readFileSync(path.join(lengthCrlfRoot, 'AGENTS.md'));
    const lengthCrlfState = JSON.parse(
      fs.readFileSync(path.join(lengthCrlfRoot, 'ai', 'install', 'managed-state.json'), 'utf8')
    );
    check('agents-policy-crlf-at-max-status', lengthCrlfUpdate.migrationStatus, 'succeeded');
    check('agents-policy-crlf-at-max-conflicts', lengthCrlfUpdate.conflicts.length, 0);
    check('agents-policy-crlf-at-max-receipt-matches-disk', lengthCrlfState.files['AGENTS.md'], sha256(lengthCrlfWritten));
    check(
      'agents-policy-crlf-at-max-keeps-project',
      Boolean(parseAgentsRegions(lengthCrlfWritten)) &&
        parseAgentsRegions(lengthCrlfWritten).project.equals(Buffer.from('\r\n' + 'x'.repeat(AGENTS_MAX_LENGTH - lengthOverhead - 1))),
      true
    );

    const lengthOverRoot = path.join(parent, 'agents-policy-over-max-compose');
    install({ sourceRoot, targetRoot: lengthOverRoot });
    downgradeProfile(lengthOverRoot);
    write(lengthOverRoot, 'AGENTS.md', lengthOverMax);
    fs.rmSync(path.join(lengthOverRoot, 'ai', 'README.md'));
    const lengthOverUpdate = install({ sourceRoot, targetRoot: lengthOverRoot, update: true });
    check('agents-policy-over-max-compose-conflicts', lengthOverUpdate.conflicts.includes('AGENTS.md'), true);
    check(
      'agents-policy-over-max-compose-applies-nothing',
      lengthOverUpdate.added.length + lengthOverUpdate.updated.length,
      0
    );
    check(
      'agents-policy-over-max-compose-keeps-bytes',
      fs.readFileSync(path.join(lengthOverRoot, 'AGENTS.md')).equals(lengthOverMax),
      true
    );
    check('agents-policy-over-max-compose-skips-missing-file', fs.existsSync(path.join(lengthOverRoot, 'ai', 'README.md')), false);

    let unmarkedAtMax =
      'Read `ai/README.md` and `ai/core/lifecycle.md`. Use **Single-agent fallback**.\r\n';
    while (agentsPolicyLength(unmarkedAtMax) < AGENTS_MAX_LENGTH) unmarkedAtMax += 'x';
    unmarkedAtMax = unmarkedAtMax.slice(0, unmarkedAtMax.length - (agentsPolicyLength(unmarkedAtMax) - AGENTS_MAX_LENGTH));
    const unmarkedAtMaxBuffer = Buffer.from(unmarkedAtMax);
    check('agents-policy-unmarked-at-max', agentsPolicyLength(unmarkedAtMaxBuffer), AGENTS_MAX_LENGTH);
    check(
      'agents-policy-unmarked-at-max-raw-exceeds',
      unmarkedAtMaxBuffer.toString('utf8').length > AGENTS_MAX_LENGTH,
      true
    );
    const unmarkedAtMaxRoot = path.join(parent, 'agents-policy-unmarked-at-max');
    fs.mkdirSync(unmarkedAtMaxRoot);
    write(unmarkedAtMaxRoot, 'AGENTS.md', unmarkedAtMaxBuffer);
    const unmarkedAtMaxInstall = install({ sourceRoot, targetRoot: unmarkedAtMaxRoot });
    check('agents-policy-unmarked-at-max-status', unmarkedAtMaxInstall.migrationStatus, 'succeeded');
    check('agents-policy-unmarked-at-max-not-conflict', unmarkedAtMaxInstall.conflicts.includes('AGENTS.md'), false);
    check(
      'agents-policy-unmarked-at-max-preserves',
      fs.readFileSync(path.join(unmarkedAtMaxRoot, 'AGENTS.md')).equals(unmarkedAtMaxBuffer),
      true
    );

    const unmarkedOver = Buffer.from(unmarkedAtMax + 'y');
    check('agents-policy-unmarked-over-max', agentsExceedsMaxLength(unmarkedOver), true);
    const unmarkedOverRoot = path.join(parent, 'agents-policy-unmarked-over-max');
    fs.mkdirSync(unmarkedOverRoot);
    write(unmarkedOverRoot, 'AGENTS.md', unmarkedOver);
    const unmarkedOverInstall = install({ sourceRoot, targetRoot: unmarkedOverRoot });
    check('agents-policy-unmarked-over-max-conflicts', unmarkedOverInstall.conflicts.includes('AGENTS.md'), true);
    check(
      'agents-policy-unmarked-over-max-applies-nothing',
      unmarkedOverInstall.added.length + unmarkedOverInstall.updated.length,
      0
    );

    const customizedCanonicalRoot = path.join(parent, 'customized-canonical');
    install({ sourceRoot, targetRoot: customizedCanonicalRoot });
    write(customizedCanonicalRoot, 'ai/agents/implementer.md', '# Consumer customized implementer\n');
    write(customizedCanonicalRoot, '.codex/agents/implementer.toml', '# Consumer customized Codex adapter\n');
    const customizedBefore = fs.readFileSync(path.join(customizedCanonicalRoot, 'ai', 'core', 'lifecycle.md'), 'utf8');
    const customizedResult = install({ sourceRoot, targetRoot: customizedCanonicalRoot, update: true });
    check('customized-canonical-conflicts', customizedResult.conflicts.includes('ai/agents/implementer.md'), true);
    check('customized-codex-conflicts', customizedResult.conflicts.includes('.codex/agents/implementer.toml'), true);
    check('customized-conflict-preserves-other-files',
      fs.readFileSync(path.join(customizedCanonicalRoot, 'ai', 'core', 'lifecycle.md'), 'utf8'), customizedBefore);
    check('customized-conflict-preserves-instruction',
      fs.readFileSync(path.join(customizedCanonicalRoot, 'ai', 'agents', 'implementer.md'), 'utf8'),
      '# Consumer customized implementer\n');

    const profileDestination = 'ai/project/profile.json';
    const receiptDestination = 'ai/install/managed-state.json';
    const journalDestination = 'ai/install/update-journal.json';
    const bootstrapPath = path.join(sourceRoot, 'ai', 'install', 'bootstrap.mjs');

    function seedTransactionFixture(label) {
      const fixturePath = path.join(parent, 'transaction-' + label);
      fs.mkdirSync(fixturePath, { recursive: true });
      const targetRoot = fs.realpathSync(fixturePath);
      const options = { sourceRoot, targetRoot, update: true };
      const fresh = install({ sourceRoot, targetRoot });
      if (fresh.migrationStatus !== 'succeeded') throw new Error(JSON.stringify(fresh));
      downgradeProfile(targetRoot);
      const profilePath = path.join(targetRoot, profileDestination);
      const receiptPath = path.join(targetRoot, receiptDestination);
      const original = fs.readFileSync(profilePath);
      const older = JSON.parse(original);
      const edit = Buffer.from(JSON.stringify({ ...older, project: { ...older.project, name: 'External change' } }) + '\r\n');
      // Ensure a receipt rollback must restore different bytes.
      write(targetRoot, receiptDestination, Buffer.concat([fs.readFileSync(receiptPath), Buffer.from(' ')]));
      return { options, targetRoot, profilePath, receiptPath, original, edit };
    }

    function saveIndependently(destination, bytes) {
      const child = spawnSync(process.execPath, ['-e', `
        require('fs').writeFileSync(process.argv[1], Buffer.from(process.argv[2], 'base64'));
      `, destination, bytes.toString('base64')], { encoding: 'utf8', timeout: 10000 });
      if (child.status !== 0 || !fs.readFileSync(destination).equals(bytes)) {
        throw new Error('Could not save independent fixture edit: ' + child.stderr);
      }
    }

    function evidenceContains(directory, bytes) {
      if (!directory || !fs.existsSync(directory)) return false;
      return fs.readdirSync(directory, { withFileTypes: true }).some((entry) => {
        const file = path.join(directory, entry.name);
        return entry.isDirectory() ? evidenceContains(file, bytes) :
          entry.isFile() && fs.readFileSync(file).equals(bytes);
      });
    }

    const editOther = Buffer.from('Independent edit to second destination\r\n');
    for (const scenario of [
      'after-journal', 'before-backup', 'before-first-displacement', 'between-writes', 'rename-boundary',
      'after-displacement', 'recreated-before-publication', 'recreated-before-restoration',
      'during-rollback', 'after-applied-write', 'multiple-edits', 'no-edit',
    ]) {
      const { options, targetRoot, profilePath, receiptPath, original, edit } = seedTransactionFixture(scenario);
      const label = 'concurrent-update-' + scenario;
      const rollbackRace = scenario === 'during-rollback' || scenario === 'recreated-before-restoration';
      const readFileSync = fs.readFileSync;
      const renameSync = fs.renameSync;
      const linkSync = fs.linkSync;
      let triggered = false;
      let replaceAtLink;
      let held;
      let result;
      const openProfile = scenario === 'after-displacement' ? fs.openSync(profilePath, 'r+') : null;
      function inject(destination, bytes) {
        if (triggered) return;
        triggered = true;
        saveIndependently(destination, bytes);
      }
      try {
        // Replay the ownership gap at the actual filesystem call. The old
        // installer renamed over the live path; the new one must capture it.
        if (scenario === 'rename-boundary') {
          fs.renameSync = (from, to) => {
            if (from === profilePath || to === profilePath) inject(profilePath, edit);
            return renameSync(from, to);
          };
        }
        if (scenario.startsWith('recreated-before-')) {
          fs.linkSync = (from, to) => {
            if (to === replaceAtLink) inject(to, to === receiptPath ? editOther : edit);
            return linkSync(from, to);
          };
        }
        if (scenario === 'before-backup') {
          const profileIdentity = fs.statSync(profilePath);
          fs.readFileSync = (file, ...args) => {
            const bytes = readFileSync(file, ...args);
            const opened = typeof file === 'number' ? fs.fstatSync(file) : null;
            if (file === profilePath || (opened?.dev === profileIdentity.dev && opened.ino === profileIdentity.ino)) {
              inject(profilePath, edit);
            }
            return bytes;
          };
        }
        result = install({
          ...options,
          failAfterApply: rollbackRace ? 1 : null,
          onTransactionEvent({ phase, path: relative, holdingPath }) {
            if (scenario === 'after-journal' && phase === 'journal-published') inject(profilePath, edit);
            if (scenario === 'before-first-displacement' && phase === 'before-displacement') inject(receiptPath, editOther);
            if (scenario === 'between-writes' && phase === 'after-publication' && relative === receiptDestination) {
              inject(profilePath, edit);
            }
            if (scenario === 'after-applied-write' && phase === 'after-publication' && relative === receiptDestination) {
              inject(receiptPath, editOther);
            }
            if (scenario === 'after-displacement' && phase === 'after-displacement' && relative === profileDestination) {
              held = holdingPath;
              // The writer keeps the file handle that was opened before the
              // installer moved the live path to its private holding slot.
              const child = spawnSync(process.execPath, ['-e', `
                const fs = require('fs');
                fs.ftruncateSync(3, 0);
                fs.writeFileSync(3, Buffer.from(process.argv[1], 'base64'));
              `, edit.toString('base64')], { stdio: ['ignore', 'pipe', 'pipe', openProfile], timeout: 10000 });
              triggered = child.status === 0 && fs.readFileSync(held).equals(edit);
            }
            if (scenario === 'recreated-before-publication' && phase === 'before-publication' && relative === profileDestination) {
              held = holdingPath;
              replaceAtLink = profilePath;
            }
            if (rollbackRace && relative === receiptDestination) {
              if (scenario === 'during-rollback' && phase === 'before-recovery-displacement') inject(receiptPath, editOther);
              if (scenario === 'recreated-before-restoration' && phase === 'before-restoration') replaceAtLink = receiptPath;
            }
            if (scenario === 'multiple-edits' && phase === 'after-publication' && relative === receiptDestination && !triggered) {
              inject(profilePath, edit);
              saveIndependently(receiptPath, editOther);
            }
          },
        });
      } finally {
        fs.renameSync = renameSync;
        fs.readFileSync = readFileSync;
        fs.linkSync = linkSync;
        if (openProfile !== null) fs.closeSync(openProfile);
      }

      if (scenario === 'no-edit') {
        check(label + '-succeeds', result.migrationStatus, 'succeeded');
        check(label + '-version-updated', JSON.parse(fs.readFileSync(profilePath)).coreVersion, kitVersion);
        check(label + '-profile-activated-last', result.appliedOrder.at(-1), profileDestination);
        check(label + '-no-active-journal', fs.existsSync(path.join(targetRoot, journalDestination)), false);
        check(label + '-archive-retains-original', evidenceContains(result.archivePath, original), true);
        continue;
      }
      const receiptEdited = rollbackRace || ['before-first-displacement', 'after-applied-write', 'multiple-edits'].includes(scenario);
      const editPath = receiptEdited ? receiptPath : profilePath;
      const expectedBytes = receiptEdited ? editOther : edit;
      const evidence = result.backupPath ?? result.archivePath;
      check(label + '-writer-fired', triggered, true);
      check(label + '-explicit-failure', result.migrationStatus !== 'succeeded' && result.errors.length > 0, true);
      // The profile is the first detected conflict when both destinations change.
      const reportedPath = receiptEdited && scenario !== 'multiple-edits' ? receiptDestination : profileDestination;
      check(label + '-reports-path', result.errors.some(({ message }) => message.includes(
        reportedPath,
      )), true);
      check(label + '-preserves-exact-edit', fs.existsSync(editPath) && fs.readFileSync(editPath).equals(expectedBytes), true);
      if (scenario !== 'before-backup') {
        check(label + '-retains-evidence', Boolean(evidence && fs.existsSync(evidence)), true);
      }
      if (scenario === 'rename-boundary' || scenario === 'after-journal') {
        check(label + '-retains-journal', Boolean(result.recoveryPath && fs.existsSync(result.recoveryPath)), true);
      }
      if (held) {
        check(label + '-held-version-survives', fs.existsSync(held) && fs.readFileSync(held).equals(
          scenario === 'after-displacement' ? edit : original,
        ), true);
      }
      if (scenario === 'before-first-displacement') {
        check(label + '-no-payload-published', result.appliedOrder.length, 0);
        check(label + '-profile-preserved', fs.readFileSync(profilePath).equals(original), true);
      }
      if (scenario === 'between-writes') check(label + '-receipt-applied-first', result.appliedOrder[0], receiptDestination);
      if (scenario === 'multiple-edits') {
        check(label + '-preserves-second-edit', fs.readFileSync(profilePath).equals(edit), true);
        const journal = fs.readFileSync(result.recoveryPath);
        for (let retry = 0; retry < 2; retry += 1) {
          const retried = install(options);
          check(label + '-retry-stops-' + retry, retried.migrationStatus, 'recovery-failed');
          check(label + '-retry-preserves-both-edits-' + retry,
            fs.readFileSync(profilePath).equals(edit) && fs.readFileSync(receiptPath).equals(editOther), true);
          check(label + '-retry-retains-active-evidence-' + retry,
            fs.existsSync(result.recoveryPath) && JSON.parse(fs.readFileSync(result.recoveryPath)).version === JSON.parse(journal).version, true);
        }
      }
    }

    const installerOwner = '.adk-transactions/lock/owner.json';
    const competing = seedTransactionFixture('competing-process');
    let competingReport;
    const firstInstaller = install({
      ...competing.options,
      onTransactionEvent({ phase }) {
        if (phase !== 'journal-published') return;
        const journal = path.join(competing.targetRoot, journalDestination);
        const activeJournal = fs.readFileSync(journal);
        const owner = fs.readFileSync(path.join(competing.targetRoot, installerOwner));
        const second = spawnSync(process.execPath, [
          bootstrapPath, '--source', sourceRoot, '--target', competing.targetRoot, '--update',
        ], { encoding: 'utf8', timeout: 10000 });
        competingReport = JSON.parse(second.stdout);
        check('transaction-competing-process-exit', second.status, 4);
        check('transaction-competing-process-keeps-journal', fs.readFileSync(journal).equals(activeJournal), true);
        check('transaction-competing-process-keeps-lock', fs.readFileSync(path.join(competing.targetRoot, installerOwner)).equals(owner), true);
        check('transaction-competing-process-keeps-profile', fs.readFileSync(competing.profilePath).equals(competing.original), true);
      },
    });
    check('transaction-competing-process-reports-lock', competingReport?.errors.some(({ message }) => /lock/i.test(message)), true);
    check('transaction-competing-process-first-completes', firstInstaller.migrationStatus, 'succeeded');

    const childFixture = path.join(parent, 'interrupted-transaction.mjs');
    fs.writeFileSync(childFixture, `
      import fs from 'node:fs';
      import { pathToFileURL } from 'node:url';
      const [bootstrap, options, boundary, receipt, processRecord] = process.argv.slice(2);
      const { install } = await import(pathToFileURL(bootstrap));
      fs.writeFileSync(processRecord, String(process.pid));
      const result = install({
        ...JSON.parse(options),
        onTransactionEvent({ phase, path }) {
          if (phase === boundary && (!path || path === receipt)) process.exit(91);
        },
      });
      console.log(JSON.stringify(result));
    `);
    for (const boundary of ['journal-published', 'after-displacement', 'after-publication', 'before-terminal']) {
      const label = 'transaction-interrupted-' + boundary;
      const fixture = seedTransactionFixture(label);
      const processRecord = path.join(parent, 'owner-' + boundary + '.txt');
      const journal = path.join(fixture.targetRoot, journalDestination);
      const ownerPath = path.join(fixture.targetRoot, installerOwner);
      const child = spawnSync(process.execPath, [
        childFixture, bootstrapPath, JSON.stringify(fixture.options), boundary, receiptDestination, processRecord,
      ], { encoding: 'utf8', timeout: 10000 });
      check(label + '-stops-at-boundary', child.status, 91);
      const journalBytes = fs.readFileSync(journal);
      const ownerBytes = fs.readFileSync(ownerPath);
      const manifest = JSON.parse(journalBytes);
      check(label + '-journal-v3', manifest.version, 3);
      const transaction = path.join(fixture.targetRoot, '.adk-transactions', 'transaction-' + manifest.id);
      const publishedInode = boundary === 'after-publication' ? fs.statSync(fixture.receiptPath).ino : null;
      if (publishedInode !== null) {
        check(label + '-proves-published-identity',
          fs.statSync(path.join(transaction, 'staged', receiptDestination)).ino, publishedInode);
      }
      check(label + '-owner-is-exited-child', JSON.parse(ownerBytes).pid, Number(fs.readFileSync(processRecord)));
      const blocked = install(fixture.options);
      check(label + '-stale-lock-fails-closed', blocked.migrationStatus !== 'succeeded' &&
        blocked.errors.some(({ message }) => /lock/i.test(message)), true);
      check(label + '-stale-lock-keeps-owner-and-intent',
        fs.readFileSync(ownerPath).equals(ownerBytes) && fs.readFileSync(journal).equals(journalBytes), true);
      // The fixture owns the whole synthetic repo and has reaped its only
      // installer. Preserve the verified lock as the manual procedure requires.
      fs.renameSync(path.dirname(ownerPath), path.join(parent, 'retired-lock-' + boundary));
      const recovered = install(fixture.options);
      check(label + '-recovers', recovered.recoveredInterruptedUpdate, true);
      check(label + '-update-finishes', recovered.migrationStatus, 'succeeded');
      check(label + '-no-active-journal', fs.existsSync(journal), false);
      if (publishedInode !== null) {
        check(label + '-retains-owned-capture',
          fs.statSync(path.join(transaction, 'rollback', receiptDestination)).ino, publishedInode);
      }
      const retried = install(fixture.options);
      check(label + '-repeat-succeeds', retried.migrationStatus, 'succeeded');
      check(label + '-repeat-does-not-recover-again', retried.recoveredInterruptedUpdate, false);
    }

    const rollbackRoot = path.join(parent, 'transaction-rollback');
    install({ sourceRoot, targetRoot: rollbackRoot });
    const rollbackProfilePath = path.join(rollbackRoot, 'ai', 'project', 'profile.json');
    const rollbackProfile = JSON.parse(fs.readFileSync(rollbackProfilePath, 'utf8'));
    rollbackProfile.coreVersion = '1.3.0';
    delete rollbackProfile.workflowCapabilities;
    write(rollbackRoot, 'ai/project/profile.json', JSON.stringify(rollbackProfile, null, 2) + '\n');
    const rollbackResult = install({ sourceRoot, targetRoot: rollbackRoot, update: true, failAfterApply: 1 });
    const rollbackAfter = JSON.parse(fs.readFileSync(rollbackProfilePath, 'utf8'));
    check('transaction-failure-rolls-back', rollbackResult.rollback, true);
    check('transaction-failure-rollback-succeeds', rollbackResult.rollbackSucceeded, true);
    check('transaction-failure-status', rollbackResult.migrationStatus, 'rolled-back');
    check('transaction-failure-has-no-recovery-path', rollbackResult.recoveryPath, null);
    check('transaction-failure-keeps-version', rollbackAfter.coreVersion, '1.3.0');
    check('transaction-failure-keeps-capabilities-disabled', rollbackAfter.workflowCapabilities, undefined);

    const rollbackFailureRoot = path.join(parent, 'transaction-rollback-failure');
    install({ sourceRoot, targetRoot: rollbackFailureRoot });
    const rollbackFailureProfilePath = path.join(rollbackFailureRoot, 'ai', 'project', 'profile.json');
    const rollbackFailureProfile = JSON.parse(fs.readFileSync(rollbackFailureProfilePath, 'utf8'));
    rollbackFailureProfile.coreVersion = '1.3.0';
    delete rollbackFailureProfile.workflowCapabilities;
    write(rollbackFailureRoot, 'ai/project/profile.json', JSON.stringify(rollbackFailureProfile, null, 2) + '\n');
    fs.rmSync(path.join(rollbackFailureRoot, 'ai', 'install', 'managed-state.json'));
    const rollbackFailure = install({
      sourceRoot,
      targetRoot: rollbackFailureRoot,
      update: true,
      failAfterApply: 1,
      failRollback: true,
    });
    const rollbackFailureAfter = JSON.parse(fs.readFileSync(rollbackFailureProfilePath, 'utf8'));
    check('rollback-failure-status-truthful', rollbackFailure.migrationStatus, 'recovery-failed');
    check('rollback-failure-not-reported-successful', rollbackFailure.rollbackSucceeded, false);
    check('rollback-failure-recovery-path-exists', fs.existsSync(rollbackFailure.recoveryPath), true);
    check('rollback-failure-backup-path-exists', fs.existsSync(rollbackFailure.backupPath), true);
    check('rollback-failure-does-not-activate-profile', rollbackFailureAfter.workflowCapabilities, undefined);
    check('rollback-failure-applied-receipt-before-profile', rollbackFailure.appliedOrder.at(-1), 'ai/install/managed-state.json');
    check(
      'rollback-failure-manual-action-is-truthful',
      rollbackFailure.manualActions.some((action) => action.includes('Automatic rollback failed')), true
    );
    const recoveredRollbackFailure = install({ sourceRoot, targetRoot: rollbackFailureRoot, update: true });
    check('rollback-failure-next-run-recovers', recoveredRollbackFailure.recoveredInterruptedUpdate, true);
    check('rollback-failure-next-run-succeeds', recoveredRollbackFailure.migrationStatus, 'succeeded');

    const interruptedRoot = path.join(parent, 'interrupted-update');
    install({ sourceRoot, targetRoot: interruptedRoot });
    const lifecycleRelative = 'ai/core/lifecycle.md';
    const interruptedPath = path.join(interruptedRoot, lifecycleRelative);
    const interruptedLifecycle = fs.readFileSync(interruptedPath);
    const plannedLifecycle = 'partially applied bytes\n';
    const interruptedBackup = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-dev-kit-backup-interrupted-test-'));
    write(interruptedBackup, lifecycleRelative, interruptedLifecycle);
    const legacyJournalBytes = JSON.stringify({
      version: 2,
      backupRoot: interruptedBackup,
      entries: [{
        path: lifecycleRelative, existed: true,
        originalHash: sha256(interruptedLifecycle), plannedHash: sha256(plannedLifecycle),
      }],
    }, null, 2) + '\n';
    write(interruptedRoot, journalDestination, legacyJournalBytes);
    const legacyCrashOwner = path.join(parent, 'legacy-recovery-owner.txt');
    const legacyCrash = spawnSync(process.execPath, [
      childFixture, bootstrapPath, JSON.stringify({ sourceRoot, targetRoot: interruptedRoot, update: true }),
      'before-terminal', lifecycleRelative, legacyCrashOwner,
    ], { encoding: 'utf8', timeout: 10000 });
    const legacyLock = path.join(interruptedRoot, installerOwner);
    check('legacy-recovery-interrupted-before-terminal', legacyCrash.status, 91);
    check('legacy-recovery-interrupted-owner', JSON.parse(fs.readFileSync(legacyLock)).pid,
      Number(fs.readFileSync(legacyCrashOwner)));
    fs.renameSync(path.dirname(legacyLock), path.join(parent, 'retired-lock-legacy-recovery'));
    const templatePath = path.join(parent, 'legacy-payload-template');
    fs.writeFileSync(templatePath, plannedLifecycle);
    fs.renameSync(interruptedPath, path.join(parent, 'archived-legacy-original'));
    saveIndependently(interruptedPath, Buffer.from(plannedLifecycle));
    const independentInode = fs.statSync(interruptedPath).ino;
    check('legacy-recovery-restart-independent-inode', independentInode !== fs.statSync(templatePath).ino, true);
    const resumedLegacy = install({ sourceRoot, targetRoot: interruptedRoot, update: true });
    check('legacy-recovery-restart-refuses-matching-payload', resumedLegacy.migrationStatus, 'recovery-failed');
    check('legacy-recovery-restart-retains-live-inode', fs.statSync(interruptedPath).ino, independentInode);
    check('legacy-recovery-restart-retains-live-bytes', fs.readFileSync(interruptedPath, 'utf8'), plannedLifecycle);
    check('legacy-recovery-restart-retains-journal', fs.readFileSync(resumedLegacy.recoveryPath, 'utf8'), legacyJournalBytes);
    const legacySidecar = path.join(interruptedRoot, '.adk-transactions', 'transaction-legacy-' + sha256(legacyJournalBytes));
    check('legacy-recovery-restart-retains-held-original',
      fs.readFileSync(path.join(legacySidecar, 'holding', lifecycleRelative)).equals(interruptedLifecycle), true);

    for (const phase of ['recovery-pending', 'completed']) {
      // Simulate the old hash-only recovery having captured the independent
      // inode before exiting, with or without a completed progress record.
      const captured = path.join(legacySidecar, 'rollback', lifecycleRelative);
      if (phase === 'recovery-pending') {
        fs.mkdirSync(path.dirname(captured), { recursive: true });
        fs.renameSync(interruptedPath, captured);
      } else {
        fs.writeFileSync(interruptedPath, interruptedLifecycle);
      }
      write(legacySidecar, 'state.json', JSON.stringify({
        phase, entries: { [lifecycleRelative]: { apply: 'published', recovery: phase === 'completed' ? 'published' : 'recovery-pending' } },
      }));
      const restarted = install({ sourceRoot, targetRoot: interruptedRoot, update: true });
      const label = 'legacy-recovery-old-capture-' + phase;
      check(label + '-blocks', restarted.migrationStatus, 'recovery-failed');
      check(label + '-keeps-live-state', fs.existsSync(interruptedPath), phase === 'completed');
      check(label + '-keeps-captured-inode', fs.statSync(captured).ino, independentInode);
      check(label + '-keeps-captured-bytes', fs.readFileSync(captured, 'utf8'), plannedLifecycle);
      check(label + '-keeps-journal', fs.readFileSync(restarted.recoveryPath, 'utf8'), legacyJournalBytes);
    }

    for (const scenario of ['restored', 'identical', 'mixed', 'edited', 'new-edited', 'new-invalid', 'missing-backup', 'changed-backup', 'legacy', 'legacy-restored']) {
      const targetRoot = path.join(parent, 'recovery-' + scenario);
      const backupRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-dev-kit-backup-fixture-'));
      try {
        const journal = 'ai/install/update-journal.json';
        const legacy = scenario.startsWith('legacy');
        const restored = scenario.endsWith('restored');
        const original = fs.readFileSync(path.join(sourceRoot, 'AGENTS.md'), 'utf8');
        const planned = original.replace(AGENTS_PROJECT_END, 'Installed text\n' + AGENTS_PROJECT_END);
        const current = restored || scenario === 'mixed' ? original : scenario === 'edited'
          ? planned.replace(AGENTS_PROJECT_END, 'Consumer edit\n' + AGENTS_PROJECT_END) : planned;
        const created = scenario === 'new-edited' ? 'consumer edit' : 'installed';
        if (scenario !== 'missing-backup') {
          write(backupRoot, 'AGENTS.md', scenario === 'changed-backup' ? 'damaged' : original);
        }
        if (scenario === 'identical') {
          fs.mkdirSync(targetRoot, { recursive: true });
          saveIndependently(path.join(targetRoot, 'AGENTS.md'), Buffer.from(current));
        } else {
          write(targetRoot, 'AGENTS.md', current);
        }
        if (scenario === 'mixed') saveIndependently(path.join(targetRoot, 'new-file'), Buffer.from(created));
        else if (scenario !== 'restored') write(targetRoot, 'new-file', created);
        const projectInode = fs.statSync(path.join(targetRoot, 'AGENTS.md')).ino;
        const entries = [{ path: 'AGENTS.md', existed: true }];
        if (!legacy) {
          Object.assign(entries[0], { originalHash: sha256(original), plannedHash: sha256(planned) });
          entries.push({ path: 'new-file', existed: false, originalHash: null, plannedHash: sha256('installed') });
          if (scenario === 'new-invalid') entries[1].originalHash = sha256('installed');
        }
        const journalBytes = JSON.stringify({ version: legacy ? 1 : 2, backupRoot, entries });
        write(targetRoot, journal, journalBytes);
        const result = install({ sourceRoot, targetRoot, update: true });
        const label = 'recovery-' + scenario;
        check(label + '-preserves-project', fs.readFileSync(path.join(targetRoot, 'AGENTS.md'), 'utf8') === current, true);
        check(label + '-preserves-project-inode', fs.statSync(path.join(targetRoot, 'AGENTS.md')).ino, projectInode);
        if (restored) {
          check(label + '-recovered', result.recoveredInterruptedUpdate, true);
          check(label + '-preserves-original-vacancy', fs.existsSync(path.join(targetRoot, 'new-file')), legacy);
          check(label + '-clears-journal', fs.existsSync(path.join(targetRoot, journal)), false);
        } else {
          check(label + '-stops', result.migrationStatus, 'recovery-failed');
          // Under hash-only legacy journals, a planned-hash match is still ambiguous, so
          // new-edited can surface AGENTS.md before new-file. new-invalid fails entry checks
          // on new-file; mixed keeps AGENTS.md already restored.
          check(label + '-identifies-path', result.errors[0].message.includes(
            scenario === 'mixed' || scenario === 'new-invalid' ? 'new-file' : 'AGENTS.md'
          ), true);
          check(label + '-keeps-new-file', fs.readFileSync(path.join(targetRoot, 'new-file'), 'utf8'), created);
          check(label + '-retains-journal', fs.readFileSync(result.recoveryPath, 'utf8') === journalBytes, true);
          check(label + '-reports-backup', result.backupPath, backupRoot);
          if (scenario === 'identical' || scenario === 'mixed') {
            const liveRelative = scenario === 'mixed' ? 'new-file' : 'AGENTS.md';
            const liveInode = fs.statSync(path.join(targetRoot, liveRelative)).ino;
            function rollbackHasInode(directory) {
              if (!fs.existsSync(directory)) return false;
              return fs.readdirSync(directory, { withFileTypes: true }).some((entry) => {
                const file = path.join(directory, entry.name);
                if (entry.isDirectory()) return rollbackHasInode(file);
                return entry.isFile() && file.includes(`${path.sep}rollback${path.sep}`) &&
                  fs.statSync(file).ino === liveInode;
              });
            }
            check(label + '-does-not-archive-live-inode',
              rollbackHasInode(path.join(targetRoot, '.adk-transactions')), false);
            check(label + '-ownership-conflict',
              result.errors[0].message.includes('cannot verify installer ownership'), true);
          }
          if (scenario !== 'missing-backup') {
            check(label + '-retains-backup', fs.readFileSync(path.join(backupRoot, 'AGENTS.md'), 'utf8') ===
              (scenario === 'changed-backup' ? 'damaged' : original), true);
          }
        }
      } finally {
        fs.rmSync(backupRoot, { recursive: true, force: true });
      }
    }

    const updateFailRoot = path.join(parent, 'update-copy-fail');
    install({ sourceRoot, targetRoot: updateFailRoot });
    const failProfile = JSON.parse(
      fs.readFileSync(path.join(updateFailRoot, 'ai', 'project', 'profile.json'), 'utf8')
    );
    failProfile.coreVersion = '1.1.0';
    failProfile.project.name = 'kept-on-fail';
    write(updateFailRoot, 'ai/project/profile.json', JSON.stringify(failProfile, null, 2) + '\n');
    fs.rmSync(path.join(updateFailRoot, 'ai', 'README.md'));
    fs.mkdirSync(path.join(updateFailRoot, 'ai', 'README.md'));
    const failUpdate = install({ sourceRoot, targetRoot: updateFailRoot, update: true });
    const failAfter = JSON.parse(
      fs.readFileSync(path.join(updateFailRoot, 'ai', 'project', 'profile.json'), 'utf8')
    );
    check('update-copy-failure-reports-error', failUpdate.errors.length > 0, true);
    check('update-copy-failure-does-not-bump-core-version', failAfter.coreVersion, '1.1.0');
    check('update-copy-failure-keeps-name', failAfter.project.name, 'kept-on-fail');

    const partialFailRoot = path.join(parent, 'update-partial-copy-fail');
    install({ sourceRoot, targetRoot: partialFailRoot });
    write(partialFailRoot, 'ai/core/lifecycle.md', 'stale\n');
    const partialFailProfile = JSON.parse(
      fs.readFileSync(path.join(partialFailRoot, 'ai', 'project', 'profile.json'), 'utf8')
    );
    partialFailProfile.coreVersion = '1.1.0';
    partialFailProfile.project.name = 'kept-on-partial-fail';
    write(partialFailRoot, 'ai/project/profile.json', JSON.stringify(partialFailProfile, null, 2) + '\n');
    fs.rmSync(path.join(partialFailRoot, 'ai', 'lib'), { recursive: true, force: true });
    fs.writeFileSync(path.join(partialFailRoot, 'ai', 'lib'), 'not-a-directory');
    const partialFailUpdate = install({ sourceRoot, targetRoot: partialFailRoot, update: true });
    const partialFailAfter = JSON.parse(
      fs.readFileSync(path.join(partialFailRoot, 'ai', 'project', 'profile.json'), 'utf8')
    );
    check('update-partial-fail-does-not-update-kit-file', partialFailUpdate.updated.includes('ai/core/lifecycle.md'), false);
    check('update-partial-fail-reports-error', partialFailUpdate.errors.length > 0, true);
    check('update-partial-fail-does-not-bump-core-version', partialFailAfter.coreVersion, '1.1.0');
    check('update-partial-fail-keeps-name', partialFailAfter.project.name, 'kept-on-partial-fail');

    const partialFailCliRoot = path.join(parent, 'update-partial-copy-fail-cli');
    install({ sourceRoot, targetRoot: partialFailCliRoot });
    write(partialFailCliRoot, 'ai/core/lifecycle.md', 'stale\n');
    const partialFailCliProfile = JSON.parse(
      fs.readFileSync(path.join(partialFailCliRoot, 'ai', 'project', 'profile.json'), 'utf8')
    );
    partialFailCliProfile.coreVersion = '1.1.0';
    write(partialFailCliRoot, 'ai/project/profile.json', JSON.stringify(partialFailCliProfile, null, 2) + '\n');
    fs.rmSync(path.join(partialFailCliRoot, 'ai', 'lib'), { recursive: true, force: true });
    fs.writeFileSync(path.join(partialFailCliRoot, 'ai', 'lib'), 'not-a-directory');
    const partialFailCli = spawnSync(
      process.execPath,
      [
        path.join(sourceRoot, 'ai', 'install', 'bootstrap.mjs'),
        '--source',
        sourceRoot,
        '--target',
        partialFailCliRoot,
        '--update',
      ],
      { encoding: 'utf8' }
    );
    check('update-partial-fail-cli-exit', partialFailCli.status, 4);
    check(
      'update-partial-fail-cli-explains-rollback',
      (partialFailCli.stdout + partialFailCli.stderr).includes('previous configuration was preserved or restored'),
      true
    );

    const nodeProfileRoot = path.join(parent, 'node-profile');
    write(
      nodeProfileRoot,
      'package.json',
      JSON.stringify({ name: 'plain-node', scripts: { test: 'node --test' } }) + '\n'
    );
    write(nodeProfileRoot, 'package-lock.json', '{}\n');
    install({ sourceRoot, targetRoot: nodeProfileRoot });
    const generatedNode = generateProfile({ root: nodeProfileRoot });
    check('generate-node-exit', generatedNode.exit, 0);
    check('generate-node-wrote', generatedNode.wrote, true);
    check('generate-node-name', generatedNode.profile.project.name, 'plain-node');
    check('generate-node-manager', generatedNode.profile.packageManager, 'npm');
    check('generate-node-command', generatedNode.profile.commands.test, 'npm run test');
    check('generate-node-branch-unknown', generatedNode.profile.branch.base, 'unknown');
    check('generate-node-tickets-unknown', generatedNode.profile.tickets.provider, 'unknown');
    check('generate-node-active-empty', JSON.stringify(generatedNode.profile.activeProfiles), '[]');
    check(
      'generate-node-proposed-node',
      generatedNode.proposedProfiles.some((item) => item.id === 'node'),
      true
    );
    check(
      'generate-node-writes-markdown',
      fs.readFileSync(path.join(nodeProfileRoot, 'ai', 'project', 'profile.md'), 'utf8').includes(
        'generated from repository evidence'
      ),
      true
    );

    const edited = JSON.parse(fs.readFileSync(path.join(nodeProfileRoot, 'ai', 'project', 'profile.json'), 'utf8'));
    edited.branch.base = 'dev';
    fs.writeFileSync(path.join(nodeProfileRoot, 'ai', 'project', 'profile.json'), JSON.stringify(edited, null, 2) + '\n');
    const refused = generateProfile({ root: nodeProfileRoot });
    check('generate-refuses-edited', refused.exit, 2);
    check('generate-refuses-wrote', refused.wrote, false);
    check(
      'generate-keeps-edit',
      JSON.parse(fs.readFileSync(path.join(nodeProfileRoot, 'ai', 'project', 'profile.json'), 'utf8')).branch.base,
      'dev'
    );
    const overwritten = generateProfile({ root: nodeProfileRoot, overwrite: true });
    check('generate-overwrite-exit', overwritten.exit, 0);
    check('generate-overwrite-restores-unknown-base', overwritten.profile.branch.base, 'unknown');

    const angularProfileRoot = path.join(parent, 'angular-profile');
    write(
      angularProfileRoot,
      'package.json',
      JSON.stringify({
        name: 'sample-angular',
        dependencies: { '@angular/core': '17.3.0' },
        scripts: { test: 'ng test', lint: 'ng lint' },
      }) + '\n'
    );
    write(angularProfileRoot, 'package-lock.json', '{}\n');
    write(angularProfileRoot, 'angular.json', '{}\n');
    install({ sourceRoot, targetRoot: angularProfileRoot });
    const generatedAngular = generateProfile({ root: angularProfileRoot });
    check('generate-angular-exit', generatedAngular.exit, 0);
    check('generate-angular-frameworks', JSON.stringify(generatedAngular.profile.frameworks), '["angular"]');
    check('generate-angular-active-empty', JSON.stringify(generatedAngular.profile.activeProfiles), '[]');
    check(
      'generate-angular-proposed-ts',
      generatedAngular.proposedProfiles.some((item) => item.id === 'angular-typescript'),
      true
    );
    check(
      'generate-angular-does-not-propose-node',
      generatedAngular.proposedProfiles.some((item) => item.id === 'node'),
      false
    );

    const ambiguousRoot = path.join(parent, 'ambiguous-profile');
    write(ambiguousRoot, 'package.json', JSON.stringify({ name: 'no-lock' }) + '\n');
    install({ sourceRoot, targetRoot: ambiguousRoot });
    const generatedAmbiguous = generateProfile({ root: ambiguousRoot });
    check('generate-ambiguous-exit', generatedAmbiguous.exit, 0);
    check('generate-ambiguous-manager', generatedAmbiguous.profile.packageManager, 'unknown');
    check('generate-ambiguous-commands', JSON.stringify(generatedAmbiguous.profile.commands), '{}');
    check('generate-ambiguous-active-empty', JSON.stringify(generatedAmbiguous.profile.activeProfiles), '[]');

    const previewRoot = path.join(parent, 'preview-profile');
    write(previewRoot, 'package.json', JSON.stringify({ name: 'preview-app' }) + '\n');
    write(previewRoot, 'package-lock.json', '{}\n');
    install({ sourceRoot, targetRoot: previewRoot });
    const previewed = generateProfile({ root: previewRoot, preview: true });
    check('generate-preview-exit', previewed.exit, 0);
    check('generate-preview-wrote', previewed.wrote, false);
    check(
      'generate-preview-leaves-stub',
      JSON.parse(fs.readFileSync(path.join(previewRoot, 'ai', 'project', 'profile.json'), 'utf8')).project.name,
      'unknown'
    );
    const previewCli = spawnSync(
      process.execPath,
      [path.join(sourceRoot, 'ai', 'discovery', 'generate-profile.mjs'), '--root', previewRoot, '--preview'],
      { encoding: 'utf8' }
    );
    check('generate-preview-cli-exit', previewCli.status ?? 1, 0);

    const outsideCwd = path.join(parent, 'outside-cwd');
    fs.mkdirSync(outsideCwd);
    write(outsideCwd, 'README.md', 'not a kit\n');
    const absValidation = spawnSync(process.execPath, [path.join(installed, 'ai', 'validate.mjs')], {
      cwd: outsideCwd,
      encoding: 'utf8',
    });
    check('validate-absolute-path-from-outside-cwd', absValidation.status ?? 1, 0);
    if ((absValidation.status ?? 1) !== 0) {
      const relevant = (absValidation.stdout + absValidation.stderr)
        .split(/\r?\n/)
        .filter((line) => line.startsWith('FAIL '))
        .slice(0, 8);
      for (const line of relevant) console.log('  ' + line);
    }
    const kitFromOutside = spawnSync(process.execPath, [path.join(sourceRoot, 'ai', 'validate.mjs')], {
      cwd: outsideCwd,
      encoding: 'utf8',
    });
    check('kit-source-validate-from-outside-cwd', kitFromOutside.status ?? 1, 0);
    check(
      'kit-source-mode-from-outside-cwd',
      (kitFromOutside.stdout + kitFromOutside.stderr).includes('KIT SOURCE MODE'),
      true
    );
    const explicitRoot = spawnSync(
      process.execPath,
      [path.join(sourceRoot, 'ai', 'validate.mjs'), '--root', installed],
      { cwd: outsideCwd, encoding: 'utf8' }
    );
    check('validate-explicit-root', explicitRoot.status ?? 1, 0);
    const wrongRoot = spawnSync(
      process.execPath,
      [path.join(sourceRoot, 'ai', 'validate.mjs'), '--root', outsideCwd],
      { cwd: sourceRoot, encoding: 'utf8' }
    );
    check('validate-explicit-root-selects-target', (wrongRoot.status ?? 0) !== 0, true);

    const angularTarget = path.join(parent, 'angular-ts-html');
    fs.mkdirSync(angularTarget);
    write(
      angularTarget,
      'ai/project/profile.json',
      JSON.stringify({
        project: { name: 'other-angular-app' },
        branch: { base: 'main' },
        activeProfiles: ['angular-typescript', 'angular-html'],
      }) + '\n'
    );
    const angularInstall = install({ sourceRoot, targetRoot: angularTarget });
    const angularProfile = JSON.parse(
      fs.readFileSync(path.join(angularTarget, 'ai', 'project', 'profile.json'), 'utf8')
    );
    check(
      'ts-html-without-scss-report-profiles',
      angularInstall.angularCursorRulesCopied.join(','),
      'angular-typescript,angular-html'
    );
    check(
      'ts-html-without-scss-has-typescript-rule',
      fs.existsSync(path.join(angularTarget, '.cursor', 'rules', 'angular-typescript.mdc')),
      true
    );
    check(
      'ts-html-without-scss-has-html-rule',
      fs.existsSync(path.join(angularTarget, '.cursor', 'rules', 'ui-html.mdc')),
      true
    );
    check(
      'ts-html-without-scss-omits-scss-rule',
      fs.existsSync(path.join(angularTarget, '.cursor', 'rules', 'ui-scss.mdc')),
      false
    );
    check('angular-target-keeps-its-base', angularProfile.branch.base, 'main');
    check('angular-target-keeps-its-name', angularProfile.project.name, 'other-angular-app');

    const allAngularTarget = path.join(parent, 'all-angular-profiles');
    fs.mkdirSync(allAngularTarget);
    write(
      allAngularTarget,
      'ai/project/profile.json',
      JSON.stringify({
        project: { name: 'full-angular-app' },
        branch: { base: 'main' },
        activeProfiles: ['angular-typescript', 'angular-html', 'angular-scss'],
      }) + '\n'
    );
    const allAngularInstall = install({ sourceRoot, targetRoot: allAngularTarget });
    check(
      'all-angular-profiles-report',
      allAngularInstall.angularCursorRulesCopied.join(','),
      'angular-typescript,angular-html,angular-scss'
    );
    check(
      'all-angular-profiles-has-typescript-rule',
      fs.existsSync(path.join(allAngularTarget, '.cursor', 'rules', 'angular-typescript.mdc')),
      true
    );
    check(
      'all-angular-profiles-has-html-rule',
      fs.existsSync(path.join(allAngularTarget, '.cursor', 'rules', 'ui-html.mdc')),
      true
    );
    check(
      'all-angular-profiles-has-scss-rule',
      fs.existsSync(path.join(allAngularTarget, '.cursor', 'rules', 'ui-scss.mdc')),
      true
    );

    const cliConflict = path.join(parent, 'cli-conflict');
    fs.mkdirSync(cliConflict);
    write(cliConflict, 'AGENTS.md', '# User instructions\nDo not replace this file.\n');
    const cliConflictRun = spawnSync(
      process.execPath,
      [path.join(sourceRoot, 'ai', 'install', 'bootstrap.mjs'), '--source', sourceRoot, '--target', cliConflict],
      { encoding: 'utf8' }
    );
    check('installer-cli-conflict-exit', cliConflictRun.status, 3);
    check(
      'installer-cli-preserves-agents',
      fs.readFileSync(path.join(cliConflict, 'AGENTS.md'), 'utf8').includes('Do not replace this file.'),
      true
    );
    const cliConflictOutput = cliConflictRun.stdout + cliConflictRun.stderr;
    check(
      'installer-cli-conflict-explains-preservation',
      cliConflictOutput.includes('AGENTS.md conflict') &&
        cliConflictOutput.includes('never overwrites or auto-merges user modifications'),
      true
    );

    const cliRepeat = spawnSync(
      process.execPath,
      [path.join(sourceRoot, 'ai', 'install', 'bootstrap.mjs'), '--source', sourceRoot, '--target', installed],
      { encoding: 'utf8' }
    );
    check('installer-cli-repeat-exit', cliRepeat.status ?? 1, 0);

    const partial = path.join(parent, 'partial-copy');
    fs.mkdirSync(partial);
    fs.writeFileSync(path.join(partial, '.cursor'), 'not-a-directory');
    const partialRun = spawnSync(
      process.execPath,
      [path.join(sourceRoot, 'ai', 'install', 'bootstrap.mjs'), '--source', sourceRoot, '--target', partial],
      { encoding: 'utf8' }
    );
    check('installer-cli-partial-failure-exit', partialRun.status, 4);
    check('partial-copy-preserves-blocker', fs.readFileSync(path.join(partial, '.cursor'), 'utf8'), 'not-a-directory');
    check('partial-copy-applies-no-earlier-file', fs.existsSync(path.join(partial, 'ai', 'CORE_VERSION')), false);
    const partialReport = JSON.parse(partialRun.stdout);
    const partialReportPath = path.join(partial, 'ai', 'install', 'conflict-report.json');
    check('partial-copy-reports-error', partialReport.errors.length > 0, true);
    check('partial-copy-does-not-claim-rollback', partialReport.rollback, false);
    if (process.platform === 'linux') {
      check('partial-report-is-persisted', partialReport.reportPersistence.status, 'persisted');
      const savedPartialReport = JSON.parse(fs.readFileSync(partialReportPath, 'utf8'));
      check('partial-report-file-preserves-error', savedPartialReport.errors.length > 0, true);
      check('partial-report-file-does-not-claim-rollback', savedPartialReport.rollback, false);
    } else {
      check('partial-report-fails-closed', partialReport.reportPersistence.error?.code, 'ENOTSUP');
      check('partial-report-file-is-absent', fs.existsSync(partialReportPath), false);
    }

    const cleanSource = path.join(parent, 'clean-source');
    fs.mkdirSync(cleanSource);
    for (const input of ['ai', '.codex', 'rules', 'AGENTS.md']) {
      fs.cpSync(path.join(sourceRoot, input), path.join(cleanSource, input), { recursive: true });
    }
    check('clean-source-has-no-cursor-dir', fs.existsSync(path.join(cleanSource, '.cursor')), false);
    check('clean-source-has-no-cursorrules', fs.existsSync(path.join(cleanSource, '.cursorrules')), false);
    const cleanValidation = spawnSync(process.execPath, [path.join('ai', 'validate.mjs')], {
      cwd: cleanSource,
      encoding: 'utf8',
    });
    check('clean-clone-validation', cleanValidation.status ?? 1, 0);
    if ((cleanValidation.status ?? 1) !== 0) {
      const relevant = (cleanValidation.stdout + cleanValidation.stderr)
        .split(/\r?\n/)
        .filter((line) => line.startsWith('FAIL '))
        .slice(0, 8);
      for (const line of relevant) console.log('  ' + line);
    }
    const mismatchedSource = path.join(parent, 'mismatched-version-source');
    fs.cpSync(cleanSource, mismatchedSource, { recursive: true });
    write(mismatchedSource, 'package.json', JSON.stringify({ name: 'mismatch', version: '9.9.9' }) + '\n');
    const mismatchedTarget = path.join(parent, 'mismatched-version-target');
    const mismatchedInstall = install({ sourceRoot: mismatchedSource, targetRoot: mismatchedTarget });
    check(
      'source-version-mismatch-rejected',
      mismatchedInstall.errors.some((error) => error.message.includes('does not match ai/CORE_VERSION')),
      true
    );
    check('source-version-mismatch-applies-nothing', fs.existsSync(path.join(mismatchedTarget, 'ai', 'CORE_VERSION')), false);

    const incompleteSource = path.join(parent, 'incomplete-canonical-source');
    fs.cpSync(cleanSource, incompleteSource, { recursive: true });
    fs.rmSync(path.join(incompleteSource, 'ai', 'agents', 'ui-reviewer.md'));
    const incompleteTarget = path.join(parent, 'incomplete-canonical-target');
    const incompleteInstall = install({ sourceRoot: incompleteSource, targetRoot: incompleteTarget });
    check(
      'incomplete-canonical-source-rejected',
      incompleteInstall.errors.some((error) => error.path === 'ai/agents/ui-reviewer.md'),
      true
    );
    check('incomplete-canonical-source-applies-nothing', fs.existsSync(path.join(incompleteTarget, 'ai', 'CORE_VERSION')), false);

    const missingRuleSource = path.join(parent, 'missing-canonical-rule-source');
    fs.cpSync(cleanSource, missingRuleSource, { recursive: true });
    fs.rmSync(path.join(missingRuleSource, 'ai', 'rules', 'testing-and-quality.md'));
    const missingRuleTarget = path.join(parent, 'missing-canonical-rule-target');
    const missingRuleInstall = install({ sourceRoot: missingRuleSource, targetRoot: missingRuleTarget });
    check(
      'missing-canonical-rule-rejected',
      missingRuleInstall.errors.some((error) => error.path === 'ai/rules/testing-and-quality.md'),
      true
    );
    check('missing-canonical-rule-applies-nothing', fs.existsSync(path.join(missingRuleTarget, 'ai', 'CORE_VERSION')), false);

    const missingAgentsMdSource = path.join(parent, 'missing-agents-md-source');
    fs.cpSync(cleanSource, missingAgentsMdSource, { recursive: true });
    fs.rmSync(path.join(missingAgentsMdSource, 'ai', 'lib', 'agents-md.mjs'));
    const missingAgentsMdTarget = path.join(parent, 'missing-agents-md-target');
    const missingAgentsMdInstall = install({ sourceRoot: missingAgentsMdSource, targetRoot: missingAgentsMdTarget });
    check(
      'missing-agents-md-source-rejected',
      missingAgentsMdInstall.errors.some(
        (error) => error.path === 'ai/lib/agents-md.mjs' && error.message === 'required source path is missing'
      ),
      true
    );
    check(
      'missing-agents-md-source-applies-nothing',
      fs.existsSync(path.join(missingAgentsMdTarget, 'ai', 'CORE_VERSION')),
      false
    );

    write(cleanSource, '.cursor/rules/figma-implementation-design-qa.mdc', 'local figma rule\n');
    write(cleanSource, '.cursor/rules/git-commit-rules.mdc', 'local git rule\n');
    write(cleanSource, '.cursorrules', 'local\n');
    const cleanTarget = path.join(parent, 'clean-target');
    fs.mkdirSync(cleanTarget);
    const cleanInstall = install({ sourceRoot: cleanSource, targetRoot: cleanTarget });
    check('clean-source-install-has-no-conflicts', cleanInstall.conflicts.length, 0);
    check('clean-source-install-has-no-errors', cleanInstall.errors.length, 0);
    check(
      'clean-source-does-not-copy-figma-rule',
      fs.existsSync(path.join(cleanTarget, '.cursor', 'rules', 'figma-implementation-design-qa.mdc')),
      false
    );
    check(
      'clean-source-does-not-copy-git-commit-rule',
      fs.existsSync(path.join(cleanTarget, '.cursor', 'rules', 'git-commit-rules.mdc')),
      false
    );
    check('clean-source-does-not-copy-cursorrules', fs.existsSync(path.join(cleanTarget, '.cursorrules')), false);
    check(
      'clean-source-writes-shared-cursor-rule',
      fs.readFileSync(path.join(cleanTarget, '.cursor', 'rules', 'git-and-delivery.mdc'), 'utf8').includes(
        'ai/rules/git-and-delivery.md'
      ),
      true
    );
    check(
      'clean-source-writes-minimal-implementation-cursor-rule',
      fs.readFileSync(path.join(cleanTarget, '.cursor', 'rules', 'minimal-implementation.mdc'), 'utf8').includes(
        'ai/rules/minimal-implementation.md'
      ),
      true
    );
    const cleanRepeat = install({ sourceRoot: cleanSource, targetRoot: cleanTarget });
    check('clean-source-repeat-has-no-conflicts', cleanRepeat.conflicts.length, 0);
    check('clean-source-repeat-has-no-errors', cleanRepeat.errors.length, 0);
    const dirtyTarget = path.join(parent, 'dirty-source-target');
    fs.mkdirSync(dirtyTarget);
    const dirtyInstall = install({ sourceRoot, targetRoot: dirtyTarget });
    check('dirty-source-install-has-no-conflicts', dirtyInstall.conflicts.length, 0);
    check(
      'dirty-source-does-not-copy-figma-rule',
      fs.existsSync(path.join(dirtyTarget, '.cursor', 'rules', 'figma-implementation-design-qa.mdc')),
      false
    );
    check(
      'dirty-source-does-not-copy-git-commit-rule',
      fs.existsSync(path.join(dirtyTarget, '.cursor', 'rules', 'git-commit-rules.mdc')),
      false
    );

    const metadataSource = path.join(parent, 'metadata-source');
    fs.mkdirSync(metadataSource);
    for (const input of ['ai', '.codex', 'rules', 'AGENTS.md']) {
      fs.cpSync(path.join(sourceRoot, input), path.join(metadataSource, input), { recursive: true });
    }
    write(metadataSource, 'ai/.DS_Store', 'mac folder metadata\n');
    write(metadataSource, 'ai/._hidden', 'appledouble resource fork\n');
    write(metadataSource, 'ai/.AppleDouble', 'appledouble sidecar\n');
    write(metadataSource, 'ai/core/.DS_Store', 'nested mac folder metadata\n');
    const metadataTarget = path.join(parent, 'metadata-target');
    fs.mkdirSync(metadataTarget);
    const metadataInstall = install({ sourceRoot: metadataSource, targetRoot: metadataTarget });
    check('metadata-install-has-no-errors', metadataInstall.errors.length, 0);
    check('metadata-excludes-ds-store', fs.existsSync(path.join(metadataTarget, 'ai', '.DS_Store')), false);
    check('metadata-excludes-nested-ds-store', fs.existsSync(path.join(metadataTarget, 'ai', 'core', '.DS_Store')), false);
    check('metadata-excludes-dot-underscore', fs.existsSync(path.join(metadataTarget, 'ai', '._hidden')), false);
    check('metadata-excludes-appledouble', fs.existsSync(path.join(metadataTarget, 'ai', '.AppleDouble')), false);
    check('metadata-still-copies-core', fs.existsSync(path.join(metadataTarget, 'ai', 'CORE_VERSION')), true);

    const missingVersionSource = path.join(parent, 'missing-core-version-source');
    fs.mkdirSync(missingVersionSource);
    for (const input of ['ai', '.codex', 'rules', 'AGENTS.md']) {
      fs.cpSync(path.join(sourceRoot, input), path.join(missingVersionSource, input), { recursive: true });
    }
    fs.rmSync(path.join(missingVersionSource, 'ai', 'CORE_VERSION'));
    const missingVersionTarget = path.join(parent, 'missing-core-version-target');
    fs.mkdirSync(missingVersionTarget);
    const missingVersionRun = spawnSync(
      process.execPath,
      [
        path.join(missingVersionSource, 'ai', 'install', 'bootstrap.mjs'),
        '--source',
        missingVersionSource,
        '--target',
        missingVersionTarget,
      ],
      { encoding: 'utf8' }
    );
    check('missing-core-version-exit', missingVersionRun.status, 4);
    let missingVersionReport = null;
    try {
      missingVersionReport = JSON.parse(missingVersionRun.stdout);
    } catch {
      missingVersionReport = null;
    }
    check('missing-core-version-prints-report', Boolean(missingVersionReport), true);
    check(
      'missing-core-version-reports-error',
      Boolean(missingVersionReport?.errors?.some((item) => item.path === 'ai/CORE_VERSION')),
      true
    );
    const missingVersionReportPath = path.join(missingVersionTarget, 'ai', 'install', 'conflict-report.json');
    if (process.platform === 'linux') {
      check('missing-core-version-report-is-persisted', missingVersionReport?.reportPersistence?.status, 'persisted');
      check('missing-core-version-writes-report-file', fs.existsSync(missingVersionReportPath), true);
    } else {
      check('missing-core-version-report-fails-closed', missingVersionReport?.reportPersistence?.error?.code, 'ENOTSUP');
      check('missing-core-version-report-file-is-absent', fs.existsSync(missingVersionReportPath), false);
    }
    check(
      'missing-core-version-stderr-explains-failure',
      missingVersionRun.stderr.includes('Bootstrap failed (exit 4): ai/CORE_VERSION'),
      true
    );
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
    console.log('PORTABILITY FIXTURES CLEANED');
  }

  return failed;
}
