# TJ-2087: Weekly Audit 2026-12-04 Fixes Design

**Date:** 2026-12-04
**Issues:** TJ-2087 (parent), TJ-2088 (`layer:hosting`), TJ-2089 (`benchmark:cloudtracer.dev`), TJ-2090 (`benchmark:nist.gov`), TJ-2091 (`benchmark:wikipedia.org`), TJ-2092 (`provider:stripe`)

## Context

The 2026-12-04 weekly audit (GitHub Actions run `47403939751`) reported 5 findings across 38 scanned domains. Investigation of the audit artifact and live probes isolated 3 root causes:

1. **RDAP 403 block (TJ-2089, TJ-2090, TJ-2091):** `src/scanners/domain.ts` queries `https://rdap.org/domain/<domain>` without a `User-Agent` header. Node's default `User-Agent: node` receives an HTTP 403 Cloudflare block, and `tryRdap` treats all non-429 4xx responses as authoritative "no record". As a result, 0 of 30 benchmark domains resolved via RDAP, causing `nist.gov` and `wikipedia.org` to fall back to WHOIS and `cloudtracer.dev` (`.dev`) to return no registration data.
2. **Team Cymru DNS throttling/drops (TJ-2088):** `src/scanners/hosting.ts` queries `origin.asn.cymru.com` and `asn.cymru.com` exclusively via a single unretried `platform.dns.resolveTxt` call. On GitHub Actions runners and burst scans, Team Cymru drops or rate-limits UDP DNS queries from shared resolvers, causing 22 of 30 benchmark domains (73%) to return `asn: undefined` and 5 of the remaining 8 to lose their ASN organization name.
3. **Stale Stripe verification domain (TJ-2092):** `providers/stripe.json` verifies `js.stripe.com` against `stripe.com`. Stripe's Next.js marketing homepage no longer embeds `js.stripe.com`, whereas `dashboard.stripe.com` embeds `https://js.stripe.com/v3/`.

## Design

### 1. Resilient RDAP lookup (`src/scanners/domain.ts`)

- Send a `User-Agent` header (`cloudtracer/0.1 (https://github.com/timothyjordan/cloudtracer)`) alongside `accept: application/rdap+json` on RDAP requests, matching `src/utils/http.ts`.
- Preserve existing behavior for authoritative `404` responses from `rdap.org`: do not retry or fall back to IANA bootstrap; let `scanDomain` fall back to `platform.whois`.
- Treat `403`, `429`, `5xx`, and network/timeout errors on `rdap.org` as non-authoritative failures:
  - Retry once on `429`, `5xx`, or network/timeout errors.
  - Skip the second `rdap.org` retry on `403` and immediately fall back to IANA RDAP bootstrap.
  - If `rdap.org` still fails after retries, fall back to IANA RDAP bootstrap (`https://data.iana.org/rdap/dns.json`).
- **IANA RDAP bootstrap:**
  - Fetch `https://data.iana.org/rdap/dns.json` with `RDAP_TIMEOUT_MS` and cache the parsed TLD-to-base-URL map in memory (deduplicating concurrent in-flight fetches; TTL 24 hours).
  - Select an `https://` base URL for the domain's TLD, query `${baseUrl}/domain/${encodeURIComponent(domain)}`, and parse with `parseRdap`.
  - Export `resetRdapBootstrapCache()` for unit tests.

### 2. Resilient ASN lookup (`src/scanners/hosting.ts`)

- Keep `platform.dns.resolveTxt` against `origin.asn.cymru.com` and `AS<num>.asn.cymru.com` as the primary path so existing platform abstractions and unit tests continue to work without extra network calls when DNS succeeds.
- When `platform.dns.resolveTxt` returns no records for `<reversed>.origin.asn.cymru.com`:
  1. **Fallback 1 (Cloudflare DoH Cymru TXT):** Query `https://cloudflare-dns.com/dns-query?name=<reversed>.origin.asn.cymru.com&type=TXT` with `accept: application/dns-json` and a 5s timeout, parsing the same Cymru TXT format.
  2. **Fallback 2 (RIPE Stat prefix-overview):** If DoH also fails or returns no ASN, query `https://stat.ripe.net/data/prefix-overview/data.json?resource=<ip>` with `accept: application/json` and a 5s timeout, reading `data.asns[0].asn` and `data.asns[0].holder`.
- When an ASN number is found via Cymru (primary or DoH) but `platform.dns.resolveTxt("AS<num>.asn.cymru.com")` returns empty, fall back to Cloudflare DoH for `AS<num>.asn.cymru.com` before defaulting to `"AS<num>"`.

### 3. Stripe verification domain (`providers/stripe.json`)

- Update `verification_domains` in `providers/stripe.json` from `["stripe.com"]` to `["dashboard.stripe.com"]`.
- Regenerate `src/providers/generated.ts` with `npm run providers:build`.

## Verification Criteria

- Unit tests cover:
  - RDAP `User-Agent` header sent to `rdap.org`.
  - RDAP `403` and transient failure fallback to IANA bootstrap (`data.iana.org/rdap/dns.json`) and authoritative RDAP server.
  - RDAP `404` does not retry or call IANA bootstrap and falls back to `whois`.
  - Hosting ASN primary DNS path, Cloudflare DoH fallback (both origin and ASN name), and RIPE Stat fallback when both DNS and DoH fail.
- `npm run providers:validate`, `npm run lint`, `npm run typecheck`, `npm run test:unit`, and `npm run build` all pass.
- Live `npm run audit:weekly` passes for `cloudtracer.dev`, `nist.gov`, `wikipedia.org`, `stripe`, and hosting ASN coverage across benchmarks.
