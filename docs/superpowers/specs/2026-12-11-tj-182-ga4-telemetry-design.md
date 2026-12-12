# TJ-182: Migrate Telemetry to Google Analytics 4 (GA4)

**Date:** 2026-12-11
**Issue:** TJ-182
**Branch:** `timothy/tj-182-add-telemetry`

## Intent and Why

CloudTracer currently ships anonymous, opt-out telemetry backed by PostHog across the CLI, Chrome extension, and `cloudtracer.dev` (built in TJ-1907 through TJ-1912). All projects are being consolidated onto Google Analytics 4 (GA4), following the same pattern already proven in `timothyjordan/a14y`.

Migrating to GA4 puts website, CLI, and Chrome extension product metrics into one GA4 property while keeping CloudTracer's strict no-domain privacy guarantee and avoiding any Chrome Web Store re-disclosure or permission changes.

## Goals, Non-Goals, and Anti-Goals

### Goals
- Replace the PostHog adapter in the shared telemetry core with a GA4 Measurement Protocol adapter (`createGa4MpAdapter`) used by both the CLI and the Chrome extension.
- Replace the inline PostHog snippets on `cloudtracer.dev` with a shared, privacy-hardened `gtag.js` script (`docs/analytics.js`) loaded on all four HTML pages (`index.html`, `scan.html`, `compare.html`, `privacy.html`), matching `a14y.dev`.
- Instrument anonymous web scanner events (`docs/scanner.js`) and install-command / outbound clicks without ever transmitting a scanned domain or scan result.
- Update `docs/privacy.md` and `docs/privacy.html` accurately for GA4, `_ga` first-party cookies on the website, and an in-page website opt-out toggle.
- Wire `GA4_MEASUREMENT_ID` and `GA4_MP_API_SECRET` into `.github/workflows/release.yml` so official npm and Chrome Web Store releases carry telemetry config while local/fork builds stay silent (noop).

### Non-Goals
- Changing Chrome Web Store permissions (`activeTab`, `storage`, `<all_urls>`), data usage categories (`User activity = Yes`, `Web browsing activity = No`), or store listing description.
- Adding telemetry to markdown mirrors (`docs/*.md`, `docs/llms.txt`, `docs/AGENTS.md`).
- Replacing the Chrome Web Store's built-in "Additional metrics -> Opt in to Google Analytics" listing property (that tracks pre-install store listing views and UTM installs separately).

### Anti-Goals
- Sending any scanned domain, tab URL, scan result, page content, or raw error message on any surface.
- Letting a telemetry failure, missing config, or timeout break or slow down a scan or block popup rendering.
- Polling or loading remote code (`gtag.js`) inside the Chrome extension (violates Manifest V3).
- Leaving stale "PostHog" or "cookieless" claims in the live privacy policy after switching to `gtag.js`.

## Constraints

- **Node-free shared core:** `src/telemetry/` (except `src/telemetry/providers/node.ts` and `src/telemetry/cli.ts`) must not import `node:*` so it bundles cleanly into the Chrome extension.
- **No-domain guarantee enforced in code:** Keep the typed closed-union event catalogue (`src/telemetry/types.ts`) and runtime allowlist serializer (`src/telemetry/serialize.ts`).
- **GA4 Measurement Protocol requirements:**
  - `"error"` is a reserved event name in GA4 and is silently dropped; rename the CLI scan error event from `"error"` to `"scan_error"`.
  - GA4 MP event parameters must be flat primitives (strings or numbers); arrays such as `resolved: ScannerName[]` must be serialized into primitive params (`resolved_scanners` comma-joined string and `resolved_count` number) before sending.
  - Attach `session_id` and `engagement_time_msec: 1` to every MP event so events appear in GA4 Realtime and active-user reports.
  - Keep `keepalive: true` on `fetch` because CloudTracer's extension has no background service worker and events must survive popup close.
- **Unconfigured builds stay silent:** When `GA4_MEASUREMENT_ID` or `GA4_MP_API_SECRET` is absent (local builds, forks, tests), `selectAdapter` returns `createNoopAdapter()` and zero network calls occur.

## Approaches Considered

For the **CLI and Chrome extension**, there is one viable GA4 path: GA4 Measurement Protocol over HTTPS POST (`https://www.google-analytics.com/mp/collect`), matching Google's MV3 guidance and `timothyjordan/a14y`.

For **`cloudtracer.dev` (website)**, two approaches were evaluated:

1. **Cookieless Cloudflare Worker relay -> GA4 Measurement Protocol:** Pages beacon events to a new `/api/t` Worker endpoint that forwards to `/mp/collect` with a daily-rotating server-side `client_id`. Stays 100% cookieless and keeps `gtag.js` off the page, at the cost of losing automatic GA4 device/browser/geo enrichment and diverging from `a14y.dev`.
2. **Standard `gtag.js` matching `a14y.dev` (Selected):** Load `gtag.js` across all four HTML pages via a shared `docs/analytics.js` with `anonymize_ip: true`, `allow_google_signals: false`, `allow_ad_personalization_signals: false`, DNT respect, and an in-page `localStorage` opt-out toggle on `privacy.html`. Trade-off: sets first-party `_ga` cookies on the website, so the privacy policy drops the "cookieless" claim and adds the in-page opt-out control.

