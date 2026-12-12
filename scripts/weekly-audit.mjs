#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_BENCHMARKS_PATH,
  VALID_LAYERS,
  evaluateBenchmarkResult,
  loadBenchmarks,
} from "./audit-benchmarks.mjs";
import {
  DEFAULT_PROVIDERS_DIR,
  loadProviderDefinitions,
} from "./build-providers.mjs";
import { evaluateProviderResult } from "./verify-providers.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const PROVIDER_LAYER_TO_SCANNER_LAYER = {
  dns: "dns",
  cdn: "cdn",
  hosting: "hosting",
  email: "email",
  thirdparty: "thirdPartyServices",
  html_frameworks: "thirdPartyServices",
  platform_rules: "hosting",
};

function compareAscii(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sleep(ms) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function computeLayerHealth(benchmarkResults) {
  const health = {};
  for (const layer of VALID_LAYERS) {
    health[layer] = { expected: 0, passed: 0, failed: 0, failureRate: 0 };
  }
  for (const b of benchmarkResults) {
    const failedSet = new Set(b.failedLayers ?? []);
    for (const layer of b.checkedLayers ?? []) {
      if (!health[layer]) continue;
      health[layer].expected++;
      if (failedSet.has(layer)) {
        health[layer].failed++;
      } else {
        health[layer].passed++;
      }
    }
  }
  for (const layer of VALID_LAYERS) {
    const entry = health[layer];
    entry.failureRate =
      entry.expected > 0 ? Number((entry.failed / entry.expected).toFixed(3)) : 0;
  }
  return health;
}

/**
 * Detect scanner layers failing across a broad share of benchmark sites so
 * global scanner outages collapse into one actionable issue.
 */
export function detectSystemicLayerFailures(
  benchmarkResults,
  { minBenchmarks = 3, failureRatio = 0.4 } = {},
) {
  const findings = [];
  for (const layer of VALID_LAYERS) {
    const expected = benchmarkResults.filter((b) => (b.checkedLayers ?? []).includes(layer));
    if (expected.length < minBenchmarks) continue;

    const failed = expected.filter((b) => (b.failedLayers ?? []).includes(layer));
    const ratio = failed.length / expected.length;
    if (ratio < failureRatio) continue;

    const affectedDomains = failed.map((b) => b.domain).sort(compareAscii);
    const sampleMessages = failed
      .slice(0, 5)
      .map((b) => {
        const msg = (b.failures ?? []).find((f) => f.layer === layer)?.message ?? "failed";
        return `${b.domain}: ${msg}`;
      });

    findings.push({
      key: `layer:${layer}`,
      category: "systemic_layer",
      severity: "failing",
      layer,
      title: `[Weekly Audit] Systemic layer failure: ${layer}`,
      summary: `Layer "${layer}" failed on ${failed.length}/${expected.length} benchmark sites (${Math.round(ratio * 100)}%).`,
      details: sampleMessages,
      evidence: {
        layer,
        expectedCount: expected.length,
        failedCount: failed.length,
        failureRate: Number(ratio.toFixed(3)),
        affectedDomains,
      },
    });
  }
  return findings;
}

/**
 * Assemble the normalized weekly audit report and deduplicated findings list.
 */
export function buildAuditReport({
  benchmarkResults = [],
  providerResults = [],
  scope = "all",
  domainsScanned,
  generatedAt = new Date().toISOString(),
}) {
  const sortedBenchmarks = [...benchmarkResults].sort((a, b) =>
    compareAscii(a.domain, b.domain),
  );
  const sortedProviders = [...providerResults].sort((a, b) =>
    compareAscii(a.id, b.id),
  );

  const layerHealth = computeLayerHealth(sortedBenchmarks);
  const systemicFindings = detectSystemicLayerFailures(sortedBenchmarks);
  const systemicLayers = new Set(systemicFindings.map((f) => f.layer));

  const benchmarkFindings = [];
  for (const b of sortedBenchmarks) {
    if (b.status === "passing") continue;
    const remainingFailures = (b.failures ?? []).filter(
      (f) => !systemicLayers.has(f.layer),
    );
    if (remainingFailures.length === 0) continue;

    benchmarkFindings.push({
      key: `benchmark:${b.domain}`,
      category: "benchmark",
      severity: "failing",
      domain: b.domain,
      title: `[Weekly Audit] Benchmark failure: ${b.domain}`,
      summary: `${b.domain} failed ${remainingFailures.length} audit expectation${remainingFailures.length === 1 ? "" : "s"} (${b.description}).`,
      details: remainingFailures.map((f) => `[${f.layer}] ${f.message}`),
      evidence: {
        domain: b.domain,
        description: b.description,
        tags: b.tags,
        timedOut: b.timedOut,
        error: b.error,
        durationMs: b.durationMs,
        observed: b.evidence,
      },
    });
  }

  const providerFindings = [];
  for (const p of sortedProviders) {
    if (p.status === "passing") continue;
    const nonSystemicMissed = (p.missedLayers ?? []).filter((layer) => {
      const mapped = PROVIDER_LAYER_TO_SCANNER_LAYER[layer] ?? layer;
      return !systemicLayers.has(mapped);
    });
    const nonSystemicTimedOut = (p.timedOutLayers ?? []).filter((layer) => {
      const mapped = PROVIDER_LAYER_TO_SCANNER_LAYER[layer] ?? layer;
      return !systemicLayers.has(mapped);
    });
    const hasNewSignals = (p.newSignals?.length ?? 0) > 0;
    const hasAllDomainErrors =
      (p.domains?.length ?? 0) > 0 && p.domains.every((d) => !d.ok);

    if (
      nonSystemicMissed.length === 0 &&
      nonSystemicTimedOut.length === 0 &&
      !hasNewSignals &&
      !hasAllDomainErrors
    ) {
      continue;
    }

    const details = [];
    if (nonSystemicMissed.length > 0) {
      details.push(`Missed layers: ${nonSystemicMissed.join(", ")}`);
    }
    if (nonSystemicTimedOut.length > 0) {
      details.push(`Timed out layers: ${nonSystemicTimedOut.join(", ")}`);
    }
    for (const sig of p.newSignals ?? []) {
      if (sig.type === "unrecorded_asn") {
        details.push(`Unrecorded ASN on ${sig.domain}: AS${sig.asn} (${sig.asnName})`);
      } else {
        details.push(`New signal: ${sig.key}`);
      }
    }
    if (details.length === 0 && hasAllDomainErrors) {
      for (const d of p.domains) {
        details.push(`Domain ${d.domain} failed: ${d.error ?? "unknown error"}`);
      }
    }

    providerFindings.push({
      key: `provider:${p.id}`,
      category: "provider_drift",
      severity: p.status === "failing" ? "failing" : "degraded",
      providerId: p.id,
      title: `[Weekly Audit] Provider drift: ${p.name} (${p.status})`,
      summary: `Provider "${p.name}" (\`providers/${p.id}.json\`) reported status "${p.status}".`,
      details,
      evidence: {
        providerId: p.id,
        providerName: p.name,
        website: p.website,
        status: p.status,
        expectedLayers: p.expectedLayers,
        matchedLayers: p.matchedLayers,
        missedLayers: nonSystemicMissed,
        newSignals: p.newSignals,
        domains: p.domains,
      },
    });
  }

  const findings = [...systemicFindings, ...benchmarkFindings, ...providerFindings];

  const uniqueDomains = new Set();
  for (const b of sortedBenchmarks) uniqueDomains.add(b.domain);
  for (const p of sortedProviders) {
    for (const d of p.domains ?? []) uniqueDomains.add(d.domain);
  }

  const benchmarkCounts = { passing: 0, failing: 0 };
  for (const b of sortedBenchmarks) {
    benchmarkCounts[b.status] = (benchmarkCounts[b.status] ?? 0) + 1;
  }

  const providerCounts = { passing: 0, degraded: 0, failing: 0 };
  for (const p of sortedProviders) {
    providerCounts[p.status] = (providerCounts[p.status] ?? 0) + 1;
  }

  return {
    generatedAt,
    scope,
    summary: {
      domainsScanned: domainsScanned ?? uniqueDomains.size,
      benchmarks: { total: sortedBenchmarks.length, ...benchmarkCounts },
      providers: { total: sortedProviders.length, ...providerCounts },
      systemicLayerFailures: systemicFindings.length,
      totalFindings: findings.length,
    },
    layerHealth,
    benchmarks: sortedBenchmarks,
    providers: sortedProviders,
    findings,
  };
}

export function formatAuditMarkdown(report) {
  const lines = [
    "# CloudTracer Weekly Audit",
    "",
    `Generated: ${report.generatedAt}`,
    `Scope: \`${report.scope}\``,
    "",
    `- **Domains scanned:** ${report.summary.domainsScanned}`,
    `- **Benchmarks:** ${report.summary.benchmarks.passing}/${report.summary.benchmarks.total} passing (${report.summary.benchmarks.failing} failing)`,
    `- **Providers:** ${report.summary.providers.passing}/${report.summary.providers.total} passing (${report.summary.providers.degraded} degraded, ${report.summary.providers.failing} failing)`,
    `- **Systemic layer failures:** ${report.summary.systemicLayerFailures}`,
    `- **Total findings:** ${report.summary.totalFindings}`,
    "",
  ];

  const checkedLayers = VALID_LAYERS.filter(
    (l) => (report.layerHealth?.[l]?.expected ?? 0) > 0,
  );
  if (checkedLayers.length > 0) {
    lines.push("## Layer Health", "");
    lines.push("| Layer | Expected | Passed | Failed | Failure Rate |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const layer of checkedLayers) {
      const h = report.layerHealth[layer];
      lines.push(
        `| \`${layer}\` | ${h.expected} | ${h.passed} | ${h.failed} | ${Math.round(h.failureRate * 100)}% |`,
      );
    }
    lines.push("");
  }

  if (report.findings.length === 0) {
    lines.push("No issues detected. All audited benchmarks and providers are passing.");
  } else {
    lines.push("## Findings", "");
    lines.push("| Key | Category | Severity | Summary |");
    lines.push("| --- | --- | --- | --- |");
    for (const f of report.findings) {
      lines.push(
        `| \`${f.key}\` | ${f.category} | **${f.severity}** | ${f.summary.replace(/\|/g, "\\|")} |`,
      );
    }
  }

  const cdnOnlyHosting = (report.providers ?? []).filter((p) => p.hostingViaCdnOnly);
  if (cdnOnlyHosting.length > 0) {
    lines.push("", "## Informational Notes", "");
    for (const p of cdnOnlyHosting) {
      const asns = (p.observedCdnEdgeAsns ?? [])
        .map((a) => `AS${a.asn} (${a.asnName})`)
        .join(", ");
      const asnSuffix = asns ? ` (observed: ${asns})` : "";
      lines.push(
        `- \`${p.id}\` (${p.name}): \`hosting\` matched only via CDN edge (\`behindCdn\`); declared hosting ASN/IP not observed${asnSuffix}.`,
      );
    }
  }

  lines.push("");
  return lines.join("\n");
}

async function scanOnce(scanFn, domain, timeoutMs) {
  const started = Date.now();
  let timer;
  let latest = null;
  try {
    const result = await Promise.race([
      scanFn(domain, {
        timeout: timeoutMs,
        onResult: (partial) => {
          latest = partial;
        },
      }),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`timed out after ${timeoutMs}ms`)),
          timeoutMs,
        );
      }),
    ]);
    return { domain, result, durationMs: Date.now() - started };
  } catch (err) {
    if (latest) {
      return {
        domain,
        result: latest,
        timedOut: true,
        durationMs: Date.now() - started,
      };
    }
    return {
      domain,
      result: null,
      timedOut: err instanceof Error && err.message.includes("timed out"),
      error: err instanceof Error ? err.message : String(err),
      durationMs: Date.now() - started,
    };
  } finally {
    clearTimeout(timer);
  }
}

