import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  AGENTS_REGION_FORMAT,
  agentsExceedsMaxLength,
  agentsMarkerPresent,
  composeAgentsFile,
  containsMandatoryPhrases,
  containsNul,
  OFFICIAL_UNMARKED_AGENTS_BODIES,
  parseAgentsRegions,
  splitOfficialAgents,
} from '../lib/agents-md.mjs';
import { hashMatchesOwnership, ownershipDigest, sha256 } from '../lib/ownership-digest.mjs';

const portablePaths = [
  'ai/CORE_VERSION',
  'ai/README.md',
  'ai/validate.mjs',
  'ai/agent-registry-self-test.mjs',
  'ai/orchestration-engine-self-test.mjs',
  'ai/handoff-integrity-self-test.mjs',
  'ai/model-routing-self-test.mjs',
  'ai/escalation-engine-self-test.mjs',
  'ai/context-assembler-self-test.mjs',
  'ai/efficiency-enablement-self-test.mjs',
  'ai/phase7-qualification-self-test.mjs',
  'ai/portability-self-test.mjs',
  'ai/core',
  'ai/agents',
  'ai/adapters',
  'ai/profiles',
  'ai/discovery',
  'ai/install',
  'ai/lib',
  'ai/rules',
  'ai/workflows',
  'ai/templates',
  'ai/project/SCHEMA.md',
  'AGENTS.md',
  'rules/ticket-branch.md',
  '.codex/agents',
];

const excluded = new Set([
  'ai/project/profile.json',
  'ai/project/profile.md',
  'ai/project/discovery-report.json',
  'ai/install/conflict-report.json',
  'ai/install/managed-state.json',
  'ai/install/update-journal.json',
]);

const cursorTemplates = [
  ['ai/templates/cursor/rules/project-context.mdc', '.cursor/rules/project-context.mdc', null],
  ['ai/templates/cursor/rules/jira-and-branch-workflow.mdc', '.cursor/rules/jira-and-branch-workflow.mdc', null],
  ['ai/templates/cursor/rules/git-and-delivery.mdc', '.cursor/rules/git-and-delivery.mdc', null],
  ['ai/templates/cursor/rules/minimal-implementation.mdc', '.cursor/rules/minimal-implementation.mdc', null],
  ['ai/templates/cursor/rules/multi-agent-development-workflow.mdc', '.cursor/rules/multi-agent-development-workflow.mdc', null],
  ['ai/templates/cursor/rules/testing-and-quality.mdc', '.cursor/rules/testing-and-quality.mdc', null],
  ['ai/templates/cursor/rules/angular-typescript.mdc', '.cursor/rules/angular-typescript.mdc', 'angular-typescript'],
  ['ai/templates/cursor/rules/ui-html.mdc', '.cursor/rules/ui-html.mdc', 'angular-html'],
  ['ai/templates/cursor/rules/ui-scss.mdc', '.cursor/rules/ui-scss.mdc', 'angular-scss'],
  ['ai/templates/cursor/agents/implementer.md', '.cursor/agents/implementer.md', null],
  ['ai/templates/cursor/agents/code-reviewer.md', '.cursor/agents/code-reviewer.md', null],
  ['ai/templates/cursor/agents/test-engineer.md', '.cursor/agents/test-engineer.md', null],
  ['ai/templates/cursor/agents/task-investigator.md', '.cursor/agents/task-investigator.md', null],
  ['ai/templates/cursor/agents/ui-reviewer.md', '.cursor/agents/ui-reviewer.md', null],
];

