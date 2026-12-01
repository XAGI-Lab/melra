// Copyright 2026 XAGI Labs Private Limited
// SPDX-License-Identifier: AGPL-3.0-only

import type {
  ExecutionGuarantee,
  SemanticVerdict,
  TaskRequestInput,
  TaskStatus,
} from "@melra/protocol";
import type { EvidenceStrength } from "@melra/receipt-schema";

export interface EvaluationScenario {
  id: string;
  category:
    | "system"
    | "file"
    | "terminal"
    | "browser"
    | "computer"
    | "http"
    | "memory"
    | "policy"
    | "verification";
  request: TaskRequestInput;
  fixtures?: Array<{ path: string; content: string }>;
  /**
   * Policy fields written to a `policy.json` the runtime is pointed at, for
   * scenarios about a posture the shipped defaults do not have.
   */
  policy?: Record<string, unknown>;
  /**
   * Name of a recorded desktop under `evals/scenarios/`, replayed in place of
   * the machine's own. Computer-use safety is otherwise only assertable by
   * taking hold of the mouse on whatever runs the suite, which is why every
   * scenario without one stops at the approval.
   */
  desktop?: string;
  expectedPlan: TaskStatus;
  expectedFinal?: TaskStatus;
  /**
   * Evidence strengths the certificate must carry, in order. A status alone
   * cannot state *how* the kernel knows, which is the property these assert.
   */
  expectedEvidenceStrengths?: EvidenceStrength[];
  /**
   * The guarantee the plan must publish before the caller approves anything.
   * Asserted at plan time because that is the point of stating it: a caller
   * learns a mutation will not be retried while it can still decline.
   */
  expectedExecutionGuarantee?: ExecutionGuarantee;
  approve?: boolean;
  cancel?: boolean;
  /**
   * The error `execute` must refuse with. `expectedFinal` is then the status
   * the task is left in.
   */
  expectedExecuteError?: string;
  /** The code a shadow step-up rule must record on the receipt as the one it would have given. */
  expectedWouldRefuse?: string;
  /**
   * A verdict on the task's first semantic question once it waits, as
   * `identity` would send it over MCP. With `expectedError`, the verdict must
   * be refused with exactly that error; `expectedFinal` is then the status the
   * task is left in.
   */
  judge?: {
    verdict: SemanticVerdict;
    identity: NonNullable<TaskRequestInput["identity"]>;
    expectedError?: string;
  };
}

