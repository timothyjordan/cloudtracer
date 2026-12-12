import { describe, it, expect } from "vitest";
import {
  matchDnsProvider,
  matchCdnByHeaders,
  matchCdnByCname,
  matchHostingByAsn,
  matchEmailProvider,
  matchThirdPartyScripts,
  matchHtmlFrameworks,
} from "../../src/providers/match.js";

describe("matchDnsProvider", () => {
  it("should detect Cloudflare DNS", () => {
    const result = matchDnsProvider(["art.ns.cloudflare.com", "beth.ns.cloudflare.com"]);
    expect(result).toBeDefined();
    expect(result!.name).toBe("Cloudflare");
    expect(result!.confidence).toBe("high");
  });

  it("should detect Route 53", () => {
    const result = matchDnsProvider(["ns-1234.awsdns-01.org"]);
    expect(result).toBeDefined();
    expect(result!.name).toBe("Amazon Route 53");
  });

  it("should detect Google Cloud DNS", () => {
    const result = matchDnsProvider(["ns-cloud-a1.googledomains.com"]);
    expect(result).toBeDefined();
    expect(result!.name).toBe("Google Cloud DNS");
  });

  it("should detect NS1 by default for nsone.net nameservers", () => {
    const result = matchDnsProvider(["dns1.p01.nsone.net", "dns2.p01.nsone.net"]);
    expect(result).toBeDefined();
    expect(result!.name).toBe("NS1");
  });

  it("should preserve Route 53 precedence over NS1 for dual-provider DNS", () => {
    const result = matchDnsProvider(["dns1.p01.nsone.net", "ns-1234.awsdns-01.org"]);
    expect(result).toBeDefined();
    expect(result!.name).toBe("Amazon Route 53");
  });

  it("should detect BunnyCDN, Hetzner, and OVH DNS nameservers", () => {
    expect(matchDnsProvider(["kiki.bunny.net", "coco.bunny.net"])?.name).toBe("BunnyCDN");
    expect(matchDnsProvider(["helium.ns.hetzner.de"])?.name).toBe("Hetzner");
    expect(matchDnsProvider(["ns1.your-server.de"])?.name).toBe("Hetzner");
    expect(matchDnsProvider(["ns1.first-ns.de"])?.name).toBe("Hetzner");
    expect(matchDnsProvider(["dns200.anycast.me"])?.name).toBe("OVH");
    expect(matchDnsProvider(["dns10.ovh.ca"])?.name).toBe("OVH");
  });

  it("should detect Porkbun DNS nameservers", () => {
    expect(
      matchDnsProvider(["curitiba.ns.porkbun.com", "fortaleza.ns.porkbun.com"])?.name,
    ).toBe("Porkbun");
  });

  it("should detect Vercel DNS nameservers including legacy zeit-world domains", () => {
    expect(matchDnsProvider(["ns1.vercel-dns.com", "ns2.vercel-dns.com"])?.name).toBe("Vercel");
    expect(matchDnsProvider(["e.zeit-world.com"])?.name).toBe("Vercel");
    expect(matchDnsProvider(["f.zeit-world.net"])?.name).toBe("Vercel");
    expect(matchDnsProvider(["b.zeit-world.org"])?.name).toBe("Vercel");
    expect(matchDnsProvider(["a.zeit-world.co.uk"])?.name).toBe("Vercel");
    expect(matchDnsProvider(["a.zeit.world"])?.name).toBe("Vercel");
    expect(matchDnsProvider(["ns1.vercel-dns-2.com"])?.name).toBe("Vercel");
  });

  it("should return undefined for unknown nameservers", () => {
    const result = matchDnsProvider(["ns1.unknownprovider.xyz"]);
    expect(result).toBeUndefined();
  });
});

