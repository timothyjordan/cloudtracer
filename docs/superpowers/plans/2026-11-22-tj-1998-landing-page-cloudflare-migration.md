# TJ-1998 Implementation Plan

**Spec:** [2026-11-22-tj-1998-landing-page-cloudflare-migration.md](../specs/2026-11-22-tj-1998-landing-page-cloudflare-migration.md)
**Branch:** `timothy/tj-1998-landing-page-overhaul-and-cloudflare`

## Task Breakdown (Atomic Commits)

### Task 1: Add Cloudflare Worker, `wrangler.jsonc`, content negotiation, security headers, and `/api/scan` endpoint (TJ-1999, TJ-835)
- Create `wrangler.jsonc` configuring Cloudflare Workers + Static Assets (`./docs`).
- Create `worker/index.ts` implementing:
  - `Accept: text/markdown` content negotiation and `Link` / security / cache headers.
  - SSRF-hardened `GET /api/scan?domain=<domain>` running `runScan(domain, browserPlatform)`.
- Create `worker/tsconfig.json` and add `typecheck:worker` script to `package.json`.
- Add unit tests in `test/worker/index.test.ts`.
- Run `npm run lint && npm run typecheck && npm run test:unit`, then commit.

### Task 2: Build live web scanner page (`docs/scan.html`, `docs/scan.md`) (TJ-835)
- Create `docs/scan.html` (interactive scanner calling `/api/scan?domain=...`, progressive UI, example chips, JSON copy, deep-link `?domain=`).
- Create `docs/scan.md` markdown mirror.
- Add supporting styles in `docs/styles.css`.
- Verify and commit.

### Task 3: Publish tool comparison page (`docs/compare.html`, `docs/compare.md`) (TJ-836)
- Create `docs/compare.html` and `docs/compare.md` comparing CLI, Chrome Extension, Agent Skill, and Web Scanner with honest capability/trade-off breakdown.
- Add supporting comparison table styles in `docs/styles.css`.
- Verify and commit.

### Task 4: Overhaul `docs/index.html`, `docs/index.md`, terminal demo, and discovery files (TJ-2000, TJ-2001, TJ-1999)
- Update `docs/index.html` and `docs/index.md` with above-the-fold entry points for Chrome Extension (CWS button), Agent Skill (`npx skills add timothyjordan/cloudtracer`), CLI (`npx cloudtracer example.com`), Try Online (`/scan.html`), and Compare (`/compare.html`).
- Regenerate the terminal demo output in `docs/index.html` and `docs/index.md`.
- Update `docs/AGENTS.md` (remove GitHub Pages limitation, add all surfaces + CWS URL + `/compare` + `/scan`), `docs/llms.txt`, `docs/sitemap.xml`, and `docs/sitemap.md`.
- Run full repo checks (`providers:validate`, `lint`, `typecheck`, `build`, `build:ext`, `test:unit`), then commit and push.

### Task 5: Local preview and PR gate
- Generate a self-contained HTML preview artifact of the updated landing page for quick visual review in the Antigravity side pane, plus Cloudflare dashboard cutover instructions, and wait for sign-off before opening the PR.
