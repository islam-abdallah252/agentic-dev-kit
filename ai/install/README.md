# Installation and updates

## Safe workflow activation

Fresh installs and successful updates write `workflowCapabilities: ["handoff-v1", "verification-gates-v1", "agent-registry-v1"]`. They also copy orchestration-engine, handoff-integrity, model-routing, escalation-engine, and context-optimization files, but they do **not** auto-enable `orchestration-engine-v1`, `handoff-integrity-v1`, `model-routing-v1`, `dynamic-escalation-v1`, or `context-optimization-v1`; enable those capabilities explicitly when the parent is ready to use them. A project without `workflowCapabilities` is legacy and continues using its installed lifecycle; new agents, files, and gates are not assumed.

For recommended Basic / Complete Verification / Efficiency-Enabled capability sets, copy-ready profile examples, dependency closure, and verification steps, see `ai/install/consumer-enablement.md`. Installation alone does not activate optional efficiency engines.

Updates are preflighted before managed files change. `ai/install/managed-state.json` records hashes from a successful install, while `ai/install/legacy-baselines.json` recognizes official supported **1.2.0**, **1.3.0**, and **2.0.0** files. The `2.0.0` baseline is generated from tag `v2.0.0` / commit `d5aa3641b51ef62439109d719cdf4c8198776b54` via `ai/install/generate-legacy-baseline.mjs` (historical installer inventory, not consumer hashes). These hashes are ownership evidence, not a second version authority; `profile.coreVersion` remains authoritative. A differing file that does not match ownership evidence is preserved and reported as a conflict.

### Ownership digest (CRLF-safe)

Ownership comparison uses a dual match against receipt or baseline hashes:

1. Exact raw SHA-256 of the on-disk bytes, or
2. SHA-256 of the **ownership-normalized** bytes.

Normalization is byte-level and narrow:

- If any NUL (`0x00`) byte is present, do not transform; only exact SHA-256 counts.
- Otherwise replace every CRLF pair (`0x0D 0x0A`) with LF (`0x0A`).
- Do not convert lone CR, trim whitespace, alter tabs/spaces/BOM, or decode/re-encode content.

Formatting-only drift (Prettier, quote style, indentation, trailing commas, and other non-EOL edits) is **not** ownership and remains a conflict. `textEquivalent(current, incoming)` is destination-equivalence after EOL normalize only; it is not proof that the file matches a previous kit version.

The apply phase writes a recovery journal and backups. A caught apply failure triggers a rollback attempt. The next run attempts interrupted recovery before planning another migration. Version and capability activation occur last. `ai/install/conflict-report.json` is the migration report and includes previous/new versions, files added/updated/preserved, conflicts, status, rollback information, and required manual actions.

The portable unit is this `ai/` tree plus the thin platform adapters. There is no runtime dependency beyond Node.js, which is already required to run `ai/validate.mjs`.

`ai/install/bootstrap.mjs` copies the portable paths and writes `ai/project/profile.json` only when that file is absent. The kit release version is `package.json` `version`. That value is written to `ai/CORE_VERSION` in the consumer (copied with the kit) and to a new profile's `coreVersion`. The new profile is otherwise `unknown` values, except `branch.base`: that field is the target of `refs/remotes/origin/HEAD` when that symbolic ref exists and is a valid branch name. If the ref is missing or unusable, `branch.base` stays `unknown`. The installer does not use the current checkout, does not fall back to `main`, and does not copy `ai/project/profile.json` or `ai/project/profile.md` from the source repository. Re-running install without `--update` leaves an existing profile unchanged, except when `branch.base` is exactly `unknown` and the target now has a valid `origin/HEAD`; only that field is then updated.

`--update` replaces a managed file only when its bytes match the successful-install receipt or a supported official legacy baseline under the ownership digest rules above. It preserves modified canonical instructions, Cursor adapters, Codex adapters, project profiles, application source, `.agentic/tasks/**`, and the consumer `package.json`. `AGENTS.md` is region-aware: the managed region may refresh when it is still an owned kit copy (including EOL-only variants); the project region is preserved byte-for-byte, including mixed CRLF/LF inside that region. A full-file hash alone never authorizes rewriting a marked mixed managed/project file. An edited managed region still conflicts and blocks the run. It never deletes extra target files. `profile.coreVersion` and workflow capabilities change only at the end of a conflict-free apply; no receipt is minted on conflict or failure. Retrying a successful update is idempotent.

See `ai/install/QUICKSTART.md` for the command sequence.

## What is copied

