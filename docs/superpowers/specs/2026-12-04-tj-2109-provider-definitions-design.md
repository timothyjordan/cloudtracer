# TJ-2109: Provider Definitions Backlog Design (#29-#35, #37-#40)

**Date:** 2026-12-04
**Linear Issues:** TJ-2109 (parent), TJ-2110 (#31, #32, #33), TJ-2111 (#37, #38, #40), TJ-2112 (#30, #34, #35), TJ-2113 (#29, #39)
**GitHub Issues:** #29, #30, #31, #32, #33, #34, #35, #37, #38, #39, #40

## Context

Eleven open GitHub enhancement issues request new or expanded provider definitions under `providers/*.json` so CloudTracer identifies hosting platforms behind CDNs, expands DNS and ASN coverage for major infrastructure providers, and adds missing DNS/email/edge platforms. Live DNS, HTTP header, and BGP/ASN verification against public domains also uncovered two incorrect ASNs in existing provider files (`render.json` and `railway.json`) and updated signals for Deno Deploy and Porkbun.

## Design

All changes follow `providers/schema.json` with zero cross-provider pattern or ASN collisions, and regenerate `src/providers/generated.ts` via `npm run providers:build`.

### Batch 1 (TJ-2110): Platform Edge Signals Behind CDNs (#31, #32, #33)
- **Render (`providers/render.json`, #31):** Add `cdn` block (`X-Render-Origin-Server: *`, `Rndr-Id: *`, `*.onrender.com`, `is_platform: true`), correct `hosting.asns` from `397086` (Vault Host, unannounced) to `397273` (`RENDER`), and set `verification_domains: ["render.com", "dashboard.render.com"]`.
- **Railway (`providers/railway.json`, #32):** Add `cdn` block (`Server: railway-*`, `X-Railway-Edge: *`, `X-Railway-Request-Id: *`, `*.up.railway.app`, `is_platform: true`), correct `hosting.asns` from `399561` (Right Connection Inc.) to `400940` (`RAILWAY`), and set `verification_domains: ["railway.com", "docs.railway.com"]`.
- **Fly.io (`providers/fly_io.json`, #33):** Add `cdn` block (`Server: Fly/*`, `Fly-Request-Id: *`, `Via: *fly.io*`, `*.fly.dev`, `is_platform: true`), keep `hosting.asns: [40509]` and `verification_domains: ["fly.io"]`.

### Batch 2 (TJ-2111): Edge & CMS Platforms (#37, #38, #40)
- **Squarespace (`providers/squarespace.json`, #37):** Add `cdn` block (`Server: Squarespace`, `X-ContextId: *`, `ext-cust.squarespace.com`, `ext-sq.squarespace.com`, `is_platform: true`), `hosting` (`asns: [53831]`, `is_platform: true`), `priority: 96`, and `verification_domains: ["squarespace.com"]` while preserving `thirdparty.scripts`.
- **Cloudflare Pages (`providers/cloudflare_pages.json`, #38):** Create `cloudflare_pages.json` (`priority: 94`, `cdn.cnames: ["*.pages.dev"]`, `is_platform: true`). Omit `verification_domains` because Cloudflare flattens CNAMEs on Cloudflare DNS zones and only external-DNS custom subdomains expose a `*.pages.dev` CNAME. Do not create `cloudflare_workers.json`: Workers forbids custom-domain CNAMEs, emits no unique HTTP headers, and shares `AS13335` with all Cloudflare edge traffic.
- **Deno Deploy (`providers/deno_deploy.json`, #40):** Create `deno_deploy.json` (`priority: 95`, `cdn` headers `Server: deploy*`, `X-Deno-Trace-Id: *`, `X-Deno-Ray: *`, `Via: *deno-cluster.net`, `cnames: ["*.deno.dev"]`, `is_platform: true`; `hosting` `asns: [15329]`, `is_platform: true`; `verification_domains: ["deno.com", "fresh.deno.dev"]`).

### Batch 3 (TJ-2112): Infrastructure, DNS, and CDN Expansions (#30, #34, #35)
- **Bunny.net (`providers/bunnycdn.json`, #30):** Add `dns.patterns: ["*.bunny.net"]`, extra `cdn.headers` (`CDN-RequestId`, `CDN-ProxyVer`, `CDN-EdgeStorageId`), and `hosting` (`asns: [200325]`, `is_cdn_edge: true`), keeping `verification_domains: ["bunny.net"]`.
- **Hetzner (`providers/hetzner.json`, #34):** Expand `dns.patterns` to include `*.hetzner.de`, `*.your-server.de`, `*.first-ns.de`, `*.second-ns.de`, `*.second-ns.com`; expand `hosting.asns` to `[24940, 213230, 212317, 215859]`; add `verification_domains: ["hetzner.com"]`.
- **OVH (`providers/ovh.json`, #35):** Expand `dns.patterns` to include `*.ovh.ca`, `*.anycast.me`; expand `hosting.asns` to `[16276, 35540]`; add `verification_domains: ["ovhcloud.com"]`.

### Batch 4 (TJ-2113): New DNS and Email Providers (#29, #39)
- **Porkbun (`providers/porkbun.json`, #29):** Create `porkbun.json` with `dns.patterns: ["*.ns.porkbun.com"]` and `verification_domains: ["porkbun.design"]` (`porkbun.com` itself uses Route 53).
- **Migadu (`providers/migadu.json`, #39):** Create `migadu.json` with `email.mx_patterns: ["*.migadu.com"]` and `verification_domains: ["migadu.com"]`.

## Verification Criteria

- Unit tests in `test/providers/match.test.ts` and `test/scanner-accuracy.test.ts` cover all new headers, CNAMEs, DNS patterns, MX patterns, ASNs, and platform-behind-Cloudflare classification.
- `npm run providers:build`, `npm run providers:validate`, `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run build`, and `npm run build:ext` all pass.
- Live `npm run providers:verify` passes for all 10 providers with `verification_domains`.
