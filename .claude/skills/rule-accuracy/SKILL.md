---
name: rule-accuracy
description: Use when adding or changing a detection rule or guard, or when checking Muraqib for false positives and missed problems.
---

# Rule accuracy

A false `critical` costs more trust than a missed `info`.

1. `npm run precision` must hold. Read `validation/README.md` for what the figure does not prove.
2. For each rule in scope write the smallest bad input (must report) and the closest good
   input (must stay silent): comments, strings, tests and fixtures, examples, generated files.
3. Run the built CLI on `examples/demo-app` and on at least two fixtures outside this
   repository's habits: a plain JavaScript project and a monorepo.
4. Each recommendation must be correct if followed literally: apply it and compile.
5. Exit code, score, text, JSON and SARIF must agree on the same findings.
6. New limits go into `docs/limitations.md`.
