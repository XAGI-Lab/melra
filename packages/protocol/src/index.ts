// Copyright 2026 XAGI Labs Private Limited
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { REASON_CODES, type ReasonCode } from "./reason-codes.js";

export * from "./reason-codes.js";

export const PROTOCOL_VERSION = "2025-11-25";
export const PRODUCT_VERSION = "0.4.0-alpha.3";

const boundedPath = z.string().min(1).max(4096);
const boundedText = z.string().max(200_000);

export const FileOperationSchema = z
  .object({
    kind: z.literal("file"),
    action: z.enum([
      "list",
      "read",
      "stat",
      "hash",
      "write",
      "move",
      "delete",
      "mkdir",
    ]),
    path: boundedPath,
    destination: boundedPath.optional(),
    content: boundedText.optional(),
    encoding: z.enum(["utf8", "base64"]).default("utf8"),
    recursive: z.boolean().default(false),
  })
  .strict();

export const TerminalOperationSchema = z
  .object({
    kind: z.literal("terminal"),
    action: z.enum(["run", "start", "status", "output", "stop", "send"]),
    command: z.string().min(1).max(512).optional(),
    args: z.array(z.string().max(4096)).max(100).default([]),
    jobId: z.string().uuid().optional(),
    cwd: boundedPath.optional(),
    env: z.record(z.string(), z.string().max(8192)).optional(),
    /**
     * Hold `start`'s stdin open so `send` can answer a prompt. Off by default
     * because it changes what the program sees: with stdin ignored a read gets
     * EOF at once, while an open pipe makes the same program wait for input
     * that may never come.
     */
    interactive: z.boolean().default(false),
    /** What `send` writes to the job's stdin. */
    input: z.string().max(8_192).optional(),
    /**
     * Append a newline to `input`. A prompt waits for the line to end, so the
     * common case is the default; turn it off to send a bare keystroke.
     */
    appendNewline: z.boolean().default(true),
    timeoutMs: z.number().int().min(100).max(120_000).default(30_000),
    maxOutputChars: z.number().int().min(1_000).max(1_000_000).default(100_000),
  })
  .strict();

/**
 * Every string a terminal argument can hand a program as a path: the argument
 * itself and an option's attached value (`--file=x`, `-fx`, `/G:x`). No shell
 * runs, so `~`, `$HOME` and globs reach the program as written. Policy judges
 * these by spelling and the terminal runtime by where they lead, so both read
 * them from here.
 */
export function terminalArgumentPaths(args: readonly string[]): string[] {
  return args.flatMap((arg) => {
    const paths = [arg];
    const equals = arg.indexOf("=");
    if (equals !== -1) paths.push(arg.slice(equals + 1));
    if (/^-[^-]./.test(arg)) paths.push(arg.slice(2));
    if (/^\/[a-z]+:/i.test(arg)) paths.push(arg.slice(arg.indexOf(":") + 1));
    return paths;
  });
}

/**
 * The file each of those names as a reference for some programs to read
 * (`@x`, `-d@x`, `name=<x`): one file, never a directory to walk. Kept apart,
 * because to most programs `@/` and `</` are text (`rg "@/" src`), so only the
 * terminal runtime judges these, and only as the file itself. Only this plain
 * form: a program's own other ways of naming a file are not parsed here, and
 * stay the accepted residual of approving that program.
 */
export function terminalArgumentReferences(args: readonly string[]): string[] {
  return terminalArgumentPaths(args).flatMap((path) => (/^[@<]/.test(path) ? [path.slice(1)] : []));
}

export const BrowserTargetSchema = z
  .object({
    selector: z.string().min(1).max(2_000).optional(),
    role: z.string().min(1).max(100).optional(),
    name: z.string().max(500).optional(),
    text: z.string().max(2_000).optional(),
  })
  .strict();

export const BrowserOperationSchema = z
  .object({
    kind: z.literal("browser"),
    action: z.enum([
      "navigate",
      "back",
      "forward",
      "reload",
      "inspect",
      "wait",
      "click",
      "type",
      "fill_form",
      "select",
      "press",
      "scroll",
      "screenshot",
      "upload",
      "download",
      "tabs",
      "tab_new",
      "tab_switch",
      "close",
    ]),
    /**
     * Where `navigate` and `tab_new` go. On any other action, the page it acts
     * on (the active page, or the tab `close` and `tab_switch` name): refused
     * when that page is elsewhere as the action starts.
     */
    url: z.string().url().max(8_192).optional(),
    target: BrowserTargetSchema.optional(),
    value: z.string().max(100_000).optional(),
    values: z.array(z.string().max(2_000)).max(50).optional(),
    // One task, one approval: a login form is two fields and a submit, not
    // three separate governed mutations.
    fields: z
      .array(
        z
          .object({
            target: BrowserTargetSchema,
            value: z.string().max(100_000),
          })
          .strict(),
      )
      .min(1)
      .max(50)
      .optional(),
    filePaths: z.array(boundedPath).min(1).max(20).optional(),
    key: z.string().max(100).optional(),
    direction: z.enum(["up", "down", "top", "bottom", "into_view"]).optional(),
    // `wait` conditions. A URL is matched by substring rather than by equality
    // because the interesting part of a post-login redirect is the path, not
    // the session token stapled to it.
    state: z.enum(["visible", "hidden", "attached", "detached"]).optional(),
    urlContains: z.string().min(1).max(2_000).optional(),
    tabIndex: z.number().int().min(0).max(100).optional(),
    // Per-keystroke delay. Some widgets debounce, and some deliberately ignore
    // input that arrives faster than a human could produce it.
    delayMs: z.number().int().min(0).max(500).default(0),
    clearFirst: z.boolean().default(true),
    pixels: z.number().int().min(1).max(100_000).default(600),
    fullPage: z.boolean().default(false),
    timeoutMs: z.number().int().min(100).max(120_000).default(30_000),
    settleQuietMs: z.number().int().min(25).max(2_000).default(180),
    settleTimeoutMs: z.number().int().min(25).max(10_000).default(1_500),
    maxChars: z.number().int().min(100).max(200_000).default(20_000),
  })
  .strict();

export const MemoryScopeSchema = z.enum([
  "session",
  "task",
  "project",
  "workspace",
  "user",
  "procedural",
]);
export type MemoryScope = z.infer<typeof MemoryScopeSchema>;

export const MemoryOperationSchema = z
  .object({
    kind: z.literal("memory"),
    action: z.enum(["put", "search", "list", "delete", "clear"]),
    id: z.string().uuid().optional(),
    scope: MemoryScopeSchema.default("workspace"),
    key: z.string().min(1).max(512).optional(),
    value: boundedText.optional(),
    query: z.string().max(10_000).optional(),
    source: z.string().max(4_096).optional(),
    confidence: z.number().min(0).max(1).default(1),
    tags: z.array(z.string().min(1).max(128)).max(50).default([]),
    speaker: z.string().min(1).max(256).optional(),
    episodeId: z.string().min(1).max(256).optional(),
    sequence: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
    expiresAt: z.string().datetime().optional(),
    supersedesId: z.string().uuid().optional(),
    includeSuperseded: z.boolean().default(false),
    limit: z.number().int().min(1).max(100).default(20),
  })
  .strict();

export const ComputerOperationSchema = z
  .object({
    kind: z.literal("computer"),
    action: z.enum([
      "capabilities",
      "inspect",
      "screenshot",
      "click",
      "move",
      "drag",
      "type",
      "key",
      "scroll",
    ]),
    coordinateSpace: z.enum(["normalized", "pixel"]).default("normalized"),
    x: z.number().min(0).max(100_000).optional(),
    y: z.number().min(0).max(100_000).optional(),
    // `drag` only: where the press is released. Kept as separate fields rather
    // than a nested point so `x`/`y` keep meaning "where the action starts" for
    // every action that has a position.
    toX: z.number().min(0).max(100_000).optional(),
    toY: z.number().min(0).max(100_000).optional(),
    text: z.string().max(100_000).optional(),
    key: z
      .enum([
        "ENTER",
        "TAB",
        "SPACE",
        "BACKSPACE",
        "ESCAPE",
        "LEFT",
        "RIGHT",
        "DOWN",
        "UP",
        "HOME",
        "END",
        "PAGEUP",
        "PAGEDOWN",
        "DELETE",
      ])
      .optional(),
    deltaY: z.number().int().min(-2_000).max(2_000).optional(),
    /**
     * Where to act, named rather than measured. `inspect` reports the elements
     * the platform can see with the roles and names that address them, and a
     * caller naming one here has the runtime resolve it to a point instead of
     * reading pixels off a screenshot. Coordinates still work unchanged;
     * supplying both is rejected rather than silently resolved one way, because
     * the two can disagree and the caller is the only one who knows which it
     * meant.
     */
    target: z
      .object({
        role: z.string().min(1).max(100).optional(),
        name: z.string().min(1).max(500).optional(),
      })
      .strict()
      .optional(),
    // Capped at 120s like every other operation kind rather than 30s. A
    // computer action spawns a whole interpreter — `powershell.exe` plus the
    // .NET assemblies it loads, `osascript`, `xdotool` — and the first such
    // spawn after boot exceeded the old 30s ceiling on a cold Windows machine,
    // which made the maximum itself unreachable there. The default stays 10s
    // because a warm call is fast; a caller who knows it is cold can now ask
    // for more instead of being denied by the schema.
    timeoutMs: z.number().int().min(100).max(120_000).default(10_000),
  })
  .strict();