const workflowCapabilities = ['handoff-v1', 'verification-gates-v1', 'agent-registry-v1'];
const stateRelative = 'ai/install/managed-state.json';
const reportRelative = 'ai/install/conflict-report.json';
const journalRelative = 'ai/install/update-journal.json';
const requiredSourceFiles = [
  'ai/CORE_VERSION', 'ai/README.md', 'ai/validate.mjs', 'ai/agent-registry-self-test.mjs', 'ai/orchestration-engine-self-test.mjs', 'ai/handoff-integrity-self-test.mjs', 'ai/model-routing-self-test.mjs', 'ai/escalation-engine-self-test.mjs', 'ai/context-assembler-self-test.mjs', 'ai/efficiency-enablement-self-test.mjs', 'ai/phase7-qualification-self-test.mjs', 'ai/portability-self-test.mjs',
  'ai/core/README.md', 'ai/core/lifecycle.md', 'ai/core/issue-tracker.md', 'ai/core/evidence.md',
  'ai/core/agent-registry.json', 'ai/core/model-routing.json', 'ai/core/escalation-engine.json', 'ai/core/context-policy.json', 'ai/lib/agent-registry.mjs', 'ai/lib/orchestration-engine.mjs', 'ai/lib/handoff-integrity.mjs', 'ai/lib/model-routing.mjs', 'ai/lib/escalation-engine.mjs', 'ai/lib/context-assembler.mjs',
  'ai/core/handoff-contract.md', 'ai/core/verification-gates.md', 'ai/core/orchestration-engine.md', 'ai/core/handoff-integrity.md', 'ai/core/model-routing.md', 'ai/core/escalation-engine.md', 'ai/core/context-policy.md', 'ai/agents/task-investigator.md',
  'ai/agents/implementer.md', 'ai/agents/code-reviewer.md', 'ai/agents/test-engineer.md', 'ai/agents/ui-reviewer.md',
  'ai/adapters/cursor.md', 'ai/adapters/codex.md', 'ai/adapters/chatgpt.md', 'ai/adapters/generic.md',
  'ai/install/bootstrap.mjs', 'ai/install/cli.mjs', 'ai/install/legacy-baselines.json',
  'ai/install/README.md', 'ai/install/QUICKSTART.md', 'ai/install/consumer-enablement.md', 'ai/install/task-branch-guard.mjs',
  'ai/project/SCHEMA.md', 'ai/templates/task-state.md', 'ai/templates/task-state.json', 'ai/templates/stage-handoff.json', 'ai/templates/context-manifest.json', 'ai/templates/working-summary.json', 'ai/templates/model-routing.overrides.json', 'ai/templates/escalation.overrides.json', 'ai/workflows/development-lifecycle.md',
  'ai/rules/project-context.md', 'ai/rules/angular-typescript.md', 'ai/rules/ui-html.md', 'ai/rules/ui-scss.md',
  'ai/rules/testing-and-quality.md', 'ai/rules/jira-and-branch.md', 'ai/rules/git-and-delivery.md',
  'ai/rules/minimal-implementation.md', 'ai/discovery/discover.mjs', 'ai/discovery/generate-profile.mjs',
  'ai/discovery/README.md', 'ai/lib/policy.mjs', 'ai/lib/task-input.mjs', 'ai/lib/agents-md.mjs', 'ai/lib/ownership-digest.mjs', 'ai/profiles/README.md',
  'ai/profiles/angular-typescript.md', 'ai/profiles/angular-html.md', 'ai/profiles/angular-scss.md',
  'ai/profiles/node.md', 'ai/profiles/python.md', 'AGENTS.md', 'rules/ticket-branch.md',
  '.codex/agents/task-investigator.toml',
  '.codex/agents/implementer.toml', '.codex/agents/code-reviewer.toml', '.codex/agents/test-engineer.toml',
  '.codex/agents/ui-reviewer.toml',
];

function readActiveProfiles(targetRoot) {
  const profilePath = path.join(targetRoot, 'ai', 'project', 'profile.json');
  if (!fs.existsSync(profilePath)) return new Set();
  try {
    const profile = JSON.parse(fs.readFileSync(profilePath, 'utf8'));
    return new Set((profile.activeProfiles ?? []).map((id) => String(id)));
  } catch {
    return new Set();
  }
}

function isMacMetadata(relative) {
  const base = path.basename(String(relative).replace(/\\/g, '/'));
  return base === '.DS_Store' || base.startsWith('._') || base === '.AppleDouble';
}

function isKitOwnedPath(normalized) {
  if (
    excluded.has(normalized) ||
    normalized.startsWith('ai/project/profile') ||
    normalized.endsWith('discovery-report.json') ||
    normalized.endsWith('conflict-report.json') ||
    normalized === 'AGENTS.md' ||
    normalized === '.cursor' ||
    normalized.startsWith('.cursor/')
  ) {
    return false;
  }
  if (normalized === 'ai/project/SCHEMA.md') return true;
  if (normalized.startsWith('ai/project/')) return false;
  if (normalized === 'ai' || normalized.startsWith('ai/')) return true;
  if (normalized === 'rules/ticket-branch.md') return true;
  if (normalized === '.codex/agents' || normalized.startsWith('.codex/agents/')) return true;
  return false;
}

function normalized(relative) {
  return relative.replace(/\\/g, '/');
}

function addSourceEntry(sourceRoot, relative, entries) {
  const rel = normalized(relative);
  if (excluded.has(rel) || isMacMetadata(rel)) return;
  const absolute = path.join(sourceRoot, rel);
  if (!fs.existsSync(absolute)) return;
  const stat = fs.statSync(absolute);
  if (stat.isDirectory()) {
    for (const name of fs.readdirSync(absolute)) addSourceEntry(sourceRoot, path.join(rel, name), entries);
    return;
  }
  entries.set(rel, fs.readFileSync(absolute));
}

function sourceInventory(sourceRoot, activeProfiles, errors) {
  const entries = new Map();
  const cursorSourceFiles = cursorTemplates.map(([fromRel]) => fromRel);
  for (const relative of [...portablePaths, ...requiredSourceFiles, ...cursorSourceFiles]) {
    if (!fs.existsSync(path.join(sourceRoot, relative))) {
      errors.push({ path: normalized(relative), message: 'required source path is missing' });
    }
  }
  for (const relative of portablePaths) {
    try {
      addSourceEntry(sourceRoot, relative, entries);
    } catch (error) {
      errors.push({ path: normalized(relative), message: String(error.message ?? error) });
    }
  }
  const copiedAngularProfiles = [];
  for (const [fromRel, toRel, requiredProfile] of cursorTemplates) {
    if (requiredProfile && !activeProfiles.has(requiredProfile)) continue;
    try {
      const from = path.join(sourceRoot, fromRel);
      if (!fs.existsSync(from)) throw new Error('missing cursor template ' + fromRel);
      entries.set(toRel, fs.readFileSync(from));
      if (requiredProfile) copiedAngularProfiles.push(requiredProfile);
    } catch (error) {
      errors.push({ path: toRel, message: String(error.message ?? error) });
    }
  }
  return { entries, copiedAngularProfiles };
}

