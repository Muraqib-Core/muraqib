# Security Policy

## Reporting Security Vulnerabilities

**Please do not open public GitHub issues for security vulnerabilities.** This could expose the vulnerability before a fix is available.

Instead, report it privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability** (<https://github.com/Muraqib-Core/muraqib/security/advisories/new>).

Alternatively, you can email security concerns to: **aya.alaasel123@gmail.com**

Include the following information:
- Description of the vulnerability
- Steps to reproduce (if applicable)
- Affected version(s)
- Potential impact
- Suggested fix (if available)

We will acknowledge your report within 48 hours and provide updates on our progress toward a fix.

## Scope

In scope: vulnerabilities in the published `@muraqib/core` package, its CLI, the VS Code extension in `extension/`, and the CI workflows in `.github/`.

Out of scope:
- Findings in a project that Muraqib audits (that is what the tool reports, not a flaw in the tool)
- Vulnerabilities in third-party dependencies with no demonstrated impact on Muraqib (report those upstream)
- Issues in `examples/` and `tests/fixtures/`, which contain intentionally vulnerable code
- Denial of service through unrealistically large inputs, and social engineering

## Supported Versions

| Version | Supported          |
|---------|-------------------|
| 1.x     | ✅ Full support   |
| < 1.0   | ❌ No support     |

## Security Best Practices

### Environment Variables
- Never commit `.env` files to version control
- Use `.env.example` to document required variables
- Use Muraqib's `createEnv()` or `safeCreateEnv()` to validate environment variables at runtime
- Avoid storing secrets in application code

### Audit Modules
- **Security Headers Audit** — validates security headers on target URLs
- **Dependency Guard** — detects deprecated APIs and vulnerable package versions
- **Configuration Guard** — identifies insecure configuration files

### Preset System
- Remote presets (`remotePresetUrl`) are fetched over HTTPS only, with a timeout, and validated against a strict schema; invalid data falls back to the built-in presets
- Use only trusted preset URLs
- Presets are validated against schema before application

## Dependencies

Runtime dependencies are listed under `dependencies` in `package.json`. Security-relevant ones:
- **zod** — Runtime schema validation
- **yaml** — Parsing of configuration files
- **glob** and **ignore** — File discovery and ignore rules
- **semver** — Version comparison for dependency checks

All dependencies are:
- Regularly updated
- Scanned for vulnerabilities using `npm audit`
- Tested before release

## CI/CD Security

- Tests run on every push to `main` and feature branches
- ESLint enforces code quality standards
- TypeScript strict mode catches type-safety issues
- Build artifacts are verified to ensure integrity

## Acknowledgments

We appreciate the security research community's efforts to improve Muraqib's security posture.
