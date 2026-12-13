# A1.3.2 Consumer Migration Rehearsal Design

Target: `vehicle-inspection-frontend` branch `dev` only.
Canonical source: local ADK working tree on `codex/core-verification-remediation`.

## Ten-path dispositions

All ten conflict paths differ from official `1.3.0` legacy baselines and from current ADK 2.0.0.
None contain consumer-specific product tokens. Disposition for every path:

**Owner-approved replace with canonical ADK bytes** after classification and backup.

| Path | Classification | Consumer-specific behavior to preserve |
| --- | --- | --- |
| `ai/validate.mjs` | functional (kit evolution) | none — use canonical |
| `ai/portability-self-test.mjs` | functional (kit evolution) | none — use canonical |
| `ai/adapters/chatgpt.md` | documentation | none — use canonical |
| `ai/adapters/cursor.md` | documentation | none — use canonical |
| `ai/discovery/discover.mjs` | formatting-only (verified by normalize) | none — use canonical |
| `ai/discovery/generate-profile.mjs` | formatting-only (verified by normalize) | none — use canonical |
| `ai/install/QUICKSTART.md` | documentation | none — use canonical |
| `ai/install/README.md` | documentation | none — use canonical |
| `ai/install/bootstrap.mjs` | functional (kit evolution) | local-source via `--source`/`--target`; see below |
| `ai/install/task-branch-guard.mjs` | formatting-only (verified by normalize) | none — use canonical |

Installer cannot auto-accept the current consumer bytes because they are not in `legacy-baselines.json`.
Do not invent ownership hashes. Rehearsal restores canonical bytes as the owner-approved resolution, then runs `--update`.

## Local-source installation compatibility

Consumer 1.3.0 bootstrap supports:
`node ai/install/bootstrap.mjs --source <kit> --target <repo> [--update]`
and reads installed version from `ai/CORE_VERSION`.

Canonical ADK 2.0.0 supports the same use case without a consumer fork:

1. From a local ADK checkout (cwd = ADK root):
   `node ai/install/bootstrap.mjs --target /path/to/consumer --update`
   Bootstrap defaults `--source` to cwd.
2. Or via package CLI (injects kit root as `--source`):
   `node ai/install/cli.mjs --target /path/to/consumer --update`
3. Version integrity: `package.json` `version` must match `ai/CORE_VERSION`; both become consumer `CORE_VERSION` / `profile.coreVersion` after success.

Decision: **Compatible** — document official local-source invocations; do not reintroduce consumer-specific bootstrap.

## AGENTS.md

Unmarked customized project instructions are eligible (mandatory phrases present, no NUL, under length).
With `--update`, installer composes kit managed region around the exact original bytes as the project region.

## Conflict report

Preserve HEAD and working-tree versions separately. Do not untrack. Later tracking migration is an owner decision.
Stdout remains authoritative for the current run when the path is occupied.

## Runtime gitignore (fixture only)

Add only:
```
/.adk-transactions/
/ai/install/update-journal.json
/ai/install/conflict-report.json
/ai/install/managed-state.json
```
Do not `git rm --cached` the existing tracked report.
