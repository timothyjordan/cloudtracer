import ipaddr from "ipaddr.js";
import { browserPlatform, runScan, type ScanResult } from "../src/browser-entry.js";

export interface AssetFetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface WorkerEnv {
  ASSETS: AssetFetcher;
}

export interface WorkerDeps {
  scanFn?: (domain: string) => Promise<ScanResult>;
}

const MARKDOWN_ROUTES: Record<string, { html: string; md: string }> = {
  "/": { html: "/index.html", md: "/index.md" },
  "/index.html": { html: "/index.html", md: "/index.md" },
  "/privacy": { html: "/privacy.html", md: "/privacy.md" },
  "/privacy.html": { html: "/privacy.html", md: "/privacy.md" },
  "/compare": { html: "/compare.html", md: "/compare.md" },
  "/compare.html": { html: "/compare.html", md: "/compare.md" },
  "/scan": { html: "/scan.html", md: "/scan.md" },
  "/scan.html": { html: "/scan.html", md: "/scan.md" },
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

export function hasNonPublicIp(result: ScanResult): boolean {
  const ips = [
    ...(result.hosting?.ipAddresses.v4 ?? []),
    ...(result.hosting?.ipAddresses.v6 ?? []),
  ];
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
  route?: { html: string; md: string },
  isMarkdown = false,
): void {
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");

  if (pathname.startsWith("/fonts/")) {
    headers.set("Cache-Control", "public, max-age=31536000, immutable");
  }

  if (route) {
    headers.set("Vary", "Accept");
    const links = [
      '</.well-known/agent-skills/index.json>; rel="agent-skills"',
      '</AGENTS.md>; rel="describedby"; type="text/markdown"',
    ];
    if (!isMarkdown) {
      links.unshift(`<${route.md}>; rel="alternate"; type="text/markdown"`);
    }
    headers.set("Link", links.join(", "));
  }

  if (isMarkdown || pathname.endsWith(".md")) {
    headers.set("Content-Type", "text/markdown; charset=utf-8");
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  });
  return new Response(JSON.stringify(body), { status, headers });
}

export async function handleRequest(
  request: Request,
  env: WorkerEnv,
  deps: WorkerDeps = {},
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

    try {
      const scanFn = deps.scanFn ?? ((d: string) => runScan(d, browserPlatform));
      const result = await scanFn(domain);
      if (hasNonPublicIp(result)) {
        return jsonResponse(
          { error: "Private or reserved IP targets are not permitted." },
          400,
        );
      }
      return jsonResponse(result, 200);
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
  fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return handleRequest(request, env);
  },
};
