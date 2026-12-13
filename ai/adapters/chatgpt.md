# ChatGPT adapter

A ChatGPT Project sees the Project instructions, the files uploaded to that Project, and what the operator attaches to the current chat. It does not read the consumer checkout, run Git, or execute the profile's test, lint, or build commands.

Codex inside ChatGPT, and the Codex CLI, read `AGENTS.md`. That path is `ai/adapters/codex.md`, including the managed/project region ownership contract. This file is the Project path. It does not add a Custom GPT, a connector, or an API client.

## Project instructions

In Project settings, paste this block. Project instructions apply only inside that Project and override the account's global custom instructions there. OpenAI publishes a character cap for global custom instructions and does not publish one for Project instructions. Keep this block a pointer.

```text
Follow the uploaded ai/README.md and ai/core/lifecycle.md. Read the uploaded ai/project/profile.json and ai/project/profile.md before proposing edits. A pasted story is a valid task source without a ticket URL or ID.
Read the uploaded ai/core/issue-tracker.md, ai/rules/git-and-delivery.md, ai/rules/minimal-implementation.md, ai/core/evidence.md, and ai/rules/testing-and-quality.md. Role behavior lives in the uploaded ai/agents files. Use new handoff roles and gates only when the uploaded profile enables their workflowCapabilities. Apply an uploaded ai/profiles file only when activeProfiles lists it.
Do not invent a second set of coding rules in this Project.
A normal Project chat cannot launch separate agents. Use Single-agent fallback and say so.
If you cannot run Git, tests, lint, or a build in this chat, mark those checks NOT RUN or BLOCKED.
Do not invent ticket text, diffs, or test results.
```

## Reference files

Upload these files into the Project. ChatGPT stores a snapshot. Uploading a file does not track later Git edits. Preserve each basename, and skip a second file that uses the same basename. Do not upload pointer stubs, Cursor templates, Codex config, or the validator.

| Upload | Role |
| --- | --- |
| `ai/README.md` | Index of the instruction system |
| `ai/core/lifecycle.md` | Task sequence and status gate |
| `ai/core/issue-tracker.md` | Story input and branch procedure |
| `ai/core/evidence.md` | Check-evidence rules |
| `ai/core/handoff-contract.md` | Artifact handoff format for capable installs |
| `ai/core/verification-gates.md` | Progression and rework gates for capable installs |
| `ai/project/SCHEMA.md` | Profile field meanings |
| `ai/project/profile.json` | Machine-readable project configuration |
| `ai/project/profile.md` | Human-readable project configuration |
| `ai/rules/git-and-delivery.md` | Commit approval |
| `ai/rules/minimal-implementation.md` | Smallest sufficient change |
| `ai/rules/testing-and-quality.md` | Checks |
| `ai/agents/implementer.md` | Implementer role |
| `ai/agents/code-reviewer.md` | Code Reviewer role |
| `ai/agents/test-engineer.md` | Test Engineer role |
| `ai/agents/task-investigator.md` | Task Investigator role |
| `ai/agents/ui-reviewer.md` | Conditional UI Reviewer role |
| each active `ai/profiles/` file | Only profiles named in `activeProfiles` |

Create the Project from a consumer repository that already has `ai/project/profile.json` and `ai/project/profile.md`. If either file is missing, stop and ask. Do not invent project facts.

OpenAI's Projects help lists these file caps: 5 on Free, 25 on Go and Plus, and 40 on Edu, Pro, Business, and Enterprise. Only 10 files upload at a time. Caps can change; confirm them in the product before uploading.

On Free, upload these five first:

1. `ai/core/lifecycle.md`
2. `ai/project/profile.json`
3. `ai/project/profile.md`
4. `ai/rules/git-and-delivery.md`
5. `ai/core/issue-tracker.md`

Attach the remaining canonical files to the task chat. On Go, Plus, and larger plans, upload the full table. When the first batch reaches 10 files, upload the rest, including active profiles, in a later batch.

After a canonical file changes, delete the old Project source and upload the replacement.

## Per-task workflow

The operator supplies the story and the checkout evidence. The same chat runs the lifecycle phases and labels the report **Single-agent fallback**. Project memory and an earlier chat are not the current diff or the current command output.

1. The operator pastes the story, or the ticket text when a URL or ID is present. The chat does not open a tracker.
2. The chat reads the profile. When `branch.base` is unknown, it stops and asks.
3. The chat proposes the branch name from `ai/core/issue-tracker.md`. The operator creates it and pastes the output of `git branch --show-current` and `git status -sb`. The chat does not claim the branch exists until that output is in the chat.
4. Select the workflow from the installed profile using `ai/core/lifecycle.md`. For missing or empty `workflowCapabilities`, follow its legacy sequence. With `handoff-v1`, use the passing Investigation Report before implementation. Apply `ai/core/verification-gates.md` when both capabilities are enabled.
5. For capability-enabled handoffs, the operator attaches the actual task state and prior reports. Validate each required artifact against `ai/core/handoff-contract.md` before the next phase. Missing or invalid required input blocks progression.
6. The operator attaches the relevant source files, applies the Implementer phase's proposed change, and supplies the actual Git diff. In the Code Reviewer phase, independently inspect the diff and relevant source. After review passes, the Test Engineer owns authoritative verification. The operator runs the selected profile commands in the checkout and supplies the exact commands, exit codes, and relevant output.
7. Use the conditional UI Reviewer phase when the active workflow calls for it. The operator supplies rendered evidence and any required comparison references. Apply the lifecycle's evidence and status rules when the required evidence is unavailable.
8. The chat acts as parent orchestrator for final verification against the active workflow and writes the required report from `ai/core/lifecycle.md`. Follow `ai/rules/git-and-delivery.md` for any applicable commit proposal. The operator handles authorized Git actions and supplies execution evidence.

## Limitations

- Uploaded Project files can go stale.
- Project memory is not current Git state. It is not the current branch, working tree, diff, or command output.
- A Project chat does not execute commands against the consumer checkout. Canvas, code execution, and agent mode are not that checkout.
- A Project chat has no equivalent of `.cursor/agents/` or `.codex/agents/`. Review and testing are labeled phases in the same chat.
- A check that did not run in the consumer checkout is `NOT RUN` or `BLOCKED`, with the command, the actual result, and the reason. Do not mark that check passed. The final status comes only from `ai/core/lifecycle.md`. This adapter does not define a looser gate.
- Commit grouping, message, and approval requirements come only from `ai/rules/git-and-delivery.md`. A normal ChatGPT chat cannot hard-lock approval or stage and commit repository files. It may prepare proposals from supplied evidence and must not claim Git execution.
