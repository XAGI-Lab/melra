# Messaging verifiers

A messaging host (a chat assistant, a notifier, a mail client) that embeds the
MELRA kernel to make its sends, instead of running them through `melra serve`.
The host keeps its own executor and registers two verifiers of its own; MELRA
records each send before it runs, runs it at most once, and decides from
evidence whether it was sent.

```bash
pnpm install --frozen-lockfile && pnpm build   # from the repository root
pnpm --dir examples/messaging-verifiers start  # the scenarios below
pnpm --dir examples/messaging-verifiers test
```

[`src/messaging.ts`](src/messaging.ts) is the part to copy. The host supplies
two functions, and gets back what to hand the kernel:

| Host supplies | Meaning |
| --- | --- |
| `send(key)` | Sends the message the host keeps under `key`, once. Throws `NotSent` when the provider refused before anything went out; any other throw means it may have gone out. |
| `lookup(key)` | The provider's own record of the message sent under `key`: `null` when it has none, a throw when it cannot be asked. |

| Kernel gets | Role |
| --- | --- |
| `send_accepted` | Required evidence: the provider returned a non-empty message id and did not bounce it. A send counts as sent on this alone, never on the call returning. |
| `send_landed` | Reconciliation: `lookup(key)` holds an unbounced message. A lookup that throws is no answer, so the task stays parked. |
| `messagingExecutor` | Runs `send`. `NotSent` becomes a plain error (`failed`: nothing went out, a new attempt may send). Anything else becomes outcome-unknown (`recovery_required`). |
| `sendRequest(key)` | The task one send is planned as. It carries the send key and nothing else. |

## The pattern

**At most once.** Each send has a key that stays the same across its attempts
and carries no content (a hash of the conversation and the reply it answers,
say). The host plans every attempt under that key; once one is
`verified_success`, a later attempt is `cancelled` with
`duplicate_attempt_prevented` and never reaches `send`.

**Evidence by message id.** The provider's message id is the evidence, and a
bounce cancels it: an accepted-then-bounced message is `partial`, not sent.
Send under a message id derived from the key, or the provider's own
idempotency key, so the provider can be asked about a message whose reply
never came back: reconciliation sees only the key MELRA sent with, since a
lost reply left no response to read.

**Park, then reconcile, instead of resending.** A timeout after the request
left, a dropped connection, a crash: the host cannot tell whether the message
went out, so the task is parked as `recovery_required`. `reconcile(taskId)`
asks `lookup`, and only the provider's answer settles it:

- it has the message: `verified_success`, with no second send;
- it has none: `failed`, and the next attempt under the same key may send;
- it cannot be reached: still `recovery_required`. Executing the parked task
  again reconciles it again; it never sends.

The recipient and the text stay in the host (here, an outbox keyed by the send
key), so they never reach MELRA's store; the task, its receipt and its
certificate name only the key and the outcome.

## The scenarios

[`src/demo.ts`](src/demo.ts) runs each against an in-memory provider that
fails the way a real one does. Every recipient and message is synthetic.

| Scenario | Statuses the host reads | Sends |
| --- | --- | --- |
| accepted with a message id | `verified_success` | 1 |
| accepted, then bounced | `partial` | 1 |
| refused before sending, then sent on a new attempt | `failed`, `verified_success` | 2 |
| reply lost, provider has it | `recovery_required`, `verified_success` | 1 |
| reply lost, provider has none | `recovery_required`, `failed`, `verified_success` | 2 |
| reply lost, provider unreachable | `recovery_required` three times | 1 |
| sent, then asked to send again under the same key | `verified_success`, `cancelled` | 1 |

Every `send` is a mutation, so planning returns an approval challenge. The demo
echoes the developer-mode phrase itself, standing for a host whose own consent
check has already passed; in enforced mode an operator approves out of band
instead.

## Licensing

This example is Apache-2.0, like everything in `examples/`
([LICENSING.md](../../LICENSING.md)). The kernel packages it embeds in-process
(`@melra/runtime-core`, `@melra/storage-sqlite`, `@melra/policy-core`,
`@melra/verifier-core`) are AGPL-3.0-only, or under a commercial license, and a
program that links them is subject to those terms; a host that only calls MELRA
over MCP, the CLI, the JSON API or the SDKs is not.
