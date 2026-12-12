# Releasing CloudTracer

This repo ships two things to two different places: the `cloudtracer` npm
package (CLI plus library) and the Chrome extension. They version
independently. This file covers how each one is released and what the release
workflow automates.

## Quick reference

| Surface | Trigger | Versioned by | Distribution | Manual step |
|---|---|---|---|---|
| `cloudtracer` (CLI + library) | merge the release-please PR | Conventional Commits touching anything outside `extension/` | npm, with provenance via OIDC | none |
| Chrome extension | merge the release-please PR | Conventional Commits touching `extension/` | `.zip` on the `extension-v<version>` GitHub Release, plus automated Chrome Web Store submission | none (auto-publishes after Google review) |

The one action that ships a release is **merging the "chore: release main" PR**
that the [release-please](https://github.com/googleapis/release-please) bot
keeps open on `main`. Nothing publishes until you merge it.

## How versions are decided

[Conventional Commits](https://www.conventionalcommits.org/) drive the bumps.
`fix:` is a patch, `feat:` is a minor, and `chore:` / `docs:` / `ci:` / `test:`
bump nothing. Both packages are pre-1.0, so `bump-minor-pre-major` keeps
breaking changes at a minor rather than jumping to 2.0.

Which package a commit bumps is decided by **the paths it touched**:

- A commit touching `extension/` bumps the extension.
- A commit touching anything else (`src/`, `test/`, `docs/`, the root config)
  bumps `cloudtracer`.
- A commit touching both bumps both.

That path mapping is the whole mechanism behind independent versioning, so a
change to the popup will not force an npm release, and a scanner fix will not
force an extension release.

## A. The npm package

**Trigger:** merge the bot's PR. Do not run `npm publish` by hand.

**What merging does:**

1. release-please re-runs on the merge commit, tags `cloudtracer-v<version>`,
   and publishes a GitHub Release.
2. The `publish-npm` job in `.github/workflows/release.yml` installs, re-runs
   the full gate (lint, typecheck, build, build:ext, test), and runs
   `npm publish --provenance --access public`.

This gate is not redundant. Bot-created release PRs do not run CI (see
[Before merging a release PR](#before-merging-a-release-pr) below), and an npm
publish cannot be taken back, so `publish-npm` runs the full check suite right
before publishing. Do not remove those checks.

**Auth:** npm Trusted Publishing over OIDC. There is no `NPM_TOKEN` secret.

> **One-time human setup, not yet done.** On npmjs.com, open the `cloudtracer`
> package settings and add a Trusted Publisher pointing at
> `timothyjordan/cloudtracer` with workflow file `release.yml`. Until that
> exists, the publish step fails with a 404 that does not obviously mean
> "unauthenticated". Nobody can do this step from CI.

The publish job runs on **Node 24**, not the Node 22 the rest of the repo
targets. Trusted Publishing needs npm 11.5.1 or newer, and npm documents a Node
22.14 floor of its own. Node 24 ships npm 11.19.1, so both are satisfied with
nothing to install.

Do not add an `npm install -g npm@...` step to that job. That is exactly how
the `0.1.1` release failed: Node 20 bundles npm 10, the workaround was an
unpinned `npm@latest`, npm 12 had dropped Node 20, and the step died with
`EBADENGINE` before anything published. Raising the Node version removes the
moving part rather than pinning it.

One tradeoff worth knowing: the pre-publish gate therefore runs on Node 24,
while per-PR CI runs on Node 22 (the `engines` floor). The extension job stays
on Node 22, so the zip is still built on the floor.

## B. The Chrome extension

**Trigger:** merge the bot's PR, same as above. Note that `publish-extension`
and `publish-cws` only run when the release bumps `extension`, which requires at
least one Conventional Commit (`feat:` or `fix:`) touching files under
`extension/`.

**What merging does:**

1. release-please bumps `extension/package.json` and, through `extra-files`,
   `extension/manifest.json` so the manifest version the browser sees always
   matches the tag.
2. It tags `extension-v<version>` and creates a GitHub Release. This one is
   deliberately **not** a draft, because the next step uploads an asset to it.
3. The `publish-extension` job builds, tests, packages
   `cloudtracer-extension-<version>.zip`, uploads that exact zip as the
   `extension-zip` workflow artifact, and attaches it to the GitHub Release.
4. The `publish-cws` job downloads `extension-zip` and submits it directly to
   the Chrome Web Store via Chrome Web Store API v2 using `curl` and `jq` (with
   no third-party marketplace action):
   - Exchanges the OAuth refresh token for a short-lived access token.
   - Uploads the zip via `:upload` and polls `:fetchStatus` if the upload is
     `IN_PROGRESS`.
   - Calls `:publish` with `{"publishType": "DEFAULT_PUBLISH"}`.

**After submission:** no manual upload is required. Because `publish-cws`
submits with `DEFAULT_PUBLISH`, the Chrome Web Store moves the new version to
`PENDING_REVIEW` and publishes it automatically once Google approves the review.
Existing Chrome installations then auto-update from the store.

**Auth and config:** `publish-cws` reads GitHub repository variables
`CWS_PUBLISHER_ID` and `CWS_EXTENSION_ID`, plus repository secrets
`CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`, and `CWS_REFRESH_TOKEN`. If the OAuth
token exchange fails with `invalid_grant`, confirm the Google Cloud OAuth
consent screen is set to **In production** (not Testing, where refresh tokens
expire after 7 days).

To build the same zip locally:

```sh
npm run package:ext
```

That writes `cloudtracer-extension-<version>.zip` at the repo root (gitignored).
It excludes sourcemaps, which matters more than it sounds: `popup.js.map` is
over 1MB, roughly six times the size of the entire rest of the extension.

## Why neither release is a draft

Both packages publish their GitHub Release immediately. Do not set
`"draft": true` on either one in `release-please-config.json`.

A draft GitHub Release does not create its git tag. Without the tag,
release-please cannot find that package's release boundary, so it rescans the
same commits and proposes the identical bump again on every run. The `0.1.1`
release hit exactly this: `cloudtracer` was a draft, got no tag, and the next
run opened a PR re-releasing the same commit as `0.1.2`, with a changelog
comparing against a tag that did not exist. The extension, not a draft, got its
tag and behaved correctly.

Release notes stay editable after publication, so reviewing them is not a
reason to reach for a draft.

## Before merging a release PR

Two release-please quirks make it unsafe to merge a bot release PR blindly.

### Stale release branch

Any commit on `main` that edits a release-managed file (`package.json`,
`package-lock.json`, `CHANGELOG.md`, `.release-please-manifest.json`,
`extension/package.json`, `extension/manifest.json`, or
`extension/CHANGELOG.md`) without changing the release contents (versions or
changelog) can silently strand `release-please--branches--main`. Because
`docs:`, `chore:`, `ci:`, and `test:` commits neither bump versions nor add
changelog entries, release-please succeeds without recreating its branch. If
that commit changed a line near a version field, merging the stale PR can
revert the edit (this nearly happened on 2026-11-07 after PR #23 edited
`extension/manifest.json` in a `docs:` commit).

Before merging a release PR, check whether the release branch parent still
matches `main` and whether any release-managed file changed since it was cut:

```sh
git fetch origin
git rev-parse --short origin/main
git rev-parse --short origin/release-please--branches--main^
```

A hash mismatch is expected after unrelated `docs:`, `chore:`, `ci:`, or
`test:` commits and is harmless on its own. If the hashes differ, check
whether any release-managed file changed between them:

```sh
git diff --name-only origin/release-please--branches--main^..origin/main -- \
  package.json package-lock.json CHANGELOG.md .release-please-manifest.json \
  extension/package.json extension/manifest.json extension/CHANGELOG.md
```

If that command prints any file, recover before merging:

1. Close the open release PR.
2. Delete the `release-please--branches--main` branch on GitHub.
3. Re-run the latest `push` run of the `Release` workflow on `main` from the
   Actions tab (use **Re-run all jobs**, not manual `workflow_dispatch`, which
   skips release-please).

release-please will cut a fresh branch from current `main` and open a clean PR.

### No CI on bot-created release PRs

GitHub marks workflows on bot-created PRs as `action_required`, so CI sits
unrun and the release commit is unverified until it lands on `main`. Because
the `Protect main` ruleset requires the `check` status check, approve and run
the pending CI workflow on the release PR (or merge using Repository Admin
bypass) before merging. `publish-npm` in `.github/workflows/release.yml` also
re-runs the full gate (lint, typecheck, build, `build:ext`, and unit tests)
before calling `npm publish`. Keep that safety net in place.

## Escape hatch: republish one package

If a publish fails for an infrastructure reason (npm outage, a missing Trusted
Publisher, or a Chrome Web Store API/credential error) after release-please has
already tagged, do not force another release commit. Run the `Release` workflow
manually from the Actions tab and pass the package path: `.` for the CLI
(`publish-npm`), or `extension` for the extension (`publish-extension` followed
by `publish-cws`). That skips release-please and runs only that surface's
publish jobs.

Use this to recover from a broken run, never for a routine release.

## First release from a standing start

The repo is currently at `cloudtracer@0.1.0` on npm and extension `0.1.0`, with
both recorded in `.release-please-manifest.json`. release-please will not open
a PR until at least one `feat:` or `fix:` commit lands on `main` after this
setup. The first such commit produces the first bot PR.