function readJson(absolute) {
  return JSON.parse(fs.readFileSync(absolute, 'utf8'));
}

function readInstallState(sourceRoot, targetRoot, previousVersion) {
  const empty = { files: {}, agentsMd: null };
  const statePath = path.join(targetRoot, stateRelative);
  if (fs.existsSync(statePath)) {
    try {
      const state = readJson(statePath);
      if (state && state.files && typeof state.files === 'object') {
        return { files: state.files, agentsMd: regionReceiptFromState(state.agentsMd) };
      }
    } catch {
      return empty;
    }
  }
  const legacyPath = path.join(sourceRoot, 'ai', 'install', 'legacy-baselines.json');
  if (!fs.existsSync(legacyPath) || !previousVersion) return empty;
  try {
    const files = readJson(legacyPath)?.versions?.[previousVersion]?.files;
    if (!files || typeof files !== 'object' || Array.isArray(files)) return empty;
    // The original 2.0 upgrade omitted this then-unchanged file, identical across all five snapshots.
    const rule = 'ai/rules/git-and-delivery.md';
    if (['1.2.0', '1.3.0'].includes(previousVersion) && !Object.hasOwn(files, rule)) {
      files[rule] = ['4993ddd40d519770d604f2f302d0b3a3b1c63de9fb9f8f665e382a8f7b6d2843'];
    }
    return { files, agentsMd: null };
  } catch {
    return empty;
  }
}

function regionReceiptFromState(value) {
  if (!value || value.format !== AGENTS_REGION_FORMAT) return null;
  if (typeof value.managedHash !== 'string' || typeof value.projectHash !== 'string') return null;
  return {
    managedHash: value.managedHash,
    projectHash: value.projectHash,
    format: AGENTS_REGION_FORMAT,
  };
}

function officialAgentHashes(sourceRoot) {
  const hashes = new Set();
  for (const body of OFFICIAL_UNMARKED_AGENTS_BODIES) {
    hashes.add(sha256(body));
    hashes.add(ownershipDigest(body));
  }
  try {
    const baselines = readJson(path.join(sourceRoot, 'ai', 'install', 'legacy-baselines.json'));
    for (const version of Object.values(baselines?.versions ?? {})) {
      const accepted = version?.files?.['AGENTS.md'];
      const listed = Array.isArray(accepted) ? accepted : accepted ? [accepted] : [];
      for (const hash of listed) if (typeof hash === 'string') hashes.add(hash);
    }
  } catch {
    return hashes;
  }
  return hashes;
}

function regionReceipt(managed, project) {
  return {
    managedHash: sha256(managed),
    projectHash: sha256(project),
    format: AGENTS_REGION_FORMAT,
  };
}

function managedRegionOwned(managed, kitManaged, agentsReceipt) {
  // Marked AGENTS.md ownership is region-scoped only. Full-file receipt/baseline
  // hashes must never authorize rewriting a mixed managed/project file.
  const managedExact = sha256(managed);
  const managedDigest = ownershipDigest(managed);
  if (managedExact === sha256(kitManaged) || managedDigest === ownershipDigest(kitManaged)) return true;
  if (
    agentsReceipt &&
    (agentsReceipt.managedHash === managedExact || agentsReceipt.managedHash === managedDigest)
  ) {
    return true;
  }
  return OFFICIAL_UNMARKED_AGENTS_BODIES.some(
    (body) => body.equals(managed) || ownershipDigest(body) === managedDigest
  );
}

function officialUnmarkedAgents(current, officialHashes) {
  const digest = ownershipDigest(current);
  if (
    OFFICIAL_UNMARKED_AGENTS_BODIES.some(
      (body) => body.equals(current) || ownershipDigest(body) === digest
    )
  ) {
    return true;
  }
  return officialHashes.has(sha256(current)) || officialHashes.has(digest);
}