**Picked:** Approach 2, for full GA4 web reporting, 1:1 parity with `a14y.dev`, and zero impact on Chrome Web Store disclosures.

## Detailed Design

### 1. Shared Telemetry Core (`src/telemetry/`)

- **Adapter (`src/telemetry/adapters/ga4-mp.ts`):**
  - Replaces `src/telemetry/adapters/posthog.ts`.
  - Exports `createGa4MpAdapter(opts: Ga4MpAdapterOptions): TelemetryAdapter`:
    - `measurementId: string`
    - `apiSecret: string`
    - `endpoint?: string` (defaults to `"https://www.google-analytics.com"`)
    - `debug?: boolean` (uses `/debug/mp/collect` when true, `/mp/collect` otherwise)
    - `fetchImpl?: FetchImpl`
    - `timeoutMs?: number` (defaults to `3000`)
    - `sessionId?: string` (defaults to a per-adapter-instance numeric timestamp string)
  - POSTs to `${endpoint}${path}?measurement_id=${encodeURIComponent(measurementId)}&api_secret=${encodeURIComponent(apiSecret)}` with `Content-Type: application/json`, `keepalive: true`, and `AbortController` timeout.
  - Payload shape:
    ```json
    {
      "client_id": "<distinctId>",
      "events": [
        {
          "name": "<event.name>",
          "params": {
            "surface": "cli",
            "session_id": "<sessionId>",
            "engagement_time_msec": 1,
            "...flattened allowlisted props..."
          }
        }
      ]
    }
    ```
  - Parameter flattening for GA4 MP compatibility:
    - Primitive values (`string`, `number`) pass through directly.
    - Booleans (`dry_run`, `force`) convert to `1` / `0` (or `"true"` / `"false"`; `1` / `0` is standard GA4 numeric param style and works cleanly in GA4 custom metrics/dimensions; builder call: use `"true"` / `"false"` or `1` / `0` consistently and test it).
    - String arrays (currently `resolved: ScannerName[]`) serialize into `resolved_scanners` (comma-joined string, e.g. `"dns,cdn,hosting"`) and `resolved_count` (integer count).
  - Swallows all network errors and non-2xx responses; `flush()` awaits `Promise.allSettled([...inFlight])`.
- **Event catalogue (`src/telemetry/types.ts`, `src/telemetry/serialize.ts`):**
  - Rename event `"error"` -> `"scan_error"` (and update `src/cli.ts` caller).
  - Update `TelemetryBuildConfig` to `{ measurementId?: string; apiSecret?: string }`.
- **Adapter selection (`src/telemetry/index.ts`):**
  - `selectAdapter(config, deps)` returns `createNoopAdapter()` unless both `config.measurementId` and `config.apiSecret` are non-empty strings.
  - Export `createGa4MpAdapter` instead of `createPostHogAdapter`.

### 2. Build-Time Injection & Release Workflow

- **CLI (`tsup.config.ts`, `src/telemetry/cli.ts`):**
  - Inject `__GA4_MEASUREMENT_ID__` from `process.env.GA4_MEASUREMENT_ID ?? ""` and `__GA4_MP_API_SECRET__` from `process.env.GA4_MP_API_SECRET ?? ""`.
- **Chrome Extension (`extension/build.mjs`, `extension/src/telemetry.ts`):**
  - Inject `__GA4_MEASUREMENT_ID__` and `__GA4_MP_API_SECRET__` via esbuild `define`.
  - Keep existing `chrome.storage.local` keys (`telemetryEnabled`, `telemetryNoticeShown`, `telemetryDistinctId`) so existing users' opt-out preferences and anonymous IDs carry over seamlessly without re-showing the first-run notice.
- **Release CI (`.github/workflows/release.yml`):**
  - Pass `GA4_MEASUREMENT_ID: ${{ vars.GA4_MEASUREMENT_ID }}` and `GA4_MP_API_SECRET: ${{ secrets.GA4_MP_API_SECRET }}` into the build steps (`npm run build` and `npm run build:ext`) in both `publish-npm` and `publish-extension` jobs.

### 3. Website Analytics (`docs/analytics.js` and HTML pages)

