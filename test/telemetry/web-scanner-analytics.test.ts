import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, it, expect } from "vitest";

const SCANNER_PATH = path.resolve(process.cwd(), "docs/scanner.js");

interface MockResponse {
  ok: boolean;
  status: number;
  contentType?: string;
  body?: unknown;
  badJson?: boolean;
}

function createFakeElement(tag = "div") {
  const listeners: Record<string, Array<(e?: unknown) => void>> = {};
  const classes = new Set<string>();
  const children: unknown[] = [];
  return {
    tag,
    value: "",
    disabled: false,
    hidden: false,
    textContent: "",
    children,
    classList: {
      add: (c: string) => classes.add(c),
      remove: (c: string) => classes.delete(c),
      contains: (c: string) => classes.has(c),
    },
    appendChild(child: unknown) {
      children.push(child);
      return child;
    },
    replaceChildren(...nodes: unknown[]) {
      children.length = 0;
      children.push(...nodes);
    },
    addEventListener(type: string, fn: (e?: unknown) => void) {
      listeners[type] = listeners[type] ?? [];
      listeners[type].push(fn);
    },
    async trigger(type: string, event?: unknown) {
      for (const fn of listeners[type] ?? []) {
        await fn(event);
      }
    },
  };
}

function loadScanner(fetchImpl: (url: string, init?: { signal?: AbortSignal }) => Promise<unknown>) {
  const code = readFileSync(SCANNER_PATH, "utf8");
  const form = createFakeElement("form");
  const input = createFakeElement("input");
  const submitBtn = createFakeElement("button");
  const statusEl = createFakeElement("p");
  const actionsEl = createFakeElement("div");
  const headingEl = createFakeElement("strong");
  const copyBtn = createFakeElement("button");
  const resultsEl = createFakeElement("div");

  const byId: Record<string, unknown> = {
    "scan-form": form,
    "domain-input": input,
    "scan-submit": submitBtn,
    "scan-status": statusEl,
    "scan-actions": actionsEl,
    "scan-heading": headingEl,
    "copy-json": copyBtn,
    "scan-results": resultsEl,
  };

  const events: Array<{ name: string; params: Record<string, unknown> }> = [];
  const historyCalls: string[] = [];
  let syncCalls = 0;
  let copiedText = "";

  const currentUrl = new URL("https://cloudtracer.dev/scan.html");
  const windowObj: Record<string, unknown> = {
    location: currentUrl,
    history: {
      replaceState(_state: unknown, _title: string, nextUrl: string) {
        historyCalls.push(nextUrl);
        windowObj.location = new URL(nextUrl);
      },
    },
    cloudtracerTrack(name: string, params: Record<string, unknown>) {
      events.push({ name, params });
    },
    cloudtracerSyncPageLocation() {
      syncCalls += 1;
    },
  };

  const documentObj = {
    getElementById: (id: string) => byId[id] ?? null,
    createElement: (tag: string) => createFakeElement(tag),
    createDocumentFragment: () => createFakeElement("fragment"),
    querySelectorAll: () => [],
  };

  const sandbox: Record<string, unknown> = {
    window: windowObj,
    document: documentObj,
    navigator: {
      clipboard: {
        async writeText(text: string) {
          copiedText = text;
        },
      },
    },
    fetch: fetchImpl,
    URL,
    URLSearchParams,
    AbortController,
    DOMException,
    Date,
    setTimeout: () => 0,
    encodeURIComponent,
  };
  sandbox.globalThis = sandbox;

  vm.runInNewContext(code, sandbox);

  async function submitDomain(domain: string) {
    input.value = domain;
    await form.trigger("submit", { preventDefault() {} });
    // Flush microtasks from the async scan handler.
    await new Promise((r) => setTimeout(r, 15));
  }

  return {
    events,
    historyCalls,
    get syncCalls() {
      return syncCalls;
    },
    get copiedText() {
      return copiedText;
    },
    copyBtn,
    statusEl,
    submitDomain,
  };
}

