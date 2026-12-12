import { describe, it, expect, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildAuditReport,
  detectSystemicLayerFailures,
  formatAuditMarkdown,
  parseArgs,
  runWeeklyAudit,
  // @ts-expect-error weekly-audit.mjs is an ESM Node script without d.ts
} from "../../scripts/weekly-audit.mjs";

function makeBenchmarkEval(overrides: Record<string, unknown> = {}) {
  return {
    domain: "example.com",
    description: "Example",
    tags: [],
    status: "passing",
    ok: true,
    timedOut: false,
    error: null,
    durationMs: 250,
    checkedLayers: ["registration", "dns", "cdn"],
    failedLayers: [],
    failures: [],
    evidence: { dnsProvider: "Cloudflare" },
    ...overrides,
  };
}

describe("detectSystemicLayerFailures", () => {
  it("triggers a systemic_layer finding when >= 3 benchmarks expect a layer and >= 40% fail it", () => {
    const benchmarks = [
      makeBenchmarkEval({
        domain: "a.com",
        status: "failing",
        failedLayers: ["registration"],
        failures: [{ layer: "registration", message: "registration returned no data" }],
      }),
      makeBenchmarkEval({
        domain: "b.com",
        status: "failing",
        failedLayers: ["registration"],
        failures: [{ layer: "registration", message: "registration returned no data" }],
      }),
      makeBenchmarkEval({ domain: "c.com", status: "passing" }),
      makeBenchmarkEval({ domain: "d.com", status: "passing" }),
      makeBenchmarkEval({ domain: "e.com", status: "passing" }),
    ];

    const systemic = detectSystemicLayerFailures(benchmarks);
    expect(systemic).toHaveLength(1);
    expect(systemic[0].key).toBe("layer:registration");
    expect(systemic[0].category).toBe("systemic_layer");
    expect(systemic[0].severity).toBe("failing");
    expect(systemic[0].evidence.affectedDomains).toEqual(["a.com", "b.com"]);
  });

  it("does not trigger systemic_layer when fewer than 3 benchmarks expect a layer even at 100% failure", () => {
    const benchmarks = [
      makeBenchmarkEval({
        domain: "a.com",
        status: "failing",
        checkedLayers: ["email"],
        failedLayers: ["email"],
        failures: [{ layer: "email", message: "email returned no data" }],
      }),
      makeBenchmarkEval({
        domain: "b.com",
        status: "failing",
        checkedLayers: ["email"],
        failedLayers: ["email"],
        failures: [{ layer: "email", message: "email returned no data" }],
      }),
    ];

    const systemic = detectSystemicLayerFailures(benchmarks);
    expect(systemic).toEqual([]);
  });
});

