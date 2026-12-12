# Contributing to CloudTracer

Thanks for helping make CloudTracer more accurate. The fastest way to contribute is to teach CloudTracer a new cloud provider, CDN, DNS host, email provider, or third-party service in a single-file pull request.

By participating in this project, you agree to abide by the [Code of Conduct](CODE_OF_CONDUCT.md). For project roles and decision-making, see [GOVERNANCE.md](GOVERNANCE.md). To report a vulnerability, follow [SECURITY.md](SECURITY.md) rather than opening a public issue.

## Prerequisites

- Node.js 22 or newer (matches `engines.node` in [`package.json`](package.json))
- `npm` (bundled with Node.js)

## Teach CloudTracer a provider (10-minute PR)

Every provider definition lives in its own JSON file under `providers/<slug>.json`, validated against [`providers/schema.json`](providers/schema.json).

### 1. Create or edit `providers/<slug>.json`

Use a lowercase slug matching `^[a-z0-9][a-z0-9_-]*$` for both the filename and `id` field.

Example (`providers/porkbun.json`):

```json
{
  "id": "porkbun",
  "name": "Porkbun",
  "website": "https://porkbun.com",
  "verification_domains": ["porkbun.com"],
  "dns": {
    "patterns": ["*.ns.porkbun.com"]
  }
}
```

### 2. Supported fields

| Field | Required | Purpose |
| --- | --- | --- |
| `id` | Yes | Unique lowercase slug matching `<id>.json` |
| `name` | Yes | Display name shown in CLI and Chrome extension output |
| `website` | No | Official `https://` homepage |
| `verification_domains` | No | Public domains known to use this provider |
| `shared_patterns` | No | Explicit allowlist when a pattern is intentionally shared with another provider |
| `priority` | No | Optional matching precedence (lower matches first; defaults to `100`) |
| `dns` | Layer | `{ "patterns": ["*.ns.example.com"] }` |
| `cdn` | Layer | `{ "headers": { "Server": "Example*" }, "cnames": ["*.cdn.example.net"], "is_cdn_edge": true, "is_platform": false }` |
| `hosting` | Layer | `{ "asns": [12345], "ips": ["203.0.113.10"], "is_cdn_edge": false, "is_platform": false }` |
| `email` | Layer | `{ "mx_patterns": ["*.mail.example.com"] }` |
| `thirdparty` | Layer | `{ "scripts": ["cdn.example.com/sdk.js"], "category": "analytics" }` |
| `html_frameworks` | Layer | `{ "html_patterns": ["__EXAMPLE_DATA__"], "category": "framework" }` |
| `platform_rules` | Layer | Array of cross-reference rules (`cdn`, `ssl_issuer`, `ips`, `dns_from`) |

At least one layer block is required. See [`providers/schema.json`](providers/schema.json) for exact allowed values and categories.

### 3. Rebuild and validate locally

```bash
npm ci
npm run providers:build
npm run providers:validate
npm run lint
npm run typecheck
npm run test:unit
```

`npm run providers:build` compiles `providers/*.json` into `src/providers/generated.ts` so the CLI and Chrome extension bundle all providers with zero runtime file IO. Commit both your `providers/<slug>.json` file and the updated `src/providers/generated.ts`.

`npm run providers:validate` checks schema conformance, filename and `id` consistency, duplicate provider names, `platform_rules` references, and identical pattern collisions across providers.

### 4. Open a pull request

Use the provider PR template (`?template=provider.md`), include a public verification domain (or sanitized DNS/header fixture), and confirm local validation passes. One provider per PR keeps review fast.

## Other contributions

For bug fixes or features outside `providers/`:

1. Check existing issues or [Discussions](https://github.com/timothyjordan/cloudtracer/discussions), or open an issue to align on scope before large changes.
2. Add unit tests covering your change.
3. Run the full verification suite before opening your PR:

```bash
npm run providers:validate
npm run lint
npm run typecheck
npm run build
npm run build:ext
npm run test:unit
```

### Repository surfaces

- `src/` and `test/`: CLI, scanner library, and unit tests
- `extension/`: Chrome extension popup and manifest (`npm run build:ext`, `npm run dev:ext`)
- `worker/`: Cloudflare Worker powering `/api/scan` on `cloudtracer.dev` (checked by `npm run lint` and `npm run typecheck`)
- `docs/`: Static site published to `cloudtracer.dev`
- `skills/cloudtracer/SKILL.md`: Agent skill definition

## Commit messages and releases

CloudTracer uses [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `chore:`, `test:`, `ci:`) to drive automated versioning via `release-please`.

- Commits touching `extension/` bump the Chrome extension version.
- Commits touching other paths bump the `cloudtracer` npm package version.
- `docs:`, `chore:`, `test:`, and `ci:` commits do not trigger a version bump.

Keep your pull request title in Conventional Commit format so squash merges generate clean changelogs. See [RELEASING.md](RELEASING.md) for details.

## Licensing

CloudTracer is licensed under the [Apache License 2.0](LICENSE). No separate Contributor License Agreement (CLA) is required: per Section 5 of the Apache 2.0 license, any contribution intentionally submitted for inclusion in this repository is licensed under the same terms as the project.
