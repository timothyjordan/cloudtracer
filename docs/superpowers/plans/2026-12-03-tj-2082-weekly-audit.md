# TJ-2082 Unified Weekly Audit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a unified weekly GitHub Actions audit that runs CloudTracer against a curated benchmark matrix and expanded provider `verification_domains`, deterministically evaluates all 8 scanner layers, and files deduplicated Linear parent and child issues (`CloudTracer`, `Todo`, `triage`).

**Architecture:** Split the audit into three pure, unit-tested ESM Node scripts (`scripts/audit-benchmarks.mjs`, `scripts/weekly-audit.mjs`, and `scripts/report-audit-linear.mjs`) plus a version-controlled benchmark manifest (`audit/benchmarks.json`), reusing `evaluateProviderResult` from `scripts/verify-providers.mjs`. Replace `.github/workflows/provider-freshness.yml` with `.github/workflows/weekly-audit.yml` (Mondays at 07:00 PST / 15:00 UTC) and retire GitHub-issue drift reporting (`scripts/report-provider-drift.mjs`).

**Tech Stack:** Node 20+ ESM (built-in `fetch`, `node:fs`, `node:path`), TypeScript/Vitest for unit tests, GitHub Actions, Linear GraphQL API (`https://api.linear.app/graphql`).

**Spec:** [docs/superpowers/specs/2026-12-03-tj-2082-weekly-audit-design.md](../specs/2026-12-03-tj-2082-weekly-audit-design.md)

## Global Constraints

- Zero new third-party npm dependencies; use Node 20+ built-in `fetch` and standard library modules only.
- Linear target: project `CloudTracer`, team resolved dynamically from project, workflow state `Todo`, label `triage`. Never hardcode Linear UUIDs.
- `--dry-run` mode in `scripts/report-audit-linear.mjs` must succeed without `LINEAR_API_KEY`; non-dry-run must exit non-zero if `LINEAR_API_KEY` is missing.
- Keep `scripts/verify-providers.mjs` and `npm run providers:verify` working intact.
- Weekly workflow schedule: `cron: '0 15 * * 1'` (Mondays at 07:00 PST / 15:00 UTC; 08:00 PDT during daylight saving), minimal permissions (`contents: read`).
- All repo gates must pass before completion: `npm run providers:validate`, `npm run lint`, `npm run typecheck`, `npm run build`, `npm run test:unit`.
- Plain, direct English in docs, comments, issue templates, and commits; no em dashes or spaced hyphens as sentence punctuation.

## Review Focus

1. **Systemic threshold below minimum sample size (`< 3` benchmarks expecting a layer):** If only 2 benchmarks expect a layer and both fail (100%), emit individual `benchmark` findings rather than a `systemic_layer` finding (tested in Task 2).
2. **Mixed benchmark failure during a systemic layer outage:** If `registration` triggers a `systemic_layer` failure and a benchmark fails both `registration` and `cdn`, suppress only the `registration` failure and still emit the `benchmark` finding for `cdn` (tested in Task 2).
3. **Linear GraphQL HTTP 200 with `errors[]`:** `createLinearClient` must throw a descriptive error containing the GraphQL error message whenever `payload.errors` is non-empty, even on HTTP 200 (tested in Task 3).
4. **Partial failure while creating child issues:** If a child issue mutation fails after the parent issue was created, `executeLinearAuditReport` must surface the parent identifier in the error and reject so CI flags the partial run (tested in Task 3).
5. **Missing `LINEAR_API_KEY` in dry-run vs. live mode:** `--dry-run` without `LINEAR_API_KEY` must plan offline against an empty open-issues list and exit 0; live mode without `LINEAR_API_KEY` must fail before making network calls (tested in Task 3).

---

### Task 1: Benchmark Manifest Schema, Evaluator, and Curated Suite

**Files:**
- Create: `scripts/audit-benchmarks.mjs`
- Create: `audit/benchmarks.json`
- Test: `test/scripts/audit-benchmarks.test.ts`