function isIncompleteScan(entry, requiredLayers) {
  if (!entry.result || entry.error || entry.timedOut) return true;
  for (const layer of requiredLayers ?? []) {
    if (entry.result[layer] === undefined || entry.result[layer] === null) {
      return true;
    }
  }
  return false;
}

async function scanWithRetry(
  scanFn,
  domain,
  { timeoutMs, retries, retryDelayMs, requiredLayers },
) {
  let attempt = 0;
  let last = null;
  while (attempt <= retries) {
    last = await scanOnce(scanFn, domain, timeoutMs);
    if (!isIncompleteScan(last, requiredLayers)) {
      return last;
    }
    attempt++;
    if (attempt <= retries) {
      await sleep(retryDelayMs);
    }
  }
  return last;
}

export async function runWeeklyAudit({
  benchmarksPath = DEFAULT_BENCHMARKS_PATH,
  providersDir = DEFAULT_PROVIDERS_DIR,
  scope = "all",
  providerFilter = null,
  concurrency = 4,
  timeoutMs = 15000,
  retries = 1,
  retryDelayMs = 1500,
  scanFn,
} = {}) {
  const runBenchmarks = scope === "all" || scope === "benchmarks";
  const runProviders = scope === "all" || scope === "providers";

  const benchmarks = runBenchmarks ? loadBenchmarks(benchmarksPath) : [];
  let providers = [];
  if (runProviders) {
    const allProviders = loadProviderDefinitions(providersDir).map((e) => e.data);
    if (providerFilter) {
      const target = allProviders.find((p) => p.id === providerFilter);
      if (!target) {
        throw new Error(`Unknown provider slug "${providerFilter}"`);
      }
      if (!Array.isArray(target.verification_domains) || target.verification_domains.length === 0) {
        throw new Error(`Provider "${providerFilter}" has no verification_domains configured`);
      }
    }
    providers = allProviders
      .filter((p) => Array.isArray(p.verification_domains) && p.verification_domains.length > 0)
      .filter((p) => !providerFilter || p.id === providerFilter);
  }

  // Collect all unique domains and merge required layers per domain so each domain is scanned once.
  const domainRequirements = new Map();
  for (const b of benchmarks) {
    const existing = domainRequirements.get(b.domain) ?? new Set();
    for (const l of b.expect?.requiredLayers ?? []) existing.add(l);
    domainRequirements.set(b.domain, existing);
  }
  for (const p of providers) {
    for (const rawDomain of p.verification_domains) {
      const d = rawDomain.trim().toLowerCase();
      if (!domainRequirements.has(d)) {
        domainRequirements.set(d, new Set());
      }
    }
  }

  const domains = [...domainRequirements.keys()].sort(compareAscii);
  const scanResults = new Map();
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < domains.length) {
      const idx = nextIdx++;
      const domain = domains[idx];
      const requiredLayers = [...(domainRequirements.get(domain) ?? [])];
      const entry = await scanWithRetry(scanFn, domain, {
        timeoutMs,
        retries,
        retryDelayMs,
        requiredLayers,
      });
      scanResults.set(domain, entry);
    }
  }

  const workerCount = Math.max(1, Math.min(concurrency, domains.length || 1));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  const benchmarkResults = benchmarks.map((b) =>
    evaluateBenchmarkResult(b, scanResults.get(b.domain)),
  );
  const providerResults = providers.map((p) => {
    const scans = p.verification_domains.map((d) =>
      scanResults.get(d.trim().toLowerCase()),
    );
    return evaluateProviderResult(p, scans);
  });

  return buildAuditReport({
    benchmarkResults,
    providerResults,
    scope,
    domainsScanned: domains.length,
  });
}

