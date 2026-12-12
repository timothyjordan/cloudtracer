import ipaddr from "ipaddr.js";
import { browserPlatform, runScan, type ScanResult } from "../src/browser-entry.js";

export interface AssetFetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface RateLimiterBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface CacheLike {
  match(request: RequestInfo | URL): Promise<Response | undefined>;
  put(request: RequestInfo | URL, response: Response): Promise<void>;
}

export interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
}

export interface WorkerEnv {
  ASSETS: AssetFetcher;
  SCAN_RATE_LIMITER?: RateLimiterBinding;
}

export interface WorkerDeps {
  scanFn?: (domain: string) => Promise<ScanResult>;
  resolveIpsFn?: (domain: string) => Promise<string[]>;
  cache?: CacheLike;
  nowFn?: () => number;
  maxRequestsPerWindow?: number;
  windowMs?: number;
}

const SITE_ORIGIN = "https://cloudtracer.dev";

const MARKDOWN_ROUTES: Record<string, { html: string; md: string; canonical: string }> = {
  "/": { html: "/index.html", md: "/index.md", canonical: `${SITE_ORIGIN}/` },
  "/index.html": { html: "/index.html", md: "/index.md", canonical: `${SITE_ORIGIN}/` },
  "/privacy": { html: "/privacy.html", md: "/privacy.md", canonical: `${SITE_ORIGIN}/privacy.html` },
  "/privacy.html": { html: "/privacy.html", md: "/privacy.md", canonical: `${SITE_ORIGIN}/privacy.html` },
  "/compare": { html: "/compare.html", md: "/compare.md", canonical: `${SITE_ORIGIN}/compare.html` },
  "/compare.html": { html: "/compare.html", md: "/compare.md", canonical: `${SITE_ORIGIN}/compare.html` },
  "/scan": { html: "/scan.html", md: "/scan.md", canonical: `${SITE_ORIGIN}/scan.html` },
  "/scan.html": { html: "/scan.html", md: "/scan.md", canonical: `${SITE_ORIGIN}/scan.html` },
};

const MARKDOWN_CANONICAL: Record<string, string> = {
  "/index.md": `${SITE_ORIGIN}/`,
  "/privacy.md": `${SITE_ORIGIN}/privacy.html`,
  "/compare.md": `${SITE_ORIGIN}/compare.html`,
  "/scan.md": `${SITE_ORIGIN}/scan.html`,
};

const BLOCKED_SUFFIXES = [
  "localhost",
  ".localhost",
  ".local",
  ".internal",
  ".arpa",
  ".localdomain",
  ".lan",
  ".home",
];

const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD_RE = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/;
const IPV4_RE = /^\d+(?:\.\d+){3}$/;

const SCAN_CACHE_TTL_SECONDS = 300;
const DEFAULT_RATE_LIMIT_MAX = 10;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_RATE_LIMIT_KEYS = 2048;

const isolateRateLimitStore = new Map<string, number[]>();

export function resetRateLimitStore(): void {
  isolateRateLimitStore.clear();
}

function getClientIp(request: Request): string {
  const cfIp = request.headers.get("CF-Connecting-IP")?.trim();
  if (cfIp) return cfIp;
  const xff = request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim();
  if (xff) return xff;
  return "anonymous";
}

async function checkRateLimit(
  request: Request,
  env: WorkerEnv,
  deps: WorkerDeps,
): Promise<boolean> {
  const key = getClientIp(request);

  if (env.SCAN_RATE_LIMITER) {
    const outcome = await env.SCAN_RATE_LIMITER.limit({ key });
    return outcome.success;
  }

  const now = (deps.nowFn ?? Date.now)();
  const windowMs = deps.windowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS;
  const maxRequests = deps.maxRequestsPerWindow ?? DEFAULT_RATE_LIMIT_MAX;

  const existing = isolateRateLimitStore.get(key) ?? [];
  const recent = existing.filter((ts) => now - ts < windowMs);
  if (recent.length >= maxRequests) {
    isolateRateLimitStore.set(key, recent);
    return false;
  }

  recent.push(now);
  isolateRateLimitStore.set(key, recent);

  if (isolateRateLimitStore.size > MAX_RATE_LIMIT_KEYS) {
    for (const [entryKey, timestamps] of isolateRateLimitStore) {
      const valid = timestamps.filter((ts) => now - ts < windowMs);
      if (valid.length === 0) {
        isolateRateLimitStore.delete(entryKey);
      } else {
        isolateRateLimitStore.set(entryKey, valid);
      }
      if (isolateRateLimitStore.size <= MAX_RATE_LIMIT_KEYS / 2) break;
    }
  }

  return true;
}

