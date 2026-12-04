# TJ-2082: Unified Weekly Audit

**Date:** 2026-12-03
**Issue:** TJ-2082
**Branch:** `timothy/tj-2082-weekly-audit`

## Intent and Why

CloudTracer relies on live external signals (DNS records, RDAP/WHOIS responses, HTTP headers, IP/ASN allocations, TLS certificates, MX/SPF/DMARC records, and HTML/script signatures). Over time, providers change headers, ASNs, nameservers, or endpoints, and scanner modules can silently regress.

This project establishes a single automated weekly audit in GitHub Actions that runs CloudTracer against a broad set of real-world sites and provider definitions, deterministically evaluates every scanner layer, and files actionable Linear issues (`CloudTracer` project, `Todo` state, `triage` label) whenever regressions or drift appear.

## Goals, Non-Goals, and Anti-Goals

### Goals
- Replace the narrower [.github/workflows/provider-freshness.yml](../../../.github/workflows/provider-freshness.yml) workflow with a unified weekly audit workflow covering both end-to-end scanner health and per-provider registry accuracy.
- Test all 8 scanner layers (`registration`, `dns`, `cdn`, `hosting`, `ssl`, `email`, `thirdPartyServices`, `performance`) against a curated benchmark matrix of ~25 to 35 diverse, stable real-world sites spanning major cloud/CDN/DNS/email providers, TLD types (both RDAP and WHOIS paths), IPv4/IPv6, behind-CDN origins, and third-party services.
- Expand `verification_domains` coverage across `providers/*.json` (from 8 providers today to ~25 to 30 high-signal providers).
- Evaluate results deterministically, retry transient timeouts once, and collapse widespread layer outages into a single systemic finding rather than flooding Linear with per-domain duplicates.
- When new findings are detected, file one Linear parent issue for the weekly run plus one child issue per new finding in project `CloudTracer`, state `Todo`, and label `triage`, deduplicating against already-open issues.
- Keep all evaluation, planning, formatting, and Linear payload logic pure and unit-tested offline in Vitest with zero new third-party npm dependencies.

### Non-Goals
- LLM-based root-cause analysis or automated PR generation in the weekly workflow.
- Auditing the Chrome extension UI or Cloudflare Worker landing page (this audit tests the core Node scanner and provider registry).
- Real-time alerting or sub-weekly schedules.

### Anti-Goals
- Flooding Linear with duplicate issues week after week when an existing issue is still open.
- Filing dozens of per-domain child issues when a single scanner layer (for example, RDAP or SSL) breaks globally.
- Failing on flaky third-party marketing scripts or transient single-packet network blips without retry.
- Adding new npm dependencies or extra CI API secrets beyond `LINEAR_API_KEY`.

## Constraints

- **Zero new third-party dependencies:** Use Node 20+ built-in `fetch` for Linear's GraphQL API (`https://api.linear.app/graphql`) and built-in Node modules for scripts.
- **CI secret:** Requires a `LINEAR_API_KEY` secret configured in GitHub Actions repository settings. `--dry-run` mode must work locally and in CI without requiring `LINEAR_API_KEY`.
- **Linear conventions:** Project `CloudTracer`, team resolved from project (`TJ`), workflow state `Todo`, label `triage`. Look up team, project, state, and label IDs dynamically via GraphQL rather than hardcoding UUIDs.
- **Repository gates:** Must pass `npm run providers:validate`, `npm run lint`, `npm run typecheck`, `npm run build`, and `npm run test:unit`.

## Approaches Considered

### Workflow organization
1. **Unify into one weekly audit (selected):** Evolve the existing weekly Monday workflow to run both the curated end-to-end benchmark matrix and provider `verification_domains` verification, routing all findings to Linear and retiring GitHub-issue drift reporting. Avoids maintaining two overlapping weekly jobs and two issue trackers.
2. **Add a separate weekly audit workflow (rejected):** Keep `provider-freshness.yml` opening GitHub Issues and add a second weekly workflow for Linear. Splits triage across two trackers and duplicates CI setup and scan execution.

### Evaluation method
1. **Deterministic audit + Linear reporter (selected):** Explicit per-benchmark expectations, provider layer verification, systemic layer-health thresholds, and raw scan evidence attached to each Linear child issue. Reproducible, fast (~1 to 2 minutes in CI), zero LLM cost, no extra secrets, and 100% testable offline.
2. **Deterministic audit + LLM triage enrichment (rejected):** Adds a second CI secret, ongoing LLM spend, and risk of hallucinated root causes when raw scan evidence (nameservers, headers, ASNs, MX/SPF/DMARC, SSL, errors) is already concrete for human or agent triage.

