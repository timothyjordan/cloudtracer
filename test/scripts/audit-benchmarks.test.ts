import { describe, it, expect } from "vitest";
import {
  DEFAULT_BENCHMARKS_PATH,
  VALID_LAYERS,
  evaluateBenchmarkResult,
  loadBenchmarks,
  validateBenchmarksManifest,
  // @ts-expect-error audit-benchmarks.mjs is an ESM Node script without d.ts
} from "../../scripts/audit-benchmarks.mjs";

describe("audit-benchmarks manifest validation", () => {
  it("accepts a valid manifest", () => {
    const res = validateBenchmarksManifest({
      version: 1,
      benchmarks: [
        {
          domain: "example.com",
          description: "Example site",
          tags: ["tld:com", "rdap"],
          expect: {
            requiredLayers: ["registration", "dns", "ssl", "performance"],
            dns: { minNameservers: 2 },
            registration: { requireRegistrar: true },
            ssl: { requireValid: true, minDaysUntilExpiry: 1 },
            performance: { maxTotalMs: 15000 },
          },
        },
      ],
    });
    expect(res.valid).toBe(true);
    expect(res.errors).toEqual([]);
  });

  it("rejects wrong version, duplicate domains, unknown expect keys, and invalid layer names", () => {
    const res = validateBenchmarksManifest({
      version: 2,
      benchmarks: [
        {
          domain: "example.com",
          description: "First",
          tags: [],
          expect: {
            requiredLayers: ["dns", "bogus_layer"],
            unknownKey: true,
          },
        },
        {
          domain: "EXAMPLE.COM",
          description: "Duplicate",
          tags: [],
          expect: {},
        },
      ],
    });

    expect(res.valid).toBe(false);
    expect(res.errors.some((e: string) => e.includes("version"))).toBe(true);
    expect(res.errors.some((e: string) => e.includes("bogus_layer"))).toBe(true);
    expect(res.errors.some((e: string) => e.includes("unknownKey"))).toBe(true);
    expect(res.errors.some((e: string) => e.includes("Duplicate domain"))).toBe(true);
  });

  it("loads and validates the repository audit/benchmarks.json with broad coverage", () => {
    const benchmarks = loadBenchmarks(DEFAULT_BENCHMARKS_PATH);
    expect(benchmarks.length).toBeGreaterThanOrEqual(25);

    const uniqueDomains = new Set(benchmarks.map((b: { domain: string }) => b.domain));
    expect(uniqueDomains.size).toBe(benchmarks.length);

    const coveredLayers = new Set<string>();
    for (const b of benchmarks) {
      for (const layer of b.expect.requiredLayers ?? []) {
        coveredLayers.add(layer);
      }
      if (b.expect.email) coveredLayers.add("email");
      if (b.expect.thirdParty) coveredLayers.add("thirdPartyServices");
    }
    for (const layer of VALID_LAYERS) {
      expect(coveredLayers.has(layer)).toBe(true);
    }

    const sources = new Set(
      benchmarks
        .map((b: { expect?: { registration?: { source?: string } } }) => b.expect?.registration?.source)
        .filter(Boolean),
    );
    expect(sources.has("rdap")).toBe(true);
    expect(sources.has("whois")).toBe(true);
  });
});

