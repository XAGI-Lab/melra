# Where to make a change

`CONTRIBUTING.md` covers the rules — DCO, review, scope. This page covers the
part that is actually hard the first time: *which files does my change touch?*

Every entry below is a real path in this repository, and every checklist is the
one a maintainer will read your pull request against.

## Get it running first

```bash
git clone https://github.com/XAGI-Lab/melra.git
cd melra
pnpm install --frozen-lockfile
pnpm build          # required before tests — see below
pnpm melra doctor   # should print a green report
```

**`pnpm build` before `pnpm test`, always.** Tests import workspace siblings
through their `exports` map, which points at `dist/`. A test failing with an
unresolved `@melra/*` import means a stale or missing `dist`, not a broken test.

The full gate is `pnpm check` (versions + doc links + license headers + typecheck + README
examples + tests + Python). It is what CI runs. On a 16 GiB machine it peaks around 13 GiB, so
close your browser first — or run the pieces individually while iterating:

```bash
pnpm --filter @melra/policy-core test          # one package
pnpm --filter @melra/memory test -t "ranks exact phrases"   # one test
pnpm evals                                     # 57 policy/execution scenarios
pnpm e2e                                       # real MCP stdio session
pnpm conformance                               # black-box level check
```

There is no ESLint and no Prettier. `tsc --strict` is the only static gate for
TypeScript; Python uses ruff (line length 100, py311).

## The one question before you write anything

> **Would this feature still make sense if the effect request came from
> ordinary deterministic software rather than an LLM?**

Yes → it belongs here. No → it belongs to the harness above, and putting it here
would make MELRA's guarantees depend on a model's judgement. This settles most
scope arguments before they start, and a pull request that fails it will be
closed with a link back to this line, however good the code is.

## I want to…

### …add or change an operation action

Five files, in this order. Skipping step 2 is the classic mistake: the operation
works, and is silently classified as a mutation with the wrong risk.

1. **`packages/protocol/src/index.ts`** — the `*OperationSchema`. Every schema
   is `.strict()`, bounded, and has defaults. Unknown fields are rejected by
   design; do not relax that to make a field optional.
2. **`packages/policy-core/src/index.ts`** — `classifyOperation`. Effect
   (`read` / `mutate` / `destructive`), risk, capability string, target. This
   is the single place classification lives.
3. **The owning runtime package** — `file-runtime`, `terminal-runtime`,
   `browser-runtime`, `computer-runtime`, `http-runtime`, or `memory`.
4. **`packages/server/src/runtime.ts`** — `RuntimeRouter`, only if you introduced
   a new `kind`.
5. **`evals/src/scenarios.ts`** — a scenario asserting both `expectedPlan` and
   `expectedFinal`. Not optional: an operation without a scenario is an operation
   whose policy behaviour nobody has stated.

### …add an evidence predicate

- `EvidencePredicateSchema` in `packages/protocol`
- a `PredicateVerifier` in `packages/verifier-core`, added to `BUILT_IN`
- the verifier resolves every path through `realpath` and rejects anything
  outside the workspace root, **including the root itself**. Keep that
  confinement. A predicate that can be pointed at `/etc` is not a predicate, it
  is a file-read primitive with extra steps.

### …add a policy rule

`packages/policy-core/src/index.ts`. Read the existing defaults first — several
are non-obvious and deliberate:

- a non-empty `constraints` array is an outright **deny**
  (`freeform_constraints_not_enforceable`) — prose is not enforceable;
- any non-`read` effect with no derivable evidence is denied
  (`mutation_requires_evidence`);
- shells and `sudo`/`su` are denied unconditionally, not allowlistable.

Then decide the `unhinged` question explicitly, because there is no default that
is right for every rule: if your rule is **MELRA's judgement** about what a
caller should be allowed to do, it goes *above* the early return and is lifted
by unsafe-local mode. If it protects the host from a crash (like `maxFileBytes`), it
stays unconditional. Never scatter a `policy.unhinged` check inside the code that
owns a boundary — move the boundary instead, the way `createMelraRuntime` roots
the runtimes at `unconfinedRoot()`.

### …add a workflow node type

`packages/runtime-core/src/workflow-controller.ts`, plus **both**
`validateWorkflow` and `readyNodeIds` in `workflow-graph.ts`. Updating one and
not the other produces a node that either never becomes ready or never gets
validated.

### …change the database

