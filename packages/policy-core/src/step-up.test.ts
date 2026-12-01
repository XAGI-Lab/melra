// Copyright 2026 XAGI Labs Private Limited
// SPDX-License-Identifier: AGPL-3.0-only

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { reasonCode, TaskRequestSchema, type CapabilityGrant } from "@melra/protocol";
import { createDefaultPolicy, evaluatePolicy, loadPolicy, stepUpFor, type LocalPolicy } from "./index.js";

const root = "/tmp/melra-step-up-test";
const id = "00000000-0000-4000-8000-000000000000";
const write = { kind: "file", action: "write", path: "a.txt", content: "x" };
const evidence = [{ type: "file_exists", path: "a.txt" }];

/** One request and policy per reason evaluatePolicy gives. */
const FIXTURES: Array<[string, Record<string, unknown>, Partial<LocalPolicy>]> = [
  ["read_only_operation", { operation: { kind: "file", action: "read", path: "a.txt" } }, {}],
  ["unhinged_mode_no_guardrails", { operation: write }, { unhinged: true }],
  ["explicit_approval_required", { operation: write, requiredEvidence: evidence }, {}],
  [
    "network_read_unlisted_host",
    { operation: { kind: "http", action: "request", method: "GET", url: "https://example.com/" } },
    { mode: "enforced" },
  ],
  ["read_outside_workspace", { operation: { kind: "terminal", action: "run", command: "cat", args: ["../x"] } }, { mode: "enforced" }],
  ["freeform_constraints_not_enforceable", { operation: write, requiredEvidence: evidence, constraints: ["be nice"] }, {}],
  ["effect_forbidden_by_request", { operation: write, requiredEvidence: evidence, forbiddenEffects: ["mutate"] }, {}],
  [
    "semantic_evidence_not_reconcilable",
    {
      operation: write,
      requiredEvidence: [...evidence, { type: "semantic", question: "Did it work?" }],
      reconciliation: evidence,
    },
    {},
  ],
  [
    "browser_action_requires_url",
    {
      operation: { kind: "browser", action: "click", target: { name: "Pay" } },
      requiredEvidence: [{ type: "result_equals", path: "clicked", value: true }],
    },
    { mode: "enforced" },
  ],
  [
    "trait_denied",
    {
      operation: { kind: "http", action: "request", method: "GET", url: "https://example.com/" },
    },
    { deniedTraits: ["network"] },
  ],
  ["command_not_allowlisted", { operation: { kind: "terminal", action: "run", command: "curl", args: [] } }, {}],
  [
    "destination_domain_not_allowed",
    { operation: { kind: "http", action: "request", method: "GET", url: "https://example.org/" } },
    { allowedDomains: ["example.com"] },
  ],
  ["mutation_requires_evidence", { operation: write }, {}],
  [
    "semantic_only_destructive",
    {
      operation: { kind: "file", action: "delete", path: "a.txt" },
      requiredEvidence: [{ type: "semantic", question: "Gone?" }],
    },
    {},
  ],
  ["mutations_disabled", { operation: write, requiredEvidence: evidence }, { mutations: "deny" }],
  [
    "capability_not_granted",
    { operation: write, requiredEvidence: evidence },
    { capabilities: [{ id: "g", capability: "http.request", effects: ["read"] } as CapabilityGrant] },
  ],
];

describe("reason codes on policy decisions", () => {
  it("sets code to the reason's listed code on every outcome", () => {
    for (const [reason, request, policy] of FIXTURES) {
      const { decision } = evaluatePolicy(
        id,
        TaskRequestSchema.parse({ goal: "g", ...request }),
        { ...createDefaultPolicy(root), ...policy },
      );
      expect(reasonCode(decision.reason), reason).toBe(reason);
      expect(decision.code, reason).toBe(reason);
    }
  });
});

describe("stepUpFor", () => {
  const request = TaskRequestSchema.parse({ goal: "g", operation: write, requiredEvidence: evidence });
  const read = TaskRequestSchema.parse({ goal: "g", operation: { kind: "file", action: "read", path: "a.txt" } });
  const at = Date.parse("2027-01-01T00:00:00Z");
  const policy = (approvalStepUp?: LocalPolicy["approvalStepUp"]): LocalPolicy => ({
    ...createDefaultPolicy(root),
    ...(approvalStepUp === undefined ? {} : { approvalStepUp }),
  });

  it("gives nothing with no rule", () => {
    expect(stepUpFor(policy(), evaluatePolicy(id, request, policy()).decision, at)).toBeUndefined();
  });

  it("gives the rule on every confirm, enforcing by default", () => {
    const rule = policy({ reauth: true, maxAuthAgeMs: 60_000 });
    expect(stepUpFor(rule, evaluatePolicy(id, request, rule).decision, at)).toEqual({
      reauth: true,
      maxAuthAgeMs: 60_000,
      gate: "enforce",
    });
    expect(stepUpFor(policy({ maxAuthAgeMs: 60_000 }), evaluatePolicy(id, request, rule).decision, at)).toEqual({
      reauth: false,
      maxAuthAgeMs: 60_000,
      gate: "enforce",
    });
  });

  it("gives nothing for an allow or a deny", () => {
    const rule = policy({ reauth: true });
    expect(stepUpFor(rule, evaluatePolicy(id, read, rule).decision, at)).toBeUndefined();
    const denied = { ...rule, mutations: "deny" as const };
    expect(stepUpFor(denied, evaluatePolicy(id, request, denied).decision, at)).toBeUndefined();
  });

  it("shadows only before shadowUntil, then enforces", () => {
    const rule = policy({ reauth: true, gate: "shadow", shadowUntil: "2027-01-02T00:00:00Z" });
    const decision = evaluatePolicy(id, request, rule).decision;
    expect(stepUpFor(rule, decision, at)?.gate).toBe("shadow");
    expect(stepUpFor(rule, decision, Date.parse("2027-01-02T00:00:00Z"))?.gate).toBe("enforce");
    expect(stepUpFor(rule, decision, Date.parse("2027-02-01T00:00:00Z"))?.gate).toBe("enforce");
  });
});

describe("approvalStepUp in a loaded policy", () => {
  let directory: string;
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), "melra-step-up-"));
  });
  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
  });
  const load = async (body: unknown) => {
    const path = join(directory, `${Math.random()}.json`);
    await writeFile(path, JSON.stringify(body));
    return await loadPolicy(path, directory);
  };

  it("is absent unless the file sets it", async () => {
    expect((await load({})).approvalStepUp).toBeUndefined();
    expect((await load({ approvalStepUp: { reauth: true } })).approvalStepUp).toEqual({ reauth: true });
  });

  it("refuses a rule that asks for nothing or never ends its shadow", async () => {
    await expect(load({ approvalStepUp: {} })).rejects.toThrow(/approvalStepUp: policy_step_up_empty/);
    await expect(load({ approvalStepUp: { reauth: true, gate: "shadow" } })).rejects.toThrow(
      /policy_step_up_shadow_needs_end/,
    );
    const far = new Date(Date.now() + 200 * 86_400_000).toISOString();
    await expect(load({ approvalStepUp: { reauth: true, gate: "shadow", shadowUntil: far } })).rejects.toThrow(
      /policy_step_up_shadow_too_long/,
    );
  });
});