## Design

### 1. Curated Benchmark Matrix (`audit/benchmarks.json`)

A version-controlled JSON manifest defining ~25 to 35 stable, public domains chosen for broad infrastructure diversity:

- **DNS providers:** Cloudflare, Amazon Route 53, NS1, Google Cloud DNS, Azure DNS, Akamai/EdgeDNS, DNSimple, GoDaddy, and registrar-managed DNS.
- **Registration (RDAP and WHOIS):** Diverse TLDs (`.com`, `.org`, `.net`, `.dev`, `.io`, `.co.uk`, `.de`, `.gov`) exercising both RDAP and WHOIS fallback code paths.
- **CDNs and WAFs:** Cloudflare, Fastly, Akamai, Amazon CloudFront, Vercel, Netlify, Google/Cloud CDN.
- **Hosting and platforms:** AWS, Google Cloud, Microsoft Azure, DigitalOcean, GitHub Pages, Vercel, Netlify, Cloudflare Workers/Pages, Fly.io or Render, including both IPv4/IPv6 dual-stack and behind-CDN detection.
- **Email:** Google Workspace, Microsoft 365, ProtonMail, Fastmail, Proofpoint/Mimecast, verifying MX records, provider match, SPF, and DMARC.
- **SSL/TLS:** Multiple certificate authorities (Let's Encrypt, DigiCert, Google Trust Services, Amazon, Sectigo/Cloudflare) with valid, non-expired certificates.
- **Third-party and frameworks:** Stable first-party or high-confidence signals (for example Stripe, Shopify, Sentry, Algolia, Next.js) tested only where they are core to the target domain rather than fragile ad pixels.
- **Performance:** Positive numeric timings (`dnsResolutionMs`, `tlsHandshakeMs`, `ttfbMs`, `totalResponseMs`) within a generous sanity ceiling (default `15000` ms).

#### Benchmark entry schema

```json
{
  "version": 1,
  "benchmarks": [
    {
      "domain": "cloudtracer.dev",
      "description": "Cloudflare DNS + CDN + GitHub Pages origin",
      "tags": ["dns:cloudflare", "cdn:cloudflare", "tld:dev", "rdap"],
      "expect": {
        "requiredLayers": ["registration", "dns", "cdn", "hosting", "ssl", "performance"],
        "dns": { "provider": "Cloudflare", "minNameservers": 2 },
        "registration": { "requireRegistrar": true, "source": "rdap" },
        "cdn": { "includes": ["Cloudflare"] },
        "hosting": { "requireIpv4": true, "requireAsn": true },
        "ssl": { "requireValid": true, "minDaysUntilExpiry": 1 },
        "email": { "provider": "Google Workspace", "requireMx": true, "requireSpf": true, "requireDmarc": true },
        "thirdParty": { "includes": ["Stripe"] },
        "performance": { "maxTotalMs": 15000 }
      }
    }
  ]
}
```

Every sub-object inside `expect` is optional; a benchmark asserts only the fields it declares. A manifest validation function (`validateBenchmarks`) runs in unit tests and CI so malformed entries or unknown keys fail fast.

### 2. Expanded Provider Registry Verification

- Keep `scripts/verify-providers.mjs` and `npm run providers:verify` working for focused per-provider checks and reuse its exported `evaluateProviderResult` function inside the unified audit runner.
- Expand `verification_domains` in `providers/*.json` from 8 providers to ~25 to 30 high-signal providers spanning DNS, CDN, hosting, email, third-party, and platforms.
- Deduplicate domain scans within a single weekly run: if a domain appears in both `audit/benchmarks.json` and one or more `providers/*.json` `verification_domains`, scan it once and reuse the `ScanResult` across both evaluations.

### 3. Unified Weekly Audit Runner (`scripts/weekly-audit.mjs`)

Added to `package.json` as `"audit:weekly": "node scripts/weekly-audit.mjs"`.

#### Execution
- CLI flags:
  - `--scope <all|benchmarks|providers>` (default `all`)
  - `--provider <slug>` (optional filter for provider verification)
  - `--benchmarks <path>` (default `audit/benchmarks.json`)
  - `--concurrency <n>` (default `4`)
  - `--timeout <ms>` (default `15000`)
  - `--retries <n>` (default `1`)
  - `--out <path>` (JSON report output)
  - `--markdown-out <path>` (Markdown report output)
  - `--json` (print JSON report to stdout)
- Imports the compiled scanner (`dist/index.js`).
- Retries any domain scan that throws, times out, or misses a required layer once (configurable via `--retries`, default `1`, with a short backoff such as `1500` ms) before recording a failure.

#### Deterministic evaluation and finding classification
The runner produces a normalized `findings[]` array in the JSON report, where every finding has a stable `key`, `category`, `severity` (`failing` | `degraded`), `title`, `summary`, and structured `evidence`:

1. **Systemic layer failure (`category: "systemic_layer"`, key `layer:<layerName>`):**
   - For each of the 8 scanner layers, count how many benchmark sites expected that layer and how many failed to return it (undefined, empty, or errored).
   - If at least `3` benchmarks expected the layer and `>= 40%` of them failed on that layer, emit one `systemic_layer` finding (severity `failing`) listing all affected domains and error samples.
   - Suppress individual per-benchmark failures that are solely caused by a triggered `systemic_layer` failure so a single broken scanner does not create 30 child issues.
2. **Benchmark failure (`category: "benchmark"`, key `benchmark:<domain>`):**
   - For each benchmark domain with one or more failed assertions (after suppressing systemic layer failures), emit one finding summarizing all failed assertions for that domain plus raw scan evidence (observed registrar/source, nameservers/DNS provider, CDN/WAF, IP/ASN/hosting/platform, SSL issuer/expiry, MX/SPF/DMARC/email provider, third-party hits, and performance timings).
3. **Provider drift (`category: "provider_drift"`, key `provider:<slug>`):**
   - Evaluates each provider with `verification_domains` via `evaluateProviderResult`.
   - Emits a finding for any `failing` or `degraded` provider (missed expected layers or unrecorded ASN), unless all missed layers are already covered by a triggered `systemic_layer` finding.

#### Report outputs
- **JSON (`audit-report.json`):** Contains `generatedAt`, `scope`, `summary` (counts of domains scanned, benchmarks passing/failing, providers passing/degraded/failing, systemic layer failures, total findings), `layerHealth` (per-layer pass/fail counts and median latency), `benchmarks[]`, `providers[]`, and `findings[]`.
- **Markdown (`audit-report.md`):** Concise summary written to `$GITHUB_STEP_SUMMARY` with overall counts, per-layer health table, and flagged findings table.

### 4. Linear Issue Reporter (`scripts/report-audit-linear.mjs`)

Replaces `scripts/report-provider-drift.mjs` (GitHub Issues).

#### CLI and configuration
- Flags: `--report <audit-report.json>`, `--project <name>` (default `CloudTracer`), `--state <name>` (default `Todo`), `--label <name>` (default `triage`), `--max-items <n>` (default `15`), `--dry-run`, `--comment-existing`, `--run-url <url>` (optional GitHub Actions run link).
- Reads `LINEAR_API_KEY` from the environment. In `--dry-run` mode, if `LINEAR_API_KEY` is unset, skips live Linear queries and plans against an empty open-issues list so local verification works without credentials. When `--dry-run` is false and `LINEAR_API_KEY` is missing, exits non-zero with a clear error message.

#### Deduplication and parent/child creation
1. Queries Linear GraphQL for:
   - Project `CloudTracer` (and its team ID).
   - Workflow state `Todo` on that team.
   - Issue label `triage` (team or workspace label).
   - Open issues in project `CloudTracer` (`state.type` not in `completed`, `canceled`), fetching `id`, `identifier`, `title`, and `description`.
2. Matches each finding in `report.findings` against open issue descriptions using an embedded HTML comment marker:
   `<!-- cloudtracer-audit:<finding.key> -->`
3. Plans actions (pure function `planLinearAuditActions`, ordered by severity: `systemic_layer` first, then `failing` before `degraded`, then ASCII key):
   - If an open issue already contains the marker: `skip_existing` (optionally posting a brief comment if `--comment-existing` is set).
   - Otherwise, up to `--max-items`: `create_child`.
   - Beyond `--max-items`: `skip_capped`.
4. Execution:
   - If zero `create_child` actions are planned: do **not** create a parent issue; print summary and exit 0.
   - If one or more `create_child` actions are planned:
     - Create **one parent issue** in project `CloudTracer`, state `Todo`, label `triage`:
       - Title: `Weekly audit: YYYY-MM-DD (N issues detected)`
       - Description: Run timestamp, optional GitHub Actions run URL, layer health summary, and bullet list of findings (including counts of skipped duplicates or capped items).
     - Create **one child issue** per planned finding with `parentId` set to the parent issue ID, project `CloudTracer`, state `Todo`, and label `triage`:
       - Title: e.g., `[Weekly Audit] Systemic layer failure: registration`, `[Weekly Audit] Benchmark failure: example.com`, or `[Weekly Audit] Provider drift: Cloudflare (degraded)`.
       - Description: Embedded `<!-- cloudtracer-audit:<key> -->` marker, expected vs. observed details, raw scan evidence block, and next-step triage pointer.

### 5. GitHub Actions Workflow (`.github/workflows/weekly-audit.yml`)

- Replaces `.github/workflows/provider-freshness.yml`.
- Schedule: `cron: '0 15 * * 1'` (Mondays at 07:00 PST / 15:00 UTC; 08:00 PDT during daylight saving) plus `workflow_dispatch` with inputs:
  - `scope`: choice (`all`, `benchmarks`, `providers`), default `all`
  - `provider`: optional provider slug filter
  - `max_items`: string, default `'15'`
  - `dry_run`: boolean, default `false`
- Permissions: `contents: read` (minimal; no longer needs `issues: write` or `pull-requests: read`).
- Concurrency group: `weekly-audit`, `cancel-in-progress: false`.
- Steps:
  1. Checkout and setup Node 20 with npm cache.
  2. `npm ci`, `npm run providers:validate`, `npm run build`.
  3. Run `node scripts/weekly-audit.mjs --out audit-report.json --markdown-out audit-report.md ...` and append `audit-report.md` to `$GITHUB_STEP_SUMMARY`.
  4. Upload `audit-report.json` and `audit-report.md` as workflow artifacts (`retention-days: 14`).
  5. Run `node scripts/report-audit-linear.mjs --report audit-report.json --max-items "$MAX_ITEMS" --run-url "${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}"` (with `--dry-run` when requested) using `LINEAR_API_KEY: ${{ secrets.LINEAR_API_KEY }}`.

### 6. Cleanup of Superseded Files

- Remove `.github/workflows/provider-freshness.yml` (replaced by `.github/workflows/weekly-audit.yml`).
- Remove `scripts/report-provider-drift.mjs` and `test/scripts/report-provider-drift.test.ts` (replaced by `scripts/report-audit-linear.mjs` and `test/scripts/report-audit-linear.test.ts`).
- Keep `scripts/verify-providers.mjs` and `test/scripts/verify-providers.test.ts` intact, as the unified runner reuses `evaluateProviderResult` and developers can still run `npm run providers:verify -- --provider <slug>` locally.

## Verification Strategy

- **Offline unit tests (Vitest):**
  - `test/scripts/weekly-audit.test.ts`: benchmark manifest validation, per-layer assertion evaluation, transient retry logic, domain scan deduplication across benchmarks and providers, systemic layer-failure detection and suppression of redundant benchmark/provider findings, Markdown/JSON report formatting.
  - `test/scripts/report-audit-linear.test.ts`: deduplication against open Linear issues via marker, parent-only-when-new-findings rule, `--max-items` cap, ordering (`systemic_layer` -> `failing` -> `degraded`), parent/child issue formatting, `--dry-run` behavior, and GraphQL client error handling with mocked `fetch`.
- **Live dry-run verification:** Run `npm run audit:weekly -- --out /tmp/audit-report.json --markdown-out /tmp/audit-report.md` followed by `node scripts/report-audit-linear.mjs --report /tmp/audit-report.json --dry-run` against the real internet (confirming all ~25 to 35 benchmarks and expanded `verification_domains` pass live and that no spurious findings are generated).
- **Repo gates:** `npm run providers:validate`, `npm run lint`, `npm run typecheck`, `npm run build`, `npm run test:unit`.

## Left to the Builder

- Selecting and live-verifying the exact ~25 to 35 domains in `audit/benchmarks.json` and the expanded `verification_domains` in `providers/*.json` so the baseline run passes cleanly.
- Exact retry backoff timing and GraphQL pagination limits (defaulting to fetching up to 250 open issues in `CloudTracer`).
- Updating `README.md` or `CONTRIBUTING.md` references if any point to `provider-freshness.yml` or `report-provider-drift.mjs`.
