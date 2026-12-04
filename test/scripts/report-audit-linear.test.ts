import { describe, it, expect, vi } from "vitest";
import {
  createLinearClient,
  executeLinearAuditReport,
  formatChildIssue,
  formatParentIssue,
  markerFor,
  parseArgs,
  planLinearAuditActions,
  // @ts-expect-error report-audit-linear.mjs is an ESM Node script without d.ts
} from "../../scripts/report-audit-linear.mjs";

function makeSampleReport(findings: unknown[]) {
  return {
    generatedAt: "2026-12-07T15:00:00Z",
    scope: "all",
    summary: {
      domainsScanned: 30,
      benchmarks: { total: 28, passing: 26, failing: 2 },
      providers: { total: 25, passing: 24, degraded: 1, failing: 0 },
      systemicLayerFailures: findings.filter(
        (f: any) => f.category === "systemic_layer",
      ).length,
      totalFindings: findings.length,
    },
    layerHealth: {
      registration: { expected: 25, passed: 25, failed: 0, failureRate: 0 },
      dns: { expected: 28, passed: 28, failed: 0, failureRate: 0 },
    },
    findings,
  };
}

const sampleFindings = [
  {
    key: "provider:cloudflare",
    category: "provider_drift",
    severity: "degraded",
    title: "[Weekly Audit] Provider drift: Cloudflare (degraded)",
    summary: 'Provider "Cloudflare" reported status "degraded".',
    details: ["Unrecorded ASN on cloudtracer.dev: AS99999 (NEWNET)"],
    evidence: { providerId: "cloudflare", status: "degraded" },
  },
  {
    key: "benchmark:fastly.com",
    category: "benchmark",
    severity: "failing",
    title: "[Weekly Audit] Benchmark failure: fastly.com",
    summary: "fastly.com failed 1 audit expectation.",
    details: ['[cdn] expected CDN "Fastly", got [none]'],
    evidence: { domain: "fastly.com", observed: { cdnProviders: [] } },
  },
  {
    key: "layer:registration",
    category: "systemic_layer",
    severity: "failing",
    title: "[Weekly Audit] Systemic layer failure: registration",
    summary: 'Layer "registration" failed on 20/25 benchmark sites (80%).',
    details: ["example.com: registration returned no data"],
    evidence: { layer: "registration", failedCount: 20, expectedCount: 25 },
  },
];

describe("planLinearAuditActions", () => {
  it("orders findings systemic_layer -> failing -> degraded -> ASCII key", () => {
    const plan = planLinearAuditActions({
      report: makeSampleReport(sampleFindings),
      openIssues: [],
      maxItems: 15,
    });

    expect(plan.parent).toBe(true);
    expect(plan.actions.map((a: { key: string }) => a.key)).toEqual([
      "layer:registration",
      "benchmark:fastly.com",
      "provider:cloudflare",
    ]);
    expect(plan.actions.every((a: { type: string }) => a.type === "create_child")).toBe(
      true,
    );
  });

  it("deduplicates against open Linear issues and skips parent creation when zero new findings remain", () => {
    const openIssues = sampleFindings.map((f, idx) => ({
      id: `issue-${idx}`,
      identifier: `TJ-${3000 + idx}`,
      title: f.title,
      description: `${markerFor(f.key)}\n\nDetails`,
    }));

    const plan = planLinearAuditActions({
      report: makeSampleReport(sampleFindings),
      openIssues,
      maxItems: 15,
    });

    expect(plan.parent).toBe(false);
    expect(plan.actions.every((a: { type: string }) => a.type === "skip_existing")).toBe(
      true,
    );
  });

  it("caps new child issues at maxItems", () => {
    const plan = planLinearAuditActions({
      report: makeSampleReport(sampleFindings),
      openIssues: [],
      maxItems: 2,
    });

    expect(plan.parent).toBe(true);
    expect(plan.actions.map((a: { type: string }) => a.type)).toEqual([
      "create_child",
      "create_child",
      "skip_capped",
    ]);
  });
});

