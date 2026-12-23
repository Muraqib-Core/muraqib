![Security Score](https://img.shields.io/badge/security%20score-11%2F100%20(F)-red)

# Muraqib Security Scorecard

**Overall score: 11/100 (grade F)**

## Severity breakdown

| Severity | Findings | Penalty |
| --- | ---: | ---: |
| Critical | 1 | -25 |
| High | 4 | -40 |
| Medium | 6 | -24 |
| Low | 0 | 0 |

_3 informational finding(s) are not scored._

## Domain breakdown

| Domain | Score | Grade | Critical / High / Medium / Low |
| --- | ---: | :---: | :---: |
| Security | 59/100 | F | 1 / 1 / 1 / 0 |
| Dependencies | 76/100 | C | 0 / 2 / 1 / 0 |
| Code Quality | 74/100 | C | 0 / 1 / 4 / 0 |

## Blocking findings

- **Critical** · Hardcoded secret (`src/server.ts:4`) · `secret-guard`
- **High** · Compatibility Issue · `compatibility-guard`
- **High** · Async Pattern Issue (`src/users.ts:4`) · `async-guard`
- **High** · Circular dependency (`src/helper.ts`) · `dependency-guard`
- **High** · SQL built by string concatenation (`src/server.ts:9`) · `security-patterns-guard`

## Method

Starting from 100, each finding subtracts 25 (critical), 10 (high), 4 (medium), 1 (low); the score never goes below 0. Any critical finding in production code caps the score at 59. Findings in test context (tests, `e2e/`, seed data, fixtures, examples, docs) can lower the score to 80 at most and never trigger that cap. Informational findings are not scored. Guard severities map to score severities as `error` → High, `warning` → Medium, `info` → Info; `critical` stays Critical, and the scan layer's own levels (critical, high, medium, low, info) are used as reported.

Modules evaluated: `memory-guard`, `compatibility-guard`, `async-guard`, `config-guard`, `dependency-guard`, `docker-guard`, `image-guard`, `dead-code-guard`, `secret-guard`, `env-docs-guard`, `react-guard`, `security-patterns-guard`. Modules that were not run do not affect the score.