**Interfaces:**
- Consumes: `ScanResult` shape from `src/types.ts` (via runtime objects passed to evaluator).
- Produces:
  - `validateBenchmarksManifest(manifest: unknown): { valid: boolean; errors: string[] }`
  - `loadBenchmarks(filePath?: string): BenchmarkEntry[]` (throws on invalid manifest)
  - `evaluateBenchmarkResult(benchmark: BenchmarkEntry, scanEntry: { domain: string; result: ScanResult | null; error?: string; timedOut?: boolean; durationMs?: number }): BenchmarkEvaluation`
    where `BenchmarkEvaluation` has `{ domain, description, tags, status: "passing" | "failing", ok, timedOut, error, durationMs, checkedLayers: string[], failedLayers: string[], failures: { layer: string; message: string }[], evidence: Record<string, unknown> }`
  - `DEFAULT_BENCHMARKS_PATH` (pointing to `<repo>/audit/benchmarks.json`)

- [ ] **Step 1: Write failing unit tests in `test/scripts/audit-benchmarks.test.ts`**

Cover:
1. `validateBenchmarksManifest` accepts a valid manifest (`version: 1`, unique domains, valid `expect` keys) and rejects missing `version`, duplicate domains, unknown `expect` keys, or unknown `requiredLayers` values.
2. `evaluateBenchmarkResult` returns `status: "passing"` with empty `failures` when all declared expectations match (`requiredLayers`, `registration`, `dns`, `cdn`, `hosting`, `ssl`, `email`, `thirdParty`, `performance`).
3. `evaluateBenchmarkResult` records layer-tagged failures for each missed expectation: missing required layer, wrong DNS provider, too few nameservers, missing registrar or wrong registration source, missing CDN provider, missing IPv4/IPv6/ASN/hosting provider/platform, expired or soon-expiring SSL (`daysUntilExpiry < minDaysUntilExpiry`), missing MX/SPF/DMARC or wrong email provider, missing expected third-party service, and `performance.totalResponseMs > maxTotalMs`.
4. `evaluateBenchmarkResult` marks all `requiredLayers` as `failedLayers` when `scanEntry.result` is `null` (scan threw or timed out before partial result).
5. `loadBenchmarks()` loads and validates the real `audit/benchmarks.json` manifest with at least 25 unique domains covering all 8 scanner layers.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/scripts/audit-benchmarks.test.ts`
Expected: FAIL (module `scripts/audit-benchmarks.mjs` not found).

- [ ] **Step 3: Implement `scripts/audit-benchmarks.mjs` and create `audit/benchmarks.json`**

Implement:
- `VALID_LAYERS = ["registration", "dns", "cdn", "hosting", "ssl", "email", "thirdPartyServices", "performance"]`.
- `validateBenchmarksManifest(manifest)` validating `version === 1`, non-empty `benchmarks` array, unique lowercase `domain` strings, valid `expect` keys (`requiredLayers`, `registration`, `dns`, `cdn`, `hosting`, `ssl`, `email`, `thirdParty`, `performance`), and valid layer names in `requiredLayers`.
- `loadBenchmarks(filePath = DEFAULT_BENCHMARKS_PATH)` reading JSON, running `validateBenchmarksManifest`, and throwing with joined error messages if invalid.
- `evaluateBenchmarkResult(benchmark, scanEntry)` checking each declared expectation, collecting `{ layer, message }` entries in `failures`, deduplicating `failedLayers`, and extracting concise `evidence` (registrar/source, nameservers/DNS provider, CDN/WAF names, IPv4/IPv6 counts, ASN, hosting provider/platform/behindCdn, SSL issuer/daysUntilExpiry, MX count/email provider/SPF/DMARC presence, third-party names, performance timings).
- `audit/benchmarks.json` with ~28 diverse, stable public domains spanning major DNS providers (Cloudflare, Route 53, NS1, Google Cloud DNS, Azure DNS, Akamai, DNSimple, GoDaddy), TLDs (`.com`, `.org`, `.net`, `.dev`, `.io`, `.co.uk`, `.de`, `.gov`), CDNs (Cloudflare, Fastly, Akamai, CloudFront, Vercel, Netlify), hosting/platforms (AWS, GCP, Azure, GitHub Pages, Vercel, Netlify, DigitalOcean), email stacks (Google Workspace, Microsoft 365, ProtonMail, Fastmail), SSL issuers, core third-party/framework signals, and performance ceilings (`maxTotalMs: 15000`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run test/scripts/audit-benchmarks.test.ts`
Expected: PASS (all tests green).