describe("matchCdnByHeaders", () => {
  it("should detect Cloudflare by CF-Ray header", () => {
    const result = matchCdnByHeaders({ "cf-ray": "abc123", "server": "cloudflare" });
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Cloudflare");
    expect(result[0].evidence.length).toBeGreaterThan(0);
  });

  it("should detect CloudFront by X-Amz-Cf-Id", () => {
    const result = matchCdnByHeaders({ "x-amz-cf-id": "abc123" });
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Amazon CloudFront");
  });

  it("should detect Vercel", () => {
    const result = matchCdnByHeaders({ "server": "Vercel", "x-vercel-id": "iad1::abc" });
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Vercel");
  });

  it("should detect multiple CDNs", () => {
    const result = matchCdnByHeaders({
      "cf-ray": "abc",
      "server": "cloudflare",
      "x-amz-cf-id": "def",
    });
    expect(result.length).toBeGreaterThanOrEqual(2);
  });

  it("should detect GitHub Pages by headers", () => {
    const result = matchCdnByHeaders({
      server: "GitHub.com",
      "x-github-request-id": "ABCD:1234",
      "x-github-edge-region": "iad",
    });
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("GitHub Pages");
    expect(result[0].evidence).toHaveLength(3);
  });

  it("should detect Render by edge headers", () => {
    const result = matchCdnByHeaders({
      "x-render-origin-server": "Render",
      "rndr-id": "8e57a50d-f74b-40fa",
    });
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Render");
    expect(result[0].evidence).toHaveLength(2);
  });

  it("should detect Railway by edge headers", () => {
    const result = matchCdnByHeaders({
      server: "railway-hikari",
      "x-railway-edge": "ord1",
      "x-railway-request-id": "BEsXFHB0QDe4WEbMyCLmYg",
    });
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Railway");
    expect(result[0].evidence).toHaveLength(3);
  });

  it("should detect Fly.io by edge headers", () => {
    const result = matchCdnByHeaders({
      server: "Fly/9bb2ac9a88 (2026-11-23)",
      "fly-request-id": "01M91MRGSJX2NEABD17GS3EFNQ-ord",
      via: "1.1 fly.io",
    });
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Fly.io");
    expect(result[0].evidence).toHaveLength(3);
  });

  it("should detect Squarespace and Deno Deploy by edge headers", () => {
    const sq = matchCdnByHeaders({
      server: "Squarespace",
      "x-contextid": "abc123",
    });
    expect(sq).toHaveLength(1);
    expect(sq[0].name).toBe("Squarespace");
    expect(sq[0].evidence).toHaveLength(2);

    const deno = matchCdnByHeaders({
      server: "deployd",
      "x-deno-trace-id": "deadbeef",
      via: "HTTP/2 ord.vultr.prod.deno-cluster.net",
    });
    expect(deno).toHaveLength(1);
    expect(deno[0].name).toBe("Deno Deploy");
    expect(deno[0].evidence).toHaveLength(3);

    const denoLegacy = matchCdnByHeaders({ server: "deploy/us-east4" });
    expect(denoLegacy).toHaveLength(1);
    expect(denoLegacy[0].name).toBe("Deno Deploy");
  });

  it("should detect Shopify by edge headers", () => {
    const result = matchCdnByHeaders({
      "powered-by": "Shopify",
      "x-shopid": "123",
    });
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Shopify");
    expect(result[0].evidence).toHaveLength(2);
  });

  it("should detect Shopify by x-shopify-stage header", () => {
    const result = matchCdnByHeaders({ "x-shopify-stage": "production" });
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Shopify");
    expect(result[0].evidence).toEqual(["Header: x-shopify-stage: production"]);
  });

  it("should return empty for no matches", () => {
    const result = matchCdnByHeaders({ "content-type": "text/html" });
    expect(result).toHaveLength(0);
  });
});