describe("formatParentIssue and formatChildIssue", () => {
  it("formats parent and child issues with markers, evidence, and run URL", () => {
    const report = makeSampleReport(sampleFindings);
    const parent = formatParentIssue({
      report,
      plannedChildren: sampleFindings.slice(0, 2),
      skippedExistingCount: 1,
      cappedCount: 0,
      runUrl: "https://github.com/timothyjordan/cloudtracer/actions/runs/123",
    });

    expect(parent.title).toBe("Weekly audit: 2026-12-07 (2 issues detected)");
    expect(parent.description).toContain(
      "https://github.com/timothyjordan/cloudtracer/actions/runs/123",
    );
    expect(parent.description).toContain("Skipped existing open issues:** 1");

    const child = formatChildIssue({
      finding: sampleFindings[1],
      generatedAt: report.generatedAt,
      runUrl: "https://github.com/timothyjordan/cloudtracer/actions/runs/123",
    });

    expect(child.title).toBe("[Weekly Audit] Benchmark failure: fastly.com");
    expect(child.description).toContain(markerFor("benchmark:fastly.com"));
    expect(child.description).toContain("`cloudtracer-audit:benchmark:fastly.com`");
    expect(child.description).toContain("fastly.com");
    expect(child.description).toContain("```json");
  });

  it("deduplicates when Linear strips HTML comments and avoids prefix collisions", () => {
    const plan = planLinearAuditActions({
      report: makeSampleReport([sampleFindings[1]]),
      openIssues: [
        {
          id: "issue-prefix",
          identifier: "TJ-3010",
          title: "Different domain",
          description: "- **Audit key:** `cloudtracer-audit:benchmark:fastly.com.au`",
        },
      ],
      maxItems: 15,
    });
    expect(plan.actions[0].type).toBe("create_child");

    const planMatched = planLinearAuditActions({
      report: makeSampleReport([sampleFindings[1]]),
      openIssues: [
        {
          id: "issue-stripped",
          identifier: "TJ-3011",
          title: "Fastly failure",
          description: "- **Audit key:** `cloudtracer-audit:benchmark:fastly.com`\n\nNo HTML comment",
        },
      ],
      maxItems: 15,
    });
    expect(planMatched.parent).toBe(false);
    expect(planMatched.actions[0]).toMatchObject({
      type: "skip_existing",
      identifier: "TJ-3011",
    });
  });
});