export const HttpOperationSchema = z
  .object({
    kind: z.literal("http"),
    action: z.literal("request"),
    method: z
      .enum(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"])
      .default("GET"),
    url: z.string().url().max(4_096),
    headers: z.record(z.string().min(1).max(256), z.string().max(8_192)).optional(),
    /**
     * The request payload, sent verbatim.
     *
     * Named `content` rather than `body` because that is the key
     * `redactStructuredValue` already strips — an API call is the most likely
     * place for a bearer token or a password to be written down, and the
     * persisted copy must not hold one. `body` is taken: a `bounded_loop`
     * workflow node uses it for its step list, which must survive redaction to
     * stay parseable. On a `GET` or `HEAD` it makes the call a mutation.
     */
    content: boundedText.optional(),
    /**
     * Sent as `Idempotency-Key` so a provider that supports it can collapse a
     * duplicate submission of its own accord.
     *
     * ponytail: caller-supplied, not derived from the task — the adapter is
     * handed an operation, not a task id. It does not upgrade the execution
     * guarantee either: MELRA cannot check that the far end honours the header,
     * and a mutation still runs at most once from here.
     */
    idempotencyKey: z.string().min(1).max(256).optional(),
    /**
     * What this call is about to cost, declared by the caller.
     *
     * MELRA cannot read an amount out of an arbitrary provider's payload, so a
     * money bound needs the caller to state one. The declaration is checked
     * against `CapabilityGrant.provider`, and the direction of the check is
     * what makes it safe to take a caller's word: a grant with money bounds
     * covers only operations that declare a spend, so understating is a lie the
     * grant does not cover and omitting it means no grant matches at all.
     */
    spend: z
      .object({
        provider: z.string().min(1).max(100),
        account: z.string().min(1).max(200).optional(),
        /** Minor units — 5000 is $50.00, never 5000 dollars. */
        amount: z.number().int().min(0).max(1_000_000_000_000),
        currency: z.string().regex(/^[A-Z]{3}$/),
      })
      .strict()
      .optional(),
    /** Bounds one response the way `maxFileBytes` bounds one read. */
    maxResponseBytes: z
      .number()
      .int()
      .min(1_000)
      .max(10 * 1024 * 1024)
      .default(1024 * 1024),
    timeoutMs: z.number().int().min(100).max(120_000).default(30_000),
  })
  .strict();

export const SystemOperationSchema = z
  .object({
    kind: z.literal("system"),
    action: z.literal("info"),
  })
  .strict();

export const OperationSchema = z.discriminatedUnion("kind", [
  FileOperationSchema,
  TerminalOperationSchema,
  BrowserOperationSchema,
  MemoryOperationSchema,
  ComputerOperationSchema,
  HttpOperationSchema,
  SystemOperationSchema,
]);

export type FileOperation = z.infer<typeof FileOperationSchema>;
export type TerminalOperation = z.infer<typeof TerminalOperationSchema>;
export type BrowserTarget = z.infer<typeof BrowserTargetSchema>;
export type BrowserOperation = z.infer<typeof BrowserOperationSchema>;
export type MemoryOperation = z.infer<typeof MemoryOperationSchema>;
export type ComputerOperation = z.infer<typeof ComputerOperationSchema>;
export type HttpOperation = z.infer<typeof HttpOperationSchema>;
export type SystemOperation = z.infer<typeof SystemOperationSchema>;
export type Operation = z.infer<typeof OperationSchema>;

export const EvidencePredicateSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("result_equals"),
      path: z.string().min(1).max(512),
      value: z.union([z.string(), z.number(), z.boolean(), z.null()]),
    })
    .strict(),
  z
    .object({
      type: z.literal("result_contains"),
      path: z.string().min(1).max(512),
      value: z.string().max(10_000),
    })
    .strict(),
  z
    .object({
      type: z.literal("file_exists"),
      path: boundedPath,
    })
    .strict(),
  z
    .object({
      type: z.literal("file_absent"),
      path: boundedPath,
    })
    .strict(),
  z
    .object({
      type: z.literal("file_hash"),
      path: boundedPath,
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .strict(),
  z
    .object({
      type: z.literal("exit_code"),
      value: z.number().int(),
    })
    .strict(),
  z
    .object({
      type: z.literal("url_matches"),
      pattern: z.string().min(1).max(2_000),
    })
    .strict(),
  z
    .object({
      type: z.literal("page_contains"),
      text: z.string().min(1).max(10_000),
    })
    .strict(),
  /**
   * Confirm the effect through a channel that did not perform it.
   *
   * Re-reading a file after writing it is honest because the filesystem is the
   * authority. An API response is not: the client that got `200 OK` is the same
   * client being asked whether the thing happened. This predicate asks the
   * provider's own state instead — `POST /refunds` executes, `GET /refunds/:id`
   * decides — which is why it is the only predicate that carries
   * `strength: "independent"`.
   *
   * The request is an effect and gets no shortcut: it goes out through the same
   * adapter, the same destination boundary, and the same allowlist as any other
   * HTTP call, and in enforced mode one to a host only `*` admits is shown to
   * the operator at planning, as a read sent there is. `GET` and `HEAD` only — a
   * verification that changes something is not a verification.
   */
  z
    .object({
      type: z.literal("http_resource_matches"),
      /**
       * May contain `{{token}}` placeholders, which is why this is not
       * `z.string().url()` — it becomes a URL only after interpolation.
       * A token names a dotted path in the *recorded result* of the operation
       * being verified (`{{json.id}}` reads the parsed response body,
       * `{{status}}` the status), never caller-supplied text, and its value is
       * percent-encoded before it is spliced in.
       */
      url: z.string().min(1).max(4_096),
      method: z.enum(["GET", "HEAD"]).default("GET"),
      /** Dotted path into the probe's result; `json.` reads the parsed body. */
      path: z.string().min(1).max(512),
      value: z.union([z.string(), z.number(), z.boolean(), z.null()]),
      timeoutMs: z.number().int().min(100).max(60_000).default(15_000),
      /**
       * Read by reconciliation only: for this long after the task parked, a
       * miss is a write the provider may not show yet, not a no. Absent, 30 s.
       * No default here, so a request stored without it reads back unchanged.
       */
      settleMs: z.number().int().min(0).max(3_600_000).optional(),
    })
    .strict(),
  /**
   * Evidence checked by a verifier the operator registered with the runtime,
   * for an effect no built-in predicate can confirm (a database row, a ticket
   * in some SaaS). Named, not described: `verifier` must be registered, which
   * planning checks, and `params` are flat scalars the verifier interprets.
   *
   * Its strength is always the weakest, `execution`, whatever the verifier
   * does: the kernel cannot tell how a third-party check knows what it knows.
   */
  z
    .object({
      type: z.literal("custom"),
      verifier: z.string().regex(/^[a-z][a-z0-9_.-]{0,63}$/),
      params: z
        .record(
          z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/),
          z.union([z.string().max(4_096), z.number(), z.boolean(), z.null()]),
        )
        .refine((value) => Object.keys(value).length <= 32, "at most 32 params")
        .default({}),
    })
    .strict(),
  /**
   * A question about meaning, which MELRA poses and never answers: the kernel
   * runs no model (#54). The task waits in `waiting_user` for a verdict from
   * outside (`melra_task_judge`) and fails closed when none comes. Its strength is always
   * `semantic`, and it is never the only evidence for a destructive effect
   * that the actor did not report itself.
   */
  z
    .object({
      type: z.literal("semantic"),
      question: z
        .string()
        .min(1)
        .max(2_000)
        .describe("A yes/no question about this effect's result, for a judge outside MELRA. Stored and shown as written, minus secret shapes."),
      artifacts: z
        .array(z.string().max(512).regex(/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/))
        .max(10)
        .default([])
        .describe("Dotted paths into this operation's recorded result (json.total, path), never content."),
    })
    .strict(),
]);

export type EvidencePredicate = z.infer<typeof EvidencePredicateSchema>;

/**
 * A check MELRA derives from the request itself and makes after the effect,
 * whatever the caller declared, recorded apart from the caller's evidence.
 * Only where the request fixes the end state exactly: a file write, mkdir,
 * delete or move, and a memory delete. `directory_exists` (through links, as
 * mkdir is satisfied), `file_present` (the entry itself, a dangling link
 * included) and `memory_absent` are the kernel's alone; a request cannot
 * declare them.
 */
