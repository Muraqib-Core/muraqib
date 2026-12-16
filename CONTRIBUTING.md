# Contributing to Muraqib Core

Thank you for your interest in contributing to Muraqib Core! This document provides guidelines and instructions for contributing.

## Code of Conduct

The full text is in [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). In short:

- Be respectful and inclusive
- Focus on the code, not the person
- Help others learn and grow
- Report abusive behavior to maintainers

## Getting Started

### Prerequisites

<!-- AUTO:requirements:start -->
- Node.js 20.12.0+ (see `engines.node` in `package.json`)
- npm 9.0.0+
- TypeScript 6.x for development (the published package ships compiled JavaScript and `.d.ts` files)
<!-- AUTO:requirements:end -->

### Setup Development Environment

```bash
# Clone the repository
git clone https://github.com/Muraqib-Core/muraqib.git
cd muraqib

# Install dependencies
npm install

# Build the project
npm run build

# Run tests
npm test
```

## Development Workflow

### 1. Create a Feature Branch

```bash
git checkout -b feat/your-feature-name
# or
git checkout -b fix/your-bug-fix
```

Use descriptive names:
- `feat/memory-leak-detection`
- `fix/docker-image-validation`
- `docs/api-reference`

### 2. Make Your Changes

**Code Style:**
- Follow TypeScript strict mode
- Use meaningful variable names
- Keep functions small and focused
- Add comments only for "why", not "what"

**File Organization:**
```
src/
├── core/          # Guards (extend BaseGuard) and shared audit types
├── cli/           # CLI interface
├── rules/         # Specific rule validators
├── ai/            # AI integration
└── utils/         # Shared utilities
```

### 3. Write Tests

All new features must include tests:

```typescript
import { describe, it, expect, beforeEach, afterEach } from "vitest";

describe("Feature Name", () => {
  let setup: unknown;

  beforeEach(() => {
    // Setup before each test
  });

  afterEach(() => {
    // Cleanup after each test
  });

  it("should do something specific", () => {
    // Arrange
    const input = "test";
    
    // Act
    const result = performAction(input);
    
    // Assert
    expect(result).toBe("expected");
  });
});
```

**Test Coverage:**
- Target: 85%+ coverage
- All public APIs must have tests
- Include both happy path and error cases

### 4. Run Quality Checks

```bash
# Type checking
npm run type-check

# Build
npm run build

# Tests
npm test

# Linting
npm run lint

# Docs freshness (see Pull Request Process)
npm run docs:check
```

### 5. Commit Your Changes

**Commit Message Format:**
```
type(scope): subject

body (optional)

footer (optional)
```

**Types:**
- `feat:` New feature
- `fix:` Bug fix
- `docs:` Documentation
- `test:` Test additions/changes
- `refactor:` Code refactoring
- `perf:` Performance improvements
- `chore:` Build, dependencies, etc.

**Examples:**
```
feat(docker-guard): add health check validation

fix(security-guard): improve SQL injection detection

docs(api): add CLI examples

test(compatibility): add EOL version tests
```

### 6. Push and Create Pull Request

```bash
git push origin feat/your-feature-name
```

**PR Title:** Clear and descriptive
**PR Description:** Include:
- What problem does this solve?
- How does it work?
- Any breaking changes?
- Testing instructions

The [pull request template](.github/PULL_REQUEST_TEMPLATE.md) asks for **Problem**, **Solution** and **Testing**. Example:
```markdown
## Problem
Docker configuration risks (unpinned base images, root user) were not detected.

## Solution
`src/core/docker-guard.ts` flags unpinned base images, root user execution and hardcoded secrets, and is wired into the audit pipeline.

## Testing
Ran `npm run lint`, `npm run docs:check` and `npm test -- docker-guard.spec.ts`; all pass.
```

## Adding a New Audit Module

### 1. Create the Module

```typescript
// src/core/new-feature-guard.ts
import { BaseGuard } from "./base-guard.js";
import type { AuditResult } from "./types.js";

export class NewFeatureGuard extends BaseGuard {
  async execute(): Promise<AuditResult> {
    // Implementation here: collect issues with this.createIssue(...)
    return this.ok("No issues found");
  }
}
```

### 2. Add Tests

```typescript
// tests/unit/core/new-feature-guard.spec.ts
describe("New Feature Guard", () => {
  it("should detect issues", async () => {
    const result = await new NewFeatureGuard().run();
    expect(result.status).not.toBe("ok");
  });
});
```

### 3. Export from Main

```typescript
// src/index.ts
export { NewFeatureGuard } from "./core/new-feature-guard.js";
```

### 4. Update Documentation

- Add to API.md
- Update README.md
- Add JSDoc comments

### 5. Create PR

Submit PR with:
- Implementation
- Tests (85%+ coverage)
- Documentation
- Working examples

## Pull Request Process

1. **Review:** Maintainers review your PR
2. **Feedback:** Address any requested changes
3. **Approval:** PR is approved by at least one maintainer
4. **Tests:** All CI checks must pass
5. **Docs:** Run `npm run docs:generate` and commit the result when you change a guard, CLI flag, public export, script, workflow or `package.json`. Never edit `docs/REFERENCE.md` or `<!-- AUTO:... -->` blocks by hand.
6. **Merge:** A maintainer merges with a regular merge commit

## Testing Guidelines

### Unit Tests
```typescript
it("should handle valid input", () => {
  const result = performAudit("valid");
  expect(result.isClean).toBe(true);
});

it("should detect issues", () => {
  const result = performAudit("invalid");
  expect(result.issues.length).toBeGreaterThan(0);
});
```

### Edge Cases
- Empty input
- Large input
- Malformed data
- Missing dependencies

### Error Scenarios
- File not found
- Permission denied
- Invalid JSON
- Network timeout

## Documentation Standards

### Code Comments
```typescript
// Only document WHY, not WHAT
// ✓ Good: Use WeakMap to prevent memory leaks in cache
const cache = new WeakMap();

// ✗ Avoid: Create a new WeakMap
```

### JSDoc
```typescript
/**
 * Performs security audit on the given path
 * @param targetPath - Root directory to audit
 * @returns Audit result with security issues
 * @throws Error if path doesn't exist
 */
export function performSecurityAudit(targetPath: string): SecurityAuditResult
```

### README Updates
- Keep feature list current
- Add examples for new features
- Update installation if dependencies changed

## Performance Considerations

- Keep audit functions under 1 second for typical projects
- Cache results when possible
- Use streaming for large files
- Profile with `node --cpu-prof bin/muraqib.js audit`

## Security

- Never log sensitive data (passwords, tokens, keys)
- Validate all user input
- Sanitize error messages
- Run security checks regularly

## Questions?

- 📖 Check [API.md](API.md) for API details
- 🐛 Report issues in [GitHub Issues](https://github.com/Muraqib-Core/muraqib/issues)

## License

By contributing, you agree that your contributions will be licensed under the ISC License.

---

**Thank you for contributing to Muraqib Core!** 🎉
