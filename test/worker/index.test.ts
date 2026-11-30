import { describe, it, expect, vi } from "vitest";
import {
  handleRequest,
  hasNonPublicIp,
  normalizePublicHostname,
  prefersMarkdown,
  type WorkerEnv,
} from "../../worker/index.js";

function createMockEnv(files: Record<string, { body: string; contentType: string }>): WorkerEnv {
  return {
    ASSETS: {
      async fetch(input: RequestInfo | URL): Promise<Response> {
        const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
        const file = files[url.pathname];
        if (!file) return new Response("Not found", { status: 404 });
        return new Response(file.body, {
          status: 200,
          headers: { "Content-Type": file.contentType },
        });
      },
    },
  };
}

describe("Cloudflare Worker (cloudtracer.dev)", () => {
  const env = createMockEnv({
    "/index.html": { body: "<html>home</html>", contentType: "text/html; charset=utf-8" },
    "/index.md": { body: "# CloudTracer", contentType: "text/plain" },
    "/compare.html": { body: "<html>compare</html>", contentType: "text/html; charset=utf-8" },
    "/compare.md": { body: "# Compare", contentType: "text/plain" },
    "/fonts/inter.woff2": { body: "font", contentType: "font/woff2" },
  });

  it("serves HTML by default with Link, Vary, and security headers", async () => {
    const res = await handleRequest(
      new Request("https://cloudtracer.dev/", {
        headers: { Accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
      }),
      env,
    );

    expect(res.status).toBe(200);
    expect(await res.text()).toBe("<html>home</html>");
    expect(res.headers.get("Vary")).toBe("Accept");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Link")).toContain('</index.md>; rel="alternate"; type="text/markdown"');
    expect(res.headers.get("Link")).toContain('</.well-known/agent-skills/index.json>; rel="agent-skills"');
  });

  it("negotiates Accept: text/markdown on canonical routes", async () => {
    const res = await handleRequest(
      new Request("https://cloudtracer.dev/compare", {
        headers: { Accept: "text/markdown, text/html;q=0.5" },
      }),
      env,
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    expect(res.headers.get("Vary")).toBe("Accept");
    expect(await res.text()).toBe("# Compare");
  });

  it("sets immutable cache headers on self-hosted fonts", async () => {
    const res = await handleRequest(
      new Request("https://cloudtracer.dev/fonts/inter.woff2"),
      env,
    );
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
  });

  it("redirects www.cloudtracer.dev to cloudtracer.dev", async () => {
    const res = await handleRequest(
      new Request("https://www.cloudtracer.dev/compare"),
      env,
    );
    expect(res.status).toBe(301);
    expect(res.headers.get("Location")).toBe("https://cloudtracer.dev/compare");
  });

  it("validates public hostnames and rejects SSRF targets", () => {
    expect(normalizePublicHostname("Example.COM")).toBe("example.com");
    expect(normalizePublicHostname("https://cloudtracer.dev/path")).toBe("cloudtracer.dev");
    expect(normalizePublicHostname("localhost")).toBeNull();
    expect(normalizePublicHostname("127.0.0.1")).toBeNull();
    expect(normalizePublicHostname("169.254.169.254")).toBeNull();
    expect(normalizePublicHostname("[::1]")).toBeNull();
    expect(normalizePublicHostname("metadata.google.internal")).toBeNull();
    expect(normalizePublicHostname("printer.local")).toBeNull();
  });

  it("handles /api/scan with SSRF guards and returns JSON ScanResult", async () => {
    const badMethod = await handleRequest(
      new Request("https://cloudtracer.dev/api/scan?domain=example.com", { method: "POST" }),
      env,
    );
    expect(badMethod.status).toBe(405);

    const badDomain = await handleRequest(
      new Request("https://cloudtracer.dev/api/scan?domain=169.254.169.254"),
      env,
    );
    expect(badDomain.status).toBe(400);

    const scanFn = vi.fn().mockResolvedValue({
      domain: "example.com",
      scannedAt: "2026-11-30T00:00:00Z",
      hosting: { ipAddresses: { v4: ["93.184.216.34"], v6: [] } },
    });
    const okRes = await handleRequest(
      new Request("https://cloudtracer.dev/api/scan?domain=example.com"),
      env,
      { scanFn },
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("Cache-Control")).toBe("no-store");
    expect(await okRes.json()).toMatchObject({ domain: "example.com" });

    const privateScanFn = vi.fn().mockResolvedValue({
      domain: "rebind.example",
      scannedAt: "2026-11-30T00:00:00Z",
      hosting: { ipAddresses: { v4: ["10.0.0.1"], v6: [] } },
    });
    const blockedRes = await handleRequest(
      new Request("https://cloudtracer.dev/api/scan?domain=rebind.example"),
      env,
      { scanFn: privateScanFn },
    );
    expect(blockedRes.status).toBe(400);
    expect(hasNonPublicIp({ domain: "x", scannedAt: "", hosting: { ipAddresses: { v4: ["127.0.0.1"], v6: [] } } })).toBe(true);
  });

  it("parses Accept quality values accurately", () => {
    expect(prefersMarkdown("text/markdown")).toBe(true);
    expect(prefersMarkdown("text/html, text/markdown;q=0.5")).toBe(false);
    expect(prefersMarkdown("text/markdown;q=0.9, text/html;q=0.8")).toBe(true);
    expect(prefersMarkdown("text/markdown;q=0")).toBe(false);
  });
});
