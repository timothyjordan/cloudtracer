# TJ-182: GA4 Telemetry Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace PostHog with Google Analytics 4 (GA4) across CloudTracer's CLI, Chrome extension, website (`cloudtracer.dev`), privacy documentation, and release CI using Measurement ID `G-YQMKQ9JJF1`.

**Architecture:** The CLI and Chrome extension share a Node-free GA4 Measurement Protocol adapter (`src/telemetry/adapters/ga4-mp.ts`) with build-time injected `GA4_MEASUREMENT_ID` and `GA4_MP_API_SECRET` (falling back to noop when unset). The static website (`docs/`) loads a shared, privacy-hardened `docs/analytics.js` across all four HTML pages (`index`, `scan`, `compare`, `privacy`) with Do Not Track respect, an in-page opt-out toggle on `privacy.html`, and domain-free web scanner events in `docs/scanner.js`.

**Tech Stack:** TypeScript, Vitest, esbuild, tsup, Cloudflare Workers static assets, GitHub Actions, GA4 Measurement Protocol, GA4 `gtag.js`.

**Spec:** `docs/superpowers/specs/2026-12-11-tj-182-ga4-telemetry-design.md`

## Global Constraints

- Shared core under `src/telemetry/` (except `providers/node.ts` and `cli.ts`) must not import `node:*`.
- No scanned domain, tab URL, scan result, page content, or raw error message may ever leave the device on any surface.
- Unconfigured builds (missing `GA4_MEASUREMENT_ID` or `GA4_MP_API_SECRET`) must select `createNoopAdapter()` and issue zero network requests.
- GA4 reserved event name `"error"` must be renamed to `"scan_error"`.
- GA4 Measurement Protocol payloads must contain flat primitive params (`resolved` flattened to `resolved_scanners` and `resolved_count`), `session_id`, `engagement_time_msec: 1`, and `keepalive: true` on `fetch`.
- Markdown mirrors (`docs/*.md`, `docs/llms.txt`, `docs/AGENTS.md`) must never include analytics scripts.
- Use plain, direct English with no em dashes or spaced hyphens as sentence punctuation.

## Review Focus

- **Empty `resolved` array on `scan_completed`:** When zero scanners resolve (`resolved: []`), `ga4-mp.ts` must still emit `resolved_count: 0` and omit or emit empty `resolved_scanners: ""` cleanly without throwing or emitting `"undefined"`.
- **Reserved event name `"error"` regression:** Any caller or test sending the old `"error"` event name must be updated to `"scan_error"`, and `serializeEvent` must enforce the `kind` allowlist on `"scan_error"`.
- **Boolean parameters in GA4 MP:** `dry_run` and `force` on `cli_command_invoked` must serialize cleanly as GA4-compatible string literals (`"true"` / `"false"`) rather than being dropped or malformed.
- **Website local/preview hostname leak and unavailable `localStorage`:** `docs/analytics.js` must no-op on `localhost` / preview hosts and must not throw in Safari private mode or restricted environments where `localStorage` throws on read/write.
- **Privacy policy consistency across HTML and Markdown mirrors:** `docs/privacy.html` and `docs/privacy.md` must both name Google Analytics 4, accurately describe `_ga` first-party cookies and the in-page opt-out control, and contain zero stale PostHog or cookieless claims.

---

### Task 1: Shared Telemetry Core GA4 Measurement Protocol Adapter

**Files:**
- Create: `src/telemetry/adapters/ga4-mp.ts`
- Delete: `src/telemetry/adapters/posthog.ts`
- Modify: `src/telemetry/types.ts`
- Modify: `src/telemetry/serialize.ts`
- Modify: `src/telemetry/index.ts`
- Modify: `src/cli.ts`
- Modify: `test/telemetry/specs/telemetry.spec.md`
- Modify: `test/telemetry/telemetry.test.ts`

**Interfaces:**
- Produces:
  - `createGa4MpAdapter(opts: Ga4MpAdapterOptions): TelemetryAdapter`
  - `TelemetryBuildConfig = { measurementId?: string; apiSecret?: string }`
  - `selectAdapter(config: TelemetryBuildConfig, deps?: { fetchImpl?: FetchImpl; timeoutMs?: number }): TelemetryAdapter`
  - `TelemetryEvent` variant `{ name: "scan_error"; props: { surface: Surface; kind: ErrorKind } }`

- [ ] **Step 1: Update `test/telemetry/specs/telemetry.spec.md` and `test/telemetry/telemetry.test.ts` for GA4 MP and `scan_error`**
  - Cover `createGa4MpAdapter` URL (`https://www.google-analytics.com/mp/collect?measurement_id=...&api_secret=...`), `debug: true` URL (`/debug/mp/collect`), JSON payload (`client_id`, `events[0].name`, `events[0].params.session_id`, `events[0].params.engagement_time_msec === 1`), flattening `resolved: ["dns", "cdn"]` -> `resolved_scanners: "dns,cdn"` and `resolved_count: 2`, empty `resolved: []` -> `resolved_count: 0`, boolean param flattening (`dry_run: true` -> `"true"`), `keepalive: true`, timeout abort, rejected fetch swallowing, non-2xx swallowing, `selectAdapter` requiring both `measurementId` and `apiSecret`, and `serializeEvent` handling `"scan_error"`.
- [ ] **Step 2: Run unit tests to verify they fail**
  - Run: `npx vitest run test/telemetry/telemetry.test.ts`
