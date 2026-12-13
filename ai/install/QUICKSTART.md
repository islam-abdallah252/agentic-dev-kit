# Install into another repository

Bootstrap reports conflicts before applying an update and attempts rollback on apply failure. The JSON on stdout gives the current versions, file changes, conflicts, migration status, manual actions, and report persistence status. A report file is published at `ai/install/conflict-report.json` only when the runtime can publish it safely and the path is vacant. Missing `workflowCapabilities` means the project remains on its legacy workflow until a successful update.

In a Git target, verify the [runtime exclusions](README.md#runtime-files-and-git-tracking) before running bootstrap or materializing Cursor hooks. Review any runtime file already tracked by Git.

Use Node.js 18 or later. The GitHub commands also require Git, GitHub access, and `npx` from npm 7 or later. Once the `v2.0.0` tag is available, run this from the target repository.

```bash
npx --yes github:islam-abdallah252/agentic-dev-kit#v2.0.0 --target .
```

For a local install, use a checkout of the ADK source at the release tag as the installer source.

```bash
node ai/install/bootstrap.mjs --target /path/to/other-repo
```

Then, in the other repository:

```bash
node ai/discovery/discover.mjs --cli --root . --write-draft ai/project/discovery-report.json
node ai/discovery/generate-profile.mjs --root .
node ai/validate.mjs
```

`node ai/validate.mjs` validates the repository that contains that script, not the current working directory. From another directory, invoke the consumer’s `ai/validate.mjs` by absolute path, or pass `--root /path/to/repo`.

Review and edit `ai/project/profile.json` and `ai/project/profile.md`. Generation copies only verified evidence. The installer may already have set `branch.base` from the target `refs/remotes/origin/HEAD`. If that ref is missing, leave `branch.base` as `unknown` until you confirm it. Do not guess `main` or `dev`, and do not copy the source kit's base. Proposed technology profiles appear in `profile.md`; add an id to `activeProfiles` only when the evidence supports it. Run bootstrap again after adding `angular-typescript`, `angular-html`, or `angular-scss` if you want the matching Cursor rule written from `ai/templates/cursor/`. Re-running generation without `--overwrite` will not replace a reviewed profile.

`ai/validate.mjs` in a fresh install checks the portable structure and the filled profile. It does not require Jira, Angular, or this repository's branch names. A profile that is still `unknown` fails closed on commit-message validation until you set `commits.headerPattern`.

Optional Cursor branch-guard hook (separate from install):

```bash
node ai/install/bootstrap.mjs --materialize-cursor
```

That command is opt-in. It merges fail-closed hook entries and does not delete other hook commands.

The tagged package can also materialize the hook from the target repository.

```bash
npx --yes github:islam-abdallah252/agentic-dev-kit#v2.0.0 --materialize-cursor
```

## Conflicts

Bootstrap plans the copy before it writes managed files. Exit code 3 means at least one conflict. No planned file is applied, and the previous configuration stays in place. Bootstrap does not overwrite a conflicting file.

`AGENTS.md` is the project entry point. Extra project instructions do not by themselves make it a full-file conflict.

- Region markers are `<!-- ADK-MANAGED:BEGIN -->`, `<!-- ADK-MANAGED:END -->`, `<!-- ADK-PROJECT:BEGIN -->`, and `<!-- ADK-PROJECT:END -->`. Each marker must appear once, with the managed region before the project region.
- Installer conflicts when markers are malformed or the managed region is no longer an owned kit copy. The current bytes stay, and no other planned file is applied. Project-only edits are not conflicts.
- The project region is preserved verbatim, including CRLF. A later `--update` may refresh an owned managed region and write those same project bytes back.
- `node ai/validate.mjs` requires the pointers to `ai/README.md`, `ai/core/lifecycle.md`, and Single-agent fallback inside the managed region when markers are present. That phrase check is validation, not a separate installer conflict for a still-owned managed region.
- Without `--update`, an eligible unmarked customized `AGENTS.md` is left unchanged and is not a conflict, so missing kit files can still install.
- An official unmarked 1.2.0, 1.3.0, or pre-marker kit `AGENTS.md` is recognized from its bytes and from `ai/install/legacy-baselines.json`. Without `--update` it is preserved. With `--update` it is replaced by the marked kit template.
- If that official text appears once inside a larger unmarked file, the surrounding bytes become the project region and are preserved exactly.
- Unmarked customized eligibility (preserve without `--update`, or migrate with `--update`) requires the three mandatory phrases anywhere in the file, no NUL bytes, and a shared policy length of at most 6000 characters. Policy length counts CRLF and LF the same. `--update` composes the kit managed region around those exact bytes. If the composed file would exceed the policy length, the result is a conflict. The installer does not truncate the local file. Installer and validator share that length policy.
- A differing `.cursor/**`, `ai/core/**`, `ai/agents/**`, `.codex/**`, or any other managed file still blocks the whole run. A valid `AGENTS.md` does not bypass those conflicts.

`ai/install/managed-state.json` stores the full-file SHA-256 of the `AGENTS.md` left on disk after a successful run. It stores `agentsMd: { managedHash, projectHash, format: "regions-v1" }` only when the on-disk file is parseable as regions-v1. A preserved unmarked customized or official file keeps the full-file hash and omits `agentsMd` until a later `--update` writes marked regions. The next `--update` conflicts if the managed hash drifts and does not conflict if only the project hash drifts. When the whole original file becomes the project region, the receipt hashes the composed file. Receipt hashes authorize replacement only in the checkout that generated the receipt. Older unbound or copied receipts require independent ownership evidence.

Exit code 4 means locking, preflight, apply, rollback, or recovery failed. The installer records intent in `ai/install/update-journal.json` before moving managed destinations and retains displaced files in `.adk-transactions/`. Version 3 rollback uses staged file identity to verify transaction ownership, then restores originals only into vacant paths. Legacy recovery requires manual reconciliation when the original state cannot be verified or an earlier rollback capture remains. Ordinary updates leave obsolete files alone.

The lock serializes installers. Independent editors can still save while an update runs, and a destination can be briefly absent. Avoid editing the target during updates. If the lock remains after an interruption, verify that its owner terminated and follow the stale-lock procedure in `ai/install/README.md` before retrying. For an ambiguous transaction, preserve the local edits, active journal, and holding files separately. Use the installer output and migration report to identify paths that need reconciliation.

## Updates

Normal reinstall copies missing files, skips identical files, and reports differing files as conflicts. It does not replace customized kit files.

To apply a newer kit to an existing install:

```bash
npx --yes github:islam-abdallah252/agentic-dev-kit#v2.0.0 --target . --update
```

or, from a local ADK source checkout at the release tag:

```bash
node ai/install/bootstrap.mjs --target /path/to/your-app --update
```

`--target` is required. `--update` replaces verified-unmodified managed files, refreshes an owned `AGENTS.md` managed region while preserving the project region, and copies missing files. Modified instructions or adapters other than that project region stay conflicts. Extra target files and the consumer `package.json` are never modified. Version and workflow capabilities activate last. Exit 3 applies no planned changes. For exit 4, follow the manual actions in the current JSON output before retrying.

Commit approval, push approval, and profile edits stay manual. Bootstrap does not commit.

## Current limitations

- No Claude Code adapter.
- Removed upstream kit files are reported in `obsolete` and must be deleted by hand.
- The installer requires local POSIX ownership and permission enforcement, same-device transaction paths, and hard-link publication. Windows fails the current installer runtime checks. Network and synchronized folders are unsupported for concurrent-update guarantees. Updates apply one file at a time, so readers can observe a partially applied update. A2.1 live qualification is **DEFERRED — NOT CLOSED AS QUALIFIED**. APFS, ext4, XFS, and NTFS each remain **NOT QUALIFIED**. Use `node ai/install/filesystem-evidence.mjs --target .` for read-only observations. See `ai/install/filesystem-evidence.md`.
- Report file publication requires Linux procfs and a Node.js runtime with `fs.statfsSync` (available starting in Node.js 18.15.0 on the Node 18 line). Use stdout for the current report on other runtimes or when the report path is occupied.
- Cursor file-scoped globs assume `src/**` for Angular templates.
- The branch guard is Cursor-hook specific (`CURSOR_PROJECT_DIR` or cwd) and must be materialized separately with `--materialize-cursor`.
- Commit and push approval remain agent policy, not Git hooks.
- There is no license file yet.
- An `AGENTS.md` with a tampered managed region or broken markers stays in place as an installer conflict until it is merged by hand. Validation fails until the managed region points at `ai/README.md`, `ai/core/lifecycle.md`, and Single-agent fallback.
