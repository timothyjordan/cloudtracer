# Reliable Browser SSL/TLS Lookup via CertSpotter with crt.sh Fallback (TJ-2080)

Date: 2026-12-03
Branch: `timothy/tj-2080-ssltls-not-working-on-googlecom-via-chrome`
Issue: TJ-2080

## Root Cause

`browserPlatform.getCertificate` in `src/platform/browser.ts` currently depends exclusively on `crt.sh` (issuing two concurrent queries: `exclude=expired` and plain, each with a 12s timeout).

For high-volume domains like `google.com`, `crt.sh` consistently times out (>15s) or returns HTTP 502 Bad Gateway. Even smaller domains intermittently hit 502s on `crt.sh`. Because there is no secondary Certificate Transparency source, `getCertificate` returns `undefined` and the Chrome extension renders:

> **SSL / TLS** (CT logs)
> Unavailable: Certificate Transparency lookup failed (crt.sh)

## Goals

1. **Primary CT log lookup via SSLMate CertSpotter API:** Query `https://api.certspotter.com/v1/issuances?domain=<domain>&match_wildcards=true&expand=dns_names&expand=issuer` (CORS-enabled, no API key required for up to 100 single-hostname queries/hour per IP, responds in ~100-500ms including for `google.com`).
2. **Automatic fallback to `crt.sh`:** If CertSpotter fails (HTTP 429 rate limit, 5xx, timeout, network error, or returns no usable certificate), fall back to the existing `crt.sh` lookup so scans stay resilient under rate limiting (for example, on the shared Cloudflare Worker `/api/scan` egress IP).
3. **Accurate certificate selection:** Prefer non-revoked, currently valid certificates that cover the exact hostname or match a single-label wildcard SAN (`*.example.com`), ordered by most recent `not_before`. Parse issuer organization (`O`, falling back to `CN` or `friendly_name`) so output matches `node:tls` and `crt.sh`.
4. **Accurate UI and documentation copy:** Update the extension's SSL fallback message and privacy/comparison docs to reflect that Certificate Transparency lookups use CertSpotter (`api.certspotter.com`) with `crt.sh` as fallback.

## Non-goals

- Adding a backend proxy or API key to the Chrome extension (extension scans remain strictly client-side).
- Changing the CLI's live `node:tls` certificate inspection.
- Adding third-party npm dependencies.

## Approaches Considered

- **Option 1 (Chosen): CertSpotter primary, `crt.sh` fallback.** Fast (~100-500ms) on the happy path, avoids unnecessary load on `crt.sh`, and falls back immediately (~100ms) on HTTP 429 or errors. Avoids picking stale expired rows from `crt.sh`'s plain query over CertSpotter's active certificates.
- **Option 2 (Rejected): Race CertSpotter and `crt.sh` concurrently.** Continues sending two requests to `crt.sh` on every scan and risks returning stale expired results from `crt.sh` if it responds before CertSpotter.
- **Option 3 (Rejected): Tune `crt.sh` query parameters or timeouts only.** Live testing showed `exclude=expired`, `deduplicate=Y`, `CN=`, and plain queries for `google.com` and `www.google.com` all timed out (>15s) or returned HTTP 502.