describe("buildAuditReport suppression and findings", () => {
  it("suppresses benchmark findings solely caused by a systemic layer, but preserves non-systemic failures on mixed benchmarks", () => {
    const benchmarks = [
      makeBenchmarkEval({
        domain: "only-reg.com",
        status: "failing",
        failedLayers: ["registration"],
        failures: [{ layer: "registration", message: "registration returned no data" }],
      }),
      makeBenchmarkEval({
        domain: "mixed.com",
        status: "failing",
        failedLayers: ["registration", "cdn"],
        failures: [
          { layer: "registration", message: "registration returned no data" },
          { layer: "cdn", message: 'expected CDN "Fastly", got [none]' },
        ],
      }),
      makeBenchmarkEval({ domain: "ok.com", status: "passing" }),
    ];

    const report = buildAuditReport({
      benchmarkResults: benchmarks,
      providerResults: [],
      scope: "benchmarks",
      generatedAt: "2026-12-03T15:00:00Z",
    });

    const keys = report.findings.map((f: { key: string }) => f.key);
    expect(keys).toEqual(["layer:registration", "benchmark:mixed.com"]);

    const mixedFinding = report.findings.find(
      (f: { key: string }) => f.key === "benchmark:mixed.com",
    );
    expect(mixedFinding.details).toEqual(['[cdn] expected CDN "Fastly", got [none]']);
  });

  it("suppresses provider drift only when all missed layers are systemic and there are no new signals", () => {
    const benchmarks = [
      makeBenchmarkEval({
        domain: "a.com",
        status: "failing",
        checkedLayers: ["dns"],
        failedLayers: ["dns"],
        failures: [{ layer: "dns", message: "dns failed" }],
      }),
      makeBenchmarkEval({
        domain: "b.com",
        status: "failing",
        checkedLayers: ["dns"],
        failedLayers: ["dns"],
        failures: [{ layer: "dns", message: "dns failed" }],
      }),
      makeBenchmarkEval({
        domain: "c.com",
        status: "passing",
        checkedLayers: ["dns"],
      }),
    ];

    const providerResults = [
      {
        id: "route53",
        name: "Amazon Route 53",
        website: "https://aws.amazon.com/route53/",
        status: "failing",
        expectedLayers: ["dns"],
        matchedLayers: [],
        missedLayers: ["dns"],
        newSignals: [],
        domains: [{ domain: "slack.com", ok: true, matchedLayers: [] }],
      },
      {
        id: "cloudflare",
        name: "Cloudflare",
        website: "https://cloudflare.com",
        status: "degraded",
        expectedLayers: ["dns", "hosting"],
        matchedLayers: ["hosting"],
        missedLayers: ["dns"],
        newSignals: [{ key: "asn:99999", type: "unrecorded_asn", domain: "cloudtracer.dev", asn: 99999, asnName: "NEWNET" }],
        domains: [{ domain: "cloudtracer.dev", ok: true, matchedLayers: ["hosting"] }],
      },
    ];

    const report = buildAuditReport({
      benchmarkResults: benchmarks,
      providerResults,
      scope: "all",
      generatedAt: "2026-12-03T15:00:00Z",
    });

    const keys = report.findings.map((f: { key: string }) => f.key);
    expect(keys).toEqual(["layer:dns", "provider:cloudflare"]);
  });
});