function planAgentsMd({ current, incoming, update, agentsReceipt, officialHashes }) {
  // Marked AGENTS.md decisions must stay region-scoped via managedRegionOwned /
  // agentsReceipt. Do not accept a full-file ownership map here: that path was the
  // v2.0.0 footgun that could authorize rewriting a mixed managed/project file.
  const template = parseAgentsRegions(incoming);
  if (!template) return { error: 'kit AGENTS.md region markers are invalid' };
  const preserve = (regions) => ({ conflict: false, diskBytes: current, regions: regions ?? null });
  const rewrite = (contents, regions) => {
    if (agentsExceedsMaxLength(contents)) return { conflict: true };
    if (contents.equals(current)) return preserve(regions);
    return { conflict: false, diskBytes: contents, contents, regions };
  };

  if (current.equals(incoming)) return preserve(regionReceipt(template.managed, template.project));

  if (agentsMarkerPresent(current)) {
    const parsed = parseAgentsRegions(current);
    if (!parsed) return { conflict: true };
    if (!managedRegionOwned(parsed.managed, template.managed, agentsReceipt)) {
      return { conflict: true };
    }
    if (!update) return preserve(regionReceipt(parsed.managed, parsed.project));
    return rewrite(composeAgentsFile(incoming, parsed.project), regionReceipt(template.managed, parsed.project));
  }

  if (officialUnmarkedAgents(current, officialHashes)) {
    if (!update) return preserve(null);
    return rewrite(incoming, regionReceipt(template.managed, template.project));
  }

  const split = splitOfficialAgents(current);
  if (split) {
    const roundTrip = Buffer.concat([split.prefix, split.official, split.suffix]);
    if (!roundTrip.equals(current)) return { conflict: true };
    const project = Buffer.concat([split.prefix, split.suffix]);
    // Unmarked on disk: never invent a regions-v1 receipt until markers are written.
    if (!update) return preserve(null);
    return rewrite(composeAgentsFile(incoming, project), regionReceipt(template.managed, project));
  }

  if (!containsNul(current) && !agentsExceedsMaxLength(current) && containsMandatoryPhrases(current)) {
    // Unmarked customized file stays unmarked without --update; omit agentsMd receipt.
    if (!update) return preserve(null);
    return rewrite(composeAgentsFile(incoming, current), regionReceipt(template.managed, current));
  }

  return { conflict: true };
}

function installedVersion(existingProfile, targetRoot) {
  const configured = String(existingProfile?.coreVersion ?? '').trim();
  if (configured) return configured;
  try {
    const legacy = fs.readFileSync(path.join(targetRoot, 'ai', 'CORE_VERSION'), 'utf8').trim();
    return legacy || null;
  } catch {
    return null;
  }
}

function hashIsOwned(ownership, relative, current) {
  // Dual match: exact raw SHA-256 (legacy receipts/baselines) or EOL ownership digest.
  // textEquivalent(current, incoming) is destination-equivalence only and is not used here.
  return hashMatchesOwnership(ownership[relative], current);
}

function textEquivalent(left, right) {
  // Destination equivalence after CRLF→LF only. Not prior-version ownership proof.
  if (left.includes(0) || right.includes(0)) return false;
  return left.toString('utf8').replaceAll('\r\n', '\n') === right.toString('utf8').replaceAll('\r\n', '\n');
}

function blockingParent(targetRoot, relative) {
  const parts = relative.split('/');
  for (let index = 1; index < parts.length; index += 1) {
    const candidate = path.join(targetRoot, ...parts.slice(0, index));
    if (fs.existsSync(candidate) && !fs.statSync(candidate).isDirectory()) return normalized(parts.slice(0, index).join('/'));
  }
  return null;
}

function resolveInside(root, relative) {
  if (path.isAbsolute(relative)) throw new Error('journal path must be relative: ' + relative);
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, relative);
  if (resolved !== resolvedRoot && !resolved.startsWith(resolvedRoot + path.sep)) {
    throw new Error('journal path escapes its root: ' + relative);
  }
  return resolved;
}

function verifiedBackupRoot(value) {
  const resolved = path.resolve(String(value ?? ''));
  const prefix = path.resolve(os.tmpdir(), 'agentic-dev-kit-backup-');
  if (!resolved.startsWith(prefix) || path.dirname(resolved) !== path.resolve(os.tmpdir()) ||
      fs.lstatSync(resolved, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error('invalid update backup path');
  }
  return resolved;
}

function recoveryHash(root, relative) {
  const file = resolveInside(root, relative);
  let current = path.resolve(root);
  for (const part of path.relative(current, file).split(path.sep)) {
    current = path.join(current, part);
    const stat = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!stat) return null;
    if (current === file ? !stat.isFile() : !stat.isDirectory()) {
      throw new Error('unexpected recovery file type or symbolic link: ' + relative);
    }
  }
  return sha256(fs.readFileSync(file));
}

function recoverInterruptedUpdate(targetRoot) {
  const journalPath = path.join(targetRoot, journalRelative);
  if (!fs.existsSync(journalPath)) return false;
  const journal = readJson(journalPath);
  if (![1, 2].includes(journal.version) || !Array.isArray(journal.entries) || !journal.entries.length) {
    throw new Error('invalid update journal version or entries');
  }
  const backupRoot = verifiedBackupRoot(journal.backupRoot);
  const plan = [];
  const seen = new Set();
  try {
    // Plan every destination before reverting any of them, including never-applied writes.
    for (const entry of [...journal.entries].reverse()) {
      const target = resolveInside(targetRoot, entry.path);
      if (seen.has(target) || typeof entry.existed !== 'boolean' ||
          (journal.version === 2 && (!/^[a-f0-9]{64}$/.test(entry.plannedHash) ||
            (!entry.existed && entry.originalHash !== null)))) {
        throw new Error('invalid or duplicate recovery entry: ' + entry.path);
      }
      seen.add(target);
      const current = recoveryHash(targetRoot, entry.path);
      const original = entry.existed ? recoveryHash(backupRoot, entry.path) : null;
      if (entry.existed && (!original || (journal.version === 2 && original !== entry.originalHash))) {
        throw new Error('missing or changed recovery backup: ' + entry.path);
      }
      if (current === original) continue;
      if (journal.version === 1 || !current || current !== entry.plannedHash) {
        throw new Error('cannot verify installer ownership of changed destination: ' + entry.path);
      }
      plan.push({ entry, target, original });
    }
    for (const { entry, target, original } of plan) {
      if (recoveryHash(targetRoot, entry.path) !== entry.plannedHash) {
        throw new Error('destination changed during recovery: ' + entry.path);
      }
      if (entry.existed) {
        const bytes = fs.readFileSync(resolveInside(backupRoot, entry.path));
        if (sha256(bytes) !== original) throw new Error('backup changed during recovery: ' + entry.path);
        writeAtomic(target, bytes);
      } else {
        fs.rmSync(target);
      }
    }
  } catch (error) {
    error.backupPath = backupRoot;
    throw error;
  }
  fs.rmSync(journalPath, { force: true });
  fs.rmSync(backupRoot, { recursive: true, force: true });
  return true;
}

