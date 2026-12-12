import { serializeEvent } from "../serialize.js";
import type { SerializedProps, TelemetryAdapter, TelemetryEvent } from "../types.js";

/** Injectable `fetch`, so tests never touch the network. */
export type FetchImpl = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
    keepalive?: boolean;
  },
) => Promise<{ ok: boolean; status: number }>;

export interface Ga4MpAdapterOptions {
  measurementId: string;
  apiSecret: string;
  /** Defaults to `https://www.google-analytics.com`. */
  endpoint?: string;
  /** When true, posts to `/debug/mp/collect` for GA4 DebugView validation. */
  debug?: boolean;
  fetchImpl?: FetchImpl;
  timeoutMs?: number;
  /** Per-session identifier attached to every MP event so Realtime counts active users. */
  sessionId?: string;
}

const DEFAULT_ENDPOINT = "https://www.google-analytics.com";
const DEFAULT_TIMEOUT_MS = 3000;

type Ga4ParamValue = string | number;

/**
 * Flatten serialized properties into GA4 Measurement Protocol primitives.
 *
 * GA4 MP rejects nested arrays and prefers string or number values. String
 * arrays (specifically `resolved` scanners) flatten into `resolved_scanners`
 * plus `resolved_count`, and booleans flatten into `"true"` / `"false"`.
 */
function flattenParams(
  props: SerializedProps,
  sessionId: string,
): Record<string, Ga4ParamValue> {
  const params: Record<string, Ga4ParamValue> = {
    session_id: sessionId,
    engagement_time_msec: 1,
  };

  for (const [key, value] of Object.entries(props)) {
    if (Array.isArray(value)) {
      if (key === "resolved") {
        params.resolved_scanners = value.join(",");
        params.resolved_count = value.length;
      } else {
        params[key] = value.join(",");
      }
    } else if (typeof value === "boolean") {
      params[key] = value ? "true" : "false";
    } else if (typeof value === "string" || typeof value === "number") {
      params[key] = value;
    }
  }

  return params;
}

/**
 * GA4 Measurement Protocol adapter.
 *
 * Sends events via plain HTTPS POST so the same module works in both the CLI
 * and a Manifest V3 Chrome extension without loading remote scripts.
 */
export function createGa4MpAdapter(opts: Ga4MpAdapterOptions): TelemetryAdapter {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const host = (opts.endpoint ?? DEFAULT_ENDPOINT).replace(/\/+$/, "");
  const path = opts.debug ? "/debug/mp/collect" : "/mp/collect";
  const url =
    `${host}${path}?measurement_id=${encodeURIComponent(opts.measurementId)}` +
    `&api_secret=${encodeURIComponent(opts.apiSecret)}`;
  const sessionId = opts.sessionId ?? String(Math.floor(Date.now() / 1000));
  const inFlight = new Set<Promise<void>>();

  const doFetch: FetchImpl =
    opts.fetchImpl ??
    ((input, init) => fetch(input, init as RequestInit) as unknown as ReturnType<FetchImpl>);

  async function send(event: TelemetryEvent, distinctId: string): Promise<void> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      await doFetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: distinctId,
          events: [
            {
              name: event.name,
              params: flattenParams(serializeEvent(event), sessionId),
            },
          ],
        }),
        signal: controller.signal,
        // Without this, closing the extension popup cancels in-flight sends,
        // so click events would never arrive. The popup has no background
        // service worker, so keepalive lets a request outlive the popup.
        keepalive: true,
      });
    } catch {
      // Swallowed on purpose. A dropped analytics event must never surface to
      // someone trying to scan a domain.
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    capture(event, distinctId) {
      const p = send(event, distinctId).finally(() => inFlight.delete(p));
      inFlight.add(p);
      return p;
    },
    async flush() {
      await Promise.allSettled([...inFlight]);
    },
  };
}
