---
title: Try CloudTracer Online
description: Run a live CloudTracer scan on any public domain from your browser.
canonical: https://cloudtracer.dev/scan.html
doc_version: 0.2.0
last_updated: 2026-12-11
---

# Try CloudTracer Online

Run a live infrastructure scan at <https://cloudtracer.dev/scan.html> (or link directly to a domain with `?domain=example.com`).

## API endpoint

`GET https://cloudtracer.dev/api/scan?domain=example.com`

Returns a JSON `ScanResult` containing Registration (RDAP), DNS, CDN/WAF, Hosting/ASN, SSL/TLS (Certificate Transparency via CertSpotter with crt.sh fallback), Email (MX, SPF, DMARC), Third-Party Services, and Performance timings. Private and reserved IP targets are rejected.

## When to use the CLI or Chrome extension instead

- **CLI (`npx cloudtracer example.com`):** Reads live TLS certificates over `node:tls` (including negotiated protocol version and real TLS handshake timing), falls back to WHOIS when RDAP is unavailable, and supports `--json`, `--yaml`, and `--markdown` piping.
- **Chrome extension:** Runs 100% locally in your browser with no backend in the scan path. Install from the [Chrome Web Store](https://chromewebstore.google.com/detail/cloudtracer/klfokgmnbefiicclofmegijlcdahmafk).
- **Tool comparison:** See [`/compare.md`](/compare.md).

## Sitemap

- [Home](https://cloudtracer.dev/) ([Markdown](https://cloudtracer.dev/index.md))
- [Try Online](https://cloudtracer.dev/scan.html) ([Markdown](https://cloudtracer.dev/scan.md))
- [Compare Tools](https://cloudtracer.dev/compare.html) ([Markdown](https://cloudtracer.dev/compare.md))
- [Privacy Policy](https://cloudtracer.dev/privacy.html) ([Markdown](https://cloudtracer.dev/privacy.md))
- [Agent Guide & Glossary](https://cloudtracer.dev/AGENTS.md)
- [llms.txt](https://cloudtracer.dev/llms.txt)
- [Full Sitemap](https://cloudtracer.dev/sitemap.md)
