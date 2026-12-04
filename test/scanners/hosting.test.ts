import { describe, it, expect, vi, beforeEach } from "vitest";
import { scanHosting } from "../../src/scanners/hosting.js";
import { mockPlatform } from "../helpers/platform.js";

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

function dohTxtResponse(records: string[]) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      Status: 0,
      Answer: records.map((r) => ({
        name: "query",
        type: 16,
        TTL: 300,
        data: `"${r}"`,
      })),
    }),
  };
}

function ripePrefixOverviewResponse(asn: number, holder: string) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      data: {
        asns: [{ asn, holder }],
      },
    }),
  };
}

beforeEach(() => {
  mockFetch.mockReset();
});

describe("scanHosting (ASN lookup & fallbacks)", () => {
  it("resolves ASN and provider via primary platform DNS without calling fetch", async () => {
    const resolveTxt = vi.fn(async (name: string) => {
      if (name === "229.132.16.104.origin.asn.cymru.com") {
        return ["13335 | 104.16.128.0/20 | US | arin | 2014-03-28"];
      }
      if (name === "AS13335.asn.cymru.com") {
        return ["13335 | US | arin | 2010-07-14 | CLOUDFLARENET, US"];
      }
      return [];
    });

    const result = await scanHosting(
      "cloudflare.com",
      mockPlatform({
        dns: {
          resolveA: vi.fn().mockResolvedValue(["104.16.132.229"]),
          resolveAaaa: vi.fn().mockResolvedValue(["2606:4700::6810:84e5"]),
          resolveTxt,
        },
      }),
    );

    expect(result).toEqual({
      ipAddresses: {
        v4: ["104.16.132.229"],
        v6: ["2606:4700::6810:84e5"],
      },
      asn: { number: 13335, name: "CLOUDFLARENET, US" },
      provider: { name: "Cloudflare", confidence: "high" },
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("falls back to Cloudflare DoH when primary platform DNS returns empty", async () => {
    mockFetch
      .mockResolvedValueOnce(
        dohTxtResponse(["15169 | 142.250.80.0/24 | US | arin | 2012-05-24"]),
      )
      .mockResolvedValueOnce(
        dohTxtResponse(["15169 | US | arin | 2000-03-30 | GOOGLE, US"]),
      );

    const result = await scanHosting(
      "google.com",
      mockPlatform({
        dns: {
          resolveA: vi.fn().mockResolvedValue(["142.250.80.46"]),
          resolveAaaa: vi.fn().mockResolvedValue([]),
          resolveTxt: vi.fn().mockResolvedValue([]),
        },
      }),
    );

    expect(result.asn).toEqual({ number: 15169, name: "GOOGLE, US" });
    expect(result.provider?.name).toBe("Google Cloud Platform");
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(String(mockFetch.mock.calls[0][0])).toContain(
      "cloudflare-dns.com/dns-query?name=46.80.250.142.origin.asn.cymru.com&type=TXT",
    );
    expect(String(mockFetch.mock.calls[1][0])).toContain(
      "cloudflare-dns.com/dns-query?name=AS15169.asn.cymru.com&type=TXT",
    );
  });

  it("falls back to Cloudflare DoH for ASN name when primary origin succeeds but name query fails", async () => {
    const resolveTxt = vi.fn(async (name: string) => {
      if (name === "26.90.65.172.origin.asn.cymru.com") {
        return ["13335 | 172.65.80.0/20 | US | arin | 2015-02-25"];
      }
      return [];
    });

    mockFetch.mockResolvedValueOnce(
      dohTxtResponse(["13335 | US | arin | 2010-07-14 | CLOUDFLARENET, US"]),
    );

    const result = await scanHosting(
      "nist.gov",
      mockPlatform({
        dns: {
          resolveA: vi.fn().mockResolvedValue(["172.65.90.26"]),
          resolveAaaa: vi.fn().mockResolvedValue([]),
          resolveTxt,
        },
      }),
    );

    expect(result.asn).toEqual({ number: 13335, name: "CLOUDFLARENET, US" });
    expect(result.provider?.name).toBe("Cloudflare");
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(String(mockFetch.mock.calls[0][0])).toContain(
      "cloudflare-dns.com/dns-query?name=AS13335.asn.cymru.com&type=TXT",
    );
  });

  it("falls back to RIPE Stat prefix-overview when both platform DNS and DoH fail", async () => {
    mockFetch
      .mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({}) })
      .mockResolvedValueOnce(
        ripePrefixOverviewResponse(16509, "AMAZON-02 - Amazon.com, Inc."),
      );

    const result = await scanHosting(
      "stripe.com",
      mockPlatform({
        dns: {
          resolveA: vi.fn().mockResolvedValue(["198.137.150.111"]),
          resolveAaaa: vi.fn().mockResolvedValue([]),
          resolveTxt: vi.fn().mockResolvedValue([]),
        },
      }),
    );

    expect(result.asn).toEqual({
      number: 16509,
      name: "AMAZON-02 - Amazon.com, Inc.",
    });
    expect(result.provider?.name).toBe("Amazon Web Services");
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(String(mockFetch.mock.calls[1][0])).toBe(
      "https://stat.ripe.net/data/prefix-overview/data.json?resource=198.137.150.111",
    );
  });

  it("returns undefined asn gracefully when all lookup sources fail", async () => {
    mockFetch.mockRejectedValue(new Error("offline"));

    const result = await scanHosting(
      "example.com",
      mockPlatform({
        dns: {
          resolveA: vi.fn().mockResolvedValue(["93.184.216.34"]),
          resolveAaaa: vi.fn().mockResolvedValue([]),
          resolveTxt: vi.fn().mockResolvedValue([]),
        },
      }),
    );

    expect(result).toEqual({
      ipAddresses: { v4: ["93.184.216.34"], v6: [] },
    });
  });

  it("skips duplicate Cloudflare DoH fallback when platform.dns.isDoh is true", async () => {
    mockFetch.mockResolvedValueOnce(
      ripePrefixOverviewResponse(16509, "AMAZON-02 - Amazon.com, Inc."),
    );

    const result = await scanHosting(
      "stripe.com",
      mockPlatform({
        dns: {
          isDoh: true,
          resolveA: vi.fn().mockResolvedValue(["198.137.150.111"]),
          resolveAaaa: vi.fn().mockResolvedValue([]),
          resolveTxt: vi.fn().mockResolvedValue([]),
        },
      }),
    );

    expect(result.asn).toEqual({
      number: 16509,
      name: "AMAZON-02 - Amazon.com, Inc.",
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(String(mockFetch.mock.calls[0][0])).toBe(
      "https://stat.ripe.net/data/prefix-overview/data.json?resource=198.137.150.111",
    );
  });

  it("skips duplicate DoH ASN name query when platform.dns.isDoh is true", async () => {
    const resolveTxt = vi.fn(async (name: string) => {
      if (name === "26.90.65.172.origin.asn.cymru.com") {
        return ["13335 | 172.65.80.0/20 | US | arin | 2015-02-25"];
      }
      return [];
    });

    const result = await scanHosting(
      "nist.gov",
      mockPlatform({
        dns: {
          isDoh: true,
          resolveA: vi.fn().mockResolvedValue(["172.65.90.26"]),
          resolveAaaa: vi.fn().mockResolvedValue([]),
          resolveTxt,
        },
      }),
    );

    expect(result.asn).toEqual({ number: 13335, name: "AS13335" });
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
