# Reason codes

Every decision outcome carries a stable code beside its free text. A program can act on the code. The text
is for people.

## What a code is

- A code is one snake_case word, such as `mutation_requires_evidence`.
- The code is the text before the first `:`. The rest is detail, such as `trait_denied:network`. Detail is
  never part of the code.
- Each code has one class. The class says what the caller can do next.
- A code never changes meaning and is never reused for another meaning. A retired code stays listed below as
  retired.
- The list is versioned. This is version 1 (`REASON_CODES_VERSION` in `@melra/protocol`). Adding or retiring
  a code raises the version by 1.

## Classes

| Class | What it means |
|---|---|
| `allow` | The effect runs. |
| `reask` | A challenge is open. A fresh answer can still settle it. |
| `hold` | Waiting on an operator, or on room for one more challenge. There is nothing to re-answer. |
| `refuse` | This request or challenge will not run. Plan again. |
| `dropped` | The answer did nothing. What happens next follows the next outcome. |

## Where codes appear

- `policyDecision.code` on a task, and on its receipt. `reason` keeps its exact text.
- A refused call's error message starts with its code, as it always has. Over MCP, read the text before the
  first `:`.
- An HTTP error body has `{ "error": "<text>", "code": "<code>" }` when the text starts with a listed code.
- `melra_capabilities` reports `reasonCodesVersion`, so a reader knows which version of this table it holds.
- A refusal row holds its code. An operator's no holds a denial reason (below).
- Errors that are not decision outcomes have no listed code: adapter, recovery, lease and storage errors, such
  as `reconciliation_settling` or `workflow_lease_held`, and lookups that find nothing, such as `task_not_found`
  or `judgement_not_found`.

## Codes, version 1

| Code | Class | Meaning |
|---|---|---|
| `read_only_operation` | allow | A read inside policy. Runs with no challenge. |
| `unhinged_mode_no_guardrails` | allow | Unsafe-local mode. Runs with no challenge. |
| `explicit_approval_required` | reask | A change. A challenge is issued. |
| `network_read_unlisted_host` | reask | Enforced mode: a read that reaches a host the policy does not list. |
| `read_outside_workspace` | reask | Enforced mode: a read outside the workspace. |
| `approval_required` | reask | Developer mode: no answer was sent to the challenge. |
| `approval_verify_again` | reask | The step-up rule needs a fresh re-authentication. No press that counts yet. The challenge stays open. |
| `approval_session_stale` | reask | The approving session is older than the step-up rule allows, or its age is unknown. No press that counts yet. The challenge stays open. |
| `approval_awaiting_operator` | hold | Enforced mode: no operator decision yet. |
| `too_many_pending_approvals` | hold | The caller has too many open challenges. Plan again later. |
| `freeform_constraints_not_enforceable` | refuse | The request has free-text constraints. |
| `effect_forbidden_by_request` | refuse | The request forbids its own effect. |
| `semantic_evidence_not_reconcilable` | refuse | Semantic evidence on a request that also declares reconciliation. |
| `browser_action_requires_url` | refuse | Enforced mode: a browser action that drives a page names no URL. |
| `trait_denied` | refuse | The operation has a trait the policy denies. Detail: the trait. |
| `command_not_allowlisted` | refuse | The command is not in `allowedCommands`. |
| `destination_domain_not_allowed` | refuse | The host is not in `allowedDomains`. |
| `mutation_requires_evidence` | refuse | A change with no `requiredEvidence`. |
| `semantic_only_destructive` | refuse | A destructive change checked only by a semantic predicate. |
| `mutations_disabled` | refuse | The policy sets `mutations: "deny"`. |
| `capability_not_granted` | refuse | No grant covers it. Detail: the capability. |
| `capability_spend_not_declared` | refuse | A metered grant, and the request names no amount. |
| `capability_provider_mismatch` | refuse | The grant names another provider. |
| `capability_expired` | refuse | The grant's `validUntil` has passed. |
| `capability_policy_version_mismatch` | refuse | The grant is for another policy version. |
| `capability_usage_unmeterable` | refuse | The grant is metered and this use cannot be metered. |
| `capability_amount_exceeded` | refuse | The amount is over the grant's per-use cap. |
| `capability_daily_limit_exceeded` | refuse | The amount is over the grant's daily cap. |
| `capability_usage_exhausted` | refuse | The grant is used up. |
| `approval_expired` | refuse | The challenge or the decision has expired. Plan again. |
| `approval_policy_changed` | refuse | The policy or mode changed since the yes. Plan again. |
| `judgement_expired` | refuse | The semantic question's `expiresAt` has passed. The task settles closed. |
| `evidence_path_outside_workspace` | refuse | A workflow check names a file path outside the workspace. Planning is refused. |
| `evidence_verifier_unavailable` | refuse | A check names a verifier that is not registered. Detail: the verifier. Planning is refused. |
| `workflow_check_unlisted_host` | refuse | Enforced mode: a workflow check would read from a host that only `"*"` admits. Planning is refused; at an advance the node waits until the policy names the host. |
| `approval_action_digest_mismatch` | dropped | The answer is for another operation. |
| `approval_in_band_refused` | dropped | Enforced mode: the agent sent an approval. |
| `approval_render_mismatch` | dropped | The yes is for another screen than the current one. |
| `approval_id_mismatch` | dropped | The answer names another challenge. |
| `approval_phrase_mismatch` | dropped | The phrase does not match. |
| `approval_already_decided` | dropped | A second yes to one challenge. |
| `approval_needs_enforced_mode` | dropped | A developer-mode yes on a challenge an enforced kernel issued. |
| `step_up_pin_invalid` | dropped | The step-up PIN was wrong, used, expired, or for another task or session. |
| `step_up_locked` | dropped | Three wrong step-up PINs for this challenge in this console process. This console takes no more PINs for it. The challenge stays open: a new `melra console`, paired again from its terminal, starts the count at zero. |
| `approval_task_mismatch` | dropped | The console press names another task than its route. |
| `render_digest_required` | dropped | The console press sent no render digest. |
| `judgement_in_band_refused` | dropped | Enforced mode: the agent sent a verdict. |
| `semantic_judge_is_actor` | dropped | The judge is the task's own principal. |
| `workflow_input_in_band_refused` | dropped | Enforced mode: the agent sent operator-only workflow input. |
| `judgement_already_answered` | dropped | A second verdict on one semantic question. |
| `workflow_resume_needs_operator` | dropped | Enforced mode: the agent asked to resume a run an operator halted. |

## Denial reasons

An operator's no carries one of these, from `DenialReasonSchema`. All are class `refuse`.

| Reason | Meaning |
|---|---|
| `wrong_target` | The effect aims at the wrong thing. |
| `too_broad` | The effect does more than it should. |
| `not_now` | Not at this time. |
| `never` | Never this. |
| `other` | Another reason, in the note. |

## Retired codes

None yet.

## Adding a code

Add it to `REASON_CODES` in `packages/protocol/src/reason-codes.ts`, to the frozen copy in
`reason-codes.test.ts`, and to the table above, and raise `REASON_CODES_VERSION`. `pnpm docs:check` runs
`scripts/check-reason-codes.mjs`, which fails when the registry and this table differ, or when a decision site
uses a code that is not listed.
