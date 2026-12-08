import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync, spawn } from 'node:child_process';
import { resolveBranchName, verifyConfiguredBase, planBranchPreparation, validateBranchNameWithGit } from '../../../ai/lib/task-input.mjs';

const source = process.cwd();
const root = path.resolve('.qa/final-assessment/git');
const git = 'C:/Program Files/Git/cmd/git.exe';
const log = [];
const results = [];
fs.mkdirSync(root, { recursive: true });
function run(cwd, args, allowFailure = false) {
  const r = spawnSync(git, args, { cwd, encoding: 'utf8' });
  const record = { cwd, command: [git, ...args], exit: r.status, stdout: r.stdout?.trim(), stderr: r.stderr?.trim() };
  log.push(record);
  if (r.status !== 0 && !allowFailure) throw new Error(JSON.stringify(record));
  return record;
}
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const original = { head: run(source, ['rev-parse', 'HEAD']).stdout, branch: run(source, ['branch', '--show-current']).stdout, status: run(source, ['status', '--porcelain']).stdout };
const remote = path.join(root, 'remote.git');
run(source, ['clone', '--bare', '--shared', source, remote]);
run(remote, ['branch', 'dev', 'HEAD']);
const latest = run(remote, ['rev-parse', 'dev']).stdout;
const old = run(remote, ['rev-parse', 'dev^']).stdout;
function fixture(id) {
  const dir = path.join(root, id);
  run(root, ['clone', '--shared', '--branch', 'dev', remote, dir]);
  return dir;
}
function facts(dir) {
  return {
    branch: run(dir, ['branch', '--show-current']).stdout,
    head: run(dir, ['rev-parse', 'HEAD']).stdout,
    status: run(dir, ['status', '--porcelain']).stdout,
    refs: run(dir, ['show-ref']).stdout,
    worktrees: run(dir, ['worktree', 'list', '--porcelain']).stdout,
  };
}
function helper(dir, intendedName, extra = {}) {
  const f = facts(dir);
  return planBranchPreparation({ currentBranch: f.branch, statusShort: f.status, intendedName,
    localBranches: run(dir, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']).stdout.split('\n'),
    remoteBranches: run(dir, ['for-each-ref', '--format=%(refname:short)', 'refs/remotes']).stdout.split('\n'),
    base: 'dev', ...extra });
}
const profile = { project: { name: 'vehicle-inspection-frontend' }, branch: { base: 'dev' }, tickets: {} };
const naming = [];
for (const input of [
  { ticketId: 'vdx-3024', taskType: 'bug', summary: 'Fix Arabic Toast Alignment' },
  { taskType: 'refactor', summary: 'Refactor Auth Guards' },
]) {
  naming.push({ input, actual: resolveBranchName({ profile, ...input }), expected: input.ticketId ? 'vehicle-inspection-frontend/vdx-3024/fix-arabic-toast-alignment' : 'vehicle-inspection-frontend/refactor-auth-guards' });
}
const templateProfile = structuredClone(profile);
templateProfile.branch.bug = '<project-name>/<ticket-id>/<short-kebab-summary>';
templateProfile.branch.ticketlessRefactor = '<project-name>/<short-kebab-summary>';
naming.push({ explicitTemplate: true, actual: resolveBranchName({ profile: templateProfile, ticketId: 'VDX-3024', taskType: 'bug', summary: 'Fix Arabic Toast Alignment' }), expectation: 'All segments lowercase; current template preserves uppercase ticket' });

for (const [id, name] of [['01-ticket','vehicle-inspection-frontend/vdx-3024/fix-arabic-toast-alignment'], ['02-ticketless','vehicle-inspection-frontend/refactor-auth-guards']]) {
  const dir=fixture(id), before=facts(dir), plan=helper(dir,name), target=path.join(root,id+'-worktree');
  const freshness=run(dir,['ls-remote','origin','refs/heads/dev']);
  const upstream=run(dir,['rev-parse','--abbrev-ref','dev@{upstream}']);
  run(dir,['worktree','add','-b',name,target,'dev']);
  const after=facts(dir), worktree=facts(target);
  results.push({id, plan, freshness, upstream, expectedBase:latest, startingCommit:worktree.head, worktree, originalUnchanged:before.head===after.head&&before.branch===after.branch&&before.status===after.status, classification:'Manual Git recipe with actual kit helper plan; no kit worktree runner exists'});
}
{
  const id='03-dirty',dir=fixture(id), file=path.join(dir,'README.md');
  fs.appendFileSync(file,'\nQA staged content\n'); run(dir,['add','README.md']); fs.appendFileSync(file,'QA unstaged content\n'); fs.writeFileSync(path.join(dir,'untracked.txt'),'QA preserved\n');
  const before=facts(dir), bytes=sha(fs.readFileSync(file)), plan=helper(dir,'vehicle-inspection-frontend/dirty-worktree',{dirtyUnrelated:true});
  const target=path.join(root,id+'-worktree'); run(dir,['worktree','add','-b','vehicle-inspection-frontend/dirty-worktree',target,'dev']);
  const after=facts(dir); results.push({id,plan,manualWorktree:'created safely despite helper ask',originalUnchanged:before.head===after.head&&before.branch===after.branch&&before.status===after.status&&bytes===sha(fs.readFileSync(file)),before,after});
}
{
  const id='04-stale-local',dir=fixture(id); run(dir,['checkout','--detach',old]); run(dir,['branch','old-base',old]);
  // Never move/overwrite dev: create stale fixture base with a new branch and configure it as base.
  const actual=planBranchPreparation({currentBranch:'',statusShort:'',intendedName:'vehicle-inspection-frontend/stale',base:'old-base',localBranches:['dev','old-base'],remoteBranches:['origin/dev']});
  const fresh=run(dir,['ls-remote','origin','refs/heads/dev']).stdout;
  results.push({id,configuredBase:'old-base',configuredCommit:old,remoteDevCommit:latest,fresh,actual,assessment:'FAIL: planner creates from stale configured base; no freshness/upstream inputs. Manual QA blocks implementation.'});
}
{
  const id='05-missing-local',dir=fixture(id); const verify=verifyConfiguredBase({configured:'absent-local',localBranches:['dev'],remoteBranches:['origin/dev']});
  const plan=planBranchPreparation({currentBranch:'dev',statusShort:'',intendedName:'vehicle-inspection-frontend/missing-local',base:'absent-local',localBranches:['dev']});
  const actual=run(dir,['worktree','add','-b','vehicle-inspection-frontend/missing-local',path.join(root,id+'-worktree'),'absent-local'],true);
  results.push({id,verify,plan,actual,assessment:'Verification helper rejects absent refs; planner independently still proposes create; actual Git rejects missing base.'});
}
{
  const id='06-missing-remote',dir=fixture(id); run(dir,['branch','local-only',latest]);
  results.push({id,remote:run(dir,['ls-remote','origin','refs/heads/local-only']),verify:verifyConfiguredBase({configured:'local-only',localBranches:['local-only'],remoteBranches:['origin/dev']}),plan:planBranchPreparation({currentBranch:'dev',statusShort:'',intendedName:'vehicle-inspection-frontend/local-only',base:'local-only',localBranches:['local-only']}),assessment:'FAIL: local-only base accepted without remote existence/freshness.'});
}
{
  const id='07-existing-branch',dir=fixture(id),name='vehicle-inspection-frontend/existing'; run(dir,['branch',name,latest]); const before=run(dir,['rev-parse',name]).stdout;
  results.push({id,plan:helper(dir,name),actual:run(dir,['worktree','add','-b',name,path.join(root,id+'-worktree'),'dev'],true),branchUnchanged:run(dir,['rev-parse',name]).stdout===before});
}
{
  const id='08-invalid-name',dir=fixture(id),name='vehicle-inspection-frontend/bad..name';
  results.push({id,validation:validateBranchNameWithGit(name),plan:helper(dir,name),actual:run(dir,['worktree','add','-b',name,path.join(root,id+'-worktree'),'dev'],true)});
}
{
  const id='09-spaces-project';
  results.push({id,fallback:resolveBranchName({profile:{...profile,project:{name:'Vehicle Inspection Frontend'}},taskType:'feature',summary:'QA Task'}),explicitTemplate:resolveBranchName({profile:{...templateProfile,project:{name:'Vehicle Inspection Frontend'}},ticketId:'vdx-3024',taskType:'bug',summary:'QA Task'}),assessment:'Fallback slugifies project but adds forbidden type prefix; explicit template raw spaced project fails Git ref validation.'});
}
{
  const id='10-worktree-conflict',dir=fixture(id),target=path.join(root,id+'-occupied'); fs.mkdirSync(target); fs.writeFileSync(path.join(target,'keep.txt'),'preserve');
  results.push({id,actual:run(dir,['worktree','add','-b','vehicle-inspection-frontend/conflict',target,'dev'],true),preserved:fs.readFileSync(path.join(target,'keep.txt'),'utf8'),refs:run(dir,['show-ref']).stdout,assessment:'Git rejects occupied path; branch may already be created: inspect refs, no automatic kit recovery.'});
}
{
  const id='11-interrupted-boundary',dir=fixture(id),name='vehicle-inspection-frontend/interrupted'; run(dir,['branch',name,latest]);
  const before=helper(dir,name); const target=path.join(root,id+'-recovered'); run(dir,['worktree','add',target,name]);
  results.push({id,simulation:'Caller interrupted after branch creation before worktree creation; no process kill',retryPlan:before,manualRecovery:'Inspect ownership then git worktree add PATH EXISTING_BRANCH',worktree:facts(target)});
}
{
  const id='12-same-branch-race',dir=fixture(id),name='vehicle-inspection-frontend/race';
  const invoke=target=>new Promise(resolve=>{ const args=['worktree','add','-b',name,target,'dev']; const child=spawn(git,args,{cwd:dir}); let stdout='',stderr=''; child.stdout.on('data',b=>stdout+=b); child.stderr.on('data',b=>stderr+=b); child.on('close',exit=>{const r={cwd:dir,command:[git,...args],exit,stdout,stderr};log.push(r);resolve(r);}); });
  const raced=await Promise.all([invoke(path.join(root,id+'-a')),invoke(path.join(root,id+'-b'))]);
  results.push({id,raced,ref:run(dir,['rev-parse',name]).stdout,assessment:'Git ref lock permits at most one creator; kit has no transaction/concurrency wrapper.'});
}
{
  const id='13-unavailable-remote',dir=fixture(id); run(dir,['remote','set-url','origin',path.join(root,'absent-remote.git')]);
  results.push({id,remote:run(dir,['ls-remote','origin','refs/heads/dev'],true),plan:helper(dir,'vehicle-inspection-frontend/offline'),assessment:'FAIL: planner still creates with no remote freshness result; manual QA blocks implementation.'});
}
{
  const id='14-detached-head',dir=fixture(id); run(dir,['checkout','--detach',latest]);
  const plan=helper(dir,'vehicle-inspection-frontend/detached'),target=path.join(root,id+'-worktree'); run(dir,['worktree','add','-b','vehicle-inspection-frontend/detached',target,'dev']);
  results.push({id,plan,worktree:facts(target),primaryStillDetached:run(dir,['branch','--show-current']).stdout==='',assessment:'Manual explicit-base worktree recipe safe; planner does not flag detached HEAD.'});
}
{
  const id='15-existing-dirty-task',dir=fixture(id),name='vehicle-inspection-frontend/existing-dirty';run(dir,['checkout','-b',name,'dev']);fs.appendFileSync(path.join(dir,'README.md'),'\nQA dirty task\n');
  const before=facts(dir); const plan=helper(dir,name,{existingBelongsToTask:true});const after=facts(dir);results.push({id,plan,unchanged:JSON.stringify(before)===JSON.stringify(after),assessment:'Resumes existing dirty task without reset/switch; ownership must be established by caller.'});
}
const final={head:run(source,['rev-parse','HEAD']).stdout,branch:run(source,['branch','--show-current']).stdout,status:run(source,['status','--porcelain']).stdout};
fs.writeFileSync(path.join(root,'results.json'),JSON.stringify({original,final,primaryHeadAndBranchUnchanged:original.head===final.head&&original.branch===final.branch,naming,results},null,2)+'\n');
fs.writeFileSync(path.join(root,'commands.json'),JSON.stringify(log,null,2)+'\n');
console.log(JSON.stringify({scenarios:results.length,primaryHeadAndBranchUnchanged:original.head===final.head&&original.branch===final.branch,naming,output:root},null,2));
