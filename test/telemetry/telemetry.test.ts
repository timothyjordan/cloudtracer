import { describe, it, expect, vi } from "vitest";

import {
  createGa4MpAdapter,
  createNoopAdapter,
  createTelemetry,
  selectAdapter,
  serializeEvent,
} from "../../src/telemetry/index.js";
import type {
  TelemetryConfigProvider,
  TelemetryEvent,
} from "../../src/telemetry/types.js";

/**
 * Tests authored from test/telemetry/specs/telemetry.spec.md.
 *
 * The load-bearing properties: an unconfigured or opted-out build sends
 * nothing, and no event can carry the scanned domain.
 */

const scanEvent: TelemetryEvent = {
  name: "scan_completed",
  props: {
    surface: "cli",
    format: "json",
    resolved: ["dns", "cdn"],
    duration: "1-3s",
  },
};

function okFetch() {
  return vi.fn(async () => ({ ok: true, status: 204 }));
}

function provider(overrides: Partial<TelemetryConfigProvider> = {}): TelemetryConfigProvider {
  return {
    isEnabled: async () => true,
    setEnabled: async () => {},
    getDistinctId: async () => "anon-123",
    hasShownNotice: async () => true,
    markNoticeShown: async () => {},
    ...overrides,
  };
}

describe("serializeEvent", () => {
  it("keeps the declared properties", () => {
    expect(serializeEvent(scanEvent)).toEqual({
      surface: "cli",
      format: "json",
      resolved: ["dns", "cdn"],
      duration: "1-3s",
    });
  });

  it("drops an undeclared key, even a domain smuggled in via any", () => {
    const sneaky = {
      name: "scan_completed",
      props: { ...scanEvent.props, domain: "example.com" },
    } as unknown as TelemetryEvent;
    const out = serializeEvent(sneaky);
    expect(out).not.toHaveProperty("domain");
    expect(JSON.stringify(out)).not.toContain("example.com");
  });

  it("drops a declared key whose value is not an allowed literal", () => {
    const bad = {
      name: "scan_completed",
      props: { ...scanEvent.props, format: "example.com" },
    } as unknown as TelemetryEvent;
    expect(serializeEvent(bad)).not.toHaveProperty("format");
  });

  it("filters unknown scanner names out of resolved", () => {
    const bad = {
      name: "scan_completed",
      props: { ...scanEvent.props, resolved: ["dns", "example.com", "cdn"] },
    } as unknown as TelemetryEvent;
    expect(serializeEvent(bad).resolved).toEqual(["dns", "cdn"]);
  });

  it("keeps only the error kind for scan_error events", () => {
    const out = serializeEvent({
      name: "scan_error",
      props: { surface: "extension", kind: "timeout" },
    });
    expect(out).toEqual({ surface: "extension", kind: "timeout" });
  });

  it("never throws for malformed input", () => {
    for (const input of [{}, { props: null }, { name: "nope" }, null, undefined]) {
      expect(() => serializeEvent(input as unknown as TelemetryEvent)).not.toThrow();
    }
  });
});

