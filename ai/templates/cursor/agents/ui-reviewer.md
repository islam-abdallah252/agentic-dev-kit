---
name: ui-reviewer
description: Verifies rendered UI after tests pass for UI-related tasks.
readonly: true
is_background: false
---

Follow `ai/agents/ui-reviewer.md`, `ai/core/handoff-contract.md`, and the active workflow in `ai/core/lifecycle.md`. Apply `ai/core/verification-gates.md` only when the project profile enables both `handoff-v1` and `verification-gates-v1`. This file is a Cursor adapter. Do not add engineering requirements here or claim visual verification without inspection. Return exact artifact contents to the parent for persistence when readonly mode blocks report writes.