function writeAtomic(absolute, contents) {
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  const temporary = absolute + '.agentic-upgrade-' + process.pid;
  fs.writeFileSync(temporary, contents);
  fs.renameSync(temporary, absolute);
}

function applyTransaction(targetRoot, changes, { failAfterApply = null, failRollback = false } = {}) {
  if (changes.length === 0) {
    return { rollbackAttempted: false, rollbackSucceeded: null, recoveryPath: null, backupPath: null, appliedPaths: [] };
  }
  const backupRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-dev-kit-backup-'));
  const journalPath = path.join(targetRoot, journalRelative);
  const entries = [];
  const appliedPaths = [];
  try {
    for (const change of changes) {
      const target = path.join(targetRoot, change.path);
      const existed = fs.existsSync(target) && fs.statSync(target).isFile();
      let originalHash = null;
      if (existed) {
        const backup = path.join(backupRoot, change.path);
        fs.mkdirSync(path.dirname(backup), { recursive: true });
        fs.copyFileSync(target, backup);
        originalHash = sha256(fs.readFileSync(backup));
      }
      entries.push({ path: change.path, existed, originalHash, plannedHash: sha256(change.contents) });
    }
    writeAtomic(journalPath, JSON.stringify({ version: 2, backupRoot, entries }, null, 2) + '\n');
    let appliedCount = 0;
    for (const change of changes) {
      writeAtomic(path.join(targetRoot, change.path), change.contents);
      appliedCount += 1;
      appliedPaths.push(change.path);
      if (failAfterApply !== null && appliedCount >= failAfterApply) throw new Error('injected apply failure');
    }
    fs.rmSync(journalPath, { force: true });
    fs.rmSync(backupRoot, { recursive: true, force: true });
    return {
      rollbackAttempted: false,
      rollbackSucceeded: null,
      recoveryPath: null,
      backupPath: null,
      appliedPaths,
    };
  } catch (error) {
    let rollbackError = null;
    try {
      if (failRollback) throw new Error('injected rollback failure');
      if (fs.existsSync(journalPath)) recoverInterruptedUpdate(targetRoot);
      else fs.rmSync(backupRoot, { recursive: true, force: true });
    } catch (caughtRollbackError) {
      rollbackError = caughtRollbackError;
    }
    if (rollbackError) {
      return {
        rollbackAttempted: true,
        rollbackSucceeded: false,
        recoveryPath: fs.existsSync(journalPath) ? journalPath : null,
        backupPath: fs.existsSync(backupRoot) ? backupRoot : null,
        appliedPaths,
        error,
        rollbackError,
      };
    }
    return {
      rollbackAttempted: true,
      rollbackSucceeded: true,
      recoveryPath: null,
      backupPath: null,
      appliedPaths,
      error,
      rollbackError: null,
    };
  }
}

function collectObsolete(incoming, ownership, targetRoot) {
  return Object.keys(ownership).filter(
    (relative) => isKitOwnedPath(relative) && !incoming.has(relative) && fs.existsSync(path.join(targetRoot, relative))
  );
}

export function detectTargetBaseBranch(root) {
  const symbolic = spawnSync('git', ['-C', root, 'symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'], {
    encoding: 'utf8',
  });
  if (symbolic.error || symbolic.status !== 0) return 'unknown';
  const ref = String(symbolic.stdout || '').trim();
  const prefix = 'refs/remotes/origin/';
  if (!ref.startsWith(prefix)) return 'unknown';
  const name = ref.slice(prefix.length);
  if (!name || name === 'HEAD') return 'unknown';
  const format = spawnSync('git', ['check-ref-format', '--branch', name], { encoding: 'utf8' });
  if (format.error || format.status !== 0) return 'unknown';
  return name;
}

export function skeletonProfile(version, base = 'unknown') {
  return {
    coreVersion: version,
    workflowCapabilities: [...workflowCapabilities],
    project: { name: 'unknown', type: 'unknown' },
    packageManager: 'unknown',
    tickets: { provider: 'unknown', required: 'unknown' },
    commits: {
      convention: 'unknown',
      ticketRequired: 'unknown',
      headerPattern: '',
      bodyRequired: true,
      types: [],
    },
    branch: { base },
    commands: {},
    activeProfiles: [],
  };
}

export const installerProfileDoc =
  '# Project profile\n\nMachine-readable values are in `ai/project/profile.json`.\n\nFill this file from a reviewed discovery report. Leave unknown facts unknown.\n';