- [ ] **Step 3: Implement `src/telemetry/adapters/ga4-mp.ts`, update core files and `src/cli.ts`, remove `src/telemetry/adapters/posthog.ts`**
- [ ] **Step 4: Run all telemetry tests, lint, and typecheck**
  - Run: `npx vitest run test/telemetry/ && npm run typecheck`
- [ ] **Step 5: Commit atomically referencing Linear sub-issue**

---

### Task 2: Build-Time Injection for CLI, Chrome Extension, and Release Workflow

**Files:**
- Modify: `tsup.config.ts`
- Modify: `src/telemetry/cli.ts`
- Modify: `extension/build.mjs`
- Modify: `extension/src/telemetry.ts`
- Modify: `.github/workflows/release.yml`

**Interfaces:**
- Consumes: `selectAdapter({ measurementId, apiSecret })` from `src/telemetry/index.ts`.
- Produces:
  - Build defines `__GA4_MEASUREMENT_ID__` and `__GA4_MP_API_SECRET__` in `tsup.config.ts` and `extension/build.mjs`.
  - CI env injection in `.github/workflows/release.yml` using `vars.GA4_MEASUREMENT_ID` and `secrets.GA4_MP_API_SECRET` on both `publish-npm` and `publish-extension` build steps.

- [ ] **Step 1: Update `tsup.config.ts`, `src/telemetry/cli.ts`, `extension/build.mjs`, `extension/src/telemetry.ts`**
- [ ] **Step 2: Update `.github/workflows/release.yml` build steps**
- [ ] **Step 3: Verify builds (both unconfigured noop and with sample env vars) and run unit tests**
  - Run: `npm run lint && npm run typecheck && npm run build && npm run build:ext && npm run test:unit`
- [ ] **Step 4: Commit atomically referencing Linear sub-issue**

---

### Task 3: Website GA4 Script (`docs/analytics.js`), All Four HTML Pages, and Web Scanner Instrumentation

**Files:**
- Create: `docs/analytics.js`
- Modify: `docs/index.html`
- Modify: `docs/scan.html`
- Modify: `docs/compare.html`
- Modify: `docs/privacy.html`
- Modify: `docs/scanner.js`
- Create: `test/telemetry/web-analytics.test.ts`

**Interfaces:**
- Produces:
  - `docs/analytics.js` (Measurement ID `G-YQMKQ9JJF1`, guards on empty ID, hostname `cloudtracer.dev` / `www.cloudtracer.dev`, DNT, `localStorage["cloudtracer:ga-opt-out"] === "1"`).
  - Global `window.cloudtracerTrack(name, params)` helper stamping `surface: "web"`.
  - Pure testable helpers exposed safely for Vitest (`categorizeSection`, `classifyOutboundDestination`, `shouldLoadAnalytics`, `initAnalytics`, `initPrivacyToggle`).
  - Domain-free events in `docs/scanner.js`: `web_scan_completed` (`duration`, `resolved_count`), `web_scan_error` (`error_class`), `web_scan_copy_json` (`{}`).

- [ ] **Step 1: Write failing unit tests in `test/telemetry/web-analytics.test.ts`**
  - Cover production hostname guard (loads on `cloudtracer.dev`, skips on `localhost` / preview), DNT guard (`"1"`, `"yes"`), `localStorage` opt-out guard (including throwing `localStorage` gracefully), empty Measurement ID guard, `categorizeSection` for all routes, `classifyOutboundDestination` for `github`, `npm`, `chrome_web_store`, `other`, `cloudtracerTrack` no-op when `gtag` absent, and privacy toggle persistence.
- [ ] **Step 2: Run test to verify failure**
  - Run: `npx vitest run test/telemetry/web-analytics.test.ts`
- [ ] **Step 3: Implement `docs/analytics.js` and wire into `docs/index.html`, `docs/scan.html`, `docs/compare.html`, `docs/privacy.html`, and `docs/scanner.js`**
- [ ] **Step 4: Run tests and verify zero PostHog script remnants in `docs/*.html`**
  - Run: `npx vitest run test/telemetry/web-analytics.test.ts`
- [ ] **Step 5: Commit atomically referencing Linear sub-issue**

---

### Task 4: Privacy Policy, Terminal Demo Output, and Store Listing Consistency

**Files:**
- Modify: `docs/privacy.md`
- Modify: `docs/privacy.html`
- Modify: `docs/index.md`
- Modify: `docs/index.html`
- Modify: `docs/styles.css` (if minimal styling is needed for `#ga-opt-out-toggle` button/status)
- Modify: `extension/STORE_LISTING.md`

**Interfaces:**
- Consumes: `#ga-opt-out-toggle` and `#ga-opt-out-status` DOM hooks wired by `docs/analytics.js` on `docs/privacy.html`.

- [ ] **Step 1: Update `docs/privacy.md` and `docs/privacy.html` for GA4, `_ga` cookies, web scanner events, 14-month retention, and interactive `#ga-opt-out-toggle` control**
- [ ] **Step 2: Update terminal demo output in `docs/index.md` and `docs/index.html` (`Analytics : PostHog` -> `Analytics : Google Analytics`)**
- [ ] **Step 3: Update Remote code optional detail note in `extension/STORE_LISTING.md`**
- [ ] **Step 4: Run full verification suite**
  - Run: `npm run providers:validate && npm run lint && npm run typecheck && npm run build && npm run build:ext && npm run test:unit`
- [ ] **Step 5: Verify no unintended PostHog references remain outside `providers/posthog.json`, `src/providers/generated.ts`, `CHANGELOG.md`, and historical specs**
- [ ] **Step 6: Commit atomically referencing Linear sub-issue**
