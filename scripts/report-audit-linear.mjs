#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_LINEAR_ENDPOINT = "https://api.linear.app/graphql";

function compareAscii(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function markerFor(key) {
  return `<!-- cloudtracer-audit:${key} -->`;
}

export function auditTagFor(key) {
  return `cloudtracer-audit:${key}`;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function descriptionMatchesKey(description, key) {
  if (typeof description !== "string" || description.length === 0) return false;
  if (description.includes(markerFor(key))) return true;
  const pattern = new RegExp(
    `(?:^|[\\s\`("'])${escapeRegExp(auditTagFor(key))}(?=$|[\\s\`>"'),;])`,
  );
  return pattern.test(description);
}

function categoryRank(category) {
  if (category === "systemic_layer") return 0;
  if (category === "benchmark") return 1;
  return 2;
}

function severityRank(severity) {
  return severity === "failing" ? 0 : 1;
}

/**
 * Plan deduplicated Linear actions from a weekly audit report and existing open issues.
 */
export function planLinearAuditActions({
  report,
  openIssues = [],
  maxItems = 15,
}) {
  const sorted = [...(report.findings ?? [])].sort((a, b) => {
    const catDiff = categoryRank(a.category) - categoryRank(b.category);
    if (catDiff !== 0) return catDiff;
    const sevDiff = severityRank(a.severity) - severityRank(b.severity);
    if (sevDiff !== 0) return sevDiff;
    return compareAscii(a.key, b.key);
  });

  const actions = [];
  let createdCount = 0;

  for (const finding of sorted) {
    const existing = openIssues.find((issue) =>
      descriptionMatchesKey(issue.description, finding.key),
    );
    if (existing) {
      actions.push({
        type: "skip_existing",
        key: finding.key,
        finding,
        issueId: existing.id,
        identifier: existing.identifier,
      });
      continue;
    }

    if (createdCount >= maxItems) {
      actions.push({
        type: "skip_capped",
        key: finding.key,
        finding,
      });
      continue;
    }

    createdCount++;
    actions.push({
      type: "create_child",
      key: finding.key,
      finding,
    });
  }

  return {
    parent: createdCount > 0,
    actions,
  };
}

export function formatParentIssue({
  report,
  plannedChildren,
  skippedExistingCount = 0,
  cappedCount = 0,
  runUrl = null,
}) {
  const datePart = String(report.generatedAt ?? new Date().toISOString()).slice(0, 10);
  const count = plannedChildren.length;
  const title = `Weekly audit: ${datePart} (${count} ${count === 1 ? "issue" : "issues"} detected)`;

  const lines = [
    `Automated weekly CloudTracer audit on ${report.generatedAt} detected ${count} new ${count === 1 ? "issue" : "issues"} requiring triage.`,
    "",
  ];

  if (runUrl) {
    lines.push(`- **Workflow run:** ${runUrl}`);
  }
  if (report.summary) {
    lines.push(
      `- **Domains scanned:** ${report.summary.domainsScanned}`,
      `- **Benchmarks passing:** ${report.summary.benchmarks?.passing ?? 0}/${report.summary.benchmarks?.total ?? 0}`,
      `- **Providers passing:** ${report.summary.providers?.passing ?? 0}/${report.summary.providers?.total ?? 0}`,
      `- **Systemic layer failures:** ${report.summary.systemicLayerFailures ?? 0}`,
    );
  }
  lines.push(
    `- **Skipped existing open issues:** ${skippedExistingCount}`,
    `- **Capped findings:** ${cappedCount}`,
    "",
    "### New issues filed as children",
    "",
  );

  for (const finding of plannedChildren) {
    lines.push(`- \`${finding.key}\` (**${finding.severity}**): ${finding.summary}`);
  }
  lines.push("");

  return { title, description: lines.join("\n") };
}

export function formatChildIssue({ finding, generatedAt, runUrl = null }) {
  const title = finding.title;
  const lines = [
    markerFor(finding.key),
    "",
    finding.summary,
    "",
    `- **Audit key:** \`${auditTagFor(finding.key)}\``,
    `- **Finding key:** \`${finding.key}\``,
    `- **Category:** \`${finding.category}\``,
    `- **Severity:** **${finding.severity}**`,
    `- **Detected at:** ${generatedAt}`,
  ];

  if (runUrl) {
    lines.push(`- **Workflow run:** ${runUrl}`);
  }

  if (Array.isArray(finding.details) && finding.details.length > 0) {
    lines.push("", "### Details", "");
    for (const detail of finding.details) {
      lines.push(`- ${detail}`);
    }
  }

  if (finding.evidence) {
    lines.push(
      "",
      "### Raw scan evidence",
      "",
      "```json",
      JSON.stringify(finding.evidence, null, 2),
      "```",
    );
  }

  lines.push(
    "",
    "### Triage next steps",
    "",
    "1. Reproduce locally with `npm run build && npm run audit:weekly` (or `node dist/cli.js <domain>`).",
    "2. Determine whether this is a scanner regression, a provider definition update in `providers/*.json`, or a legitimate infrastructure change on a benchmark domain in `audit/benchmarks.json`.",
  );
  if (finding.category === "provider_drift") {
    lines.push(
      "3. Follow [`prompts/provider-review.md`](https://github.com/timothyjordan/cloudtracer/blob/main/prompts/provider-review.md) to cross-check official provider documentation before editing `providers/*.json`.",
    );
  }
  lines.push("");

  return { title, description: lines.join("\n") };
}

/**
 * Minimal zero-dependency Linear GraphQL client using Node 20+ fetch.
 */
export function createLinearClient({
  apiKey,
  fetchFn = globalThis.fetch,
  endpoint = DEFAULT_LINEAR_ENDPOINT,
}) {
  async function graphql(query, variables = {}) {
    const res = await fetchFn(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: apiKey,
      },
      body: JSON.stringify({ query, variables }),
    });

    if (!res.ok) {
      const bodyText = typeof res.text === "function" ? await res.text() : "";
      throw new Error(`Linear API HTTP ${res.status}: ${bodyText || "request failed"}`);
    }

    const payload = await res.json();
    if (Array.isArray(payload.errors) && payload.errors.length > 0) {
      const messages = payload.errors.map((e) => e.message ?? JSON.stringify(e)).join("; ");
      throw new Error(`Linear GraphQL error: ${messages}`);
    }
    return payload.data;
  }

  async function resolveContext({ projectName, stateName, labelName }) {
    const projData = await graphql(
      `query ResolveProject($name: String!) {
        projects(filter: { name: { eqIgnoreCase: $name } }, first: 10) {
          nodes {
            id
            name
            teams { nodes { id key } }
          }
        }
      }`,
      { name: projectName },
    );

    const project = (projData?.projects?.nodes ?? []).find(
      (p) => p.name.toLowerCase() === projectName.toLowerCase(),
    );
    if (!project) {
      throw new Error(`Linear project "${projectName}" not found`);
    }
    const team = project.teams?.nodes?.[0];
    if (!team) {
      throw new Error(`Linear project "${projectName}" has no associated team`);
    }

    const metaData = await graphql(
      `query ResolveWorkflowStatesAndLabels($teamId: String!, $labelName: String!) {
        # workflowStates lookup for team
        team(id: $teamId) {
          states { nodes { id name type } }
        }
        issueLabels(filter: { name: { eqIgnoreCase: $labelName } }, first: 20) {
          nodes { id name team { id } }
        }
      }`,
      { teamId: team.id, labelName },
    );

    const state = (metaData?.team?.states?.nodes ?? []).find(
      (s) => s.name.toLowerCase() === stateName.toLowerCase(),
    );
    if (!state) {
      throw new Error(`Linear workflow state "${stateName}" not found on team ${team.key}`);
    }

    const matchingLabels = (metaData?.issueLabels?.nodes ?? []).filter(
      (l) =>
        l.name.toLowerCase() === labelName.toLowerCase() &&
        (!l.team || l.team.id === team.id),
    );
    const label =
      matchingLabels.find((l) => l.team?.id === team.id) ?? matchingLabels[0];
    if (!label) {
      throw new Error(`Linear label "${labelName}" not found for team ${team.key}`);
    }

    return {
      projectId: project.id,
      teamId: team.id,
      teamKey: team.key,
      stateId: state.id,
      labelId: label.id,
    };
  }

  async function listOpenProjectIssues(projectId) {
    const issues = [];
    let after = null;
    while (true) {
      const data = await graphql(
        `query ListOpenProjectIssues($projectId: String!, $after: String) {
          project(id: $projectId) {
            issues(
              first: 100
              after: $after
              filter: {
                state: { type: { nin: ["completed", "canceled"] } }
                description: { contains: "cloudtracer-audit:" }
              }
            ) {
              pageInfo { hasNextPage endCursor }
              nodes { id identifier title description }
            }
          }
        }`,
        { projectId, after },
      );

      const page = data?.project?.issues;
      const nodes = page?.nodes ?? [];
      issues.push(...nodes);
      if (!page?.pageInfo?.hasNextPage || !page?.pageInfo?.endCursor) {
        break;
      }
      after = page.pageInfo.endCursor;
    }
    return issues;
  }

  async function createIssue(input) {
    const data = await graphql(
      `mutation CreateAuditIssue($input: IssueCreateInput!) {
        issueCreate(input: $input) {
          success
          issue { id identifier url }
        }
      }`,
      { input },
    );
    if (!data?.issueCreate?.success || !data?.issueCreate?.issue) {
      throw new Error("Linear issueCreate mutation did not return a created issue");
    }
    return data.issueCreate.issue;
  }

  async function commentOnIssue(issueId, body) {
    const data = await graphql(
      `mutation CommentAuditIssue($input: CommentCreateInput!) {
        commentCreate(input: $input) {
          success
        }
      }`,
      { input: { issueId, body } },
    );
    return Boolean(data?.commentCreate?.success);
  }

  return {
    graphql,
    resolveContext,
    listOpenProjectIssues,
    createIssue,
    commentOnIssue,
  };
}