function readKitVersion(sourceRoot, errors) {
  const pkgPath = path.join(sourceRoot, 'package.json');
  let packageVersion = null;
  if (fs.existsSync(pkgPath)) {
    try {
      const version = String(JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version ?? '').trim();
      if (version) packageVersion = version;
      else errors.push({ path: 'package.json', message: 'package.json version is missing or empty' });
    } catch (error) {
      errors.push({
        path: 'package.json',
        message: 'unable to read package.json version: ' + String(error.message ?? error),
      });
    }
  }
  let coreVersion = null;
  try {
    coreVersion = fs.readFileSync(path.join(sourceRoot, 'ai', 'CORE_VERSION'), 'utf8').trim();
    if (!coreVersion) {
      errors.push({ path: 'ai/CORE_VERSION', message: 'ai/CORE_VERSION is missing or empty' });
      return null;
    }
  } catch (error) {
    errors.push({
      path: 'ai/CORE_VERSION',
      message: 'unable to read ai/CORE_VERSION: ' + String(error.message ?? error),
    });
    return null;
  }
  if (packageVersion && packageVersion !== coreVersion) {
    errors.push({ path: 'package.json', message: 'package.json version does not match ai/CORE_VERSION' });
    return null;
  }
  return packageVersion ?? coreVersion;
}

