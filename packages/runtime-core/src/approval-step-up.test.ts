// Copyright 2026 XAGI Labs Private Limited
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * `approvalStepUp`: a yes counts only when made with a fresh re-authentication
 * (`reauth`), or only while its session is young enough (`maxAuthAgeMs`),
 * checked at the press and again at the action. `gate: "shadow"` records what
 * it would refuse and blocks nothing until `shadowUntil`. None of it can turn
 * a refusal into a run.
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  TaskRequestSchema,
  WorkflowDefinitionSchema,
  type ApprovalAuth,
  type TaskRequest,
  type TaskRequestInput,
} from "@melra/protocol";
import { createDefaultPolicy, type LocalPolicy } from "@melra/policy-core";
import { sha256 } from "@melra/receipt-schema";
import { SqliteStore } from "@melra/storage-sqlite";
import { Verifier } from "@melra/verifier-core";
import { PayloadCipher } from "./payload-cipher.js";
import { TaskController } from "./task-controller.js";
import { WorkflowController } from "./workflow-controller.js";

let root: string;
let verifier: Verifier;
const stores: SqliteStore[] = [];
const cipher = new PayloadCipher(Buffer.alloc(32, 9));
const T0 = Date.parse("2027-01-01T00:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "melra-step-up-"));
  verifier = await Verifier.create(root, {});
  return async () => {
    await rm(root, { recursive: true, force: true });
  };
});

afterEach(() => {
  vi.useRealTimers();
  for (const store of stores.splice(0)) store.close();
});

function kernel(policy: Partial<LocalPolicy>, store = newStore()) {
  const calls: string[] = [];
  const tasks = new TaskController(
    store,
    { ...createDefaultPolicy(root), maxPendingApprovals: 10_000, ...policy },
    {
      execute: async (operation) => {
        calls.push(operation.kind);
        return { success: true, stored: true };
      },
    },
    verifier,
    cipher,
  );
  return { tasks, store, calls };
}

function newStore(): SqliteStore {
  const store = new SqliteStore(":memory:");
  stores.push(store);
  return store;
}

const put = (key = "ledger"): TaskRequest =>
  TaskRequestSchema.parse({
    goal: `Put ${key}`,
    operation: { kind: "memory", action: "put", key, value: key },
    requiredEvidence: [{ type: "result_equals", path: "stored", value: true }],
  });

const clock = () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
};
const later = (ms: number) => vi.advanceTimersByTime(ms);

const REAUTH = { approvalStepUp: { reauth: true } } as const;
const AGE = { approvalStepUp: { maxAuthAgeMs: 60_000 } } as const;
const SHADOW = { approvalStepUp: { reauth: true, gate: "shadow", shadowUntil: iso(T0 + 86_400_000) } } as const;

async function planned(tasks: TaskController, request = put()) {
  const task = await tasks.plan(request);
  return { task, render: tasks.approvalView(task.id).renderDigest };
}

const refusals = (store: SqliteStore) => store.listRefusals(100).map(({ code, principal }) => ({ code, principal }));

describe("no rule", () => {
  it("decides as before, with or without auth, and writes no step-up row", async () => {
    const { tasks, store } = kernel({ mode: "enforced" });
    const { task, render } = await planned(tasks);
    const decision = await tasks.decide(task.id, render, "console:op", { via: "session", authAt: iso(Date.now()) });
    expect(decision).not.toHaveProperty("auth");
    await expect(tasks.decide(task.id, render, "console:op", { via: "reauth" })).rejects.toThrow("approval_already_decided");
    expect(store.getApprovalDecision(task.approval!.approvalId)).not.toHaveProperty("auth");
    const done = await tasks.execute(task.id);
    expect(done.task.status).toBe("verified_success");
    expect(done.receipt?.policyDecision.approval).not.toHaveProperty("gate");
    expect(done.receipt?.policyDecision.code).toBe("explicit_approval_required");
    expect(done.certificate).not.toHaveProperty("stepUp");
  });
});

