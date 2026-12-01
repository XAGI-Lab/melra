// Copyright 2026 XAGI Labs Private Limited
// SPDX-License-Identifier: Apache-2.0

/**
 * What a decision outcome means for the caller. `allow`: it runs. `reask`: a
 * challenge is open and a fresh answer can still settle it. `hold`: waiting on
 * an operator or on room; nothing to re-answer. `refuse`: this request or
 * challenge will not run; plan again. `dropped`: the answer did nothing.
 */
export type ReasonClass = "allow" | "reask" | "hold" | "refuse" | "dropped";

/**
 * Raised when a code is added or retired. A code never changes meaning or
 * class and is never reused; a retired one stays listed in
 * docs/REASON_CODES.md.
 */
export const REASON_CODES_VERSION = 1;

/** Every decision outcome's code and its class. Meanings: docs/REASON_CODES.md. */
export const REASON_CODES = {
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
} as const satisfies Record<string, ReasonClass>;

export type ReasonCode = keyof typeof REASON_CODES;

/**
 * The code a reason or error message starts with, if it is a listed one: the
 * text before the first `:`. What follows is detail, never part of the code.
 */
export function reasonCode(text: string): ReasonCode | undefined {
  const code = text.split(":", 1)[0]!.trim();
  return Object.hasOwn(REASON_CODES, code) ? (code as ReasonCode) : undefined;
}