export function install({ sourceRoot, targetRoot, update = false, failAfterApply = null, failRollback = false } = {}) {
  fs.mkdirSync(targetRoot, { recursive: true });
  let recoveredInterruptedUpdate = false;
  try {
    recoveredInterruptedUpdate = recoverInterruptedUpdate(targetRoot);
  } catch (error) {
    const report = {
      previousInstalledVersion: null, newInstalledVersion: null, coreVersion: null, filesAdded: [], filesUpdated: [],
      filesPreserved: [], conflicts: [], errors: [{ path: journalRelative, message: String(error.message ?? error) }],
      migrationStatus: 'recovery-failed', manualActions: ['Preserve local edits, journal and available backups. Inspect errors and reconcile affected paths with their original state before retrying.'],
      rollback: false, rollbackSucceeded: false, recoveryPath: path.join(targetRoot, journalRelative), backupPath: error.backupPath ?? null,
      updated: [], added: [], preserved: [], obsolete: [], appliedOrder: [], recoveredInterruptedUpdate: false,
    };
    writeAtomic(path.join(targetRoot, reportRelative), JSON.stringify(report, null, 2) + '\n');
    return report;
  }
  const errors = [];
  const version = readKitVersion(sourceRoot, errors);
  const activeProfiles = readActiveProfiles(targetRoot);
  const { entries: incoming, copiedAngularProfiles } = sourceInventory(sourceRoot, activeProfiles, errors);
  const profilePath = path.join(targetRoot, 'ai', 'project', 'profile.json');
  const profileDocPath = path.join(targetRoot, 'ai', 'project', 'profile.md');
  const branchBase = detectTargetBaseBranch(targetRoot);
  let existingProfile = null;
  if (fs.existsSync(profilePath)) {
    try { existingProfile = readJson(profilePath); }
    catch (error) { errors.push({ path: 'ai/project/profile.json', message: 'invalid profile: ' + String(error.message ?? error) }); }
  }
  const previousInstalledVersion = installedVersion(existingProfile, targetRoot);
  const installState = readInstallState(sourceRoot, targetRoot, previousInstalledVersion);
  const ownership = installState.files;
  const officialHashes = officialAgentHashes(sourceRoot);
  const conflicts = [];
  const added = [];
  const updated = [];
  const preserved = [];
  const changes = [];
  let agentsOutcome = null;

  for (const [relative, contents] of incoming) {
    const target = path.join(targetRoot, relative);
    if (!fs.existsSync(target)) {
      const blocker = blockingParent(targetRoot, relative);
      if (blocker) {
        errors.push({ path: relative, message: 'parent path is not a directory: ' + blocker });
        continue;
      }
      added.push(relative);
      changes.push({ path: relative, contents });
      if (relative === 'AGENTS.md') {
        const parsed = parseAgentsRegions(contents);
        if (!parsed) errors.push({ path: 'AGENTS.md', message: 'kit AGENTS.md region markers are invalid' });
        else agentsOutcome = { conflict: false, diskBytes: contents, regions: regionReceipt(parsed.managed, parsed.project) };
      }
      continue;
    }
    let current;
    try {
      if (!fs.statSync(target).isFile()) throw new Error('destination is not a file');
      current = fs.readFileSync(target);
    } catch (error) {
      errors.push({ path: relative, message: String(error.message ?? error) });
      continue;
    }
    if (relative === 'AGENTS.md') {
      agentsOutcome = planAgentsMd({
        current,
        incoming: contents,
        update,
        agentsReceipt: installState.agentsMd,
        officialHashes,
      });
      if (agentsOutcome.error) {
        errors.push({ path: 'AGENTS.md', message: agentsOutcome.error });
        continue;
      }
      if (agentsOutcome.conflict) {
        conflicts.push(relative);
        preserved.push(relative);
        continue;
      }
      if (agentsOutcome.contents && !agentsOutcome.contents.equals(current)) {
        updated.push(relative);
        changes.push({ path: relative, contents: agentsOutcome.contents });
      } else {
        preserved.push(relative);
      }
      continue;
    }
    if (current.equals(contents)) {
      preserved.push(relative);
      continue;
    }
    if (update && (hashIsOwned(ownership, relative, current) || textEquivalent(current, contents))) {
      updated.push(relative);
      changes.push({ path: relative, contents });
    } else {
      conflicts.push(relative);
      preserved.push(relative);
    }
  }

  let profileAction = 'left-existing';
  if (version && !existingProfile && !fs.existsSync(profilePath)) {
    changes.push({ path: 'ai/project/profile.json', contents: JSON.stringify(skeletonProfile(version, branchBase), null, 2) + '\n', order: 2 });
    added.push('ai/project/profile.json');
    profileAction = 'created-unknowns';
  } else if (existingProfile) {
    const next = structuredClone(existingProfile);
    let changed = false;
    if (version && branchBase !== 'unknown' && next?.branch?.base === 'unknown') {
      next.branch.base = branchBase;
      changed = true;
      profileAction = 'refreshed-base';
    }
    if (update && version) {
      next.coreVersion = version;
      next.workflowCapabilities = [...workflowCapabilities];
      changed = JSON.stringify(next) !== JSON.stringify(existingProfile);
      if (changed && profileAction === 'left-existing') profileAction = 'refreshed-version-and-capabilities';
    }
    if (changed) changes.push({ path: 'ai/project/profile.json', contents: JSON.stringify(next, null, 2) + '\n', order: 2 });
  }
  if (!fs.existsSync(profileDocPath)) {
    changes.push({ path: 'ai/project/profile.md', contents: installerProfileDoc });
    added.push('ai/project/profile.md');
  }

  const ownedFiles = {};
  for (const [relative, contents] of incoming) {
    if (relative === 'AGENTS.md' && agentsOutcome && !agentsOutcome.conflict && !agentsOutcome.error && agentsOutcome.diskBytes) {
      ownedFiles[relative] = sha256(agentsOutcome.diskBytes);
    } else {
      ownedFiles[relative] = sha256(contents);
    }
  }
  const state = { installedVersion: version, workflowCapabilities: [...workflowCapabilities], files: ownedFiles };
  if (agentsOutcome && !agentsOutcome.conflict && !agentsOutcome.error && agentsOutcome.regions) {
    state.agentsMd = agentsOutcome.regions;
  }
  changes.push({ path: stateRelative, contents: JSON.stringify(state, null, 2) + '\n', order: 1 });
  changes.sort((left, right) => (left.order ?? 0) - (right.order ?? 0));

  const obsolete = collectObsolete(incoming, ownership, targetRoot);
  let rollback = false;
  let rollbackSucceeded = null;
  let recoveryPath = null;
  let backupPath = null;
  let appliedOrder = [];
  let migrationStatus = 'succeeded';
  if (errors.length > 0) migrationStatus = 'failed';
  else if (conflicts.length > 0) migrationStatus = 'conflicts';
  else {
    const applied = applyTransaction(targetRoot, changes, { failAfterApply, failRollback });
    rollback = applied.rollbackAttempted;
    rollbackSucceeded = applied.rollbackSucceeded;
    recoveryPath = applied.recoveryPath;
    backupPath = applied.backupPath;
    appliedOrder = applied.appliedPaths;
    if (applied.error) {
      errors.push({ path: 'transaction', message: String(applied.error.message ?? applied.error) });
      if (applied.rollbackError) {
        errors.push({ path: 'rollback', message: String(applied.rollbackError.message ?? applied.rollbackError) });
        migrationStatus = 'recovery-failed';
      } else {
        migrationStatus = 'rolled-back';
      }
    }
  }
  if (migrationStatus === 'recovery-failed') {
    const actuallyApplied = new Set(appliedOrder);
    for (let index = added.length - 1; index >= 0; index -= 1) if (!actuallyApplied.has(added[index])) added.splice(index, 1);
    for (let index = updated.length - 1; index >= 0; index -= 1) if (!actuallyApplied.has(updated[index])) updated.splice(index, 1);
  } else if (migrationStatus !== 'succeeded') {
    added.length = 0;
    updated.length = 0;
  }
  const manualActions = [];
  if (conflicts.length > 0) manualActions.push('Merge or restore the preserved conflicting files, then rerun --update.');
  if (migrationStatus === 'recovery-failed') {
    manualActions.push('Automatic rollback failed. Preserve edits, journal and backups. Reconcile the original state before retrying or using the workflow.');
  } else if (errors.length > 0) {
    manualActions.push('Resolve the reported error and rerun --update; the previous working configuration was preserved or restored.');
  }
  const report = {
    previousInstalledVersion,
    newInstalledVersion: migrationStatus === 'succeeded' ? version : previousInstalledVersion,
    coreVersion: version,
    filesAdded: [...added],
    filesUpdated: [...updated],
    filesPreserved: [...new Set(preserved)],
    conflicts,
    errors,
    migrationStatus,
    manualActions,
    updated,
    added,
    preserved: [...new Set(preserved)],
    obsolete,
    profileAction,
    branchBase,
    overwritten: [],
    rollback,
    rollbackSucceeded,
    recoveredInterruptedUpdate,
    recoveryPath,
    backupPath,
    appliedOrder,
    angularCursorRulesCopied: copiedAngularProfiles,
  };
  writeAtomic(path.join(targetRoot, reportRelative), JSON.stringify(report, null, 2) + '\n');
  return report;
}