describe("verify again (reauth)", () => {
  it("drops a press that is not a step-up: REASK, recorded, nothing inserted", async () => {
    const { tasks, store, calls } = kernel({ mode: "enforced", ...REAUTH });
    const { task, render } = await planned(tasks);
    await expect(tasks.decide(task.id, render, "console:op", { via: "session", authAt: iso(Date.now()) })).rejects.toThrow(
      "approval_verify_again",
    );
    expect(refusals(store)).toEqual([{ code: "approval_verify_again", principal: "console:op" }]);
    expect(store.getApprovalDecision(task.approval!.approvalId)).toBeUndefined();
    expect(tasks.status(task.id).status).toBe("awaiting_approval");
    expect(tasks.approvalDecision(tasks.status(task.id))).toBeUndefined();
    await expect(tasks.execute(task.id)).rejects.toThrow("approval_awaiting_operator");
    expect(calls).toEqual([]);
  });

  it("runs on a step-up press and receipts how it was made", async () => {
    clock();
    const { tasks, store } = kernel({ mode: "enforced", ...REAUTH });
    const { task, render } = await planned(tasks);
    const decision = await tasks.decide(task.id, render, "console:op", { via: "reauth" });
    expect(decision.auth).toMatchObject([{ seq: 0, via: "reauth", authAt: iso(T0), gate: "enforce", approver: "console:op" }]);
    const done = await tasks.execute(task.id);
    expect(done.task.status).toBe("verified_success");
    expect(done.receipt?.policyDecision.approval).toMatchObject({ via: "reauth", authAt: iso(T0), gate: "enforce" });
    expect(done.receipt?.policyDecision.approval).not.toHaveProperty("wouldRefuse");
    expect(done.receipt?.policyDecision.approval).not.toHaveProperty("verifiedBy");
    expect(done.certificate?.stepUp).toEqual({ gate: "enforce" });
    const { digest, ...body } = done.certificate!;
    expect(sha256(body)).toBe(digest);
    expect(store.getTask(task.id)?.approvedBy).toMatchObject({ via: "reauth", authAt: iso(T0) });
  });

  it("refuses the agent's phrase as a step-up, recorded as the agent's (developer)", async () => {
    const { tasks, store, calls } = kernel(REAUTH);
    const { task } = await planned(tasks);
    await expect(
      tasks.execute(task.id, { approvalId: task.approval!.approvalId, phrase: task.approval!.phrase! }, { agent: "client-a" }),
    ).rejects.toThrow("approval_verify_again");
    expect(store.listRefusals(10)).toMatchObject([{ code: "approval_verify_again", client: "client-a" }]);
    expect(calls).toEqual([]);
  });

  it("keeps the in-band refusal first in enforced mode", async () => {
    const { tasks } = kernel({ mode: "enforced", ...REAUTH });
    const { task } = await planned(tasks);
    await expect(tasks.execute(task.id, { approvalId: task.approval!.approvalId, phrase: "x" })).rejects.toThrow(
      "approval_in_band_refused",
    );
  });

  it("holds an older writer's decision with no row, until a step-up re-verifies it", async () => {
    const { tasks, store, calls } = kernel({ mode: "enforced", ...REAUTH });
    const { task, render } = await planned(tasks);
    store.recordApprovalDecision({
      approvalId: task.approval!.approvalId,
      taskId: task.id,
      renderDigest: render,
      channel: "out_of_band",
      approver: "cli:old",
      decidedAt: new Date().toISOString(),
    });
    await expect(tasks.execute(task.id)).rejects.toThrow("approval_verify_again");
    // A wait, not a refusal: nothing is recorded.
    expect(refusals(store)).toEqual([]);
    expect(tasks.approvalDecision(tasks.status(task.id))).toBeUndefined();
    // A planted row (no payload key) counts for nothing.
    store.recordApprovalAuth(task.approval!.approvalId, {
      seq: 0,
      approver: "x",
      via: "reauth",
      authAt: new Date().toISOString(),
      gate: "enforce",
      authDigest: "0".repeat(64),
      recordedAt: new Date().toISOString(),
    });
    await expect(tasks.execute(task.id)).rejects.toThrow("approval_verify_again");
    // The re-verify appends after every stored row, and names who stepped up.
    const reverified = await tasks.decide(task.id, render, "console:other", { via: "reauth" });
    expect(reverified.approver).toBe("cli:old");
    expect(reverified.auth?.map(({ seq, via }) => ({ seq, via }))).toEqual([
      { seq: 0, via: "reauth" },
      { seq: 1, via: "reauth" },
    ]);
    const done = await tasks.execute(task.id);
    expect(done.task.status).toBe("verified_success");
    expect(done.receipt?.policyDecision.approval).toMatchObject({ approver: "cli:old", verifiedBy: "console:other" });
    expect(calls).toEqual(["memory"]);
  });

  it("uses any passing row: a later weaker one does not hide it", async () => {
    const { tasks, store } = kernel({ mode: "enforced", ...REAUTH });
    const { task, render } = await planned(tasks);
    await tasks.decide(task.id, render, "console:op", { via: "reauth" });
    store.recordApprovalAuth(task.approval!.approvalId, {
      seq: 1,
      approver: "x",
      via: "session",
      gate: "enforce",
      authDigest: "0".repeat(64),
      recordedAt: new Date().toISOString(),
    });
    expect((await tasks.execute(task.id)).task.status).toBe("verified_success");
  });

  it("waits on a session yes in a workflow approval node, and runs after a step-up", async () => {
    const store = newStore();
    const { tasks, calls } = kernel({ mode: "enforced", ...REAUTH }, store);
    const flows = new WorkflowController(store, tasks, cipher);
    const step: TaskRequestInput = { ...put(), budget: { maxDurationMs: 120_000, maxRetries: 0, maxSteps: 10 } };
    const run = flows.plan(
      WorkflowDefinitionSchema.parse({
        schemaVersion: "1.0.0",
        id: "33333333-3333-4333-8333-333333333333",
        version: 1,
        name: "Put after a yes",
        nodes: [
          { id: "approve-put", type: "approval", forNodeId: "put" },
          { id: "put", type: "operation", dependsOn: ["approve-put"], request: step },
        ],
      }),
    );
    const first = await flows.advance(run.id);
    const taskId = first.run.nodes["approve-put"]!.approval!.taskId;
    const render = tasks.approvalView(taskId).renderDigest;
    await expect(tasks.decide(taskId, render, "console:op", { via: "session", authAt: new Date().toISOString() })).rejects.toThrow(
      "approval_verify_again",
    );
    expect((await flows.advance(run.id)).run.nodes["approve-put"]?.status).toBe("awaiting_approval");
    await tasks.decide(taskId, render, "console:op", { via: "reauth" });
    await flows.advance(run.id);
    expect(calls).toEqual(["memory"]);
  });
});