describe("createLinearClient and executeLinearAuditReport", () => {
  it("throws descriptive error on HTTP 200 with GraphQL errors[] and on HTTP 401", async () => {
    const gqlErrClient = createLinearClient({
      apiKey: "lin_api_test",
      fetchFn: vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ errors: [{ message: "Entity not found" }] }),
      })),
    });

    await expect(gqlErrClient.graphql("query { viewer { id } }")).rejects.toThrow(
      /Entity not found/,
    );

    const httpErrClient = createLinearClient({
      apiKey: "lin_api_test",
      fetchFn: vi.fn(async () => ({
        ok: false,
        status: 401,
        text: async () => "Unauthorized",
      })),
    });

    await expect(httpErrClient.graphql("query { viewer { id } }")).rejects.toThrow(
      /401/,
    );
  });

  it("resolves CloudTracer context, deduplicates, and creates parent + child issues with Todo state and triage label", async () => {
    const createdInputs: unknown[] = [];
    const fetchFn = vi.fn(async (_url: string, init: { body: string }) => {
      const { query, variables } = JSON.parse(init.body);
      if (query.includes("projects(")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              projects: {
                nodes: [
                  {
                    id: "proj-1",
                    name: "CloudTracer",
                    teams: { nodes: [{ id: "team-1", key: "TJ" }] },
                  },
                ],
              },
            },
          }),
        };
      }
      if (query.includes("workflowStates")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              team: {
                states: {
                  nodes: [
                    { id: "state-todo", name: "Todo", type: "unstarted" },
                    { id: "state-done", name: "Done", type: "completed" },
                  ],
                },
              },
              issueLabels: {
                nodes: [
                  { id: "label-other-team", name: "triage", team: { id: "team-other" } },
                  { id: "label-triage", name: "triage", team: null },
                ],
              },
            },
          }),
        };
      }
      if (query.includes("project(id:")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              project: {
                issues: {
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes: [
                    {
                      id: "existing-1",
                      identifier: "TJ-2999",
                      title: "Old drift",
                      description: markerFor("provider:cloudflare"),
                    },
                  ],
                },
              },
            },
          }),
        };
      }
      if (query.includes("issueCreate")) {
        createdInputs.push(variables.input);
        const n = createdInputs.length;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              issueCreate: {
                success: true,
                issue: {
                  id: `new-id-${n}`,
                  identifier: `TJ-${3100 + n}`,
                  url: `https://linear.app/timothyjordan/issue/TJ-${3100 + n}`,
                },
              },
            },
          }),
        };
      }
      throw new Error(`Unexpected query: ${query}`);
    });

    const summary = await executeLinearAuditReport({
      report: makeSampleReport(sampleFindings),
      apiKey: "lin_api_test",
      projectName: "CloudTracer",
      stateName: "Todo",
      labelName: "triage",
      maxItems: 15,
      dryRun: false,
      commentExisting: false,
      runUrl: "https://github.com/timothyjordan/cloudtracer/actions/runs/999",
      fetchFn,
    });

    expect(summary.parentIssue?.identifier).toBe("TJ-3101");
    expect(summary.createdChildren).toHaveLength(2);
    expect(summary.skippedExisting).toHaveLength(1);

    expect(createdInputs[0]).toMatchObject({
      teamId: "team-1",
      projectId: "proj-1",
      stateId: "state-todo",
      labelIds: ["label-triage"],
    });
    expect(createdInputs[1]).toMatchObject({
      teamId: "team-1",
      projectId: "proj-1",
      stateId: "state-todo",
      labelIds: ["label-triage"],
      parentId: "new-id-1",
    });
  });

  it("surfaces the created parent identifier when a child mutation fails mid-run", async () => {
    let createCalls = 0;
    const fetchFn = vi.fn(async (_url: string, init: { body: string }) => {
      const { query } = JSON.parse(init.body);
      if (query.includes("projects(")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              projects: {
                nodes: [
                  {
                    id: "proj-1",
                    name: "CloudTracer",
                    teams: { nodes: [{ id: "team-1", key: "TJ" }] },
                  },
                ],
              },
            },
          }),
        };
      }
      if (query.includes("workflowStates")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              team: { states: { nodes: [{ id: "state-todo", name: "Todo", type: "unstarted" }] } },
              issueLabels: { nodes: [{ id: "label-triage", name: "triage" }] },
            },
          }),
        };
      }
      if (query.includes("project(id:")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              project: { issues: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } },
            },
          }),
        };
      }
      if (query.includes("issueCreate")) {
        createCalls++;
        if (createCalls === 1) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              data: {
                issueCreate: {
                  success: true,
                  issue: { id: "parent-id", identifier: "TJ-4000", url: "https://linear.app/test/TJ-4000" },
                },
              },
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ errors: [{ message: "Rate limit exceeded" }] }),
        };
      }
      throw new Error(`Unexpected query: ${query}`);
    });

    await expect(
      executeLinearAuditReport({
        report: makeSampleReport(sampleFindings),
        apiKey: "lin_api_test",
        dryRun: false,
        fetchFn,
      }),
    ).rejects.toThrow(/TJ-4000.*Rate limit exceeded/);
  });

  it("allows dry-run without LINEAR_API_KEY offline, and rejects live mode without LINEAR_API_KEY before calling fetch", async () => {
    const fetchFn = vi.fn();
    const drySummary = await executeLinearAuditReport({
      report: makeSampleReport(sampleFindings),
      apiKey: "",
      dryRun: true,
      fetchFn,
    });

    expect(drySummary.dryRun).toBe(true);
    expect(drySummary.plannedParent?.title).toContain("3 issues detected");
    expect(drySummary.plannedChildren).toHaveLength(3);
    expect(fetchFn).not.toHaveBeenCalled();

    await expect(
      executeLinearAuditReport({
        report: makeSampleReport(sampleFindings),
        apiKey: "",
        dryRun: false,
        fetchFn,
      }),
    ).rejects.toThrow(/LINEAR_API_KEY/);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("filters open project issues by cloudtracer-audit marker and paginates until hasNextPage is false", async () => {
    const queries: string[] = [];
    let pageCalls = 0;
    const client = createLinearClient({
      apiKey: "lin_api_test",
      fetchFn: vi.fn(async (_url: string, init: { body: string }) => {
        const { query, variables } = JSON.parse(init.body);
        queries.push(query);
        pageCalls++;
        if (pageCalls === 1) {
          expect(variables.after).toBeNull();
          return {
            ok: true,
            status: 200,
            json: async () => ({
              data: {
                project: {
                  issues: {
                    pageInfo: { hasNextPage: true, endCursor: "cursor-1" },
                    nodes: Array.from({ length: 150 }, (_, i) => ({
                      id: `id-${i}`,
                      identifier: `TJ-${i}`,
                      title: `Audit ${i}`,
                      description: markerFor(`benchmark:site-${i}.com`),
                    })),
                  },
                },
              },
            }),
          };
        }
        expect(variables.after).toBe("cursor-1");
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              project: {
                issues: {
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes: Array.from({ length: 150 }, (_, i) => ({
                    id: `id-${150 + i}`,
                    identifier: `TJ-${150 + i}`,
                    title: `Audit ${150 + i}`,
                    description: markerFor(`benchmark:site-${150 + i}.com`),
                  })),
                },
              },
            },
          }),
        };
      }),
    });

    const issues = await client.listOpenProjectIssues("proj-1");
    expect(queries[0]).toContain('description: { contains: "cloudtracer-audit:" }');
    expect(issues).toHaveLength(300);
    expect(issues[299].description).toContain("benchmark:site-299.com");
  });

  it("parses CLI arguments cleanly", () => {
    const opts = parseArgs([
      "--report",
      "audit-report.json",
      "--project",
      "CloudTracer",
      "--state",
      "Todo",
      "--label",
      "triage",
      "--max-items",
      "10",
      "--dry-run",
      "--comment-existing",
      "--run-url",
      "https://example.com/run/1",
    ]);
    expect(opts).toEqual({
      reportPath: "audit-report.json",
      projectName: "CloudTracer",
      stateName: "Todo",
      labelName: "triage",
      maxItems: 10,
      dryRun: true,
      commentExisting: true,
      runUrl: "https://example.com/run/1",
    });
  });
});