- [ ] **Step 5: Commit**

```bash
git add audit/benchmarks.json scripts/audit-benchmarks.mjs test/scripts/audit-benchmarks.test.ts
git commit -m "feat(audit): add benchmark manifest schema, evaluator, and curated suite"
```

---

### Task 2: Unified Weekly Audit Runner

**Files:**
- Create: `scripts/weekly-audit.mjs`
- Modify: `package.json` (add `"audit:weekly": "node scripts/weekly-audit.mjs"`)
- Test: `test/scripts/weekly-audit.test.ts`

**Interfaces:**
- Consumes:
  - `loadBenchmarks`, `evaluateBenchmarkResult`, `DEFAULT_BENCHMARKS_PATH` from `scripts/audit-benchmarks.mjs`
  - `loadProviderDefinitions`, `DEFAULT_PROVIDERS_DIR` from `scripts/build-providers.mjs`
  - `evaluateProviderResult` from `scripts/verify-providers.mjs`
- Produces:
  - `detectSystemicLayerFailures(benchmarkResults: BenchmarkEvaluation[], options?: { minBenchmarks?: number; failureRatio?: number }): SystemicLayerFinding[]` (defaults: `minBenchmarks = 3`, `failureRatio = 0.4`)
  - `buildAuditReport({ benchmarkResults, providerResults, scope, generatedAt }): AuditReport`
    where `AuditReport` contains `{ generatedAt, scope, summary, layerHealth, benchmarks, providers, findings }` and every item in `findings` has `{ key, category: "systemic_layer" | "benchmark" | "provider_drift", severity: "failing" | "degraded", title, summary, details, evidence }`
  - `formatAuditMarkdown(report: AuditReport): string`
  - `runWeeklyAudit(options): Promise<AuditReport>`
  - `parseArgs(argv: string[]): WeeklyAuditCliOptions`

- [ ] **Step 1: Write failing unit tests in `test/scripts/weekly-audit.test.ts`**

