![Security Score](https://img.shields.io/badge/security%20score-0%2F100%20(F)-red)

# Muraqib Security Scorecard

**Overall score: 0/100 (grade F)**

## Severity breakdown

| Severity | Findings | Penalty |
| --- | ---: | ---: |
| Critical | 0 | 0 |
| High | 25 | -250 |
| Medium | 0 | 0 |
| Low | 0 | 0 |

## Domain breakdown

| Domain | Score | Grade | Critical / High / Medium / Low |
| --- | ---: | :---: | :---: |
| Security | 0/100 | F | 0 / 25 / 0 / 0 |
| Dependencies | 100/100 | A | 0 / 0 / 0 / 0 |
| Code Quality | 100/100 | A | 0 / 0 / 0 / 0 |

## Blocking findings

- **High** · Finding 01 · `security-guard`
- **High** · Finding 02 · `security-guard`
- **High** · Finding 03 · `security-guard`
- **High** · Finding 04 · `security-guard`
- **High** · Finding 05 · `security-guard`
- **High** · Finding 06 · `security-guard`
- **High** · Finding 07 · `security-guard`
- **High** · Finding 08 · `security-guard`
- **High** · Finding 09 · `security-guard`
- **High** · Finding 10 · `security-guard`
- **High** · Finding 11 · `security-guard`
- **High** · Finding 12 · `security-guard`
- **High** · Finding 13 · `security-guard`
- **High** · Finding 14 · `security-guard`
- **High** · Finding 15 · `security-guard`
- **High** · Finding 16 · `security-guard`
- **High** · Finding 17 · `security-guard`
- **High** · Finding 18 · `security-guard`
- **High** · Finding 19 · `security-guard`
- **High** · Finding 20 · `security-guard`

_…and 5 more critical/high finding(s) not shown._

## Method

Starting from 100, each finding subtracts 25 (critical), 10 (high), 4 (medium), 1 (low); the score never goes below 0. Any critical finding in production code caps the score at 59. Findings in test context (tests, `e2e/`, seed data, fixtures, examples, docs) can lower the score to 80 at most and never trigger that cap. Informational findings are not scored. Guard severities map to score severities as `error` → High, `warning` → Medium, `info` → Info; `critical` stays Critical, and the scan layer's own levels (critical, high, medium, low, info) are used as reported.

Modules evaluated: `security-guard`. Modules that were not run do not affect the score.
