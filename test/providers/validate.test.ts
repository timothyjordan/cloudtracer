import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error validate-providers.mjs is a plain ESM Node script without d.ts
import { findDuplicateJsonKeys, validateProvidersDir } from "../../scripts/validate-providers.mjs";

const tempDirs: string[] = [];

function createFixtureDir(files: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), "cloudtracer-providers-"));
  tempDirs.push(dir);
  for (const [name, content] of Object.entries(files)) {
    const body = typeof content === "string" ? content : JSON.stringify(content, null, 2);
    writeFileSync(join(dir, name), body, "utf8");
  }
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("provider registry validation", () => {
  it("validates the repository providers/ directory and generated.ts cleanly", () => {
    const result = validateProvidersDir(undefined, { checkGenerated: true });
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.count).toBeGreaterThan(100);
  });

  it("rejects missing required fields and unknown properties", () => {
    const dir = createFixtureDir({
      "bad.json": { id: "bad", extra: true, dns: { patterns: ["*.bad.example"] } },
    });
    const result = validateProvidersDir(dir);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e: string) => e.includes('unknown property "extra"'))).toBe(true);
    expect(result.errors.some((e: string) => e.includes('"name"'))).toBe(true);
  });

  it("rejects filename and id mismatch", () => {
    const dir = createFixtureDir({
      "porkbun.json": {
        id: "porkbun_dns",
        name: "Porkbun",
        dns: { patterns: ["*.porkbun.com"] },
      },
    });
    const result = validateProvidersDir(dir);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e: string) => e.includes("must match filename"))).toBe(true);
  });

  it("rejects duplicate provider display names", () => {
    const dir = createFixtureDir({
      "heap.json": {
        id: "heap",
        name: "Heap",
        thirdparty: { scripts: ["cdn.heapanalytics.com"], category: "analytics" },
      },
      "heap_analytics.json": {
        id: "heap_analytics",
        name: "Heap",
        thirdparty: { scripts: ["other.heapanalytics.com"], category: "analytics" },
      },
    });
    const result = validateProvidersDir(dir);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e: string) => e.includes("Duplicate provider name"))).toBe(true);
  });

  it("rejects overlapping DNS patterns like the historical ns1/netlify collision", () => {
    const dir = createFixtureDir({
      "ns1.json": {
        id: "ns1",
        name: "NS1",
        dns: { patterns: ["dns*.p*.nsone.net"] },
      },
      "netlify.json": {
        id: "netlify",
        name: "Netlify",
        dns: { patterns: ["dns*.p*.nsone.net"] },
      },
    });
    const result = validateProvidersDir(dir);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e: string) => e.includes("Pattern collision in dns"))).toBe(true);
  });

  it("allows intentionally shared patterns when declared in shared_patterns", () => {
    const dir = createFixtureDir({
      "alpha.json": {
        id: "alpha",
        name: "Alpha",
        dns: { patterns: ["*.shared-ns.example"] },
      },
      "beta.json": {
        id: "beta",
        name: "Beta",
        shared_patterns: ["*.shared-ns.example"],
        dns: { patterns: ["*.shared-ns.example"] },
      },
    });
    const result = validateProvidersDir(dir);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("rejects platform_rules entries without cdn or dns_from and dangling provider references", () => {
    const dir = createFixtureDir({
      "my_platform.json": {
        id: "my_platform",
        name: "My Platform",
        platform_rules: [
          { ips: ["203.0.113.10"] },
          { cdn: "NonexistentCDN", dns_from: "NonexistentDNS" },
        ],
      },
    });
    const result = validateProvidersDir(dir);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e: string) => e.includes('must specify at least "cdn" or "dns_from"'))).toBe(true);
    expect(result.errors.some((e: string) => e.includes('"NonexistentCDN"'))).toBe(true);
    expect(result.errors.some((e: string) => e.includes('"NonexistentDNS"'))).toBe(true);
  });

  it("rejects duplicate top-level JSON keys", () => {
    const dir = createFixtureDir({
      "shopify.json": `{
  "id": "shopify",
  "name": "Shopify",
  "verification_domains": ["allbirds.com"],
  "cdn": { "headers": { "X-ShopId": "*" } },
  "verification_domains": ["shopify.com"]
}`,
    });
    const result = validateProvidersDir(dir);
    expect(result.ok).toBe(false);
    expect(result.errors).toContain(
      'shopify.json: duplicate JSON key "verification_domains" (line 6)',
    );
  });

  it("rejects duplicate nested object JSON keys", () => {
    const dir = createFixtureDir({
      "shopify.json": `{
  "id": "shopify",
  "name": "Shopify",
  "cdn": {
    "headers": {
      "X-ShopId": "*",
      "X-ShopId": "123"
    }
  }
}`,
    });
    const result = validateProvidersDir(dir);
    expect(result.ok).toBe(false);
    expect(result.errors).toContain(
      'shopify.json: duplicate JSON key "cdn.headers.X-ShopId" (line 7)',
    );
  });

  it("rejects duplicate JSON keys inside array element objects", () => {
    const dir = createFixtureDir({
      "edge.json": {
        id: "edge",
        name: "EdgeCDN",
        cdn: { headers: { "X-Edge": "*" } },
      },
      "my_platform.json": `{
  "id": "my_platform",
  "name": "My Platform",
  "platform_rules": [
    {
      "cdn": "EdgeCDN",
      "cdn": "EdgeCDN"
    }
  ]
}`,
    });
    const result = validateProvidersDir(dir);
    expect(result.ok).toBe(false);
    expect(result.errors).toContain(
      'my_platform.json: duplicate JSON key "platform_rules[0].cdn" (line 7)',
    );
  });

  it("rejects escape-equivalent duplicate JSON keys", () => {
    const dir = createFixtureDir({
      "escaped.json": `{
  "id": "escaped",
  "\\u0069d": "escaped",
  "name": "Escaped",
  "dns": { "patterns": ["*.escaped.example"] }
}`,
    });
    const result = validateProvidersDir(dir);
    expect(result.ok).toBe(false);
    expect(result.errors).toContain('escaped.json: duplicate JSON key "id" (line 3)');
  });

  it("reports all duplicate keys in a file and handles CRLF line endings", () => {
    const raw =
      '{\r\n  "id": "multi",\r\n  "id": "multi",\r\n  "cdn": {\r\n    "headers": {\r\n      "X-A": "*",\r\n      "X-A": "1"\r\n    }\r\n  }\r\n}';
    expect(findDuplicateJsonKeys(raw)).toEqual([
      { key: "id", path: "id", line: 3 },
      { key: "X-A", path: "cdn.headers.X-A", line: 7 },
    ]);
  });

  it("allows identical keys in sibling array objects, prototype names, and JSON-like strings", () => {
    const dir = createFixtureDir({
      "edge.json": {
        id: "edge",
        name: "EdgeCDN",
        cdn: { headers: { "X-Edge": "*" } },
      },
      "my_platform.json": `{
  "id": "my_platform",
  "name": "My Platform",
  "html_frameworks": {
    "html_patterns": [
      "{\\"id\\": 1, \\"id\\": 2}",
      "ends with escaped backslash \\\\",
      "still valid after \\\\\\"{\\"dup\\": 1, \\"dup\\": 2}"
    ],
    "category": "framework"
  },
  "platform_rules": [
    { "cdn": "EdgeCDN", "ips": ["203.0.113.1"] },
    { "cdn": "EdgeCDN", "ips": ["203.0.113.2"] }
  ]
}`,
    });
    const result = validateProvidersDir(dir);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);

    expect(
      findDuplicateJsonKeys('{"__proto__": 1, "constructor": 2, "toString": 3}'),
    ).toEqual([]);
    expect(findDuplicateJsonKeys('{"__proto__": 1, "__proto__": 2}')).toEqual([
      { key: "__proto__", path: "__proto__", line: 1 },
    ]);
  });

  it("throws SyntaxError on truncated escapes and trailing tokens in findDuplicateJsonKeys", () => {
    expect(() => findDuplicateJsonKeys('{"a": "\\')).toThrow(SyntaxError);
    expect(() => findDuplicateJsonKeys('{"a": 1} trailing')).toThrow(SyntaxError);
  });
});

