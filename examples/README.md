# Runnable examples

Everything in `examples/` is licensed under the
[Apache License 2.0](../LICENSES/Apache-2.0.txt), unlike the AGPL-3.0 kernel, so
you can copy it into your own project under any license
([LICENSING.md](../LICENSING.md)).

Each numbered directory contains a complete task request accepted by:

```bash
pnpm melra run --request examples/<example>/task.json
```

Read-only examples execute immediately. Mutation examples show the effect and
ask for your approval, in a terminal. Run them only in a disposable or reviewed
workspace.

Browsing works with the default policy, which allows any public destination and
blocks private, link-local, loopback, and cloud-metadata addresses at the runtime
regardless. The browser example ships a narrower policy that allows only
`example.com`, as a template for restricting a real install:

```bash
MELRA_POLICY=examples/04-browser-inspection/policy.json \
  pnpm melra run --request examples/04-browser-inspection/task.json
```

The API example ships a policy showing how a credential is configured, and needs
`GITHUB_TOKEN` exported. Without it the run fails with
`credential_source_missing:github` before any request is sent: a credential
whose source is missing fails every call to its hosts, and never falls back to
an unauthenticated one.

```bash
MELRA_POLICY=examples/08-governed-api-call/policy.json \
  pnpm melra run --request examples/08-governed-api-call/task.json
```

The agent never receives the token. The kernel reads it at send time and puts
it on the wire; the result names `github` under `credentials` and carries no
value anywhere. A request to any other host is sent without it. See [docs/INSTALLATION.md](../docs/INSTALLATION.md#credentials).

## Verified by something other than the call itself

`POST` returning `201` is the client that made the call reporting on itself. The
ninth example declares evidence that asks the provider instead — a second `GET`,
through the same adapter and the same allowlist:

```bash
MELRA_POLICY=examples/09-independent-verification/policy.json \
  pnpm melra run --request examples/09-independent-verification/task.json
```

The id exists only after the effect ran, so the verification URL is completed
from the recorded result: `{{json.json.id}}` reads the parsed response body, and
the value is percent-encoded before it is spliced in. If the provider accepts the
call and the record never appears, the task is `partial` — the one outcome an
adapter's own report cannot produce. The evidence item carries
`strength: "independent"`; nothing else does.

| Example | Capability | Expected result |
|---|---|---|
| `01-system-info` | system | runtime information |
| `02-verified-file-write` | file | file exists and content is verified |
| `03-terminal-check` | terminal | exit code and stdout are verified |
| `04-browser-inspection` | browser | allowlisted page URL and text are verified |
| `05-scoped-memory` | memory | a redacted, scoped record is stored |
| `06-computer-capabilities` | computer | detected adapter and limitations are reported |
| `07-project-decision-memory` | memory | a project procedure is stored with provenance |
| `08-governed-api-call` | http | with `GITHUB_TOKEN` exported, a 200 from an allowlisted API, verified against the status; without it, `credential_source_missing:github` and nothing sent |
| `09-independent-verification` | http | a `POST` confirmed by a separate `GET`, not by its own response |

## Verifiers a host registers itself

[`messaging-verifiers/`](messaging-verifiers/) is code, not a task request: a
messaging host that embeds the kernel, registers `send_accepted` (the provider's
message id, not bounced) and `send_landed` (the provider's own record of the
message), and sends at most once, parking a send it cannot account for and
reconciling it instead of sending again. `pnpm --dir examples/messaging-verifiers start`
runs it against a synthetic provider; its tests run with `pnpm test`.

[`workflows/`](workflows/) holds durable workflow definitions, and
[`frameworks/`](frameworks/) shows how to connect MELRA from agent frameworks
in code — LangChain/LangGraph, the OpenAI Agents SDK, the Vercel AI SDK, and
the official MCP SDKs.
