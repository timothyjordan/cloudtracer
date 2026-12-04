#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const DEFAULT_BENCHMARKS_PATH = resolve(root, "audit/benchmarks.json");

export const VALID_LAYERS = [
  "registration",
  "dns",
  "cdn",
  "hosting",
  "ssl",
  "email",
  "thirdPartyServices",
  "performance",
];

const VALID_EXPECT_KEYS = new Set([
  "requiredLayers",
  "registration",
  "dns",
  "cdn",
  "hosting",
  "ssl",
  "email",
  "thirdParty",
  "performance",
]);

function isPlainObject(val) {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

/**
 * Validate an audit benchmarks manifest object.
 */
export function validateBenchmarksManifest(manifest) {
  const errors = [];
  if (!isPlainObject(manifest)) {
    return { valid: false, errors: ["Manifest must be a JSON object"] };
  }

  if (manifest.version !== 1) {
    errors.push(`Unsupported manifest version: expected 1, got ${String(manifest.version)}`);
  }

  if (!Array.isArray(manifest.benchmarks) || manifest.benchmarks.length === 0) {
    errors.push("Manifest must contain a non-empty benchmarks array");
    return { valid: false, errors };
  }

  const seenDomains = new Set();

  manifest.benchmarks.forEach((entry, idx) => {
    const prefix = `benchmarks[${idx}]`;
    if (!isPlainObject(entry)) {
      errors.push(`${prefix}: entry must be an object`);
      return;
    }

    if (typeof entry.domain !== "string" || entry.domain.trim().length === 0) {
      errors.push(`${prefix}: domain must be a non-empty string`);
    } else {
      const normalized = entry.domain.trim().toLowerCase();
      if (seenDomains.has(normalized)) {
        errors.push(`${prefix}: Duplicate domain "${normalized}"`);
      } else {
        seenDomains.add(normalized);
      }
    }

    if (typeof entry.description !== "string" || entry.description.trim().length === 0) {
      errors.push(`${prefix}: description must be a non-empty string`);
    }

    if (!Array.isArray(entry.tags) || entry.tags.some((t) => typeof t !== "string")) {
      errors.push(`${prefix}: tags must be an array of strings`);
    }

    if (!isPlainObject(entry.expect)) {
      errors.push(`${prefix}: expect must be an object`);
      return;
    }

    for (const key of Object.keys(entry.expect)) {
      if (!VALID_EXPECT_KEYS.has(key)) {
        errors.push(`${prefix}.expect: unknown key "${key}"`);
      }
    }

    if (entry.expect.requiredLayers !== undefined) {
      if (!Array.isArray(entry.expect.requiredLayers)) {
        errors.push(`${prefix}.expect.requiredLayers must be an array`);
      } else {
        for (const layer of entry.expect.requiredLayers) {
          if (!VALID_LAYERS.includes(layer)) {
            errors.push(`${prefix}.expect.requiredLayers: unknown layer "${layer}"`);
          }
        }
      }
    }
  });

  return { valid: errors.length === 0, errors };
}

/**
 * Load and validate benchmark definitions from disk.
 */
export function loadBenchmarks(filePath = DEFAULT_BENCHMARKS_PATH) {
  const raw = JSON.parse(readFileSync(filePath, "utf8"));
  const validation = validateBenchmarksManifest(raw);
  if (!validation.valid) {
    throw new Error(`Invalid benchmarks manifest (${filePath}):\n- ${validation.errors.join("\n- ")}`);
  }
  return raw.benchmarks.map((entry) => ({
    ...entry,
    domain: entry.domain.trim().toLowerCase(),
  }));
}

function hasLayerData(result, layer) {
  const value = result?.[layer];
  if (value === undefined || value === null) return false;
  if (layer === "thirdPartyServices") return Array.isArray(value);
  return true;
}

function collectEvidence(result) {
  if (!result) return {};
  return {
    registrar: result.registration?.registrar ?? null,
    registrationSource: result.registration?.source ?? null,
    nameservers: result.dns?.nameservers ?? [],
    dnsProvider: result.dns?.provider?.name ?? null,
    cdnProviders: (result.cdn?.providers ?? []).map((p) => p.provider.name),
    waf: result.cdn?.waf?.name ?? null,
    ipv4Count: result.hosting?.ipAddresses?.v4?.length ?? 0,
    ipv6Count: result.hosting?.ipAddresses?.v6?.length ?? 0,
    asn: result.hosting?.asn ?? null,
    hostingProvider: result.hosting?.provider?.name ?? null,
    hostingPlatform: result.hosting?.platform?.name ?? null,
    behindCdn: result.hosting?.behindCdn ?? null,
    sslIssuer: result.ssl?.issuer ?? null,
    sslDaysUntilExpiry: result.ssl?.daysUntilExpiry ?? null,
    sslProtocol: result.ssl?.protocol ?? null,
    mxCount: result.email?.mxRecords?.length ?? 0,
    emailProvider: result.email?.provider?.name ?? null,
    hasSpf: Boolean(result.email?.spf),
    hasDmarc: Boolean(result.email?.dmarc),
    thirdPartyServices: (result.thirdPartyServices ?? []).map((s) => s.name),
    performance: result.performance ?? null,
  };
}

function listCheckedLayers(expect) {
  const layers = new Set(expect.requiredLayers ?? []);
  if (expect.registration) layers.add("registration");
  if (expect.dns) layers.add("dns");
  if (expect.cdn) layers.add("cdn");
  if (expect.hosting) layers.add("hosting");
  if (expect.ssl) layers.add("ssl");
  if (expect.email) layers.add("email");
  if (expect.thirdParty) layers.add("thirdPartyServices");
  if (expect.performance) layers.add("performance");
  return VALID_LAYERS.filter((l) => layers.has(l));
}

/**
 * Deterministically evaluate a single benchmark entry against a live scan result.
 */
export function evaluateBenchmarkResult(benchmark, scanEntry) {
  const expect = benchmark.expect ?? {};
  const checkedLayers = listCheckedLayers(expect);
  const failures = [];
  const durationMs = scanEntry.durationMs ?? null;

  if (!scanEntry.result) {
    const errMsg = scanEntry.error ?? "scan returned no result";
    for (const layer of checkedLayers) {
      failures.push({ layer, message: `scan failed before ${layer} completed (${errMsg})` });
    }
    return {
      domain: benchmark.domain,
      description: benchmark.description,
      tags: benchmark.tags ?? [],
      status: "failing",
      ok: false,
      timedOut: Boolean(scanEntry.timedOut),
      error: errMsg,
      durationMs,
      checkedLayers,
      failedLayers: [...checkedLayers],
      failures,
      evidence: {},
    };
  }

  const r = scanEntry.result;

  for (const layer of expect.requiredLayers ?? []) {
    if (!hasLayerData(r, layer)) {
      failures.push({
        layer,
        message: `required layer "${layer}" returned no data`,
      });
    }
  }

  if (expect.registration) {
    const reg = r.registration;
    if (!reg) {
      if (!(expect.requiredLayers ?? []).includes("registration")) {
        failures.push({ layer: "registration", message: "registration layer returned no data" });
      }
    } else {
      if (expect.registration.requireRegistrar && (!reg.registrar || reg.registrar.trim().length === 0)) {
        failures.push({ layer: "registration", message: "registration.registrar is empty" });
      }
      if (expect.registration.source && reg.source !== expect.registration.source) {
        failures.push({
          layer: "registration",
          message: `expected registration.source "${expect.registration.source}", got "${reg.source}"`,
        });
      }
    }
  }

  if (expect.dns) {
    const dns = r.dns;
    if (!dns) {
      if (!(expect.requiredLayers ?? []).includes("dns")) {
        failures.push({ layer: "dns", message: "dns layer returned no data" });
      }
    } else {
      if (
        typeof expect.dns.minNameservers === "number" &&
        (dns.nameservers?.length ?? 0) < expect.dns.minNameservers
      ) {
        failures.push({
          layer: "dns",
          message: `expected at least ${expect.dns.minNameservers} nameservers, got ${dns.nameservers?.length ?? 0}`,
        });
      }
      if (expect.dns.provider && dns.provider?.name !== expect.dns.provider) {
        failures.push({
          layer: "dns",
          message: `expected dns.provider "${expect.dns.provider}", got "${dns.provider?.name ?? "none"}"`,
        });
      }
    }
  }

  if (expect.cdn) {
    const cdn = r.cdn;
    const detected = (cdn?.providers ?? []).map((p) => p.provider.name);
    if (!cdn) {
      if (!(expect.requiredLayers ?? []).includes("cdn")) {
        failures.push({ layer: "cdn", message: "cdn layer returned no data" });
      }
    } else {
      for (const expectedName of expect.cdn.includes ?? []) {
        if (!detected.includes(expectedName)) {
          failures.push({
            layer: "cdn",
            message: `expected CDN "${expectedName}", got [${detected.join(", ") || "none"}]`,
          });
        }
      }
      if (expect.cdn.waf && cdn.waf?.name !== expect.cdn.waf) {
        failures.push({
          layer: "cdn",
          message: `expected WAF "${expect.cdn.waf}", got "${cdn.waf?.name ?? "none"}"`,
        });
      }
    }
  }

  if (expect.hosting) {
    const hosting = r.hosting;
    if (!hosting) {
      if (!(expect.requiredLayers ?? []).includes("hosting")) {
        failures.push({ layer: "hosting", message: "hosting layer returned no data" });
      }
    } else {
      if (expect.hosting.requireIpv4 && (hosting.ipAddresses?.v4?.length ?? 0) === 0) {
        failures.push({ layer: "hosting", message: "expected at least one IPv4 address" });
      }
      if (expect.hosting.requireIpv6 && (hosting.ipAddresses?.v6?.length ?? 0) === 0) {
        failures.push({ layer: "hosting", message: "expected at least one IPv6 address" });
      }
      if (expect.hosting.requireAsn && !hosting.asn?.number) {
        failures.push({ layer: "hosting", message: "expected hosting.asn to be populated" });
      }
      if (
        expect.hosting.provider &&
        hosting.provider?.name !== expect.hosting.provider &&
        hosting.platform?.name !== expect.hosting.provider
      ) {
        failures.push({
          layer: "hosting",
          message: `expected hosting provider "${expect.hosting.provider}", got provider="${hosting.provider?.name ?? "none"}" platform="${hosting.platform?.name ?? "none"}"`,
        });
      }
      if (expect.hosting.platform && hosting.platform?.name !== expect.hosting.platform) {
        failures.push({
          layer: "hosting",
          message: `expected hosting platform "${expect.hosting.platform}", got "${hosting.platform?.name ?? "none"}"`,
        });
      }
    }
  }

  if (expect.ssl) {
    const ssl = r.ssl;
    if (!ssl) {
      if (!(expect.requiredLayers ?? []).includes("ssl")) {
        failures.push({ layer: "ssl", message: "ssl layer returned no data" });
      }
    } else {
      if (expect.ssl.requireValid && (!ssl.issuer || !ssl.subject || !ssl.protocol)) {
        failures.push({
          layer: "ssl",
          message: "expected ssl issuer, subject, and protocol to be populated",
        });
      }
      if (
        typeof expect.ssl.minDaysUntilExpiry === "number" &&
        (typeof ssl.daysUntilExpiry !== "number" || ssl.daysUntilExpiry < expect.ssl.minDaysUntilExpiry)
      ) {
        failures.push({
          layer: "ssl",
          message: `expected ssl.daysUntilExpiry >= ${expect.ssl.minDaysUntilExpiry}, got ${String(ssl.daysUntilExpiry)}`,
        });
      }
    }
  }

  if (expect.email) {
    const email = r.email;
    if (!email) {
      if (!(expect.requiredLayers ?? []).includes("email")) {
        failures.push({ layer: "email", message: "email layer returned no data" });
      }
    } else {
      if (expect.email.requireMx && (email.mxRecords?.length ?? 0) === 0) {
        failures.push({ layer: "email", message: "expected at least one MX record" });
      }
      if (expect.email.provider && email.provider?.name !== expect.email.provider) {
        failures.push({
          layer: "email",
          message: `expected email provider "${expect.email.provider}", got "${email.provider?.name ?? "none"}"`,
        });
      }
      if (expect.email.requireSpf && !email.spf) {
        failures.push({ layer: "email", message: "expected SPF record to be present" });
      }
      if (expect.email.requireDmarc && !email.dmarc) {
        failures.push({ layer: "email", message: "expected DMARC record to be present" });
      }
    }
  }

  if (expect.thirdParty) {
    const detected = (r.thirdPartyServices ?? []).map((s) => s.name);
    for (const expectedService of expect.thirdParty.includes ?? []) {
      if (!detected.includes(expectedService)) {
        failures.push({
          layer: "thirdPartyServices",
          message: `expected third-party service "${expectedService}", got [${detected.join(", ") || "none"}]`,
        });
      }
    }
  }

  if (expect.performance) {
    const perf = r.performance;
    if (!perf) {
      if (!(expect.requiredLayers ?? []).includes("performance")) {
        failures.push({ layer: "performance", message: "performance layer returned no data" });
      }
    } else {
      if (typeof perf.totalResponseMs !== "number" || perf.totalResponseMs <= 0) {
        failures.push({
          layer: "performance",
          message: `expected positive performance.totalResponseMs, got ${String(perf.totalResponseMs)}`,
        });
      } else if (
        typeof expect.performance.maxTotalMs === "number" &&
        perf.totalResponseMs > expect.performance.maxTotalMs
      ) {
        failures.push({
          layer: "performance",
          message: `performance.totalResponseMs (${perf.totalResponseMs}ms) exceeded ceiling (${expect.performance.maxTotalMs}ms)`,
        });
      }
    }
  }

  const failedLayerSet = new Set(failures.map((f) => f.layer));
  const failedLayers = VALID_LAYERS.filter((l) => failedLayerSet.has(l));

  return {
    domain: benchmark.domain,
    description: benchmark.description,
    tags: benchmark.tags ?? [],
    status: failures.length === 0 ? "passing" : "failing",
    ok: true,
    timedOut: Boolean(scanEntry.timedOut),
    error: scanEntry.error ?? null,
    durationMs,
    checkedLayers,
    failedLayers,
    failures,
    evidence: collectEvidence(r),
  };
}
