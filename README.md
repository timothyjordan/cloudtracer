# CloudTracer

Scan a website and identify all the cloud providers it uses: domain registration, DNS, CDN, hosting, SSL/TLS, email, and third-party services.

Visit the official website to try it online and learn more at [cloudtracer.dev](https://cloudtracer.dev).

## Quick Start

```bash
npx cloudtracer example.com
```

## Install

Or install globally for repeated use:

```bash
npm install -g cloudtracer
```

## Usage

```bash
cloudtracer example.com
```

### Options

| Flag | Description |
|------|-------------|
| `--json` | Output as JSON |
| `--yaml` | Output as YAML |
| `--markdown` | Output as Markdown with Mermaid diagram |
| `--verbose` | Show debug information |
| `--timeout <ms>` | Per-scanner timeout in milliseconds (default: 10000) |

## Agent skill

CloudTracer ships an [agent skill](https://agentskills.io/specification) so AI coding agents
(Claude Code, Codex, Cursor, OpenCode, and others) know how to run it. Install it with the
open agent skills CLI:

```bash
npx skills add timothyjordan/cloudtracer
```

Pass `-g` to install globally across projects.

### Built-in installer (drift checks and `--project`)

You can also manage the skill directly with CloudTracer's built-in installer when you want
`--check` drift detection, a guided `--project` install, or an install without a separate CLI:

```bash
npx cloudtracer skill            # install (auto-detects your configured agents)
cloudtracer skill update         # pull the latest version
cloudtracer skill uninstall      # remove it
```

The built-in installer is idempotent: it auto-detects your coding agents, shows a checklist,
and only writes what changed. Useful flags:

| Flag | Description |
|------|-------------|
| `--project` | Guided install into the current repo so collaborators share the skill |
| `--check` | Report what would change without writing (exits 1 on drift) |
| `--agent <name>` | Restrict to one agent (repeatable) |
| `--target <dir>` | Write to `<dir>/cloudtracer/SKILL.md`, bypassing auto-detection |
| `-y, --yes` | Skip the checklist and act on all detected agents |

The skill definition lives at [`skills/cloudtracer/SKILL.md`](skills/cloudtracer/SKILL.md) and is
also discoverable from the live site at
`https://cloudtracer.dev/.well-known/agent-skills/cloudtracer/SKILL.md`.

## Chrome extension

CloudTracer also runs as a Chrome extension: click the toolbar icon to scan the
domain of the tab you're on and see its cloud stack in a popup dashboard. The
extension scans entirely client-side using DNS-over-HTTPS, RDAP, and Certificate
Transparency logs. There is no CloudTracer server in the scan path, and the
domain you scan never leaves your browser.

CloudTracer does report anonymous usage analytics, on by default, which never
include the scanned domain or your results. Turn it off with the toggle in the
popup, or `cloudtracer telemetry off` for the CLI. See the
[privacy policy](https://cloudtracer.dev/privacy.html).

Install it from the [Chrome Web Store](https://chromewebstore.google.com/detail/cloudtracer/klfokgmnbefiicclofmegijlcdahmafk)
for automatic updates, or sideload a released build below.

### Install a released build

Each extension release attaches a Chrome Web Store-ready zip to its GitHub
Release. Grab `cloudtracer-extension-<version>.zip` from the
[latest `extension-v*` release](https://github.com/timothyjordan/cloudtracer/releases),
unzip it, and load the folder with **Load unpacked** as below.

### Build and load

```bash
npm install
npm run build:ext    # type-check and bundle the extension into dist-extension/
```

Then load it in Chrome:

1. Open `chrome://extensions`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked** and select the `dist-extension/` folder

Use `npm run dev:ext` for a watch build while developing.

> Note: the SSL/TLS card is derived from Certificate Transparency logs
> (CertSpotter with `crt.sh` fallback), which is best-effort and omits the
> negotiated TLS protocol version. The CLI reads the live certificate directly
> instead.

## Releasing

The CLI and the extension version independently, both driven by release-please
from Conventional Commits. Merging the bot's release PR publishes `cloudtracer`
to npm and attaches a fresh extension zip to a GitHub Release. See
[RELEASING.md](RELEASING.md).

## Contributing and community

Contributions are welcome, especially new or updated provider definitions under `providers/`.

- [Contributing Guide](CONTRIBUTING.md) for adding a provider in 10 minutes or working on the CLI, extension, or web scanner
- [Governance](GOVERNANCE.md) for maintainer roles and how decisions are made
- [Code of Conduct](CODE_OF_CONDUCT.md) for community expectations
- [Security Policy](SECURITY.md) for private vulnerability reporting
- [Support](SUPPORT.md) and [GitHub Discussions](https://github.com/timothyjordan/cloudtracer/discussions) for questions and ideas

## License

[Apache 2.0](LICENSE)

