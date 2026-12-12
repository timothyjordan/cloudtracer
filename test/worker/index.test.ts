import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  handleRequest,
  hasNonPublicIp,
  normalizePublicHostname,
  prefersMarkdown,
  resetRateLimitStore,
  type CacheLike,
  type WorkerEnv,
} from "../../worker/index.js";

function createMockEnv(
  files: Record<string, { body: string; contentType: string }>,
  extra?: Partial<WorkerEnv>,
): WorkerEnv {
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
    ...extra,
  };
}

function createMemoryCache(): CacheLike {
  const store = new Map<string, Response>();
  return {
    async match(request: RequestInfo | URL): Promise<Response | undefined> {
      const key = typeof request === "string" ? request : request instanceof URL ? request.toString() : request.url;
      const hit = store.get(key);
      return hit ? hit.clone() : undefined;
    },
    async put(request: RequestInfo | URL, response: Response): Promise<void> {
      const key = typeof request === "string" ? request : request instanceof URL ? request.toString() : request.url;
      store.set(key, response.clone());
    },
  };
}

describe("Cloudflare Worker (cloudtracer.dev)", () => {
  const env = createMockEnv({
    "/index.html": { body: "<html>home</html>", contentType: "text/html" },
    "/index.md": { body: "# CloudTracer", contentType: "text/plain" },
    "/compare.html": { body: "<html>compare</html>", contentType: "text/html" },
    "/compare.md": { body: "# Compare", contentType: "text/plain" },
    "/scan.html": { body: "<html>scan</html>", contentType: "text/html" },
    "/scan.md": { body: "# Scan", contentType: "text/plain" },
    "/privacy.html": { body: "<html>privacy</html>", contentType: "text/html" },
    "/privacy.md": { body: "# Privacy", contentType: "text/plain" },
    "/fonts/inter.woff2": { body: "font", contentType: "font/woff2" },
  });

  beforeEach(() => {
    resetRateLimitStore();
  });

  it("disables Wrangler html_handling redirects so canonical .html routes never loop", () => {
    const raw = readFileSync(resolve(process.cwd(), "wrangler.jsonc"), "utf8");
    const config = JSON.parse(raw) as { assets?: { html_handling?: string } };
    expect(config.assets?.html_handling).toBe("none");
  });

  it("serves HTML by default with Link, Vary, charset, and security headers", async () => {
    const res = await handleRequest(
      new Request("https://cloudtracer.dev/", {
        headers: { Accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
      }),
      env,
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(await res.text()).toBe("<html>home</html>");
    expect(res.headers.get("Vary")).toBe("Accept");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Link")).toContain('</index.md>; rel="alternate"; type="text/markdown"');
    expect(res.headers.get("Link")).toContain('</.well-known/agent-skills/index.json>; rel="agent-skills"');
  });

  it("negotiates Accept: text/markdown on canonical routes with canonical Link header", async () => {
    const res = await handleRequest(
      new Request("https://cloudtracer.dev/compare", {
        headers: { Accept: "text/markdown, text/html;q=0.5" },
      }),
      env,
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    expect(res.headers.get("Vary")).toBe("Accept");
    expect(res.headers.get("Link")).toContain('<https://cloudtracer.dev/compare.html>; rel="canonical"');
    expect(await res.text()).toBe("# Compare");
  });

  it("sends canonical Link headers on direct .md mirror requests", async () => {
    const cases: Array<[string, string]> = [
      ["/index.md", "https://cloudtracer.dev/"],
      ["/compare.md", "https://cloudtracer.dev/compare.html"],
      ["/scan.md", "https://cloudtracer.dev/scan.html"],
      ["/privacy.md", "https://cloudtracer.dev/privacy.html"],
    ];

    for (const [mdPath, canonicalUrl] of cases) {
      const res = await handleRequest(new Request(`https://cloudtracer.dev${mdPath}`), env);
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
      expect(res.headers.get("Link")).toContain(`<${canonicalUrl}>; rel="canonical"`);
      expect(res.headers.get("Link")).toContain('</.well-known/agent-skills/index.json>; rel="agent-skills"');
      expect(res.headers.get("Link")).toContain('</AGENTS.md>; rel="describedby"; type="text/markdown"');
    }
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

  it("handles /api/scan with pre-scan and post-scan SSRF guards and caches successful results", async () => {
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

    // Pre-scan DNS check rejects private targets before runScan is called.
    const skippedScanFn = vi.fn();
    const preBlocked = await handleRequest(
      new Request("https://cloudtracer.dev/api/scan?domain=127.0.0.1.nip.io"),
      env,
      {
        resolveIpsFn: vi.fn().mockResolvedValue(["127.0.0.1"]),
        scanFn: skippedScanFn,
      },
    );
    expect(preBlocked.status).toBe(400);
    expect(skippedScanFn).not.toHaveBeenCalled();

    // Successful scan is cached for 300s and subsequent requests reuse the cache.
    const cache = createMemoryCache();
    const resolveIpsFn = vi.fn().mockResolvedValue(["93.184.216.34"]);
    const scanFn = vi.fn().mockResolvedValue({
      domain: "example.com",
      scannedAt: "2026-11-30T00:00:00Z",
      hosting: { ipAddresses: { v4: ["93.184.216.34"], v6: [] } },
    });
    const okRes = await handleRequest(
      new Request("https://cloudtracer.dev/api/scan?domain=example.com"),
      env,
      { resolveIpsFn, scanFn, cache },
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("Cache-Control")).toBe("public, max-age=300");
    expect(await okRes.json()).toMatchObject({ domain: "example.com" });

    const cachedRes = await handleRequest(
      new Request("https://cloudtracer.dev/api/scan?domain=EXAMPLE.COM"),
      env,
      { resolveIpsFn, scanFn, cache },
    );
    expect(cachedRes.status).toBe(200);
    expect(scanFn).toHaveBeenCalledTimes(1);

    // Post-scan backstop still rejects private IPs if returned after scan.
    const privateScanFn = vi.fn().mockResolvedValue({
      domain: "rebind.example",
      scannedAt: "2026-11-30T00:00:00Z",
      hosting: { ipAddresses: { v4: ["10.0.0.1"], v6: [] } },
    });
    const blockedRes = await handleRequest(
      new Request("https://cloudtracer.dev/api/scan?domain=rebind.example"),
      env,
      { resolveIpsFn: vi.fn().mockResolvedValue([]), scanFn: privateScanFn },
    );
    expect(blockedRes.status).toBe(400);
    expect(hasNonPublicIp({ domain: "x", scannedAt: "", hosting: { ipAddresses: { v4: ["127.0.0.1"], v6: [] } } })).toBe(true);
  });

  it("enforces per-IP rate limiting via binding or built-in window", async () => {
    const scanFn = vi.fn().mockResolvedValue({
      domain: "example.com",
      scannedAt: "2026-11-30T00:00:00Z",
      hosting: { ipAddresses: { v4: ["93.184.216.34"], v6: [] } },
    });
    const resolveIpsFn = vi.fn().mockResolvedValue(["93.184.216.34"]);

    const makeReq = (domain: string) =>
      new Request(`https://cloudtracer.dev/api/scan?domain=${domain}`, {
        headers: { "CF-Connecting-IP": "203.0.113.10" },
      });

    const r1 = await handleRequest(makeReq("one.example"), env, {
      resolveIpsFn,
      scanFn,
      maxRequestsPerWindow: 2,
      windowMs: 60_000,
      nowFn: () => 1000,
    });
    const r2 = await handleRequest(makeReq("two.example"), env, {
      resolveIpsFn,
      scanFn,
      maxRequestsPerWindow: 2,
      windowMs: 60_000,
      nowFn: () => 2000,
    });
    const r3 = await handleRequest(makeReq("three.example"), env, {
      resolveIpsFn,
      scanFn,
      maxRequestsPerWindow: 2,
      windowMs: 60_000,
      nowFn: () => 3000,
    });

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
    expect(r3.headers.get("Retry-After")).toBe("60");

    // Optional Cloudflare Rate Limiter binding takes precedence when configured.
    const limitedEnv = createMockEnv(
      {},
      { SCAN_RATE_LIMITER: { limit: vi.fn().mockResolvedValue({ success: false }) } },
    );
    const bindingBlocked = await handleRequest(makeReq("four.example"), limitedEnv, {
      resolveIpsFn,
      scanFn,
    });
    expect(bindingBlocked.status).toBe(429);
  });

  it("parses Accept quality values accurately", () => {
    expect(prefersMarkdown("text/markdown")).toBe(true);
    expect(prefersMarkdown("text/html, text/markdown;q=0.5")).toBe(false);
    expect(prefersMarkdown("text/markdown;q=0.9, text/html;q=0.8")).toBe(true);
    expect(prefersMarkdown("text/markdown;q=0")).toBe(false);
  });
});
