# TJ-2310: Public Open-Source Governance, Security, and Community Health

**Date:** 2026-12-12
**Issue:** TJ-2310
**Branch:** `timothy/tj-2310-open-source-community-governance`

## Goal

Bring `timothyjordan/cloudtracer` to 100% GitHub Community Profile compliance and establish clear public open-source security, governance, contribution, and repository protection baselines without publishing a personal email address.

## Scope

### 1. Security, Dependabot, and CI Hardening

- **`SECURITY.md`:**
  - Direct vulnerability reports exclusively to GitHub Private Vulnerability Reporting (`https://github.com/timothyjordan/cloudtracer/security/advisories/new`), with no personal email address.
  - Define supported versions (latest `cloudtracer` npm minor release, latest Chrome extension release, and the live `cloudtracer.dev` Cloudflare Worker).
  - State expected response timelines (initial acknowledgement within 5 business days, triage and remediation timeline coordinated privately) and clear in-scope vs. out-of-scope boundaries (scanner parsers, CLI, Chrome extension, and `/api/scan` Worker are in scope; third-party upstream services and scanned websites are out of scope).
- **`.github/dependabot.yml`:**
  - Weekly grouped updates for `npm` dependencies (`fix(deps)` for runtime dependencies so security updates trigger a release-please patch bump; `chore(deps)` for dev dependencies) and `github-actions` workflows.
- **`.github/workflows/ci.yml`:**
  - Add explicit top-level least-privilege `permissions: contents: read` so fork pull requests run with read-only `GITHUB_TOKEN` scope.

### 2. Community Health Files and Issue/PR Templates

- **`CODE_OF_CONDUCT.md`:**
  - Adopt Contributor Covenant v2.1.
  - Route enforcement reports through GitHub without exposing a personal email: use GitHub's built-in "Report content" action on public threads, or open a private report via GitHub Private Security Advisories (`https://github.com/timothyjordan/cloudtracer/security/advisories/new`) with a title starting with `Code of Conduct:` when confidentiality is needed.
- **Default `.github/PULL_REQUEST_TEMPLATE.md`:**
  - Standard checklist for general pull requests (summary, linked issue, tests, local validation checks, Conventional Commit title reminder) with a note pointing provider-only contributions to `?template=provider.md`.
- **`.github/ISSUE_TEMPLATE/` YAML Issue Forms:**
  - `bug_report.yml`: surface selector (CLI, Chrome extension, Web scanner, Agent skill, Library), version, target domain or sanitized output, expected vs. actual behavior.
  - `new_provider.yml`: provider name, website, verification domain, detection layers, links to `CONTRIBUTING.md`.
  - `false_positive.yml`: scanned domain, affected layer, reported vs. expected provider.
  - `feature_request.yml`: problem statement, proposed behavior, target surface.
  - `config.yml`: `blank_issues_enabled: false`, contact links to GitHub Discussions (questions and ideas) and GitHub Security Advisories (security vulnerabilities).
- **`SUPPORT.md`:**
  - Route usage questions to GitHub Discussions, bugs and provider updates to Issues, and security reports to `SECURITY.md`.
- **`.github/CODEOWNERS`:**
  - Set `@timothyjordan` as default owner (`* @timothyjordan`).

### 3. Governance, Licensing Clarity, and Contributor Docs

- **`GOVERNANCE.md`:**
  - Document the lightweight maintainer (BDFL) model with `@timothyjordan` as project maintainer.
  - Explain decision-making (public discussion on Issues and Discussions, maintainer makes the final call), how committers or co-maintainers can be added over time, and stewardship expectations.
- **`NOTICE`:**
  - Standard Apache 2.0 attribution file (`CloudTracer`, `Copyright 2026 Timothy Jordan`) included in the npm package via `package.json` `files` and asserted in `test/pack.test.ts`.
- **`CONTRIBUTING.md`:**
  - Keep the 10-minute provider PR workflow first.
  - Add links to `CODE_OF_CONDUCT.md`, `GOVERNANCE.md`, and `SECURITY.md`.
  - Document Node 22+ requirement, Conventional Commits (`feat:`, `fix:`, `docs:`, etc.) and `extension/` vs. root release routing, Apache 2.0 Section 5 inbound=outbound licensing (no CLA), and local commands for `worker/` and `docs/`.
  - Do not include an AI-assisted contribution disclosure requirement.
- **`README.md`, `RELEASING.md`, and `package.json`:**
  - Add a **Contributing and community** section to `README.md` linking to `CONTRIBUTING.md`, `GOVERNANCE.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `SUPPORT.md`, and GitHub Discussions.
  - Document in `RELEASING.md` how to satisfy the `Protect main` required `check` status on bot-created release PRs (approve the pending CI run or use Repository Admin bypass).
  - Add `homepage` (`https://cloudtracer.dev`) and `bugs` (`https://github.com/timothyjordan/cloudtracer/issues`) to `package.json`, and include `NOTICE` in `files`.

### 4. GitHub Repository Security and Protection Settings

Apply and verify via `gh api` on `timothyjordan/cloudtracer`:
- Confirm GitHub Discussions is enabled (`has_discussions: true`) so `config.yml`, `SUPPORT.md`, `CONTRIBUTING.md`, `GOVERNANCE.md`, and `README.md` links resolve without 404s.
- Enable Private Vulnerability Reporting.
- Enable Dependabot alerts and Dependabot security updates.
- Enable Secret Scanning and Secret Scanning push protection.
- Enable `delete_branch_on_merge`.
- Create a `main` branch ruleset requiring pull requests, requiring the `check` CI status check, and blocking force pushes and branch deletion.

## Verification Strategy

- Validate all YAML files under `.github/` (`.github/dependabot.yml`, `.github/workflows/ci.yml`, `.github/ISSUE_TEMPLATE/*.yml`) with a YAML parser.
- Confirm zero personal email addresses appear in `SECURITY.md` and `CODE_OF_CONDUCT.md`.
- Run full repo checks: `npm run providers:validate`, `npm run lint`, `npm run typecheck`, `npm run build`, `npm run build:ext`, and `npm run test:unit` (including `test/pack.test.ts` asserting `LICENSE`, `NOTICE`, and `README.md` are packed).
- Query GitHub API to confirm `has_discussions: true`, repository security settings, and `main` ruleset are active.
