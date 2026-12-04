# TJ-2087: Weekly Audit 2026-12-04 Fixes Implementation Plan

**Spec:** `docs/superpowers/specs/2026-12-04-tj-2087-weekly-audit-fixes-design.md`
**Branch:** `timothy/tj-2087-weekly-audit-2026-12-04-5-issues-detected`

## Tasks

### Task 1: Fix RDAP User-Agent and add IANA bootstrap fallback (`TJ-2089`, `TJ-2090`, `TJ-2091`)
- Add failing unit tests in `test/scanners/domain.test.ts` covering:
  - `User-Agent` header on `rdap.org` requests
  - `403` fallback to IANA RDAP bootstrap (`https://data.iana.org/rdap/dns.json`) and authoritative RDAP server
  - Cached bootstrap map reuse across calls
  - Fallback after `rdap.org` transient errors
  - Authoritative `404` skipping retries and bootstrap
- Implement `User-Agent` header and cached IANA RDAP bootstrap fallback in `src/scanners/domain.ts`.
- Run `npm run lint`, `npm run typecheck`, and `npm run test:unit`.
- Commit atomically referencing `TJ-2089`, `TJ-2090`, `TJ-2091`.

### Task 2: Add Cloudflare DoH and RIPE Stat fallbacks for hosting ASN lookup (`TJ-2088`)
- Add unit tests in `test/scanners/hosting.test.ts` covering:
  - Primary `platform.dns.resolveTxt` Cymru lookup
  - Cloudflare DoH fallback when primary `resolveTxt` returns empty
  - Cloudflare DoH fallback for ASN name when primary origin succeeds but `AS<num>.asn.cymru.com` fails
  - RIPE Stat `prefix-overview` fallback when both primary DNS and DoH return empty/fail
  - Graceful `asn: undefined` when all sources fail
- Implement DoH and RIPE Stat fallbacks in `src/scanners/hosting.ts`.
- Run `npm run lint`, `npm run typecheck`, and `npm run test:unit`.
- Commit atomically referencing `TJ-2088`.

### Task 3: Update Stripe verification domain (`TJ-2092`)
- Update `providers/stripe.json` `verification_domains` from `["stripe.com"]` to `["dashboard.stripe.com"]`.
- Run `npm run providers:build` and `npm run providers:validate`.
- Run `npm run lint`, `npm run typecheck`, and `npm run test:unit`.
- Commit atomically referencing `TJ-2092`.

### Task 4: Live verification and PR
- Run `npm run build` and verify live with `npm run audit:weekly` (and `node scripts/verify-providers.mjs --provider stripe --json`).
- Push branch, open PR referencing `TJ-2087` through `TJ-2092` with step-by-step local verification instructions, move issues to `In Review`, and monitor `roborev` and GitHub Actions CI.
