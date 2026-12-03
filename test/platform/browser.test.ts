import { describe, it, expect, vi, beforeEach } from "vitest";
import { browserPlatform } from "../../src/platform/browser.js";

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

function dohResponse(answer: { name?: string; type: number; data: string }[]) {
  return {
    ok: true,
    json: async () => ({
      Status: 0,
      Answer: answer.map((a) => ({ name: a.name ?? "x", TTL: 300, ...a })),
    }),
  };
}

beforeEach(() => {
  mockFetch.mockReset();
});

describe("browserPlatform.dns (DNS-over-HTTPS)", () => {
  it("resolves NS records and strips the trailing dot", async () => {
    mockFetch.mockResolvedValueOnce(
      dohResponse([
        { type: 2, data: "ns1.example.com." },
        { type: 2, data: "ns2.example.com." },
      ]),
    );

    const result = await browserPlatform.dns.resolveNs("example.com");
    expect(result).toEqual(["ns1.example.com", "ns2.example.com"]);

    // Confirms it hit the DoH endpoint with the right type.
    const url = mockFetch.mock.calls[0][0] as string;
    expect(url).toContain("cloudflare-dns.com");
    expect(url).toContain("type=NS");
  });

  it("resolves A records and ignores entries of other types", async () => {
    mockFetch.mockResolvedValueOnce(
      dohResponse([
        { type: 5, data: "alias.example.com." }, // CNAME in the chain, ignored
        { type: 1, data: "93.184.216.34" },
      ]),
    );

    const result = await browserPlatform.dns.resolveA("example.com");
    expect(result).toEqual(["93.184.216.34"]);
  });

  it("parses MX records into priority/exchange", async () => {
    mockFetch.mockResolvedValueOnce(
      dohResponse([
        { type: 15, data: "10 mail.example.com." },
        { type: 15, data: "20 alt.example.com." },
      ]),
    );

    const result = await browserPlatform.dns.resolveMx("example.com");
    expect(result).toEqual([
      { priority: 10, exchange: "mail.example.com" },
      { priority: 20, exchange: "alt.example.com" },
    ]);
  });

  it("unquotes TXT records (including the cymru ASN format)", async () => {
    mockFetch.mockResolvedValueOnce(
      dohResponse([
        { type: 16, data: '"15169 | 8.8.8.0/24 | US | arin | "' },
      ]),
    );

    const result = await browserPlatform.dns.resolveTxt("8.8.8.8.origin.asn.cymru.com");
    expect(result).toEqual(["15169 | 8.8.8.0/24 | US | arin | "]);
  });

  it("returns [] when the DoH status is an error", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ Status: 2, Answer: [] }),
    });

    expect(await browserPlatform.dns.resolveCname("example.com")).toEqual([]);
  });

  it("returns [] when the request throws", async () => {
    mockFetch.mockRejectedValueOnce(new Error("network down"));
    expect(await browserPlatform.dns.resolveA("example.com")).toEqual([]);
  });
});

