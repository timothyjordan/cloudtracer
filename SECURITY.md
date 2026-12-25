# Security Policy

## Reporting a vulnerability

Do not report security vulnerabilities in public GitHub issues, pull requests, or discussions.

Use GitHub Private Vulnerability Reporting to submit a confidential report directly to the maintainer:

[Report a security vulnerability](https://github.com/timothyjordan/cloudtracer/security/advisories/new)

Include as much of the following as you can so the issue can be reproduced and verified quickly:

- Affected surface (CLI, npm library, Chrome extension, `cloudtracer.dev` web scanner Worker, or agent skill)
- Affected version or commit SHA
- Step-by-step reproduction instructions, proof of concept, or sanitized input fixture
- Impact assessment and any suggested mitigation

## Response timeline

- **Acknowledgement:** within 5 business days
- **Triage and status updates:** coordinated privately inside the GitHub Security Advisory thread until a fix is ready
- **Disclosure:** coordinated after a patched release is published (or after a mutually agreed disclosure window)

## Supported versions

Security fixes are released on the latest version of each surface:

| Surface | Supported |
| --- | --- |
| `cloudtracer` npm package (CLI and library) | Latest minor (`0.2.x`) |
| Chrome extension (`@cloudtracer/extension`) | Latest release (`0.1.x`) |
| Public web scanner (`cloudtracer.dev` `/api/scan` Worker) | Live production deployment |

Older pre-1.0 versions do not receive backported security patches.

## Scope

### In scope

- Arbitrary code execution, command injection, or path traversal in the CLI, library, or skill installer
- SSRF, rate-limit bypass, cache poisoning, or cross-request data leakage in the `cloudtracer.dev` Cloudflare Worker
- XSS, privilege escalation, or unintended host-permission exposure in the Chrome extension
- Parser or regex denial-of-service (ReDoS) vulnerabilities triggered by untrusted DNS, RDAP, TLS, HTTP header, or HTML inputs
- Telemetry privacy leaks (such as transmitting scanned hostnames, page contents, or identifying data)

### Out of scope

- Vulnerabilities in third-party upstream services queried by CloudTracer (Cloudflare DoH, RDAP registries, CertSpotter, `crt.sh`) or in scanned target websites
- Findings requiring physical access to a user's machine or an already-compromised browser profile
- Automated scanner noise without a demonstrable security impact
