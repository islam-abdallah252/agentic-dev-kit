import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {planBranchPreparation,verifyConfiguredBase} from '../../../ai/lib/task-input.mjs';
const root=path.resolve('.qa/final-assessment/git'),dir=path.join(root,'04-exact-stale-dev'),git='C:/Program Files/Git/cmd/git.exe',commands=[];
fs.mkdirSync(dir);
function run(args){const r=spawnSync(git,args,{cwd:dir,encoding:'utf8'});const x={command:[git,...args],cwd:dir,exit:r.status,stdout:r.stdout.trim(),stderr:r.stderr.trim()};commands.push(x);if(r.status!==0)throw Error(JSON.stringify(x));return x.stdout;}
run(['init']);run(['remote','add','origin',path.join(root,'remote.git')]);run(['fetch','origin','dev:refs/remotes/origin/dev']);
const remote=run(['rev-parse','origin/dev']),older=run(['rev-parse','origin/dev^']);
run(['branch','dev',older]);run(['checkout','dev']);run(['branch','--set-upstream-to=origin/dev','dev']);
const local=run(['rev-parse','dev']),upstream=run(['rev-parse','--abbrev-ref','dev@{upstream}']),remoteFresh=run(['ls-remote','origin','refs/heads/dev']);
const plan=planBranchPreparation({currentBranch:'dev',statusShort:'',intendedName:'vehicle-inspection-frontend/stale-dev',base:'dev',localBranches:['dev'],remoteBranches:['origin/dev']});
const verify=verifyConfiguredBase({configured:'dev',localBranches:['dev'],remoteBranches:['origin/dev']});
const result={commands,local,remote,upstream,remoteFresh,stale:local!==remote,plan,verify,decision:'QA BLOCKED creation: local dev differs from verified remote dev. Kit helpers incorrectly allow create/present.',noTaskBranchCreated:run(['branch','--list','vehicle-inspection-frontend/stale-dev'])===''};
fs.writeFileSync(path.join(root,'stale-dev.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));