export type KernelCheck =
  | Extract<EvidencePredicate, { type: "file_hash" | "file_absent" }>
  | { type: "directory_exists" | "file_present"; path: string }
  | { type: "memory_absent"; id: string; scope: MemoryScope };

export const PrincipalKindSchema = z.enum([
  "organization",
  "human",
  "harness",
  "agent",
  "session",
  "subagent",
  "service",
]);

export const PrincipalSchema = z
  .object({
    kind: PrincipalKindSchema,
    id: z.string().min(1).max(200),
  })
  .strict();

/**
 * Who is asking, and on whose behalf.
 *
 * `principal` is the immediate caller — the agent or session that dispatched
 * this effect. `onBehalfOf` is the delegation chain behind it, outermost first
 * (organization → human → harness → parent agent), so a receipt answers "who
 * authorised this" rather than only "what ran". MELRA does not authenticate any
 * of it; a link is a claim the layer above makes, and it is worth exactly as
 * much as that layer's own boundary.
 */
export const IdentitySchema = z
  .object({
    principal: PrincipalSchema,
    onBehalfOf: z.array(PrincipalSchema).max(7).default([]),
  })
  .strict();

export type Principal = z.infer<typeof PrincipalSchema>;
export type Identity = z.infer<typeof IdentitySchema>;

/** The one principal assumed when a caller declares none. */
export const LOCAL_IDENTITY: Identity = {
  principal: { kind: "agent", id: "local" },
  onBehalfOf: [],
};

export function principalRef(principal: Principal): string {
  return `${principal.kind}:${principal.id}`;
}

/**
 * Who a transport says is calling: a client it authenticated, by principal, or
 * `operator` for whoever holds the machine's own key (the standing HTTP token,
 * stdio, the CLI), which has no name.
 */
export function callerRef(client?: Principal): string {
  return client === undefined ? "operator" : principalRef(client);
}

/**
 * Records a caller the transport authenticated above whatever the request
 * declared.
 *
 * The authenticated link sits at the outermost end, because anything the
 * client names — a session, a subagent — is inside it and never above it. A
 * request that declared nothing is simply that client acting for itself. This
 * is the one link in a chain that is not a claim; the rest still are, so a
 * capability grant matching the immediate principal is a narrowing control
 * rather than an authentication boundary.
 */
export function attributeTo(
  principal: Principal,
  identity?: Identity,
): Identity {
  if (identity === undefined) return { principal, onBehalfOf: [] };
  const onBehalfOf = [principal, ...identity.onBehalfOf];
  if (onBehalfOf.length > 7) throw new Error("identity_chain_too_deep");
  return { principal: identity.principal, onBehalfOf };
}

/** The delegation chain as one line, outermost first. */
export function delegationChain(identity: Identity): string {
  return [...identity.onBehalfOf, identity.principal]
    .map(principalRef)
    .join("/");
}

export const TaskBudgetSchema = z
  .object({
    maxSteps: z.number().int().min(1).max(100).default(10),
    maxDurationMs: z.number().int().min(100).max(900_000).default(120_000),
    maxRetries: z.number().int().min(0).max(10).default(2),
  })
  .strict();

export const TaskRequestSchema = z
  .object({
    goal: z
      .string()
      .min(1)
      .max(10_000)
      .describe(
        "Why this task is being run, in one human-readable sentence. It is stored as written in task records and certificates, with only recognisable secret formats removed, so never put credentials, URL query values or other secrets in it.",
      ),
    operation: OperationSchema.describe("The one effect to run: a kind (file, terminal, browser, memory, computer, http or system), an action (melra_capabilities lists each kind's actions) and that kind's fields. MELRA classifies it as read, mutate or destructive; policy then allows it, asks for approval or denies it."),
    // These three carry the rules callers get wrong, and a description is the
    // only channel that reaches a model reading the tool's JSON Schema.
    constraints: z
      .array(z.string().max(2_000))
      .max(50)
      .default([])
      .describe(
        "Leave empty. Freeform prose cannot be enforced, so a non-empty array is denied with freeform_constraints_not_enforceable. Express real limits as forbiddenEffects, budget, or requiredEvidence.",
      ),
    forbiddenEffects: z
      .array(z.enum(["read", "mutate", "destructive"]))
      .max(3)
      .default([])
      .describe(
        "Effects this task must never take. Denied before the adapter runs, and honoured even in unhinged mode. Forbidding mutate also forbids destructive. destructive is only a file delete and a memory delete or clear; every other change is mutate, including a terminal command that deletes (rm, git clean) and an HTTP request other than GET or HEAD (DELETE too), so forbid mutate to exclude those.",
      ),
    budget: TaskBudgetSchema.default({
      maxSteps: 10,
      maxDurationMs: 120_000,
      maxRetries: 2,
    }).describe("maxDurationMs (100-900000, default 120000) is timed from the first attempt: once it passes, no retry starts, a terminal run or browser, computer or http operation is aborted, and so are the independent reads verifying its effect (http_resource_matches and a registered verifier's probe). maxRetries (0-10, default 2) retries only reads whose adapter throws. maxSteps (1-100, default 10) limits nothing."),
    requiredEvidence: z
      .array(EvidencePredicateSchema)
      .max(20)
      .default([])
      .describe(
        "Predicates that must hold after execution for the task to be verified_success. A non-read operation needs them unless MELRA derives a default for it; outside unsafe-local mode one with neither is denied with mutation_requires_evidence. An adapter that succeeded while a predicate failed is partial, never success. These do not replace the checks MELRA makes of its own after a file write, mkdir, delete or move or a memory delete (the task's kernelChecks), and one of those failing is partial too. A semantic predicate is never answered by MELRA: the task waits in waiting_user for melra_task_judge and fails closed at expiry. Beside semantic, a destructive effect also needs file_exists, file_absent, file_hash or http_resource_matches, or outside unsafe-local mode it is denied with semantic_only_destructive; semantic beside reconciliation is denied with semantic_evidence_not_reconcilable.",
      ),
    reconciliation: z
      .array(EvidencePredicateSchema)
      .max(5)
      .default([])
      .describe(
        "How to settle this effect if MELRA never learns whether it happened — a request that went out and was never answered, or a crash mid-flight. Read against the facts that were true before the call (idempotencyKey, url, method), never against a response, because there is none. Declaring these makes the executionGuarantee reconciliation-required instead of at-most-once. An http_resource_matches miss within its settleMs (default 30000) of the task parking is not read as a no: the task stays recovery_required (reconciliation_settling) until it is asked again after that; set settleMs 0 only for a provider whose reads always show its latest writes.",
      ),
    identity: IdentitySchema.optional().describe(
      "Who is asking, and on whose behalf. Recorded on the task and every receipt, and matched against policy.capabilities when the operator has issued grants. Omitted means the implicit local principal.",
    ),
  })
  .strict();

export type TaskRequest = z.infer<typeof TaskRequestSchema>;
export type TaskRequestInput = z.input<typeof TaskRequestSchema>;
export type TaskBudget = z.infer<typeof TaskBudgetSchema>;

export const EffectSchema = z.enum(["read", "mutate", "destructive"]);
export const RiskSchema = z.enum(["low", "medium", "high", "critical"]);
export const PolicyOutcomeSchema = z.enum(["allow", "deny", "confirm"]);

/**
 * What an operation reaches for, as opposed to what it is named. `npm test` and
 * `npm install` are the same allowlisted command; only the second one installs
 * a package and talks to a registry. Traits are what `policy.deniedTraits`
 * matches on and what a caller sees before it approves.
 */
export const CapabilityTraitSchema = z.enum(["package-install", "network"]);

export const PolicyDecisionSchema = z
  .object({
    outcome: PolicyOutcomeSchema,
    effect: EffectSchema,
    risk: RiskSchema,
    reason: z.string(),
    code: z
      .enum(Object.keys(REASON_CODES) as [ReasonCode, ...ReasonCode[]])
      .optional()
      .describe(
        "The stable code reason starts with (the text before its first colon), from docs/REASON_CODES.md. Absent on older decisions.",
      ),
    policyVersion: z.string(),
    policyDigest: z
      .string()
      .max(128)
      .optional()
      .describe(
        "The policy file the decision was made under: sha256: and the hex SHA-256 of its bytes, or default:<MELRA version> with no file. Unlike policyVersion it changes with any edit. It covers the file's bytes only: not the defaults for keys the file leaves out, which follow the MELRA version, nor the workspace root or the mode and unsafe-local overrides. Absent on older decisions.",
      ),
    traits: z
      .array(CapabilityTraitSchema)
      .max(8)
      .default([])
      .describe(
        "What the operation reaches for beyond the local workspace. Denied by policy.deniedTraits; shown so an approver knows a command installs packages or contacts another host before approving it.",
      ),
  })
  .strict();