Cover:
1. `detectSystemicLayerFailures` triggers a `systemic_layer` finding (`key: "layer:registration"`, `severity: "failing"`) when `>= 3` benchmarks expect `registration` and `>= 40%` fail it.
2. **Review Focus #1:** `detectSystemicLayerFailures` does NOT trigger when only 2 benchmarks expect `email` and both fail (100% failure rate, but `< 3` minimum sample size).
3. **Review Focus #2:** `buildAuditReport` suppresses a benchmark finding when its only failure is on a triggered systemic layer, AND keeps the benchmark finding (with only the non-systemic failure) when the benchmark fails both a systemic layer and a non-systemic layer (e.g., `registration` + `cdn`).
4. `buildAuditReport` suppresses a `provider_drift` finding only when every missed layer of that provider is covered by a systemic layer failure and `newSignals` is empty; preserves `provider_drift` when `newSignals` (unrecorded ASN) or another missed layer exists.
5. `runWeeklyAudit` deduplicates domain scans when the same domain appears in both `benchmarks` and a provider's `verification_domains` (mock `scanFn` called once for the shared domain).
6. `runWeeklyAudit` retries a domain scan once (with `retryDelayMs: 0` in test) when the first attempt throws, times out, or misses a required layer, and passes if the retry succeeds.
7. `formatAuditMarkdown` renders summary counts, per-layer health table, and flagged findings table (and a clean passing message when `findings` is empty).
8. `parseArgs` parses `--scope`, `--provider`, `--benchmarks`, `--concurrency`, `--timeout`, `--retries`, `--out`, `--markdown-out`, `--json`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/scripts/weekly-audit.test.ts`
Expected: FAIL (module `scripts/weekly-audit.mjs` not found).

- [ ] **Step 3: Implement `scripts/weekly-audit.mjs` and add npm script in `package.json`**

Implement:
- `scanDomainWithRetry(scanFn, domain, { timeoutMs, retries, retryDelayMs, requiredLayers })`: wraps `scanFn` with timeout (preserving partial `onResult` like `verify-providers.mjs`), retries up to `retries` times if scan errored, timed out, or missed any `requiredLayers`.
- Shared scan cache (`Map<string, Promise<ScanEntry>>`) inside `runWeeklyAudit` so each unique domain is scanned once across both benchmark evaluation and provider verification.
- `computeLayerHealth(benchmarkResults)`: per-layer `expected`, `passed`, `failed`, `failureRate` across all 8 layers.
- `detectSystemicLayerFailures(benchmarkResults, { minBenchmarks = 3, failureRatio = 0.4 })`.
- `buildAuditReport`: maps provider layers (`dns`, `cdn`, `hosting`, `email`, `thirdparty`/`html_frameworks` -> `thirdPartyServices`, `platform_rules` -> `hosting`) to scanner layers for systemic suppression, builds normalized `findings[]` sorted deterministically (`systemic_layer`, then `benchmark`, then `provider_drift`).
- `formatAuditMarkdown(report)` and CLI entry point guarded by `fileURLToPath(import.meta.url)`.
- Add `"audit:weekly": "node scripts/weekly-audit.mjs"` to `package.json`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run test/scripts/weekly-audit.test.ts`
Expected: PASS (all tests green).

- [ ] **Step 5: Commit**

```bash
git add scripts/weekly-audit.mjs test/scripts/weekly-audit.test.ts package.json
git commit -m "feat(audit): add unified weekly audit runner with retries and systemic failure detection"
```

---

### Task 3: Linear GraphQL Issue Reporter

**Files:**
- Create: `scripts/report-audit-linear.mjs`
- Test: `test/scripts/report-audit-linear.test.ts`

**Interfaces:**
- Consumes: `AuditReport` JSON from Task 2 (`scripts/weekly-audit.mjs`).
- Produces:
  - `markerFor(key: string): string` (`<!-- cloudtracer-audit:<key> -->`)
  - `planLinearAuditActions({ report, openIssues, maxItems }): { parent: boolean; actions: PlannedAction[] }`
  - `formatParentIssue({ report, plannedChildren, skippedExistingCount, cappedCount, runUrl }): { title: string; description: string }`
  - `formatChildIssue({ finding, generatedAt, runUrl }): { title: string; description: string }`
  - `createLinearClient({ apiKey, fetchFn, endpoint }): LinearClient`
  - `executeLinearAuditReport({ report, apiKey, projectName, stateName, labelName, maxItems, dryRun, commentExisting, runUrl, fetchFn }): Promise<ExecutionSummary>`
  - `parseArgs(argv: string[]): LinearReporterCliOptions`

- [ ] **Step 1: Write failing unit tests in `test/scripts/report-audit-linear.test.ts`**

