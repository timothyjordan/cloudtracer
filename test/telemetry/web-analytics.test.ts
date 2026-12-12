import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, it, expect, vi } from "vitest";

const SCRIPT_PATH = path.resolve(process.cwd(), "docs/analytics.js");

interface MockStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

interface EnvOptions {
  href?: string;
  referrer?: string;
  doNotTrack?: string | null;
  windowDoNotTrack?: string | null;
  storage?: Record<string, string>;
  throwStorage?: boolean;
  throwOnStorageAccess?: boolean;
  includeToggle?: boolean;
}

function runAnalyticsScript(opts: EnvOptions = {}) {
  const code = readFileSync(SCRIPT_PATH, "utf8");
  const url = new URL(opts.href ?? "https://cloudtracer.dev/");
  const store: Record<string, string> = { ...(opts.storage ?? {}) };
  const appendedScripts: Array<{ async: boolean; src: string }> = [];
  const docListeners: Record<string, Array<(e: unknown) => void>> = {};

  const localStorage: MockStorage = {
    getItem(key) {
      if (opts.throwStorage) throw new Error("storage blocked");
      return key in store ? store[key] : null;
    },
    setItem(key, value) {
      if (opts.throwStorage) throw new Error("storage blocked");
      store[key] = value;
    },
    removeItem(key) {
      if (opts.throwStorage) throw new Error("storage blocked");
      delete store[key];
    },
  };

  let toggleListeners: Array<() => void> = [];
  const toggleBtn = opts.includeToggle
    ? {
        textContent: "",
        attrs: {} as Record<string, string>,
        setAttribute(k: string, v: string) {
          this.attrs[k] = v;
        },
        getAttribute(k: string) {
          return this.attrs[k] ?? null;
        },
        addEventListener(type: string, fn: () => void) {
          if (type === "click") toggleListeners.push(fn);
        },
        click() {
          for (const fn of toggleListeners) fn();
        },
      }
    : null;

  const statusEl = opts.includeToggle ? { textContent: "" } : null;

  const documentObj = {
    referrer: opts.referrer ?? "",
    head: {
      appendChild(node: { async: boolean; src: string }) {
        appendedScripts.push(node);
      },
    },
    createElement(tag: string) {
      if (tag === "script") return { async: false, src: "" };
      return {};
    },
    getElementById(id: string) {
      if (id === "ga-opt-out-toggle") return toggleBtn;
      if (id === "ga-opt-out-status") return statusEl;
      return null;
    },
    addEventListener(type: string, fn: (e: unknown) => void) {
      docListeners[type] = docListeners[type] ?? [];
      docListeners[type].push(fn);
    },
  };

  const windowObj: Record<string, unknown> = {
    location: url,
    doNotTrack: opts.windowDoNotTrack ?? undefined,
  };

  const sandbox: Record<string, unknown> = {
    window: windowObj,
    document: documentObj,
    location: url,
    navigator: { doNotTrack: opts.doNotTrack ?? null },
    URL,
    Date,
    Set,
    encodeURIComponent,
  };
  if (opts.throwOnStorageAccess) {
    const throwingGetter = {
      get() {
        throw new Error("SecurityError: localStorage blocked");
      },
      configurable: true,
    };
    Object.defineProperty(windowObj, "localStorage", throwingGetter);
    Object.defineProperty(sandbox, "localStorage", throwingGetter);
  } else {
    windowObj.localStorage = localStorage;
    sandbox.localStorage = localStorage;
  }
  sandbox.globalThis = sandbox;

  vm.runInNewContext(code, sandbox);

  return {
    windowObj,
    appendedScripts,
    get calls() {
      const dl = (windowObj.dataLayer as ArrayLike<unknown>[] | undefined) ?? [];
      return dl.map((entry) => Array.from(entry));
    },
    store,
    docListeners,
    toggleBtn,
    statusEl,
    api: sandbox.__cloudtracerAnalytics as Record<string, (...args: unknown[]) => unknown>,
    track: windowObj.cloudtracerTrack as (name: string, params?: Record<string, unknown>) => void,
    setHref(next: string) {
      const nextUrl = new URL(next);
      windowObj.location = nextUrl;
      sandbox.location = nextUrl;
    },
  };
}

