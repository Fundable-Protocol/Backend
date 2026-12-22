# Security Policy

## Supported Versions

Security updates are applied to the active development (`dev`) and production (`main`) branches.

| Branch | Supported |
| ------ | --------- |
| `main` | Yes       |
| `dev`  | Yes       |

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues.**

If you discover a security vulnerability in this repository (including leaked credentials, authentication/authorization flaws, smart contract integration issues, or dependency vulnerabilities), please report it privately using **GitHub Security Advisories** ("Report a vulnerability" under the repository's **Security** tab).

### What to Include

To help us triage and resolve the issue quickly, please include:

- A clear description of the vulnerability and its potential impact.
- Step-by-step reproduction instructions or a minimal proof of concept.
- Affected files, endpoints, or packages.
- Any suggested remediation or mitigation, if known.

### Response Timeline

- **Acknowledgment:** Within 48 hours of receiving your report.
- **Initial Assessment:** Within 5 business days, including severity triage and next steps.
- **Remediation & Disclosure:** We will coordinate a fix and responsible disclosure timeline with you once the vulnerability is confirmed.

## Automated Security Checks

This repository enforces automated security checks in CI (`.github/workflows/ci.yml`):

1. **Secrets Scanning (`gitleaks`):** Scans commits and pull requests for accidentally committed secrets, including `JWT_SECRET`, `CAIRO_PRIVATE_KEY`, and database credentials. Configuration and false-positive test fixture allowlists are maintained in `.gitleaks.toml`.
2. **Dependency Vulnerability Audit (`bun audit`):** Runs `bun run security:audit` (`bun audit --audit-level=high`) to flag high and critical severity dependency advisories.

### Handling False Positives

If a test fixture or example configuration triggers a false positive in Gitleaks:

- Prefer using obviously synthetic placeholder values in test files (`*.test.ts`, `*.spec.ts`, `__tests__/`) or `.env.example`.
- If an additional allowlist entry is required, add a scoped path or regex entry to `.gitleaks.toml` with a brief explanation in your pull request.
