# TJ-1998: Landing Page Overhaul and Cloudflare Migration (`cloudtracer.dev`)

**Date:** 2026-11-22
**Issues:** TJ-1998 (parent), TJ-1999, TJ-2000, TJ-2001, TJ-835, TJ-836
**Branch:** `timothy/tj-1998-landing-page-overhaul-and-cloudflare`

## Goal

Migrate `cloudtracer.dev` from GitHub Pages to Cloudflare Workers with Static Assets, surface all three product entry points (Chrome extension, agent skill, and CLI) above the fold, ship an interactive public web scanner (`/scan`) and an honest tool comparison page (`/compare`), regenerate the stale terminal demo output, and unlock full `a14y` agent-discovery headers and `Accept: text/markdown` content negotiation.

## Scope and Architecture

### 1. Cloudflare Workers + Static Assets migration (TJ-1999)

- **`wrangler.jsonc`:** Configure `cloudtracer-site` Worker serving `./docs` via `assets` (`binding: "ASSETS"`, `run_worker_first: true`) on custom domain `cloudtracer.dev` (plus `www.cloudtracer.dev`).
- **Worker entrypoint (`worker/index.ts`):**
  - **Content negotiation (`Accept: text/markdown`):** On canonical HTML routes (`/`, `/index.html`, `/privacy`, `/privacy.html`, `/compare`, `/compare.html`, `/scan`, `/scan.html`), when the request's `Accept` header prefers or explicitly requests `text/markdown`, serve the corresponding `.md` asset (`/index.md`, `/privacy.md`, `/compare.md`, `/scan.md`) with `Content-Type: text/markdown; charset=utf-8` and `Vary: Accept`.
  - **Discovery `Link` headers:** Attach RFC 8288 `Link` headers on HTML/Markdown responses:
    - `</.well-known/agent-skills/index.json>; rel="agent-skills"`
    - `</AGENTS.md>; rel="describedby"; type="text/markdown"`
    - `</<page>.md>; rel="alternate"; type="text/markdown"` (on HTML responses)
  - **Security & cache headers:** Add `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, and `Cache-Control: public, max-age=31536000, immutable` for `/fonts/*`.
  - **Clean URLs:** Support `/compare`, `/scan`, and `/privacy` cleanly alongside `.html` and `.md` suffixes.
- **Agent docs cleanup:** Remove the GitHub Pages limitation note from `docs/AGENTS.md` and document `Accept: text/markdown` content negotiation.

### 2. Live public web scanner (`docs/scan.html`, `docs/scan.md`, `/api/scan`, TJ-835)

- **Worker API (`GET /api/scan?domain=<domain>` in `worker/index.ts`):**
  - Reuses the existing Node-free `runScan(domain, browserPlatform)` engine directly inside the Worker (avoiding browser CORS blocks on target HTTP headers and HTML while keeping zero separate backend servers).
  - **SSRF hardening:** Strictly validates input as a public hostname (lowercase, length <= 253, valid labels, rejects IPv4/IPv6 literals, `localhost`, `.local`, `.internal`, `.localhost`, `.arpa`, `.home.arpa`). Rejects non-GET methods (405) and invalid domains (400).
  - Returns JSON `ScanResult` with `Cache-Control: no-store`.
- **Web UI (`docs/scan.html` + `docs/scan.md`):**
  - Matches the `cloudtracer.dev` warm cream + dark terminal island design (`docs/styles.css`).
  - Domain input form with example chips (`cloudtracer.dev`, `stripe.com`, `vercel.com`), deep-link support (`?domain=example.com`), progressive loading state, structured 8-section result cards, raw JSON toggle/copy, and honest inline note explaining where the CLI (live TLS socket + WHOIS) and Chrome extension (100% local in your browser) go further.

### 3. Tool comparison page (`docs/compare.html`, `docs/compare.md`, TJ-836)

- Honest, transparent comparison across **CLI**, **Chrome Extension**, **Agent Skill**, and **Web Scanner**:
  - **Where the CLI wins:** Live `node:tls` socket (real negotiated TLS protocol version and certificate directly from the server), real TLS handshake latency timing, WHOIS fallback when RDAP comes up short, and scriptable `--json`/`--yaml`/`--markdown` piping.
  - **Where they are equal:** DNS (system resolver vs. Cloudflare DoH), Hosting/ASN, CDN/WAF, Email (MX/SPF/DMARC), and Third-Party Services.
  - **Where the Chrome extension wins:** One click on the active tab, nothing to install, visual progressive dashboard, and 100% client-side privacy (no backend in the scan path).
  - **Where the Agent Skill wins:** Lets coding agents run CloudTracer directly during vendor vetting and architecture audits (`npx skills add timothyjordan/cloudtracer`).
  - **Where the Web Scanner wins:** Zero-install quick check from any browser or phone.

### 4. Landing page overhaul and all three entry points (TJ-2000)

- Update `docs/index.html` and `docs/index.md` to surface all three surfaces prominently above the fold:
  - **Chrome extension:** Direct button to `https://chromewebstore.google.com/detail/cloudtracer/klfokgmnbefiicclofmegijlcdahmafk`
  - **Agent skill:** Copyable install block `npx skills add timothyjordan/cloudtracer`
  - **CLI:** Copyable install block `npx cloudtracer example.com`
  - Plus direct links to **Try Online** (`/scan.html`) and **Compare tools** (`/compare.html`) in the header nav and hero.
- Update `docs/llms.txt`, `docs/AGENTS.md`, `docs/sitemap.xml`, and `docs/sitemap.md` with all three surfaces, the Chrome Web Store URL, `/scan.html`, `/scan.md`, `/compare.html`, and `/compare.md`.
- Remove em dashes from updated copy in `docs/index.html`, `docs/index.md`, `docs/AGENTS.md`, `docs/compare.*`, and `docs/scan.*` to match the repo writing style.

### 5. Regenerate terminal demo output (TJ-2001)

- Replace the stale terminal output in `docs/index.html` and `docs/index.md` (which still showed `Provider: Fastly`, July 2026 cert expiry, Porkbun nameservers, and `Google Fonts`) with current accurate `cloudtracer cloudtracer.dev` output reflecting Cloudflare DNS/CDN, accurate hosting/platform labeling, current Let's Encrypt certificate dates, and PostHog analytics (no Google Fonts).

## Verification Strategy

- Unit tests (`vitest`) in `test/worker/index.test.ts`:
  - `Accept: text/markdown` content negotiation on `/`, `/privacy.html`, `/compare`, `/scan` (and normal HTML when `Accept: text/html`).
  - `Link`, `Vary: Accept`, security, and font cache headers.
  - `/api/scan` SSRF validation (rejects `localhost`, `127.0.0.1`, `169.254.169.254`, `foo.internal`, invalid hostnames, non-GET methods) and happy-path JSON response with mocked `runScan`.
- Typecheck `worker/index.ts` via `worker/tsconfig.json`.
- Full repo gates: `npm run providers:validate`, `npm run lint`, `npm run typecheck`, `npm run build`, `npm run build:ext`, `npm run test:unit`.
- Provide standalone HTML preview artifact for the updated landing/compare/scan pages (per remote VM preview rule).