describe("freshness at action (maxAuthAgeMs)", () => {
  it("drops a press whose session is too old, or has no age", async () => {
    clock();
    const { tasks } = kernel({ mode: "enforced", ...AGE });
    for (const auth of [
      { via: "session", authAt: iso(T0 - 61_000) },
      { via: "terminal" },
      { via: "pinned" },
      // A time ahead of the kernel's clock, or none it can read, is no age.
      { via: "session", authAt: iso(T0 + 3_600_000) },
      { via: "session", authAt: "yesterday" },
      undefined,
    ] as Array<ApprovalAuth | undefined>) {
      const { task, render } = await planned(tasks);
      await expect(tasks.decide(task.id, render, "console:op", auth), JSON.stringify(auth)).rejects.toThrow(
        "approval_session_stale",
      );
    }
  });

  it("stamps a step-up's time itself, whatever was sent", async () => {
    clock();
    const { tasks } = kernel({ mode: "enforced", ...AGE });
    const { task, render } = await planned(tasks);
    const decision = await tasks.decide(task.id, render, "console:op", { via: "reauth", authAt: iso(T0 - 3_600_000) });
    expect(decision.auth?.[0]?.authAt).toBe(iso(T0));
  });

  it("checks the age again at the action; a re-verify answers it, never lengthening the yes", async () => {
    clock();
    const { tasks, store, calls } = kernel({ mode: "enforced", approvalTtlMs: 120_000, ...AGE });
    const { task, render } = await planned(tasks);
    const other = await planned(tasks, put("other"));
    await tasks.decide(task.id, render, "console:op", { via: "session", authAt: iso(T0) });
    await tasks.decide(other.task.id, other.render, "console:op", { via: "session", authAt: iso(T0) });
    later(61_000);
    await expect(tasks.execute(task.id)).rejects.toThrow("approval_session_stale");
    expect(refusals(store)).toEqual([]);
    // Held, not spent: what a console reads to offer the re-verify.
    expect(tasks.stepUpHeld(tasks.status(task.id))).toBe("approval_session_stale");
    // A second press that is no fresher keeps today's answer.
    await expect(tasks.decide(task.id, render, "console:op", { via: "session", authAt: iso(T0) })).rejects.toThrow(
      "approval_session_stale",
    );
    const reverified = await tasks.decide(task.id, render, "console:op", { via: "session", authAt: iso(T0 + 61_000) });
    expect(reverified.auth?.map(({ seq }) => seq)).toEqual([0, 1]);
    expect(tasks.stepUpHeld(tasks.status(task.id))).toBeUndefined();
    // Rows that pass now: a further press is the old answer.
    await expect(tasks.decide(task.id, render, "console:op", { via: "reauth" })).rejects.toThrow("approval_already_decided");
    expect((await tasks.execute(task.id)).task.status).toBe("verified_success");
    // The other yes, re-verified past its usableUntil, stays expired.
    later(60_000);
    expect(tasks.stepUpHeld(tasks.status(other.task.id))).toBeUndefined();
    await expect(tasks.decide(other.task.id, other.render, "console:op", { via: "reauth" })).rejects.toThrow("approval_expired");
    await expect(tasks.execute(other.task.id)).rejects.toThrow("approval_expired");
    expect(calls).toEqual(["memory"]);
  });

  it("says plan again, not verify again, once the challenge itself has expired", async () => {
    clock();
    const { tasks } = kernel({ mode: "enforced", approvalTtlMs: 120_000, ...AGE });
    const { task, render } = await planned(tasks);
    later(100_000);
    await tasks.decide(task.id, render, "console:op", { via: "session", authAt: iso(T0 + 100_000) });
    later(70_000);
    await expect(tasks.execute(task.id)).rejects.toThrow("approval_expired");
    await expect(tasks.decide(task.id, render, "console:op", { via: "reauth" })).rejects.toThrow("approval_expired");
  });
});

