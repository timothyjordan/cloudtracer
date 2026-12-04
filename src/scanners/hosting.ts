import type { HostingInfo } from "../types.js";
import type { Platform } from "../platform/types.js";
import { reverseIp } from "../utils/ip.js";
import { matchHostingByAsn } from "../providers/match.js";

export async function scanHosting(domain: string, platform: Platform): Promise<HostingInfo> {
  const [v4, v6] = await Promise.all([
    platform.dns.resolveA(domain),
    platform.dns.resolveAaaa(domain),
  ]);

  const result: HostingInfo = {
    ipAddresses: { v4, v6 },
  };

  // Look up ASN for the first IPv4 address
  if (v4.length > 0) {
    const asnInfo = await lookupAsn(v4[0], platform);
    if (asnInfo) {
      result.asn = asnInfo;
      result.provider = matchHostingByAsn(asnInfo.number);
    }
  }

  return result;
}

const DOH_URL = "https://cloudflare-dns.com/dns-query";
const RIPE_STAT_PREFIX_URL = "https://stat.ripe.net/data/prefix-overview/data.json";
const ASN_FALLBACK_TIMEOUT_MS = 5000;
const TXT_RECORD_TYPE = 16;

interface DohAnswer {
  type: number;
  data: string;
}

interface DohResponse {
  Status: number;
  Answer?: DohAnswer[];
}

interface RipePrefixOverviewResponse {
  data?: {
    asns?: Array<{
      asn?: number;
      holder?: string;
    }>;
  };
}

async function lookupAsn(
  ip: string,
  platform: Platform,
): Promise<{ number: number; name: string } | undefined> {
  const reversed = reverseIp(ip);
  const originQuery = `${reversed}.origin.asn.cymru.com`;

  // Primary path: Team Cymru via platform DNS.
  const canFallbackToDoh = !platform.dns.isDoh;
  let usedDohFallback = false;
  let records = await safeResolveTxt(originQuery, platform);

  // Fallback 1: Team Cymru via Cloudflare DoH when host/CI resolvers are rate-limited.
  if (records.length === 0 && canFallbackToDoh) {
    usedDohFallback = true;
    records = await resolveTxtViaDoh(originQuery);
  }

  const asnNumber = parseCymruOriginAsn(records);
  if (asnNumber !== undefined) {
    const nameQuery = `AS${asnNumber}.asn.cymru.com`;
    let nameRecords = usedDohFallback
      ? await resolveTxtViaDoh(nameQuery)
      : await safeResolveTxt(nameQuery, platform);

    if (!usedDohFallback && canFallbackToDoh && nameRecords.length === 0) {
      nameRecords = await resolveTxtViaDoh(nameQuery);
    }

    const name = parseCymruAsnName(nameRecords, asnNumber);
    return { number: asnNumber, name };
  }

  // Fallback 2: RIPE Stat prefix-overview (returns ASN + holder in one HTTPS call).
  return lookupAsnViaRipeStat(ip);
}

async function safeResolveTxt(name: string, platform: Platform): Promise<string[]> {
  try {
    return await platform.dns.resolveTxt(name);
  } catch {
    return [];
  }
}

function parseCymruOriginAsn(records: string[]): number | undefined {
  if (records.length === 0) return undefined;
  // Format: "ASN | IP | Prefix | CC | Registry"
  const parts = records[0].split("|").map((s) => s.trim());
  const asnNumber = parseInt(parts[0], 10);
  if (isNaN(asnNumber) || asnNumber <= 0) return undefined;
  return asnNumber;
}

function parseCymruAsnName(records: string[], asnNumber: number): string {
  const fallback = `AS${asnNumber}`;
  if (records.length === 0) return fallback;
  const parts = records[0].split("|").map((s) => s.trim());
  return parts[parts.length - 1] || fallback;
}

function parseDohTxt(data: string): string {
  const segments = data.match(/"([^"]*)"/g);
  if (segments) return segments.map((s) => s.slice(1, -1)).join("");
  return data;
}

async function resolveTxtViaDoh(name: string): Promise<string[]> {
  try {
    const url = `${DOH_URL}?name=${encodeURIComponent(name)}&type=TXT`;
    const res = await fetch(url, {
      headers: { accept: "application/dns-json" },
      signal: AbortSignal.timeout(ASN_FALLBACK_TIMEOUT_MS),
    });
    if (!res.ok) return [];

    const json = (await res.json()) as DohResponse;
    if (json.Status !== 0 || !Array.isArray(json.Answer)) return [];

    return json.Answer.filter((a) => a.type === TXT_RECORD_TYPE).map((a) =>
      parseDohTxt(a.data),
    );
  } catch {
    return [];
  }
}

async function lookupAsnViaRipeStat(
  ip: string,
): Promise<{ number: number; name: string } | undefined> {
  try {
    const url = `${RIPE_STAT_PREFIX_URL}?resource=${encodeURIComponent(ip)}`;
    const res = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(ASN_FALLBACK_TIMEOUT_MS),
    });
    if (!res.ok) return undefined;

    const json = (await res.json()) as RipePrefixOverviewResponse;
    const entry = json.data?.asns?.[0];
    if (typeof entry?.asn !== "number" || !Number.isInteger(entry.asn) || entry.asn <= 0) {
      return undefined;
    }

    const holder = entry.holder?.trim();
    return {
      number: entry.asn,
      name: holder && holder.length > 0 ? holder : `AS${entry.asn}`,
    };
  } catch {
    return undefined;
  }
}
