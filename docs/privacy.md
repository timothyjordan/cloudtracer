---
title: CloudTracer Privacy Policy
description: What CloudTracer collects, what it does not collect, and how to turn analytics off.
canonical: https://cloudtracer.dev/privacy.html
doc_version: 0.2.0
last_updated: 2026-12-11
---

# CloudTracer Privacy Policy

Last updated: 11 December 2026

**The sites you scan and the results you get are not tracked in analytics or
stored in a user history.** On the CLI, Chrome extension, and agent skill, scans
run entirely on your own machine. On the public web scanner
(`cloudtracer.dev` homepage and `/scan`), scans run on a CloudTracer Cloudflare
Worker and successful results are cached by domain for up to 5 minutes.

CloudTracer does collect anonymous usage analytics, on by default, and you can
turn it off in one command or one click. What that covers is below.

## How scanning works

### CLI, Chrome extension, and agent skill

Every scan from the CLI, Chrome extension, or agent skill runs on your own
machine. There is no CloudTracer server in the path, no account, and nothing to
log in to. Results are not written to disk, closing the extension popup discards
them, and no history of what you have scanned is kept anywhere.

### Public web scanner (`cloudtracer.dev` and `/scan`)

Scans started from the `cloudtracer.dev` homepage or `/scan` run on a
CloudTracer-operated Cloudflare Worker at `/api/scan`, not on your own machine.
Because your browser sends the target hostname in the `/api/scan?domain=<domain>`
request, the scanned domain reaches that Worker and Cloudflare's edge
infrastructure.

- Successful scan responses are cached by domain in Cloudflare's edge cache for
  up to 5 minutes (300 seconds) so repeated lookups of the same domain do not
  repeat upstream queries. They are not otherwise stored in a database or user
  history.
- To prevent abuse, the Worker enforces a per-IP rate limit using a short-lived
  (60-second) window.

### Public infrastructure sources queried

Whether a scan runs locally (CLI, Chrome extension, agent skill) or on the web
scanner Worker, CloudTracer reads public infrastructure records from the sources
that publish them:

- **Cloudflare DNS over HTTPS** (`cloudflare-dns.com`) for DNS records in the
  extension and web scanner, and as an ASN lookup fallback in the CLI when the
  system resolver does not return a Team Cymru record
- **RIPE Stat** (`stat.ripe.net`, operated by RIPE NCC) as an ASN lookup
  fallback that receives the scanned site's IP address when Team Cymru DNS
  lookups do not return a record
- **RDAP registry services** (`rdap.org` and authoritative TLD registries
  discovered via the **IANA RDAP bootstrap** at `data.iana.org`), with a WHOIS
  fallback in the CLI, for domain registration data
- **Certificate Transparency logs** via SSLMate CertSpotter (`api.certspotter.com`)
  with `crt.sh` as a fallback, in the extension and web scanner, for TLS
  certificate details. The CLI reads the live certificate directly instead.
- **The scanned site itself**, for response headers and page HTML, to identify
  its CDN and any third-party scripts
- **Cloudflare Workers and edge network** (web scanner only), which execute
  `/api/scan` and cache successful results for up to 5 minutes

Those services necessarily see the domain being looked up, in the same way they
would for any DNS query or web request. They do not learn who you are from
CloudTracer, and CloudTracer tells them nothing else. Each operates under its
own privacy policy.

## Analytics

CloudTracer reports anonymous usage so we can tell which parts are worth
improving. It is **on by default** and switchable off per surface.

### What is collected

**The CLI:**

- which command ran, and the flags shape it was run with
- which output format was used
- which of the eight scanners returned data
- how long a scan took, as a coarse bucket (`<1s`, `1-3s`, `3-10s`, `>10s`)
- errors by category only, such as `timeout` or `dns_failure`
- for the skill installer: how many targets were written, updated, or skipped,
  and the skill version

**The Chrome extension:**

- that the popup was opened
- which of the eight cards resolved, and the same coarse duration bucket
- which control you pressed: re-scan, copy, the link to this site, or the
  analytics toggle

**This website:**

- page views, site sections, and referrers (query strings are stripped from
  `cloudtracer.dev` URLs and internal referrers so `?domain=` parameters from
  the web scanner are never sent)
- outbound clicks to GitHub, npm, and the Chrome Web Store, recorded by
  destination category only
- which install command was copied, identified by a label rather than its text
- anonymous web scanner activity: that a scan completed (coarse duration bucket
  and count of resolved scanners), coarse scan error category, and JSON copy
  clicks, never the scanned domain or results

### What is not collected

- the domain you scanned, on any surface
- the URL or title of the tab you are on
- any scan result, or any content from a scanned page
- file paths, your username, or anything about your machine
- error messages, which can contain a hostname. Only the error category is sent.

This is enforced in the code rather than promised in this document. Event
payloads are typed so there is no field a hostname could be passed in, and a
second allowlist check drops any property the event schema does not name before
anything is sent.

### Turning it off

**CLI**, any of these:

```sh
cloudtracer telemetry off     # persists to your config
DO_NOT_TRACK=1                # the cross-tool convention, honoured
CLOUDTRACER_TELEMETRY=0       # per-invocation
```

It is also off automatically in CI, without you doing anything.

`cloudtracer telemetry status` reports the current state.

**Chrome extension:** the "Share anonymous usage" toggle in the popup footer,
or "Turn off" on the notice shown the first time you open it.

**This website:** the site honours your browser's Do Not Track setting and skips
loading Google Analytics when it is set. You can also disable analytics on this
site with the toggle on `https://cloudtracer.dev/privacy.html` (stored in
`localStorage` on this site only), or install Google's
[Google Analytics opt-out browser add-on](https://tools.google.com/dlpage/gaoptout).

### Who processes it

Analytics is processed by [Google Analytics 4](https://policies.google.com/privacy)
([Google Analytics data controls](https://support.google.com/analytics/answer/6004245)).
Google Signals and ad personalization are disabled on the property, event data
retention is set to 14 months, and Google Analytics 4 does not log or store full
IP addresses.

On this website, Google Analytics sets first-party `_ga` cookies to distinguish
visitors and sessions unless your browser sends Do Not Track or you disable
analytics with the toggle on `/privacy.html`.

The CLI and Chrome extension send events directly to Google Analytics 4 via the
Measurement Protocol using a random identifier generated on your device. It is
not derived from your machine, your account, your network, or anything you have
scanned, and deleting your config file or extension storage resets it.

### What we do not do

We do not sell, rent, or share analytics data. There is no advertising, no
cross-site tracking, no profiles, and no attempt to work out who you are.

## Builds you compile yourself

Analytics keys are injected at build time and only present in official
releases. If you clone the repository, build a fork, or run from source, no
analytics are configured and nothing is sent, regardless of settings.

## Contact

Questions or corrections:
[github.com/timothyjordan/cloudtracer/issues](https://github.com/timothyjordan/cloudtracer/issues)

## Sitemap

- [Home](https://cloudtracer.dev/) ([Markdown](https://cloudtracer.dev/index.md))
- [Try Online](https://cloudtracer.dev/scan.html) ([Markdown](https://cloudtracer.dev/scan.md))
- [Compare Tools](https://cloudtracer.dev/compare.html) ([Markdown](https://cloudtracer.dev/compare.md))
- [Privacy Policy](https://cloudtracer.dev/privacy.html) ([Markdown](https://cloudtracer.dev/privacy.md))
- [Agent Guide & Glossary](https://cloudtracer.dev/AGENTS.md)
- [llms.txt](https://cloudtracer.dev/llms.txt)
- [Full Sitemap](https://cloudtracer.dev/sitemap.md)