describe("shadow gate", () => {
  it("records what it would refuse and blocks nothing", async () => {
    clock();
    const { tasks, store } = kernel({ mode: "enforced", ...SHADOW });
    const { task, render } = await planned(tasks);
    const decision = await tasks.decide(task.id, render, "console:op", { via: "session", authAt: iso(T0) });
    expect(decision.auth).toMatchObject([{ gate: "shadow", wouldRefuse: "approval_verify_again", via: "session" }]);
    expect(refusals(store)).toEqual([]);
    const done = await tasks.execute(task.id);
    expect(done.task.status).toBe("verified_success");
    expect(done.receipt?.policyDecision.approval).toMatchObject({ gate: "shadow", wouldRefuse: "approval_verify_again" });
    expect(done.certificate?.stepUp).toEqual({ gate: "shadow", wouldRefuse: "approval_verify_again" });
  });

  it("runs the agent's phrase in shadow, with what it would refuse (developer)", async () => {
    const { tasks } = kernel({ ...SHADOW, approvalStepUp: { ...SHADOW.approvalStepUp, shadowUntil: iso(Date.now() + 86_400_000) } });
    const { task } = await planned(tasks);
    const done = await tasks.execute(task.id, { approvalId: task.approval!.approvalId, phrase: task.approval!.phrase! });
    expect(done.task.status).toBe("verified_success");
    expect(done.receipt?.policyDecision.approval).toMatchObject({ via: "phrase", gate: "shadow", wouldRefuse: "approval_verify_again" });
  });

  it("enforces past shadowUntil, at the press and at the action", async () => {
    clock();
    const { tasks, store } = kernel({ mode: "enforced", ...SHADOW, approvalTtlMs: 3 * 86_400_000 });
    const { task, render } = await planned(tasks);
    const early = await planned(tasks, put("early"));
    await tasks.decide(early.task.id, early.render, "console:op", { via: "session", authAt: iso(T0) });
    later(86_400_000);
    await expect(tasks.decide(task.id, render, "console:op", { via: "session", authAt: iso(Date.now()) })).rejects.toThrow(
      "approval_verify_again",
    );
    expect(store.getApprovalDecision(task.approval!.approvalId)).toBeUndefined();
    // A yes made in shadow that would fail is held, not run, once it ends.
    await expect(tasks.execute(early.task.id)).rejects.toThrow("approval_verify_again");
  });

  it("is promoted by an edit, which leaves shadow decisions unusable", async () => {
    const store = newStore();
    const shadowUntil = iso(Date.now() + 86_400_000);
    const shadow = kernel(
      { mode: "enforced", digest: `sha256:${"1".repeat(64)}`, approvalStepUp: { reauth: true, gate: "shadow", shadowUntil } },
      store,
    ).tasks;
    const { task, render } = await planned(shadow);
    await shadow.decide(task.id, render, "console:op", { via: "session", authAt: new Date().toISOString() });
    const enforced = kernel({ mode: "enforced", digest: `sha256:${"2".repeat(64)}`, ...REAUTH }, store).tasks;
    await expect(enforced.execute(task.id)).rejects.toThrow("approval_policy_changed");
  });
});