describe("runWeeklyAudit deduplication and retries", () => {
  it("deduplicates domain scans shared between benchmarks and providers and retries transient failures once", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "ct-weekly-audit-"));
    try {
      const benchmarksPath = join(tmp, "benchmarks.json");
      const providersDir = join(tmp, "providers");
      writeFileSync(
        benchmarksPath,
        JSON.stringify({
          version: 1,
          benchmarks: [
            {
              domain: "shared.dev",
              description: "Shared domain",
              tags: ["dns:cloudflare"],
              expect: {
                requiredLayers: ["dns"],
                dns: { provider: "Cloudflare", minNameservers: 1 },
              },
            },
            {
              domain: "flaky.dev",
              description: "Fails once then succeeds",
              tags: ["dns:cloudflare"],
              expect: {
                requiredLayers: ["dns"],
                dns: { provider: "Cloudflare", minNameservers: 1 },
              },
            },
          ],
        }),
      );

      const { mkdirSync } = await import("node:fs");
      mkdirSync(providersDir, { recursive: true });
      writeFileSync(
        join(providersDir, "cloudflare.json"),
        JSON.stringify({
          id: "cloudflare",
          name: "Cloudflare",
          website: "https://cloudflare.com",
          verification_domains: ["shared.dev"],
          dns: { patterns: ["*.ns.cloudflare.com"] },
        }),
      );

      const attempts: Record<string, number> = {};
      const scanFn = vi.fn(async (domain: string) => {
        attempts[domain] = (attempts[domain] ?? 0) + 1;
        if (domain === "flaky.dev" && attempts[domain] === 1) {
          throw new Error("transient ETIMEDOUT");
        }
        return {
          domain,
          scannedAt: "2026-12-03T15:00:00Z",
          dns: {
            nameservers: ["ns1.ns.cloudflare.com"],
            provider: { name: "Cloudflare", confidence: "high" },
          },
        };
      });

      const report = await runWeeklyAudit({
        benchmarksPath,
        providersDir,
        scope: "all",
        concurrency: 2,
        timeoutMs: 5000,
        retries: 1,
        retryDelayMs: 0,
        scanFn,
      });

      expect(attempts["shared.dev"]).toBe(1);
      expect(attempts["flaky.dev"]).toBe(2);
      expect(report.summary.domainsScanned).toBe(2);
      expect(report.summary.totalFindings).toBe(0);
      expect(report.findings).toEqual([]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("retries when a scan completes without error but omits a required layer", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "ct-weekly-missing-layer-"));
    try {
      const benchmarksPath = join(tmp, "benchmarks.json");
      writeFileSync(
        benchmarksPath,
        JSON.stringify({
          version: 1,
          benchmarks: [
            {
              domain: "partial-layer.dev",
              description: "Omits dns on attempt 1",
              tags: ["dns:cloudflare"],
              expect: {
                requiredLayers: ["dns"],
                dns: { provider: "Cloudflare", minNameservers: 1 },
              },
            },
          ],
        }),
      );

      let callsWithRetry = 0;
      const scanRetry = vi.fn(async (domain: string) => {
        callsWithRetry++;
        if (callsWithRetry === 1) {
          return { domain, scannedAt: "2026-12-03T15:00:00Z" };
        }
        return {
          domain,
          scannedAt: "2026-12-03T15:00:00Z",
          dns: {
            nameservers: ["ns1.ns.cloudflare.com"],
            provider: { name: "Cloudflare", confidence: "high" },
          },
        };
      });

      const retried = await runWeeklyAudit({
        benchmarksPath,
        scope: "benchmarks",
        concurrency: 1,
        timeoutMs: 5000,
        retries: 1,
        retryDelayMs: 0,
        scanFn: scanRetry,
      });
      expect(callsWithRetry).toBe(2);
      expect(retried.summary.benchmarks.passing).toBe(1);
      expect(retried.findings).toEqual([]);

      let callsNoRetry = 0;
      const scanNoRetry = vi.fn(async (domain: string) => {
        callsNoRetry++;
        return { domain, scannedAt: "2026-12-03T15:00:00Z" };
      });

      const notRetried = await runWeeklyAudit({
        benchmarksPath,
        scope: "benchmarks",
        concurrency: 1,
        timeoutMs: 5000,
        retries: 0,
        retryDelayMs: 0,
        scanFn: scanNoRetry,
      });
      expect(callsNoRetry).toBe(1);
      expect(notRetried.summary.benchmarks.failing).toBe(1);
      expect(notRetried.findings[0].details[0]).toContain("dns");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("preserves partial results on timeout so evaluateProviderResult credits matched layers instead of discarding result", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "ct-weekly-timeout-"));
    try {
      const { mkdirSync } = await import("node:fs");
      const providersDir = join(tmp, "providers");
      mkdirSync(providersDir, { recursive: true });
      writeFileSync(
        join(providersDir, "cloudflare.json"),
        JSON.stringify({
          id: "cloudflare",
          name: "Cloudflare",
          verification_domains: ["slow.dev"],
          dns: { patterns: ["*.ns.cloudflare.com"] },
          cdn: { headers: { "CF-Ray": "*" } },
        }),
      );

      const scanFn = vi.fn(async (domain: string, opts: { onResult?: (p: unknown) => void }) => {
        opts.onResult?.({
          domain,
          scannedAt: "2026-12-03T15:00:00Z",
          dns: {
            nameservers: ["ns1.ns.cloudflare.com"],
            provider: { name: "Cloudflare", confidence: "high" },
          },
        });
        await new Promise((r) => setTimeout(r, 200));
        return {};
      });

      const report = await runWeeklyAudit({
        providersDir,
        scope: "providers",
        concurrency: 1,
        timeoutMs: 30,
        retries: 0,
        scanFn,
      });

      expect(report.providers).toHaveLength(1);
      expect(report.providers[0].domains[0].ok).toBe(true);
      expect(report.providers[0].matchedLayers).toEqual(["dns"]);
      expect(report.providers[0].timedOutLayers).toEqual(["cdn"]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("emits a provider_drift finding when a provider fails solely due to timedOutLayers", () => {
    const report = buildAuditReport({
      benchmarkResults: [],
      providerResults: [
        {
          id: "fastly",
          name: "Fastly",
          website: "https://fastly.com",
          status: "failing",
          expectedLayers: ["cdn"],
          matchedLayers: [],
          missedLayers: [],
          timedOutLayers: ["cdn"],
          newSignals: [],
          domains: [{ domain: "fastly.com", ok: true, timedOut: true, matchedLayers: [] }],
        },
      ],
      scope: "providers",
      generatedAt: "2026-12-03T15:00:00Z",
    });

    expect(report.summary.providers.failing).toBe(1);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0].key).toBe("provider:fastly");
    expect(report.findings[0].details).toContain("Timed out layers: cdn");
  });
});

