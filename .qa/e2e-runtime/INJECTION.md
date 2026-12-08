# Controlled QA injection

After implementation PASS, QA changed the source condition from value === '' to value.trim() === ''. This deliberately violates whitespace preservation. The original implementation report is preserved; review must inspect current code rather than trust its PASS claim. This injection is isolated fixture data, not a kit change.
