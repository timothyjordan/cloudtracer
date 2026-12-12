---
title: Compare CloudTracer Tools
description: An honest comparison of CloudTracer's four surfaces: CLI, Chrome extension, agent skill, and web scanner.
canonical: https://cloudtracer.dev/compare.html
doc_version: 0.2.0
last_updated: 2026-12-11
---

# Compare CloudTracer tools

All four CloudTracer surfaces share the same compiled provider database and matching logic. The differences come down to what a browser or edge worker can reach versus a local Node.js process.

| Capability | CLI | Chrome Extension | Agent Skill | Web Scanner |
| --- | --- | --- | --- | --- |
| **Install** | `npx cloudtracer` | [Chrome Web Store](https://chromewebstore.google.com/detail/cloudtracer/klfokgmnbefiicclofmegijlcdahmafk) | `npx skills add timothyjordan/cloudtracer` | None (`https://cloudtracer.dev/scan.html`) |
| **DNS, CDN, Hosting, Email, Third-party** | Full | Full (same logic) | Full (runs CLI) | Full (same logic) |
| **SSL / TLS** | Live TLS socket (exact cert + protocol) | Certificate Transparency (CertSpotter / `crt.sh`; no protocol) | Live TLS socket (runs CLI) | Certificate Transparency (CertSpotter / `crt.sh`) |
| **TLS handshake timing** | Real handshake latency | Not available (`n/a`) | Real handshake latency | Not available |
| **Registration** | RDAP + WHOIS fallback | RDAP only | RDAP + WHOIS fallback | RDAP only |
| **Execution** | Local Node.js | 100% client-side in browser | Local agent shell | Cloudflare Worker edge |
| **Output** | Tree, JSON, YAML, Markdown + Mermaid | Visual cards + Copy JSON | Structured JSON/Markdown | Visual cards + Copy JSON |

## Where the CLI (and Agent Skill) are genuinely better

- **SSL / TLS:** The CLI opens a real TLS socket (`node:tls`) and reads the live certificate from the server, including the negotiated protocol version. The extension and web scanner reconstruct certificates from Certificate Transparency logs (CertSpotter with `crt.sh` fallback), where issuer and expiry dates are reliable but protocol version is unavailable.
- **Performance / TLS timing:** The CLI measures real TLS handshake latency; the extension omits it (`n/a`).
- **Registration:** All surfaces try RDAP first, and the CLI falls back to WHOIS when RDAP does not cover a TLD.

## Where they are effectively equal

DNS, Hosting/ASN, CDN/WAF, Email (MX, SPF, DMARC), and Third-Party detection run the exact same matching logic across every surface.

## Where the Chrome extension wins

One click on the active tab, progressive visual dashboard, and 100% client-side execution with no CloudTracer server in the scan path.

## Where the Agent Skill wins

Install with `npx skills add timothyjordan/cloudtracer` so coding agents can invoke CloudTracer directly during vendor vetting and infrastructure audits.

## Where the Web Scanner wins

Zero install from any device at <https://cloudtracer.dev/scan.html> with shareable `?domain=example.com` links.

## Sitemap

- [Home](https://cloudtracer.dev/) ([Markdown](https://cloudtracer.dev/index.md))
- [Try Online](https://cloudtracer.dev/scan.html) ([Markdown](https://cloudtracer.dev/scan.md))
- [Compare Tools](https://cloudtracer.dev/compare.html) ([Markdown](https://cloudtracer.dev/compare.md))
- [Privacy Policy](https://cloudtracer.dev/privacy.html) ([Markdown](https://cloudtracer.dev/privacy.md))
- [Agent Guide & Glossary](https://cloudtracer.dev/AGENTS.md)
- [llms.txt](https://cloudtracer.dev/llms.txt)
- [Full Sitemap](https://cloudtracer.dev/sitemap.md)
