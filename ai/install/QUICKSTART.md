# Install into another repository

Bootstrap reports conflicts before applying an update and attempts rollback on apply failure. After success, inspect `ai/install/conflict-report.json` for the previous/new versions, added/updated/preserved files, conflicts, migration status, and manual actions. Missing `workflowCapabilities` means the project remains on its legacy workflow until a successful update.

From a repository that already contains this system:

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

To enable optional efficiency engines after install, follow `ai/install/consumer-enablement.md`. Fresh installs stay on Complete Verification capabilities until you edit `workflowCapabilities` explicitly.

`ai/validate.mjs` in a fresh install checks the portable structure and the filled profile. It does not require Jira, Angular, or this repository's branch names. A profile that is still `unknown` fails closed on commit-message validation until you set `commits.headerPattern`.

Optional Cursor branch-guard hook (separate from install):

```bash
node ai/install/bootstrap.mjs --materialize-cursor
```

That command is opt-in. It merges fail-closed hook entries and does not delete other hook commands.

## Conflicts

Bootstrap plans the copy before it writes managed files. Exit code 3 means at least one conflict. No planned file is applied, and the previous configuration stays in place. Bootstrap does not overwrite a conflicting file.

`AGENTS.md` is the project entry point. Extra project instructions do not by themselves make it a full-file conflict.

- Region markers are `<!-- ADK-MANAGED:BEGIN -->`, `<!-- ADK-MANAGED:END -->`, `<!-- ADK-PROJECT:BEGIN -->`, and `<!-- ADK-PROJECT:END -->`. Each marker must appear once, with the managed region before the project region.
- Installer conflicts when markers are malformed or the managed region is no longer an owned kit copy. The current bytes stay, and no other planned file is applied. Project-only edits are not conflicts.
- The project region is preserved verbatim, including CRLF. A later `--update` may refresh an owned managed region and write those same project bytes back.
- `node ai/validate.mjs` requires the pointers to `ai/README.md`, `ai/core/lifecycle.md`, and Single-agent fallback inside the managed region when markers are present. That phrase check is validation, not a separate installer conflict for a still-owned managed region.
- Without `--update`, an eligible unmarked customized `AGENTS.md` is left unchanged and is not a conflict, so missing kit files can still install.
- **1.2.0 / 1.3.0 unmarked era:** an official unmarked kit `AGENTS.md` is recognized from its unmarked body bytes and from `ai/install/legacy-baselines.json`. Without `--update` it is preserved. With `--update` it is replaced by the marked kit template. If that unmarked official text appears once inside a larger unmarked file, the surrounding bytes become the project region and are preserved exactly.
- **Official 2.0.0 marked era:** tagged **2.0.0** `AGENTS.md` already uses region markers (it is not an unmarked / pre-marker file). Other managed files without `managed-state.json` are recognized from the `versions["2.0.0"]` baseline (tag `v2.0.0` / commit `d5aa3641b51ef62439109d719cdf4c8198776b54`) using exact bytes or CRLF→LF ownership digests; formatting-only drift still conflicts.
- **Receipt-less 2.0.0 → 2.1.1 AGENTS.md recovery:** a marked official 2.0.0 managed region may refresh when its managed-region ownership digest equals the current kit managed region (or a region receipt managed hash). A full-file hash alone never authorizes replacing a marked mixed managed/project file; the project region stays byte-identical.
- Unmarked customized eligibility (preserve without `--update`, or migrate with `--update`) requires the three mandatory phrases anywhere in the file, no NUL bytes, and a shared policy length of at most 6000 characters. Policy length counts CRLF and LF the same. `--update` composes the kit managed region around those exact bytes. If the composed file would exceed the policy length, the result is a conflict. The installer does not truncate the local file. Installer and validator share that length policy.
- A differing `.cursor/**`, `ai/core/**`, `ai/agents/**`, `.codex/**`, or any other managed file still blocks the whole run. A valid `AGENTS.md` does not bypass those conflicts.

`ai/install/managed-state.json` stores the full-file SHA-256 of the `AGENTS.md` left on disk after a successful run. It stores `agentsMd: { managedHash, projectHash, format: "regions-v1" }` only when the on-disk file is parseable as regions-v1. A preserved unmarked customized or official file keeps the full-file hash and omits `agentsMd` until a later `--update` writes marked regions. The next `--update` conflicts if the managed hash drifts and does not conflict if only the project hash drifts. A case that keeps the whole current file as the project region records the composed file, not the kit stub alone.

Exit code 4 means preflight, apply, rollback, or recovery failed. Apply writes `ai/install/update-journal.json` and file backups before replacing anything. Ordinary updates leave obsolete files alone. Rollback on failure or interrupted recovery on the next run may remove transaction-created files that still match installer contents.

If ownership is uncertain or a required backup is missing, recovery stops and retains the journal and available temporary backups. Pause use of the workflow. Save subsequent local edits, journal and backups separately. Inspect `ai/install/conflict-report.json` and follow **Interrupted updates** in `ai/install/README.md` to reconcile affected paths before retrying.

## Updates

Normal reinstall copies missing files, skips identical files, and reports differing files as conflicts. It does not replace customized kit files.

To apply a newer kit to an existing install:

```bash
npx --yes github:islam-abdallah252/agentic-dev-kit --target . --update
```

or, from a local clone:

```bash
node ai/install/bootstrap.mjs --target /path/to/your-app --update
```

`--target` is required. `--update` replaces verified-unmodified managed files (exact or CRLF→LF ownership digest against the receipt or official 1.2.0 / 1.3.0 / 2.0.0 baselines), refreshes an owned `AGENTS.md` managed region while preserving the project region byte-for-byte, and copies missing files. Formatting-only or semantic drift stays a conflict. Extra target files and the consumer `package.json` are never modified. Version and workflow capabilities activate last, and only after a successful apply. Exit 3 applies no planned changes and mints no receipt. For exit 4, inspect the migration report and follow its manual actions before retrying.

Commit approval, push approval, and profile edits stay manual. Bootstrap does not commit.

## Current limitations

- No Claude Code adapter.
- Removed upstream kit files are reported in `obsolete` and must be deleted by hand.
- Cursor file-scoped globs assume `src/**` for Angular templates.
- The branch guard is Cursor-hook specific (`CURSOR_PROJECT_DIR` or cwd) and must be materialized separately with `--materialize-cursor`.
- Commit and push approval remain agent policy, not Git hooks.
- There is no license file yet.
- An `AGENTS.md` with a tampered managed region or broken markers stays in place as an installer conflict until it is merged by hand. Validation fails until the managed region points at `ai/README.md`, `ai/core/lifecycle.md`, and Single-agent fallback.
