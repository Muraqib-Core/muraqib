![Security Score](https://img.shields.io/badge/security%20score-100%2F100%20(A)-brightgreen)

# Muraqib Security Scorecard

**Overall score: 100/100 (grade A)**

> ✅ No scored findings.

## Severity breakdown

| Severity | Findings | Penalty |
| --- | ---: | ---: |
| Critical | 0 | 0 |
| High | 0 | 0 |
| Medium | 0 | 0 |
| Low | 0 | 0 |

## Domain breakdown

| Domain | Score | Grade | Critical / High / Medium / Low |
| --- | ---: | :---: | :---: |
| Security | 100/100 | A | 0 / 0 / 0 / 0 |
| Dependencies | 100/100 | A | 0 / 0 / 0 / 0 |
| Code Quality | 100/100 | A | 0 / 0 / 0 / 0 |

## Method

Starting from 100, each finding subtracts 25 (critical), 10 (high), 4 (medium), 1 (low); the score never goes below 0. Any critical finding in production code caps the score at 59. Findings in test context (tests, `e2e/`, seed data, fixtures, examples, docs) can lower the score to 80 at most and never trigger that cap. Informational findings are not scored. Guard severities map to score severities as `error` → High, `warning` → Medium, `info` → Info; `critical` stays Critical, and the scan layer's own levels (critical, high, medium, low, info) are used as reported.

Modules evaluated: `memory-guard`, `security-guard`. Modules that were not run do not affect the score.
