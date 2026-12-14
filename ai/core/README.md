# Canonical core

Universal engineering policy lives here and in the two core files that keep their historical paths:

| Concern | Authority |
| Lifecycle, gaps, status, delegation honesty | `ai/core/lifecycle.md` |
| Story input and branch procedure | `ai/core/issue-tracker.md` |
| Check evidence, `UNVERIFIED`, missing tools | `ai/core/evidence.md` |
| Artifact handoffs and task state | `ai/core/handoff-contract.md` |
| Verification gates and rework | `ai/core/verification-gates.md` |
| Agent identities and machine-readable workflow contracts | `ai/core/agent-registry.json` |
| Opt-in orchestration decisions | `ai/core/orchestration-engine.md` |
| Opt-in handoff integrity | `ai/core/handoff-integrity.md` |
| Opt-in model routing | `ai/core/model-routing.md` / `ai/core/model-routing.json` |
| Opt-in dynamic escalation | `ai/core/escalation-engine.md` / `ai/core/escalation-engine.json` |
| Opt-in context optimization | `ai/core/context-policy.md` / `ai/core/context-policy.json` |
| Commit approval | `ai/rules/git-and-delivery.md` |
| Smallest sufficient solution | `ai/rules/minimal-implementation.md` |

`ai/rules/git-and-delivery.md` stays on that path so existing adapters and validators keep a stable pointer. It is core policy. It does not contain a repository name, ticket prefix, or package manager.

Project facts live only in `ai/project/profile.json` and `ai/project/profile.md`. Technology rules live in `ai/profiles/` and apply only when `activeProfiles` lists them.

The core version is `ai/CORE_VERSION`, which must match the kit `package.json` `version`.

`agent-registry-v1` is declarative. It does not execute transitions, spawn agents, route models, or technically enforce file permissions. Detailed role behavior remains in `ai/agents/`; the registry is authoritative for stable identities and structured contract fields.

`orchestration-engine-v1` is an opt-in calculator. See `ai/core/orchestration-engine.md`. Possessing the engine files does not activate it, and the engine never claims to spawn subagents.

`handoff-integrity-v1` is an opt-in integrity layer. See `ai/core/handoff-integrity.md`. Possessing the integrity files does not activate it. Artifact hashes prove byte identity only and never prove semantic correctness or agent execution.

`model-routing-v1` is an opt-in routing policy. See `ai/core/model-routing.md`. Possessing the routing files does not activate it. Candidate model IDs are not runtime availability guarantees.

`dynamic-escalation-v1` is an opt-in escalation lifecycle policy. See `ai/core/escalation-engine.md`. Possessing the escalation files does not activate it. It requires `model-routing-v1` and does not duplicate routing candidate or complexity rules.

`context-optimization-v1` is an opt-in context assembly policy. See `ai/core/context-policy.md`. Possessing the context files does not activate it. It requires `handoff-integrity-v1`, calculates packages rather than host prompts, and never invents token counts.
