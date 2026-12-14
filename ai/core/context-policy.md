# Context optimization

Applies only when `ai/project/profile.json` enables `context-optimization-v1`.

## Purpose

`ai/core/context-policy.json` and `ai/lib/context-assembler.mjs` calculate a deterministic, stage-specific **context package**: required and optional references, inclusion/exclusion reasons, acceptance-criteria IDs, budget status, and compact working summaries.

They do **not** control the host runtime's actual prompt assembly unless the parent adapter integration enforces that packing.

## Activation

`context-optimization-v1` is opt-in. Merely possessing these files does not activate it. It requires `handoff-v1`, `verification-gates-v1`, `agent-registry-v1`, and `handoff-integrity-v1`. Profiles without the capability keep existing handoff and task-state behavior. Installation and update copy the files but do **not** auto-enable the capability.

## Authority

| Path | Role |
| --- | --- |
| `ai/core/context-policy.json` | Versioned per-agent context assembly policy |
| `ai/lib/context-assembler.mjs` | Deterministic package calculator |
| `ai/templates/context-manifest.json` | Existing descriptive stage intent (handoff-integrity) |
| `ai/lib/handoff-integrity.mjs` | Artifact identity, structured handoffs, manifests |
| `ai/core/agent-registry.json` | Role identities and artifact contracts |

Do not introduce a second competing context-management system. Extend these contracts.

## Distinctions

1. **Context package** — ADK calculation of references, summaries, and reasons for a stage.
2. **Host prompt** — what the parent runtime actually sends.
3. **Runtime token usage** — host-reported metrics when available.

Never invent Token Usage. Distinguish estimated size from actual token counts. Do not claim ADK enforced prompt packing unless the adapter integration does so. Cursor and Codex do not share identical context APIs.

## Evidence-preserving minimization

- Full evidence remains in original artifacts.
- Packages may contain concise summaries and references.
- Summaries are working aids, not authoritative evidence.
- Final Verification must still access original evidence.
- Code Reviewer must have the actual diff reference and relevant source paths.
- Test Engineer must have exact command, output, and exit-code evidence refs.
- UI Reviewer must have rendered evidence refs and applicable acceptance criteria.
- Implementer must receive enough source context refs to implement safely.
- No critical requirement may be removed merely to save tokens.
- Never replace a required artifact with an unverified summary.

## Acceptance criteria

Pass stable AC IDs (`AC-...`) and keep full descriptions in the canonical requirements artifact referenced by the policy. Detect missing or unknown IDs. Preserve legacy inline AC descriptions without silently rewriting historical Markdown reports.

## Budget and overflow

Preferred budgets apply only when measurable token data is provided. Mandatory context is never truncated. Optional context is omitted by deterministic priority. If mandatory context cannot fit, return `BLOCKED` and require explicit parent intervention. Record omitted optional context and reasons. Do not invent monetary budgets without reliable runtime cost telemetry.

## Working summary

A compact task working summary may include task identity, goal, current stage, workflow status, relevant decisions, open blockers, latest valid artifact refs, current revision, and next permitted action. It must be reproducible from authoritative artifacts. Stale summaries must be detected and regenerated. They must not duplicate full reports or replace immutable evidence.

## Runtime limitations

`NOT VERIFIED — CODEX RUNTIME UNAVAILABLE`: live Codex or Cursor prompt packing, real token savings, and cross-host context API parity have not been qualified in this repository. Fixture token measurements in tests are labeled test fixtures, not real runtime telemetry.