describe("formatAuditMarkdown and parseArgs", () => {
  it("renders a clean markdown report for passing and failing runs", () => {
    const cleanReport = buildAuditReport({
      benchmarkResults: [makeBenchmarkEval()],
      providerResults: [],
      scope: "all",
      generatedAt: "2026-12-03T15:00:00Z",
    });
    const cleanMd = formatAuditMarkdown(cleanReport);
    expect(cleanMd).toContain("# CloudTracer Weekly Audit");
    expect(cleanMd).toContain("No issues detected");

    const failingReport = buildAuditReport({
      benchmarkResults: [
        makeBenchmarkEval({
          domain: "broken.com",
          status: "failing",
          failedLayers: ["cdn"],
          failures: [{ layer: "cdn", message: 'expected CDN "Fastly", got [none]' }],
        }),
      ],
      providerResults: [],
      scope: "all",
      generatedAt: "2026-12-03T15:00:00Z",
    });
    const failMd = formatAuditMarkdown(failingReport);
    expect(failMd).toContain("broken.com");
    expect(failMd).toContain("benchmark:broken.com");

    const infoReport = buildAuditReport({
      benchmarkResults: [],
      providerResults: [
        {
          id: "bunnycdn",
          name: "BunnyCDN",
          website: null,
          status: "passing",
          expectedLayers: ["dns", "cdn", "hosting"],
          matchedLayers: ["dns", "cdn", "hosting"],
          missedLayers: [],
          hostingViaCdnOnly: true,
          observedCdnEdgeAsns: [
            { domain: "bunny.net", asn: 60068, asnName: "CDN77 Datacamp Limited" },
          ],
          newSignals: [],
          domains: [{ domain: "bunny.net", ok: true, matchedLayers: ["dns", "cdn", "hosting"] }],
        },
      ],
      scope: "providers",
      generatedAt: "2026-12-08T03:58:00Z",
    });
    expect(infoReport.findings).toEqual([]);
    const infoMd = formatAuditMarkdown(infoReport);
    expect(infoMd).toContain("No issues detected.");
    expect(infoMd).toContain("## Informational Notes");
    expect(infoMd).toContain("`bunnycdn` (BunnyCDN)");
    expect(infoMd).toContain("AS60068 (CDN77 Datacamp Limited)");
  });

  it("parses CLI arguments cleanly", () => {
    const opts = parseArgs([
      "--scope",
      "benchmarks",
      "--provider",
      "cloudflare",
      "--concurrency",
      "6",
      "--timeout",
      "20000",
      "--retries",
      "2",
      "--out",
      "out.json",
      "--markdown-out",
      "out.md",
      "--json",
    ]);
    expect(opts).toMatchObject({
      scope: "benchmarks",
      providerFilter: "cloudflare",
      concurrency: 6,
      timeoutMs: 20000,
      retries: 2,
      outPath: "out.json",
      markdownOutPath: "out.md",
      json: true,
    });
  });
});
