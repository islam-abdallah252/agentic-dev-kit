# Installation and updates

## Safe workflow activation

Before running the installer in a Git target, check its [runtime exclusions](#runtime-files-and-git-tracking).

Fresh installs and successful updates write `workflowCapabilities: ["handoff-v1", "verification-gates-v1"]`. A project without that field is legacy and continues using its installed lifecycle; new agents, files, and gates are not assumed.

Updates are preflighted before managed files change. `ai/install/managed-state.json` records hashes from a successful install, while `ai/install/legacy-baselines.json` recognizes official supported 1.2.0 and 1.3.0 files. A receipt is local to the canonical target directory and its filesystem identity. Unbound receipts from earlier installers and receipts copied from another checkout cannot authorize replacement. A matching official baseline or incoming file can still establish ownership independently. If neither applies, preserve and review the differing file. Keep `profile.coreVersion` as the version authority.

The installer acquires an exclusive repository-scoped lock before checking for interrupted work or planning an update. A caught apply failure can trigger rollback. Version and capability activation occur last. The CLI prints the current migration result as JSON on stdout. See **Migration reports** below for file publication and **Interrupted updates** for recovery.

The portable unit contains the canonical `ai/` files and the thin platform adapters. The installer and validator require Node.js 18 or later. Installing from a tag on GitHub also requires `npx` from npm 7 or later, Git, and GitHub access. The [Quickstart](QUICKSTART.md) includes the tagged install and update commands.

`ai/install/bootstrap.mjs` copies the portable paths and writes `ai/project/profile.json` only when that file is absent. The kit release version is `package.json` `version`. That value is written to `ai/CORE_VERSION` in the consumer (copied with the kit) and to a new profile's `coreVersion`. The new profile is otherwise `unknown` values, except `branch.base`: that field is the target of `refs/remotes/origin/HEAD` when that symbolic ref exists and is a valid branch name. If the ref is missing or unusable, `branch.base` stays `unknown`. The installer does not use the current checkout, does not fall back to `main`, and does not copy `ai/project/profile.json` or `ai/project/profile.md` from the source repository. Re-running install without `--update` leaves an existing profile unchanged, except when `branch.base` is exactly `unknown` and the target now has a valid `origin/HEAD`; only that field is then updated.

`--update` replaces a managed file when its bytes match the target-local receipt or a supported official legacy baseline. It also accepts lossless UTF-8 copies of the incoming file that differ only in CRLF/LF line endings. It preserves modified canonical instructions, Cursor adapters, Codex adapters, project profiles, application source, and the consumer `package.json`. `AGENTS.md` is the exception to that full-file gate: its managed region stays kit-owned, and its project region is preserved verbatim. An edited managed region still conflicts and blocks the run. It never deletes extra target files. `profile.coreVersion` and workflow capabilities change only at the end of a conflict-free apply. Retrying a successful update is idempotent.

See `ai/install/QUICKSTART.md` for the command sequence.

## What is copied

- Canonical core, agents, adapters, technology profiles, templates, discovery, install, validator, and schema
- `rules/ticket-branch.md` and `.codex/` when those files differ from the destination and are still kit-owned
- `AGENTS.md` when it is missing, when an owned managed region is refreshed, or when an official unmarked file is migrated. The project region is kept byte for byte. A conflicting `AGENTS.md` is not overwritten
- Cursor rules and agents are written from `ai/templates/cursor/` into the target `.cursor/` directory. The installer does not read or copy a source `.cursor/` directory or `.cursorrules`.
- Angular Cursor rules are written only when the matching target profile is active: `angular-typescript` → `.cursor/rules/angular-typescript.mdc`, `angular-html` → `ui-html.mdc`, `angular-scss` → `ui-scss.mdc`
- Not copied: the source project profile, its base branch, its project name, the discovery report, and any machine-local Cursor files

## What a human still does

- Run discovery, then `node ai/discovery/generate-profile.mjs --root .` to fill verified fields
- Review and edit the generated `ai/project/profile.json` and `ai/project/profile.md`
- Choose `activeProfiles` only when evidence confirms a technology profile
- Approve commits and pushes
- Resolve conflicts listed in the current installer output. Save the original bytes, compare with the official predecessor and incoming source, and move project behavior to consumer-owned files before restoring a verified predecessor. Keep any path with unresolved ownership or behavior as an explicit conflict.

## Adding a profile or adapter

- Add `ai/profiles/<id>.md` and one row in `ai/profiles/README.md`. Activate it only in the project profile.
- Add `ai/adapters/<tool>.md` that points at `ai/core/lifecycle.md` and `ai/rules/git-and-delivery.md`, states that the tool cannot hard-lock commit approval, and does not define a second final-status gate.

A fresh target has no profile, so Angular Cursor rules are not written. `branch.base` is set from the target `origin/HEAD` when that ref exists; otherwise it stays `unknown`. A TypeScript file in the target does not activate those rules. Set the exact Angular ids in `activeProfiles` and run the installer again to write only the matching rules from `ai/templates/cursor/`. Cursor applies a written rule by its glob. This installer does not claim a lock beyond which files it writes. Writing the Angular rules by hand still activates them.

If preflight finds an error or any conflict, no planned file is applied. If apply throws, inspect the rollback result before using the installation. Exit code 4 means preflight, apply, rollback, or recovery failed. Exit code 3 means at least one file was preserved as a conflict. An `AGENTS.md` conflict means the managed region is no longer an owned kit copy, the region markers are malformed, or an unmarked file fails eligibility (missing the three phrases, over the shared 6000-character policy length, or contains NUL). Project-only text is not a conflict. Missing mandatory phrases in a marked managed region fail `node ai/validate.mjs`; they are not a separate installer conflict while that managed region remains owned. `ai/install/managed-state.json` records the full-file hash that was left on disk and, only when the on-disk `AGENTS.md` is parseable as regions-v1, `agentsMd.managedHash` and `agentsMd.projectHash`. A preserved unmarked file omits `agentsMd` until a later update writes marked regions. A later update conflicts on managed-hash drift and does not conflict on project-hash drift alone.

## Validation

`node ai/validate.mjs` checks this repository's policy text, profile, and adapters. For `AGENTS.md` it requires the mandatory phrases in the managed region when markers are present, and it applies the same CRLF/LF-normalized 6000-character policy length the installer uses. It validates the repository that contains the script, not the current working directory. Pass `--root /path/to/repo` to select a different tree.

Run `node ai/validate.mjs --self-test` from a Kit source Git checkout that has the historical upgrade commits. A full clone includes them. For a shallow checkout, fetch the required history before running the suite. The command exits with a Git-history diagnostic if a required commit is missing. The suite runs policy regressions and portability checks, including actual upgrades from the historical snapshots. Its temporary fixtures are removed when the suite exits.

Outside the source checkout, verify an extracted package by running its CLI against a disposable Git repository, then run the installed validator in that repository:

```bash
node /path/to/extracted/package/ai/install/cli.mjs --target /path/to/disposable-repo
node /path/to/disposable-repo/ai/validate.mjs
```

Validation without `--self-test` checks structure and policy. It can run against the extracted package or the installed consumer and requires no historical upgrade commits.

The package allowlist includes the portable self-test driver and the filesystem-evidence checks it uses. Those checks generate synthetic inputs at runtime. Repository-level tests, qualification files, consumer project files, and installer state are outside the package allowlist.

## Interrupted updates

### Lock and stale ownership

The exclusive lock is `.adk-transactions/lock`. Its `owner.json` records the transaction identity, host, and process. A competing installer stops before planning or recovery. Independent editors and other tools do not participate in the lock.

The installer requires local POSIX ownership and permission enforcement. It checks the effective UID, directory identities and permissions, and same-device transaction paths. The target and private storage must belong to the installer UID, and directory ancestry must protect those names from other users. The guarantee excludes other processes with the installer UID, privileged processes, mount changes, and ACL grants that override mode permissions. Node does not verify those ACL grants or bind a later pathname operation to a previously inspected descriptor. Platforms without the required POSIX identity checks, including Windows, fail at lock acquisition.

If an installer stops and leaves its lock, pause all installers and writers for that target. Inspect the owner record and the active `ai/install/update-journal.json`, and verify independently that the owner process or job has terminated. Lock age and a PID alone are insufficient, especially across hosts or after PID reuse. With the target quiescent and the owner gone, save the lock and journal, then move the entire lock directory to a unique vacant archival location. Rerun the installer to recover the active journal. If you cannot verify ownership or termination, leave the lock and evidence in place and seek maintainer help.

### Apply and recovery

Version 3 journals persist a prepared transaction, displacement intent and result, publication intent and result, recovery intent, and terminal conflict or completion. The installer stages payloads in private same-filesystem storage. It moves the live destination to a unique holding path, verifies the file that was actually moved, and publishes the staged file only if the destination is vacant. If an editor recreated the path, the installer leaves that path in place and retains the displaced version. A destination can be briefly absent. Files are applied and recovered individually, so readers can observe partial state.

Version 3 recovery checks that the candidate destination and the staged payload refer to the same file before and after capturing it. It moves transaction-created files to private holding storage and restores originals only into vacant paths. Ordinary updates leave obsolete files in place.

After a restart, a retained capture must match the staged inode. Older V3 progress may show forward publication pending without proving whether it occurred. If the capture is missing and recovery cannot identify an installer-owned live staged file or prove from earlier progress that no capture could have existed, it preserves the active journal for manual reconciliation. Completed replay also checks ownership and destination evidence before retirement.

Versions 1 and 2 of the journal remain readable. Version 2 records content hashes but lacks the file identity needed to tell who published a destination. Matching a planned content hash is not proof of ownership: an independent writer can create a different file with the same bytes as the planned payload. Legacy recovery therefore never treats hash equality as authority to move, replace, or remove a live destination. It can complete only when every destination already matches its verified original state, including paths that were absent before the update, and no earlier rollback capture remains. Changed destinations, missing originals or backups, unexpected objects, earlier captures, and any destination whose publisher cannot be established from legacy metadata require manual reconciliation and a non-success recovery result. The installer leaves live destinations, the journal, and available evidence in place. Version 3 differs by retaining staged inode identity, so it can attribute a destination to the interrupted transaction without relying on content equality alone.

For `recovery-failed`, pause use of the workflow. Inspect `errors`, `manualActions`, `recoveryPath`, and `backupPath` in the current installer output. Save local edits, the journal, and all holding files separately before reconciling. Compare affected paths with verified originals and keep both versions where ownership is unclear. Retry only once the destinations can be reconciled safely. Reapply saved project changes selectively after a successful retry.

### Runtime files and Git tracking

Before running the installer or materializing Cursor hooks in a Git checkout, make these root-anchored exclusions part of the target's Git ignore policy. The project owns its Git configuration.

```gitignore
/.adk-transactions/
/ai/install/update-journal.json
/ai/install/conflict-report.json
/ai/install/managed-state.json
```

Check the runtime paths with `git check-ignore -v --no-index` and check Git tracking separately with `git ls-files`. The journal, archives, displaced files, and receipt are local installer state. Keep the receipt in its original working directory and let the installer maintain it. A new checkout can establish a new receipt from matching kit files after it resolves any ownership conflicts. The generated report is local output. If a project already tracks a report, retain the index entry and existing bytes until the project owner approves a migration. Save both the tracked and working versions when they differ, then use current stdout for migration diagnostics. An ignore rule alone leaves an existing tracked path in the index.

New transaction data stays under `.adk-transactions/` in the target repository. Completed archives are separate from the active journal. Keep archives out of Git and restrict access to them because they can contain project configuration. Remove completed archives only after confirming that editors and other writers have released old file handles and that the retained versions are no longer needed. Legacy journals can reference backups in the system temporary directory.

### Migration reports

`migrationStatus` and `errors` describe the installer outcome. `reportPersistence.status` describes publication of `ai/install/conflict-report.json` for the current run. It is `persisted` after verified publication, `failed` with a structured error when publication could not be verified, or `not-attempted` when lock acquisition failed. Staging cleanup errors are included in `reportPersistence.cleanupErrors`. A report failure emits a CLI warning and preserves the migration exit code. For a completed migration, exit 0 and the JSON on stdout record the outcome.

Publication requires Linux procfs directory descriptors, hard links on the target mount, and a Node.js runtime that provides `fs.statfsSync` (available starting in Node.js 18.15.0 on the Node 18 line). The installer checks directory identity, owner, and permissions, rejects symlinks in the report path or to the target root, and stages the JSON exclusively in private transaction storage. Publication uses a hard link that requires the destination name to be vacant. An existing file of any kind is preserved and may represent an earlier run. When publication is unavailable, use the current JSON on stdout.

Publication assumes the installer account and privileged system principals keep the trusted directories in place during the run. Directory descriptors prevent a replaced pathname from redirecting an operation through a symlink. A process with authority to move a trusted directory can move the directory an open descriptor refers to. The installer checks the boundary around publication without claiming power-loss durability.

### Filesystem boundaries

The transaction design targets local APFS and Linux filesystems that provide same-filesystem rename and vacancy-only hard-link publication. Unsupported operations and cross-filesystem destinations fail without falling back to destructive replacement. Network and synchronized folders are unsupported for concurrent-update guarantees.

A2.1 live qualification is **DEFERRED — NOT CLOSED AS QUALIFIED**. APFS, ext4, XFS, and NTFS each remain **NOT QUALIFIED**.

Run `node ai/install/filesystem-evidence.mjs --target .` explicitly to record read-only runtime and filesystem observations. The capture does not run active probes. Active qualification requires a separate disposable environment. See `ai/install/filesystem-evidence.md` for scope and limits.

An independent editor can keep writing through a handle to a displaced file or modify a live file after verification. The installer retains displaced objects, and success describes the state it observed at verification. Keep the target's directory hierarchy stable during installation and recovery. Readers can observe intermediate states across files. Power-loss durability remains unverified.
