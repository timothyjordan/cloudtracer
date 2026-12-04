# TJ-2109: Provider Definitions Backlog Implementation Plan

**Parent:** TJ-2109
**Spec:** `docs/superpowers/specs/2026-12-04-tj-2109-provider-definitions-design.md`

## Tasks

1. **Commit spec and plan (TJ-2109)**
   - Add `docs/superpowers/specs/2026-12-04-tj-2109-provider-definitions-design.md` and `docs/superpowers/plans/2026-12-04-tj-2109-provider-definitions.md`.

2. **Batch 1 (TJ-2110): Render (#31), Railway (#32), Fly.io (#33)**
   - Update `providers/render.json`, `providers/railway.json`, and `providers/fly_io.json`.
   - Rebuild `src/providers/generated.ts` (`npm run providers:build`).
   - Add matcher and platform-behind-Cloudflare unit tests in `test/providers/match.test.ts` and `test/scanner-accuracy.test.ts`.
   - Validate (`providers:validate`, `lint`, `typecheck`, `test:unit`) and commit.

3. **Batch 2 (TJ-2111): Squarespace (#37), Cloudflare Pages (#38), Deno Deploy (#40)**
   - Update `providers/squarespace.json`, create `providers/cloudflare_pages.json` and `providers/deno_deploy.json`.
   - Rebuild `src/providers/generated.ts`.
   - Add matcher and platform-behind-Cloudflare unit tests.
   - Validate (`providers:validate`, `lint`, `typecheck`, `test:unit`) and commit.

4. **Batch 3 (TJ-2112): Bunny.net (#30), Hetzner (#34), OVH (#35)**
   - Update `providers/bunnycdn.json`, `providers/hetzner.json`, and `providers/ovh.json`.
   - Rebuild `src/providers/generated.ts`.
   - Add DNS, CDN header, and ASN unit tests.
   - Validate (`providers:validate`, `lint`, `typecheck`, `test:unit`) and commit.

5. **Batch 4 (TJ-2113): Porkbun (#29), Migadu (#39)**
   - Create `providers/porkbun.json` and `providers/migadu.json`.
   - Rebuild `src/providers/generated.ts`.
   - Add DNS and MX matcher unit tests.
   - Validate (`providers:validate`, `lint`, `typecheck`, `test:unit`) and commit.

6. **Live verification and PR**
   - Run `npm run providers:verify` against all 10 providers with `verification_domains`.
   - Run full `npm run build`, `npm run build:ext`, `npm run providers:validate`, `npm run lint`, `npm run typecheck`, and `npm run test:unit`.
   - Push branch, open PR closing #29-#35 and #37-#40, move Linear issues to `In Review`, wait for `roborev` and CI, then stop for user sign-off.
