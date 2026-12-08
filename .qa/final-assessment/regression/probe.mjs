import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
const root=process.cwd(), out=path.join(root,'.qa/final-assessment/regression');
fs.mkdirSync(out,{recursive:true});
function snapshot(){const files={};for(const base of ['ai','.codex','AGENTS.md','package.json','README.md','rules']){const walk=p=>{if(!fs.existsSync(p))return;const s=fs.statSync(p);if(s.isDirectory())for(const e of fs.readdirSync(p))walk(path.join(p,e));else files[path.relative(root,p).replaceAll('\\','/')]=crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');};walk(path.join(root,base));}return files;}
const initial=snapshot();fs.writeFileSync(path.join(out,'kit-hashes-before.json'),JSON.stringify(initial,null,2));
const runs=[];
function run(name,args,cwd=root){const r=spawnSync(process.execPath,args,{cwd,encoding:'utf8',maxBuffer:12*1024*1024});fs.writeFileSync(path.join(out,name+'.log'),r.stdout+r.stderr);const row={name,command:[process.execPath,...args],cwd,exit:r.status,error:r.error?.message};runs.push(row);return r;}
run('validate',['ai/validate.mjs']);run('self-test',['ai/validate.mjs','--self-test']);
const consumer=path.join(out,'consumer');run('install',['ai/install/bootstrap.mjs','--target',consumer]);
const task=path.join(consumer,'.agentic/tasks/probe');fs.mkdirSync(task,{recursive:true});
const report=(status='PASS',agent='Code Reviewer',previous='Implementer',next='Test Engineer')=>`Task ID / Task Name: probe\nCurrent Agent: ${agent}\nPrevious Agent: ${previous}\nInput Artifacts: 02-implementation.md\nWork Completed: Reviewed fixture\nOutput Artifacts: 03-code-review.md\nVerification Performed: Checked fixture file\nEvidence: fixture.mjs:1 inspected\nFindings: none\nUnresolved Issues: none\nNext Agent: ${next}\nStatus: ${status}\n`;
const state=`- Task ID / Name: probe\n- Scope: isolated QA\n- Acceptance Criteria: valid artifact chain\n- Current Stage: Final Verification\n- Current Agent: Parent\n- Previous Stage Status: PASS\n- Completed Stages: Task Investigator, Implementer, Code Reviewer, Test Engineer\n- Pending Stages: none\n- Verification Results: PASS\n- Reports: 03-code-review.md\n- Open Findings: none\n- Blockers: none\n- Final Delivery Status: READY FOR QA\n`;
const cases=[
 ['false-ready-review-fail',state,report('FAIL')],
 ['false-ready-review-blocked',state,report('BLOCKED')],
 ['false-ready-test-fail',state.replaceAll('03-code-review.md','04-test-report.md'),report('FAIL','Test Engineer','Code Reviewer','Implementer'),'04-test-report.md'],
 ['missing-state-fields','- Task ID / Name: probe\n- Reports: 03-code-review.md\n',report()],
 ['invalid-stage',state.replace('Current Stage: Final Verification','Current Stage: Banana'),report()],
 ['invalid-state-status',state.replace('Previous Stage Status: PASS','Previous Stage Status: MAYBE'),report()],
 ['incorrect-role-order',state,report('PASS','Test Engineer','Task Investigator','Delivery')],
 ['unresolved-blocker-final-ready',state.replace('Blockers: none','Blockers: API unavailable').replace('Open Findings: none','Open Findings: B1 unresolved'),report()],
 ['missing-artifact',state.replace('03-code-review.md','06-missing.md'),report()],
 ['malformed-report',state,'junk'],
 ['stale-pass-over-new-fail',state,report()],
 ['completed-stages-missing-reports',state,report()],
 ['meaningless-evidence',state,report().replace('fixture.mjs:1 inspected','yes')],
];
const probes=[];
for(const [name,s,r,file='03-code-review.md'] of cases){fs.writeFileSync(path.join(task,'task-state.md'),s);fs.writeFileSync(path.join(task,file),r);if(name==='stale-pass-over-new-fail')fs.writeFileSync(path.join(task,'03-code-review-r2.md'),report('FAIL'));const result=run(name,[path.join(consumer,'ai/validate.mjs')],consumer);probes.push({name,exit:result.status,acceptedInvalid:result.status===0});}
// Test documentation absence on new copies, without changing prior QA evidence.
const legacy=[];
for(const commit of ['aee9b2b','ce57ec1','22f8769','581a5af','7692467']){const prior=path.join(root,'.qa/regression',commit,'consumer');if(!fs.existsSync(prior)){legacy.push({commit,notTested:'prior fixture absent'});continue;}const target=path.join(out,'legacy-no-docs',commit);fs.cpSync(prior,target,{recursive:true});for(const rel of ['ai/project/profile.md','README.md'])fs.rmSync(path.join(target,rel),{force:true});const before=fs.existsSync(path.join(target,'ai/project/profile.md'));const v=run('legacy-no-docs-'+commit,[path.join(target,'ai/validate.mjs')],target);const u=run('legacy-update-no-docs-'+commit,['ai/install/bootstrap.mjs','--target',target,'--update']);const p=JSON.parse(fs.readFileSync(path.join(target,'ai/project/profile.json')));legacy.push({commit,profileDocumentationPresentBefore:before,unupdatedValidatorExit:v.status,updateExit:u.status,profileDocumentationPresentAfter:fs.existsSync(path.join(target,'ai/project/profile.md')),capabilities:p.workflowCapabilities,coreVersion:p.coreVersion});}
const final=snapshot();fs.writeFileSync(path.join(out,'kit-hashes-after.json'),JSON.stringify(final,null,2));
const result={runs,probes,legacy,kitUnchanged:JSON.stringify(initial)===JSON.stringify(final)};fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({runs:runs.map(x=>({name:x.name,exit:x.exit})),probes,legacy,kitUnchanged:result.kitUnchanged},null,2));
