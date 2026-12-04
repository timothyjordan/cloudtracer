import type { RegistrationInfo } from "../types.js";
import type { Platform } from "../platform/types.js";

export async function scanDomain(
  domain: string,
  platform: Platform,
): Promise<RegistrationInfo | undefined> {
  // Try RDAP first (works in both Node and the browser over plain HTTPS)
  const rdapResult = await tryRdap(domain);
  if (rdapResult) return rdapResult;

  // Fall back to WHOIS where the platform supports it (Node only)
  return platform.whois?.(domain);
}

const RDAP_TIMEOUT_MS = 8000;
const IANA_RDAP_BOOTSTRAP_URL = "https://data.iana.org/rdap/dns.json";
const IANA_BOOTSTRAP_TTL_MS = 24 * 60 * 60 * 1000;
const RDAP_USER_AGENT = "cloudtracer/0.1 (https://github.com/timothyjordan/cloudtracer)";

const RDAP_HEADERS = {
  accept: "application/rdap+json",
  "user-agent": RDAP_USER_AGENT,
};

let bootstrapCache: { map: Map<string, string>; expiresAt: number } | undefined;
let bootstrapPromise: Promise<Map<string, string> | undefined> | undefined;

/** Reset cached IANA RDAP bootstrap state (intended for tests). */
export function resetRdapBootstrapCache(): void {
  bootstrapCache = undefined;
  bootstrapPromise = undefined;
}

async function tryRdap(domain: string): Promise<RegistrationInfo | undefined> {
  const encodedDomain = encodeURIComponent(domain);

  // rdap.org redirects to the authoritative server, which occasionally times out,
  // rate-limits, or blocks default runtime User-Agents (403). Retry once on
  // 429/5xx/network errors, and fall back to IANA RDAP bootstrap on 403 or
  // exhausted retries. Other 4xx responses (such as 404) are authoritative
  // "no record" answers and are not retried.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(`https://rdap.org/domain/${encodedDomain}`, {
        headers: RDAP_HEADERS,
        signal: AbortSignal.timeout(RDAP_TIMEOUT_MS),
      });

      if (response.ok) {
        return parseRdap((await response.json()) as RdapResponse);
      }
      if (response.status === 403) {
        break;
      }
      if (response.status !== 429 && response.status < 500) {
        return undefined;
      }
    } catch {
      // network error / timeout: fall through and retry
    }
  }

  return tryIanaBootstrapRdap(domain);
}

async function tryIanaBootstrapRdap(domain: string): Promise<RegistrationInfo | undefined> {
  const dot = domain.lastIndexOf(".");
  if (dot === -1 || dot === domain.length - 1) return undefined;
  const tld = domain.slice(dot + 1).toLowerCase();

  const bootstrap = await getIanaRdapBootstrap();
  const baseUrl = bootstrap?.get(tld);
  if (!baseUrl) return undefined;

  try {
    const response = await fetch(`${baseUrl}/domain/${encodeURIComponent(domain)}`, {
      headers: RDAP_HEADERS,
      signal: AbortSignal.timeout(RDAP_TIMEOUT_MS),
    });
    if (!response.ok) return undefined;
    return parseRdap((await response.json()) as RdapResponse);
  } catch {
    return undefined;
  }
}

async function getIanaRdapBootstrap(): Promise<Map<string, string> | undefined> {
  if (bootstrapCache && Date.now() < bootstrapCache.expiresAt) {
    return bootstrapCache.map;
  }
  if (bootstrapPromise) {
    return bootstrapPromise;
  }

  bootstrapPromise = (async () => {
    try {
      const response = await fetch(IANA_RDAP_BOOTSTRAP_URL, {
        headers: {
          accept: "application/json",
          "user-agent": RDAP_USER_AGENT,
        },
        signal: AbortSignal.timeout(RDAP_TIMEOUT_MS),
      });
      if (!response.ok) return undefined;

      const data = (await response.json()) as IanaBootstrapResponse;
      if (!Array.isArray(data.services)) return undefined;

      const map = new Map<string, string>();
      for (const entry of data.services) {
        if (!Array.isArray(entry) || entry.length < 2) continue;
        const [tlds, urls] = entry;
        if (!Array.isArray(tlds) || !Array.isArray(urls)) continue;
        const httpsUrl = urls.find(
          (u): u is string => typeof u === "string" && u.startsWith("https://"),
        );
        if (!httpsUrl) continue;
        const normalized = httpsUrl.replace(/\/+$/, "");
        for (const tld of tlds) {
          if (typeof tld === "string" && tld.length > 0) {
            map.set(tld.toLowerCase(), normalized);
          }
        }
      }

      bootstrapCache = { map, expiresAt: Date.now() + IANA_BOOTSTRAP_TTL_MS };
      return map;
    } catch {
      return undefined;
    } finally {
      bootstrapPromise = undefined;
    }
  })();

  return bootstrapPromise;
}

function parseRdap(data: RdapResponse): RegistrationInfo | undefined {
  const registrar = data.entities
    ?.find((e) => e.roles?.includes("registrar"))
    ?.vcardArray?.[1]
    ?.find((v) => v[0] === "fn")?.[3] as string | undefined;

  if (!registrar) return undefined;

  const registrationEvent = data.events?.find(
    (e) => e.eventAction === "registration",
  );
  const expirationEvent = data.events?.find(
    (e) => e.eventAction === "expiration",
  );

  return {
    registrar,
    registeredDate: registrationEvent?.eventDate,
    expirationDate: expirationEvent?.eventDate,
    source: "rdap",
  };
}

interface RdapResponse {
  entities?: Array<{
    roles?: string[];
    vcardArray?: [string, Array<[string, Record<string, unknown>, string, unknown]>];
  }>;
  events?: Array<{
    eventAction: string;
    eventDate: string;
  }>;
}

interface IanaBootstrapResponse {
  services?: Array<[string[], string[]]>;
}