`packages/storage-sqlite/src/index.ts`, in migrations 1–11 today. A schema
change needs a **new migration**, never an edit to an existing one's
statements — someone out there has a database that already ran them.
Migration 7's triggers refuse, with `record_append_only`, any update or
removal of receipts, workflow events, approval decisions, grant draws,
idempotency commits, `certificate_history` and `certified_tasks`, and any
`REPLACE` that would take one's place; migration 8 adds `approval_denials` and
`refusals` under the same triggers. A certificate may only be updated in
place on its own task, which keeps the row it replaces in
`certificate_history`, and is never removed (see
[durable storage](ARCHITECTURE.md#durable-storage)). A change that has to
remove or rewrite any of these must drop and recreate those triggers in the
migration itself, and a test that corrupts such a row drops the trigger first.
Migration 9 seals each of them into `record_chain` as it is written, so
removing or rewriting one also breaks the chain `melra audit verify` checks,
and a new append-only record table belongs in the store's `CHAINED` list.

### …add a decision outcome

A refusal, a hold or a re-ask that callers will see gets a stable code. Add it
to `REASON_CODES` in `packages/protocol/src/reason-codes.ts`, with its class,
to the frozen copy in `reason-codes.test.ts`, and to the table in
[REASON_CODES.md](REASON_CODES.md), and raise `REASON_CODES_VERSION`. Write the
code first in the error or reason, then `:` and any detail. Never reuse a code
for a new meaning, and never change a code's class: retire it and add a new
one. `pnpm docs:check` fails when the registry, the table and the decision
sites disagree.

### …touch anything that can carry a secret

It must pass through `redactStructuredValue` (task requests, results, error
messages) or `redactMemoryValue` (memory). Both apply the one secret-pattern
list, `SECRET_PATTERNS` in `packages/receipt-schema/src/index.ts`; a new secret
format belongs there, not in a second list. Raw output goes only to the live
caller; SQLite holds the redacted copy. A new field that carries a token and
skips both is a data leak with a passing test suite.

## House style

- `exactOptionalPropertyTypes` and `noUncheckedIndexedAccess` are on. That is
  why the codebase writes `...(x === undefined ? {} : { x })` instead of passing
  `undefined`. Match it rather than loosening the types.
- Every source file carries the two-line copyright and `SPDX-License-Identifier`
  header. The identifier follows the path: `Apache-2.0` under `packages/sdk-ts`,
  `packages/protocol`, `sdk-py` and `examples/`, `AGPL-3.0-only` everywhere else
  ([LICENSING.md](../LICENSING.md)). `pnpm licenses:check --fix` writes it.
- Comments explain *why*, not *what*. If a line needs a comment saying what it
  does, the line is the problem.
- Commit subjects are `type(scope): summary` — `fix(terminal):`, `docs:`,
  `bench(browser):`. Sign off with `git commit -s` (DCO, enforced by CI).
- User-visible changes get a `CHANGELOG.md` entry under `## [Unreleased]`. Add it to
  the existing `### Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`, or `Security`
  section rather than starting a second one; `pnpm docs:check` fails on duplicates,
  empty sections, leftover conflict markers, and a version bump with no release notes.

## Before you open the pull request

- [ ] `pnpm check` passes
- [ ] new behaviour has a test that fails without your change
- [ ] `pnpm evals` still reports 57/57 (or more, with your new scenario) if you touched policy or execution
- [ ] docs updated for any public contract
- [ ] `CHANGELOG.md` entry under `## [Unreleased]` if a user would notice
- [ ] commits signed off, and the [CLA](../CLA.md) signed once

CI runs the gate on ubuntu/macOS/windows × Node 22/24, so avoid
platform-specific paths and shell assumptions. Windows is the one that catches
people: `win32` path handling and `.cmd` resolution are both real concerns here.

## Where to start

Issues labelled [`good first issue`](https://github.com/XAGI-Lab/melra/labels/good%20first%20issue)
are scoped so that the description tells you which files to open.
[`help wanted`](https://github.com/XAGI-Lab/melra/labels/help%20wanted) is larger
work that is nonetheless well-specified. The
[roadmap milestones](https://github.com/XAGI-Lab/melra/milestones) hold the big
pieces still open — P2 hard capability boundary and P3 verification framework
(P4, credentials and API effects, has shipped) — each with an issue explaining
the design before any code exists, which is the right time to argue with it.

Unsure whether an idea fits? Open a
[discussion](https://github.com/XAGI-Lab/melra/discussions) rather than a pull
request. Scope disagreements are much cheaper before the code is written.