export async function executeLinearAuditReport({
  report,
  apiKey = process.env.LINEAR_API_KEY ?? "",
  projectName = "CloudTracer",
  stateName = "Todo",
  labelName = "triage",
  maxItems = 15,
  dryRun = false,
  commentExisting = false,
  runUrl = null,
  fetchFn = globalThis.fetch,
}) {
  const trimmedKey = String(apiKey ?? "").trim();

  if (!dryRun && !trimmedKey) {
    throw new Error(
      "Missing LINEAR_API_KEY environment variable. Set LINEAR_API_KEY or pass --dry-run.",
    );
  }

  let client = null;
  let context = null;
  let openIssues = [];

  if (trimmedKey) {
    client = createLinearClient({ apiKey: trimmedKey, fetchFn });
    context = await client.resolveContext({ projectName, stateName, labelName });
    openIssues = await client.listOpenProjectIssues(context.projectId);
  }

  const plan = planLinearAuditActions({ report, openIssues, maxItems });
  const plannedChildActions = plan.actions.filter((a) => a.type === "create_child");
  const skippedExisting = plan.actions.filter((a) => a.type === "skip_existing");
  const capped = plan.actions.filter((a) => a.type === "skip_capped");

  const plannedParent = plan.parent
    ? formatParentIssue({
        report,
        plannedChildren: plannedChildActions.map((a) => a.finding),
        skippedExistingCount: skippedExisting.length,
        cappedCount: capped.length,
        runUrl,
      })
    : null;

  const plannedChildren = plannedChildActions.map((a) => ({
    key: a.key,
    ...formatChildIssue({
      finding: a.finding,
      generatedAt: report.generatedAt,
      runUrl,
    }),
  }));

  if (dryRun) {
    return {
      dryRun: true,
      plannedParent,
      plannedChildren,
      skippedExisting: skippedExisting.map((a) => ({
        key: a.key,
        identifier: a.identifier,
      })),
      capped: capped.map((a) => a.key),
    };
  }

  let parentIssue = null;
  const createdChildren = [];

  if (plannedParent) {
    parentIssue = await client.createIssue({
      teamId: context.teamId,
      projectId: context.projectId,
      stateId: context.stateId,
      labelIds: [context.labelId],
      title: plannedParent.title,
      description: plannedParent.description,
    });

    for (const child of plannedChildren) {
      try {
        const created = await client.createIssue({
          teamId: context.teamId,
          projectId: context.projectId,
          stateId: context.stateId,
          labelIds: [context.labelId],
          parentId: parentIssue.id,
          title: child.title,
          description: child.description,
        });
        createdChildren.push({ key: child.key, ...created });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(
          `Failed creating child issue for "${child.key}" under parent ${parentIssue.identifier}: ${msg}`,
        );
      }
    }
  }

  if (commentExisting) {
    for (const skipped of skippedExisting) {
      await client.commentOnIssue(
        skipped.issueId,
        `Weekly audit on ${report.generatedAt}: still failing (${skipped.finding.summary}).${runUrl ? ` Run: ${runUrl}` : ""}`,
      );
    }
  }

  return {
    dryRun: false,
    parentIssue,
    createdChildren,
    skippedExisting: skippedExisting.map((a) => ({
      key: a.key,
      identifier: a.identifier,
    })),
    capped: capped.map((a) => a.key),
  };
}

