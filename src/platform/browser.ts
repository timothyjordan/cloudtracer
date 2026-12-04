import type { SslInfo } from "../types.js";
import type { DnsResolver, Platform } from "./types.js";

/**
 * Browser platform: everything over plain HTTPS so it runs in a Chrome
 * extension with no backend. DNS uses Cloudflare DNS-over-HTTPS, and the TLS
 * certificate is derived from Certificate Transparency logs (CertSpotter with
 * crt.sh fallback) since a browser cannot open a raw TLS socket. `whois` and
 * `measureTlsMs` are omitted (not possible in the browser); the scanners
 * degrade gracefully without them.
 */
export const browserPlatform: Platform = {
  dns: createDohResolver(),
  getCertificate,
};

// ---- DNS over HTTPS (Cloudflare JSON API) ------------------------------------

const DOH_URL = "https://cloudflare-dns.com/dns-query";

// DNS record type numbers used to filter the DoH Answer section.
const RECORD_TYPE = { A: 1, NS: 2, CNAME: 5, MX: 15, TXT: 16, AAAA: 28 } as const;

interface DohAnswer {
  name: string;
  type: number;
  TTL: number;
  data: string;
}

interface DohResponse {
  Status: number;
  Answer?: DohAnswer[];
}

async function doh(name: string, type: keyof typeof RECORD_TYPE): Promise<string[]> {
  try {
    const url = `${DOH_URL}?name=${encodeURIComponent(name)}&type=${type}`;
    const res = await fetch(url, {
      headers: { accept: "application/dns-json" },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return [];

    const json = (await res.json()) as DohResponse;
    if (json.Status !== 0 || !json.Answer) return [];

    // The Answer section can include intermediate records (e.g. a CNAME in an
    // A-record response); keep only entries matching the requested type.
    const want = RECORD_TYPE[type];
    return json.Answer.filter((a) => a.type === want).map((a) => a.data);
  } catch {
    return [];
  }
}

const stripTrailingDot = (s: string): string => s.replace(/\.$/, "");

/** DoH returns TXT data as one or more quoted segments, e.g. `"part1" "part2"`. */
function parseTxt(data: string): string {
  const segments = data.match(/"([^"]*)"/g);
  if (segments) return segments.map((s) => s.slice(1, -1)).join("");
  return data;
}

function createDohResolver(): DnsResolver {
  return {
    isDoh: true,
    async resolveNs(domain) {
      return (await doh(domain, "NS")).map(stripTrailingDot);
    },
    async resolveA(domain) {
      return doh(domain, "A");
    },
    async resolveAaaa(domain) {
      return doh(domain, "AAAA");
    },
    async resolveCname(domain) {
      return (await doh(domain, "CNAME")).map(stripTrailingDot);
    },
    async resolveMx(domain) {
      return (await doh(domain, "MX")).map((entry) => {
        const [priority, exchange] = entry.split(/\s+/);
        return {
          priority: parseInt(priority) || 0,
          exchange: stripTrailingDot(exchange ?? ""),
        };
      });
    },
    async resolveTxt(domain) {
      return (await doh(domain, "TXT")).map(parseTxt);
    },
  };
}

// ---- Certificate via Certificate Transparency logs ---------------------------

interface CtCertificate {
  issuer: string;
  subject?: string;
  san: string[];
  notBefore: string;
  notAfter: string;
  revoked?: boolean;
}

interface CertSpotterEntry {
  dns_names?: string[];
  issuer?: {
    friendly_name?: string;
    name?: string;
  };
  not_before?: string;
  not_after?: string;
  revoked?: boolean;
}

interface CrtShEntry {
  issuer_name: string;
  common_name?: string;
  name_value: string;
  not_before: string;
  not_after: string;
}

const CERTSPOTTER_TIMEOUT_MS = 8000;
const CRTSH_TIMEOUT_MS = 12000;

async function getCertificate(domain: string): Promise<SslInfo | undefined> {
  const fromCertSpotter = await fetchCertSpotter(domain);
  const certSpotterSsl = fromCertSpotter
    ? selectCertificate(fromCertSpotter, domain)
    : undefined;
  if (certSpotterSsl) return certSpotterSsl;

  const fromCrtSh = await fetchCrtSh(domain);
  return fromCrtSh ? selectCertificate(fromCrtSh, domain) : undefined;
}

function selectCertificate(
  entries: CtCertificate[],
  domain: string,
): SslInfo | undefined {
  if (entries.length === 0) return undefined;

  try {
    const now = Date.now();
    const dated = entries
      .map((e) => ({
        e,
        from: Date.parse(asUtc(e.notBefore)),
        to: Date.parse(asUtc(e.notAfter)),
      }))
      .filter((x) => !isNaN(x.from) && !isNaN(x.to));
    if (dated.length === 0) return undefined;

    // Prefer non-revoked certs, then certs covering this host (exact or
    // single-label wildcard), then currently valid ones, then most recently issued.
    const active = dated.filter((x) => !x.e.revoked);
    const nonRevokedPool = active.length ? active : dated;
    const covering = nonRevokedPool.filter((x) => certCovers(x.e, domain));
    const pool = covering.length ? covering : nonRevokedPool;
    const currentlyValid = pool.filter((x) => x.from <= now && x.to > now);
    const chosen = (currentlyValid.length ? currentlyValid : pool).sort(
      (a, b) => b.from - a.from,
    )[0];

    const san = Array.from(new Set(chosen.e.san.map((s) => s.trim()).filter(Boolean)));
    const coveringSan = san.find((name) => nameCovers(name, domain));

    return {
      issuer: chosen.e.issuer,
      subject: chosen.e.subject || coveringSan || san[0] || domain,
      san,
      validFrom: new Date(chosen.from).toISOString(),
      validTo: new Date(chosen.to).toISOString(),
      daysUntilExpiry: Math.floor((chosen.to - now) / (1000 * 60 * 60 * 24)),
      // CT logs do not record the negotiated TLS version.
      protocol: "unknown",
    };
  } catch {
    return undefined;
  }
}

/**
 * Fetch active certificate issuances from SSLMate's public CertSpotter API.
 * CORS-enabled and fast even for high-volume domains like google.com where
 * crt.sh frequently times out. Returns null on rate limits (429) or errors so
 * the caller can fall back to crt.sh.
 */
async function fetchCertSpotter(domain: string): Promise<CtCertificate[] | null> {
  const q = encodeURIComponent(domain);
  const url = `https://api.certspotter.com/v1/issuances?domain=${q}&match_wildcards=true&expand=dns_names&expand=issuer`;
  try {
    const res = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(CERTSPOTTER_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as unknown;
    if (!Array.isArray(data)) return null;

    return (data as CertSpotterEntry[]).flatMap((e) => {
      if (!e.not_before || !e.not_after) return [];
      return [
        {
          issuer: e.issuer?.name
            ? parseIssuer(e.issuer.name)
            : e.issuer?.friendly_name || "Unknown",
          san: Array.isArray(e.dns_names) ? e.dns_names : [],
          notBefore: e.not_before,
          notAfter: e.not_after,
          revoked: e.revoked,
        },
      ];
    });
  } catch {
    return null;
  }
}

/**
 * Fetch certificate entries from crt.sh as a fallback. The service is
 * intermittently slow and returns 502s, so we issue two query variants
 * concurrently and resolve on the first that returns certificates rather than
 * waiting on them in series. `exclude=expired` returns a small current-cert
 * payload; the plain query is the fallback. Returns null if every attempt fails.
 */
function fetchCrtSh(domain: string): Promise<CtCertificate[] | null> {
  const q = encodeURIComponent(domain);
  const variants = [
    `https://crt.sh/?q=${q}&output=json&exclude=expired`,
    `https://crt.sh/?q=${q}&output=json`,
  ].map(fetchCrtShVariant);

  // Resolve as soon as any variant returns a non-empty array; otherwise settle
  // with an empty array (no certs) or null (every attempt failed).
  return new Promise((resolve) => {
    let remaining = variants.length;
    let fallback: CtCertificate[] | null = null;
    for (const variant of variants) {
      variant
        .then((value) => {
          if (value && value.length) resolve(value);
          else if (value) fallback = value;
        })
        .finally(() => {
          if (--remaining === 0) resolve(fallback);
        });
    }
  });
}

async function fetchCrtShVariant(url: string): Promise<CtCertificate[] | null> {
  try {
    const res = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(CRTSH_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as unknown;
    if (!Array.isArray(data)) return null;

    return (data as CrtShEntry[]).map((e) => ({
      issuer: parseIssuer(e.issuer_name),
      subject: e.common_name,
      san: e.name_value
        .split(/\n/)
        .map((s) => s.trim())
        .filter(Boolean),
      notBefore: e.not_before,
      notAfter: e.not_after,
    }));
  } catch {
    // transient failure (502 / timeout)
    return null;
  }
}

/** Does a CT certificate cover this host (by subject or SAN, including single-label wildcards)? */
function certCovers(entry: CtCertificate, domain: string): boolean {
  if (entry.subject && nameCovers(entry.subject, domain)) return true;
  return entry.san.some((name) => nameCovers(name, domain));
}

function nameCovers(pattern: string, domain: string): boolean {
  const p = pattern.trim().toLowerCase();
  const d = domain.trim().toLowerCase();
  if (p === d) return true;
  if (!p.startsWith("*.")) return false;
  const suffix = p.slice(1); // includes leading dot, e.g. ".google.com"
  if (!d.endsWith(suffix)) return false;
  const prefix = d.slice(0, d.length - suffix.length);
  return prefix.length > 0 && !prefix.includes(".");
}

/** crt.sh timestamps look like "2026-01-01T00:00:00" with no zone; treat as UTC. */
function asUtc(ts: string): string {
  return /[zZ]|[+-]\d{2}:?\d{2}$/.test(ts) ? ts : `${ts}Z`;
}

/** issuer_name is an RDN string, e.g. "C=US, O=Let's Encrypt, CN=R3". Prefer O, then CN. */
function parseIssuer(issuerName: string): string {
  const org = issuerName.match(/(?:^|,\s*)O=([^,]+)/);
  if (org) return unquote(org[1]);
  const cn = issuerName.match(/(?:^|,\s*)CN=([^,]+)/);
  if (cn) return unquote(cn[1]);
  return issuerName || "Unknown";
}

function unquote(value: string): string {
  return value.trim().replace(/^"|"$/g, "");
}
