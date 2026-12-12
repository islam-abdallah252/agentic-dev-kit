# Verification gates

This contract applies when `verification-gates-v1` is enabled together with `handoff-v1` in the project profile.

## Statuses

- `PASS` — all required criteria are satisfied and supported by actual evidence.
- `FAIL` — verification found a task defect that requires correction.
- `BLOCKED` — verification cannot proceed because required input, access, information, or a dependency is unavailable.

The next stage must not start after `FAIL` or `BLOCKED`. An assertion without evidence is not a pass.

## Gates

| Stage | Entry gate | Required output and exit gate |
| --- | --- | --- |
| Task Investigator | Story or pasted task is usable | Investigation report, minimal plan, affected areas and risks; investigation verification `PASS` |
| Implementer | Investigation artifact exists and passed | Implementation report, changed files, diff, and any optional smoke-check evidence; implementation verification `PASS`. Smoke checks never replace Test Engineer verification. |
| Code Reviewer | Implementation artifact exists and passed | Independent findings and acceptance-criteria assessment; review verification `PASS` |
| Test Engineer | Code review artifact says `PASS` | Sole owner of authoritative post-review verification: exact profile commands, exit codes and results; test verification `PASS` |
| UI Reviewer | Task is classified as UI-related and test verification passed | Rendered UI evidence and, when comparison is required, evidence tied to the accessible design references regardless of format; UI verification `PASS` |
| Final verification | Every required prior gate passed | Delivery report with traceable artifacts and no open task blockers/defects |

The UI Reviewer is skipped only when the investigation report records that the task has no frontend or UI effect. A skipped conditional stage is `NOT APPLICABLE`, not `PASS`.

## Rework

- Code Reviewer `FAIL` → Implementer fixes only confirmed findings → a new implementation report revision → Code Reviewer re-verifies.
- Test Engineer `FAIL` → Implementer fixes → Code Reviewer reviews affected production changes → Test Engineer reruns affected checks.
- UI Reviewer `FAIL` → Implementer fixes → Code Reviewer and Test Engineer rerun affected verification → UI Reviewer re-verifies.
- `BLOCKED` stops until the missing input or dependency is supplied.

Keep every prior report and finding. Do not restart unaffected stages and do not overwrite evidence.