export type PolicyDecision = z.infer<typeof PolicyDecisionSchema>;
export type CapabilityTrait = z.infer<typeof CapabilityTraitSchema>;
export type Effect = z.infer<typeof EffectSchema>;
export type Risk = z.infer<typeof RiskSchema>;

export const ApprovalChallengeSchema = z
  .object({
    approvalId: z.string().uuid(),
    taskId: z.string().uuid(),
    actionDigest: z.string().regex(/^[a-f0-9]{64}$/),
    phrase: z.string().optional(),
    expiresAt: z.string().datetime(),
  })
  .strict();

export type ApprovalChallenge = z.infer<typeof ApprovalChallengeSchema>;

export const ApprovalResponseSchema = z
  .object({
    approvalId: z.string().uuid(),
    phrase: z.string().min(1).max(256),
  })
  .strict();

export type ApprovalResponse = z.infer<typeof ApprovalResponseSchema>;

/**
 * Bounded authority to take one kind of effect, issued to a principal by the
 * operator rather than derived from a credential.
 *
 * `capability` and `target` are matched against what `classifyOperation`
 * reports, with `*` standing for any run of characters on one line (a lone `*`
 * matches every value), so `file.*` over `/repo/build/*` grants file work
 * inside one directory and nothing else. An
 * empty grant list means no capability narrowing is configured — the rest of
 * policy still applies. A non-empty list is a closed world: an effect with no
 * matching grant is denied before any allowlist is consulted.
 */