describe("matchCdnByCname", () => {
  it("should detect CloudFront by CNAME", () => {
    const result = matchCdnByCname(["d1234.cloudfront.net"]);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Amazon CloudFront");
  });

  it("should detect Netlify by CNAME", () => {
    const result = matchCdnByCname(["mysite.netlify.app"]);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Netlify");
  });

  it("should detect GitHub Pages by CNAME", () => {
    const result = matchCdnByCname(["timothyjordan.github.io"]);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("GitHub Pages");
  });

  it("should detect Render, Railway, and Fly.io by CNAME", () => {
    expect(matchCdnByCname(["my-app.onrender.com"])[0]?.name).toBe("Render");
    expect(matchCdnByCname(["web-prod.up.railway.app"])[0]?.name).toBe("Railway");
    expect(matchCdnByCname(["my-app.fly.dev"])[0]?.name).toBe("Fly.io");
  });

  it("should detect Squarespace, Cloudflare Pages, and Deno Deploy by CNAME", () => {
    expect(matchCdnByCname(["ext-cust.squarespace.com"])[0]?.name).toBe("Squarespace");
    expect(matchCdnByCname(["ext-sq.squarespace.com"])[0]?.name).toBe("Squarespace");
    expect(matchCdnByCname(["my-site.pages.dev"])[0]?.name).toBe("Cloudflare Pages");
    expect(matchCdnByCname(["my-app.deno.dev"])[0]?.name).toBe("Deno Deploy");
  });

  it("should detect Shopify by shops.myshopify.com and wildcard storefront CNAMEs", () => {
    const canonical = matchCdnByCname(["shops.myshopify.com"]);
    expect(canonical).toHaveLength(1);
    expect(canonical[0].name).toBe("Shopify");
    expect(canonical[0].evidence).toEqual(["CNAME: shops.myshopify.com"]);

    const storefront = matchCdnByCname(["my-store.myshopify.com"]);
    expect(storefront).toHaveLength(1);
    expect(storefront[0].name).toBe("Shopify");
    expect(storefront[0].evidence).toEqual(["CNAME: my-store.myshopify.com"]);

    expect(matchCdnByCname(["myshopify.com"])).toHaveLength(0);
    expect(matchCdnByCname(["evilmyshopify.com"])).toHaveLength(0);
  });

  it("should emit a single CNAME evidence entry when multiple patterns match for a provider", () => {
    const result = matchCdnByCname(["cname.vercel-dns.com"]);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Vercel");
    expect(result[0].evidence).toEqual(["CNAME: cname.vercel-dns.com"]);
  });

  it("should detect Vercel and BunnyCDN by documented CNAME targets", () => {
    expect(matchCdnByCname(["cname.vercel-dns-0.com"])[0]?.name).toBe("Vercel");
    expect(matchCdnByCname(["d1d4fc829fe7bc7c.vercel-dns-017.com"])[0]?.name).toBe("Vercel");
    expect(matchCdnByCname(["my-app.vercel.app"])[0]?.name).toBe("Vercel");
    expect(matchCdnByCname(["mc-abc123.bunny.run"])[0]?.name).toBe("BunnyCDN");
  });
});

describe("matchHostingByAsn", () => {
  it("should detect AWS by ASN", () => {
    const result = matchHostingByAsn(16509);
    expect(result).toBeDefined();
    expect(result!.name).toBe("Amazon Web Services");
  });

  it("should detect Google Cloud by ASN", () => {
    const result = matchHostingByAsn(15169);
    expect(result).toBeDefined();
    expect(result!.name).toBe("Google Cloud Platform");
  });

  it("should detect Cloudflare by ASN", () => {
    const result = matchHostingByAsn(13335);
    expect(result).toBeDefined();
    expect(result!.name).toBe("Cloudflare");
  });

  it("should detect Render, Railway, Squarespace, and Deno Deploy by ASN", () => {
    expect(matchHostingByAsn(397273)?.name).toBe("Render");
    expect(matchHostingByAsn(400940)?.name).toBe("Railway");
    expect(matchHostingByAsn(53831)?.name).toBe("Squarespace");
    expect(matchHostingByAsn(15329)?.name).toBe("Deno Deploy");
  });

  it("should detect BunnyCDN, Hetzner, and OVH by expanded ASNs", () => {
    expect(matchHostingByAsn(200325)?.name).toBe("BunnyCDN");
    expect(matchHostingByAsn(213230)?.name).toBe("Hetzner");
    expect(matchHostingByAsn(212317)?.name).toBe("Hetzner");
    expect(matchHostingByAsn(215859)?.name).toBe("Hetzner");
    expect(matchHostingByAsn(35540)?.name).toBe("OVH");
  });

  it("should detect Vercel by ARIN ASN 922 and not Cloudflare Spectrum ASN 209242", () => {
    expect(matchHostingByAsn(922)?.name).toBe("Vercel");
    expect(matchHostingByAsn(209242)).toBeUndefined();
  });

  it("should return undefined for unknown ASN", () => {
    const result = matchHostingByAsn(99999);
    expect(result).toBeUndefined();
  });
});

describe("matchEmailProvider", () => {
  it("should detect Google Workspace", () => {
    const result = matchEmailProvider(["aspmx.l.google.com"]);
    expect(result).toBeDefined();
    expect(result!.name).toBe("Google Workspace");
  });

  it("should detect Microsoft 365", () => {
    const result = matchEmailProvider(["mycompany-com.mail.protection.outlook.com"]);
    expect(result).toBeDefined();
    expect(result!.name).toBe("Microsoft 365");
  });

  it("should preserve Google Workspace precedence over Barracuda for mixed MX records", () => {
    const result = matchEmailProvider([
      "d1234.a.ess.barracudanetworks.com",
      "aspmx.l.google.com",
    ]);
    expect(result).toBeDefined();
    expect(result!.name).toBe("Google Workspace");
  });

  it("should detect Migadu", () => {
    expect(matchEmailProvider(["aspmx1.migadu.com", "aspmx2.migadu.com"])?.name).toBe("Migadu");
    expect(matchEmailProvider(["mx.migadu.com"])?.name).toBe("Migadu");
  });

  it("should return undefined for unknown MX", () => {
    const result = matchEmailProvider(["mail.custom-server.xyz"]);
    expect(result).toBeUndefined();
  });
});

