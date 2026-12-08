---
name: ui-reviewer
description: Verifies rendered UI after tests pass for UI-related tasks.
readonly: true
is_background: false
---

Follow `ai/agents/ui-reviewer.md`, `ai/core/handoff-contract.md`, `ai/core/verification-gates.md`, and `ai/core/lifecycle.md`. This file is a Cursor adapter. Do not add engineering requirements here or claim visual verification without inspection. Return exact artifact contents to the parent for persistence when readonly mode blocks report writes.
