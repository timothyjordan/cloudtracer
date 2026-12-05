---
title: CloudTracer: agent guide
description: How AI agents should read, link to, and cite cloudtracer.dev.
canonical: https://cloudtracer.dev/AGENTS.md
---

# CloudTracer: agent guide

CloudTracer is an open-source tool (CLI, Chrome extension, agent skill, and live web scanner) that scans a website and identifies the cloud providers, CDN, registrar, hosting platform, TLS certificate, email host, and third-party services it depends on. It runs eight scanners in parallel.

This file is the agent-friendly entry point for the project. Every canonical HTML page supports `Accept: text/markdown` content negotiation as well as explicit `.md` suffixes.

## Project at a glance

- **Name:** CloudTracer
- **Purpose:** Scan a website and identify the cloud and third-party services it uses.
- **License:** Apache-2.0
- **Homepage:** <https://cloudtracer.dev/>
- **Live web scanner:** <https://cloudtracer.dev/scan.html> (`GET /api/scan?domain=<domain>`)
- **Tool comparison:** <https://cloudtracer.dev/compare.html>
- **Chrome Web Store:** <https://chromewebstore.google.com/detail/cloudtracer/klfokgmnbefiicclofmegijlcdahmafk>
- **Repository:** <https://github.com/timothyjordan/cloudtracer>
- **npm package:** <https://www.npmjs.com/package/cloudtracer>

## Install

### CLI (Node.js 22+)

```sh
npx cloudtracer example.com
```

Or install globally:

```sh
npm install -g cloudtracer
cloudtracer example.com
```

### Agent skill

CloudTracer ships an [agentskills.io](https://agentskills.io/specification) skill so coding agents can drive it:

```sh
npx skills add timothyjordan/cloudtracer
```

You can also use the built-in installer (`npx cloudtracer skill`, `cloudtracer skill update`, `cloudtracer skill uninstall`) when you need `--check` drift checks or a guided `--project` install.

- Skill definition: [`/.well-known/agent-skills/cloudtracer/SKILL.md`](/.well-known/agent-skills/cloudtracer/SKILL.md)
- Discovery index: [`/.well-known/agent-skills/index.json`](/.well-known/agent-skills/index.json)

### Chrome extension

Install from the [Chrome Web Store](https://chromewebstore.google.com/detail/cloudtracer/klfokgmnbefiicclofmegijlcdahmafk) for one-click, 100% client-side scans of the active tab.

## Configuration

Scan behavior is configured via command-line flags:

- `--timeout <ms>`: per-scanner timeout in milliseconds (default `10000`).
- `--verbose`: print debug information while scanning.
- `--json`, `--yaml`, `--markdown`: choose an alternate output format.

Analytics is anonymous and opt-out (`cloudtracer telemetry off`, `DO_NOT_TRACK=1`, `CLOUDTRACER_TELEMETRY=0`, or automatically off in `CI`). Analytics never include the scanned domain or any scan result. Full detail at [`/privacy.md`](/privacy.md).

## Glossary

- **Registration:** domain registrar, registration date, and expiration via RDAP with a WHOIS fallback.
- **DNS:** authoritative nameservers and the provider behind them (Cloudflare, Route 53, NS1, Porkbun, etc.).
- **CDN:** content delivery network and WAF inferred from response headers and CNAMEs.
- **Hosting:** IPv4/IPv6 addresses, ASN, hosting platform, and CDN-edge distinction (`Origin: unknown (behind <CDN>)` or `Platform: <platform> (behind <CDN>)`).
- **SSL / TLS:** certificate issuer, protocol version, Subject Alternative Names, and days until expiration.
- **Performance:** DNS resolution, TLS handshake, TTFB, total response time, and content size.
- **Email:** MX provider, SPF presence, and DMARC presence.
- **Third-Party Services:** analytics, marketing, framework, and monitoring tools detected in the page HTML.

## Content negotiation and discovery

`cloudtracer.dev` runs on Cloudflare Workers with Static Assets and supports:

- `Accept: text/markdown` content negotiation on `/`, `/scan`, `/compare`, and `/privacy` (serving the corresponding `.md` mirror with `Vary: Accept`).
- RFC 8288 `Link` headers advertising `rel="alternate"` (`text/markdown`), `rel="agent-skills"`, and `rel="describedby"`.
- Discovery files: [`/index.md`](/index.md), [`/scan.md`](/scan.md), [`/compare.md`](/compare.md), [`/privacy.md`](/privacy.md), [`/llms.txt`](/llms.txt), [`/sitemap.xml`](/sitemap.xml), [`/sitemap.md`](/sitemap.md), [`/robots.txt`](/robots.txt).