describe("evaluateBenchmarkResult", () => {
  const fullBenchmark = {
    domain: "example.dev",
    description: "Full stack benchmark",
    tags: ["tld:dev"],
    expect: {
      requiredLayers: [
        "registration",
        "dns",
        "cdn",
        "hosting",
        "ssl",
        "email",
        "thirdPartyServices",
        "performance",
      ],
      registration: { requireRegistrar: true, source: "rdap" },
      dns: { provider: "Cloudflare", minNameservers: 2 },
      cdn: { includes: ["Cloudflare"] },
      hosting: {
        requireIpv4: true,
        requireAsn: true,
        provider: "Cloudflare",
      },
      ssl: { requireValid: true, minDaysUntilExpiry: 7 },
      email: {
        provider: "Google Workspace",
        requireMx: true,
        requireSpf: true,
        requireDmarc: true,
      },
      thirdParty: { includes: ["Stripe"] },
      performance: { maxTotalMs: 10000 },
    },
  };

  const passingScanResult = {
    domain: "example.dev",
    scannedAt: "2026-12-03T00:00:00Z",
    registration: {
      registrar: "Cloudflare, Inc.",
      registeredDate: "2020-01-01T00:00:00Z",
      expirationDate: "2028-01-01T00:00:00Z",
      source: "rdap",
    },
    dns: {
      nameservers: ["ns1.cloudflare.com", "ns2.cloudflare.com"],
      provider: { name: "Cloudflare", confidence: "high" },
    },
    cdn: {
      providers: [
        {
          provider: { name: "Cloudflare", confidence: "high" },
          evidence: ["Header: cf-ray"],
        },
      ],
    },
    hosting: {
      ipAddresses: { v4: ["104.16.1.1"], v6: ["2606:4700::1"] },
      asn: { number: 13335, name: "CLOUDFLARENET" },
      provider: { name: "Cloudflare", confidence: "high" },
      behindCdn: "Cloudflare",
    },
    ssl: {
      issuer: "Google Trust Services",
      subject: "example.dev",
      san: ["example.dev"],
      validFrom: "2026-10-01T00:00:00Z",
      validTo: "2027-01-01T00:00:00Z",
      daysUntilExpiry: 29,
      protocol: "TLSv1.3",
    },
    email: {
      mxRecords: [{ priority: 1, exchange: "aspmx.l.google.com" }],
      provider: { name: "Google Workspace", confidence: "high" },
      spf: "v=spf1 include:_spf.google.com ~all",
      dmarc: "v=DMARC1; p=reject;",
    },
    thirdPartyServices: [
      { name: "Stripe", category: "Payments", evidence: "js.stripe.com" },
    ],
    performance: {
      dnsResolutionMs: 12,
      tlsHandshakeMs: 35,
      ttfbMs: 80,
      totalResponseMs: 210,
      contentSizeBytes: 12000,
    },
  };

  it("returns passing when every expectation matches", () => {
    const res = evaluateBenchmarkResult(fullBenchmark, {
      domain: "example.dev",
      result: passingScanResult,
      durationMs: 400,
    });

    expect(res.status).toBe("passing");
    expect(res.ok).toBe(true);
    expect(res.failures).toEqual([]);
    expect(res.failedLayers).toEqual([]);
    expect(res.evidence.dnsProvider).toBe("Cloudflare");
    expect(res.evidence.registrationSource).toBe("rdap");
  });

  it("records layer-tagged failures for every missed expectation", () => {
    const badResult = {
      domain: "example.dev",
      scannedAt: "2026-12-03T00:00:00Z",
      registration: { registrar: "", source: "whois" },
      dns: {
        nameservers: ["ns1.other.net"],
        provider: { name: "OtherDNS", confidence: "low" },
      },
      cdn: { providers: [] },
      hosting: {
        ipAddresses: { v4: [], v6: [] },
      },
      ssl: {
        issuer: "Let's Encrypt",
        subject: "example.dev",
        san: [],
        validFrom: "2026-01-01T00:00:00Z",
        validTo: "2026-12-04T00:00:00Z",
        daysUntilExpiry: 1,
        protocol: "TLSv1.3",
      },
      email: {
        mxRecords: [],
        provider: { name: "Fastmail", confidence: "high" },
      },
      thirdPartyServices: [],
      performance: {
        dnsResolutionMs: 10,
        tlsHandshakeMs: 20,
        ttfbMs: 5000,
        totalResponseMs: 12500,
      },
    };

    const res = evaluateBenchmarkResult(fullBenchmark, {
      domain: "example.dev",
      result: badResult,
      durationMs: 12600,
    });

    expect(res.status).toBe("failing");
    expect(res.failedLayers).toEqual(
      expect.arrayContaining([
        "registration",
        "dns",
        "cdn",
        "hosting",
        "ssl",
        "email",
        "thirdPartyServices",
        "performance",
      ]),
    );
    expect(res.failures.length).toBeGreaterThanOrEqual(8);
  });

  it("marks all requiredLayers as failed when scan result is null", () => {
    const res = evaluateBenchmarkResult(fullBenchmark, {
      domain: "example.dev",
      result: null,
      error: "timed out after 15000ms",
      timedOut: true,
      durationMs: 15000,
    });

    expect(res.status).toBe("failing");
    expect(res.ok).toBe(false);
    expect(res.timedOut).toBe(true);
    expect(res.failedLayers).toEqual(fullBenchmark.expect.requiredLayers);
  });
});
