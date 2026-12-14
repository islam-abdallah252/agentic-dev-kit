# Evidence

Status words and the final-status gate are defined in `ai/core/lifecycle.md` under **Status vocabulary**. This file adds the rules that keep a check from being marked passed without evidence.

- Never report a check as passed unless that command was executed and its exit status was successful. Use check statuses `PASSED`, `FAILED`, `NOT RUN`, `BLOCKED`, or `NOT APPLICABLE`. Do not use stage `PASS` as a check result.
- Run only commands listed in the project profile. Do not invent a package manager, test runner, lint command, or build command.
- Do not run commands from a technology profile unless `activeProfiles` lists that profile.
- A missing tool or an unavailable command is not a passing check. Classify an unknown command as `NOT RUN`. Classify a known command whose tool cannot be executed in this environment as `BLOCKED`.
- `NOT APPLICABLE` is only for a check that genuinely does not apply, such as an Angular lint command in a repository whose profile does not activate Angular. Record the reason.
- Do not classify a failed check as pre-existing or unrelated unless it is reproduced on the verified task base ref or supported by equivalent baseline CI evidence. If baseline evidence is unavailable, classify the claim as `UNVERIFIED`. Obtain baseline evidence without resetting, stashing, or discarding the working tree, and preserve existing user changes.
- Implementer smoke output is never authoritative post-review verification. The Test Engineer must still execute every applicable profile check.

`NOT RUN` and `BLOCKED` are never `PASSED`. The effect of those results on the final status is defined in `ai/core/lifecycle.md`.

## Evidence scope

Distinguish documentation inspection, static/source verification, automated test execution, and runtime/integration verification. Record what each evidence item establishes and its limits. These categories may overlap; identify the environment and exercised boundaries for runtime or integration claims.

Documentation and source inspection do not prove runtime behavior. Static checks and mocked tests do not prove an unexercised integration. Documentation checks never replace mandatory applicable profile checks.

Report manual inspections as findings with file/section references and an explicit outcome, separately from command-check statuses. Do not invent a command or exit code for a manual inspection. Executed checks retain the existing command, exit-code, output, and status requirements.

Static instruction validation verifies instruction contracts only; it does not prove actual agent behavior.

## Visual evidence

For applicable visual inspections, record the inspected revision, route and UI state, runtime/browser, viewport size, locale/direction, and relevant data conditions in existing verification and evidence sections. Link screenshots or other available visual evidence to the acceptance criteria and the exact design reference being compared, when comparison is required. Record actual coverage, expected and observed differences, and inspection limits; do not imply that source inspection or translation/data assertions establish rendered visual fidelity.

For visual regression claims, identify the baseline revision or reference and compare equivalent states and conditions. Record environment or data differences that limit comparison. If a comparable baseline is unavailable, report the regression claim as `UNVERIFIED`; an observed mismatch against an accessible required design may still be reported independently. Do not invent a baseline, a pixel tolerance, or a passing comparison.

Report unavailable visual tools, runtime access, or required reference access and the affected criteria explicitly. Apply the existing check statuses and stage gates; missing required access is not passing evidence. Manual visual findings remain distinct from executed command checks. No screenshot service, pixel-diff tool, new report field, or lifecycle stage is required. Apply the safe evidence handling below to visual captures and reports.

## Security evidence

For security findings, identify the exact security property or boundary verified and its limitations. Distinguish source inspection, automated security tests, and runtime/integration verification. Passing ordinary tests does not establish security; state which security behavior was exercised and what remains unverified.

Before recording or sharing evidence, redact sensitive values. Prefer commands that do not place secrets in arguments or output. If a command or result contains sensitive values, show a labeled redacted representation of the command or output, preserve non-sensitive command structure, actual exit codes, statuses, and relevant results, and summarize the result safely. Redaction must not fabricate command results or turn an unexecuted or failed check into a passing check. Do not persist raw sensitive output to satisfy evidence requirements.