function makeResponse(spec: MockResponse) {
  return {
    ok: spec.ok,
    status: spec.status,
    headers: {
      get(key: string) {
        if (key.toLowerCase() === "content-type") {
          return spec.contentType ?? "application/json";
        }
        return null;
      },
    },
    async json() {
      if (spec.badJson) throw new SyntaxError("Invalid JSON");
      return spec.body;
    },
  };
}

describe("docs/scanner.js analytics instrumentation", () => {
  it("tracks web_scan_completed with duration bucket, resolved_count, and zero domain leakage", async () => {
    const secretDomain = "private-customer.example";
    const env = loadScanner(async () =>
      makeResponse({
        ok: true,
        status: 200,
        body: {
          domain: secretDomain,
          registration: { registrar: "Example", source: "rdap" },
          dns: { provider: { name: "Cloudflare" }, nameservers: ["ns1.example"] },
          cdn: { providers: [] },
          hosting: { ipAddresses: { v4: ["1.2.3.4"], v6: [] } },
          ssl: { issuer: "LE", validTo: "2027-01-01", daysUntilExpiry: 90, san: [] },
          performance: { dnsResolutionMs: 10, ttfbMs: 20, totalResponseMs: 30 },
          email: { mxRecords: [] },
          thirdPartyServices: [],
        },
      }),
    );

    await env.submitDomain(secretDomain);

    expect(env.syncCalls).toBe(2);
    expect(env.events).toHaveLength(1);
    expect(env.events[0].name).toBe("web_scan_completed");
    expect(["<1s", "1-3s", "3-10s", ">10s"]).toContain(env.events[0].params.duration);
    expect(env.events[0].params.resolved_count).toBe(8);
    expect(JSON.stringify(env.events)).not.toContain(secretDomain);

    await env.copyBtn.trigger("click");
    expect(env.events).toHaveLength(2);
    expect(env.events[1]).toEqual({ name: "web_scan_copy_json", params: {} });
    expect(env.copiedText).toContain(secretDomain);
  });

  it("maps HTTP 400 to invalid_input without leaking the server error message or domain", async () => {
    const secretDomain = "bad-secret-host.internal";
    const env = loadScanner(async () =>
      makeResponse({
        ok: false,
        status: 400,
        body: { error: `Invalid hostname: ${secretDomain}` },
      }),
    );

    await env.submitDomain(secretDomain);

    expect(env.events).toEqual([
      { name: "web_scan_error", params: { error_class: "invalid_input" } },
    ]);
    expect(JSON.stringify(env.events)).not.toContain(secretDomain);
  });

  it("maps HTTP 429 to rate_limited", async () => {
    const env = loadScanner(async () =>
      makeResponse({
        ok: false,
        status: 429,
        body: { error: "Rate limit exceeded" },
      }),
    );

    await env.submitDomain("example.com");

    expect(env.events).toEqual([
      { name: "web_scan_error", params: { error_class: "rate_limited" } },
    ]);
  });

  it("maps HTTP 500 to server", async () => {
    const env = loadScanner(async () =>
      makeResponse({
        ok: false,
        status: 502,
        body: { error: "Upstream failure for example.com" },
      }),
    );

    await env.submitDomain("example.com");

    expect(env.events).toEqual([
      { name: "web_scan_error", params: { error_class: "server" } },
    ]);
    expect(JSON.stringify(env.events)).not.toContain("example.com");
  });

  it("maps non-JSON 200 responses to server", async () => {
    const env = loadScanner(async () =>
      makeResponse({
        ok: true,
        status: 200,
        contentType: "text/html",
        body: "<html>error</html>",
      }),
    );

    await env.submitDomain("example.com");

    expect(env.events).toEqual([
      { name: "web_scan_error", params: { error_class: "server" } },
    ]);
  });

  it("maps rejected TypeError fetch failures to network", async () => {
    const secretDomain = "offline-target.example";
    const env = loadScanner(async () => {
      throw new TypeError(`Failed to fetch https://cloudtracer.dev/api/scan?domain=${secretDomain}`);
    });

    await env.submitDomain(secretDomain);

    expect(env.events).toEqual([
      { name: "web_scan_error", params: { error_class: "network" } },
    ]);
    expect(JSON.stringify(env.events)).not.toContain(secretDomain);
  });
});