Cover:
1. `planLinearAuditActions` orders findings deterministically: `systemic_layer` first, then `failing` before `degraded`, then ASCII `key`.
2. `planLinearAuditActions` skips findings whose `markerFor(key)` already appears in an open Linear issue's `description`, sets `parent: false` when zero new child issues are planned, and caps new child issues at `maxItems` (marking excess as `skip_capped`).
3. `formatParentIssue` and `formatChildIssue` produce expected titles (`Weekly audit: YYYY-MM-DD (N issues detected)` and `[Weekly Audit] ...`), embed `<!-- cloudtracer-audit:<key> -->` in child descriptions, include raw scan evidence JSON and optional `runUrl`.
4. **Review Focus #3:** `createLinearClient` throws a descriptive error when Linear responds HTTP 200 with a non-empty `errors` array, and also throws on HTTP 401/500 responses.
5. `executeLinearAuditReport` with mocked `fetchFn` resolves project `CloudTracer`, team, `Todo` state, `triage` label, and paginated open issues, then creates 1 parent issue and N child issues with `parentId`, `projectId`, `teamId`, `stateId`, and `labelIds: [triageLabelId]`.
6. **Review Focus #4:** `executeLinearAuditReport` throws an error mentioning the created parent identifier when a child `issueCreate` mutation fails mid-run.
7. **Review Focus #5:** `executeLinearAuditReport` with `dryRun: true` and `apiKey: ""` succeeds offline without calling `fetchFn` and returns the planned parent + child payloads; with `dryRun: false` and `apiKey: ""` throws a clear error before calling `fetchFn`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/scripts/report-audit-linear.test.ts`
Expected: FAIL (module `scripts/report-audit-linear.mjs` not found).

- [ ] **Step 3: Implement `scripts/report-audit-linear.mjs`**

Implement:
- Pure planning and Markdown formatting helpers (`markerFor`, `planLinearAuditActions`, `formatParentIssue`, `formatChildIssue`).
- `createLinearClient({ apiKey, fetchFn = globalThis.fetch, endpoint = "https://api.linear.app/graphql" })`:
  - Sends `Authorization: apiKey` (Linear personal API keys use raw key header, matching `.agents/references/linear-cli.mjs`) and `Content-Type: application/json`.
  - Checks `!res.ok` and `Array.isArray(json.errors) && json.errors.length > 0`, throwing clear errors.
  - Methods: `resolveContext({ projectName, stateName, labelName })` (queries projects, team states, labels), `listOpenProjectIssues(projectId)` (paginates up to 250 open non-completed/non-canceled issues), `createIssue(input)`, `commentOnIssue(issueId, body)`.