describe("down-only", () => {
  type Via = "reauth" | "session" | "terminal" | "pinned" | "phrase" | "none";
  type Fresh = "fresh" | "stale" | "absent";
  const RULES: Array<LocalPolicy["approvalStepUp"]> = [
    undefined,
    { reauth: true },
    { maxAuthAgeMs: 60_000 },
    { reauth: true, maxAuthAgeMs: 60_000 },
  ];
  const GATES = ["enforce", "shadow", "shadow-ended"] as const;
  const VIAS: Via[] = ["reauth", "session", "terminal", "pinned", "phrase", "none"];
  const FRESH: Fresh[] = ["fresh", "stale", "absent"];
  type Rule = NonNullable<LocalPolicy["approvalStepUp"]>;
  const withGate = (rule: Rule, gate: (typeof GATES)[number]): Rule =>
    gate === "enforce"
      ? rule
      : { ...rule, gate: "shadow", shadowUntil: iso(gate === "shadow" ? Date.now() + 86_400_000 : Date.now() - 1) };

  /** Plans, presses as `via` says, executes; whether the adapter ran. */
  async function attempt(policy: Partial<LocalPolicy>, request: TaskRequest, via: Via, fresh: Fresh) {
    const { tasks, calls } = kernel(policy, shared);
    const task = await tasks.plan(request);
    const authAt = fresh === "fresh" ? new Date().toISOString() : fresh === "stale" ? iso(Date.now() - 7_200_000) : undefined;
    if (via !== "none" && via !== "phrase" && task.status === "awaiting_approval") {
      const render = tasks.approvalView(task.id).renderDigest;
      await tasks.decide(task.id, render, "op", { via, ...(authAt === undefined ? {} : { authAt }) }).catch(() => undefined);
    }
    const approval =
      via === "phrase" && task.approval !== undefined
        ? { approvalId: task.approval.approvalId, phrase: task.approval.phrase ?? "APPROVE 000000000000" }
        : undefined;
    const done = await tasks.execute(task.id, approval).catch(() => undefined);
    return { ran: calls.length > 0, status: done?.task.status ?? tasks.status(task.id).status };
  }
  let shared: SqliteStore;

  const grid = async (
    base: Partial<LocalPolicy>,
    request: TaskRequest,
    check: (outcome: { ran: boolean; status: string }, baseline: { ran: boolean }, gate: string) => void,
  ) => {
    shared = newStore();
    for (const mode of ["developer", "enforced"] as const) {
      for (const via of VIAS) {
        for (const fresh of FRESH) {
          const baseline = await attempt({ ...base, mode }, request, via, fresh);
          for (const rule of RULES) {
            for (const gate of GATES) {
              const policy: Partial<LocalPolicy> = { ...base, mode, ...(rule === undefined ? {} : { approvalStepUp: withGate(rule, gate) }) };
              check(await attempt(policy, request, via, fresh), baseline, `${mode} ${via} ${fresh} ${JSON.stringify(rule)} ${gate}`);
            }
          }
        }
      }
    }
  };

  it("never lets a policy deny reach the adapter", async () => {
    for (const [base, request] of [
      [{ mutations: "deny" }, put()],
      [{}, TaskRequestSchema.parse({ goal: "g", operation: { kind: "terminal", action: "run", command: "npm", args: ["install"] } })],
      [{}, TaskRequestSchema.parse({ goal: "g", operation: { kind: "terminal", action: "run", command: "curl", args: [] } })],
    ] as Array<[Partial<LocalPolicy>, TaskRequest]>) {
      await grid(base, request, (outcome, _baseline, label) => {
        expect(outcome, label).toEqual({ ran: false, status: "policy_blocked" });
      });
    }
  });

  it("never adds a run, and in shadow neither adds nor removes one", async () => {
    await grid({}, put(), (outcome, baseline, label) => {
      if (outcome.ran) expect(baseline.ran, label).toBe(true);
      if (label.endsWith(" shadow")) expect(outcome.ran, label).toBe(baseline.ran);
    });
  });

  it("asks nothing and records no step-up under unsafe-local", async () => {
    shared = newStore();
    for (const rule of RULES.slice(1) as Rule[]) {
      for (const gate of GATES) {
        for (const via of VIAS) {
          const outcome = await attempt({ unhinged: true, approvalStepUp: withGate(rule, gate) }, put(), via, "fresh");
          expect(outcome.ran).toBe(true);
        }
      }
    }
    expect(shared.database.prepare("SELECT count(*) AS n FROM approval_auth").get()).toEqual({ n: 0 });
    expect(shared.listTasks(1_000).every((task) => task.approval === undefined)).toBe(true);
  });
});