export const CapabilityGrantSchema = z
  .object({
    id: z.string().min(1).max(200),
    capability: z.string().min(1).max(200),
    effects: z.array(EffectSchema).min(1).max(3),
    target: z.string().min(1).max(4096).default("*"),
    /** `kind:id` of the holder, matched against the immediate principal. */
    principal: z.string().min(1).max(200).default("*"),
    validUntil: z.string().datetime().optional(),
    /**
     * Policy version this grant was issued against. A grant that names a
     * version the running policy no longer has is refused rather than silently
     * reinterpreted under different rules. It follows the `version` label, so
     * an edit that keeps the label keeps the grant.
     */
    policyVersion: z.string().max(64).optional(),
    /**
     * How many times this grant may be spent, ever.
     *
     * `validUntil` bounds a window; this bounds what happens inside it. The
     * count is durable, so a restart does not refill it, and is drawn once per
     * task whenever the adapter may have run (it returned, or threw an
     * outcome-unknown error), whatever the evidence then says. A refusal, a
     * cancel before the adapter ran, an adapter error saying nothing went out,
     * or a duplicate stopped before it ran does not draw it down.
     */
    maxOperations: z.number().int().min(1).max(1_000_000).optional(),
    /**
     * Money bounds, for grants over effects that move some.
     *
     * A grant carrying this block covers *only* operations that declare a
     * matching `spend` (see `HttpOperationSchema`), so an undeclared spend is
     * an ungranted one rather than a free one. `name` and `account` are
     * compared exactly, not as patterns: `stripe` and `stripe-test` are
     * different providers and a grant meaning one must not cover the other.
     */
    provider: z
      .object({
        name: z.string().min(1).max(100),
        account: z.string().min(1).max(200).optional(),
        /** Ceiling on one operation's declared amount, in minor units. */
        amountMax: z.number().int().min(0).max(1_000_000_000_000).optional(),
        /** Ceiling on declared amounts committed in the last 24 hours. */
        dailyMax: z.number().int().min(0).max(1_000_000_000_000).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export type CapabilityGrant = z.infer<typeof CapabilityGrantSchema>;

/**
 * One secret the kernel holds so the agent does not have to.
 *
 * The whole point is the asymmetry between the two lists. `hosts` says where
 * the secret may travel; `capability` says what may be done while holding it.
 * A request to a host outside `hosts` is sent *without* the credential, because
 * a secret that follows the caller wherever it points is not scoped to
 * anything. A request to a host inside `hosts` that the capability does not
 * cover is *refused* — that is the caller reaching past the authority it was
 * delegated, and it is the difference between possessing a credential and
 * possessing authority.
 */
export const CredentialDefinitionSchema = z
  .object({
    source: z.union(
      [
        z.object({ env: z.string().min(1).max(256) }).strict(),
        z.object({ file: z.string().min(1).max(4096) }).strict(),
      ],
      // Rather than zod's bare "Invalid input", which names neither shape.
      { error: 'expected {"env": ...} or {"file": ...}' },
    ),
    inject: z
      .object({
        header: z.string().min(1).max(256),
        /** Prefix written before the secret, e.g. `Bearer`. */
        scheme: z.string().max(64).optional(),
      })
      .strict(),
    /**
     * Hosts the secret may be sent to. `*` matches any run of characters on
     * one line, and `*` alone every host.
     */
    hosts: z.array(z.string().min(1).max(256)).min(1).max(64),
    /**
     * Matched against `<capability>:<target>` as `classifyOperation` reports
     * them — `http.post:https://api.stripe.com/v1/refunds/re_1` against
     * `http.post:https://api.stripe.com/v1/refunds/*`.
     */
    capability: z.string().min(1).max(512),
  })
  .strict();

export type CredentialDefinition = z.infer<typeof CredentialDefinitionSchema>;

export const CredentialsSchema = z
  .record(z.string().min(1).max(128), CredentialDefinitionSchema)
  .refine((value) => Object.keys(value).length <= 64, {
    message: "too_many_credentials",
  });

/**
 * Where the tools a command may run keep their logins, under home. The
 * per-command sandbox denies reading or writing each one unless the policy
 * file allows it back in `sandbox.readable`.
 */
export const HOME_SECRETS = [
  "~/.ssh",
  "~/.aws",
  "~/.azure",
  "~/.config/gcloud",
  "~/.config/gh",
  "~/.config/git/credentials",
  "~/.git-credentials",
  "~/.docker/config.json",
  "~/.kube",
  "~/.gnupg",
  "~/.netrc",
  "~/.npmrc",
  "~/.yarnrc.yml",
  "~/.pypirc",
  "~/.gem/credentials",
  "~/.cargo/credentials",
  "~/.cargo/credentials.toml",
  "~/.terraform.d/credentials.tfrc.json",
  "~/.vault-token",
  "~/.password-store",
  "~/Library/Keychains",
] as const;

/**
 * The OS sandbox each terminal command runs in. `use` absent follows the
 * mode: `on` in enforced mode, `if-available` in developer mode. `if-available`
 * starts without one where none works, and in enforced mode that is the
 * operator's recorded opt-out. `off` runs every command with MELRA's own
 * rights, which enforced mode refuses.
 */
export const SandboxPolicySchema = z
  .object({
    use: z.enum(["on", "off", "if-available"]).exactOptional(),
    // Programs, by name as in allowedCommands, that may create symbolic links.
    symlinks: z.array(z.string().min(1).max(256)).max(64).exactOptional(),
    // Programs, by name as in allowedCommands, that may bind and listen on localhost under Seatbelt.
    listen: z.array(z.string().min(1).max(256)).max(64).exactOptional(),
    readable: z.array(z.enum(HOME_SECRETS)).exactOptional(),
    // The account a command runs as where MELRA itself can switch to one.
    user: z
      .object({
        uid: z.number().int().min(1).max(2 ** 32 - 2),
        gid: z.number().int().min(1).max(2 ** 32 - 2),
      })
      .strict()
      .exactOptional(),
  })
  .strict();

const MAX_APPROVAL_TTL_MS = 24 * 60 * 60_000;
/** How far ahead a shadow step-up rule's end may be, from when the policy loads. */
export const MAX_SHADOW_DAYS = 90;

/**
 * A rule that a yes counts only when made with a fresh re-authentication
 * (`reauth`), or only while the approving session is young enough
 * (`maxAuthAgeMs`), or both. It can only hold a yes back, never give one.
 * `gate: "shadow"` records what it would refuse and blocks nothing, until
 * `shadowUntil`; then it enforces with no edit.
 */
export const ApprovalStepUpSchema = z
  .object({
    reauth: z.boolean().exactOptional(),
    maxAuthAgeMs: z.number().int().min(1_000).max(MAX_APPROVAL_TTL_MS).exactOptional(),
    gate: z.enum(["shadow", "enforce"]).exactOptional(),
    shadowUntil: z.string().datetime().exactOptional(),
  })
  .strict()
  .superRefine((rule, context) => {
    if (rule.reauth !== true && rule.maxAuthAgeMs === undefined) {
      context.addIssue({ code: "custom", message: "policy_step_up_empty" });
    }
    if (rule.gate === "shadow") {
      if (rule.shadowUntil === undefined) {
        context.addIssue({ code: "custom", message: "policy_step_up_shadow_needs_end", path: ["shadowUntil"] });
      } else if (Date.parse(rule.shadowUntil) > Date.now() + MAX_SHADOW_DAYS * 86_400_000) {
        context.addIssue({ code: "custom", message: "policy_step_up_shadow_too_long", path: ["shadowUntil"] });
      }
    } else if (rule.shadowUntil !== undefined) {
      context.addIssue({ code: "custom", message: "policy_step_up_end_without_shadow", path: ["shadowUntil"] });
    }
  });

export type ApprovalStepUp = z.infer<typeof ApprovalStepUpSchema>;
const APPROVAL_TTL_INVALID = `policy_approval_ttl_invalid: must be a whole number of milliseconds from 1 to ${MAX_APPROVAL_TTL_MS} (24 hours)`;

/**
 * A policy file as written, every key optional (`loadPolicy` fills in the
 * defaults).
 *
 * Strict at every level because the file is a trust boundary. Read loosely, a
 * typo'd key (`"allowedComands"`) was dropped for the default the operator
 * meant to replace, and a wrong type flowed straight into policy:
 * `"unhinged": "false"` is a truthy string and switched the guardrails off.
 * `approvalTtlMs` keeps its range and its code, `policy_approval_ttl_invalid`,
 * as one problem among the others rather than ahead of them.
 */
export const PolicyFileSchema = z
  .object({
    version: z.string().exactOptional(),
    workspaceRoot: z.string().exactOptional(),
    // An empty entry, as an unset variable leaves, is no name: in the domain
    // allowlist it matched every host written with a trailing dot.
    allowedCommands: z.array(z.string().min(1)).exactOptional(),
    allowedDomains: z.array(z.string().min(1)).exactOptional(),
    allowLocalhost: z.boolean().exactOptional(),
    popups: z.enum(["allow", "block"]).exactOptional(),
    mutations: z.enum(["deny", "confirm"]).exactOptional(),
    // A window of zero, a negative one or a string would leave every challenge
    // expired, or never expiring.
    approvalTtlMs: z
      .number({ error: APPROVAL_TTL_INVALID })
      .refine((ttl) => Number.isInteger(ttl) && ttl >= 1 && ttl <= MAX_APPROVAL_TTL_MS, APPROVAL_TTL_INVALID)
      .exactOptional(),
    maxPendingApprovals: z.number().int().min(1).max(10_000).exactOptional(),
    maxCallsPerMinute: z.number().int().min(1).max(1_000_000).exactOptional(),
    maxFileBytes: z.number().exactOptional(),
    memoryRetention: z
      .object({ maxAgeDays: z.number().exactOptional(), maxPerScope: z.number().exactOptional() })
      .strict()
      .exactOptional(),
    deniedTraits: z.array(CapabilityTraitSchema).exactOptional(),
    capabilities: z.array(CapabilityGrantSchema).max(200).exactOptional(),
    credentials: CredentialsSchema.exactOptional(),
    circuitBreaker: z
      .object({ threshold: z.number().exactOptional(), cooldownMs: z.number().exactOptional() })
      .strict()
      .exactOptional(),
    unhinged: z.boolean().exactOptional(),
    sandbox: SandboxPolicySchema.exactOptional(),
    approvalStepUp: ApprovalStepUpSchema.exactOptional(),
    // `deployment_mode_unknown` as the flag and MELRA_MODE give it, but with
    // the file and path, so a typo here is not blamed on the environment.
    mode: z
      .string()
      .refine((value) => {
        try {
          deploymentMode(value);
          return true;
        } catch {
          return false;
        }
      }, "deployment_mode_unknown")
      .exactOptional(),
  })
  .strict();

export type PolicyFileInput = z.input<typeof PolicyFileSchema>;

/**
 * What MELRA promises about how many times an effect can run.
 *
 * Stating it is the point. The rule that mutations are never retried already
 * governed execution, but it lived inside the controller, so a caller setting
 * `budget.maxRetries: 3` on a write had no way to learn that the number would
 * be ignored. Derived from the classified effect, never taken from the caller —
 * a caller that could declare its own `POST` `provider-idempotent` would have
 * bought itself a retry it is not entitled to.
 */
export type ExecutionGuarantee =
  /** No state change, so there is nothing to guarantee. Freely retried. */
  | "read-only"
  /** Executed zero or one times. Never retried. */
  | "at-most-once"
  /** May run more than once; the caller must tolerate a repeat. */
  | "at-least-once"
  /** Retry-safe because the provider dedupes on a key MELRA sends. */
  | "provider-idempotent"
  /** Outcome may be unknown after a crash; a reconciliation pass decides. */
  | "reconciliation-required"
  /** Undone by a declared compensating effect. */
  | "compensatable";

/**
 * How the kernel is deployed. Not a property of a request — a property of the
 * process, recorded on every effect that process runs.
 *
 * `developer` is the default and the reason MELRA can be tried in thirty
 * seconds: it governs the effects it is asked for, and says plainly that a
 * harness holding a native terminal as well makes it optional. `enforced` is the
 * operator asserting the alternative has been removed. MELRA cannot check that
 * assertion from inside the process, so it does the part it can: it closes every
 * door of its own that would contradict the claim.
 */
export type DeploymentMode = "developer" | "enforced";

/**
 * Only the exact word counts. A stray `MELRA_MODE=Enforced` left in a shell
 * profile is a typo, and quietly reading it as developer mode would hand back
 * the bypasses the operator thought they had turned off.
 */
export function deploymentMode(value: string | undefined): DeploymentMode {
  const raw = value?.trim().toLowerCase();
  if (raw === undefined || raw === "" || raw === "developer") return "developer";
  if (raw === "enforced") return "enforced";
  throw new Error("deployment_mode_unknown");
}

/**
 * `at-least-once`, `provider-idempotent` and `compensatable` still need an
 * adapter that can offer them, so nothing derives those three yet.
 * `reconciliation-required` is real: a caller that declared `reconciliation`
 * predicates has given MELRA a way to settle an outcome it could not observe,
 * and that is a different promise from `at-most-once`, which says the effect
 * ran zero or one times but not which.
 */
export function executionGuaranteeFor(
  effect: Effect,
  /** Whether the request declared a way to settle an unknown outcome. */
  reconcilable = false,
): ExecutionGuarantee {
  if (effect === "read") return "read-only";
  return reconcilable ? "reconciliation-required" : "at-most-once";
}

/**
 * Prefix on an adapter error that does *not* claim the effect failed to happen.
 *
 * The distinction is the whole of it. A request that never left the machine —
 * DNS failure, connection refused — definitely did nothing, and `failed` is the
 * truth. A request that was written to the socket and went unanswered is a
 * different fact: the far end may have done the work and lost the reply.
 * Reporting the second as `failed` is the one lie a kernel that owns effects
 * cannot afford to tell, so an adapter that can tell the two apart marks it and
 * the executor parks the task for reconciliation instead of asserting either
 * outcome.
 */
export const OUTCOME_UNKNOWN_PREFIX = "effect_outcome_unknown:";

/** Wraps a reason as an error whose outcome MELRA cannot determine. */
export function outcomeUnknown(reason: string): Error {
  return new Error(
    isOutcomeUnknown(reason) ? reason : `${OUTCOME_UNKNOWN_PREFIX}${reason}`,
  );
}

export function isOutcomeUnknown(message: string): boolean {
  return message.startsWith(OUTCOME_UNKNOWN_PREFIX);
}

const RETRIABLE: ReadonlySet<ExecutionGuarantee> = new Set([
  "read-only",
  "at-least-once",
  "provider-idempotent",
]);

/**
 * Whether more than one attempt is permitted. The executor asks the guarantee
 * rather than re-deriving the rule from the effect, so the promise on the
 * contract and the behaviour in the loop cannot drift apart.
 */
export function allowsRetry(guarantee: ExecutionGuarantee): boolean {
  return RETRIABLE.has(guarantee);
}

/**
 * One bounded effect, named as a single object.
 *
 * Every field here already governed execution; the contract is what they are
 * called together. It is derived from a persisted task rather than supplied,
 * so there is no second input path that could describe an effect differently
 * from the one that will run.
 */
export interface EffectContract {
  contractVersion: string;
  taskId: string;
  identity: Identity;
  capability: string;
  operation: Operation;
  effect: Effect;
  risk: Risk;
  target: string;
  traits: CapabilityTrait[];
  /** How many times this effect can run. See `ExecutionGuarantee`. */
  executionGuarantee: ExecutionGuarantee;
  /** Effects this request refuses for itself, honoured even in unhinged mode. */
  forbiddenEffects: Effect[];
  /** What must hold afterwards for the effect to count as a success. */
  postconditions: EvidencePredicate[];
  budget: TaskBudget;
  idempotencyKey?: string;
  policy: PolicyDecision;
  authorization?: ApprovalChallenge;
  metadata: { goal: string };
}

export const WorkflowNodeIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/);

const NodeBaseSchema = z.object({
  id: WorkflowNodeIdSchema,
  dependsOn: z.array(WorkflowNodeIdSchema).max(100).default([]),
});

export const OperationNodeSchema = NodeBaseSchema.extend({
  type: z.literal("operation"),
  request: TaskRequestSchema,
}).strict();

export const ApprovalNodeSchema = NodeBaseSchema.extend({
  type: z.literal("approval"),
  forNodeId: WorkflowNodeIdSchema,
}).strict();

export const ConditionNodeSchema = NodeBaseSchema.extend({
  type: z.literal("condition"),
  sourceNodeId: WorkflowNodeIdSchema,
  predicate: EvidencePredicateSchema,
  whenTrue: z.array(TaskRequestSchema).max(50).default([]),
  whenFalse: z.array(TaskRequestSchema).max(50).default([]),
}).strict();

export const ParallelNodeSchema = NodeBaseSchema.extend({
  type: z.literal("parallel"),
  branches: z
    .array(z.array(TaskRequestSchema).min(1).max(50))
    .min(2)
    .max(20),
}).strict();

export const BoundedLoopNodeSchema = NodeBaseSchema.extend({
  type: z.literal("bounded_loop"),
  body: z.array(TaskRequestSchema).min(1).max(50),
  maxIterations: z.number().int().min(1).max(100),
  until: EvidencePredicateSchema.optional(),
}).strict();

export const CheckpointNodeSchema = NodeBaseSchema.extend({
  type: z.literal("checkpoint"),
}).strict();

export const CompensationNodeSchema = NodeBaseSchema.extend({
  type: z.literal("compensation"),
  forNodeId: WorkflowNodeIdSchema,
  request: TaskRequestSchema,
}).strict();

// A workflow that needs a person to answer something stops here. The answer is
// supplied to `advance` and recorded on the node; who gave it, through which
// channel and when go on its `workflow.node_changed` event, not the node, so an
// older MELRA sharing the home still reads the run. No later node reads the
// answer or branches on it: any valid answer completes the node and releases
// its dependents, so it is a record of what was said, not a gate, and not an
// approval to run a pending mutation.
export const HumanInputNodeSchema = NodeBaseSchema.extend({
  type: z.literal("human_input"),
  prompt: z.string().min(1).max(2_000),
  // Free text is unconstrained by design; `choices` narrows it to a fixed set.
  choices: z.array(z.string().min(1).max(200)).max(20).default([]),
  maxLength: z.number().int().min(1).max(10_000).default(1_000),
  // `operator`: an enforced kernel takes the answer only from an operator, out
  // of band, and refuses one the agent sends. Absent means `any`. Optional
  // rather than defaulted, so a definition that leaves it out is stored as
  // before and an older MELRA sharing the home still reads it.
  answeredBy: z.enum(["operator", "any"]).optional(),
}).strict();

// Delegation hands a named sub-goal to an outside worker (another agent, a
// person, a queue). MELRA does not execute it — it records the handoff and
// waits for a result, so the run stays governed and receipted either way.
export const DelegationNodeSchema = NodeBaseSchema.extend({
  type: z.literal("delegation"),
  assignee: z.string().min(1).max(200),
  goal: z
    .string()
    .min(1)
    .max(2_000)
    .describe(
      "What the assignee is asked to do, in human-readable words. It is stored as written in the workflow's definition and the run's state and events, with only recognisable secret formats removed, so never put credentials or other secrets in it.",
    ),
  requiredEvidence: z.array(EvidencePredicateSchema).max(20).default([]),
}).strict();

export const WorkflowNodeSchema = z.discriminatedUnion("type", [
  OperationNodeSchema,
  ApprovalNodeSchema,
  ConditionNodeSchema,
  ParallelNodeSchema,
  BoundedLoopNodeSchema,
  CheckpointNodeSchema,
  CompensationNodeSchema,
  HumanInputNodeSchema,
  DelegationNodeSchema,
]);

// What an operator supplies to `advance` to satisfy a waiting human_input or
// delegation node.
export const WorkflowInputSchema = z
  .object({
    nodeId: WorkflowNodeIdSchema,
    value: z.string().min(1).max(10_000),
  })
  .strict();

export type WorkflowInput = z.infer<typeof WorkflowInputSchema>;

export const WorkflowDefinitionSchema = z
  .object({
    schemaVersion: z.literal("1.0.0"),
    id: z.string().uuid(),
    version: z.number().int().positive(),
    name: z.string().min(1).max(200),
    description: z.string().max(2_000).optional(),
    nodes: z.array(WorkflowNodeSchema).min(1).max(500),
    budget: TaskBudgetSchema.optional(),
  })
  .strict();

export const WorkflowStatusSchema = z.enum([
  "draft",
  "planned",
  "awaiting_approval",
  // Blocked on a person supplying input. Distinct from `paused`/`suspended`,
  // which are operator halts: this one clears by answering, not by resuming.
  "awaiting_input",
  "running",
  "paused",
  "suspended",
  "partially_complete",
  "verified_complete",
  "recovery_required",
  "failed",
  "cancelled",
]);

export const WorkflowNodeStatusSchema = z.enum([
  "pending",
  "ready",
  "awaiting_approval",
  "awaiting_input",
  "running",
  "verifying",
  "verified_complete",
  "skipped",
  "recovery_required",
  "failed",
  "cancelled",
  "compensated",
]);

export const EncryptedPayloadSchema = z
  .object({
    version: z.literal(1),
    algorithm: z.literal("aes-256-gcm"),
    iv: z.string().regex(/^[A-Za-z0-9_-]+$/),
    ciphertext: z.string().regex(/^[A-Za-z0-9_-]+$/),
    tag: z.string().regex(/^[A-Za-z0-9_-]+$/),
  })
  .strict();

export const WorkflowEventSchema = z
  .object({
    schemaVersion: z.literal("1.0.0"),
    id: z.string().uuid(),
    aggregateId: z.string().uuid(),
    sequence: z.number().int().positive(),
    traceId: z.string().uuid(),
    type: z.string().regex(/^[a-z]+(?:\.[a-z_]+)+$/),
    data: z.record(z.string(), z.unknown()),
    occurredAt: z.string().datetime(),
  })
  .strict();

export const WorkflowNodeStateSchema = z
  .object({
    status: WorkflowNodeStatusSchema,
    taskIds: z.array(z.string().uuid()).max(5_000).default([]),
    approval: ApprovalChallengeSchema.optional(),
    iterations: z.number().int().min(0).max(100).optional(),
    // What a human_input or delegation node is waiting on, and what it got.
    prompt: z.string().max(2_000).optional(),
    input: z.string().max(10_000).optional(),
    error: z.string().max(10_000).optional(),
  })
  .strict();

export const WorkflowRunSchema = z
  .object({
    schemaVersion: z.literal("1.0.0"),
    id: z.string().uuid(),
    definitionId: z.string().uuid(),
    definitionVersion: z.number().int().positive(),
    status: WorkflowStatusSchema,
    stateVersion: z.number().int().positive(),
    nodes: z.record(WorkflowNodeIdSchema, WorkflowNodeStateSchema),
    traceId: z.string().uuid(),
    error: z.string().max(10_000).optional(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export const WorkflowSnapshotSchema = z
  .object({
    schemaVersion: z.literal("1.0.0"),
    workflowId: z.string().uuid(),
    sequence: z.number().int().positive(),
    run: WorkflowRunSchema,
    createdAt: z.string().datetime(),
  })
  .strict()
  .refine((snapshot) => snapshot.sequence === snapshot.run.stateVersion, {
    message: "sequence must match run.stateVersion",
    path: ["sequence"],
  });

export const WorkflowAdvanceResultSchema = z
  .object({
    run: WorkflowRunSchema,
    tasks: z.array(z.record(z.string(), z.unknown())),
    events: z.array(WorkflowEventSchema),
  })
  .strict();

export const WorkflowPlanInputSchema = z
  .object({
    definition: WorkflowDefinitionSchema.describe("The workflow: schemaVersion \"1.0.0\", an id (UUID) and positive version you choose, a name, and 1-500 nodes linked by dependsOn, of the types melra_capabilities lists under workflowNodes. Different content under an existing id and version fails with workflow_definition_conflict; bump version."),
  })
  .strict();

export const WorkflowAdvanceInputSchema = z
  .object({
    workflowId: z.string().uuid().describe("The run id melra_workflow_plan returned, not the definition's id. An unknown id fails with workflow_not_found; workflow_lease_held means something else holds the run's lease, so retry later; workflow_lease_lost means the run was taken over mid-advance once this advance's lease had lapsed, by another process's recovery or by an operator's halt or cancel, so advance again later."),
    approvals: z.array(ApprovalResponseSchema).max(50).default([]).describe("Answers to challenges this run waits on, each {approvalId, phrase} copied from a waiting task's approval and matched by approvalId; unmatched entries are ignored. Must be empty in enforced mode (approval_in_band_refused)."),
    // Answers for nodes parked on a person. Supplied on the same call that
    // resumes the wave, so one round trip both answers and advances.
    inputs: z.array(WorkflowInputSchema).max(50).default([]).describe("Answers for awaiting_input nodes as {nodeId, value}, matched by nodeId and ignored for nodes this call does not run. A human_input value must fit the node's maxLength and any choices, and completes the node whatever it says: later nodes do not read it. In enforced mode an answer for a human_input node whose answeredBy is operator is refused (workflow_input_in_band_refused:<nodeId>) and the node keeps waiting for `melra workflow advance <workflowId> --input <nodeId>=<value>`. A delegation value is the delegate's report, and any requiredEvidence on the node still decides."),
  })
  .strict();

export const WorkflowIdInputSchema = z
  .object({
    workflowId: z.string().uuid().describe("The run id melra_workflow_plan returned, not the definition's id. An unknown id fails with workflow_not_found."),
  })
  .strict();

// Operator halts and their reversal. One tool with an action beats three tools
// that differ only in a verb.
export const WorkflowControlInputSchema = z
  .object({
    workflowId: z.string().uuid().describe("The run id melra_workflow_plan returned, not the definition's id. An unknown id fails with workflow_not_found; workflow_lease_held means an advance holds the run's lease, so retry once it returns."),
    action: z.enum(["pause", "resume", "suspend"]).describe("pause or suspend halts the run (same effect; only the status name differs) and fails with workflow_not_haltable on a verified_complete, cancelled or failed run. resume lifts either halt and runs nothing; on a run not halted it fails with workflow_not_paused, and in enforced mode, on a halt an operator made, with workflow_resume_needs_operator."),
  })
  .strict();

export type WorkflowNodeId = z.infer<typeof WorkflowNodeIdSchema>;
export type OperationNode = z.infer<typeof OperationNodeSchema>;
export type ApprovalNode = z.infer<typeof ApprovalNodeSchema>;
export type ConditionNode = z.infer<typeof ConditionNodeSchema>;
export type ParallelNode = z.infer<typeof ParallelNodeSchema>;
export type BoundedLoopNode = z.infer<typeof BoundedLoopNodeSchema>;
export type CheckpointNode = z.infer<typeof CheckpointNodeSchema>;
export type CompensationNode = z.infer<typeof CompensationNodeSchema>;
export type WorkflowNode = z.infer<typeof WorkflowNodeSchema>;
export type WorkflowDefinition = z.infer<typeof WorkflowDefinitionSchema>;
// What a caller writes, before the schema fills in `dependsOn`, `constraints`,
// `requiredEvidence`, and the rest. Requiring the parsed shape would make an
// author state every default by hand — including `constraints: []`, where any
// other value is a deny.
export type WorkflowDefinitionInput = z.input<typeof WorkflowDefinitionSchema>;
export type WorkflowStatus = z.infer<typeof WorkflowStatusSchema>;
export type WorkflowNodeStatus = z.infer<typeof WorkflowNodeStatusSchema>;
export type EncryptedPayload = z.infer<typeof EncryptedPayloadSchema>;
export type WorkflowEvent = z.infer<typeof WorkflowEventSchema>;
export type WorkflowNodeState = z.infer<typeof WorkflowNodeStateSchema>;
export type WorkflowRun = z.infer<typeof WorkflowRunSchema>;
export type WorkflowSnapshot = z.infer<typeof WorkflowSnapshotSchema>;
export type WorkflowAdvanceResult = z.infer<
  typeof WorkflowAdvanceResultSchema
>;
export type WorkflowPlanInput = z.infer<typeof WorkflowPlanInputSchema>;
export type WorkflowAdvanceInput = z.infer<typeof WorkflowAdvanceInputSchema>;
export type WorkflowIdInput = z.infer<typeof WorkflowIdInputSchema>;
export type WorkflowControlInput = z.infer<typeof WorkflowControlInputSchema>;
export type HumanInputNode = z.infer<typeof HumanInputNodeSchema>;
export type DelegationNode = z.infer<typeof DelegationNodeSchema>;

export const TaskStatusSchema = z.enum([
  "planned",
  "awaiting_approval",
  "running",
  "verifying",
  "verified_success",
  "partial",
  "failed",
  "cancelled",
  "waiting_user",
  "policy_blocked",
  "budget_exhausted",
  "recovery_required",
]);

export type TaskStatus = z.infer<typeof TaskStatusSchema>;

/**
 * Who said yes to a challenge, through what, and to exactly what. `channel` is
 * `out_of_band` only for a decision recorded through an operator surface while
 * the kernel was in enforced mode, where the agent never held a credential;
 * anything an agent could have produced itself is `in_band`. `renderDigest` is
 * the digest of the effect contract the approver was shown.
 */
export interface ApprovalDecision {
  approvalId: string;
  taskId: string;
  renderDigest: string;
  channel: "in_band" | "out_of_band";
  approver: string;
  decidedAt: string;
  /**
   * The terms the decision was made under, fixed when it was made: until when
   * it may be acted on, and the policy digest and mode then in force. Absent
   * on a decision an older MELRA recorded.
   */
  usableUntil?: string;
  policyDigest?: string;
  mode?: "developer" | "enforced";
  /**
   * Under an `approvalStepUp` rule: one row per press that counted, the first
   * with the decision, then one per re-verify. Absent with no rule.
   */
  auth?: ApprovalAuthRecord[];
  /**
   * On a task's `approvedBy`, under a step-up rule: how the yes that let it
   * run was made, when that session last proved a person was there, and who
   * made the step-up when it was not the decision's approver.
   */
  via?: ApprovalVia;
  authAt?: string;
  verifiedBy?: string;
  /** On a task's `approvedBy`, under a step-up rule: its gate, and in shadow the code it would have given. */
  stepUp?: { gate: "shadow" | "enforce"; wouldRefuse?: ReasonCode };
}

/**
 * How a yes was made. `reauth`: the console's step-up PIN, just typed.
 * `session`: the console's paired tab. `terminal`: a y typed at `melra
 * approve` or `melra run`. `pinned`: `melra approve --yes --render`.
 * `phrase`: the agent echoed the developer-mode phrase. Each surface sets it
 * in code; it is never read from a request, a flag or the environment.
 */
export type ApprovalVia = "reauth" | "session" | "terminal" | "pinned" | "phrase";

/**
 * What an operator surface passes with a yes. `authAt` is when the approving
 * session last proved a person was there; for `reauth` the kernel stamps it.
 */
export interface ApprovalAuth {
  via: Exclude<ApprovalVia, "phrase">;
  authAt?: string;
}

/** One press recorded under a step-up rule (`approval_auth`). */
export interface ApprovalAuthRecord {
  seq: number;
  approver: string;
  via: Exclude<ApprovalVia, "phrase">;
  authAt?: string;
  gate: "shadow" | "enforce";
  /** The code a shadow gate would have given. */
  wouldRefuse?: ReasonCode;
  authDigest: string;
  recordedAt: string;
}

/** Why an operator said no to a challenge. */
export const DenialReasonSchema = z.enum(["wrong_target", "too_broad", "not_now", "never", "other"]);
export type DenialReason = z.infer<typeof DenialReasonSchema>;

/**
 * What an operator surface sends with a no. `note` is for the people reading
 * the record: stored redacted, and never read by MELRA.
 */
export const DenialInputSchema = z
  .object({
    reason: DenialReasonSchema.default("other"),
    note: z.string().min(1).max(1_000).optional(),
  })
  .strict();
export type DenialInput = z.input<typeof DenialInputSchema>;

/**
 * An operator's no to a challenge, recorded once per challenge. Like a
 * decision, `channel` is `out_of_band` only from an enforced process, and
 * `renderDigest` digests the contract an approver would be shown.
 * `operationDigest` is keyed and digests the operation alone, without its
 * task, so the same request planned again has the same one.
 */
export interface ApprovalDenial {
  approvalId: string;
  taskId: string;
  renderDigest: string;
  operationDigest: string;
  channel: "in_band" | "out_of_band";
  approver: string;
  reason: DenialReason;
  note?: string;
  decidedAt: string;
}

/**
 * An answer refused for coming from the agent's side where only an operator
 * answers, or for not matching what it answers (#424). Kept once per task or
 * run and code, the first time; nothing of what was sent is kept. `principal`
 * is the chain the sender declared, if it declared one (a decision's approver,
 * for a decision that does not match), and `client` the client its transport
 * authenticated, if any. An approval sent with `melra workflow advance
 * --approval` or a verdict sent with `melra judge` is not recorded.
 */
export interface Refusal {
  kind: "task" | "workflow";
  subjectId: string;
  code: string;
  mode: string;
  principal?: string;
  client?: string;
  refusedAt: string;
}

/** An answer to a semantic question (#54): no confidence, only these three. */
export const SemanticVerdictSchema = z.enum(["yes", "no", "cannot_tell"]);
export type SemanticVerdict = z.infer<typeof SemanticVerdictSchema>;

/**
 * Who answered a semantic question, through what, and what they said.
 * `judge` is the delegation chain the judge declared, or `cli:<name>` for an
 * operator; `channel` is `out_of_band` only for an operator's verdict in an
 * enforced process on a task that ran enforced, as for an approval. Redacted
 * before it is stored.
 */
export interface SemanticJudgedBy {
  verdict: SemanticVerdict;
  judge: string;
  channel: "in_band" | "out_of_band";
  judgedAt: string;
  rationale?: string;
}

/**
 * One per semantic predicate, written in the save that moves a task to
 * `waiting_user` and kept after it settles. `predicateIndex` indexes
 * `request.requiredEvidence` and the action receipt's evidence; the question
 * itself stays in the request, redacted once. `judgedBy` once answered.
 */
export interface SemanticJudgement {
  judgementId: string;
  predicateIndex: number;
  expiresAt: string;
  judgedBy?: SemanticJudgedBy;
}

export interface TaskRecord {
  id: string;
  request: TaskRequest;
  status: TaskStatus;
  policyDecision: PolicyDecision;
  idempotencyKey?: string;
  attempt?: number;
  approval?: ApprovalChallenge;
  /** What authorised the run, written in the same save that marks it running. */
  approvedBy?: ApprovalDecision;
  /**
   * An operator's no, written in the save that cancels the task. A task its
   * agent cancelled has none.
   */
  denial?: Pick<ApprovalDenial, "reason" | "note" | "channel" | "approver" | "decidedAt">;
  /**
   * An approver's yes, recorded and usable now, on a task still
   * `awaiting_approval`: `melra_execute` with no approval runs it. Added when
   * the task is read (`melra_task_status`, `GET /api/tasks/:id`), never
   * stored; once the task runs, `approvedBy` holds the decision instead.
   */
  approvalDecision?: Pick<ApprovalDecision, "channel" | "approver" | "decidedAt" | "usableUntil">;
  /**
   * The deployment mode the effect ran under, written in that same save, so a
   * receipt or certificate written later by recovery or reconciliation in a
   * process deployed differently still says how the effect was governed.
   */
  mode?: string;
  /** The per-command sandbox that process ran commands in, written beside `mode`, when it ran them in one or had to start without one. */
  sandbox?: string;
  result?: Record<string, unknown>;
  error?: string;
  attempts?: number;
  receiptIds: string[];
  certificateId?: string;
  /** The semantic questions a `waiting_user` task waits on (#54). */
  judgements?: SemanticJudgement[];
  /**
   * What the kernel checks after the effect beside `requiredEvidence`,
   * derived from the request at planning. A write's `sha256` is masked on the
   * stored row, as its content is; the plan response carries it. Absent where
   * nothing is derived, and on a task an earlier version planned.
   */
  kernelChecks?: KernelCheck[];
  /**
   * Who planned it, as `callerRef` names them; a workflow step's task names
   * its run's. Another authenticated client may not act on it or read it. A
   * task planned before callers were recorded names nobody, and stays open to
   * anyone.
   */
  client?: string;
  /** The run a workflow step's task was planned for: it waits while that run is halted. */
  workflowId?: string;
  /**
   * When it first parked as `recovery_required` because its outcome was
   * unknown, where reconciliation's settle window starts; `updatedAt` cannot
   * say, as every later write rewrites it. Absent on a task an earlier
   * version parked, one parked on a semantic judgement, or one never parked.
   */
  parkedAt?: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Assemble the contract for a planned task.
 *
 * `classification` comes from `classifyOperation`, which lives in the policy
 * package; passing it in keeps this file free of dependencies and keeps one
 * classifier authoritative instead of a second copy that could disagree.
 */
export function effectContract(
  task: TaskRecord,
  classification: { capability: string; target: string },
): EffectContract {
  return {
    contractVersion: PROTOCOL_VERSION,
    taskId: task.id,
    identity: task.request.identity ?? LOCAL_IDENTITY,
    capability: classification.capability,
    operation: task.request.operation,
    effect: task.policyDecision.effect,
    risk: task.policyDecision.risk,
    target: classification.target,
    traits: task.policyDecision.traits,
    executionGuarantee: executionGuaranteeFor(
      task.policyDecision.effect,
      // `?? []` because a task record is durable JSON that outlives the code
      // that wrote it, and one persisted before this field existed has none.
      (task.request.reconciliation ?? []).length > 0,
    ),
    forbiddenEffects: task.request.forbiddenEffects,
    postconditions: task.request.requiredEvidence,
    budget: task.request.budget,
    ...(task.idempotencyKey === undefined
      ? {}
      : { idempotencyKey: task.idempotencyKey }),
    policy: task.policyDecision,
    ...(task.approval === undefined ? {} : { authorization: task.approval }),
    metadata: { goal: task.request.goal },
  };
}

export const MelraCapabilitiesInputSchema = z.object({}).strict();
export const MelraPlanInputSchema = TaskRequestSchema;
export const MelraExecuteInputSchema = z
  .object({
    taskId: z.string().uuid().describe("The id melra_plan returned. Only a planned or awaiting_approval task can run; a policy_blocked one comes back unchanged, a recovery_required one is reconciled rather than re-run, and any other status fails with task_not_executable:<status>. A workflow step's task fails with workflow_halted:<status> while its run is paused or suspended. Unknown ids fail with task_not_found."),
    approval: ApprovalResponseSchema.optional().describe("The awaiting_approval task's challenge as {approvalId, phrase}, phrase copied exactly. Omit it for a planned task, or once an operator has approved with `melra approve`. In enforced mode never send it: for a task that needs approval it is refused (approval_in_band_refused)."),
  })
  .strict();
export const MelraTaskStatusInputSchema = z
  .object({ taskId: z.string().uuid().describe("The id melra_plan returned, or one of a workflow node's taskIds from melra_workflow_status. An unknown id fails with task_not_found.") })
  .strict();
export const MelraTaskCancelInputSchema = z
  .object({ taskId: z.string().uuid().describe("The id melra_plan returned for the task to cancel. Cancelling a workflow step's task before it runs fails its run at the next advance, which then offers its compensations, unless another step's outcome is unknown (then recovery_required); cancelling a compensation's task stops the unwind (recovery_required). melra_workflow_cancel ends a run without compensating. An unknown id fails with task_not_found.") })
  .strict();
export const MelraReceiptBaseSchema = z
  .object({
    taskId: z.string().uuid().optional().describe("The id melra_plan returned, or a workflow node's taskId: gets all of that task's receipts plus its certificate. An unknown id, or a task with no receipts yet, returns an empty list. Give this or receiptId."),
    receiptId: z.string().uuid().optional().describe("One receipt's id, from the task's receiptIds or melra_execute's receipt: gets that receipt plus its task's certificate. Takes precedence over taskId; an unknown id fails with receipt_not_found."),
  })
  .strict();
export const MelraReceiptInputSchema = MelraReceiptBaseSchema
  .refine((value) => value.taskId !== undefined || value.receiptId !== undefined, {
    message: "taskId or receiptId is required",
  });

export const MelraTaskJudgeInputSchema = z
  .object({
    taskId: z.string().uuid().describe("The waiting_user task's id, from melra_plan or melra_task_status. An unknown id fails with task_not_found, and a task in any other status with task_not_awaiting_judgement:<status>."),
    judgementId: z.string().uuid().describe("One entry of the task's judgements, as melra_task_status shows them. Each is answered once (judgement_already_answered); an id that is not one of this task's fails with judgement_not_found."),
    verdict: SemanticVerdictSchema.describe("yes, no or cannot_tell, about the effect's result, not about how the question is framed. There is no confidence: when the result does not settle it, say cannot_tell."),
    rationale: z.string().min(1).max(1_000).optional().describe("Why, for the people who read the record. Stored redacted beside the verdict; MELRA never reads it."),
    identity: IdentitySchema.describe("Who judges, required and recorded as given. Refused (semantic_judge_is_actor) when its principal is the principal that planned the task or a non-human link that principal acts for, or when its onBehalfOf names the principal that planned the task."),
  })
  .strict();
// What a judge writes, before `identity.onBehalfOf` is defaulted.
export type MelraTaskJudgeInput = z.input<typeof MelraTaskJudgeInputSchema>;

export const TOOL_NAMES = [
  "melra_capabilities",
  "melra_plan",
  "melra_execute",
  "melra_task_status",
  "melra_task_cancel",
  "melra_receipt",
  "melra_task_judge",
  "melra_workflow_plan",
  "melra_workflow_advance",
  "melra_workflow_status",
  "melra_workflow_cancel",
  "melra_workflow_control",
] as const;
