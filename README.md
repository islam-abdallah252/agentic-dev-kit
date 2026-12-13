# Agentic Dev Kit

Portable engineering instructions for AI coding tools. Core version: **2.0.0**.

This repository is the standalone source of the `ai/` system. It is not an application. Consumer projects keep their own `ai/project/profile.json` and must never receive this kit’s (nonexistent) product configuration, because the kit ships no populated profile.

## Prerequisites

- Node.js **18 or later** (`node -v`)
- `npx` from npm 7 or later, Git, and access to GitHub for a GitHub install
- A writable local target that meets the [installer's ownership and filesystem requirements](ai/install/README.md#filesystem-boundaries)

The tagged GitHub source supplies the package to `npx`. Package metadata keeps npm registry publication disabled.

## Release note — A2.1 live filesystem qualification

**DEFERRED — NOT CLOSED AS QUALIFIED.** APFS, ext4, XFS, and NTFS each remain **NOT QUALIFIED**. The read-only filesystem evidence capture, qualification contract, and trusted-runner verifier provide an offline foundation. Filesystem support claims require a separately authorized phase that establishes trusted runner evidence, selects the supported filesystems, and verifies each selected filesystem in its native environment.

## Install

`--target` is required. `.` means the current working directory. Do not pass `--source` to the `npx` entry point.

### From a local clone (tested)

From the consumer application directory, with this repository checked out at `/path/to/agentic-dev-kit`:

```bash
npx --yes /path/to/agentic-dev-kit --target .
```

Equivalent installer, from the kit clone:

```bash
node ai/install/bootstrap.mjs --target /path/to/your-app
```

Update an existing install (replaces only verified-unmodified managed files):

```bash
npx --yes /path/to/agentic-dev-kit --target . --update
```

or `node ai/install/bootstrap.mjs --target /path/to/your-app --update`. `--update` without `--target` exits **1**.

### From GitHub

After the `v2.0.0` tag is available on GitHub, run the applicable command from the consumer repository.

```bash
npx --yes github:islam-abdallah252/agentic-dev-kit#v2.0.0 --target .
npx --yes github:islam-abdallah252/agentic-dev-kit#v2.0.0 --target . --update
```

`--yes` skips the npx confirmation prompt. The installer receives `--target`.

### First-time example (tested local path)

```bash
cd /path/to/your-app
npx --yes /path/to/agentic-dev-kit --target .
node ai/discovery/discover.mjs --cli --root . --write-draft ai/project/discovery-report.json
node ai/discovery/generate-profile.mjs --root .
node ai/validate.mjs
```

Then review and edit `ai/project/profile.json` and `ai/project/profile.md`. Those files are owned by the consumer project. Generation copies verified repository evidence only; it does not guess a tracker, commit convention, or technology profile. `branch.base` comes from the target `origin/HEAD` at install time, or stays `unknown`. Reinstall fills `unknown` from `origin/HEAD` when that ref exists; any other value is left unchanged.

## What it is

Canonical rules, agent roles, technology profiles, and thin tool adapters live under `ai/`. Cursor, Codex, ChatGPT, and a generic tool contract are documented. The installer copies the portable files into another repository without overwriting differing destination files and without copying a project profile.

Current adapters:

- Cursor (`.cursor/` files are generated from `ai/templates/cursor/`)
- Codex (`AGENTS.md` and `.codex/agents/`)
- ChatGPT (manual Project instructions; see `ai/adapters/chatgpt.md`)
- Generic tool contract

Claude Code is not implemented in this version.

## What the installer writes

- `ai/` canonical files, including discovery, validation, and the installer
- `AGENTS.md`
- `rules/ticket-branch.md`
- `.codex/agents/`
- `.cursor/rules/` and `.cursor/agents/` generated from templates. Angular rules are written only when the matching **target** profile is active: `angular-typescript` → `angular-typescript.mdc`, `angular-html` → `ui-html.mdc`, `angular-scss` → `ui-scss.mdc`
- a skeleton `ai/project/profile.json` only if that file is missing. `branch.base` is the target of `refs/remotes/origin/HEAD` when that ref exists; otherwise it is `unknown`. On reinstall, that field is updated only when it is exactly `unknown` and `origin/HEAD` now resolves. The current checkout is not used, and `main` is not a fallback.
- a stub `ai/project/profile.md` only if that file is missing
- a migration report on stdout, with file publication to a vacant `ai/install/conflict-report.json` when the runtime supports it

Without `--update`, it does not overwrite differing files. With `--update`, it replaces a managed file only when its bytes match the successful-install receipt or a supported official legacy baseline. Modified canonical instructions, Cursor adapters, and Codex adapters are preserved and reported as conflicts. `AGENTS.md` is region-owned: the managed region stays kit-owned, and the project region is preserved verbatim. An edited managed region, broken markers, or an unmarked file that fails eligibility still conflict; project-only edits do not. Extra target files are never deleted. It does not copy a source profile, modify application source or the consumer `package.json`, or commit.

The kit release version is `package.json` `version`. First install writes that value to `ai/CORE_VERSION` (copied) and to a new profile's `coreVersion`. `--update` sets `profile.coreVersion` only after a conflict-free successful update.

## Discovery, profile generation, and validation

After install, in the consumer repository:

```bash
node ai/discovery/discover.mjs --cli --root . --write-draft ai/project/discovery-report.json
node ai/discovery/generate-profile.mjs --root .
node ai/validate.mjs
```

`node ai/validate.mjs` validates the repository that contains that script, not the current working directory. From another directory, invoke the consumer’s `ai/validate.mjs` by absolute path, or pass `--root /path/to/repo`.

What is automatic:

- Discovery reads manifests, lockfiles, and Git facts. It does not write the profile.
- `generate-profile.mjs` copies **verified** fields into `ai/project/profile.json` and a matching `ai/project/profile.md`. It replaces a missing profile or the installer stub. It keeps an installer-detected `branch.base`. It never writes `activeProfiles`, ticket settings, or a commit convention, and it does not invent a base branch from the current checkout.

What requires review:

- Edit the generated profile before using it as project truth.
- Leave unknown facts as `unknown`. If `branch.base` is still `unknown`, do not guess `main` or `dev`. Review an installer-detected value before treating it as project truth.
- Proposed technology profiles appear in `profile.md`. Add an id to `activeProfiles` only when you confirm it applies.
- Inferred README signals (such as an issue tracker line) are listed in `profile.md` and are not copied into the JSON.

To inspect a proposal without writing:

```bash
node ai/discovery/generate-profile.mjs --root . --preview
```

Re-running generation after you edit the profile exits **2** and leaves the files unchanged. Replace them only with an explicit `--overwrite`.

Run the installer again after adding `angular-typescript`, `angular-html`, or `angular-scss` if you want the matching Cursor rule written from `ai/templates/cursor/`.

Optional Cursor branch-guard hook, from the consumer repository after install:

```bash
node ai/install/bootstrap.mjs --materialize-cursor
```

The tagged package can also materialize the hook.

```bash
npx --yes github:islam-abdallah252/agentic-dev-kit#v2.0.0 --materialize-cursor
```

That command is opt-in. It merges fail-closed hook entries and does not delete other hook commands.

Full installer contract: `ai/install/README.md` and `ai/install/QUICKSTART.md`. ChatGPT Projects setup: `ai/adapters/chatgpt.md`.

## Conflicts

If a destination file already exists and its bytes differ, a normal install leaves it unchanged, reports the conflict in the JSON on stdout, and exits **3**. It never overwrites or auto-merges a user-owned full file. Other managed files still use that strict full-file conflict detection. `AGENTS.md` is the exception: without `--update`, a valid customized file is preserved and is not a conflict so missing kit files can still install; with `--update`, an owned managed region may be refreshed while the project region stays byte-identical.

With `--update`, a conflict found during preflight prevents every planned migration change. The installer attempts rollback on apply failure. A later run checks for an interrupted transaction before planning a new update. Ambiguous recovery preserves available evidence and requires reconciliation. Version and workflow capabilities activate only after the other files apply successfully.

Validation requires the `AGENTS.md` managed region to point at `ai/README.md`, `ai/core/lifecycle.md`, and Single-agent fallback when region markers are present. That phrase check is validation, not a separate installer conflict for a still-owned managed region. If the installer reports an `AGENTS.md` conflict (managed-region tampering, malformed markers, or unmarked-file eligibility failure), merge that file by hand before `node ai/validate.mjs` can pass. Project-only text is not a conflict.

Exit **4** means preflight, apply, rollback, or recovery failed. The current JSON output gives the recovery status and manual actions. A successful rollback keeps the previous working configuration.

The installer publishes the JSON migration result to `ai/install/conflict-report.json` when the path is vacant and safe publication is available. The CLI keeps the migration exit code if report publication fails, emits a warning, and includes the persistence error in the JSON on stdout.

Exit **1** means the command was invoked without `--target` (or `--materialize-cursor`), with `--update` and no `--target`, with `--source`, or on Node.js older than 18.

## How to validate this kit

In this repository (no consumer profile):

```bash
node ai/validate.mjs
node ai/validate.mjs --self-test
```

`--self-test` requires a kit source Git checkout with the historical upgrade commits. It creates disposable fixtures under the system temp directory.

## Current limitations

- No Claude Code adapter.
- `--update` does not auto-delete files removed upstream; review `report.obsolete`.
- Cursor file-scoped globs assume `src/**` for Angular templates.
- The branch guard is Cursor-hook specific (`CURSOR_PROJECT_DIR` or cwd) and must be materialized separately with `--materialize-cursor`.
- Commit and push approval remain agent policy, not Git hooks.
- There is no license file yet.
- An `AGENTS.md` with a tampered managed region or broken markers stays in place as an installer conflict until it is merged by hand. Validation fails until the managed instructions point at `ai/README.md`, `ai/core/lifecycle.md`, and Single-agent fallback.

## Authority

Standards live in `ai/core/` and `ai/rules/`. Adapters point at those files. If an adapter disagrees with the canonical file, follow the canonical file.