describe("createNoopAdapter", () => {
  it("performs no network request", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    const adapter = createNoopAdapter();
    await adapter.capture(scanEvent, "anon-123");
    await adapter.flush();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("selectAdapter", () => {
  it("returns a silent adapter with no config", async () => {
    const fetchImpl = okFetch();
    await selectAdapter({}, { fetchImpl }).capture(scanEvent, "anon-123");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("returns a silent adapter when measurementId has no apiSecret", async () => {
    const fetchImpl = okFetch();
    await selectAdapter({ measurementId: "G-TEST123" }, { fetchImpl }).capture(
      scanEvent,
      "anon-123",
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("returns a silent adapter when apiSecret has no measurementId", async () => {
    const fetchImpl = okFetch();
    await selectAdapter({ apiSecret: "secret-abc" }, { fetchImpl }).capture(
      scanEvent,
      "anon-123",
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("returns a sending adapter when both measurementId and apiSecret are present", async () => {
    const fetchImpl = okFetch();
    await selectAdapter(
      { measurementId: "G-TEST123", apiSecret: "secret-abc" },
      { fetchImpl },
    ).capture(scanEvent, "anon-123");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe("createGa4MpAdapter", () => {
  it("posts to the GA4 Measurement Protocol endpoint with measurement_id and api_secret", async () => {
    const fetchImpl = okFetch();
    await createGa4MpAdapter({
      measurementId: "G-TEST123",
      apiSecret: "secret-abc",
      fetchImpl,
    }).capture(scanEvent, "anon-123");

    expect(fetchImpl.mock.calls[0][0]).toBe(
      "https://www.google-analytics.com/mp/collect?measurement_id=G-TEST123&api_secret=secret-abc",
    );
    expect(fetchImpl.mock.calls[0][1]?.method).toBe("POST");
    expect(fetchImpl.mock.calls[0][1]?.keepalive).toBe(true);
  });

  it("targets /debug/mp/collect when debug is true", async () => {
    const fetchImpl = okFetch();
    await createGa4MpAdapter({
      measurementId: "G-TEST123",
      apiSecret: "secret-abc",
      debug: true,
      fetchImpl,
    }).capture(scanEvent, "anon-123");

    expect(fetchImpl.mock.calls[0][0]).toBe(
      "https://www.google-analytics.com/debug/mp/collect?measurement_id=G-TEST123&api_secret=secret-abc",
    );
  });

  it("sends client_id, event name, session_id, engagement_time_msec, and flattened params", async () => {
    const fetchImpl = okFetch();
    await createGa4MpAdapter({
      measurementId: "G-TEST123",
      apiSecret: "secret-abc",
      sessionId: "1700000000",
      fetchImpl,
    }).capture(scanEvent, "anon-123");

    const body = JSON.parse(fetchImpl.mock.calls[0][1]!.body as string);
    expect(body.client_id).toBe("anon-123");
    expect(body.events).toHaveLength(1);
    expect(body.events[0].name).toBe("scan_completed");
    expect(body.events[0].params).toEqual({
      surface: "cli",
      format: "json",
      duration: "1-3s",
      resolved_scanners: "dns,cdn",
      resolved_count: 2,
      session_id: "1700000000",
      engagement_time_msec: 1,
    });
  });

  it("flattens an empty resolved array cleanly", async () => {
    const fetchImpl = okFetch();
    await createGa4MpAdapter({
      measurementId: "G-TEST123",
      apiSecret: "secret-abc",
      sessionId: "1700000000",
      fetchImpl,
    }).capture(
      {
        name: "scan_completed",
        props: { surface: "extension", resolved: [], duration: "<1s" },
      },
      "anon-123",
    );

    const body = JSON.parse(fetchImpl.mock.calls[0][1]!.body as string);
    expect(body.events[0].params.resolved_scanners).toBe("");
    expect(body.events[0].params.resolved_count).toBe(0);
    expect(body.events[0].params).not.toHaveProperty("resolved");
  });

  it("converts boolean params to strings for GA4 MP compatibility", async () => {
    const fetchImpl = okFetch();
    await createGa4MpAdapter({
      measurementId: "G-TEST123",
      apiSecret: "secret-abc",
      sessionId: "1700000000",
      fetchImpl,
    }).capture(
      {
        name: "cli_command_invoked",
        props: {
          surface: "cli",
          command: "skill",
          action: "install",
          dry_run: true,
          force: false,
        },
      },
      "anon-123",
    );

    const body = JSON.parse(fetchImpl.mock.calls[0][1]!.body as string);
    expect(body.events[0].params.dry_run).toBe("true");
    expect(body.events[0].params.force).toBe("false");
  });

  it("resolves when the request rejects", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("network down");
    });
    await expect(
      createGa4MpAdapter({
        measurementId: "G-TEST123",
        apiSecret: "secret-abc",
        fetchImpl: fetchImpl as never,
      }).capture(scanEvent, "anon-123"),
    ).resolves.toBeUndefined();
  });

  it("resolves on a non-2xx response", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: false, status: 401 }));
    await expect(
      createGa4MpAdapter({
        measurementId: "G-TEST123",
        apiSecret: "secret-abc",
        fetchImpl,
      }).capture(scanEvent, "anon-123"),
    ).resolves.toBeUndefined();
  });

  it("aborts and resolves when timeoutMs elapses", async () => {
    const fetchImpl = vi.fn(
      (_url: string, init?: { signal?: AbortSignal }) =>
        new Promise<{ ok: boolean; status: number }>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    await expect(
      createGa4MpAdapter({
        measurementId: "G-TEST123",
        apiSecret: "secret-abc",
        timeoutMs: 20,
        fetchImpl,
      }).capture(scanEvent, "anon-123"),
    ).resolves.toBeUndefined();
  });
});

describe("createTelemetry", () => {
  it("sends nothing when the user has opted out", async () => {
    const fetchImpl = okFetch();
    const t = createTelemetry({
      adapter: selectAdapter(
        { measurementId: "G-TEST123", apiSecret: "secret-abc" },
        { fetchImpl },
      ),
      provider: provider({ isEnabled: async () => false }),
    });
    await t.track(scanEvent);
    await t.flush();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("sends one event per track when enabled", async () => {
    const fetchImpl = okFetch();
    const t = createTelemetry({
      adapter: selectAdapter(
        { measurementId: "G-TEST123", apiSecret: "secret-abc" },
        { fetchImpl },
      ),
      provider: provider(),
    });
    await t.track(scanEvent);
    await t.track(scanEvent);
    await t.flush();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("attaches the provider's anonymous distinct id as GA4 client_id", async () => {
    const fetchImpl = okFetch();
    const t = createTelemetry({
      adapter: selectAdapter(
        { measurementId: "G-TEST123", apiSecret: "secret-abc" },
        { fetchImpl },
      ),
      provider: provider({ getDistinctId: async () => "anon-xyz" }),
    });
    await t.track(scanEvent);
    await t.flush();
    const body = JSON.parse(fetchImpl.mock.calls[0][1]!.body as string);
    expect(body.client_id).toBe("anon-xyz");
  });

  it("stops sending immediately after setEnabled(false)", async () => {
    const fetchImpl = okFetch();
    let enabled = true;
    const t = createTelemetry({
      adapter: selectAdapter(
        { measurementId: "G-TEST123", apiSecret: "secret-abc" },
        { fetchImpl },
      ),
      provider: provider({
        isEnabled: async () => enabled,
        setEnabled: async (v) => {
          enabled = v;
        },
      }),
    });
    await t.setEnabled(false);
    await t.track(scanEvent);
    await t.flush();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("fails closed when the provider throws, sending nothing", async () => {
    const fetchImpl = okFetch();
    const t = createTelemetry({
      adapter: selectAdapter(
        { measurementId: "G-TEST123", apiSecret: "secret-abc" },
        { fetchImpl },
      ),
      provider: provider({
        isEnabled: async () => {
          throw new Error("unreadable config");
        },
      }),
    });
    await expect(t.track(scanEvent)).resolves.toBeUndefined();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await t.isEnabled()).toBe(false);
  });

  it("never throws out of track", async () => {
    const t = createTelemetry({
      adapter: {
        capture: () => Promise.reject(new Error("boom")),
        flush: () => Promise.reject(new Error("boom")),
      },
      provider: provider(),
    });
    await expect(t.track(scanEvent)).resolves.toBeUndefined();
    await expect(t.flush()).resolves.toBeUndefined();
  });
});