- **GA4 Property:** Property ID `569389379`, Web Stream ID `16532628652`, Measurement ID `G-YQMKQ9JJF1` (Google Signals off, Ads Personalization off, 14-month retention).
- **Shared script (`docs/analytics.js`):**
  - Holds `GA4_MEASUREMENT_ID = "G-YQMKQ9JJF1"` (public GA4 Measurement ID; empty string no-ops safely).
  - Guards:
    1. If `GA4_MEASUREMENT_ID` is empty, exit without loading `gtag.js`.
    2. Only load on production hostnames (`cloudtracer.dev`, `www.cloudtracer.dev`), preventing local dev/fork traffic from hitting production GA4.
    3. Respect Do Not Track (`navigator.doNotTrack === "1" || "yes"` or `window.doNotTrack === "1"`).
    4. Respect `localStorage.getItem("cloudtracer:ga-opt-out") === "1"`.
  - Loads `https://www.googletagmanager.com/gtag/js?id=<id>` asynchronously and runs:
    ```js
    gtag("js", new Date());
    gtag("config", measurementId, {
      anonymize_ip: true,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      cookie_flags: "SameSite=None;Secure",
    });
    ```
  - Emits `docs_section_view` (`section`: `home` | `scan` | `compare` | `privacy` | `other`, `surface: "web"`).
  - Delegated `outbound_click` listener (`destination`: `github` | `npm` | `chrome_web_store` | `other`, `surface: "web"`).
  - Exposes `window.cloudtracerTrack(name, params)` (safe no-op when `window.gtag` is absent).
- **HTML pages (`docs/index.html`, `docs/scan.html`, `docs/compare.html`, `docs/privacy.html`):**
  - Remove inline PostHog script blocks from `docs/index.html` and `docs/privacy.html`.
  - Include `<script src="analytics.js" defer></script>` on all four HTML pages.
  - Update the copy-button handler in `docs/index.html` from `window.posthog?.capture(...)` to `window.cloudtracerTrack?.("install_command_copied", { command })`.
- **Web scanner (`docs/scanner.js`):**
  - Call `window.cloudtracerTrack?.(...)` with strictly domain-free parameters:
    - `web_scan_completed`: `{ duration, resolved_count }` (same coarse duration bucket `<1s`, `1-3s`, `3-10s`, `>10s`).
    - `web_scan_error`: `{ error_class }` (`invalid_input`, `rate_limited`, `network`, `server`, `other`).
    - `web_scan_copy_json`: `{}`.
- **In-page opt-out control (`docs/privacy.html`):**
  - Add a toggle button (`#ga-opt-out-toggle`) with accessible status text (`aria-live="polite"`) that reads/writes `localStorage["cloudtracer:ga-opt-out"]` (`"1"` when disabled), matching `a14y.dev/privacy/`.

### 4. Privacy Policy, Docs, and Store Listing Consistency

- **`docs/privacy.md` and `docs/privacy.html`:**
  - Replace PostHog with **Google Analytics 4** (link to `https://policies.google.com/privacy` and `https://support.google.com/analytics/answer/6004245`; state Google Signals and ad personalization are off, 14-month retention, and GA4 does not log/store full IP addresses).
  - Update website analytics description: list page views/referrers, install command copies, outbound clicks, and anonymous web scanner events (never the scanned domain or results); disclose `_ga` first-party cookies; document DNT, the in-page opt-out button on `/privacy.html`, and Google's opt-out browser add-on.
  - Keep CLI and Chrome extension sections intact (same opt-out mechanisms, same no-domain guarantee, random device ID in local config / `chrome.storage.local`).
  - Update "Last updated" date.
- **`docs/index.html` and `docs/index.md`:**
  - Update the terminal demo block so `cloudtracer.dev`'s Third-Party Services line reflects `Google Analytics` instead of `PostHog`.
- **`extension/STORE_LISTING.md`:**
  - Update the optional Remote code detail note to cite Google Analytics 4 Measurement Protocol (no dashboard checkbox, permission, or listing copy changes required).

## Left to the Builder

- Exact boolean serialization format in `ga4-mp.ts` (`1`/`0` vs `"true"`/`"false"`) and helper structure for testing `docs/analytics.js` in Vitest.
- Updating `test/telemetry/specs/telemetry.spec.md` and rewriting PostHog unit tests to verify GA4 MP URLs, query parameters, payload flattening, `scan_error` naming, `session_id` / `engagement_time_msec`, and `keepalive: true`.

## Verification Strategy

- Update `test/telemetry/specs/telemetry.spec.md` and run `npm run test:unit` covering:
  - `createGa4MpAdapter`: endpoint URL, query params (`measurement_id`, `api_secret`), body (`client_id`, `events`, `session_id`, `engagement_time_msec`), `resolved` array flattening, `keepalive: true`, timeout abort, network/HTTP error swallowing, `debug` mode endpoint.
  - `selectAdapter`: noop when either `measurementId` or `apiSecret` is missing; active adapter when both present.
  - `serializeEvent`: `scan_error` handling, no-domain allowlist invariants.
  - CLI & extension telemetry suites: existing opt-out, DNT, CI, notice, and `chrome.storage.local` invariants remain green.
  - Website analytics helper unit tests (`docs/analytics.js`): DNT opt-out, `localStorage` opt-out, non-production hostname guard, empty Measurement ID guard, outbound click destination bucketing, privacy toggle persistence.
- Run full pre-commit gates: `npm run lint`, `npm run typecheck`, `npm run build`, `npm run build:ext`, `npm run test:unit`.
- Provide an HTML preview artifact for the updated `docs/` pages (including the new opt-out toggle on `privacy.html`) per remote VM preview rules.
