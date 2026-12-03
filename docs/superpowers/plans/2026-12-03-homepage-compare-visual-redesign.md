# Homepage and Compare Visual Redesign Plan

1. **Shared scanner script (`docs/scanner.js`):** Extract the live scanner client script from `docs/scan.html` into `docs/scanner.js` so both `docs/index.html` and `docs/scan.html` run the exact same `/api/scan` logic, `?domain=` deep-link handling, abort-on-rescan, and Copy JSON behavior without duplication.
2. **Stylesheet overhaul (`docs/styles.css`):**
   - Establish a consistent `1080px` container spine (`--max-w-wide`) with intentional reading measures (`65ch-72ch`) for prose and ledes.
   - Add header button styles for the official Chrome Web Store badge button and official GitHub button, with clean mobile responsiveness.
   - Style the hero live scanner, generous spacing around `.surfaces` and `.hero-ctas`, and the side-by-side Usage + Terminal grid.
   - Add `.compare-shell` layout so `.compare-table` spans `1080px` without horizontal scroll on desktop, and arrange the "Where X wins" comparison sections in a balanced 2-column grid.
   - Fix `.options-table-wrap` padding/border alignment and add browser-surface polish (`::selection`, `caret-color`, `tabular-nums`, focus rings).
3. **Update HTML pages:**
   - `docs/index.html`: Integrate live scanner into hero, widen `.surfaces` to `1080px`, add spacing before `.hero-ctas`, pair Usage + terminal side-by-side, unify header nav with Chrome Web Store and GitHub buttons.
   - `docs/compare.html`: Switch from `.prose` to `.compare-shell`, widen table container to `1080px`, balance lower prose sections, unify header nav.
   - `docs/scan.html`: Load `scanner.js`, unify header nav.
   - `docs/privacy.html`: Unify header nav.
4. **Verify:**
   - Run `.agents/skills/impeccable/scripts/impeccable detect --json --changed`.
   - Visually inspect desktop and mobile renders via `impeccable shot` / headless Chromium.
   - Run `npm run lint`, `npm run typecheck`, `npm run test:unit`.
   - Build a remote VM side-pane preview artifact via `dev-server-preview` so the user can interact with the updated pages directly.
