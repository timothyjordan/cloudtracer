import { describe, it, expect, vi, beforeEach } from "vitest";
import { scanDomain, resetRdapBootstrapCache } from "../../src/scanners/domain.js";
import { mockPlatform } from "../helpers/platform.js";

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

function rdapResponse(registrar: string) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      entities: [
        {
          roles: ["registrar"],
          vcardArray: ["vcard", [["fn", {}, "text", registrar]]],
        },
      ],
      events: [
        { eventAction: "registration", eventDate: "2010-01-01T00:00:00Z" },
        { eventAction: "expiration", eventDate: "2030-01-01T00:00:00Z" },
      ],
    }),
  };
}

function ianaBootstrapResponse(services: Array<[string[], string[]]>) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ services }),
  };
}

beforeEach(() => {
  mockFetch.mockReset();
  resetRdapBootstrapCache();
});

describe("scanDomain (RDAP)", () => {
  it("parses the registrar from an RDAP response and sends a User-Agent header", async () => {
    mockFetch.mockResolvedValueOnce(rdapResponse("Squarespace Domains II LLC"));

    const result = await scanDomain("example.com", mockPlatform());
    expect(result).toEqual({
      registrar: "Squarespace Domains II LLC",
      registeredDate: "2010-01-01T00:00:00Z",
      expirationDate: "2030-01-01T00:00:00Z",
      source: "rdap",
    });

    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers["user-agent"]).toMatch(/cloudtracer/i);
    expect(headers["accept"]).toBe("application/rdap+json");
  });

  it("retries once on a transient network failure", async () => {
    mockFetch
      .mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValueOnce(rdapResponse("GoDaddy.com, LLC"));

    const result = await scanDomain("example.com", mockPlatform());
    expect(result?.registrar).toBe("GoDaddy.com, LLC");
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("retries on a 5xx response", async () => {
    mockFetch
      .mockResolvedValueOnce({ ok: false, status: 502, json: async () => ({}) })
      .mockResolvedValueOnce(rdapResponse("Cloudflare, Inc."));

    const result = await scanDomain("example.com", mockPlatform());
    expect(result?.registrar).toBe("Cloudflare, Inc.");
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("falls back immediately to IANA RDAP bootstrap on 403 from rdap.org", async () => {
    mockFetch
      .mockResolvedValueOnce({ ok: false, status: 403, json: async () => ({}) })
      .mockResolvedValueOnce(
        ianaBootstrapResponse([
          [["dev"], ["https://pubapi.registry.google/rdap/"]],
        ]),
      )
      .mockResolvedValueOnce(rdapResponse("Porkbun LLC"));

    const result = await scanDomain("cloudtracer.dev", mockPlatform());
    expect(result).toEqual({
      registrar: "Porkbun LLC",
      registeredDate: "2010-01-01T00:00:00Z",
      expirationDate: "2030-01-01T00:00:00Z",
      source: "rdap",
    });
    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(mockFetch.mock.calls[1][0]).toBe("https://data.iana.org/rdap/dns.json");
    expect(mockFetch.mock.calls[2][0]).toBe(
      "https://pubapi.registry.google/rdap/domain/cloudtracer.dev",
    );
  });

  it("reuses the cached IANA bootstrap map across subsequent fallbacks", async () => {
    mockFetch
      .mockResolvedValueOnce({ ok: false, status: 403, json: async () => ({}) })
      .mockResolvedValueOnce(
        ianaBootstrapResponse([
          [["gov"], ["https://rdap.nic.gov/rdap/"]],
          [["org"], ["https://rdap.publicinterestregistry.org/rdap/"]],
        ]),
      )
      .mockResolvedValueOnce(rdapResponse("get.gov"))
      .mockResolvedValueOnce({ ok: false, status: 403, json: async () => ({}) })
      .mockResolvedValueOnce(rdapResponse("MarkMonitor Inc."));

    const govResult = await scanDomain("nist.gov", mockPlatform());
    const orgResult = await scanDomain("wikipedia.org", mockPlatform());

    expect(govResult?.registrar).toBe("get.gov");
    expect(orgResult?.registrar).toBe("MarkMonitor Inc.");
    // 1st call: rdap.org (403) + IANA bootstrap + nic.gov; 2nd call: rdap.org (403) + PIR (cached bootstrap)
    expect(mockFetch).toHaveBeenCalledTimes(5);
  });

  it("ignores non-HTTPS bootstrap URLs and falls back to whois", async () => {
    mockFetch
      .mockResolvedValueOnce({ ok: false, status: 403, json: async () => ({}) })
      .mockResolvedValueOnce(
        ianaBootstrapResponse([[["example"], ["http://insecure.rdap.test/"]]]),
      );
    const whois = vi.fn().mockResolvedValue({
      registrar: "From WHOIS",
      source: "whois" as const,
    });

    const result = await scanDomain("site.example", mockPlatform({ whois }));
    expect(result?.registrar).toBe("From WHOIS");
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("does not retry a 404 (authoritative no-record) and falls back to whois", async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 404, json: async () => ({}) });
    const whois = vi.fn().mockResolvedValue({
      registrar: "From WHOIS",
      source: "whois" as const,
    });

    const result = await scanDomain("example.com", mockPlatform({ whois }));
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(result?.registrar).toBe("From WHOIS");
  });

  it("returns undefined when rdap.org and IANA bootstrap both fail and no whois is available", async () => {
    mockFetch.mockRejectedValue(new Error("offline"));

    const result = await scanDomain("example.com", mockPlatform());
    expect(result).toBeUndefined();
    // 2 attempts against rdap.org + 1 attempt to fetch IANA bootstrap
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });
});
