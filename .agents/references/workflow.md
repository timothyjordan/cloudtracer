# Repository Workflow Clauses

These repo-specific rules supplement the managed workflow section in `AGENTS.md` and apply across all agent harnesses (including Codex, Cursor, Claude Code, and Antigravity).

## PR sign-off and merging

- **Open PR and pass roborev:** After pushing a branch with green local checks, open the PR (for example via `gh pr create`) with step-by-step local test instructions in the PR description. Wait for `roborev` to finish reviewing, fix any findings, and push updates until `roborev` turns green.
- **Pre-merge user testing gate:** Once `roborev` and CI checks are green, stop, provide the step-by-step local test instructions (starting a local dev environment or preview when applicable) and name any saved notes or memories that apply to the PR, then wait for explicit user approval before merging.
- **Broad approvals do not waive merge sign-off:** Replies such as "continue", "keep going", "merge and proceed", or "start the next one" do not count as sign-off to merge a PR. Treat merging a PR as a gated action that requires its own explicit OK after `roborev` is green and the user has completed testing.
- **Merge branches to `main`:** Once changes are tested and explicitly approved by the user, merge the PR to `main`. Do not leave completed branches unmerged.

## Linear issue tracking

- **At least one issue per commit:** Create Linear issues for all work in project `CloudTracer`, at least one per commit, and assign each issue to the current user.
- **Create plan issues up front:** For an implementation plan, create all of its issues at the start of implementation with status `Todo`. Move each issue to `In Progress` while building it, to `In Review` while waiting for approval, and to `Done` after merge.
- **Exact issue references:** Mention a Linear issue ID in a commit or PR only when that commit or PR directly fixes or addresses it. Leave all other issue IDs out.

## Playwright installation

- **Project-local only:** Install Playwright inside the repository with `npm` (`npm install -D @playwright/test && npx playwright install`). Never install Playwright globally.
