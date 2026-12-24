# Architecture

MELRA is a local-first autonomy kernel: the layer an agent asks to change the
world through, rather than a layer that decides what to change. MCP, CLI, SDK,
loopback HTTP, and Unix-socket callers use the same task and workflow services; no interface
bypasses schema validation, policy, approval, budgets, verification, or durable
evidence.

## Responsibility boundary

There are three layers, and the dividing line is *reasoning* against *effects*.

| Layer | Owns |
|---|---|
| **LLM** | Reasoning, tool selection, planning |
| **Agent harness** | Conversation, prompt construction, model routing, semantic memory, agent personality, subagent reasoning |
| **MELRA** | Effect authorization, effect execution, durable effect state, recovery, verification, evidence, credentials and capabilities |

MELRA begins where the tool call leaves the model loop. It deliberately has no
model client, planner, or reasoning loop. Adding one would put it in competition
with the harnesses it is supposed to serve, and would make the guarantees below
depend on a model's judgement.

The consequence for code: nothing in `packages/` may call an LLM, and no
decision in the execution path may depend on model output. Evidence predicates
are deterministic by construction for exactly this reason — see
[verification levels](#verification-strength).

A corollary that decides most scope questions: MELRA never receives a goal.
"Fix the production server" requires judgement about what is broken; the model
resolves it to a bounded operation — effect `terminal.execute`, command
`systemctl restart api`, environment `production` — and that is what arrives at
the kernel.

## Effect lifecycle

Every effect, from any interface, walks the same stages. Stages in **bold** can
refuse; the rest can only record.

```text
REQUEST      a caller submits a strict, bounded operation schema
NORMALIZE    schema validation, path resolution, classification
IDENTITY     which principal asked, on whose behalf
CAPABILITY   what this principal may reach at all
PREFLIGHT    adapter capability discovery and cheap feasibility checks
RECORD       durable TaskRecord written before anything runs
POLICY       allow · deny · confirm, on effect and risk
APPROVAL     task-scoped and bound to the action digest: an exact phrase in
             developer mode, an operator's out-of-band decision in enforced mode
CREDENTIALS  the kernel acquires what the effect needs; the caller never sees it
IDEMPOTENCY  logical attempt key; a committed attempt is not re-run
EXECUTION    the adapter runs under an AbortSignal and a budget
OBSERVATION  raw adapter result, redacted before persistence
VERIFICATION the caller's predicates and the kernel's own checks decide
             success, not the adapter
COMMIT       terminal status, events, projection, certificate
RECEIPT      redacted, append-only evidence and a self-digested certificate,
             retained locally
RESULT       returned to the caller
```

`melra_plan` stops after `APPROVAL` and returns the challenge. It refuses one
that would put its caller over `maxPendingApprovals` open challenges before
`RECORD` writes anything (`too_many_pending_approvals`). So does a workflow
advance, for any step, a compensation or one asked again after expiry
included, and leaves that step for a later advance.
`melra_execute` **re-runs** `CAPABILITY` and `POLICY` before `EXECUTION`, so a
plan cannot ride a policy that has since been tightened.

`IDENTITY` and `CAPABILITY` are real stages but weak ones: the principal is a
claim the caller makes rather than something MELRA authenticates, and grants are
checked only where an operator has issued them. `CREDENTIALS` is real for HTTP:
secrets an operator configured under `policy.credentials` are injected by the
kernel at send time, scoped by host and capability, and never returned to the
caller ([P4](../ROADMAP.md#p4--credentials-and-api-effects)). Other adapters
still use the ambient process environment, so an agent that can reach the
kernel can reach whatever the kernel's process can. Its programs see less of
it: the terminal passes an allowlist, and runs each program in an OS sandbox
that cannot read MELRA's data or the login files it lists, in enforced mode and,
wherever one works, in developer mode too
([per-command sandbox](INSTALLATION.md#per-command-sandbox)); the computer
adapter's helpers start without `MELRA_PAYLOAD_KEY`, `MELRA_HTTP_TOKEN` or any
variable a credential is read from; and the browser MELRA launches and the agent
`melra launch` starts get neither of the first two (enforced mode warns while
either is set at all, since a process of the same OS user can read MELRA's own
environment). Authenticating identity is
[P2](../ROADMAP.md#p2--hard-capability-boundary) work, listed here because the
lifecycle is the contract even where the implementation is still one step.

## Effect contract

The stages above each read a field of one object. `EffectContract` is what those
fields are called together:

```ts
interface EffectContract {
  contractVersion: string;
  taskId: string;
  identity: Identity;          // who asked, on whose behalf
  capability: string;          // file.write, terminal.run, browser.click
  operation: Operation;        // the strict, bounded schema
  effect: Effect;              // read · mutate · destructive
  risk: Risk;
  target: string;
  traits: CapabilityTrait[];   // package-install, network
  forbiddenEffects: Effect[];  // limits the caller placed on itself
  postconditions: EvidencePredicate[];
  budget: TaskBudget;
  idempotencyKey?: string;
  policy: PolicyDecision;
  authorization?: ApprovalChallenge;
  metadata: { goal: string };
}
```

It is **derived from a persisted task, never supplied**. `melra_plan` returns it
alongside the record it was derived from, so what a caller reads before
approving is the same object the execution path will load. A second
input path that could describe an effect differently from the one about to run
would be a way around the approval, not a convenience.

## Identity and capability grants

`identity` is optional on a request: `{ principal, onBehalfOf }`, where
`principal` is the immediate caller and `onBehalfOf` is the chain behind it,
outermost first — organization → human → harness → parent agent. A request that
declares none is the local principal, `agent:local`. Every receipt records the
chain as one line (`organization:acme/human:dheeraj/agent:claude-code`), so a
receipt answers *who authorised this*, not only *what ran*.

MELRA authenticates exactly one link. Over loopback HTTP a client that completed
the OAuth flow ([installation](INSTALLATION.md#clients-that-let-themselves-in))
is recorded as `harness:<name>#<id prefix>` at the outermost end of the chain,
ahead of whatever the request declared — because anything a client names, a
session or a subagent, is inside it and never above it. Every other link is a
claim the layer above makes, worth exactly what that layer's own boundary is
worth, which over stdio is nothing. The same caller is recorded on each task
and workflow run it plans (and on a run's steps), and every tool that takes a
task, receipt or run id refuses another authenticated client with
`task_belongs_to_another_client` or `workflow_belongs_to_another_client`; the
operator (the standing token, stdio, the CLI) is refused nothing, and the JSON
API answers only the operator's token. Enforced mode
([P2](../ROADMAP.md#p2--hard-capability-boundary)) is where the rest of the
chain becomes fact rather than claim.

`policy.capabilities` turns that identity into bounded authority. Each grant
names a capability pattern, the effects allowed under it, a target pattern, the
holder, and optionally `validUntil` and `policyVersion`. An empty list — the
default — means no narrowing. A non-empty list is a closed world, checked before
any allowlist: authority comes first, because the allowlists describe what a
grant holder may do, not whether they hold one. A grant is matched against the
immediate principal, which is a link the caller declares, so it narrows what a
cooperating caller can reach rather than standing between it and the effect.
Its patterns, a credential's `hosts` and `capability`, and `url_matches` share
one `*` match, `wildcardMatch` in `@melra/receipt-schema`, which runs in time
linear in its input, as the secret patterns do, so a value a caller chooses
cannot hold the event loop there.

## Execution boundaries

```mermaid
flowchart LR
    Client["MCP · CLI · SDK"] --> Command["Strict command schema"]
    Command --> Plan["Preflight and durable plan"]
    Plan --> Policy{"Policy decision"}
    Policy -->|deny| Blocked["Policy blocked"]
    Policy -->|allow or exact approval| Task["Governed task attempt"]
    Task --> Adapter["File · terminal · browser · computer · HTTP · memory · system"]
    Adapter --> Verify["Independent verifier where available"]
    Verify --> Evidence["Receipt and certificate"]
    Evidence --> Event["Workflow event + projection"]
    Event --> Client
```

A command requests a transition. Accepted workflow transitions append events
and update the current projection in one `BEGIN IMMEDIATE` SQLite transaction.
Events are the ordered facts; the projection serves status reads; snapshots
accelerate replay at checkpoints but do not replace event history.

Planning never executes an adapter. Task execution re-evaluates policy and
revalidates an approval against the current action digest immediately before
the effect.

Unsafe-local mode removes the `Policy` diamond and the runtimes' confinement, leaving
the rest of the chain intact: tasks are still planned, executed, verified against
whatever evidence the caller declared, and receipted. It is implemented by
short-circuiting `evaluatePolicy` to `allow` and by rooting the file runtime,
terminal runtime, and verifier at the filesystem root instead of the workspace —
not by adding bypass branches to the confinement code, which keeps exactly one
behaviour. See [unsafe-local mode](INSTALLATION.md#unsafe-local-mode).

## Durable storage

MELRA uses `<MELRA_HOME>/melra.sqlite` in WAL mode. Schema migration version
`1` adds the durable workflow and payload tables.

| Table | Authority |
|---|---|
| `schema_migrations` | Applied durable-schema versions |
| `tasks` | Redacted task projections |
| `task_payloads` | Encrypted exact task requests and optional results |
| `receipts` | Redacted action evidence |
| `certificates` | One terminal execution certificate per task |
| `certificate_history` | Each certificate a later one replaced |
| `certified_tasks` | Each task that has had a certificate |
| `memories` | Scoped, redacted local memory |
| `workflow_definitions` | Redacted immutable workflow definitions |
| `workflow_payloads` | Encrypted exact workflow definitions by version |
| `workflow_runs` | Current workflow projections and state versions |
| `workflow_events` | Append-only aggregate events with unique sequence |
| `workflow_snapshots` | Validated checkpoint projections |
| `idempotency_commits` | Unique committed logical task attempts |
| `approval_decisions` | Operator approval decisions, one per challenge |
| `approval_terms` | The terms each decision was made under (usable until, policy digest, mode), one per decision |
| `approval_auth` | Under a step-up rule, each press that counted on a decision (how it was made, its session time, the gate and, in shadow, the code it would have given), with a keyed digest |
| `approval_denials` | Operator denials with their reason and note, one per challenge |
| `refusals` | Answers refused for their channel or for not matching, one per task or run and code |
| `capability_usage` | Capability grant draws, one per grant and task |
| `status_changes` | Each status a task or run entered, for `melra watch`; written by triggers, a feed rather than evidence, so not chained |
| `record_chain` | One link per sealed record, in order: the record, its digest and the link |

Migration `7` makes the records an effect leaves append-only, with triggers
that refuse a write with `record_append_only`:

- `receipts`, `workflow_events`, `approval_decisions`, `capability_usage`,
  `idempotency_commits`, `certificate_history` and `certified_tasks` refuse any
  `UPDATE` or `DELETE`, and an insert that names a stored row's rowid. An insert
  under a stored row's key is refused in `receipts` and `workflow_events`, and
  ignored in `certified_tasks` and the three that MELRA writes with `INSERT OR
  IGNORE`, so a repeat there still changes nothing. That closes `INSERT OR
  REPLACE`, which removes the row it collides with without firing that row's
  delete trigger.
- `certificates` refuses any `DELETE`; an insert or update that would take
  another certificate's rowid, id or task; a second insert for a task, which
  only a `REPLACE` makes; and an update that moves a certificate to another
  rowid or task. What is left is how every version of MELRA replaces a
  certificate when a task is judged or settled: an upsert on the task that
  updates its row in place. Each row an update replaces is kept in
  `certificate_history`.

The triggers live in the database, so they bind every process that writes it,
an older MELRA sharing the home included; no version has ever needed to change
or remove these rows, or to write a certificate any other way.

Migration `8` adds `approval_denials` and `refusals`, with the same triggers:
no `UPDATE` or `DELETE`, no insert on a stored rowid, and an insert under a
stored key ignored. A deny writes its row in the same transaction as the
compare-and-set that cancels its task, which also writes the task's `denial`,
so a deny that loses that race records nothing. A refusal is keyed by its task
or run and its code, so the first is kept and repeats add nothing: the table
grows with the tasks and runs there are, never with how often an answer is
sent. It holds the code, the mode, the sender's declared principal, the client
its transport authenticated, if any, and the time, and nothing that was sent.
A refusal inside a transaction is recorded after that transaction rolls back.
Only versions with migration `8` write either table, and read-only observers on
a home no such version has opened read none.

The triggers catch bugs, stray scripts and naive edits. They do not stop a
new row being added, or a certificate being updated in place, though the one
replaced is kept, and anyone who can write `melra.sqlite` can drop a trigger
and then change anything. A certificate's `digest` covers its own fields,
naming its receipts by id only, so it shows that a certificate is consistent
with itself, not that MELRA wrote it.

Migration `9` makes those records tamper-evident with `record_chain`. Every
receipt, every version of a certificate (the current one in `certificates`,
each one it replaced in `certificate_history`), and every workflow event,
approval decision, approval denial, refusal, grant draw and idempotency commit
gets one link: a sequence, the record's table and key, the SHA-256 of the
columns it was written with as canonical JSON, the link before it, whether a
start or sweep sealed it rather than the write (`swept`), and the link itself,
an HMAC-SHA256 of the link before, that digest and `swept` under a key
derived from the payload key with a label of its own
(`melra:record-chain:v1`). The link is written in the transaction that
writes the record, under SQLite's write lock, and both the sequence and the
record it names are unique, so processes sharing a home extend one chain.
`record_chain` is append-only under the same triggers.

`melra audit verify` walks the chain from the database opened read-only,
with the payload key, and fails, naming the first, on a sealed record changed
or removed, a link missing, moved or not made with the key, and a row of
those tables no link seals. It also counts the swept links, and names the
first that follows a link sealed when written (`late`), without failing,
since an older MELRA writing beside this one leaves those at every start or
sweep. A removed tail, the newest records taken out with their links, leaves a
shorter chain that still verifies; `melra audit head` prints the last link
for the operator to keep where MELRA cannot write, and `--head
<sequence>:<link>` fails unless the chain still passes through it (see
[verify the records](INSTALLATION.md#verify-the-records)).

What it does not cover: task rows and workflow runs, rewritten as a task or
run moves, are not chained, nor are snapshots, definitions, sealed payloads,
memories or `certified_tasks`; the certificates and events those rows lead to
are. Nor is `certificate_history.replaced_at`, the time a version was
replaced, which the trigger adds after the version was sealed. Anyone who can
write `melra.sqlite` can, without the key, remove a record's link and every
later one, or the whole chain, and change or remove the records from there;
a start or sweep seals what is left again, as it then is, so the chain
verifies, those links marked swept and, after one sealed when written, late.
Whoever holds `payload.key`, in a single-user deployment anyone running as
MELRA's user, can rebuild the whole chain with no mark. A head kept from
after the record was sealed shows both. An older MELRA sharing the home
writes its records without links, and the next process of this version to
start on the home — or its periodic recovery sweep while running — seals them
(`sealRecords`), with any row anyone else inserted meanwhile, so the chain
shows that a record has not changed since it was last sealed, not who wrote it.
Until then `melra audit verify` reports them as `unsealed_rows`.

Workflow creation persists the redacted definition, encrypted definition,
initial projection, and first two events atomically. Later transitions use
compare-and-swap on `state_version`; stale writers fail with
`workflow_state_conflict`.

## Encrypted executable payloads

Exact task requests, task results, and workflow definitions are canonicalized
and sealed with AES-256-GCM. A random 96-bit IV is used for every envelope.
Authenticated additional data binds ciphertext to its task or workflow
identity, version, and purpose, preventing record substitution.

The 256-bit key comes from one of two sources:

- `MELRA_PAYLOAD_KEY`, encoded as canonical base64url; or
- `<MELRA_HOME>/payload.key`, created atomically with mode `0600` inside a
  mode-`0700` data directory, and only while the database holds no sealed
  payloads. A start without `MELRA_PAYLOAD_KEY` that finds sealed payloads and
  no key file is refused with `payload_key_missing` rather than given a new key
  that could open none of them.

The file is the supported source in enforced mode: any process running as the
same OS user can read MELRA's environment, so a start there with
`MELRA_PAYLOAD_KEY` (or `MELRA_HTTP_TOKEN`) set warns, and so does
`melra doctor`. The file's bytes are decoded without becoming a string and
cleared once read.

On Unix, an existing key with group/other permissions is rejected. Symlinks and
non-regular key files are rejected. A key from either source that cannot open
the one sealed payload a start samples is refused with `payload_key_mismatch`,
so a start on a home sealed under one key never seals under another. The check
runs only at start: two processes that both start on a home with nothing sealed
yet, one with `MELRA_PAYLOAD_KEY` and one without, which creates `payload.key`,
both pass it and can then seal under different keys, and a home already split
between two keys, by that or by an earlier release, is caught only for a key
that misses the sampled payload. Give every process on a home the same key.
Losing or changing the key makes existing payloads unreadable. MELRA does not
escrow or recover keys.

Status, events, logs, receipts, and certificates contain redacted projections,
not executable plaintext. A field that holds content, typed values, headers,
environment, terminal output or a credential is replaced whole. Free text a
record exists to show (a goal, a command's arguments, a judgement's rationale,
an answer to a prompt) keeps its words and loses only recognisable secrets:
the `SECRET_PATTERNS` shapes, and in a command's arguments also the values of
credential-named flags, `-u user:pass`, `-pPASSWORD`, credential-named
assignments, auth headers and a URL's userinfo. So a secret of no recognisable
shape in a goal is stored. `MELRA_HOME` still contains sensitive encrypted
material and must not be committed or publicly synchronized.

## Workflow model

A definition is an immutable, versioned DAG with at most 500 nodes. Node IDs
are unique; dependencies must exist; self-dependencies and cycles are rejected
before persistence. Every nested task is capability- and policy-preflighted
before the workflow is accepted, and a `condition`, `until` or `delegation`
check no registered verifier can ask (`evidence_verifier_unavailable`), or on a
file path outside the workspace (`evidence_path_outside_workspace`), is refused.
In enforced mode so is one read from a host `allowedDomains` admits only
through `"*"` (`workflow_check_unlisted_host`), at planning and again before an
advance asks it, since a run planned in developer mode can be advanced by an
enforced process.

| Node | Implemented semantics and bounds |
|---|---|
| `operation` | One governed task request |
| `approval` | Plans the target operation and pauses for its exact scoped challenge; a node over a step the policy would run with no challenge is refused at plan and again at advance (`workflow_approval_target_not_gated`), except in unsafe-local mode, which lifts every approval |
| `condition` | Re-verifies a persisted source result, then executes at most 50 requests from the selected branch |
| `parallel` | Executes 2–20 independent branches concurrently, each with 1–50 sequential requests |
| `bounded_loop` | Executes 1–50 body requests for at most 100 iterations and may stop on a persisted predicate |
| `checkpoint` | Emits `workflow.checkpoint_saved` and stores a validated snapshot |
| `compensation` | Runs a governed compensating request after its verified target is followed by a step that fails or is denied |
| `human_input` | Blocks in `awaiting_input` until `advance` supplies a value within `maxLength` and, where declared, within `choices`; its `workflow.node_changed` event records who answered (`answeredBy`), the `channel` and `answeredAt`. Any valid answer completes the node: no later node reads it or branches on it. With `answeredBy: "operator"` an enforced kernel takes the answer only from `melra workflow advance --input`, out of band, and refuses one the agent sends (`workflow_input_in_band_refused:<node>`) |
| `delegation` | Blocks in `awaiting_input` until an outside worker reports back; the node's own `requiredEvidence` decides the outcome |

The total definition limit is 500 nodes; each node may declare at most 100
dependencies. A task budget allows at most 100 steps, 900 seconds, and 10 read
retries. Mutations are never automatically retried.

A delegate reporting "done" is not evidence. A `delegation` node that declared
predicates and whose predicates fail is `failed`, exactly as an `operation`
node would be.

A check whose provider did not answer is not a "no". When a `condition`'s
predicate, a `bounded_loop`'s `until` or a `delegation`'s evidence comes back
`inconclusive` (a 503 or 429, a 401 or 403, a redirect, a refused destination,
a body cut at the size cap, no connection), nothing is decided: `advance`
records the other nodes and fails with `workflow_check_inconclusive:<node>`.
The condition stays `pending` and runs neither branch, the loop stays `pending`
with the iterations it ran, and the delegation stays `awaiting_input` and keeps
the report it was sent; each names the check it waits on as its `error`, by
type and source (a URL without its query, which can carry a token), so status
shows what the run waits on. Every later `advance` asks again, and one still
unanswered writes nothing, however the provider words its failure. A definite
no among several items decides even while another is unanswered. A provider
that never answers holds the run there; `workflow cancel` ends it, and does not
compensate, so effects already done stay done. A check the kernel refuses to
ask (an `unanswerable` item: a URL `{{token}}` its source result cannot fill, a
verifier gone since planning, a reserved path) is refused again of the same
result, so a `condition` or `delegation` fails
(`workflow_check_unresolvable:<node>`) and the run unwinds. A loop's `until`
asks of each iteration's new result, so it reads such a check as a no and runs
the next iteration, up to `maxIterations`. Either way the call fails, but a
`condition` under which an advance that lost its commit already ran a step
whose outcome is unknown neither waits nor fails: it halts on that step
(`recovery_required`, as after a restart), so nothing unwinds past it. In an
enforced-mode process a check that would read from a host only `"*"` admits is
refused at planning and again when an advance reaches it
(`workflow_check_unlisted_host`): nothing is asked, the node stays pending, a
loop runs no iteration and the run neither unwinds nor completes, so every later
advance refuses again until the policy names the host or `workflow cancel` ends
the run.

A `condition` takes one branch, once. A branch with a committed step is the
one taken, even when the advance that took it lost its commit (a pause landed
while it ran); then the branch the run recorded; only then the predicate. An
advance that lost its commit can have left tasks on the branch not taken:
its challenges are cancelled when the branch is decided, or by `workflow
cancel` before then, so none is approved later. One there that may have had
an effect (it verified, its evidence did not hold, or its outcome is unknown)
halts the run as `recovery_required` with
`workflow_condition_branch_conflict:<node>`, rather than run the other branch
beside it. One that did not happen counts for nothing: its adapter reported it
failed, it ran out of budget, or it was cancelled or refused by policy. So a
halted run moves on once the tasks it names are reconciled as never applied.
Only a step whose outcome is unknown can be reconciled. One that took effect,
whether it verified or its evidence did not hold (`partial`), stands, and the
run stays halted: the operator inspects what that branch did, undoes it by
hand, then ends the run with `workflow cancel`, which compensates nothing, so
what earlier steps did is undone by hand too where it should not stand. A
restart before the condition is decided reads a step such an advance ran
whose outcome is unknown as the condition's own, so it halts the run there,
as any other step's does, rather than let a failed sibling unwind past it.
When such a step took effect but its evidence did not hold (`partial`) and a
sibling failed, the run stays `running` with compensations parked until the
condition is decided, and a conflicting answer halts with
`workflow_condition_branch_conflict` (#331).
Anything else such an advance left waits for the next advance to decide, so
the run halts or moves on the same with or without a restart. `workflow
cancel` cancels whatever a lost advance left planned or
waiting for approval under any of the run's steps, not only the tasks the run
names, and cancelling an already cancelled run sweeps again. Tasks are
cancelled, the run's own and the leftovers, only once the run's cancel is
recorded, so a cancel that fails leaves every challenge as it was rather than
read as a denial by the next advance; one that fails after it is reported, and
cancelling again finishes the sweep. A run whose definition can no longer be
opened is still ended, but nothing is swept.

## Workflow state and events

Workflow statuses are:

```text
draft → planned → running → verified_complete
                  ↘ awaiting_approval
                  ↘ awaiting_input
                  ↘ paused        (operator, resumable)
                  ↘ suspended     (operator, resumable)
                  ↘ recovery_required
                  ↘ failed
                  ↘ cancelled
```

`paused` and `suspended` are entered by the operator commands `workflow pause`
and `workflow suspend`, or by `melra_workflow_control`, and left by `workflow
resume` (or that tool's `resume`); an `advance` against either is refused
rather than queued, and so is `melra_execute` on one of the run's step tasks
(`workflow_halted:<status>`), in every mode. Each halt and resume event records
its `actor` (`cli:<name>`, the OAuth client's principal, or `agent`), `operator:
true` when an operator acted, and `channel`, `out_of_band` only for an operator
in an enforced process. Until a resume lifts an operator's halt, an enforced
kernel lets only an operator resume the run (`workflow_resume_needs_operator`),
whatever mode the process that halted it ran in; an operator's halt on a run
the agent had already halted the same way is still recorded. The agent may lift
a halt only it made, and in a developer-mode kernel any halt. A pause, suspend
or resume and `workflow cancel` take the run's lease for the moment they write,
as recovery does, so none lands under an advance, whose commit would then fail
and leave the effects it ran out of the run: while an advance holds the lease,
in any process, each is refused with `workflow_lease_held` and changes nothing,
so retry once it returns. An advance whose lease lapsed (it stalled, as across a
laptop's sleep) is taken over: it stops with `workflow_lease_lost` before its
next step. A halt or resume leaves its expired lease in place, so whoever
advances the run next recovers it first; a cancel, which ends the run for good,
recovers it itself before cancelling it, reading each step's tasks under its
keys, so what that advance (or one that died holding the lease, or lost its
commit) ran is recorded on the cancelled run, and a task still running there is
cancelled as the run's own. Its step is recorded as still in flight
(`recovery_required`, `task_still_in_flight`), not as cancelled: in another
process, or one that died mid-effect, the effect may still land. One running in
this process is recorded as it ended (cancelled, or done all the same) once it
stops, tried again while another holder has the run's lease, and cancelling the
run again records any such step whose task has since ended, in any process. The
public schema also reserves `partially_complete`, which no command enters today.

`cancelled` is entered only by `workflow cancel`. A step whose task is denied
before it runs (`melra approve --deny`, the console's Deny, or
`melra_task_cancel` on a task still planned or waiting) did not happen, so its
run is `failed`, as for a step that failed, and unwinds (see
[Sagas across providers](#sagas-across-providers)), unless another step's
outcome is unknown. Cancelling a step that is already running aborts it, and
its outcome may then be unknown (`recovery_required`). A step whose record and
effects disagree, cancelled as a duplicate of an attempt that committed or
still running or verifying, makes the run `recovery_required` until recovery
settles it. Recovery runs whenever the runtime starts: `melra serve` (each stdio
session is one), any `melra workflow` command, `approve`, `run`, `console`,
`inspect`, `export` and `demo`. `status`, `tasks` and `watch` only read the
store.

Implemented event types are:

- `workflow.created`;
- `workflow.status_changed`;
- `workflow.node_changed`;
- `workflow.checkpoint_saved`;
- `workflow.recovered`;
- `workflow.recovery_required`;
- `workflow.paused`;
- `workflow.suspended`;
- `workflow.resumed`;
- `workflow.cancelled`.

Sequences start at one and increase without gaps per workflow. Event replay
rejects duplicate, missing, reordered, or corrupt history. A corrupt snapshot
may be ignored only when full event replay succeeds.

## Restart, uncertainty, and concurrency

At startup, task recovery runs before workflow recovery and before any public
interface is served.

- Planned and approval-waiting payloads remain executable after restart. A
  task's row and its sealed request commit in one transaction, so a failed
  write leaves neither, never a task that cannot run.
- Interrupted reads return to `planned` and may retry within their original
  budget and idempotency identity, unless the read had already verified and
  committed its key: then it recovers as `verified_success`
  (`committed_before_interruption`) and is not run again. A read that ran on
  an approval spent that yes when it was dispatched: interrupted, it parks as
  `recovery_required` (`approval_consumed`), which `execute` and `reconcile`
  leave as it is, so running it again takes a new plan and a new yes.
- A mutation in `verifying` may become `verified_success` only when all
  required predicates are independent filesystem observations
  (`file_exists`, `file_absent`, or `file_hash`) and its
  [kernel checks](#kernel-checks) hold when observed again.
- Other interrupted mutations enter `recovery_required`; MELRA does not repeat
  them automatically.
- After verification, everything that records a task's outcome (its
  idempotency commit, its grant's draw, its receipt, its status and its
  certificate) commits in one transaction, so a crash leaves the task as it
  was during verification or finished, never with part of its outcome.
- A verified task committed before its workflow projection is repaired from
  persisted task evidence and recorded as `workflow.recovered`.
- A run recovery finds as it was left, such as one planned and never advanced
  or one stopped between two advances, is not rewritten: it keeps its status
  and records no event. A `recovery_required` run an advance parked without
  naming why is the exception: the next start names it, recording one
  `workflow.recovery_required`.
- An advance whose commit failed leaves the run naming none of the tasks it
  planned or ran. The next advance takes each step's task up by its
  idempotency key, as recovery does: the one committed, else the one
  recovery prefers of every task under the key (a verified one, then the
  newest attempt). So an `operation`, `approval`, `parallel` branch,
  `bounded_loop` iteration or `compensation` offers the challenge such an
  advance left again rather than a second one beside it, a step that
  verified, took effect but failed its evidence (`partial`), has an unknown
  outcome or is still running is never run again, and one that failed, ran
  out of budget, was refused by policy or was denied stays so, and the run
  unwinds as it would have. A step is planned afresh only when its key holds
  no task at all; a challenge that expired is still asked again, as a later
  attempt that the next advance prefers. A loop such an advance carried into
  its next iteration goes on there without asking `until` again of the
  iteration before. The tasks under a key are found by an index on
  `idempotencyKey` (migration 6), not by reading every task, and recovery
  (at startup, in the sweep, for a parked step and in a cancel) finds each
  step's tasks the same way.
- Idempotency keys bind workflow, node, iteration, branch, and canonical
  request. SQLite rejects a second committed attempt.
- Competing advances for one workflow are serialized inside a server process.
  Concurrent independent branches remain parallel.

A task leaves `planned` or `awaiting_approval` by a compare-and-set on its
status, so of an execute and a deny (`melra approve --deny`, the console,
`melra_task_cancel`) in different processes, or of two executes, exactly one
moves it. The execute that loses is refused with `task_not_executable:<status>`
before its adapter runs; the cancel that loses returns the task as it now
stands, which `melra approve --deny` reports with exit 1 and the console as
`task_not_cancellable:<status>`.

Multiple MELRA server processes may share one `MELRA_HOME`. Advancing a workflow
takes an expiring SQLite lease before any adapter runs, so a second process is
refused with `workflow_lease_held` rather than starting duplicate side effects.
The advance renews that lease before each step it starts and before it commits.
One that stalled long enough for another process, or an operator's halt or
cancel, to take the run over fails with `workflow_lease_lost` instead, starting no further step and committing
nothing; advancing again carries on from wherever the other process left it.

Recovery touches only work whose process is gone. The process that starts a
task records itself as the task's owner and holds an exclusive lock on a file
named for it in `melra.sqlite-owners/`; the operating system releases that lock
however the process ends. Recovery claims a task only when its owner's lock is
free, with a compare-and-set so two recoverers cannot both take it, and touches
a workflow run only under that run's lease and only once none of its tasks is
still running. A running runtime sweeps every 30 seconds for work left by a
process that died after it started; the same passes also cancel standalone
approval challenges that expired unanswered, with error `approval_expired`, so
the agent re-plans (`#462`). An advance that finds an expired lease
recovers the run before taking it over, so it never plans again a task the dead
advance already started. A process also retakes its own task when nothing in it
is still working on that task, for example after the task's last write failed.
The next process to take a lock removes the lock files that dead processes left.

The file runtime and the verifier refuse MELRA's own database files, the lock
directory, and `payload.key`, even when the workspace contains the data
directory. On POSIX, opening and closing one of those files in the server
process would drop that process's locks on it.

## Public interfaces

MCP is one way into the kernel, not the definition of it. Every interface
below enters the same runtime, takes the same policy decision, and writes the
same durable record; none of them is a shortcut past a stage of the lifecycle.

| Interface | Transport | Intended caller |
|---|---|---|
| MCP | stdio | An MCP client spawning the server as a subprocess |
| MCP | Streamable HTTP on loopback | A client that cannot spawn processes |
| MCP and JSON API | Streamable HTTP on a mode-`0600` Unix socket | A sandboxed harness on the same host, as its only door |
| CLI | argv | Humans, scripts, CI |
| TypeScript SDK | stdio subprocess, or a running server over loopback HTTP or the Unix socket | Node applications and custom harnesses |
| Python SDK | stdio subprocess, or a running server over loopback HTTP or the Unix socket | Python applications and custom harnesses |
| JSON API | loopback HTTP or the Unix socket, read-only, the operator's token only | Consoles and dashboards |
| Approval console | `melra console`: its own loopback HTTP server, no MCP endpoint | An operator approving or denying in a browser tab paired with it |

Every MCP transport builds its server with `createMcpServer`, which spends each
tool call from its caller's token bucket (`maxCallsPerMinute`, one per caller
in each server process, shared by its sessions there) before the tool runs,
harness tools included. The CLI's operator commands use the runtime directly
and are not counted.

The MCP surface is exactly twelve tools:

| Task tools | Workflow tools |
|---|---|
| `melra_capabilities` | `melra_workflow_plan` |
| `melra_plan` | `melra_workflow_advance` |
| `melra_execute` | `melra_workflow_status` |
| `melra_task_status` | `melra_workflow_cancel` |
| `melra_task_cancel` | `melra_workflow_control` |
| `melra_receipt` |  |
| `melra_task_judge` |  |

The CLI exposes `workflow plan`, `workflow advance`, `workflow inspect`,
`workflow cancel`, and the operator halts `workflow pause`, `workflow resume`,
and `workflow suspend`; `tasks`, `watch`, and `status` read the local database
read-only, with or without a server running. `approve` and `console` record an
operator's decision through `TaskController.decide`, the first in a terminal
and the second in a browser tab; the server an agent connects to has no route
that does. `workflow advance --input` answers a `human_input` node as the
operator, which in enforced mode is the only way to answer one whose
`answeredBy` is `operator`. The TypeScript and Python SDKs call the same
workflow tools and do not implement a second execution engine.

## Packages

Kernel services own the guarantees. Reference effect adapters are replaceable
implementations that must pass through those services to reach anything.

| Kernel service | Responsibility |
|---|---|
| `@melra/protocol` | Strict task, workflow, event, approval, and MCP contracts |
| `@melra/runtime-core` | Task execution, workflow transitions, recovery, and replay |
| `@melra/policy-core` | Allow/deny/confirm policy and approval validation |
| `@melra/storage-sqlite` | Transactional local authority |
| `@melra/verifier-core` | Deterministic evidence evaluation |
| `@melra/receipt-schema` | Canonical receipts, certificates, hashes, and redaction |
| `@melra/memory` | Operational memory: scoped local retrieval, lifecycle, redaction |
| `@melra/server` | Runtime composition and the MCP/HTTP/Unix-socket transports |

| Reference effect adapter | Effects it can perform |
|---|---|
| `@melra/file-runtime` | Root-confined filesystem operations |
| `@melra/terminal-runtime` | Shell-free process and background-job control, each command in a per-command OS sandbox (Seatbelt, bubblewrap, or another account) where one is on |
| `@melra/browser-runtime` | Isolated Playwright browser execution |
| `@melra/computer-runtime` | Typed local computer-use adapters |
| `@melra/http-runtime` | One bounded HTTP request, pinned to a checked address |

`@melra/sdk` is a client of the kernel rather than a part of it.

`@melra/memory` is operational memory — what MELRA knows about its own
effects. Semantic memory about the *user* (preferences, project context,
conversation) belongs to the agent above and is deliberately out of scope.

## Verification strength

Success is decided by evidence, never by the adapter's own report. How much a
piece of evidence is worth depends on where it came from, and MELRA states that
rather than flattening it into a boolean:

| Level | Name | What it is | Example | Shipped |
|:--:|---|---|---|:--:|
| 0 | **Execution** | The adapter's own report | exit code `0`, HTTP 200, no exception | ✓ |
| 1 | **State** | MELRA re-reads the target itself | `file_exists`, `file_hash` re-reading the workspace | ✓ |
| 2 | **Independent** | A different channel to the same fact | `http_resource_matches`: execute via `POST /refund`, verify via `GET /refund/:id` | ✓ |
| 3 | **Semantic** | A judgement about meaning | "the summary is accurate" | posed, recorded and answered from outside with `melra_task_judge` or `melra judge` (#54); **probabilistic** |

Execution evidence is the weakest: it says the call returned, not that the world
changed. Independent verification is much stronger precisely because the channel
that performed the effect is not the channel that confirms it.

Every evidence item on a certificate carries its level in a `strength` field, so
a caller reading a receipt can tell the actor's own word from the world's
answer without knowing the predicate table by heart. The level is **derived from
the predicate type** by `evidenceStrength()` in `@melra/receipt-schema` and
stamped once in the verifier — never declared by the caller, because evidence a
caller could label `independent` itself would prove nothing. An unrecognised
type — an older receipt, or a predicate added without a decision in that table —
reads as `execution`, the weakest claim, rather than silently borrowing a
stronger one.

Semantic verification is labelled probabilistic wherever it appears (strength
`semantic`), and is never the deciding evidence for a destructive effect: one
whose evidence has a `semantic` predicate but nothing at the state or
independent level is refused at planning (`semantic_only_destructive`). The
kernel never answers the question itself. A task waits in `waiting_user` for a
verdict from outside, and settles closed when none comes: `recovery_required`
for a change, `partial` for a read. A waiting task is not interrupted work, so
restart recovery leaves it alone; the startup pass and the 30 s sweep settle one
past its expiry. A verifier that guesses is useful; a verifier that guesses
while presenting itself as proof is worse than none.

### Kernel checks

The caller writes `requiredEvidence`, so a weak predicate (`file_exists` after
a write) proves little. Where the request itself fixes the end state, the
kernel derives its own checks at planning (`kernelChecksFor` in
`@melra/verifier-core`) and makes them after the effect, whatever was declared:

| Operation | Kernel check |
|---|---|
| file `write` | `file_hash`: the file holds exactly the bytes the content decodes to, in either encoding |
| file `mkdir` | `directory_exists`: a directory is there, through links |
| file `delete` | `file_absent` |
| file `move` | `file_absent` on the source and `file_present` (any entry, by `lstat`) on the destination; not its content, which the request does not name |
| memory `delete` | `memory_absent`: no record with that id in that scope |

Nothing is derived for a memory `put`, whose stored copy is redacted, may get
an id the adapter mints and may be compacted or evicted at once, nor for a
memory `clear`, nor for terminal, browser, HTTP or desktop effects, whose
intended end state the kernel cannot know from the request; there the caller's
predicates are the only evidence. Checks are listed as `kernelChecks` on the
plan response and the task record (a task an earlier version planned is checked
all the same, from its sealed request, without the list) and recorded as
`kernelEvidence` on the receipt and the certificate, apart from the caller's
`evidence`, and the certificate's digest covers them. A failed one makes the
task `partial`, as a failed declared check does, and one MELRA cannot make
fails: a write to a file MELRA cannot read back, such as one kept write-only,
ends `partial`. They are made wherever `requiredEvidence` is checked: after the
adapter returns, and when recovery observes an interrupted change again. A
reconciliation is held to them too: one whose predicates hold while a kernel
check fails leaves the task `recovery_required`
(`reconciliation_kernel_check_failed`). It has no move result to read, so on a
disk that ignores case a move that only changed the case of a name stays parked
there. On such a disk a move that only changes the case of a non-ASCII letter
in the name of a file with another hard link ends `partial`: MELRA folds only
ASCII letters, as every such disk does, so it cannot tell that the old
spelling now reaches only the renamed entry. They do not count toward the evidence a mutation must declare, are not
part of the effect contract an approver is shown, since they only narrow what
counts as success, and run in every mode, unsafe-local included. A write's hash
is masked on the stored task and in every stored item, as its content is.

## Execution guarantees

Distributed systems did not become easy because an LLM is calling them. MELRA
states which guarantee an effect actually carries rather than implying
exactly-once everywhere:

| Guarantee | Meaning | Where it applies today |
|---|---|---|
| `read-only` | No state change; safe to retry | Reads, which are the only retried effects |
| `at-most-once` | Executed zero or one times; never retried | Every mutation and destructive operation |
| `at-least-once` | May execute more than once; the effect must tolerate it | Not used |
| `provider-idempotent` | Exactly-once because the provider accepts an idempotency key | Not derived yet: the HTTP adapter sends `Idempotency-Key`, but MELRA cannot check a provider honours it |
| `reconciliation-required` | Outcome may be unknown; settled by re-reading the provider rather than re-running | A request that declared `reconciliation` predicates, and interrupted mutations without independent file evidence |
| `compensatable` | Undone by a declared inverse effect | Not derived on a single task yet; `compensation` workflow nodes provide the inverse |

The plan publishes the value as `contract.executionGuarantee` and the receipt
repeats it, so a caller learns a write will not be retried *before* it approves
one, and an auditor reads the promise beside the outcome. It is derived from the
classified effect and never accepted from the caller — a caller that could
declare its own `POST` `provider-idempotent` would have bought itself a retry it
is not entitled to. The executor asks the guarantee rather than re-deriving the
rule, so the published promise and the retry loop cannot drift apart.

`reconciliation-required` is the one value a caller influences, and only by
giving MELRA more to work with: declaring `reconciliation` predicates does not
buy a retry — the effect still runs at most once — it says how an outcome MELRA
could not observe should be settled. That is a different promise from
`at-most-once`, which says the effect ran zero or one times without saying
which, so the plan states it separately.

Beside it, every receipt carries `mode` — `developer` or `enforced`. It says
nothing about the request; it records the deployment the operator declared for
the kernel that ran the effect; it is not evidence that no other path existed.
That is not recoverable after the fact, so it is written at the same time as
the outcome rather than left for an auditor to infer. Beside `mode`, a kernel
that ran commands in a per-command OS sandbox names it in `sandbox`
(`seatbelt`, `bubblewrap`, `uid`), and one that `if-available` (developer
mode's default, or the policy file's) let start without one says `none`; the
task records it in the same save as `mode`, so a receipt recovery writes later
still says it.
See [deployment modes](INSTALLATION.md#deployment-modes).

`policyDecision` names the policy as well as the outcome: `policyVersion`, the
label the operator wrote, and `policyDigest`, `sha256:` and the SHA-256 of the
policy file's bytes (`default:<version>` with none), which `loadPolicy` takes
once as it reads the file. The label can stay put across an edit; the digest
cannot. It covers those bytes only. Keys the file leaves out take the running
version's defaults. The workspace root comes from `MELRA_WORKSPACE`, else a
`MELRA_POLICY` file's `workspaceRoot` (relative to the file), else the current
directory (a policy file's `workspaceRoot` can also only narrow it to a folder
inside), and is in neither the digest nor the receipt. The mode and unsafe-local
overrides are recorded on their own. A digest and the MELRA version that ran it
therefore name a policy, except that a server `melra launch` starts leaves
`node`, `npm`, `npx` and `pnpm` out of the defaults under the same digest.
`melra_execute` re-evaluates policy, so the
receipt carries the digest the effect ran under, not the one it was planned
under, and the certificate repeats it.

A receipt for an approved effect also says who approved it and how:
`policyDecision.approval` holds the `channel`, the `approver`, when they decided,
and `renderDigest`, a keyed digest of the effect contract they were shown. An
echoed phrase is `in_band` with approver `phrase`, because anything that can
read the task can read it. A decision recorded through an operator surface
(`TaskController.decide`, which `melra approve`, `melra run`'s prompt and
`melra console` call; the approver reads `cli:<name>` or `console:<name>`) is
`out_of_band` only in enforced mode, and is bound to the render: a request that
changed after it was shown cannot run on it.
Decisions live in their own insert-once table, and one made before the
challenge expired stays usable for a TTL after it was made: the TTL in force
when it was made, stamped beside it in `approval_terms` (migration `10`,
append-only and chained like the decision), or a shorter one in force at
execute. A TTL raised later does not lengthen a yes already given. The terms
also name the policy digest and mode the decision was made under, and a
kernel running another refuses it with `approval_policy_changed` (a workflow
node reads it as no decision), so the operator's shell and the server must
load the same policy file. A decision an older MELRA recorded, with no terms,
is judged by the current TTL and policy. Under an
[`approvalStepUp`](INSTALLATION.md#verify-again-step-up-and-session-age) rule,
each press that counted is also stamped beside the decision in `approval_auth`
(migration `11`, append-only and chained): how it was made (`via`), when its
session last proved a person was there, the gate, and a keyed digest, so a row
written without the payload key counts for nothing. `decide` drops a press the
rule refuses and inserts nothing, so the challenge stays open. `execute` checks
the rows again at the action, and a re-verify adds a row without changing the
decision. Every decision outcome also carries a stable
[reason code](REASON_CODES.md). A no is recorded
the same way (`TaskController.deny`): once per challenge in `approval_denials`,
with a reason, a redacted note MELRA never reads, the approver and the channel,
and on the task it cancels as `denial`. The agent's own `melra_task_cancel`
leaves no `denial`, so an operator's no and an agent withdrawing its task stay
apart. Nothing reads a denial to decide anything yet.

An answer refused for its channel, or for not matching what it answers, is
recorded through one helper (`TaskController.refuse`) before the refusal is
thrown, and `melra tasks`, `melra status` and `melra watch` show it: an
approval or verdict sent in band where only an operator's counts
(`approval_in_band_refused`, `judgement_in_band_refused`,
`workflow_input_in_band_refused`), and an approval whose digest, render, id or
phrase does not match. Asking without an answer (`approval_required`), a task
asked to run with no challenge, an expired challenge, an approval sent with
`melra workflow advance --approval` and a verdict sent with `melra judge` are
not recorded; a decision `melra approve` or the console records that does not
match is, under the approver's name. See
[durable storage](#durable-storage) for what is kept and its bound.

Enforced mode issues no phrase at all: the challenge has the approval id, the
task id, the action digest and the expiry, and nothing the agent could echo.
`melra_execute` refuses any approval a caller sends
(`approval_in_band_refused`) and runs only on an `out_of_band` decision;
without one it answers `approval_awaiting_operator`, or `approval_expired` once
the challenge has expired. Once a usable decision is recorded the task still
reads `awaiting_approval`, and `melra_task_status` and `GET /api/tasks/:id` add
`approvalDecision` (channel, approver, decidedAt, usableUntil; no digest), so
the agent learns it may call `melra_execute` with no approval. An in-band decision row counts as none there, and a
developer-mode process asked to decide a task that has no phrase refuses
(`approval_needs_enforced_mode`) rather than spend its one decision on a row
the enforced kernel would ignore. The certificate
carries `mode` and `approvalChannel` (`not_required` for a read, `bypassed` for
a mutation unsafe-local allowed with no challenge, otherwise the receipt's
channel), sealed by its digest like every other field.

## Outcomes MELRA cannot observe

A mutation whose reply never arrives is the case where a kernel is most tempted
to lie. `failed` reads as *the effect did not happen*, and after a request that
went out and was never answered, that is a claim nobody holds.

The discriminator is whether the request reached the wire. A DNS failure or a
refused connection means the bytes never left, so `failed` is true. A request
written to the socket and left unanswered means the far end may have done the
work and lost the reply, so the adapter marks the error
`effect_outcome_unknown:` and the task parks as `recovery_required` — the
receipt's evidence carries `inconclusive: true`, and the certificate says
`RECOVERY_REQUIRED` rather than `FAILED`. Reads are exempt: a read that may or
may not have run changed nothing either way.

The same holds for a program stopped mid-run. A terminal `run` stopped by its
own `timeoutMs`, as by the task's budget or a cancel, may have written its file
or pushed its branch first, and a computer input helper (click, move, drag,
type, key, scroll) stopped by its timeout or a cancel may already have landed.
Each is `effect_outcome_unknown:`, not `failed`.

A mutation whose adapter returned, but whose result, receipt or task could not
then be written, parks the same way: the target answered, and nothing recorded
says what. One that had already verified and committed its idempotency key is
settled by that commit, which is written only once the effect verified:
reconciling it asks nobody and it becomes `verified_success`
(`committed_before_interruption`), declared `reconciliation` or not. A workflow
step whose outcome was recorded but whose certificate was not gets it at the
run's next advance, so the run still finishes. Only what writes the run (an
advance, recovery, a resume) writes it, and only if none is stored yet, as
`execute` writes its own: reading receipts writes nothing, and no two
processes hand out different certificates for one task.

Settling a parked task is what `reconciliation` predicates are for. They are
read against the facts that were true *before* the call — the task id, the URL,
the method, the `idempotencyKey` MELRA sent — because a lost reply left no
response to interpolate from. Calling `melra_execute` on a parked task
reconciles instead of re-running, so a caller retrying the obvious way gets the
safe thing:

| Provider says | Task becomes |
|---|---|
| the effect is applied | `verified_success`, receipted as `recovered` |
| the effect is applied, but a [kernel check](#kernel-checks) fails | stays `recovery_required`, `reconciliation_kernel_check_failed` |
| no such effect, inside the settle window | stays `recovery_required`, `reconciliation_settling` |
| no such effect, after the settle window | `failed`, `reconciliation_confirms_effect_not_applied` |
| nothing — unreachable | stays `recovery_required`, `reconciliation_inconclusive` |
| nothing — the kernel refuses to ask | stays `recovery_required`, `reconciliation_unanswerable:<refusal>` |
| *(none declared)* | stays `recovery_required`, `reconciliation_not_declared` |
| *(a `semantic` predicate declared)* | stays `recovery_required`, its cause unchanged: a provider can say whether an effect happened, not whether it is right |

An unreachable provider did not say no, so nothing is concluded from silence.
Nor from a "not found", or a value that does not match yet, soon after the
effect: a provider whose reads lag its writes gives that answer for a write
that has landed, and reconciliation asks soonest after one, on the caller's
retry and at recovery. A miss is a no only once the settle window has passed
since the task first parked (`parkedAt`, written once, where `updatedAt`
changes with every write): an `http_resource_matches` predicate's `settleMs`,
30 s when it is left out, and none for any other predicate. Inside the
window the task stays parked as `reconciliation_settling` with no receipt. The
recovery pass, at startup and in the 30 s sweep, asks it again, as
`melra_execute` on it does, and the first miss asked after the window settles
it; when the provider answers does not count, since its view is from when it
was asked. With several predicates the longest window holds. A task an earlier
version parked has no `parkedAt`, so its window runs from its last write and is
pinned there. Reconciliation predicates should read a view that shows the
provider's latest writes; a lag longer than the window can still read as a no.
A predicate the kernel itself refuses to ask — a path outside the workspace or
one the filesystem will not take whole, a URL token with nothing to fill it, a
verifier this runtime lacks — is
inconclusive too, and its item also carries `unanswerable: true`, because
asking again is refused again; a caller deciding whether to wait reads that
flag, never the summary, and the task's `error` names it
(`reconciliation_unanswerable:` and the refusal) so the declaration gets fixed
rather than waited on. Planning refuses a file path that could only be
refused (`evidence_path_outside_workspace`), and a URL token those four facts
cannot fill (`reconciliation_unanswerable:verification_token_unresolved:<token>`).
The same path runs on restart: `recoverInterrupted` reconciles a crashed
mutation that declared how to settle one, and parks the rest. An answer is
recorded, with its receipt and certificate, in one transaction and only while
the task is still `recovery_required`: of two reconciles of one task (two
`melra_execute` calls, or the sweep beside one) the first to answer stands, and
the other writes nothing and returns the task as it now stands.

A forward workflow step parked this way moves at the run's next `advance`, in
the same process: the advance reads the step's tasks again, as recovery does.
Settled as applied, the step is done and what waits on it runs; settled as not
applied, it failed, and the run fails and unwinds. Inside its settle window
the step stays `recovery_required`, and the run with it. The sweep asks the
step again, and once an ask after the window settles it, the run's next
advance moves it without a `melra_execute`. A parked compensation is covered
under [Sagas](#sagas-across-providers).

## Sagas across providers

A compensation node is an ordinary governed task whose request may name any
host, so undoing a charge at one provider and a shipment at another needs no
special code — policy, approval, and the compensation's own declared evidence
all still apply.

What does need care is order. Compensations undo each other's preconditions:
cancel the shipment before refunding the charge that paid for it. They run one
at a time, newest effect first, and the unwind stops at the first that does not
reach `compensated` — refunding while the goods are still in transit is worse
than stopping. A stalled unwind makes the run `recovery_required` with
`workflow_compensation_incomplete:<node>` naming the missing inverse, and
`advance` refuses to start new work on top of it. Once `melra_execute` settles
that compensation as applied, the next `advance` marks it `compensated` and the
unwind carries on; settled as not applied, the unwind stays stalled.

A step denied before it runs starts the same unwind as a failed one. The
advance that reads the denial reads every waiting step first, so an approval
sent with it runs nothing: not another waiting step, nor another branch of a
`parallel` node. Once the run is recorded `failed`, the tasks of its forward
steps still planned or waiting for approval, under every forward step's keys,
are cancelled with the error `workflow_failed:<run>`, as a cancelled run's
are, so a step's phrase or an operator's decision cannot run it directly on a
run that will never advance it (`task_not_executable:cancelled`). Its
compensations are left open, since the unwind runs them on the failed run. A
`recovery_required` run keeps them, as it may still resume. Neither unwind
starts while another step's outcome is unknown or unsettled (an effect that
may have happened, or a task still running): the run is `recovery_required` and waits, starting no further step,
rather than undo what that effect may depend on. That step is settled by its
`reconciliation`: `melra_execute` on its task, or recovery when a process
starts, asks the provider whether the effect happened. Once settled, the next
`advance` fails the run and unwinds, the settled step's own compensation
included if its effect happened. A step that declares no `reconciliation`
cannot be settled by MELRA; `workflow cancel` ends such a run, without
unwinding it. Nor does it start while an undecided condition has a step under it that took
effect (#331): the run stays `running`, offering only that condition, until it
is decided; an answer naming the other branch halts with
`workflow_condition_branch_conflict`. Each
compensation is still its own governed task, so one that is a mutation waits for
its own approval, and denying it stops the unwind as a failed compensation does.
To end a run without unwinding it, cancel the run (`workflow cancel`,
`melra_workflow_cancel`); that also stops an unwind already under way, before
its next compensation, once the advance running one returns (until then the
cancel is refused with `workflow_lease_held`). Cancelling a running step's
task (`melra_task_cancel`) does not end the run: it fails that step, and the
advance running it starts the unwind before a `workflow cancel` can land. A
step's task that another process starts just as the run is cancelled still
runs; its own record says how it ended.

An interrupted mutation becomes `recovery_required` rather than being repeated,
because the durable record can say what was in flight but not what the provider
did with it. Recovery asks *what do the durable facts say happened*, never
*what did the model probably mean*.

## Deployment modes

| | Developer mode | Enforced mode |
|---|---|---|
| Boundary | A policy file the caller can edit | Not reachable by the caller |
| Harness | Holds credentials, may also hold native tools | Sandboxed, no privileged secrets, no raw production shell |
| Transport | stdio, loopback HTTP, or a Unix socket | Token-authenticated IPC: a mode-`0600` Unix socket or loopback, never a public bind |
| Approvals | The agent's own, from its plan response: a record, not a boundary | An operator's, out of band |
| Commands MELRA runs | In an OS sandbox wherever one works; with the user's rights where none does, or under `"use": "off"` | In an OS sandbox, or MELRA does not start unless the policy file records the opt-out |
| Status | Shipped | `MELRA_MODE=enforced` ships the refusals MELRA owns and an OS sandbox around each command it runs; the OS isolation around the harness is the operator's ([P2](../ROADMAP.md#p2--hard-capability-boundary)) |

Developer mode is the honest default for adoption: MELRA is a governed path, and
a harness that also has an unrestricted native terminal can simply not use it.
That is a useful convenience, not a trust boundary, and this repository does not
claim otherwise. Its per-command sandbox bounds what a command MELRA runs can
reach, not whether the agent runs it.

Enforced mode assumes the operator has taken the alternatives away —
containers, separate OS users, filesystem ACLs, namespaces, network isolation,
sandbox profiles, credential isolation, Unix sockets, service identities.
Those are operating-system primitives; MELRA should use them rather than
reinvent them. Linux governs access to machine resources. MELRA governs
autonomous effects performed through those resources. MELRA closes its own
doors; it does not remove the harness's.
[MELRA and the agent in two containers](INSTALLATION.md#melra-and-the-agent-in-two-containers)
is one such deployment as a Compose recipe: the agent's container has the
workspace read-only, no MELRA data, no network route out and no address on the
host to connect to, so MELRA's socket is its only way to change the workspace
or reach the network, and CI checks that from the agent's side.

The one exception is a session MELRA starts itself. `melra launch claude-code`
starts Claude Code with Read, Glob and Grep as its only built-in tools, melra
as its only MCP server, and its user, project and local settings files
ignored, so the only tools it has that change anything are MELRA's. That holds
for that session only, in either mode: a `claude` started any other way keeps
its own tools, and a program MELRA's policy lets the agent run has the OS
user's rights, whichever allowed command starts it, less what the per-command
sandbox takes away wherever one works. The server launch starts
leaves `node`, `npm`, `npx` and `pnpm` out of its default `allowedCommands`,
which narrows that list without closing it; in developer mode the agent
approves its own changes, so enforced mode is how a person decides each one.
See
[launching an agent](INSTALLATION.md#launch-an-agent-with-melra-as-its-only-tool).

`melra setup --client claude-code --exclusive` writes the same removal into
Claude Code's own settings instead, for every session: a deny list in the
project's `.claude/settings.local.json`, which the agent's OS user can edit, or,
with `--managed <dir>`, a managed-settings.json and a managed-mcp.json listing
only melra that an administrator installs root-owned, which a user outside the
admin groups cannot undo (by default, policy from the claude.ai console or an
MDM profile replaces managed-settings.json whole; managed-mcp.json still
applies). MELRA stages those files and prints the install lines; it never
writes the system folder. `melra doctor` reports what it reads there (the
`harness` line): an observation of files, not evidence of which path a given
session took. See [Claude Code's
settings](INSTALLATION.md#take-claude-codes-own-tools-away-in-its-settings).
For OpenClaw and Hermes Agent, `--exclusive` writes the same kind of removal
into each agent's own documented switch, OpenClaw's `tools.deny` and Hermes's
`agent.disabled_toolsets`, in the config file the melra entry is in; it is a
default the agent's OS user can edit, there is no managed tier, and doctor
reports whether each one's own shell is still enabled. See [OpenClaw's and
Hermes Agent's tools](INSTALLATION.md#take-openclaws-and-hermes-agents-own-tools-away).

One door MELRA does own, in every mode, is its own file writer: it never
changes the settings files a coding agent's harness loads its permissions,
hooks and MCP servers from when a session starts (`path_harness_config`; the
list is under [Files](CAPABILITIES.md#files)). That bounds the file writer
only: other files a harness loads, such as agent and skill definitions, stay
writable, and an approved terminal command can still write any of them.

MELRA can still check, from inside, a box it does not own: `melra probe`, run
where the agent will run, tries a workspace write, a read of MELRA's data, a
public and a local connection, and starting the shell, reports each as
confined or open, and checks that the MELRA outside the box answers. Only a
refusal counts as confined. It shows the box stops those five, and nothing
beyond them. See
[checking an agent's box](INSTALLATION.md#check-an-agents-box).

## Verification boundary

Filesystem predicates independently re-read the workspace (level 1), and
`http_resource_matches` asks the provider over a second request (level 2),
which in enforced mode goes to a host only `"*"` admits once an operator has
approved the task, and never from a workflow check.
Result, terminal, URL, and page predicates evaluate adapter-returned
observations (level 0). Predicates are caller-authored, so a weak predicate can
prove too little; for a file write, mkdir, delete or move and a memory delete
the kernel's own [checks](#kernel-checks) hold the effect to the end state the
request names, and for every other operation the caller's predicates are all
there is. Models and adapters cannot approve actions or mark a workflow
complete, but MELRA is not yet an independent semantic judge of arbitrary goals.

See [THREAT_MODEL.md](THREAT_MODEL.md) and
[COMPATIBILITY.md](COMPATIBILITY.md) for residual risks and alpha guarantees.
