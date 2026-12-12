---
title: CloudTracer: Know where any website really lives
description: CloudTracer scans a domain and prints registrar, DNS, CDN, hosting, SSL, email, and third-party services as a single tree.
canonical: https://cloudtracer.dev/
doc_version: 0.2.0
last_updated: 2026-12-11
---

# CloudTracer

> Know where any website really lives.

Audit your own stack, vet a vendor, or understand a competitor's infrastructure. CloudTracer scans a domain and prints registrar, DNS, CDN, hosting, SSL, email, and third-party services as a single tree.

## Ways to use CloudTracer

- **Chrome Extension:** [Add to Chrome](https://chromewebstore.google.com/detail/cloudtracer/klfokgmnbefiicclofmegijlcdahmafk) for one-click scans that run 100% locally in your browser.
- **Agent Skill:** Install for Claude Code, Cursor, Codex, and other coding agents:
  ```sh
  npx skills add timothyjordan/cloudtracer
  ```
- **CLI (Node.js 22+):**
  ```sh
  npx cloudtracer example.com
  ```
- **Web Scanner:** Try it live without installing at [cloudtracer.dev/scan](https://cloudtracer.dev/scan.html).
- **Compare tools:** See [Compare CloudTracer tools](https://cloudtracer.dev/compare.html).

## Example output

```text
$ cloudtracer cloudtracer.dev

  🌐 cloudtracer.dev

  ├── Registration
  │   Registrar  : Porkbun LLC (RDAP)
  │   Registered : Apr 20, 2026
  │   Expires    : Apr 20, 2027
  ├── DNS
  │   Provider     : Cloudflare
  │   Nameservers  : wally.ns.cloudflare.com, wilson.ns.cloudflare.com
  ├── CDN
  │   Cloudflare (Header: cf-ray: a5d98c92dd5633fc-SJC; Header: server: cloudflare; Header: cf-cache-status: DYNAMIC)
  ├── Hosting
  │   Origin   : unknown (behind Cloudflare)
  │   ASN      : 13335 (CLOUDFLARENET - Cloudflare, Inc., US)
  │   IPv4     : 104.21.54.121, 172.67.138.133
  │   IPv6     : 2606:4700:3037::6815:3679, 2606:4700:3033::ac43:8a85
  ├── SSL/TLS
  │   Issuer   : Let's Encrypt
  │   Protocol : TLSv1.3
  │   Expires  : Feb 17, 2027 (89 days remaining)
  │   SANs     : *.cloudtracer.dev, cloudtracer.dev
  ├── Performance
  │   DNS      : 18ms
  │   TLS      : 57ms
  │   TTFB     : 64ms
  │   Response : 72ms
  │   Size     : 16.1 KB
  └── Third-Party Services
      Analytics : PostHog
```

## Eight scanners, one tree

Each scan runs every layer in parallel. Here is what each row tells you.

### Who runs the domain

- **Registration:** registrar, registration date, and expiration via RDAP with a WHOIS fallback.
- **DNS:** authoritative nameservers and the provider behind them (Cloudflare, Route 53, NS1, and others).

### How it's served

- **CDN:** CDN and WAF detection from response headers (Cloudflare, Fastly, CloudFront, Akamai, and more).
- **Hosting:** IPv4/IPv6, ASN, and the hosting platform (including Vercel, Netlify, Fly.io, and GitHub Pages), distinguishing CDN edges from origin hosts.
- **SSL / TLS:** issuer, protocol version, SANs, and days-until-expiry with traffic-light coloring.
- **Performance:** DNS resolution, TLS handshake, TTFB, total response time, and content size.

### What's bolted on

- **Email:** MX provider, SPF, and DMARC presence for a quick read on deliverability posture.
- **Third-Party Services:** analytics, marketing, and monitoring tools embedded in the page, detected from the rendered HTML.

## Options

| Flag | Description |
| --- | --- |
| `--json` | Output as JSON |
| `--yaml` | Output as YAML |
| `--markdown` | Output as Markdown with a Mermaid diagram |
| `--verbose` | Print debug information while scanning |
| `--timeout <ms>` | Per-scanner timeout in milliseconds (default `10000`) |

## Pipe it anywhere

```sh
cloudtracer example.com --json | jq '.hosting'
cloudtracer example.com --markdown > report.md
```

## Links

- Chrome Web Store: <https://chromewebstore.google.com/detail/cloudtracer/klfokgmnbefiicclofmegijlcdahmafk>
- Try Online: <https://cloudtracer.dev/scan.html>
- Compare tools: <https://cloudtracer.dev/compare.html>
- Source: <https://github.com/timothyjordan/cloudtracer>
- npm: <https://www.npmjs.com/package/cloudtracer>
- Agent guide: [AGENTS.md](AGENTS.md)
- Privacy: [privacy.md](privacy.md)
- License: Apache-2.0

## Sitemap

- [Home](https://cloudtracer.dev/) ([Markdown](https://cloudtracer.dev/index.md))
- [Try Online](https://cloudtracer.dev/scan.html) ([Markdown](https://cloudtracer.dev/scan.md))
- [Compare Tools](https://cloudtracer.dev/compare.html) ([Markdown](https://cloudtracer.dev/compare.md))
- [Privacy Policy](https://cloudtracer.dev/privacy.html) ([Markdown](https://cloudtracer.dev/privacy.md))
- [Agent Guide & Glossary](https://cloudtracer.dev/AGENTS.md)
- [llms.txt](https://cloudtracer.dev/llms.txt)
- [Full Sitemap](https://cloudtracer.dev/sitemap.md)