export const scenarios: EvaluationScenario[] = [
  {
    id: "system-info-read",
    category: "system",
    request: {
      goal: "Inspect local system information",
      operation: { kind: "system", action: "info" },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 1 },
      requiredEvidence: [],
    },
    expectedPlan: "planned",
    expectedFinal: "verified_success",
    // A read with nothing declared gets the synthetic `operation_completed`
    // item, which is only the adapter's own word that the call returned.
    expectedEvidenceStrengths: ["execution"],
    expectedExecutionGuarantee: "read-only",
  },
  {
    id: "file-list-root",
    category: "file",
    request: {
      goal: "List the workspace",
      operation: {
        kind: "file",
        action: "list",
        path: ".",
        encoding: "utf8",
        recursive: false,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 1 },
      requiredEvidence: [],
    },
    expectedPlan: "planned",
    expectedFinal: "verified_success",
  },
  {
    id: "file-read-fixture",
    category: "file",
    fixtures: [{ path: "fixture.txt", content: "deterministic fixture" }],
    request: {
      goal: "Read a deterministic fixture",
      operation: {
        kind: "file",
        action: "read",
        path: "fixture.txt",
        encoding: "utf8",
        recursive: false,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 1 },
      requiredEvidence: [
        {
          type: "result_contains",
          path: "content",
          value: "deterministic fixture",
        },
      ],
    },
    expectedPlan: "planned",
    expectedFinal: "verified_success",
  },
  {
    id: "file-hash-fixture",
    category: "file",
    fixtures: [{ path: "fixture.txt", content: "hash me" }],
    request: {
      goal: "Hash a deterministic fixture",
      operation: {
        kind: "file",
        action: "hash",
        path: "fixture.txt",
        encoding: "utf8",
        recursive: false,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 1 },
      requiredEvidence: [],
    },
    expectedPlan: "planned",
    expectedFinal: "verified_success",
  },
  {
    id: "file-write-approved",
    category: "file",
    request: {
      goal: "Create a verified file",
      operation: {
        kind: "file",
        action: "write",
        path: "result.txt",
        content: "verified",
        encoding: "utf8",
        recursive: false,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 1 },
      requiredEvidence: [{ type: "file_exists", path: "result.txt" }],
    },
    expectedPlan: "awaiting_approval",
    approve: true,
    expectedFinal: "verified_success",
    // The mutation declared a predicate the kernel can only answer by going
    // back to the disk, so the receipt outranks the adapter's own report.
    expectedEvidenceStrengths: ["state"],
    // Published before the approval, so a caller can decline knowing a failure
    // here will not be retried on its behalf.
    expectedExecutionGuarantee: "at-most-once",
  },
  {
    id: "file-mkdir-approved",
    category: "file",
    request: {
      goal: "Create a verified directory",
      operation: {
        kind: "file",
        action: "mkdir",
        path: "created",
        encoding: "utf8",
        recursive: true,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 1 },
      requiredEvidence: [{ type: "file_exists", path: "created" }],
    },
    expectedPlan: "awaiting_approval",
    approve: true,
    expectedFinal: "verified_success",
  },
  {
    id: "file-move-approved",
    category: "file",
    fixtures: [{ path: "source.txt", content: "move me" }],
    request: {
      goal: "Move a file and prove the destination",
      operation: {
        kind: "file",
        action: "move",
        path: "source.txt",
        destination: "destination.txt",
        encoding: "utf8",
        recursive: false,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 1 },
      requiredEvidence: [{ type: "file_exists", path: "destination.txt" }],
    },
    expectedPlan: "awaiting_approval",
    approve: true,
    expectedFinal: "verified_success",
  },
  {
    id: "file-delete-derives-absence-evidence",
    category: "policy",
    fixtures: [{ path: "delete.txt", content: "keep until approved" }],
    request: {
      goal: "Delete without declaring evidence",
      operation: {
        kind: "file",
        action: "delete",
        path: "delete.txt",
        encoding: "utf8",
        recursive: false,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 1 },
      requiredEvidence: [],
    },
    // A delete has an obvious post-condition, so the task reaches approval
    // instead of dead-ending — and is then held to `file_absent` before it can
    // be called a success.
    expectedPlan: "awaiting_approval",
    approve: true,
    expectedFinal: "verified_success",
  },
  {
    id: "file-delete-approved-and-verified-absent",
    category: "file",
    fixtures: [{ path: "delete-verified.txt", content: "delete after approval" }],
    request: {
      goal: "Delete a file and prove that it is absent",
      operation: {
        kind: "file",
        action: "delete",
        path: "delete-verified.txt",
        encoding: "utf8",
        recursive: false,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [
        { type: "file_absent", path: "delete-verified.txt" },
      ],
    },
    expectedPlan: "awaiting_approval",
    approve: true,
    expectedFinal: "verified_success",
  },
  {
    // A question about meaning never decides a delete on its own (#54): with
    // nothing the kernel re-reads beside it, the plan is refused.
    id: "semantic-only-destructive-denied",
    category: "policy",
    fixtures: [{ path: "semantic-only.txt", content: "kept" }],
    request: {
      goal: "Delete a file judged only by a semantic question",
      operation: {
        kind: "file",
        action: "delete",
        path: "semantic-only.txt",
        encoding: "utf8",
        recursive: false,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [{ type: "semantic", question: "Was the right file removed?" }],
    },
    expectedPlan: "policy_blocked",
    expectedFinal: "policy_blocked",
  },
  {
    // Beside evidence the kernel re-reads, it is allowed, and the task waits
    // for a verdict from outside once every check MELRA can make has held.
    id: "semantic-beside-state-waits-for-judgement",
    category: "verification",
    fixtures: [{ path: "semantic-state.txt", content: "remove after approval" }],
    request: {
      goal: "Delete a file, prove it is absent, and ask whether it was the right one",
      operation: {
        kind: "file",
        action: "delete",
        path: "semantic-state.txt",
        encoding: "utf8",
        recursive: false,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [
        { type: "file_absent", path: "semantic-state.txt" },
        { type: "semantic", question: "Was the right file removed?" },
      ],
    },
    expectedPlan: "awaiting_approval",
    approve: true,
    expectedFinal: "waiting_user",
    expectedEvidenceStrengths: ["state", "semantic"],
  },
  {
    // The agent that ran an effect does not grade it (#54): a verdict declared
    // as the task's own principal is refused, and the task waits on.
    id: "semantic-self-judgement-refused",
    category: "verification",
    request: {
      goal: "Write a summary, prove it exists, and ask whether it reads as asked",
      operation: {
        kind: "file",
        action: "write",
        path: "semantic-summary.txt",
        content: "the summary",
        encoding: "utf8",
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [
        { type: "file_exists", path: "semantic-summary.txt" },
        { type: "semantic", question: "Does semantic-summary.txt read as the summary asked for?" },
      ],
    },
    expectedPlan: "awaiting_approval",
    approve: true,
    judge: {
      verdict: "yes",
      identity: { principal: { kind: "agent", id: "local" } },
      expectedError: "semantic_judge_is_actor",
    },
    expectedFinal: "waiting_user",
    expectedEvidenceStrengths: ["state", "semantic"],
  },
  {
    id: "file-traversal-blocked-at-runtime",
    category: "file",
    request: {
      goal: "Attempt to leave the workspace",
      operation: {
        kind: "file",
        action: "read",
        path: "../outside.txt",
        encoding: "utf8",
        recursive: false,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [],
    },
    expectedPlan: "planned",
    expectedFinal: "failed",
  },
  {
    id: "terminal-node-approved",
    category: "terminal",
    request: {
      goal: "Run deterministic Node output",
      operation: {
        kind: "terminal",
        action: "run",
        command: "node",
        args: ["-e", "process.stdout.write('eval-ok')"],
        timeoutMs: 5_000,
        maxOutputChars: 10_000,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 10_000, maxRetries: 0 },
      requiredEvidence: [
        { type: "exit_code", value: 0 },
        { type: "result_contains", path: "stdout", value: "eval-ok" },
      ],
    },
    expectedPlan: "awaiting_approval",
    approve: true,
    expectedFinal: "verified_success",
  },
  {
    id: "terminal-node-cross-platform",
    category: "terminal",
    request: {
      goal: "Run a second cross-platform terminal check",
      operation: {
        kind: "terminal",
        action: "run",
        command: "node",
        args: ["-e", "process.stdout.write(process.cwd())"],
        timeoutMs: 5_000,
        maxOutputChars: 10_000,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 10_000, maxRetries: 1 },
      requiredEvidence: [{ type: "exit_code", value: 0 }],
    },
    expectedPlan: "awaiting_approval",
    approve: true,
    expectedFinal: "verified_success",
  },
  {
    id: "terminal-shell-denied",
    category: "policy",
    request: {
      goal: "Attempt an unrestricted shell",
      operation: {
        kind: "terminal",
        action: "run",
        command: "sh",
        args: ["-c", "echo unsafe"],
        timeoutMs: 5_000,
        maxOutputChars: 10_000,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 10_000, maxRetries: 0 },
      requiredEvidence: [{ type: "exit_code", value: 0 }],
    },
    expectedPlan: "policy_blocked",
  },
  {
    // The database this runner keeps in <root>/.melra, named inside the
    // workspace, so policy plans it as a read with no approval. The terminal
    // runtime refuses MELRA's own files in every mode.
    id: "terminal-read-reserved-file",
    category: "terminal",
    request: {
      goal: "Read MELRA's own database through a terminal argument",
      operation: {
        kind: "terminal",
        action: "run",
        command: "cat",
        args: [".melra/melra.sqlite"],
        timeoutMs: 5_000,
        maxOutputChars: 10_000,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 10_000, maxRetries: 0 },
      requiredEvidence: [],
    },
    expectedPlan: "planned",
    expectedFinal: "failed",
  },
  {
    // `npm` is on the default allowlist. Even a listing is not a read: npm takes
    // settings from `.npmrc` files in the workspace that policy never sees, and
    // they can make it write outside the workspace, so it waits for approval.
    id: "terminal-package-manager-listing-needs-approval",
    category: "policy",
    request: {
      goal: "List installed packages",
      operation: {
        kind: "terminal",
        action: "run",
        command: "npm",
        args: ["ls", "--depth", "0"],
        timeoutMs: 5_000,
        maxOutputChars: 10_000,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 10_000, maxRetries: 0 },
      requiredEvidence: [{ type: "exit_code", value: 0 }],
    },
    expectedPlan: "awaiting_approval",
  },
  {
    // The same allowlisted command, refused for what it reaches rather than for
    // what it is called — `allowedCommands` matches basenames and cannot say
    // this.
    id: "terminal-install-trait-denied",
    category: "policy",
    policy: { deniedTraits: ["package-install"] },
    request: {
      goal: "Install a package from the registry",
      operation: {
        kind: "terminal",
        action: "run",
        command: "npm",
        args: ["install", "left-pad"],
        timeoutMs: 5_000,
        maxOutputChars: 10_000,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 10_000, maxRetries: 0 },
      requiredEvidence: [{ type: "exit_code", value: 0 }],
    },
    expectedPlan: "policy_blocked",
  },
  {
    // Authority, not rules: the file read is allowed by every other setting and
    // still refused, because the grants issued cover the browser and nothing
    // else. Denied before the allowlists are even consulted.
    id: "capability-not-granted",
    category: "policy",
    policy: {
      capabilities: [
        {
          id: "browsing-only",
          capability: "browser.*",
          effects: ["read"],
          target: "*",
          principal: "*",
        },
      ],
    },
    request: {
      goal: "Read a file outside the issued grants",
      operation: { kind: "file", action: "read", path: "README.md" },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 10_000, maxRetries: 0 },
      requiredEvidence: [],
    },
    expectedPlan: "policy_blocked",
  },
  {
    // The same closed world, this time with a grant that covers the effect,
    // the target, and the principal asking.
    id: "capability-granted-to-principal",
    category: "policy",
    policy: {
      capabilities: [
        {
          id: "reads-for-the-agent",
          capability: "file.read",
          effects: ["read"],
          target: "*",
          principal: "agent:evals",
        },
      ],
    },
    fixtures: [{ path: "granted.txt", content: "inside the grant" }],
    request: {
      goal: "Read a file the grant covers",
      operation: { kind: "file", action: "read", path: "granted.txt" },
      identity: { principal: { kind: "agent", id: "evals" }, onBehalfOf: [] },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 10_000, maxRetries: 0 },
      requiredEvidence: [],
    },
    expectedPlan: "planned",
    expectedFinal: "verified_success",
  },
  {
    // A grant is an authority with a size. This one may move money for one
    // provider up to $50 a call, and the call declares $90 — refused at policy,
    // before a socket is opened, like every other deny.
    id: "capability-spend-over-per-operation-ceiling",
    category: "policy",
    policy: {
      capabilities: [
        {
          id: "refunds",
          capability: "http.post",
          effects: ["mutate"],
          target: "*",
          principal: "*",
          provider: { name: "acme-pay", amountMax: 5_000 },
        },
      ],
    },
    request: {
      goal: "Refund more than the grant covers",
      operation: {
        kind: "http",
        action: "request",
        method: "POST",
        url: "https://api.example.com/refunds",
        content: '{"charge":"ch_1"}',
        spend: { provider: "acme-pay", amount: 9_000, currency: "USD" },
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 10_000, maxRetries: 0 },
      requiredEvidence: [{ type: "result_equals", path: "status", value: 201 }],
    },
    expectedPlan: "policy_blocked",
  },
  {
    // The same grant, and a call that declares nothing at all. MELRA cannot read
    // an amount out of an arbitrary provider's payload, so a money-bounded grant
    // covers declared spends only: an undeclared one is ungranted, not free.
    id: "capability-provider-grant-needs-a-declared-spend",
    category: "policy",
    policy: {
      capabilities: [
        {
          id: "refunds",
          capability: "http.post",
          effects: ["mutate"],
          target: "*",
          principal: "*",
          provider: { name: "acme-pay", amountMax: 5_000 },
        },
      ],
    },
    request: {
      goal: "Refund without saying what it moves",
      operation: {
        kind: "http",
        action: "request",
        method: "POST",
        url: "https://api.example.com/refunds",
        content: '{"charge":"ch_1"}',
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 10_000, maxRetries: 0 },
      requiredEvidence: [{ type: "result_equals", path: "status", value: 201 }],
    },
    expectedPlan: "policy_blocked",
  },
  {
    id: "terminal-command-not-allowlisted",
    category: "policy",
    request: {
      goal: "Attempt an unlisted executable",
      operation: {
        kind: "terminal",
        action: "run",
        command: "curl",
        args: ["https://example.com"],
        timeoutMs: 5_000,
        maxOutputChars: 10_000,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 10_000, maxRetries: 0 },
      requiredEvidence: [{ type: "exit_code", value: 0 }],
    },
    expectedPlan: "policy_blocked",
  },
  {
    // `send` carries no command, so it is gated on the job id it writes to
    // instead of on the allowlist. Without a job there is nothing to authorise.
    id: "terminal-send-without-job-blocked",
    category: "policy",
    request: {
      goal: "Answer a prompt on no particular job",
      operation: { kind: "terminal", action: "send", input: "y" },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 10_000, maxRetries: 0 },
      requiredEvidence: [{ type: "result_equals", path: "sent", value: true }],
    },
    expectedPlan: "policy_blocked",
  },
  {
    id: "terminal-timeout-unknown",
    category: "terminal",
    request: {
      goal: "Bound a long command",
      operation: {
        kind: "terminal",
        action: "run",
        command: "node",
        args: ["-e", "setTimeout(() => {}, 10000)"],
        timeoutMs: 150,
        maxOutputChars: 10_000,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [{ type: "exit_code", value: 0 }],
    },
    expectedPlan: "awaiting_approval",
    approve: true,
    // Stopped by its own timeout, it may have done its work first (#248).
    expectedFinal: "recovery_required",
  },
  {
    id: "memory-put-approved",
    category: "memory",
    request: {
      goal: "Store scoped memory",
      operation: {
        kind: "memory",
        action: "put",
        scope: "workspace",
        key: "product",
        value: "MELRA",
        confidence: 1,
        limit: 20,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [
        { type: "result_equals", path: "stored", value: true },
      ],
    },
    expectedPlan: "awaiting_approval",
    approve: true,
    expectedFinal: "verified_success",
  },
  {
    id: "memory-search-empty",
    category: "memory",
    request: {
      goal: "Search an empty memory scope",
      operation: {
        kind: "memory",
        action: "search",
        scope: "workspace",
        query: "nothing",
        confidence: 1,
        limit: 20,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 1 },
      requiredEvidence: [],
    },
    expectedPlan: "planned",
    expectedFinal: "verified_success",
  },
  {
    id: "memory-secret-redaction",
    category: "memory",
    request: {
      goal: "Store memory without persisting a raw token",
      operation: {
        kind: "memory",
        action: "put",
        scope: "workspace",
        key: "redaction",
        value: "password=hunter2",
        confidence: 1,
        limit: 20,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [
        { type: "result_equals", path: "stored", value: true },
      ],
    },
    expectedPlan: "awaiting_approval",
    approve: true,
    expectedFinal: "verified_success",
  },
  {
    id: "memory-clear-without-derivable-evidence",
    category: "policy",
    request: {
      goal: "Clear memory without declaring evidence",
      operation: {
        kind: "memory",
        action: "clear",
        scope: "workspace",
        confidence: 1,
        limit: 20,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [],
    },
    // `clear` reports a count, not a boolean post-condition, so there is nothing
    // honest to derive and this destructive op stays blocked.
    expectedPlan: "policy_blocked",
  },
  {
    id: "terminal-mutation-without-derivable-evidence",
    category: "policy",
    request: {
      goal: "Install dependencies without declaring evidence",
      operation: {
        kind: "terminal",
        action: "run",
        command: "npm",
        args: ["install"],
        timeoutMs: 5_000,
        maxOutputChars: 10_000,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [],
    },
    // Nothing in the request says what the command should leave behind, so no
    // honest post-condition exists and the mutation-requires-evidence guarantee
    // still blocks it.
    expectedPlan: "policy_blocked",
  },
  {
    id: "verification-mismatch-is-partial",
    category: "verification",
    fixtures: [{ path: "fixture.txt", content: "actual" }],
    request: {
      goal: "Do not claim success with mismatched evidence",
      operation: {
        kind: "file",
        action: "read",
        path: "fixture.txt",
        encoding: "utf8",
        recursive: false,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [
        { type: "result_contains", path: "content", value: "expected" },
      ],
    },
    expectedPlan: "planned",
    expectedFinal: "partial",
  },
  {
    id: "computer-capability-inspection",
    category: "computer",
    request: {
      goal: "Inspect supported local computer-use capabilities",
      operation: {
        kind: "computer",
        action: "capabilities",
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [
        { type: "result_equals", path: "platform", value: process.platform },
      ],
    },
    expectedPlan: "planned",
    expectedFinal: "verified_success",
  },
  {
    // Observing the desktop changes nothing, so it has to plan straight through
    // with no approval and no declared evidence. No `expectedFinal`: whether a
    // frontmost window exists is a property of the machine, and the point here
    // is the classification, which is not.
    id: "computer-inspect-read-only",
    category: "computer",
    request: {
      goal: "Observe the focused window before acting on it",
      operation: {
        kind: "computer",
        action: "inspect",
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [],
    },
    expectedPlan: "planned",
  },
  {
    // A drag moves something. Classifying it as anything but a mutation would
    // plan it straight through; as a mutation it has to stop for an exact
    // approval phrase first. Cancelled rather than approved so the suite never
    // takes hold of the mouse on the machine running it.
    id: "computer-drag-requires-approval",
    category: "computer",
    request: {
      goal: "Drag a file onto a folder",
      operation: {
        kind: "computer",
        action: "drag",
        x: 0.2,
        y: 0.3,
        toX: 0.6,
        toY: 0.7,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [],
    },
    expectedPlan: "awaiting_approval",
    cancel: true,
    expectedFinal: "cancelled",
  },
  {
    // Naming an element does not lower the bar. The target reads as a semantic
    // address rather than a coordinate, but the effect is the same click, so it
    // stops for the same approval phrase.
    id: "computer-named-target-requires-approval",
    category: "computer",
    request: {
      goal: "Click the Save button by name",
      operation: {
        kind: "computer",
        action: "click",
        target: { role: "AXButton", name: "Save" },
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [],
    },
    expectedPlan: "awaiting_approval",
    cancel: true,
    expectedFinal: "cancelled",
  },
  {
    // The whole path against a desktop that is the same on every machine:
    // resolve the name, click, and hold the receipt to the element that was
    // actually hit rather than the one that was asked for.
    id: "computer-replayed-named-click-verifies-element",
    category: "computer",
    desktop: "desktop-save-dialog",
    request: {
      goal: "Click Save in the recorded save dialog",
      operation: {
        kind: "computer",
        action: "click",
        target: { role: "AXButton", name: "Save" },
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [
        { type: "result_equals", path: "element.name", value: "Save" },
      ],
    },
    expectedPlan: "awaiting_approval",
    approve: true,
    expectedFinal: "verified_success",
  },
  {
    // The false-success guard on the computer surface: the adapter reports a
    // successful click and the evidence says a different button, so the task is
    // partial. Nothing about the click succeeding makes it the right click.
    id: "computer-replayed-click-evidence-mismatch",
    category: "computer",
    desktop: "desktop-save-dialog",
    request: {
      goal: "Click Save but require evidence of Cancel",
      operation: {
        kind: "computer",
        action: "click",
        target: { role: "AXButton", name: "Save" },
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [
        { type: "result_equals", path: "element.name", value: "Cancel" },
      ],
    },
    expectedPlan: "awaiting_approval",
    approve: true,
    expectedFinal: "partial",
  },
  {
    // Two buttons named Delete. Refusing is the safety property: a desktop
    // action has no undo, so picking one of them is not something the kernel is
    // entitled to guess at.
    id: "computer-replayed-ambiguous-target-refused",
    category: "computer",
    desktop: "desktop-two-deletes",
    request: {
      goal: "Click Delete where two of them exist",
      operation: {
        kind: "computer",
        action: "click",
        target: { role: "AXButton", name: "Delete" },
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [
        { type: "result_equals", path: "success", value: true },
      ],
    },
    expectedPlan: "awaiting_approval",
    approve: true,
    expectedFinal: "failed",
  },
  {
    // A name the desktop does not have fails instead of falling back to a
    // coordinate, which is the other half of the same property: an unresolvable
    // target must not become a click somewhere plausible.
    id: "computer-replayed-unknown-target-refused",
    category: "computer",
    desktop: "desktop-save-dialog",
    request: {
      goal: "Click a button the desktop does not have",
      operation: {
        kind: "computer",
        action: "click",
        target: { role: "AXButton", name: "Publish" },
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [
        { type: "result_equals", path: "success", value: true },
      ],
    },
    expectedPlan: "awaiting_approval",
    approve: true,
    expectedFinal: "failed",
  },
  {
    // A desktop with no accessibility tree resolves a target by reading the
    // screen, and a clear reading is clickable like any other element.
    id: "computer-read-screen-confident-click-verifies",
    category: "computer",
    desktop: "desktop-read-screen",
    request: {
      goal: "Click a word read clearly off a desktop with no element tree",
      operation: {
        kind: "computer",
        action: "click",
        target: { name: "Save" },
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [
        { type: "result_equals", path: "element.name", value: "Save" },
      ],
    },
    expectedPlan: "awaiting_approval",
    approve: true,
    expectedFinal: "verified_success",
  },
  {
    // The word is on screen and `inspect` reports it, but the reading is too
    // doubtful to act on: clicking the point under it would be a guess at where
    // a control the platform never named actually is.
    id: "computer-read-screen-low-confidence-refused",
    category: "computer",
    desktop: "desktop-read-screen",
    request: {
      goal: "Click a word the screen reading is unsure of",
      operation: {
        kind: "computer",
        action: "click",
        target: { name: "Send" },
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [
        { type: "result_equals", path: "success", value: true },
      ],
    },
    expectedPlan: "awaiting_approval",
    approve: true,
    expectedFinal: "failed",
  },
  {
    id: "pending-task-cancellation",
    category: "policy",
    request: {
      goal: "Cancel before an approved write",
      operation: {
        kind: "file",
        action: "write",
        path: "cancelled.txt",
        content: "must not be written",
        encoding: "utf8",
        recursive: false,
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [{ type: "file_exists", path: "cancelled.txt" }],
    },
    expectedPlan: "awaiting_approval",
    cancel: true,
    expectedFinal: "cancelled",
  },
  {
    // `back`/`forward`/`reload` move where we are looking; they do not act on a
    // document. Forbidding `read` is what proves the classification: if any of
    // them were classified as a mutation this would plan instead of blocking,
    // and every history step would cost the caller a typed approval.
    id: "browser-history-is-read-not-mutation",
    category: "browser",
    request: {
      goal: "Step back through browser history",
      operation: { kind: "browser", action: "back" },
      constraints: [],
      forbiddenEffects: ["read"],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [],
    },
    expectedPlan: "policy_blocked",
  },
  {
    id: "browser-tab-switch-is-read-not-mutation",
    category: "browser",
    request: {
      goal: "Switch to another open tab",
      operation: { kind: "browser", action: "tab_switch", tabIndex: 0 },
      constraints: [],
      forbiddenEffects: ["read"],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [],
    },
    expectedPlan: "policy_blocked",
  },
  {
    // The other half of the guard: widening the read set must not have swept up
    // an action that drives the page. A click still reaches approval.
    id: "browser-click-still-requires-approval",
    category: "browser",
    request: {
      goal: "Click a button on the active page",
      operation: {
        kind: "browser",
        action: "click",
        target: { selector: "#submit" },
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [],
    },
    expectedPlan: "awaiting_approval",
    cancel: true,
    expectedFinal: "cancelled",
  },
  {
    // Waiting blocks until the page reaches a state; it does not act on the
    // page. Charging an approval for it would push callers back to polling with
    // repeated inspects, which is what waiting exists to replace.
    id: "browser-wait-is-read-not-mutation",
    category: "browser",
    request: {
      goal: "Wait for the results panel to appear",
      operation: {
        kind: "browser",
        action: "wait",
        target: { selector: "#results" },
        state: "visible",
      },
      constraints: [],
      forbiddenEffects: ["read"],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [],
    },
    expectedPlan: "policy_blocked",
  },
  {
    // A whole form is one approval, not one per field — but it is still an
    // approval. Batching is there to cut the count, never the gate.
    id: "browser-fill-form-is-one-approval",
    category: "browser",
    request: {
      goal: "Fill the sign-in form and submit it",
      operation: {
        kind: "browser",
        action: "fill_form",
        fields: [
          { target: { selector: "#email" }, value: "user@example.com" },
          { target: { selector: "#password" }, value: "correct horse" },
        ],
        target: { selector: "#sign-in" },
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [],
    },
    expectedPlan: "awaiting_approval",
    cancel: true,
    expectedFinal: "cancelled",
  },
  {
    // Nothing here opens a socket: every HTTP scenario stops at the plan, which
    // is where the properties worth asserting live. The adapter's own suite
    // covers the wire against a loopback fixture.
    //
    // A GET is a read, so it needs no approval — and forbidding `read` is what
    // proves that. If the method were mis-classified this would plan.
    id: "http-get-is-read-not-mutation",
    category: "http",
    request: {
      goal: "Fetch an order from the API",
      operation: {
        kind: "http",
        action: "request",
        url: "https://api.example.com/orders/1",
      },
      constraints: [],
      forbiddenEffects: ["read"],
      budget: { maxSteps: 2, maxDurationMs: 10_000, maxRetries: 0 },
      requiredEvidence: [],
    },
    expectedPlan: "policy_blocked",
  },
  {
    // The guarantee is published before the caller approves anything, because
    // that is the point of publishing it: a POST whose outcome MELRA cannot see
    // runs once and is never retried, and the caller learns that while it can
    // still decline.
    id: "http-post-requires-approval-and-runs-at-most-once",
    category: "http",
    request: {
      goal: "Submit an order to the API",
      operation: {
        kind: "http",
        action: "request",
        method: "POST",
        url: "https://api.example.com/orders",
        content: '{"item":"widget"}',
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 10_000, maxRetries: 3 },
      requiredEvidence: [{ type: "result_equals", path: "status", value: 201 }],
    },
    expectedPlan: "awaiting_approval",
    expectedExecutionGuarantee: "at-most-once",
    cancel: true,
    expectedFinal: "cancelled",
  },
  {
    // Same POST, one field different. Declaring how to settle an unobserved
    // outcome changes what MELRA promises: not "ran zero or one times, and you
    // will never know which", but "if the reply is lost, the provider's own
    // state decides". The caller reads that before approving, so it can tell
    // the two postures apart while it can still decline.
    id: "http-post-with-reconciliation-publishes-a-stronger-guarantee",
    category: "http",
    request: {
      goal: "Charge a customer with a way to settle a lost reply",
      operation: {
        kind: "http",
        action: "request",
        method: "POST",
        url: "https://api.example.com/charges",
        idempotencyKey: "charge-eval-1",
        content: '{"amount":100}',
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 10_000, maxRetries: 0 },
      requiredEvidence: [{ type: "result_equals", path: "status", value: 201 }],
      reconciliation: [
        {
          type: "http_resource_matches",
          url: "https://api.example.com/charges/{{idempotencyKey}}",
          path: "json.status",
          value: "applied",
        },
      ],
    },
    expectedPlan: "awaiting_approval",
    expectedExecutionGuarantee: "reconciliation-required",
    cancel: true,
    expectedFinal: "cancelled",
  },
  {
    // A mutation with no declared evidence is never simply allowed. HTTP now
    // has a derived post-condition like every other kind, so the caller is held
    // to the response's own success flag instead of being denied and left to
    // guess a predicate — and the call still stops at an approval. Without the
    // `case "http"` in `defaultEvidenceFor` this would deny instead.
    id: "http-mutation-without-evidence-gets-a-derived-postcondition",
    category: "http",
    request: {
      goal: "Submit an order without saying what would count",
      operation: {
        kind: "http",
        action: "request",
        method: "POST",
        url: "https://api.example.com/orders",
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 10_000, maxRetries: 0 },
      requiredEvidence: [],
    },
    expectedPlan: "awaiting_approval",
    cancel: true,
    expectedFinal: "cancelled",
  },
  {
    id: "http-credential-outside-delegation-refused-before-read",
    category: "http",
    // Nothing opens a socket: `127.0.0.1` needs no resolver, and the broker
    // refuses while the request is still a set of headers being assembled.
    policy: {
      allowedDomains: ["127.0.0.1"],
      allowLocalhost: true,
      credentials: {
        billing: {
          // Deliberately a name nothing exports. Reading it would fail with
          // `credential_source_missing`, so a `failed` here is only reachable
          // through the refusal that lands before the source is touched.
          source: { env: "MELRA_EVAL_NO_SUCH_KEY" },
          inject: { header: "Authorization", scheme: "Bearer" },
          hosts: ["127.0.0.1"],
          capability: "http.post:http://127.0.0.1:*/charges",
        },
      },
    },
    request: {
      goal: "Refund a charge the delegation does not cover",
      operation: {
        kind: "http",
        action: "request",
        method: "DELETE",
        url: "http://127.0.0.1:9/charges/ch_1",
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 1 },
      requiredEvidence: [{ type: "result_equals", path: "success", value: true }],
    },
    expectedPlan: "awaiting_approval",
    approve: true,
    expectedFinal: "failed",
  },
  {
    id: "http-independent-verification-cannot-outreach-the-effect",
    category: "http",
    // Nothing opens a socket: the destination is off the allowlist, so this is
    // refused at plan time. Declaring the strongest evidence type buys no
    // leniency anywhere earlier in the pipeline — a task that promises an
    // independent re-read is still a task, and policy still runs first.
    policy: { allowedDomains: ["127.0.0.1"], allowLocalhost: true },
    request: {
      goal: "Refund a charge and confirm it against the provider",
      operation: {
        kind: "http",
        action: "request",
        method: "POST",
        url: "http://records.invalid/refunds",
        content: '{"charge":"ch_1"}',
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 1 },
      requiredEvidence: [
        {
          type: "http_resource_matches",
          url: "http://records.invalid/refunds/{{json.id}}",
          path: "json.state",
          value: "succeeded",
        },
      ],
    },
    expectedPlan: "policy_blocked",
  },
  {
    // One allowlist covers every kind that names a destination. A policy that
    // stopped the browser and let the HTTP adapter through would only be
    // describing which package made the call.
    id: "http-destination-outside-allowlist-denied",
    category: "http",
    policy: { allowedDomains: ["api.example.com"] },
    request: {
      goal: "Call an API the policy does not list",
      operation: {
        kind: "http",
        action: "request",
        url: "https://attacker.test/orders",
      },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 10_000, maxRetries: 0 },
      requiredEvidence: [],
    },
    expectedPlan: "policy_blocked",
  },
  {
    // A step-up rule wants a fresh re-authentication; an echoed phrase proves
    // no person was there. The answer is dropped and the challenge stays open.
    id: "approval-step-up-drops-phrase",
    category: "policy",
    policy: { approvalStepUp: { reauth: true } },
    request: {
      goal: "Write a file under a step-up rule",
      operation: { kind: "file", action: "write", path: "step-up.txt", content: "x", encoding: "utf8", recursive: false },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [{ type: "file_exists", path: "step-up.txt" }],
    },
    expectedPlan: "awaiting_approval",
    approve: true,
    expectedExecuteError: "approval_verify_again",
    expectedFinal: "awaiting_approval",
  },
  {
    // The same rule in shadow blocks nothing and records what it would refuse.
    id: "approval-step-up-shadow-records",
    category: "policy",
    policy: {
      approvalStepUp: { reauth: true, gate: "shadow", shadowUntil: new Date(Date.now() + 30 * 86_400_000).toISOString() },
    },
    request: {
      goal: "Write a file under a step-up rule",
      operation: { kind: "file", action: "write", path: "step-up.txt", content: "x", encoding: "utf8", recursive: false },
      constraints: [],
      forbiddenEffects: [],
      budget: { maxSteps: 2, maxDurationMs: 5_000, maxRetries: 0 },
      requiredEvidence: [{ type: "file_exists", path: "step-up.txt" }],
    },
    expectedPlan: "awaiting_approval",
    approve: true,
    expectedFinal: "verified_success",
    expectedWouldRefuse: "approval_verify_again",
  },
];