describe("matchThirdPartyScripts", () => {
  it("should detect Google Analytics", () => {
    const result = matchThirdPartyScripts([
      "https://www.googletagmanager.com/gtag/js?id=G-ABC123",
    ]);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Google Analytics");
    expect(result[0].category).toBe("analytics");
  });

  it("should detect multiple third-party services", () => {
    const result = matchThirdPartyScripts([
      "https://www.googletagmanager.com/gtag/js",
      "https://js.stripe.com/v3/",
      "https://widget.intercom.io/widget/abc",
    ]);
    expect(result).toHaveLength(3);
    const names = result.map((r) => r.name);
    expect(names).toContain("Google Analytics");
    expect(names).toContain("Stripe");
    expect(names).toContain("Intercom");
  });

  it("should not duplicate matches", () => {
    const result = matchThirdPartyScripts([
      "https://www.googletagmanager.com/gtag/js",
      "https://www.google-analytics.com/analytics.js",
    ]);
    const gaMatches = result.filter((r) => r.name === "Google Analytics");
    expect(gaMatches).toHaveLength(1);
  });

  it("should detect Heap only once for cdn.heapanalytics.com", () => {
    const result = matchThirdPartyScripts(["https://cdn.heapanalytics.com/js/heap-123.js"]);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Heap");
    expect(result[0].category).toBe("analytics");
  });

  it("should return empty for no matches", () => {
    const result = matchThirdPartyScripts(["https://mysite.com/app.js"]);
    expect(result).toHaveLength(0);
  });
});

describe("matchHtmlFrameworks", () => {
  it("should detect Next.js from __NEXT_DATA__", () => {
    const html = '<script id="__NEXT_DATA__" type="application/json">{"props":{}}</script>';
    const result = matchHtmlFrameworks(html);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Next.js");
    expect(result[0].category).toBe("framework");
  });

  it("should detect Next.js from /_next/ paths", () => {
    const html = '<script src="/_next/static/chunks/main.js"></script>';
    const result = matchHtmlFrameworks(html);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Next.js");
  });

  it("should detect Nuxt from __NUXT__", () => {
    const html = '<script>window.__NUXT__={data:{}}</script>';
    const result = matchHtmlFrameworks(html);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Nuxt");
  });

  it("should detect Gatsby from ___gatsby", () => {
    const html = '<div id="___gatsby"><div id="gatsby-focus-wrapper">content</div></div>';
    const result = matchHtmlFrameworks(html);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Gatsby");
  });

  it("should detect Astro from astro-island", () => {
    const html = '<astro-island uid="abc" component-export="Counter"></astro-island>';
    const result = matchHtmlFrameworks(html);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Astro");
  });

  it("should detect TanStack Query", () => {
    const html = '<script>import { QueryClient } from "@tanstack/react-query"</script>';
    const result = matchHtmlFrameworks(html);
    const tq = result.find((r) => r.name === "TanStack Query");
    expect(tq).toBeDefined();
  });

  it("should detect Angular from ng-version", () => {
    const html = '<app-root ng-version="17.0.0"></app-root>';
    const result = matchHtmlFrameworks(html);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Angular");
  });

  it("should detect Vue from data-v- attributes", () => {
    const html = '<div data-v-1234abcd class="app">content</div>';
    const result = matchHtmlFrameworks(html);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Vue.js");
  });

  it("should detect Hugo from meta generator", () => {
    const html = '<meta name="generator" content="Hugo 0.120.0">';
    const result = matchHtmlFrameworks(html);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Hugo");
  });

  it("should detect multiple frameworks", () => {
    const html = `
      <script id="__NEXT_DATA__">{"props":{}}</script>
      <script src="/_next/static/chunks/main.js"></script>
      <div data-emotion="css abc123">styled</div>
    `;
    const result = matchHtmlFrameworks(html);
    const names = result.map((r) => r.name);
    expect(names).toContain("Next.js");
    expect(names).toContain("Emotion");
  });

  it("should return empty for plain HTML", () => {
    const html = "<html><body><p>Hello world</p></body></html>";
    const result = matchHtmlFrameworks(html);
    expect(result).toHaveLength(0);
  });
});
