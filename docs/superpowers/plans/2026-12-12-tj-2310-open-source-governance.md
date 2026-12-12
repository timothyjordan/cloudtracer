# TJ-2310 Implementation Plan

**Spec:** [2026-12-12-tj-2310-open-source-governance.md](../specs/2026-12-12-tj-2310-open-source-governance.md)
**Branch:** `timothy/tj-2310-open-source-community-governance`

## Task Breakdown (Atomic Commits)

### Task 1: Spec and implementation plan
- Add spec at `docs/superpowers/specs/2026-12-12-tj-2310-open-source-governance.md`.
- Add plan at `docs/superpowers/plans/2026-12-12-tj-2310-open-source-governance.md`.
- Commit the spec and plan.

### Task 2: Security policy, Dependabot config, and CI permissions hardening
- Add `SECURITY.md` using GitHub Private Vulnerability Reporting (no email address).
- Add `.github/dependabot.yml` for weekly grouped `npm` and `github-actions` updates.
- Add explicit `permissions: contents: read` to `.github/workflows/ci.yml`.
- Validate YAML syntax and commit.

### Task 3: Community health files and GitHub issue/PR templates
- Add `CODE_OF_CONDUCT.md` (Contributor Covenant v2.1, GitHub-based reporting with no email).
- Add default `.github/PULL_REQUEST_TEMPLATE.md` linking to `?template=provider.md`.
- Add `.github/ISSUE_TEMPLATE/bug_report.yml`, `new_provider.yml`, `false_positive.yml`, `feature_request.yml`, and `config.yml`.
- Add `SUPPORT.md` and `.github/CODEOWNERS`.
- Validate all issue template YAML files and commit.

### Task 4: Governance, Apache NOTICE, and contributor/package docs
- Add `GOVERNANCE.md` (BDFL maintainer model, decision process, committer path).
- Add `NOTICE` (Apache 2.0 attribution).
- Expand `CONTRIBUTING.md` (Conventional Commits, Node 22+, Apache 2.0 Section 5 inbound=outbound licensing, links to CoC/Governance/Security, dev notes for `worker/` and `docs/`, no AI disclosure requirement).
- Update `README.md` with a **Contributing and community** section.
- Update `package.json` with `homepage`, `bugs`, and `NOTICE` in `files`.
- Run full repo checks (`providers:validate`, `lint`, `typecheck`, `build`, `build:ext`, `test:unit`) and commit.

### Task 5: Configure GitHub repository settings and push branch
- Enable Private Vulnerability Reporting, Secret Scanning + Push Protection, Dependabot alerts + security updates, `delete_branch_on_merge`, and a `main` branch ruleset requiring PRs and `check`.
- Push `timothy/tj-2310-open-source-community-governance` to `origin`.
- Provide verification steps and wait for user sign-off before opening the PR.