function getDefaultCache(deps: WorkerDeps): CacheLike | undefined {
  if (deps.cache) return deps.cache;
  const maybeCaches = (globalThis as unknown as { caches?: { default?: CacheLike } }).caches;
  return maybeCaches?.default;
}

async function defaultResolveIps(domain: string): Promise<string[]> {
  const [v4, v6] = await Promise.all([
    browserPlatform.dns.resolveA(domain),
    browserPlatform.dns.resolveAaaa(domain),
  ]);
  return [...v4, ...v6];
}

export function normalizePublicHostname(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed.length > 253) return null;

  let host = trimmed;
  if (host.includes("://")) {
    try {
      const parsed = new URL(host);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
      host = parsed.hostname.toLowerCase();
    } catch {
      return null;
    }
  } else {
    host = host.split("/")[0]?.split("?")[0]?.split("#")[0] ?? "";
  }

  host = host.replace(/\.+$/, "");
  if (!host || host.length > 253 || !host.includes(".")) return null;
  if (host.includes(":") || IPV4_RE.test(host)) return null;

  for (const suffix of BLOCKED_SUFFIXES) {
    if (host === suffix || host.endsWith(suffix)) return null;
  }

  const labels = host.split(".");
  if (labels.length < 2) return null;
  for (const label of labels) {
    if (!LABEL_RE.test(label)) return null;
  }
  const tld = labels[labels.length - 1];
  if (!TLD_RE.test(tld)) return null;

  return host;
}

export function hasNonPublicIpList(ips: string[]): boolean {
  for (const ip of ips) {
    try {
      const parsed = ipaddr.parse(ip);
      if (parsed.range() !== "unicast") return true;
    } catch {
      return true;
    }
  }
  return false;
}

export function hasNonPublicIp(result: ScanResult): boolean {
  const ips = [
    ...(result.hosting?.ipAddresses.v4 ?? []),
    ...(result.hosting?.ipAddresses.v6 ?? []),
  ];
  return hasNonPublicIpList(ips);
}

export function prefersMarkdown(acceptHeader: string | null): boolean {
  if (!acceptHeader) return false;
  let mdQuality = -1;
  let htmlQuality = -1;

  for (const part of acceptHeader.split(",")) {
    const segments = part.trim().split(";").map((s) => s.trim());
    const mediaType = segments[0]?.toLowerCase();
    if (!mediaType) continue;

    let q = 1;
    for (const param of segments.slice(1)) {
      if (param.toLowerCase().startsWith("q=")) {
        const parsed = parseFloat(param.slice(2));
        if (!Number.isNaN(parsed)) q = parsed;
      }
    }

    if (mediaType === "text/markdown") {
      mdQuality = Math.max(mdQuality, q);
    } else if (mediaType === "text/html") {
      htmlQuality = Math.max(htmlQuality, q);
    }
  }

  if (mdQuality <= 0) return false;
  return htmlQuality < 0 || mdQuality >= htmlQuality;
}

function applyStandardHeaders(
  headers: Headers,
  pathname: string,
  route?: { html: string; md: string; canonical: string },
  isMarkdown = false,
): void {
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");

  if (pathname.startsWith("/fonts/")) {
    headers.set("Cache-Control", "public, max-age=31536000, immutable");
  }

  const mdCanonical = route?.canonical ?? MARKDOWN_CANONICAL[pathname];

  if (route) {
    headers.set("Vary", "Accept");
    const links = [
      '</.well-known/agent-skills/index.json>; rel="agent-skills"',
      '</AGENTS.md>; rel="describedby"; type="text/markdown"',
    ];
    if (isMarkdown) {
      links.unshift(`<${route.canonical}>; rel="canonical"`);
    } else {
      links.unshift(`<${route.md}>; rel="alternate"; type="text/markdown"`);
    }
    headers.set("Link", links.join(", "));
  } else if (mdCanonical) {
    const links = [
      `<${mdCanonical}>; rel="canonical"`,
      '</.well-known/agent-skills/index.json>; rel="agent-skills"',
      '</AGENTS.md>; rel="describedby"; type="text/markdown"',
    ];
    headers.set("Link", links.join(", "));
  }

  if (isMarkdown || pathname.endsWith(".md")) {
    headers.set("Content-Type", "text/markdown; charset=utf-8");
  } else if (
    pathname.endsWith(".html") &&
    headers.get("Content-Type")?.toLowerCase().startsWith("text/html")
  ) {
    headers.set("Content-Type", "text/html; charset=utf-8");
  }
}

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  });
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      headers.set(k, v);
    }
  }
  return new Response(JSON.stringify(body), { status, headers });
}

