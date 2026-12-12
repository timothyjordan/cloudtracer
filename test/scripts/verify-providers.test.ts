import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  evaluateProviderResult,
  formatDriftMarkdown,
  runVerification,
  summarizeReport,
  // @ts-expect-error verify-providers.mjs is an ESM Node script without d.ts
} from "../../scripts/verify-providers.mjs";

describe("verify-providers harness", () => {
  const cloudflare = {
    id: "cloudflare",
    name: "Cloudflare",
    website: "https://cloudflare.com",
    dns: { patterns: ["*.ns.cloudflare.com"] },
    cdn: { headers: { "CF-Ray": "*" }, is_cdn_edge: true },
    hosting: { asns: [13335], is_cdn_edge: true },
  };

  it("classifies a provider as passing when all declared layers match", () => {
    const res = evaluateProviderResult(cloudflare, [
      {
        domain: "cloudflare.com",
        result: {
          domain: "cloudflare.com",
          scannedAt: "2026-11-21T00:00:00Z",
          dns: { nameservers: ["ns1.ns.cloudflare.com"], provider: { name: "Cloudflare", confidence: "high" } },
          cdn: { providers: [{ provider: { name: "Cloudflare", confidence: "high" }, evidence: ["Header: cf-ray"] }] },
          hosting: {
            ipAddresses: { v4: ["104.16.132.229"], v6: [] },
            asn: { number: 13335, name: "CLOUDFLARENET" },
            provider: { name: "Cloudflare", confidence: "high" },
            behindCdn: "Cloudflare",
          },
        },
      },
    ]);

    expect(res.status).toBe("passing");
    expect(res.matchedLayers).toEqual(["dns", "cdn", "hosting"]);
    expect(res.missedLayers).toEqual([]);
    expect(res.newSignals).toEqual([]);
  });

  it("classifies a provider as degraded when only a subset of layers match", () => {
    const res = evaluateProviderResult(cloudflare, [
      {
        domain: "cloudflare.com",
        result: {
          domain: "cloudflare.com",
          scannedAt: "2026-11-21T00:00:00Z",
          dns: { nameservers: ["ns1.ns.cloudflare.com"], provider: { name: "Cloudflare", confidence: "high" } },
          cdn: { providers: [] },
          hosting: { ipAddresses: { v4: ["1.2.3.4"], v6: [] } },
        },
      },
    ]);

    expect(res.status).toBe("degraded");
    expect(res.matchedLayers).toEqual(["dns"]);
    expect(res.missedLayers).toEqual(["cdn", "hosting"]);
  });

  it("flags an unrecorded ASN as degraded when another layer matches and host is not behind a CDN", () => {
    const provider = {
      id: "acme",
      name: "Acme Cloud",
      cdn: { headers: { "X-Acme": "*" } },
      hosting: { asns: [64500] },
    };

    const res = evaluateProviderResult(provider, [
      {
        domain: "acme.example",
        result: {
          domain: "acme.example",
          scannedAt: "2026-11-21T00:00:00Z",
          cdn: { providers: [{ provider: { name: "Acme Cloud", confidence: "high" }, evidence: ["Header: x-acme"] }] },
          hosting: {
            ipAddresses: { v4: ["203.0.113.10"], v6: [] },
            asn: { number: 64501, name: "ACME-NEW" },
          },
        },
      },
    ]);

    expect(res.status).toBe("degraded");
    expect(res.newSignals).toEqual([
      {
        key: "asn:64501",
        type: "unrecorded_asn",
        domain: "acme.example",
        asn: 64501,
        asnName: "ACME-NEW",
      },
    ]);
  });

  it("does not emit unrecorded_asn when a platform runs on another known provider's ASN", () => {
    const vercel = {
      id: "vercel",
      name: "Vercel",
      cdn: { headers: { Server: "Vercel" }, is_platform: true },
      hosting: { asns: [922] },
    };

    const res = evaluateProviderResult(vercel, [
      {
        domain: "vercel.com",
        result: {
          domain: "vercel.com",
          scannedAt: "2026-11-22T00:00:00Z",
          cdn: {
            providers: [{ provider: { name: "Vercel", confidence: "high" }, evidence: ["Header: server: Vercel"] }],
          },
          hosting: {
            ipAddresses: { v4: ["76.76.21.21"], v6: [] },
            asn: { number: 16509, name: "AMAZON-02" },
            provider: { name: "Amazon Web Services", confidence: "high" },
            platform: { name: "Vercel", confidence: "high" },
          },
        },
      },
    ]);

    expect(res.status).toBe("passing");
    expect(res.newSignals).toEqual([]);
  });

  it("passes hosting for a hosting.is_cdn_edge provider when behindCdn matches on a third-party PoP ASN", () => {
    const bunnycdn = {
      id: "bunnycdn",
      name: "BunnyCDN",
      dns: { patterns: ["*.bunny.net"] },
      cdn: { headers: { Server: "BunnyCDN*" }, is_cdn_edge: true },
      hosting: { asns: [200325], is_cdn_edge: true },
    };

    const res = evaluateProviderResult(bunnycdn, [
      {
        domain: "bunny.net",
        result: {
          domain: "bunny.net",
          scannedAt: "2026-12-08T03:58:00Z",
          dns: {
            nameservers: ["kiki.bunny.net", "coco.bunny.net"],
            provider: { name: "BunnyCDN", confidence: "high" },
          },
          cdn: {
            providers: [
              {
                provider: { name: "BunnyCDN", confidence: "high" },
                evidence: ["Header: server: BunnyCDN-SIL1-915"],
              },
            ],
          },
          hosting: {
            ipAddresses: { v4: ["169.150.221.147"], v6: [] },
            asn: { number: 60068, name: "CDN77 Datacamp Limited" },
            behindCdn: "BunnyCDN",
          },
        },
      },
    ]);

    expect(res.status).toBe("passing");
    expect(res.matchedLayers).toEqual(["dns", "cdn", "hosting"]);
    expect(res.missedLayers).toEqual([]);
    expect(res.newSignals).toEqual([]);
    expect(res.hostingViaCdnOnly).toBe(true);
    expect(res.observedCdnEdgeAsns).toEqual([
      { domain: "bunny.net", asn: 60068, asnName: "CDN77 Datacamp Limited" },
    ]);
  });

  it("emits a visible hostingViaCdnOnly signal in JSON and Markdown when a CDN-edge provider's declared ASN never appears, and clears it when any domain matches directly", () => {
    const cdnEdgeProvider = {
      id: "cloudflare",
      name: "Cloudflare",
      dns: { patterns: ["*.ns.cloudflare.com"] },
      cdn: { headers: { "CF-Ray": "*" }, is_cdn_edge: true },
      hosting: { asns: [13335], is_cdn_edge: true },
    };

    const cdnOnlyScan = {
      domain: "edge-only.example",
      result: {
        domain: "edge-only.example",
        scannedAt: "2026-12-08T03:58:00Z",
        dns: {
          nameservers: ["art.ns.cloudflare.com"],
          provider: { name: "Cloudflare", confidence: "high" },
        },
        cdn: {
          providers: [
            { provider: { name: "Cloudflare", confidence: "high" }, evidence: ["Header: cf-ray"] },
          ],
        },
        hosting: {
          ipAddresses: { v4: ["198.51.100.10"], v6: [] },
          asn: { number: 64512, name: "UNDECLARED-EDGE-ASN" },
          behindCdn: "Cloudflare",
        },
      },
    };

    const cdnOnlyRes = evaluateProviderResult(cdnEdgeProvider, [cdnOnlyScan]);
    expect(cdnOnlyRes.status).toBe("passing");
    expect(cdnOnlyRes.hostingViaCdnOnly).toBe(true);
    expect(cdnOnlyRes.observedCdnEdgeAsns).toEqual([
      { domain: "edge-only.example", asn: 64512, asnName: "UNDECLARED-EDGE-ASN" },
    ]);

    const md = formatDriftMarkdown(summarizeReport([cdnOnlyRes], "2026-12-08T03:58:00Z"));
    expect(md).toContain("## Informational Notes");
    expect(md).toContain("`cloudflare` (Cloudflare)");
    expect(md).toContain("AS64512 (UNDECLARED-EDGE-ASN)");

    const mixedRes = evaluateProviderResult(cdnEdgeProvider, [
      cdnOnlyScan,
      {
        domain: "direct.example",
        result: {
          domain: "direct.example",
          scannedAt: "2026-12-08T03:58:00Z",
          dns: {
            nameservers: ["art.ns.cloudflare.com"],
            provider: { name: "Cloudflare", confidence: "high" },
          },
          cdn: {
            providers: [
              { provider: { name: "Cloudflare", confidence: "high" }, evidence: ["Header: cf-ray"] },
            ],
          },
          hosting: {
            ipAddresses: { v4: ["104.16.132.229"], v6: [] },
            asn: { number: 13335, name: "CLOUDFLARENET" },
            provider: { name: "Cloudflare", confidence: "high" },
            behindCdn: "Cloudflare",
          },
        },
      },
    ]);
    expect(mixedRes.status).toBe("passing");
    expect(mixedRes.hostingViaCdnOnly).toBeUndefined();
    expect(mixedRes.observedCdnEdgeAsns).toBeUndefined();
  });

  it("marks a hosting.is_cdn_edge provider as degraded when neither hosting.provider nor behindCdn matches", () => {
    const bunnycdn = {
      id: "bunnycdn",
      name: "BunnyCDN",
      dns: { patterns: ["*.bunny.net"] },
      cdn: { headers: { Server: "BunnyCDN*" }, is_cdn_edge: true },
      hosting: { asns: [200325], is_cdn_edge: true },
    };

    const noBehindCdn = evaluateProviderResult(bunnycdn, [
      {
        domain: "bunny.net",
        result: {
          domain: "bunny.net",
          scannedAt: "2026-12-08T03:58:00Z",
          dns: {
            nameservers: ["kiki.bunny.net"],
            provider: { name: "BunnyCDN", confidence: "high" },
          },
          cdn: {
            providers: [
              {
                provider: { name: "BunnyCDN", confidence: "high" },
                evidence: ["Header: server: BunnyCDN-SIL1-915"],
              },
            ],
          },
          hosting: {
            ipAddresses: { v4: ["169.150.221.147"], v6: [] },
          },
        },
      },
    ]);

    expect(noBehindCdn.status).toBe("degraded");
    expect(noBehindCdn.matchedLayers).toEqual(["dns", "cdn"]);
    expect(noBehindCdn.missedLayers).toEqual(["hosting"]);

    const differentBehindCdn = evaluateProviderResult(bunnycdn, [
      {
        domain: "bunny.net",
        result: {
          domain: "bunny.net",
          scannedAt: "2026-12-08T03:58:00Z",
          dns: {
            nameservers: ["kiki.bunny.net"],
            provider: { name: "BunnyCDN", confidence: "high" },
          },
          cdn: {
            providers: [
              {
                provider: { name: "BunnyCDN", confidence: "high" },
                evidence: ["Header: server: BunnyCDN-SIL1-915"],
              },
            ],
          },
          hosting: {
            ipAddresses: { v4: ["104.16.132.229"], v6: [] },
            asn: { number: 13335, name: "CLOUDFLARENET" },
            provider: { name: "Cloudflare", confidence: "high" },
            behindCdn: "Cloudflare",
          },
        },
      },
    ]);

    expect(differentBehindCdn.status).toBe("degraded");
    expect(differentBehindCdn.matchedLayers).toEqual(["dns", "cdn"]);
    expect(differentBehindCdn.missedLayers).toEqual(["hosting"]);
  });

  it("does not pass hosting via behindCdn when provider.hosting.is_cdn_edge is not enabled", () => {
    const standardHost = {
      id: "acme",
      name: "Acme Cloud",
      cdn: { headers: { "X-Acme": "*" } },
      hosting: { asns: [64500] },
    };

    const res = evaluateProviderResult(standardHost, [
      {
        domain: "acme.example",
        result: {
          domain: "acme.example",
          scannedAt: "2026-12-08T03:58:00Z",
          cdn: {
            providers: [
              {
                provider: { name: "Acme Cloud", confidence: "high" },
                evidence: ["Header: x-acme"],
              },
            ],
          },
          hosting: {
            ipAddresses: { v4: ["203.0.113.10"], v6: [] },
            asn: { number: 64599, name: "OTHER-NET" },
            behindCdn: "Acme Cloud",
          },
        },
      },
    ]);

    expect(res.status).toBe("degraded");
    expect(res.matchedLayers).toEqual(["cdn"]);
    expect(res.missedLayers).toEqual(["hosting"]);
  });

  it("classifies a provider as failing when all domains error or zero layers match", () => {
    const errRes = evaluateProviderResult(cloudflare, [
      { domain: "cloudflare.com", result: null, error: "timed out after 10000ms" },
    ]);
    expect(errRes.status).toBe("failing");

    const missRes = evaluateProviderResult(cloudflare, [
      {
        domain: "cloudflare.com",
        result: {
          domain: "cloudflare.com",
          scannedAt: "2026-11-21T00:00:00Z",
          dns: { nameservers: [] },
          cdn: { providers: [] },
          hosting: { ipAddresses: { v4: [], v6: [] } },
        },
      },
    ]);
    expect(missRes.status).toBe("failing");
  });

  it("summarizes counts and formats Markdown drift table", () => {
    const report = summarizeReport(
      [
        {
          id: "vercel",
          name: "Vercel",
          website: null,
          status: "passing",
          expectedLayers: ["cdn"],
          matchedLayers: ["cdn"],
          missedLayers: [],
          newSignals: [],
          domains: [],
        },
        {
          id: "acme",
          name: "Acme",
          website: null,
          status: "failing",
          expectedLayers: ["dns"],
          matchedLayers: [],
          missedLayers: ["dns"],
          newSignals: [],
          domains: [],
        },
      ],
      "2026-11-21T09:00:00Z",
    );

    expect(report.counts).toEqual({ passing: 1, degraded: 0, failing: 1 });
    const md = formatDriftMarkdown(report);
    expect(md).toContain("**Passing:** 1");
    expect(md).toContain("**Failing:** 1");
    expect(md).toContain("`acme` (Acme)");
    expect(md).not.toContain("`vercel`");
  });

  it("preserves partial results emitted via onResult when a scan times out and does not mark unfinished layers as missed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cloudtracer-verify-"));
    try {
      writeFileSync(
        join(dir, "route53.json"),
        JSON.stringify({
          id: "route53",
          name: "Amazon Route 53",
          verification_domains: ["slack.com"],
          dns: { patterns: ["*.awsdns-*"] },
          thirdparty: { scripts: ["example-sdk.js"], category: "analytics" },
        }),
      );

      const report = await runVerification({
        providersDir: dir,
        timeoutMs: 30,
        scanFn: (domain: string, opts: { onResult?: (partial: unknown) => void }) =>
          new Promise(() => {
            opts.onResult?.({
              domain,
              scannedAt: "2026-11-22T00:00:00Z",
              dns: {
                nameservers: ["ns-166.awsdns-20.com"],
                provider: { name: "Amazon Route 53", confidence: "high" },
              },
            });
          }),
      });

      expect(report.counts).toEqual({ passing: 1, degraded: 0, failing: 0 });
      expect(report.providers[0].status).toBe("passing");
      expect(report.providers[0].matchedLayers).toEqual(["dns"]);
      expect(report.providers[0].missedLayers).toEqual([]);
      expect(report.providers[0].timedOutLayers).toEqual(["thirdparty"]);
      expect(report.providers[0].domains[0].timedOut).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("treats hosting as timed out rather than missed when cdn has not finished on a timed-out partial", () => {
    const ghPages = {
      id: "github_pages",
      name: "GitHub Pages",
      cdn: { headers: { Server: "GitHub.com" }, is_platform: true },
      hosting: { asns: [36459], ips: ["185.199.108.153"] },
    };

    const res = evaluateProviderResult(ghPages, [
      {
        domain: "cloudtracer.dev",
        timedOut: true,
        result: {
          domain: "cloudtracer.dev",
          scannedAt: "2026-11-22T00:00:00Z",
          hosting: {
            ipAddresses: { v4: ["104.21.54.121"], v6: [] },
            provider: { name: "Cloudflare", confidence: "high" },
          },
        },
      },
    ]);

    expect(res.missedLayers).toEqual([]);
    expect(res.timedOutLayers).toEqual(["cdn", "hosting"]);
  });

  it("rejects unknown or unconfigured --provider filters", async () => {
    await expect(
      runVerification({ providerFilter: "nope", scanFn: async () => ({}) }),
    ).rejects.toThrow('Unknown provider slug "nope"');

    const tmp = mkdtempSync(join(tmpdir(), "ct-verify-unconfigured-"));
    try {
      writeFileSync(
        join(tmp, "unconfigured.json"),
        JSON.stringify({
          id: "unconfigured",
          name: "Unconfigured DNS",
          dns: { patterns: ["*.example-dns.net"] },
        }),
      );
      await expect(
        runVerification({
          providersDir: tmp,
          providerFilter: "unconfigured",
          scanFn: async () => ({}),
        }),
      ).rejects.toThrow('Provider "unconfigured" has no verification_domains configured');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