describe("docs/analytics.js", () => {
  it("loads gtag.js on cloudtracer.dev with privacy-hardened config and stripped query params", () => {
    const env = runAnalyticsScript({
      href: "https://cloudtracer.dev/scan.html?domain=secret-client.example",
      referrer: "https://cloudtracer.dev/?domain=previous-secret.example",
    });

    expect(env.appendedScripts).toHaveLength(1);
    expect(env.appendedScripts[0].async).toBe(true);
    expect(env.appendedScripts[0].src).toBe(
      "https://www.googletagmanager.com/gtag/js?id=G-YQMKQ9JJF1",
    );

    const setIdx = env.calls.findIndex((c) => c[0] === "set");
    const configIdx = env.calls.findIndex((c) => c[0] === "config");
    expect(setIdx).toBeGreaterThanOrEqual(0);
    expect(configIdx).toBeGreaterThan(setIdx);
    expect(env.calls[setIdx][1]).toEqual({
      page_location: "https://cloudtracer.dev/scan.html",
      page_referrer: "https://cloudtracer.dev/",
    });

    const configCall = env.calls[configIdx];
    expect(configCall).toBeDefined();
    expect(configCall![1]).toBe("G-YQMKQ9JJF1");
    expect(configCall![2]).toEqual({
      anonymize_ip: true,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      cookie_flags: "SameSite=None;Secure",
      page_location: "https://cloudtracer.dev/scan.html",
      page_referrer: "https://cloudtracer.dev/",
    });

    const sectionCall = env.calls.find((c) => c[0] === "event" && c[1] === "docs_section_view");
    expect(sectionCall).toBeDefined();
    expect(sectionCall![2]).toMatchObject({
      surface: "web",
      section: "scan",
      page_location: "https://cloudtracer.dev/scan.html",
    });
    expect(JSON.stringify(env.calls)).not.toContain("secret-client.example");
    expect(JSON.stringify(env.calls)).not.toContain("previous-secret.example");
  });

  it("preserves external referrers unmodified", () => {
    const env = runAnalyticsScript({
      href: "https://cloudtracer.dev/",
      referrer: "https://news.ycombinator.com/item?id=12345",
    });

    const configCall = env.calls.find((c) => c[0] === "config");
    expect((configCall![2] as Record<string, unknown>).page_referrer).toBe(
      "https://news.ycombinator.com/item?id=12345",
    );
  });

  it("skips loading gtag.js on non-production hostnames such as localhost", () => {
    const env = runAnalyticsScript({ href: "http://localhost:8787/" });
    expect(env.appendedScripts).toHaveLength(0);
    expect(env.calls).toHaveLength(0);
    expect(() => env.track("web_scan_completed", { duration: "<1s" })).not.toThrow();
  });

  it("honors Do Not Track (1 or yes) and never loads gtag.js", () => {
    for (const dnt of ["1", "yes"]) {
      const env = runAnalyticsScript({
        href: "https://cloudtracer.dev/",
        doNotTrack: dnt,
      });
      expect(env.appendedScripts).toHaveLength(0);
      expect(env.calls).toHaveLength(0);
    }
  });

  it("honors localStorage opt-out flag and never loads gtag.js", () => {
    const env = runAnalyticsScript({
      href: "https://cloudtracer.dev/",
      storage: { "cloudtracer:ga-opt-out": "1" },
    });
    expect(env.appendedScripts).toHaveLength(0);
    expect(env.calls).toHaveLength(0);
  });

  it("does not throw when localStorage is unavailable", () => {
    const env = runAnalyticsScript({
      href: "https://cloudtracer.dev/",
      throwStorage: true,
    });
    expect(env.appendedScripts).toHaveLength(1);
  });

  it("categorizes all site sections accurately", () => {
    const env = runAnalyticsScript({ href: "http://localhost/" });
    const categorize = env.api.categorizeSection;
    expect(categorize("/")).toBe("home");
    expect(categorize("/index.html")).toBe("home");
    expect(categorize("/scan")).toBe("scan");
    expect(categorize("/scan.html")).toBe("scan");
    expect(categorize("/compare")).toBe("compare");
    expect(categorize("/compare.html")).toBe("compare");
    expect(categorize("/privacy")).toBe("privacy");
    expect(categorize("/privacy.html")).toBe("privacy");
    expect(categorize("/something-else")).toBe("other");
  });

  it("tracks outbound clicks by coarse destination without sending target URLs", () => {
    const env = runAnalyticsScript({ href: "https://cloudtracer.dev/" });
    const clickHandlers = env.docListeners.click ?? [];
    expect(clickHandlers.length).toBeGreaterThan(0);

    const dispatchLink = (href: string) => {
      const anchor = { getAttribute: (k: string) => (k === "href" ? href : null) };
      const target = { closest: (sel: string) => (sel === "a[href]" ? anchor : null) };
      for (const h of clickHandlers) h({ target });
    };

    dispatchLink("https://github.com/timothyjordan/cloudtracer");
    dispatchLink("https://chromewebstore.google.com/detail/cloudtracer/klfokgmnbefiicclofmegijlcdahmafk");
    dispatchLink("https://www.npmjs.com/package/cloudtracer");
    dispatchLink("https://example.org/some/path");
    dispatchLink("https://cloudtracer.dev/compare.html");

    const outbound = env.calls.filter((c) => c[0] === "event" && c[1] === "outbound_click");
    expect(outbound.map((c) => (c[2] as Record<string, unknown>).destination)).toEqual([
      "github",
      "chrome_web_store",
      "npm",
      "other",
    ]);
  });

  it("strips updated ?domain= query strings on syncPageLocation and cloudtracerTrack after replaceState", () => {
    const env = runAnalyticsScript({ href: "https://cloudtracer.dev/" });
    env.setHref("https://cloudtracer.dev/?domain=private-target.example");
    (env.windowObj.cloudtracerSyncPageLocation as () => void)();
    env.track("web_scan_completed", { duration: "1-3s", resolved_count: 7 });

    const setCalls = env.calls.filter((c) => c[0] === "set");
    expect(setCalls.length).toBeGreaterThanOrEqual(2);
    expect(setCalls[setCalls.length - 1][1]).toEqual({
      page_location: "https://cloudtracer.dev/",
      page_referrer: "",
    });

    const scanCall = env.calls.find((c) => c[0] === "event" && c[1] === "web_scan_completed");
    expect(scanCall).toBeDefined();
    expect(scanCall![2]).toMatchObject({
      surface: "web",
      duration: "1-3s",
      resolved_count: 7,
      page_location: "https://cloudtracer.dev/",
    });
    expect(JSON.stringify(env.calls)).not.toContain("private-target.example");
  });

  it("wires the in-page opt-out toggle and immediately halts further GA4 hits via ga-disable", () => {
    const env = runAnalyticsScript({
      href: "https://cloudtracer.dev/privacy.html",
      includeToggle: true,
    });
    expect(env.toggleBtn).not.toBeNull();
    expect(env.toggleBtn!.textContent).toBe("Disable analytics on this site");
    expect(env.toggleBtn!.getAttribute("aria-pressed")).toBe("false");
    expect(env.windowObj["ga-disable-G-YQMKQ9JJF1"]).toBe(false);

    env.toggleBtn!.click();
    expect(env.store["cloudtracer:ga-opt-out"]).toBe("1");
    expect(env.windowObj["ga-disable-G-YQMKQ9JJF1"]).toBe(true);
    expect(env.toggleBtn!.textContent).toBe("Enable analytics on this site");
    expect(env.toggleBtn!.getAttribute("aria-pressed")).toBe("true");
    expect(env.statusEl!.textContent).toContain("disabled");

    const countBefore = env.calls.length;
    env.track("web_scan_completed", { duration: "<1s", resolved_count: 8 });
    const anchor = { getAttribute: (k: string) => (k === "href" ? "https://github.com/timothyjordan/cloudtracer" : null) };
    const target = { closest: (sel: string) => (sel === "a[href]" ? anchor : null) };
    for (const h of env.docListeners.click ?? []) h({ target });
    expect(env.calls.length).toBe(countBefore);

    env.toggleBtn!.click();
    expect(env.store["cloudtracer:ga-opt-out"]).toBeUndefined();
    expect(env.windowObj["ga-disable-G-YQMKQ9JJF1"]).toBe(false);
    expect(env.toggleBtn!.textContent).toBe("Disable analytics on this site");
    expect(env.toggleBtn!.getAttribute("aria-pressed")).toBe("false");
  });

  it("handles storage errors gracefully when clicking the privacy toggle", () => {
    const env = runAnalyticsScript({
      href: "https://cloudtracer.dev/privacy.html",
      includeToggle: true,
      throwStorage: true,
    });
    expect(() => env.toggleBtn!.click()).not.toThrow();
    expect(env.statusEl!.textContent).toContain("localStorage");
    vi.restoreAllMocks();
  });

  it("still initializes the privacy toggle when accessing the localStorage getter throws", () => {
    const env = runAnalyticsScript({
      href: "https://cloudtracer.dev/privacy.html",
      includeToggle: true,
      throwOnStorageAccess: true,
    });
    expect(env.toggleBtn!.textContent).toBe("Disable analytics on this site");
    expect(() => env.toggleBtn!.click()).not.toThrow();
    expect(env.statusEl!.textContent).toContain("localStorage");
  });
});
