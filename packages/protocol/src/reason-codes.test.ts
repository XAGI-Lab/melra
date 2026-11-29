// Copyright 2026 XAGI Labs Private Limited
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { PolicyFileSchema, REASON_CODES, REASON_CODES_VERSION, reasonCode } from "./index.js";

// Version 1, frozen. A code keeps its name and its class for ever: a rename or
// a class change fails here. Adding or retiring a code adds it to this copy
// and raises REASON_CODES_VERSION.
const V1 = {
  read_only_operation: "allow",
  unhinged_mode_no_guardrails: "allow",
  explicit_approval_required: "reask",
  network_read_unlisted_host: "reask",
  read_outside_workspace: "reask",
  approval_required: "reask",
  approval_verify_again: "reask",
  approval_session_stale: "reask",
  approval_awaiting_operator: "hold",
  too_many_pending_approvals: "hold",
  freeform_constraints_not_enforceable: "refuse",
  effect_forbidden_by_request: "refuse",
  semantic_evidence_not_reconcilable: "refuse",
  browser_action_requires_url: "refuse",
  trait_denied: "refuse",
  command_not_allowlisted: "refuse",
  destination_domain_not_allowed: "refuse",
  mutation_requires_evidence: "refuse",
  semantic_only_destructive: "refuse",
  mutations_disabled: "refuse",
  capability_not_granted: "refuse",
  capability_spend_not_declared: "refuse",
  capability_provider_mismatch: "refuse",
  capability_expired: "refuse",
  capability_policy_version_mismatch: "refuse",
  capability_usage_unmeterable: "refuse",
  capability_amount_exceeded: "refuse",
  capability_daily_limit_exceeded: "refuse",
  capability_usage_exhausted: "refuse",
  approval_expired: "refuse",
  approval_policy_changed: "refuse",
  judgement_expired: "refuse",
  evidence_path_outside_workspace: "refuse",
  evidence_verifier_unavailable: "refuse",
  workflow_check_unlisted_host: "refuse",
  approval_action_digest_mismatch: "dropped",
  approval_in_band_refused: "dropped",
  approval_render_mismatch: "dropped",
  approval_id_mismatch: "dropped",
  approval_phrase_mismatch: "dropped",
  approval_already_decided: "dropped",
  approval_needs_enforced_mode: "dropped",
  step_up_pin_invalid: "dropped",
  step_up_locked: "dropped",
  approval_task_mismatch: "dropped",
  render_digest_required: "dropped",
  judgement_in_band_refused: "dropped",
  semantic_judge_is_actor: "dropped",
  workflow_input_in_band_refused: "dropped",
  judgement_already_answered: "dropped",
  workflow_resume_needs_operator: "dropped",
} as const;

describe("reason codes", () => {
  it("is version 1 and matches the frozen copy exactly", () => {
    expect(REASON_CODES_VERSION).toBe(1);
    expect(REASON_CODES).toEqual(V1);
  });

  it("gives every code a known class and a snake_case name", () => {
    for (const [code, kind] of Object.entries(REASON_CODES)) {
      expect(code).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(["allow", "reask", "hold", "refuse", "dropped"]).toContain(kind);
    }
  });

  it("takes the text before the first colon, and only a listed code", () => {
    expect(reasonCode("mutation_requires_evidence")).toBe("mutation_requires_evidence");
    expect(reasonCode("trait_denied:network")).toBe("trait_denied");
    expect(reasonCode("too_many_pending_approvals: 3 tasks this caller planned")).toBe("too_many_pending_approvals");
    expect(reasonCode("capability_not_granted:file.write")).toBe("capability_not_granted");
    expect(reasonCode("evidence_verifier_unavailable:file_hash")).toBe("evidence_verifier_unavailable");
    expect(reasonCode("reconciliation_settling")).toBeUndefined();
    expect(reasonCode("workflow_lease_held:abc")).toBeUndefined();
    expect(reasonCode("")).toBeUndefined();
    // Inherited object keys are not codes.
    expect(reasonCode("constructor")).toBeUndefined();
    expect(reasonCode("toString")).toBeUndefined();
  });
});

describe("approvalStepUp in a policy file", () => {
  const parse = (approvalStepUp: unknown) => PolicyFileSchema.safeParse({ approvalStepUp });
  const messages = (approvalStepUp: unknown) => {
    const result = parse(approvalStepUp);
    return result.success ? [] : result.error.issues.map((issue) => issue.message);
  };
  const days = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

  it("takes reauth, an age, or both, enforcing by default", () => {
    expect(parse({ reauth: true }).success).toBe(true);
    expect(parse({ maxAuthAgeMs: 900_000 }).success).toBe(true);
    expect(parse({ reauth: true, maxAuthAgeMs: 900_000, gate: "enforce" }).success).toBe(true);
  });

  it("refuses a rule that asks for nothing", () => {
    expect(messages({})).toContain("policy_step_up_empty");
    expect(messages({ reauth: false })).toContain("policy_step_up_empty");
    expect(messages({ reauth: false, gate: "enforce" })).toContain("policy_step_up_empty");
  });

  it("bounds maxAuthAgeMs to 1 second through 24 hours", () => {
    expect(parse({ maxAuthAgeMs: 999 }).success).toBe(false);
    expect(parse({ maxAuthAgeMs: 86_400_001 }).success).toBe(false);
    expect(parse({ maxAuthAgeMs: 1.5e3 + 0.5 }).success).toBe(false);
    expect(parse({ maxAuthAgeMs: 1_000 }).success).toBe(true);
    expect(parse({ maxAuthAgeMs: 86_400_000 }).success).toBe(true);
  });

  it("needs an end date in shadow, at most 90 days ahead, and none otherwise", () => {
    expect(messages({ reauth: true, gate: "shadow" })).toContain("policy_step_up_shadow_needs_end");
    expect(parse({ reauth: true, gate: "shadow", shadowUntil: days(30) }).success).toBe(true);
    expect(messages({ reauth: true, gate: "shadow", shadowUntil: days(91) })).toContain("policy_step_up_shadow_too_long");
    expect(messages({ reauth: true, gate: "enforce", shadowUntil: days(30) })).toContain(
      "policy_step_up_end_without_shadow",
    );
    expect(messages({ reauth: true, shadowUntil: days(30) })).toContain("policy_step_up_end_without_shadow");
  });

  it("is strict: an unknown key is refused", () => {
    expect(parse({ reauth: true, risks: ["high"] }).success).toBe(false);
  });
});
