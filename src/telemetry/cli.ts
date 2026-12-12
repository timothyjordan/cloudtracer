/**
 * CLI telemetry assembly: build-time config, provider, adapter, façade.
 *
 * `__GA4_MEASUREMENT_ID__` and `__GA4_MP_API_SECRET__` are substituted by tsup
 * at build time from the `GA4_MEASUREMENT_ID` and `GA4_MP_API_SECRET`
 * environment variables. When they are absent (local dev, a fork, a
 * contributor build) they resolve to empty strings, `selectAdapter` returns
 * the noop adapter, and nothing is ever sent. Only official release builds
 * carry telemetry credentials.
 *
 * The `typeof` guards matter: when a bundler has not defined the identifier at
 * all, referencing it directly is a runtime ReferenceError.
 */

import { createTelemetry, selectAdapter } from "./index.js";
import { createNodeConfigProvider } from "./providers/node.js";
import type { Telemetry, TelemetryConfigProvider } from "./types.js";

declare const __GA4_MEASUREMENT_ID__: string | undefined;
declare const __GA4_MP_API_SECRET__: string | undefined;

function buildMeasurementId(): string | undefined {
  return typeof __GA4_MEASUREMENT_ID__ === "string" && __GA4_MEASUREMENT_ID__
    ? __GA4_MEASUREMENT_ID__
    : undefined;
}

function buildApiSecret(): string | undefined {
  return typeof __GA4_MP_API_SECRET__ === "string" && __GA4_MP_API_SECRET__
    ? __GA4_MP_API_SECRET__
    : undefined;
}

export interface CliTelemetry {
  telemetry: Telemetry;
  provider: TelemetryConfigProvider;
}

/** Wire up telemetry for a CLI process. Cheap: no I/O until first use. */
export function createCliTelemetry(): CliTelemetry {
  const provider = createNodeConfigProvider();
  const adapter = selectAdapter({
    measurementId: buildMeasurementId(),
    apiSecret: buildApiSecret(),
  });
  return { telemetry: createTelemetry({ adapter, provider }), provider };
}
