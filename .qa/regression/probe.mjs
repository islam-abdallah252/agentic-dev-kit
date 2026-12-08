import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
const root = process.cwd();
const evidence = path.join(root, '.qa/regression');
const git = 'C:/Program Files/Git/cmd/git.exe';
const results = [];
for (const commit of ['aee9b2b', 'ce57ec1', '22f8769', '581a5af', '7692467']) {
  const source = path.join(evidence, commit, 'source');
  const target = path.join(evidence, commit, 'consumer');
  fs.mkdirSync(source, { recursive: true });
  fs.mkdirSync(target, { recursive: true });
  const names = spawnSync(git, ['ls-tree', '-r', '--name-only', commit], { encoding: 'utf8' });
  if (names.status !== 0) throw new Error(names.stderr);
  for (const rel of names.stdout.trim().split(/\r?\n/)) {
    const data = spawnSync(git, ['show', `${commit}:${rel}`]);
    if (data.status !== 0) throw new Error(String(data.stderr));
    fs.mkdirSync(path.dirname(path.join(source, rel)), { recursive: true });
    fs.writeFileSync(path.join(source, rel), data.stdout);
  }
  fs.writeFileSync(path.join(target, 'package.json'), '{"name":"qa-legacy"}\n');
  const install = spawnSync(process.execPath, [path.join(source, 'ai/install/bootstrap.mjs'), '--source', source, '--target', target], { encoding: 'utf8' });
  const snapshot = () => {
    const rows = [];
    const walk = dir => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file); else rows.push([path.relative(target, file), crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')]); } };
    walk(target); return JSON.stringify(rows.sort());
  };
  const before = snapshot();
  const validation = spawnSync(process.execPath, [path.join(target, 'ai/validate.mjs')], { cwd: target, encoding: 'utf8' });
  results.push({ commit, installExit: install.status, validationExit: validation.status, validationOutput: validation.stdout + validation.stderr, unchangedByValidation: before === snapshot(), capabilities: JSON.parse(fs.readFileSync(path.join(target, 'ai/project/profile.json'))).workflowCapabilities ?? null });
}
console.log(JSON.stringify(results, null, 2));