describe("browserPlatform.getCertificate (CertSpotter + crt.sh fallback)", () => {
  it("resolves the most recent valid non-revoked cert from CertSpotter without hitting crt.sh", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => [
        {
          dns_names: ["example.com", "www.example.com", "example.com"],
          issuer: {
            friendly_name: "Google Trust Services",
            name: "C=US, O=Google Trust Services, CN=WE2",
          },
          not_before: "2025-06-01T00:00:00Z",
          not_after: "2035-06-01T00:00:00Z",
          revoked: false,
        },
        {
          // newer but revoked, should not be preferred over active cert
          dns_names: ["example.com"],
          issuer: {
            friendly_name: "Revoked CA",
            name: "C=US, O=Revoked CA, CN=Revoked",
          },
          not_before: "2026-01-01T00:00:00Z",
          not_after: "2036-01-01T00:00:00Z",
          revoked: true,
        },
        {
          // older issuance, should not be chosen
          dns_names: ["example.com"],
          issuer: {
            friendly_name: "Old CA",
            name: "C=US, O=Old CA, CN=Old",
          },
          not_before: "2019-01-01T00:00:00Z",
          not_after: "2019-06-01T00:00:00Z",
          revoked: false,
        },
      ],
    });

    const ssl = await browserPlatform.getCertificate("example.com");
    expect(ssl).toBeDefined();
    expect(ssl!.issuer).toBe("Google Trust Services");
    expect(ssl!.subject).toBe("example.com");
    expect(ssl!.san).toEqual(["example.com", "www.example.com"]); // deduped
    expect(ssl!.protocol).toBe("unknown");
    expect(ssl!.daysUntilExpiry).toBeGreaterThan(0);
    expect(ssl!.validTo).toBe("2035-06-01T00:00:00.000Z");

    // Only CertSpotter was queried; crt.sh was not called.
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const url = mockFetch.mock.calls[0][0] as string;
    expect(url).toContain("api.certspotter.com/v1/issuances");
    expect(url).toContain("domain=example.com");
    expect(url).toContain("match_wildcards=true");
  });

  it("matches single-label wildcard SANs and falls back to friendly_name when issuer.name is absent", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => [
        {
          dns_names: ["*.google.com"],
          issuer: { friendly_name: "Google Trust Services" },
          not_before: "2025-01-01T00:00:00Z",
          not_after: "2035-01-01T00:00:00Z",
          revoked: false,
        },
        {
          // newer but does not cover mail.google.com
          dns_names: ["other.google.com"],
          issuer: { friendly_name: "Other CA" },
          not_before: "2026-01-01T00:00:00Z",
          not_after: "2036-01-01T00:00:00Z",
          revoked: false,
        },
      ],
    });

    const ssl = await browserPlatform.getCertificate("mail.google.com");
    expect(ssl).toBeDefined();
    expect(ssl!.issuer).toBe("Google Trust Services");
    expect(ssl!.subject).toBe("*.google.com");
    expect(ssl!.san).toEqual(["*.google.com"]);
  });

  it("falls back to crt.sh when CertSpotter returns HTTP 429", async () => {
    mockFetch
      .mockResolvedValueOnce({ ok: false, status: 429 })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          {
            issuer_name: "C=US, O=Let's Encrypt, CN=R3",
            common_name: "example.com",
            name_value: "example.com\nwww.example.com\nexample.com",
            not_before: "2020-01-01T00:00:00",
            not_after: "2030-01-01T00:00:00",
          },
          {
            issuer_name: "C=US, O=Old CA, CN=Old",
            common_name: "example.com",
            name_value: "example.com",
            not_before: "2019-01-01T00:00:00",
            not_after: "2019-06-01T00:00:00",
          },
        ],
      })
      .mockResolvedValueOnce({ ok: false, status: 502 });

    const ssl = await browserPlatform.getCertificate("example.com");
    expect(ssl).toBeDefined();
    expect(ssl!.issuer).toBe("Let's Encrypt");
    expect(ssl!.subject).toBe("example.com");
    expect(ssl!.san).toEqual(["example.com", "www.example.com"]);
    expect(ssl!.validTo).toBe("2030-01-01T00:00:00.000Z");
  });

  it("falls back to crt.sh when CertSpotter returns an empty array", async () => {
    mockFetch
      .mockResolvedValueOnce({ ok: true, json: async () => [] })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          {
            issuer_name: "CN=Some Internal CA",
            common_name: "internal.example",
            name_value: "internal.example",
            not_before: "2025-01-01T00:00:00",
            not_after: "2035-01-01T00:00:00",
          },
        ],
      })
      .mockResolvedValueOnce({ ok: false, status: 502 });

    const ssl = await browserPlatform.getCertificate("internal.example");
    expect(ssl!.issuer).toBe("Some Internal CA");
  });

  it("resolves from the second crt.sh variant when CertSpotter and first crt.sh variant fail", async () => {
    mockFetch
      .mockRejectedValueOnce(new Error("certspotter timeout"))
      .mockRejectedValueOnce(new Error("502 bad gateway"))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          {
            issuer_name: "C=US, O=Let's Encrypt, CN=R3",
            common_name: "example.com",
            name_value: "example.com",
            not_before: "2025-01-01T00:00:00",
            not_after: "2035-01-01T00:00:00",
          },
        ],
      });

    const ssl = await browserPlatform.getCertificate("example.com");
    expect(ssl!.issuer).toBe("Let's Encrypt");
  });

  it("returns undefined when both CertSpotter and crt.sh return empty results", async () => {
    mockFetch
      .mockResolvedValueOnce({ ok: true, json: async () => [] })
      .mockResolvedValueOnce({ ok: true, json: async () => [] })
      .mockResolvedValueOnce({ ok: true, json: async () => [] });
    expect(await browserPlatform.getCertificate("example.com")).toBeUndefined();
  });

  it("returns undefined when all CT requests fail", async () => {
    mockFetch
      .mockRejectedValueOnce(new Error("certspotter timeout"))
      .mockRejectedValueOnce(new Error("crt.sh timeout"))
      .mockRejectedValueOnce(new Error("crt.sh 502"));
    expect(await browserPlatform.getCertificate("example.com")).toBeUndefined();
  });
});

describe("browserPlatform capabilities", () => {
  it("omits whois and measureTlsMs (not possible in the browser)", () => {
    expect(browserPlatform.whois).toBeUndefined();
    expect(browserPlatform.measureTlsMs).toBeUndefined();
  });
});
