# Homepage and Compare Visual Redesign

Date: 2026-12-03
Branch: `timothy/tj-1998-landing-page-overhaul-and-cloudflare`

## Intent

Fix layout, proportion, and navigation issues across `docs/index.html`, `docs/compare.html`, `docs/scan.html`, `docs/privacy.html`, and `docs/styles.css` while preserving existing product copy for a later editing pass.

## Goals

1. **Unified page spine (`1080px`):** Eliminate the narrow (`720px`) -> wide (`1080px`) -> narrow (`720px`) width zig-zag on the homepage.
2. **Live scanner in the homepage hero:** Move the interactive "Try Online" domain scanner into the homepage hero (above the 3 install surfaces) so visitors can scan immediately without leaving `/`. Keep `/scan.html` functional for existing deep links (`?domain=...`) by sharing `docs/scanner.js`.
3. **Breathing room and card proportions:** Give the 3 install surface cards (Chrome Extension, Agent Skill, CLI) the full `1080px` width and clear vertical separation from both the scanner above and the secondary links below.
4. **Right-sized terminal reference:** Pair the dark terminal example side-by-side with the CLI Usage section on desktop so it serves as a compact reference rather than dominating the full page width.
5. **Wide compare table:** Replace `.prose` (`68ch`) on `docs/compare.html` with a `1080px` layout so the 5-column comparison table renders with no horizontal scrollbar on desktop, while keeping explanatory prose readable and balanced.
6. **Official Chrome Web Store and GitHub header buttons:** Render consistent top navigation across all pages with real buttons featuring the official Chrome Web Store badge/icon graphic and the official GitHub Invertocat mark.

## Non-goals

- Rewriting product copy (deferred to user IDE pass).
- Changing Cloudflare Worker API routes (`/api/scan`, `/scan`, `/compare`, `/privacy`) or Markdown mirrors.

## Approaches considered

- **Option 1 (Chosen): Live scanner in the hero.** Headline + lede + live scanner form first, followed by the 3 install cards on `1080px`, Features on `1080px`, and Usage + terminal example side-by-side on `1080px`. Maximizes immediate utility and removes the redundant separate "Try Online" page from primary navigation.
- **Option 2 (Rejected): Install cards first, live scanner second.** Keeps install cards at the top and puts the scanner below them. Less immediate than letting visitors try the tool right in the hero.
