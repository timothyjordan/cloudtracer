# TJ-2080 Implementation Plan

1. **Add failing unit tests (`test/platform/browser.test.ts`):**
   - CertSpotter returns a valid certificate (maps `issuer.name` via `parseIssuer`, `dns_names` to deduped `san`, `not_before`/`not_after`, `daysUntilExpiry`, `protocol: "unknown"`).
   - CertSpotter prefers non-revoked, currently valid, covering certificates (including single-label wildcard SANs like `*.google.com`) over revoked or older certificates.
   - CertSpotter falls back to `issuer.friendly_name` when `issuer.name` is missing.
   - When CertSpotter fails (HTTP 429, 500, timeout, or empty result), `getCertificate` automatically falls back to `crt.sh` and returns its certificate.
   - When both CertSpotter and `crt.sh` fail, `getCertificate` returns `undefined`.
2. **Implement CertSpotter primary + `crt.sh` fallback (`src/platform/browser.ts`):**
   - Add `fetchCertSpotter(domain)` calling `https://api.certspotter.com/v1/issuances?domain=<q>&match_wildcards=true&expand=dns_names&expand=issuer` with an 8s timeout (`CERTSPOTTER_TIMEOUT_MS`).
   - Share certificate selection and wildcard-aware hostname matching (`hostCovers`) between CertSpotter and `crt.sh` entries.
   - In `getCertificate(domain)`, attempt CertSpotter first; if it yields no valid `SslInfo`, fall back to `fetchCrtSh(domain)`.
3. **Update extension UI copy and documentation:**
   - `extension/src/popup.ts`: Change `"Certificate Transparency lookup failed (crt.sh)"` to `"Certificate Transparency lookup failed"`.
   - `docs/privacy.md` and `docs/privacy.html`: Update the Certificate Transparency source bullet to list `api.certspotter.com` (SSLMate CertSpotter) and `crt.sh`.
   - `docs/compare.md`, `docs/compare.html`, `docs/scan.md`, `README.md`: Update CT log source mentions where `crt.sh` was listed as the sole source.
4. **Verify:**
   - Run `npm run lint`, `npm run typecheck`, `npm run build`, `npm run build:ext`, and `npm run test:unit`.
   - Run a live smoke test of `browserPlatform.getCertificate("google.com")` and `browserPlatform.getCertificate("cloudflare.com")` to confirm real-world resolution.
   - Commit atomically, push the feature branch, and provide local verification steps for the Chrome extension before opening a PR.