const guardCommand = 'node ai/install/task-branch-guard.mjs';

function ensureHook(hooks, event, entry) {
  const list = Array.isArray(hooks[event]) ? hooks[event] : [];
  const index = list.findIndex((item) => item && item.command === entry.command);
  if (index < 0) {
    list.push(entry);
    hooks[event] = list;
    return true;
  }
  const current = list[index];
  const matcherMatches = entry.matcher ? current.matcher === entry.matcher : true;
  if (current.failClosed === true && matcherMatches) return false;
  list[index] = { ...current, ...entry };
  hooks[event] = list;
  return true;
}

function materializeCursorHook(root) {
  const guardPath = path.join(root, 'ai', 'install', 'task-branch-guard.mjs');
  if (!fs.existsSync(guardPath)) {
    throw new Error('missing ai/install/task-branch-guard.mjs');
  }
  const hooksPath = path.join(root, '.cursor', 'hooks.json');
  let config = { version: 1, hooks: {} };
  if (fs.existsSync(hooksPath)) {
    config = JSON.parse(fs.readFileSync(hooksPath, 'utf8'));
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      throw new Error('invalid .cursor/hooks.json');
    }
  }
  if (!config.hooks || typeof config.hooks !== 'object' || Array.isArray(config.hooks)) {
    config.hooks = {};
  }
  if (!config.version) config.version = 1;
  const changed = [
    ensureHook(config.hooks, 'preToolUse', {
      command: guardCommand,
      matcher: 'Write|StrReplace|Delete|EditNotebook|ApplyPatch|Edit',
      failClosed: true,
    }),
    ensureHook(config.hooks, 'beforeShellExecution', {
      command: guardCommand,
      failClosed: true,
    }),
  ].some(Boolean);
  if (!fs.existsSync(hooksPath) || changed) {
    fs.mkdirSync(path.dirname(hooksPath), { recursive: true });
    fs.writeFileSync(hooksPath, JSON.stringify(config, null, 2) + '\n');
  }
  return { changed };
}

function main() {
  const update = process.argv.includes('--update');
  const targetFlag = process.argv.indexOf('--target');
  const hasTarget = targetFlag >= 0 && Boolean(process.argv[targetFlag + 1]);
  if (update && !hasTarget) {
    console.error('Usage: node ai/install/bootstrap.mjs --target <repository> --update');
    process.exit(1);
  }
  if (process.argv.includes('--materialize-cursor')) {
    const root = hasTarget ? path.resolve(process.argv[targetFlag + 1]) : process.cwd();
    try {
      console.log(JSON.stringify({ materializeCursor: true, ...materializeCursorHook(root) }));
    } catch (error) {
      console.error(error.message ?? error);
      process.exit(1);
    }
    return;
  }
  if (!hasTarget) {
    console.error('Usage: node ai/install/bootstrap.mjs --target <repository>');
    console.error('       node ai/install/bootstrap.mjs --target <repository> --update');
    console.error('       node ai/install/bootstrap.mjs --materialize-cursor');
    process.exit(1);
  }
  const sourceFlag = process.argv.indexOf('--source');
  const sourceRoot = sourceFlag >= 0 ? path.resolve(process.argv[sourceFlag + 1]) : process.cwd();
  const targetRoot = path.resolve(process.argv[targetFlag + 1]);
  if (path.resolve(sourceRoot) === targetRoot) {
    console.error('Refusing to install onto the source repository.');
    process.exit(1);
  }
  const report = install({ sourceRoot, targetRoot, update });
  console.log(JSON.stringify(report, null, 2));
  if (report.errors.length > 0) {
    for (const error of report.errors) {
      console.error('Bootstrap failed (exit 4): ' + error.path + ': ' + error.message);
    }
    if (report.migrationStatus === 'recovery-failed') {
      console.error(
        'Automatic rollback or recovery failed. Preserve edits, journal and backups. Follow manualActions in the report before retrying or using the workflow.'
      );
    } else {
      console.error('The migration did not activate. The previous configuration was preserved or restored; follow manualActions and retry.');
    }
    process.exit(4);
  }
  if (report.conflicts.length > 0) {
    console.error(
      'Bootstrap left conflicting files unchanged (exit 3): ' +
        report.conflicts.join(', ') +
        '. No planned upgrade files were applied. Merge or restore them manually, then retry. Bootstrap never overwrites or auto-merges user modifications.'
    );
    if (report.conflicts.includes('AGENTS.md')) {
      console.error(
        'AGENTS.md conflict: merge the existing file so it still points at `ai/README.md`, `ai/core/lifecycle.md`, and Single-agent fallback. `node ai/validate.mjs` cannot pass until that merge is done.'
      );
    }
    process.exit(3);
  }
}

if (
  process.argv.includes('--target') ||
  process.argv.includes('--update') ||
  process.argv.includes('--materialize-cursor')
) {
  main();
}
