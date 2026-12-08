import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const root = process.cwd();
const target = path.join(root, '.qa/regression/state-consumer');
const install = spawnSync(process.execPath, ['ai/install/bootstrap.mjs', '--target', target], { encoding: 'utf8' });
if (install.status !== 0) throw new Error(install.stdout + install.stderr);
const taskRoot = path.join(target, '.agentic/tasks/state-probe');
fs.mkdirSync(taskRoot, { recursive: true });
const report = status => `Task ID / Task Name: state-probe
Current Agent: Code Reviewer
Previous Agent: Implementer
Input Artifacts: Original task and implementation
Work Completed: Reviewed the implementation
Output Artifacts: 03-code-review.md
Verification Performed: Inspected files
Evidence: inspected label.mjs line 1
Findings: An open defect remains
Unresolved Issues: Fix the defect
Next Agent: Implementer
Status: ${status}
`;
const state = `- Task ID / Name: state-probe
- Current Stage: Final Verification
- Previous Stage Status: PASS
- Reports: 03-code-review.md
- Final Delivery Status: READY FOR QA
`;
const results = [];
function probe(name, stateText, reportText) {
  fs.writeFileSync(path.join(taskRoot, 'task-state.md'), stateText);
  fs.writeFileSync(path.join(taskRoot, '03-code-review.md'), reportText);
  const result = spawnSync(process.execPath, [path.join(target, 'ai/validate.mjs')], { cwd: target, encoding: 'utf8' });
  results.push({name, exit:result.status, output:result.stdout + result.stderr});
}
probe('final-ready-with-fail-report', state, report('FAIL'));
probe('final-ready-with-blocked-report', state, report('BLOCKED'));
probe('missing-required-state-fields', '- Task ID / Name: state-probe\n- Reports: 03-code-review.md\n', report('PASS'));
probe('placeholder-evidence', state, report('PASS').replace('inspected label.mjs line 1', 'none'));
probe('meaningless-evidence', state, report('PASS').replace('inspected label.mjs line 1', 'yes'));
console.log(JSON.stringify(results,null,2));