export function parseArgs(argv) {
  const opts = {
    scope: "all",
    providerFilter: null,
    benchmarksPath: DEFAULT_BENCHMARKS_PATH,
    concurrency: 4,
    timeoutMs: 15000,
    retries: 1,
    outPath: null,
    markdownOutPath: null,
    json: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--scope" && argv[i + 1]) {
      const val = argv[++i];
      if (!["all", "benchmarks", "providers"].includes(val)) {
        throw new Error(`Invalid --scope "${val}". Expected all, benchmarks, or providers.`);
      }
      opts.scope = val;
    } else if (arg === "--provider" && argv[i + 1]) {
      opts.providerFilter = argv[++i];
    } else if (arg === "--benchmarks" && argv[i + 1]) {
      opts.benchmarksPath = resolve(argv[++i]);
    } else if (arg === "--concurrency" && argv[i + 1]) {
      opts.concurrency = Math.max(1, parseInt(argv[++i], 10) || 4);
    } else if (arg === "--timeout" && argv[i + 1]) {
      opts.timeoutMs = Math.max(1000, parseInt(argv[++i], 10) || 15000);
    } else if (arg === "--retries" && argv[i + 1]) {
      const parsed = parseInt(argv[++i], 10);
      opts.retries = Number.isNaN(parsed) ? 1 : Math.max(0, parsed);
    } else if (arg === "--out" && argv[i + 1]) {
      opts.outPath = argv[++i];
    } else if (arg === "--markdown-out" && argv[i + 1]) {
      opts.markdownOutPath = argv[++i];
    } else if (arg === "--json") {
      opts.json = true;
    }
  }
  return opts;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  const { scan } = await import(resolve(root, "dist/index.js"));
  const report = await runWeeklyAudit({
    benchmarksPath: opts.benchmarksPath,
    scope: opts.scope,
    providerFilter: opts.providerFilter,
    concurrency: opts.concurrency,
    timeoutMs: opts.timeoutMs,
    retries: opts.retries,
    scanFn: scan,
  });

  if (opts.outPath) {
    writeFileSync(opts.outPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  }
  const md = formatAuditMarkdown(report);
  if (opts.markdownOutPath) {
    writeFileSync(opts.markdownOutPath, md, "utf8");
  }

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(md);
  }
}