export async function handleRequest(
  request: Request,
  env: WorkerEnv,
  deps: WorkerDeps = {},
  ctx?: ExecutionContextLike,
): Promise<Response> {
  const url = new URL(request.url);

  // Redirect www.cloudtracer.dev -> cloudtracer.dev
  if (url.hostname === "www.cloudtracer.dev") {
    const target = new URL(request.url);
    target.hostname = "cloudtracer.dev";
    return Response.redirect(target.toString(), 301);
  }

  // Live public scanner API: GET /api/scan?domain=<domain>
  if (url.pathname === "/api/scan") {
    if (request.method !== "GET") {
      return jsonResponse({ error: "Method not allowed" }, 405);
    }

    const rawDomain = url.searchParams.get("domain") ?? "";
    const domain = normalizePublicHostname(rawDomain);
    if (!domain) {
      return jsonResponse(
        { error: "Provide a valid public hostname (for example example.com)." },
        400,
      );
    }

    // Serve cached scan results before applying rate limits or upstream fan-out.
    const cache = getDefaultCache(deps);
    const cacheKey = new Request(
      `https://cloudtracer.dev/api/scan?domain=${encodeURIComponent(domain)}`,
      { method: "GET" },
    );
    if (cache) {
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
    }

    const allowed = await checkRateLimit(request, env, deps);
    if (!allowed) {
      const retrySeconds = Math.ceil((deps.windowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS) / 1000);
      return jsonResponse(
        { error: "Rate limit exceeded. Wait a minute and try again." },
        429,
        { "Retry-After": String(retrySeconds) },
      );
    }

    try {
      // Pre-scan DNS check rejects non-unicast targets before runScan performs
      // outbound HTTP requests. Cloudflare's edge also blocks private IP fetches
      // from Workers; the post-scan check below remains as an additional backstop.
      const resolveIpsFn = deps.resolveIpsFn ?? defaultResolveIps;
      const preResolvedIps = await resolveIpsFn(domain);
      if (hasNonPublicIpList(preResolvedIps)) {
        return jsonResponse(
          { error: "Private or reserved IP targets are not permitted." },
          400,
        );
      }

      const scanFn = deps.scanFn ?? ((d: string) => runScan(d, browserPlatform));
      const result = await scanFn(domain);
      if (hasNonPublicIp(result)) {
        return jsonResponse(
          { error: "Private or reserved IP targets are not permitted." },
          400,
        );
      }

      const response = jsonResponse(result, 200, {
        "Cache-Control": `public, max-age=${SCAN_CACHE_TTL_SECONDS}`,
      });
      if (cache) {
        const putPromise = cache.put(cacheKey, response.clone());
        if (ctx) {
          ctx.waitUntil(putPromise);
        } else {
          await putPromise;
        }
      }
      return response;
    } catch {
      return jsonResponse({ error: "Scan failed. Try again shortly." }, 502);
    }
  }

  // Canonical HTML / Markdown content negotiation
  const route = MARKDOWN_ROUTES[url.pathname];
  const wantMarkdown = Boolean(route && prefersMarkdown(request.headers.get("Accept")));
  const targetPath = route ? (wantMarkdown ? route.md : route.html) : url.pathname;

  const assetUrl = new URL(request.url);
  assetUrl.pathname = targetPath;
  const assetResponse = await env.ASSETS.fetch(new Request(assetUrl.toString(), request));

  const headers = new Headers(assetResponse.headers);
  applyStandardHeaders(headers, targetPath, route, wantMarkdown);

  return new Response(assetResponse.body, {
    status: assetResponse.status,
    statusText: assetResponse.statusText,
    headers,
  });
}

export default {
  fetch(request: Request, env: WorkerEnv, ctx?: ExecutionContextLike): Promise<Response> {
    return handleRequest(request, env, {}, ctx);
  },
};