export function parseArgs(argv) {
  const opts = {
    reportPath: null,
    projectName: "CloudTracer",
    stateName: "Todo",
    labelName: "triage",
    maxItems: 15,
    dryRun: false,
    commentExisting: false,
    runUrl: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--report" && argv[i + 1]) {
      opts.reportPath = argv[++i];
    } else if (arg === "--project" && argv[i + 1]) {
      opts.projectName = argv[++i];
    } else if (arg === "--state" && argv[i + 1]) {
      opts.stateName = argv[++i];
    } else if (arg === "--label" && argv[i + 1]) {
      opts.labelName = argv[++i];
    } else if (arg === "--max-items" && argv[i + 1]) {
      const parsed = parseInt(argv[++i], 10);
      opts.maxItems = Number.isNaN(parsed) ? 15 : Math.max(0, parsed);
    } else if (arg === "--dry-run") {
      opts.dryRun = true;
    } else if (arg === "--comment-existing") {
      opts.commentExisting = true;
    } else if (arg === "--run-url" && argv[i + 1]) {
      opts.runUrl = argv[++i];
    }
  }
  return opts;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.reportPath) {
    console.error(
      "Usage: node scripts/report-audit-linear.mjs --report <audit-report.json> [--project CloudTracer] [--state Todo] [--label triage] [--max-items 15] [--dry-run]",
    );
    process.exit(1);
  }

  const report = JSON.parse(readFileSync(opts.reportPath, "utf8"));
  const result = await executeLinearAuditReport({
    report,
    projectName: opts.projectName,
    stateName: opts.stateName,
    labelName: opts.labelName,
    maxItems: opts.maxItems,
    dryRun: opts.dryRun,
    commentExisting: opts.commentExisting,
    runUrl: opts.runUrl,
  });

  if (opts.dryRun) {
    console.log(JSON.stringify(result, null, 2));
  } else if (result.parentIssue) {
    console.log(
      `Created parent issue ${result.parentIssue.identifier} (${result.parentIssue.url}) with ${result.createdChildren.length} child issue(s).`,
    );
    for (const child of result.createdChildren) {
      console.log(`  - ${child.identifier} [${child.key}]: ${child.url}`);
    }
  } else {
    console.log(
      `No new Linear issues created (${result.skippedExisting.length} existing open, ${result.capped.length} capped).`,
    );
  }
}
