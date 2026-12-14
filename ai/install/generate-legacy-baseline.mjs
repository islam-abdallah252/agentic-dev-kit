#!/usr/bin/env node
/**
 * Generate an official legacy ownership baseline from an immutable git tag/commit.
 *
 * Inventory is derived from that commit's installer (bootstrap.mjs constants),
 * not from the current kit inventory and never from consumer hashes.
 *
 * Usage:
 *   node ai/install/generate-legacy-baseline.mjs \
 *     --version 2.0.0 \
 *     --tag v2.0.0 \
 *     --expect-commit d5aa3641b51ef62439109d719cdf4c8198776b54 \
 *     [--write]
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { spawnSync } from 'child_process';
import { ownershipDigest } from '../lib/ownership-digest.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultRepoRoot = path.resolve(__dirname, '..', '..');

function parseArgs(argv) {
  const options = {
    version: null,
    tag: null,
    expectCommit: null,
    write: false,
    repoRoot: defaultRepoRoot,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--write') options.write = true;
    else if (arg === '--version') options.version = argv[++index];
    else if (arg === '--tag') options.tag = argv[++index];
    else if (arg === '--expect-commit') options.expectCommit = argv[++index];
    else if (arg === '--repo') options.repoRoot = path.resolve(argv[++index]);
    else throw new Error('unknown argument: ' + arg);
  }
  if (!options.version || !options.tag || !options.expectCommit) {
    throw new Error('required: --version --tag --expect-commit');
  }
  return options;
}

function git(repoRoot, args, encoding = 'utf8') {
  const result = spawnSync('git', args, { cwd: repoRoot, encoding, maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) {
    throw new Error('git ' + args.join(' ') + ' failed: ' + String(result.stderr || result.stdout || result.status));
  }
  return result.stdout;
}

function gitBytes(repoRoot, args) {
  const result = spawnSync('git', args, { cwd: repoRoot, maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) {
    const err = result.stderr ? result.stderr.toString('utf8') : String(result.status);
    throw new Error('git ' + args.join(' ') + ' failed: ' + err);
  }
  return result.stdout;
}

function extractConstArray(source, name) {
  const marker = 'const ' + name + ' = ';
  const start = source.indexOf(marker);
  if (start < 0) throw new Error('missing const ' + name + ' in historical bootstrap');
  let index = start + marker.length;
  while (index < source.length && /\s/.test(source[index])) index += 1;
  if (source[index] !== '[') throw new Error('const ' + name + ' is not an array literal');
  let depth = 0;
  let end = -1;
  for (let cursor = index; cursor < source.length; cursor += 1) {
    const ch = source[cursor];
    if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) {
        end = cursor + 1;
        break;
      }
    }
  }
  if (end < 0) throw new Error('unterminated array for ' + name);
  return new Function('return (' + source.slice(index, end) + ')')();
}

function extractExcludedSet(source) {
  const marker = 'const excluded = new Set(';
  const start = source.indexOf(marker);
  if (start < 0) throw new Error('missing excluded set in historical bootstrap');
  let index = start + marker.length;
  while (index < source.length && /\s/.test(source[index])) index += 1;
  if (source[index] !== '[') throw new Error('excluded set is not constructed from an array literal');
  let depth = 0;
  let end = -1;
  for (let cursor = index; cursor < source.length; cursor += 1) {
    const ch = source[cursor];
    if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) {
        end = cursor + 1;
        break;
      }
    }
  }
  if (end < 0) throw new Error('unterminated excluded array');
  return new Set(new Function('return (' + source.slice(index, end) + ')')());
}

function isMacMetadata(relative) {
  const base = path.basename(String(relative).replace(/\\/g, '/'));
  return base === '.DS_Store' || base.startsWith('._') || base === '.AppleDouble';
}

function normalized(relative) {
  return relative.replace(/\\/g, '/');
}

function listCommitFiles(repoRoot, commit) {
  const stdout = git(repoRoot, ['ls-tree', '-r', '--name-only', commit]);
  return new Set(
    stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map(normalized)
  );
}

function readCommitFile(repoRoot, commit, relative) {
  return gitBytes(repoRoot, ['show', commit + ':' + relative]);
}

function pathExistsInCommit(commitFiles, relative) {
  const rel = normalized(relative);
  if (commitFiles.has(rel)) return 'file';
  const prefix = rel.endsWith('/') ? rel : rel + '/';
  for (const name of commitFiles) {
    if (name.startsWith(prefix)) return 'directory';
  }
  return null;
}

function collectUnder(commitFiles, relative) {
  const rel = normalized(relative);
  if (commitFiles.has(rel)) return [rel];
  const prefix = rel.endsWith('/') ? rel : rel + '/';
  return [...commitFiles].filter((name) => name.startsWith(prefix)).sort();
}

function buildInventory(repoRoot, commit, bootstrapSource) {
  const portablePaths = extractConstArray(bootstrapSource, 'portablePaths');
  const requiredSourceFiles = extractConstArray(bootstrapSource, 'requiredSourceFiles');
  const cursorTemplates = extractConstArray(bootstrapSource, 'cursorTemplates');
  const excluded = extractExcludedSet(bootstrapSource);
  const commitFiles = listCommitFiles(repoRoot, commit);
  const errors = [];
  const entries = new Map();

  function addPath(relative, contents) {
    const rel = normalized(relative);
    if (excluded.has(rel) || isMacMetadata(rel)) return;
    if (!Buffer.isBuffer(contents)) throw new Error('expected buffer for ' + rel);
    entries.set(rel, contents);
  }

  for (const relative of [...portablePaths, ...requiredSourceFiles, ...cursorTemplates.map(([fromRel]) => fromRel)]) {
    const kind = pathExistsInCommit(commitFiles, relative);
    if (!kind) errors.push({ path: normalized(relative), message: 'required source path is missing' });
  }

  for (const relative of portablePaths) {
    const kind = pathExistsInCommit(commitFiles, relative);
    if (!kind) continue;
    for (const file of collectUnder(commitFiles, relative)) {
      if (excluded.has(file) || isMacMetadata(file)) continue;
      addPath(file, readCommitFile(repoRoot, commit, file));
    }
  }

  // Baseline completeness: include every Cursor destination a fresh install could manage,
  // including Angular-gated templates, using the kit template bytes at this commit.
  for (const [fromRel, toRel] of cursorTemplates) {
    if (!commitFiles.has(normalized(fromRel))) {
      errors.push({ path: normalized(fromRel), message: 'missing cursor template' });
      continue;
    }
    addPath(toRel, readCommitFile(repoRoot, commit, fromRel));
  }

  if (errors.length > 0) {
    const detail = errors.map((item) => item.path + ': ' + item.message).join('\n');
    throw new Error('incomplete historical inventory:\n' + detail);
  }
  if (entries.size === 0) throw new Error('generated inventory is empty');

  // Sanity: core installer + AGENTS must be present for a complete managed baseline.
  for (const required of ['AGENTS.md', 'ai/CORE_VERSION', 'ai/install/bootstrap.mjs', 'ai/install/legacy-baselines.json']) {
    if (!entries.has(required)) throw new Error('incomplete inventory: missing ' + required);
  }

  return { entries, portablePaths, requiredSourceFiles, cursorTemplates, excluded };
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const peel = git(options.repoRoot, ['rev-parse', options.tag + '^{commit}']).trim();
  if (peel !== options.expectCommit) {
    throw new Error(
      'tag ' + options.tag + ' peels to ' + peel + ' but expected ' + options.expectCommit
    );
  }

  const bootstrapSource = git(options.repoRoot, ['show', peel + ':ai/install/bootstrap.mjs']);
  const { entries } = buildInventory(options.repoRoot, peel, bootstrapSource);
  const files = {};
  for (const [relative, contents] of [...entries.entries()].sort((left, right) => left[0].localeCompare(right[0]))) {
    files[relative] = ownershipDigest(contents);
  }

  console.log('resolvedCommit=' + peel);
  console.log('version=' + options.version);
  console.log('generatedFileCount=' + Object.keys(files).length);

  const fragment = {
    sourceTag: options.tag,
    sourceCommit: peel,
    files,
  };

  if (!options.write) {
    console.log(JSON.stringify({ [options.version]: fragment }, null, 2));
    return;
  }

  const baselinesPath = path.join(options.repoRoot, 'ai', 'install', 'legacy-baselines.json');
  const baselines = JSON.parse(fs.readFileSync(baselinesPath, 'utf8'));
  if (!baselines.versions || typeof baselines.versions !== 'object') {
    throw new Error('legacy-baselines.json missing versions object');
  }
  const preserved = {};
  for (const [name, value] of Object.entries(baselines.versions)) {
    if (name === options.version) continue;
    preserved[name] = value;
  }
  preserved[options.version] = fragment;
  baselines.versions = preserved;
  baselines.description =
    'SHA-256 ownership evidence for official supported legacy installs (1.2.0, 1.3.0, 2.0.0). profile.coreVersion remains the installed-version authority. Text-file digests use CRLF→LF ownership normalization; NUL-containing files use exact SHA-256.';
  // Pretty-print the whole document. Callers that must keep 1.x formatting byte-identical
  // should merge the printed fragment manually; content of other versions is preserved.
  fs.writeFileSync(baselinesPath, JSON.stringify(baselines, null, 2) + '\n');
  console.log('wrote ' + baselinesPath);
}

try {
  main();
} catch (error) {
  console.error(String(error && error.stack ? error.stack : error));
  process.exit(1);
}
