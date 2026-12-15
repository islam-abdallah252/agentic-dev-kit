# Project profile schema

`ai/project/profile.json` is the machine-readable project configuration. `ai/project/profile.md` is the human explanation and must match it. The schema file is portable. A filled profile is not.

Recommended capability levels and copy-ready activation examples: `ai/install/consumer-enablement.md`.

## Required

| Field | Meaning |
| `coreVersion` | Installed kit version. Must match `ai/CORE_VERSION`. The kit release version lives in the kit `package.json`; `ai/CORE_VERSION` is the copy installed into a consumer. `--update` sets this field only after a conflict-free successful update. |
| `workflowCapabilities` | Installed workflow capabilities. Missing means legacy behavior; `handoff-v1` enables artifact handoffs; adding `verification-gates-v1` enables the complete gated workflow; `agent-registry-v1` enables the declarative contracts in `ai/core/agent-registry.json`; `orchestration-engine-v1` is an explicit opt-in for the deterministic transition calculator and requires the three capabilities above; `handoff-integrity-v1` is an explicit opt-in for artifact hashing, structured handoffs, provenance, and independent final verification and also requires those three capabilities; `model-routing-v1` is an explicit opt-in for parent-controlled model and reasoning-effort selection and also requires those three capabilities; `dynamic-escalation-v1` is an explicit opt-in for escalation lifecycle and retry control and requires those three capabilities plus `model-routing-v1`; `context-optimization-v1` is an explicit opt-in for context package assembly and requires those three capabilities plus `handoff-integrity-v1`. The installer writes default capabilities only after a successful install or update and does not auto-enable `orchestration-engine-v1`, `handoff-integrity-v1`, `model-routing-v1`, `dynamic-escalation-v1`, or `context-optimization-v1`. |
| `project.name` | Repository or package name, or `unknown`. |
| `project.type` | Short kind such as `frontend-web` or `library`, or `unknown`. |
| `packageManager` | `npm`, `pnpm`, `yarn`, `poetry`, `pip`, `go`, `cargo`, `bundler`, `none`, or `unknown`. |
| `tickets.provider` | `jira`, another provider name, `none`, or `unknown`. |
| `tickets.required` | `true`, `false`, or `unknown`. |
| `commits.convention` | Convention name, or `unknown`. |
| `commits.ticketRequired` | `true`, `false`, or `unknown`. |
| `commits.headerPattern` | Regular expression string, or empty when the convention is `unknown`. |
| `branch.base` | The only base-branch setting. A verified branch name, `none` when branching is not used, or `unknown`. |
| `activeProfiles` | Array of profile ids from `ai/profiles/`. Empty when none apply. |

Use the string `unknown` for a required fact that has not been verified. Do not guess.

## Optional

`languages`, `frameworks`, `commands`, `branch.bug`, `branch.feature`, `branch.ticketlessBug`, `branch.ticketlessFeature`, `branch.ticketlessRefactor`, `branch.ticketlessDocs`, `branch.updateBaseFromRemote`, `branch.conflict`, `tickets.idPattern`, `tickets.includeWhenPresent`, `commits.types`, `commits.header`, `commits.ticketlessHeader`, `commits.ticketlessHeaderPattern`, `hooks`, `ci`, and technology-specific objects such as `angular`.

Omit an optional field, or set it to `unknown`, when there is no evidence.

## Rules

- `tickets.provider` `none` means the repository does not use a tracker. Do not require a ticket.
- `tickets.required` `true` means a tracker-linked task must use a real ticket id. It does not block a complete pasted story that has no ticket. Never invent a ticket id.
- `branch.base` is the only base-branch field. Do not add a second field for the same decision. `unknown` means unresolved. The core never substitutes `dev`, `develop`, `main`, or `master`. A configured name still has to be checked against Git before use. When the installer creates a missing profile, it may write the target of `refs/remotes/origin/HEAD`; if that ref is missing, the value stays `unknown`. Re-install may replace `unknown` with a valid `origin/HEAD` target and must not replace any other `branch.base` value. Discovery must not replace an explicit value.
- `branch.ticketlessFeature` and `branch.ticketlessBug` are the names to use when the story has no ticket. If they are missing, the core fallback is `feat/<project-name>/<short-description>` or `fix/<project-name>/<short-description>`, using separate path segments. `<project-name>` comes from `project.name`. If that name is unknown, stop. Do not invent `task` or another placeholder. Do not use `feat/<short-description>` or `feat/<project-name>-<short-description>` as that fallback.
- `branch.ticketlessRefactor` and `branch.ticketlessDocs` are optional templates for refactor and docs stories that have no ticket. `ai/lib/task-input.mjs` reads them. Omit a template when that branch shape is not verified.
- An explicit profile template takes precedence over the core fallback. A verified ticket-based template stays in force when a real ticket id is present.
- `commits.ticketlessHeader` and `commits.ticketlessHeaderPattern` are the commit header to use when the story has no ticket. A missing ticket must not skip grouping, bodies, approval, or separate push authorization.
- Commands in `commands` are the only test, lint, and build commands agents may run.
- `activeProfiles` is an explicit list. Discovery may recommend a profile. It must not add one by itself.
- `agent-registry-v1` changes no orchestration behavior by itself. Profiles that omit it remain valid and do not require the registry. Registry permission declarations remain instructional and host-dependent.
- `orchestration-engine-v1` calculates permitted transitions only when present. Profiles that omit it remain valid. Do not silently migrate Markdown-only task state into `ai/templates/task-state.json`.
- `handoff-integrity-v1` verifies artifact byte identity and structured handoffs only when present. Profiles that omit it remain valid. Do not silently migrate Markdown reports into structured handoff JSON.
- `model-routing-v1` selects models and efforts only when present. Profiles that omit it keep host runtime model inheritance and do not require candidate GPT-6 availability.
- `dynamic-escalation-v1` decides escalation, retry, rework, and blocked outcomes only when present. Profiles that omit it keep existing routing behavior. It does not silently migrate task state and does not auto-enable with `model-routing-v1`.
- `context-optimization-v1` calculates stage context packages only when present. Profiles that omit it keep existing handoff and task-state behavior. It does not silently migrate Markdown task artifacts, invent token counts, or control host prompt assembly by itself.
- A conflict between this file and repository evidence is reported, not silently repaired.