- Canonical core, agents, adapters, technology profiles, templates, discovery, install, validator, and schema
- `rules/ticket-branch.md` and `.codex/` when those files differ from the destination and are still kit-owned
- `AGENTS.md` when it is missing, when an owned managed region is refreshed (including receipt-less official **2.0.0** marked files whose managed-region digest still matches), or when an official **1.2.0 / 1.3.0** unmarked file is migrated. Official **2.0.0** `AGENTS.md` is already marked. The project region is kept byte for byte. A conflicting `AGENTS.md` is not overwritten
- Cursor rules and agents are written from `ai/templates/cursor/` into the target `.cursor/` directory. The installer does not read or copy a source `.cursor/` directory or `.cursorrules`.
- Angular Cursor rules are written only when the matching target profile is active: `angular-typescript` → `.cursor/rules/angular-typescript.mdc`, `angular-html` → `ui-html.mdc`, `angular-scss` → `ui-scss.mdc`
- Not copied: the source project profile, its base branch, its project name, the discovery report, and any machine-local Cursor files

## What a human still does

- Run discovery, then `node ai/discovery/generate-profile.mjs --root .` to fill verified fields
- Review and edit the generated `ai/project/profile.json` and `ai/project/profile.md`
- Choose `activeProfiles` only when evidence confirms a technology profile
- Approve commits and pushes
- Resolve conflicts listed in the install conflict report

## Adding a profile or adapter

- Add `ai/profiles/<id>.md` and one row in `ai/profiles/README.md`. Activate it only in the project profile.
- Add `ai/adapters/<tool>.md` that points at `ai/core/lifecycle.md` and `ai/rules/git-and-delivery.md`, states that the tool cannot hard-lock commit approval, and does not define a second final-status gate.

A fresh target has no profile, so Angular Cursor rules are not written. `branch.base` is set from the target `origin/HEAD` when that ref exists; otherwise it stays `unknown`. A TypeScript file in the target does not activate those rules. Set the exact Angular ids in `activeProfiles` and run the installer again to write only the matching rules from `ai/templates/cursor/`. Cursor applies a written rule by its glob. This installer does not claim a lock beyond which files it writes. Writing the Angular rules by hand still activates them.

If preflight finds an error or any conflict, no planned file is applied. If apply throws, inspect the rollback result before using the installation. Exit code 4 means preflight, apply, rollback, or recovery failed. Exit code 3 means at least one file was preserved as a conflict. An `AGENTS.md` conflict means the managed region is no longer an owned kit copy, the region markers are malformed, or an unmarked file fails eligibility (missing the three phrases, over the shared 6000-character policy length, or contains NUL). Project-only text is not a conflict. Missing mandatory phrases in a marked managed region fail `node ai/validate.mjs`; they are not a separate installer conflict while that managed region remains owned. `ai/install/managed-state.json` records the full-file hash that was left on disk and, only when the on-disk `AGENTS.md` is parseable as regions-v1, `agentsMd.managedHash` and `agentsMd.projectHash`. A preserved unmarked file omits `agentsMd` until a later update writes marked regions. A later update conflicts on managed-hash drift and does not conflict on project-hash drift alone.

## Validation

`node ai/validate.mjs` checks this repository's policy text, profile, and adapters. For `AGENTS.md` it requires the mandatory phrases in the managed region when markers are present, and it applies the same CRLF/LF-normalized 6000-character policy length the installer uses. It validates the repository that contains the script, not the current working directory. Pass `--root /path/to/repo` to select a different tree.

`node ai/validate.mjs --self-test` also runs policy regressions and isolated fixtures for other repository shapes. Those fixtures live in a temporary directory and are deleted at the end.

## Interrupted updates

Ordinary updates leave obsolete files in place. Rollback preflights the journal and destinations before changing files. With valid backups, it skips original states and restores only files matching planned installer contents. It can remove a transaction-created file that still matches those contents. A legacy journal without planned hashes permits automatic recovery only if all paths already match their original states.

A missing required backup or ambiguous destination, including a subsequent edit to the project region of `AGENTS.md`, stops recovery and retains the journal and available backups. Recovery operates file by file, so an I/O failure during restoration can leave partial results. Avoid concurrent edits.

For `recovery-failed`, pause use of the workflow. Inspect `errors`, `manualActions`, `recoveryPath` and `backupPath` in `ai/install/conflict-report.json`. Copy local edits, the journal and remaining backups to durable storage first. Backups live in the system temporary directory. Compare affected paths with the saved originals, recover missing backups from trusted copies and reconcile the original states before retrying. If originals cannot be verified, keep the evidence and seek maintainer help. After a successful retry, reapply saved project changes selectively.