- `executeLinearAuditReport` and CLI entry point supporting `--report`, `--project`, `--state`, `--label`, `--max-items`, `--dry-run`, `--comment-existing`, `--run-url`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run test/scripts/report-audit-linear.test.ts`
Expected: PASS (all tests green).

- [ ] **Step 5: Commit**

```bash
git add scripts/report-audit-linear.mjs test/scripts/report-audit-linear.test.ts
git commit -m "feat(audit): add Linear GraphQL parent/child issue reporter with deduplication"
```

---

### Task 4: Expand Provider Verification Domains, Replace Workflow, and Clean Up Superseded Files

**Files:**
- Modify: ~18 to 22 `providers/*.json` files (adding `verification_domains` to expand coverage from 8 to ~25 to 30 high-signal providers)
- Create: `.github/workflows/weekly-audit.yml`
- Delete: `.github/workflows/provider-freshness.yml`
- Delete: `scripts/report-provider-drift.mjs`
- Delete: `test/scripts/report-provider-drift.test.ts`

**Interfaces:**
- Consumes: `scripts/weekly-audit.mjs` (Task 2), `scripts/report-audit-linear.mjs` (Task 3), `scripts/validate-providers.mjs`, `scripts/build-providers.mjs`.
- Produces: `.github/workflows/weekly-audit.yml` running Mondays at `0 15 * * 1` (07:00 PST / 15:00 UTC) and `workflow_dispatch`.

- [ ] **Step 1: Expand `verification_domains` across high-signal `providers/*.json` files**

Add stable, verified `verification_domains` to ~18 to 22 additional providers (bringing total from 8 to ~25 to 30) across DNS, CDN, hosting, email, third-party, and platforms (e.g., `akamai`, `cloudfront`, `aws`, `azure`, `digitalocean`, `microsoft_365`, `protonmail`, `fastmail`, `ns1`, `dnsimple`, `godaddy`, `shopify`, `algolia`, `sentry`, `datadog`, `bunnycdn`, `render`, `fly_io`, `wordpress_com`, `squarespace`, checking exact slugs and declared layers in `providers/*.json` first).

- [ ] **Step 2: Create `.github/workflows/weekly-audit.yml` and remove superseded files**

Write `.github/workflows/weekly-audit.yml`:
- `on.schedule`: `- cron: '0 15 * * 1'` with comment `# Weekly on Mondays at 07:00 PST (15:00 UTC; 08:00 PDT during daylight saving)`.
- `on.workflow_dispatch.inputs`: `scope` (`all`, `benchmarks`, `providers`), `provider`, `max_items` (default `'15'`), `dry_run` (boolean, default `false`).
- `permissions: { contents: read }`.
- `concurrency: { group: weekly-audit, cancel-in-progress: false }`.
- Steps: checkout, setup-node 20 + npm cache, `npm ci`, `npm run providers:validate`, `npm run build`, run `scripts/weekly-audit.mjs`, append `audit-report.md` to `$GITHUB_STEP_SUMMARY`, upload `audit-report.json` + `audit-report.md` (14 days), run `scripts/report-audit-linear.mjs` with `LINEAR_API_KEY: ${{ secrets.LINEAR_API_KEY }}` and `--run-url`.
- Remove `.github/workflows/provider-freshness.yml`, `scripts/report-provider-drift.mjs`, and `test/scripts/report-provider-drift.test.ts`.

- [ ] **Step 3: Validate providers, YAML syntax, build, lint, typecheck, and unit tests**

Run:
```bash
node -e "import('yaml').then(y => y.parse(require('fs').readFileSync('.github/workflows/weekly-audit.yml','utf8')))"
npm run providers:validate
npm run build
npm run lint
npm run typecheck
npm run test:unit
```
Expected: All commands exit 0 with zero errors.

- [ ] **Step 4: Commit**

```bash
git add providers/ .github/workflows/weekly-audit.yml
git rm .github/workflows/provider-freshness.yml scripts/report-provider-drift.mjs test/scripts/report-provider-drift.test.ts
git commit -m "feat(audit): expand provider verification domains and switch weekly workflow to Linear"
```

---

### Task 5: Live Baseline Verification and Tuning

**Files:**
- Modify (only if live scan reveals mismatched assumptions): `audit/benchmarks.json`, `providers/*.json`

- [ ] **Step 1: Run the weekly audit live against real domains and dry-run the Linear reporter**

Run:
```bash
npm run build
node scripts/weekly-audit.mjs --out /tmp/audit-report.json --markdown-out /tmp/audit-report.md
node scripts/report-audit-linear.mjs --report /tmp/audit-report.json --dry-run
```
Expected: Observe live scan results for all ~28 benchmarks and ~25 to 30 providers. (If outbound network to arbitrary domains is restricted in the remote VM sandbox, document the network restriction clearly and verify with targeted checks or user local run.)

- [ ] **Step 2: Tune any inaccurate benchmark expectations or `verification_domains` discovered in live run**

Adjust only expectations or domain selections where live production stacks genuinely differ from initial assumptions (never weaken scanner logic to hide a real bug).

- [ ] **Step 3: Re-run full verification gates**

Run:
```bash
npm run providers:validate
npm run build
npm run lint
npm run typecheck
npm run test:unit
```
Expected: All gates pass green.

- [ ] **Step 4: Commit any baseline tuning (if modified)**

```bash
git add audit/benchmarks.json providers/
git commit -m "chore(audit): tune benchmark expectations and verification domains against live scans"
```
