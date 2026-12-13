import { spawnSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  acquireInstallerLock, applyTransaction, journalRelative, readDestination, recoverInterruptedUpdate, storageRelative,
} from './transaction.mjs';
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

const portablePaths = [
  'ai/CORE_VERSION',
  'ai/README.md',
  'ai/validate.mjs',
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

const workflowCapabilities = ['handoff-v1', 'verification-gates-v1'];
const stateRelative = 'ai/install/managed-state.json';
const reportRelative = 'ai/install/conflict-report.json';
const requiredSourceFiles = [
  'ai/CORE_VERSION', 'ai/README.md', 'ai/validate.mjs', 'ai/portability-self-test.mjs',
  'ai/core/README.md', 'ai/core/lifecycle.md', 'ai/core/issue-tracker.md', 'ai/core/evidence.md',
  'ai/core/handoff-contract.md', 'ai/core/verification-gates.md', 'ai/agents/task-investigator.md',
  'ai/agents/implementer.md', 'ai/agents/code-reviewer.md', 'ai/agents/test-engineer.md', 'ai/agents/ui-reviewer.md',
  'ai/adapters/cursor.md', 'ai/adapters/codex.md', 'ai/adapters/chatgpt.md', 'ai/adapters/generic.md',
  'ai/install/bootstrap.mjs', 'ai/install/transaction.mjs', 'ai/install/filesystem-evidence.mjs',
  'ai/install/filesystem-evidence.md', 'ai/install/filesystem-evidence.test.mjs',
  'ai/install/cli.mjs', 'ai/install/legacy-baselines.json',
  'ai/install/README.md', 'ai/install/QUICKSTART.md', 'ai/install/task-branch-guard.mjs',
  'ai/project/SCHEMA.md', 'ai/templates/task-state.md', 'ai/workflows/development-lifecycle.md',
  'ai/rules/project-context.md', 'ai/rules/angular-typescript.md', 'ai/rules/ui-html.md', 'ai/rules/ui-scss.md',
  'ai/rules/testing-and-quality.md', 'ai/rules/jira-and-branch.md', 'ai/rules/git-and-delivery.md',
  'ai/rules/minimal-implementation.md', 'ai/discovery/discover.mjs', 'ai/discovery/generate-profile.mjs',
  'ai/discovery/README.md', 'ai/lib/policy.mjs', 'ai/lib/task-input.mjs', 'ai/lib/agents-md.mjs', 'ai/profiles/README.md',
  'ai/profiles/angular-typescript.md', 'ai/profiles/angular-html.md', 'ai/profiles/angular-scss.md',
  'ai/profiles/node.md', 'ai/profiles/python.md', 'AGENTS.md', 'rules/ticket-branch.md',
  '.codex/agents/task-investigator.toml',
  '.codex/agents/implementer.toml', '.codex/agents/code-reviewer.toml', '.codex/agents/test-engineer.toml',
  '.codex/agents/ui-reviewer.toml',
];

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

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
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
    for (const name of fs.readdirSync(absolute).sort()) addSourceEntry(sourceRoot, path.join(rel, name), entries);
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

function receiptTarget(root, identity) {
  // A receipt only attests to the directory in which this installer generated it.
  return sha256(JSON.stringify([root, String(identity.dev), String(identity.ino)]));
}

function readInstallState(sourceRoot, stateBytes, previousVersion, targetId) {
  const empty = { files: {}, agentsMd: null };
  if (stateBytes) {
    try {
      const state = JSON.parse(stateBytes.toString('utf8'));
      const files = state?.files;
      if (state?.targetId === targetId && files && typeof files === 'object' && !Array.isArray(files)
        && Object.values(files).every(isReceiptHash)) {
        return { files, agentsMd: regionReceiptFromState(state.agentsMd) };
      }
    } catch {
      // Official legacy snapshots are independent evidence when a receipt is unreadable.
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

function isReceiptHash(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

function regionReceiptFromState(value) {
  if (!value || value.format !== AGENTS_REGION_FORMAT) return null;
  if (!isReceiptHash(value.managedHash) || !isReceiptHash(value.projectHash)) return null;
  return {
    managedHash: value.managedHash,
    projectHash: value.projectHash,
    format: AGENTS_REGION_FORMAT,
  };
}

function officialAgentHashes(sourceRoot) {
  const hashes = new Set(OFFICIAL_UNMARKED_AGENTS_BODIES.map((body) => sha256(body)));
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

function managedRegionOwned(managed, current, kitManaged, ownership, agentsReceipt) {
  const managedHash = sha256(managed);
  if (managedHash === sha256(kitManaged)) return true;
  if (agentsReceipt && agentsReceipt.managedHash === managedHash) return true;
  if (OFFICIAL_UNMARKED_AGENTS_BODIES.some((body) => body.equals(managed))) return true;
  return hashIsOwned(ownership, 'AGENTS.md', current);
}

function officialUnmarkedAgents(current, officialHashes) {
  if (OFFICIAL_UNMARKED_AGENTS_BODIES.some((body) => body.equals(current))) return true;
  return officialHashes.has(sha256(current));
}

function planAgentsMd({ current, incoming, update, ownership, agentsReceipt, officialHashes }) {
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
    if (!managedRegionOwned(parsed.managed, current, template.managed, ownership, agentsReceipt)) {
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
  if (!Object.hasOwn(ownership, relative)) return false;
  const accepted = ownership[relative];
  const hashes = Array.isArray(accepted) ? accepted : [accepted];
  return hashes.includes(sha256(current));
}

function textEquivalent(left, right) {
  if (left.includes(0) || right.includes(0)) return false;
  const leftText = left.toString('utf8');
  const rightText = right.toString('utf8');
  if (!Buffer.from(leftText).equals(left) || !Buffer.from(rightText).equals(right)) return false;
  return leftText.replaceAll('\r\n', '\n') === rightText.replaceAll('\r\n', '\n');
}

function blockingParent(targetRoot, relative) {
  const parts = relative.split('/');
  for (let index = 1; index < parts.length; index += 1) {
    const candidate = path.join(targetRoot, ...parts.slice(0, index));
    if (fs.existsSync(candidate) && !fs.statSync(candidate).isDirectory()) return normalized(parts.slice(0, index).join('/'));
  }
  return null;
}

function reportError(code, message) {
  return Object.assign(new Error(message), { code });
}

function sameEntry(current, expected) {
  return current?.ino === expected.ino && current.dev === expected.dev;
}

function descriptorPath(fd, name = '') {
  return path.join('/proc/self/fd', String(fd), name);
}

function mountId(fd) {
  const match = fs.readFileSync('/proc/self/fdinfo/' + fd, 'utf8').match(/^mnt_id:\s*(\d+)$/m);
  if (!match) throw reportError('ENOTSUP', 'Cannot verify the migration report mount boundary.');
  return match[1];
}

function reportFailure(error) {
  return { path: reportRelative, code: error.code ?? 'EREPORT', message: String(error.message ?? error) };
}

function persistMigrationReport(requestedRoot, targetRoot, targetIdentity, report) {
  const { O_CREAT, O_DIRECTORY, O_EXCL, O_NOFOLLOW, O_RDONLY, O_WRONLY } = fs.constants;
  const unsafePath = () => reportError('EUNSAFE_REPORT_PATH', 'The migration report directory is unsafe or changed.');
  const directories = [];
  let stagedFd;
  let stagedPath;
  let stagedIdentity;
  let verifyStorage;
  let persistence;
  try {
    // Portable Node pathname operations cannot pin intermediate directories.
    // Use Linux procfs descriptor paths and reject unsupported runtimes.
    if (process.platform !== 'linux' || !O_DIRECTORY || !O_NOFOLLOW ||
        typeof process.geteuid !== 'function' || typeof fs.statfsSync !== 'function' ||
        fs.statfsSync('/proc/self/fd').type !== 0x9fa0) {
      throw reportError('ENOTSUP', 'Safe migration report publication requires Linux procfs descriptor paths.');
    }
    if (typeof requestedRoot !== 'string' || path.resolve(requestedRoot) !== targetRoot) throw unsafePath();
    const owner = BigInt(process.geteuid());
    function openDirectory(entry, { ancestor = false, privateStorage = false, create = false } = {}) {
      const check = (stat) => {
        const trustedOwner = stat.uid === owner || (!privateStorage && stat.uid === 0n);
        const safeMode = (stat.mode & (privateStorage ? 0o077n : 0o022n)) === 0n ||
          (ancestor && (stat.mode & 0o1000n) !== 0n);
        if (!stat.isDirectory() || stat.ino <= 0n || !trustedOwner || !safeMode) throw unsafePath();
      };
      // The parent entry is reached through a pinned directory and the final
      // component is opened with O_NOFOLLOW.
      let fd;
      try {
        fd = fs.openSync(entry, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
      } catch (error) {
        if (error.code === 'ENOTDIR' || error.code === 'ELOOP') throw unsafePath();
        if (!create || error.code !== 'ENOENT') throw error;
        fs.mkdirSync(entry, { mode: 0o755 });
        fd = fs.openSync(entry, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
      }
      const directory = { fd, entry, check };
      directories.push(directory);
      directory.stat = fs.fstatSync(fd, { bigint: true });
      check(directory.stat);
      if (!sameEntry(fs.statSync(descriptorPath(fd), { bigint: true }), directory.stat)) throw unsafePath();
      return directory;
    }

    let target = openDirectory('/', { ancestor: true });
    const parts = targetRoot.split('/').filter(Boolean);
    for (const [index, part] of parts.entries()) {
      target = openDirectory(descriptorPath(target.fd, part), { ancestor: index < parts.length - 1 });
    }
    if (!sameEntry(target.stat, targetIdentity) || target.stat.uid !== owner || parts.length === 0) throw unsafePath();
    const targetMount = mountId(target.fd);
    function openProjectDirectory(parent, name, options) {
      const directory = openDirectory(descriptorPath(parent.fd, name), options);
      if (directory.stat.dev !== target.stat.dev || mountId(directory.fd) !== targetMount) throw unsafePath();
      return directory;
    }
    const storage = openProjectDirectory(target, storageRelative, { privateStorage: true });
    const storageBoundaryLength = directories.length;
    const ai = openProjectDirectory(target, 'ai', { create: true });
    const installDir = openProjectDirectory(ai, 'install', { create: true });
    const destination = descriptorPath(installDir.fd, path.basename(reportRelative));
    const verifyBoundary = (length = directories.length) => {
      for (const { entry, stat, check } of directories.slice(0, length)) {
        const current = fs.lstatSync(entry, { bigint: true, throwIfNoEntry: false });
        if (!sameEntry(current, stat)) throw unsafePath();
        check(current);
      }
    };
    verifyStorage = () => verifyBoundary(storageBoundaryLength);

    verifyBoundary();
    stagedPath = descriptorPath(storage.fd, '.agentic-report-' + crypto.randomUUID() + '.tmp');
    stagedFd = fs.openSync(stagedPath, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600);
    stagedIdentity = fs.fstatSync(stagedFd, { bigint: true });
    fs.writeFileSync(stagedFd, JSON.stringify(report, null, 2) + '\n');
    fs.fsyncSync(stagedFd);

    verifyBoundary();
    if (!sameEntry(fs.lstatSync(stagedPath, { bigint: true, throwIfNoEntry: false }), stagedIdentity)) throw unsafePath();
    // Hard-link publication is atomic and only succeeds while the name is vacant.
    fs.linkSync(stagedPath, destination);
    verifyBoundary();
    if (!sameEntry(fs.lstatSync(destination, { bigint: true, throwIfNoEntry: false }), stagedIdentity)) throw unsafePath();
    persistence = { status: 'persisted', path: reportRelative };
  } catch (error) {
    persistence = { status: 'failed', error: reportFailure(error) };
  } finally {
    const cleanupErrors = [];
    const clean = (operation) => {
      try {
        operation();
      } catch (error) {
        cleanupErrors.push(reportFailure(error));
      }
    };
    // Only clean up the entry we exclusively created in pinned, private
    // storage. A collision never yields an owned staging descriptor.
    if (stagedIdentity) {
      clean(() => {
        verifyStorage();
        if (!sameEntry(fs.lstatSync(stagedPath, { bigint: true, throwIfNoEntry: false }), stagedIdentity)) throw unsafePath();
        fs.unlinkSync(stagedPath);
      });
    }
    if (stagedFd !== undefined) clean(() => fs.closeSync(stagedFd));
    for (const { fd } of directories.reverse()) clean(() => fs.closeSync(fd));
    if (cleanupErrors.length > 0) persistence.cleanupErrors = cleanupErrors;
  }
  return persistence;
}

function collectObsolete(incoming, ownership, targetRoot) {
  return Object.keys(ownership).sort().filter(
    (relative) => path.posix.normalize(relative) === relative && isKitOwnedPath(relative)
      && !incoming.has(relative) && fs.existsSync(path.join(targetRoot, relative))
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

export function install(options = {}) {
  let lock;
  let targetRoot;
  let targetIdentity;
  try {
    fs.mkdirSync(options.targetRoot, { recursive: true });
    targetRoot = fs.realpathSync(options.targetRoot);
    targetIdentity = fs.lstatSync(targetRoot, { bigint: true });
    lock = acquireInstallerLock(targetRoot);
  } catch (error) {
    return {
      migrationStatus: 'failed', conflicts: [], errors: [{ path: 'installer-lock', message: error.message }],
      manualActions: ['Inspect the lock and verify its owner has stopped before following the stale-lock procedure.'],
      reportPersistence: { status: 'not-attempted' },
    };
  }
  let report;
  try {
    report = installLocked({ ...options, targetRoot }, lock, receiptTarget(targetRoot, targetIdentity));
  } finally {
    try {
      lock.release();
    } catch (error) {
      if (!report) throw error;
      report.errors.push({ path: 'installer-lock', message: error.message });
      report.migrationStatus = 'recovery-failed';
      report.manualActions.push('Inspect the installer lock before retrying.');
    }
  }
  report.reportPersistence = persistMigrationReport(options.targetRoot, targetRoot, targetIdentity, report);
  return report;
}

function installLocked({ sourceRoot, targetRoot, update = false, failAfterApply = null, failRollback = false,
  onTransactionEvent } = {}, lock, targetId) {
  let recoveredInterruptedUpdate = false;
  try {
    recoveredInterruptedUpdate = recoverInterruptedUpdate(targetRoot, lock, onTransactionEvent);
  } catch (error) {
    const report = {
      previousInstalledVersion: null, newInstalledVersion: null, coreVersion: null, filesAdded: [], filesUpdated: [],
      filesPreserved: [], conflicts: [], errors: [{ path: journalRelative, message: String(error.message ?? error) }],
      migrationStatus: 'recovery-failed', manualActions: ['Preserve local edits, journal and available backups. Inspect errors and reconcile affected paths with their original state before retrying.'],
      rollback: false, rollbackSucceeded: false, recoveryPath: path.join(targetRoot, journalRelative), backupPath: error.backupPath ?? null,
      updated: [], added: [], preserved: [], obsolete: [], appliedOrder: [], recoveredInterruptedUpdate: false,
    };
    return report;
  }
  const errors = [];
  const version = readKitVersion(sourceRoot, errors);
  const profileRelative = 'ai/project/profile.json';
  const profileDocPath = path.join(targetRoot, 'ai', 'project', 'profile.md');
  const detectedBase = detectTargetBaseBranch(targetRoot);
  let profileBytes = null;
  let existingProfile = null;
  try {
    profileBytes = readDestination(targetRoot, profileRelative);
    if (profileBytes) existingProfile = JSON.parse(profileBytes.toString('utf8'));
  } catch (error) {
    errors.push({ path: profileRelative, message: 'invalid profile: ' + String(error.message ?? error) });
  }
  const activeProfiles = new Set(Array.isArray(existingProfile?.activeProfiles) ? existingProfile.activeProfiles.map(String) : []);
  const { entries: incoming, copiedAngularProfiles } = sourceInventory(sourceRoot, activeProfiles, errors);
  const previousInstalledVersion = installedVersion(existingProfile, targetRoot);
  let stateBytes = null;
  try {
    stateBytes = readDestination(targetRoot, stateRelative);
  } catch (error) {
    errors.push({ path: stateRelative, message: String(error.message ?? error) });
  }
  const installState = readInstallState(sourceRoot, stateBytes, previousInstalledVersion, targetId);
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
      changes.push({ path: relative, contents, expectedHash: null });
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
        ownership,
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
        changes.push({ path: relative, contents: agentsOutcome.contents, expectedHash: sha256(current) });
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
      changes.push({ path: relative, contents, expectedHash: sha256(current) });
    } else {
      conflicts.push(relative);
      preserved.push(relative);
    }
  }

  const previousBase = existingProfile?.branch?.base ?? 'unknown';
  let nextBase = previousBase;
  let profileAction = 'left-existing';
  if (version && profileBytes === null) {
    nextBase = detectedBase;
    changes.push({ path: profileRelative, contents: JSON.stringify(skeletonProfile(version, nextBase), null, 2) + '\n', expectedHash: null, order: 2 });
    added.push('ai/project/profile.json');
    profileAction = 'created-unknowns';
  } else if (existingProfile) {
    const next = structuredClone(existingProfile);
    let changed = false;
    if (version && detectedBase !== 'unknown' && next?.branch?.base === 'unknown') {
      next.branch.base = detectedBase;
      nextBase = detectedBase;
      changed = true;
      profileAction = 'refreshed-base';
    }
    if (update && version) {
      next.coreVersion = version;
      next.workflowCapabilities = [...workflowCapabilities];
      changed = JSON.stringify(next) !== JSON.stringify(existingProfile);
      if (changed && profileAction === 'left-existing') profileAction = 'refreshed-version-and-capabilities';
    }
    if (changed) changes.push({ path: profileRelative, contents: JSON.stringify(next, null, 2) + '\n', expectedHash: sha256(profileBytes), order: 2 });
  }
  if (!fs.existsSync(profileDocPath)) {
    changes.push({ path: 'ai/project/profile.md', contents: installerProfileDoc, expectedHash: null });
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
  const state = { installedVersion: version, targetId, workflowCapabilities: [...workflowCapabilities], files: ownedFiles };
  if (agentsOutcome && !agentsOutcome.conflict && !agentsOutcome.error && agentsOutcome.regions) {
    state.agentsMd = agentsOutcome.regions;
  }
  changes.push({ path: stateRelative, contents: JSON.stringify(state, null, 2) + '\n', expectedHash: stateBytes === null ? null : sha256(stateBytes), order: 1 });
  changes.sort((left, right) => (left.order ?? 0) - (right.order ?? 0));

  const obsolete = collectObsolete(incoming, ownership, targetRoot);
  let rollback = false;
  let rollbackSucceeded = null;
  let recoveryPath = null;
  let backupPath = null;
  let appliedOrder = [];
  let archivePath = null;
  let migrationStatus = 'succeeded';
  if (errors.length > 0) migrationStatus = 'failed';
  else if (conflicts.length > 0) migrationStatus = 'conflicts';
  else {
    const applied = applyTransaction(targetRoot, lock, changes, { failAfterApply, failRollback, onTransactionEvent });
    rollback = applied.rollbackAttempted;
    rollbackSucceeded = applied.rollbackSucceeded;
    recoveryPath = applied.recoveryPath ?? null;
    backupPath = applied.backupPath ?? null;
    appliedOrder = applied.appliedPaths;
    archivePath = applied.archivePath ?? null;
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
  if (conflicts.length > 0) manualActions.push(
    'Save and review the conflicting files. Preserve project behavior in consumer-owned files before restoring a verified kit baseline, then rerun --update.'
  );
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
    profileAction: migrationStatus === 'succeeded' ? profileAction
      : migrationStatus === 'recovery-failed' ? 'requires-reconciliation' : profileBytes ? 'left-existing' : 'not-created',
    branchBase: migrationStatus === 'succeeded' ? nextBase
      : migrationStatus === 'recovery-failed' ? null : previousBase,
    overwritten: [],
    rollback,
    rollbackSucceeded,
    recoveredInterruptedUpdate,
    recoveryPath,
    backupPath,
    appliedOrder,
    archivePath,
    angularCursorRulesCopied: copiedAngularProfiles,
  };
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

function materializeCursorHook(root, lock) {
  const guardPath = path.join(root, 'ai', 'install', 'task-branch-guard.mjs');
  if (!fs.existsSync(guardPath)) {
    throw new Error('missing ai/install/task-branch-guard.mjs');
  }
  const hooksPath = '.cursor/hooks.json';
  const original = readDestination(root, hooksPath);
  let config = { version: 1, hooks: {} };
  if (original !== null) {
    config = JSON.parse(original.toString('utf8'));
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
  if (original === null || changed) {
    const result = applyTransaction(root, lock, [{
      path: hooksPath,
      contents: JSON.stringify(config, null, 2) + '\n',
      expectedHash: original === null ? null : sha256(original),
    }]);
    if (result.error) {
      const evidence = result.recoveryPath ? ' Recovery journal: ' + result.recoveryPath : '';
      throw new Error(result.error.message + evidence);
    }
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
    const target = hasTarget ? path.resolve(process.argv[targetFlag + 1]) : process.cwd();
    try {
      const root = fs.realpathSync(target);
      const lock = acquireInstallerLock(root);
      let result;
      try {
        if (readDestination(root, journalRelative) !== null) {
          throw new Error('An installer journal is active. Resolve it through the installer recovery procedure first.');
        }
        result = materializeCursorHook(root, lock);
      } finally {
        lock.release();
      }
      console.log(JSON.stringify({ materializeCursor: true, ...result }));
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
  if (report.reportPersistence.status === 'failed') {
    const { path: file, code, message } = report.reportPersistence.error;
    console.error('Migration report persistence failed (' + code + '): ' + file + ': ' + message);
    if (report.migrationStatus === 'succeeded') {
      console.error('The migration completed. Use the result on stdout for this run.');
    }
  }
  for (const { code, message } of report.reportPersistence.cleanupErrors ?? []) {
    console.error('Migration report staging cleanup failed (' + code + '): ' + message);
  }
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
    process.exitCode = 4;
    return;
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
    process.exitCode = 3;
  }
}

if (
  process.argv.includes('--target') ||
  process.argv.includes('--update') ||
  process.argv.includes('--materialize-cursor')
) {
  main();
}
