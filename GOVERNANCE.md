# CloudTracer Governance

CloudTracer is an Apache 2.0 open-source project maintained by Timothy Jordan (`@timothyjordan`). This document describes how decisions are made, what roles exist, and how the project evolves.

## Roles

### Maintainer

The maintainer holds final decision-making authority for CloudTracer, including:

- Setting project direction, scope, and release timing
- Reviewing, approving, and merging pull requests
- Publishing releases to npm and the Chrome Web Store, and operating `cloudtracer.dev`
- Enforcing the [Code of Conduct](CODE_OF_CONDUCT.md) and handling [security reports](SECURITY.md)
- Granting or revoking committer and co-maintainer access

Current maintainer:

- Timothy Jordan (`@timothyjordan`)

### Contributors

Anyone who submits a pull request, opens a bug report or provider request, answers questions in Discussions, or improves documentation is a contributor. All contributors follow the [Code of Conduct](CODE_OF_CONDUCT.md) and [Contributing Guide](CONTRIBUTING.md).

### Committers and co-maintainers

As the contributor community grows, the maintainer may invite regular, trusted contributors to become committers (with triage and merge privileges for areas such as `providers/`) or co-maintainers. Invitations are based on sustained, high-quality contributions and constructive participation in reviews and discussions.

## Decision-making

CloudTracer uses a lightweight maintainer (BDFL) model with open discussion:

1. **Routine changes** (bug fixes, provider definitions, documentation updates, tests) are proposed directly via pull request and reviewed against CI checks and project standards.
2. **Larger changes** (new scanners, breaking CLI or library changes, architecture shifts, or telemetry/privacy changes) start in a GitHub Issue or [GitHub Discussion](https://github.com/timothyjordan/cloudtracer/discussions) so anyone affected can weigh in before implementation begins.
3. **Final call:** Consensus is preferred, and the maintainer makes the final decision when tradeoffs remain unresolved.

## Scope and boundaries

CloudTracer focuses on passive, public-signal detection of a website's cloud infrastructure stack (domain registration, DNS, CDN, hosting, SSL/TLS, email, and third-party services) across the CLI, library, Chrome extension, web scanner, and agent skill. Proposals that require invasive scanning, credentialed probing, or collecting scanned domains in telemetry are out of scope.

## Stewardship and continuity

If the maintainer becomes unable to maintain CloudTracer, maintainership may be transferred to an active co-maintainer or committer, or the repository will be clearly archived so forks can continue cleanly under the Apache 2.0 license.
