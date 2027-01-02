// Copyright 2026 XAGI Labs Private Limited
// SPDX-License-Identifier: AGPL-3.0-only

// `melra tasks`, `melra watch`, and `melra status`: the terminal's view of what
// MELRA is doing, without starting a server. Everything here reads the store
// read-only and prints only what the store already holds — the redacted copy —
// so nothing raw, and no approval phrase, can reach the screen from here.

import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { connect, type NetConnectOpts } from "node:net";
import { join } from "node:path";
import {
  PRODUCT_VERSION,
  type Refusal,
  type TaskRecord,
  type TaskStatus,
  type WorkflowRun,
} from "@melra/protocol";
import { approvalTtl, classifyOperation, loadPolicy, type LocalPolicy } from "@melra/policy-core";
import { SqliteStore } from "@melra/storage-sqlite";
import type { CliEnvironment } from "./environment.js";
import { isHuman, paint, table } from "./output.js";
import { DEFAULT_HTTP_PORT, alikeGroups, configuredHttpPort, printable, workflowStepJudge } from "@melra/server";

const POLL_MS = 1_000;
const APPROVAL_HINT = "approve with `melra approve <task-id>`";

/**
 * A task as an observer may see it. The approval block goes entirely, not just
 * its `phrase`: the phrase is `APPROVE ` plus the first twelve hex digits of
 * `actionDigest`, so leaving the digest would print the phrase by another name.
 * Approvals belong to the governed path; the console drops the block the same way.
 */
function visible(task: TaskRecord): Omit<TaskRecord, "approval"> {
  const copy = { ...task };
  delete copy.approval;
  return copy;
}

function databasePath(env: CliEnvironment): string {
  return join(env.dataDirectory, "melra.sqlite");
}

// Read-only, and only if the database is already there: looking at MELRA must
// not create its state, and must never hold a lock a running server waits on.
function openStore(env: CliEnvironment): SqliteStore | undefined {
  const path = databasePath(env);
  return existsSync(path) ? new SqliteStore(path, { readOnly: true }) : undefined;
}

function withStore<T>(env: CliEnvironment, empty: T, read: (store: SqliteStore) => T): T {
  const store = openStore(env);
  if (store === undefined) return empty;
  try {
    return read(store);
  } finally {
    store.close();
  }
}

// A pipe or a script gets JSON; only a person at a terminal gets the table.
// The same rule as every other command, from the one place it lives.
function humanOutput(json: boolean): boolean {
  return isHuman(json ? ["--json"] : []);
}

function write(line = ""): void {
  process.stdout.write(`${line}\n`);
}

// Status colours share `paint` with doctor and setup, so NO_COLOR, FORCE_COLOR,
// and TERM=dumb behave the same in every command.
const TONE: Partial<Record<string, (text: string) => string>> = {
  verified_success: paint.ok,
  verified_complete: paint.ok,
  failed: paint.fail,
  policy_blocked: paint.fail,
  budget_exhausted: paint.fail,
  recovery_required: paint.fail,
  partially_complete: paint.warn,
  partial: paint.warn,
  awaiting_approval: paint.warn,
  awaiting_input: paint.warn,
  waiting_user: paint.warn,
  cancelled: paint.dim,
};

function tone(text: string, status: string): string {
  return (TONE[status] ?? ((plain: string) => plain))(text);
}

function ago(iso: string, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (!Number.isFinite(seconds)) return "?";
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
}

function truncate(text: string, width: number): string {
  return text.length <= width ? text : `${text.slice(0, width - 1)}…`;
}

function shortId(id: string): string {
  return id.slice(0, 8);
}

function operationName(task: TaskRecord): string {
  const { kind, action } = task.request.operation as { kind: string; action?: string };
  return action === undefined ? kind : `${kind}.${action}`;
}

// From the one classifier policy uses, run over the stored (redacted) request,
// so the target shown is the target that was authorised. A record written by an
// older version may not classify; it still lists, just without a target.
export function taskTarget(task: TaskRecord): string {
  // A command shows as what ran, `pnpm check`, not the classifier's
  // `command:pnpm`: the stored arguments are already redacted (#122), and the
  // console shows them the same way.
  const operation = task.request.operation as { kind: string; command?: string; args?: string[] };
  // Raw: the JSON emitters escape the whole payload, and the human table and
  // `watch` escape this field at the point they print it.
  if (operation.kind === "terminal" && operation.command !== undefined) {
    return [operation.command, ...(operation.args ?? [])].join(" ");
  }
  try {
    return classifyOperation(task.request.operation).target;
  } catch {
    return "";
  }
}

function approvalHint(waiting: number): string {
  return `${waiting} waiting for approval — ${APPROVAL_HINT}`;
}

function expiredHints({ expired, expiredSteps }: ApprovalCounts): string[] {
  return [
    ...(expired > 0
      ? [`${expired} whose approval expired — plan again, or clear with \`melra approve <task-id> --deny\``]
      : []),
    // No deny: where the run still waits on the step, an advance asks again
    // once the challenge has expired (one spent in band, in enforced mode,
    // only then), and a deny would fail it, or for a compensation stall its
    // unwind. Which run a task is from, and whether that run can go on, the
    // task alone cannot say, so the hint points at the run and states what
    // each would do rather than advise.
    ...(expiredSteps > 0
      ? [
          `${expiredSteps} workflow step(s) whose approval expired — see its run with \`melra workflow inspect <workflow-id>\`: where the run still waits on the step, an advance after its challenge expires asks again, and a deny would fail the run, or for a compensation stall its unwind`,
        ]
      : []),
  ];
}

/** The approval window and mode a server started here would decide by. */
export type ApprovalWindow = Pick<LocalPolicy, "approvalTtlMs" | "mode">;

interface ApprovalCounts {
  waiting: number;
  expired: number;
  expiredSteps: number;
  /** The waiting ones that ask for the same operation, two or more apiece. */
  alike: TaskRecord[][];
}

/**
 * Tasks waiting for an operator's approval, and those whose challenge expired
 * unanswered, workflow steps apart. An expired one stays awaiting_approval
 * until the recovery pass (startup and the 30 s sweep) cancels it with error
 * approval_expired (#462), and counted as waiting it was reported forever and
 * pointed at `melra approve`, which then refused it. An answer given in time
 * is honoured for a TTL after it, as `TaskController` honours it, so that task
 * waits for its agent and counts as neither. In enforced mode an in-band
 * answer is no answer, and the challenge it took cannot be answered again.
 */
function approvalCounts(
  store: SqliteStore,
  window: ApprovalWindow,
  runs: () => WorkflowRun[] = () => store.listWorkflowRuns(),
): ApprovalCounts {
  const now = Date.now();
  let step: ((task: TaskRecord) => boolean) | undefined;
  const counts = { waiting: 0, expired: 0, expiredSteps: 0 };
  const waiting: TaskRecord[] = [];
  for (const task of store.listTasks(100_000, "awaiting_approval")) {
    const expiresAt = task.approval === undefined ? Infinity : Date.parse(task.approval.expiresAt);
    const decision = task.approval === undefined ? undefined : store.getApprovalDecision(task.approval.approvalId);
    const unusable = window.mode === "enforced" && decision !== undefined && decision.channel !== "out_of_band";
    const decidedAt = decision === undefined || unusable ? undefined : Date.parse(decision.decidedAt);
    if (decidedAt !== undefined && decidedAt <= expiresAt) {
      if (now < decidedAt + approvalTtl(window)) continue;
    } else if (!unusable && now < expiresAt) {
      counts.waiting += 1;
      waiting.push(task);
      continue;
    }
    // Judged only once something has expired: a store keeps every run.
    if ((step ??= workflowStepJudge(store, runs))(task)) {
      counts.expiredSteps += 1;
    } else counts.expired += 1;
  }
  return { ...counts, alike: alikeGroups(waiting) };
}

interface JudgementCounts {
  waiting: number;
  expired: number;
}

/**
 * Tasks waiting on a semantic question, and those whose questions expired
 * unanswered (#383). An expired one stays waiting_user until a runtime opens
 * the data directory and settles it closed, and `melra judge` refuses it, so
 * counted as waiting it was reported until something did.
 */
function judgementCounts(store: SqliteStore): JudgementCounts {
  const now = Date.now();
  const counts = { waiting: 0, expired: 0 };
  for (const task of store.listTasks(100_000, "waiting_user")) {
    const open = task.judgements?.some((entry) => entry.judgedBy === undefined && now < Date.parse(entry.expiresAt));
    if (open === true) counts.waiting += 1;
    else counts.expired += 1;
  }
  return counts;
}

interface Refusals {
  count: number;
  latest: Refusal[];
}

function refusals(store: SqliteStore): Refusals {
  return { count: store.refusalCount(), latest: store.listRefusals(5) };
}

/** An answer only an operator gives in enforced mode, sent from the agent's side. */
function inBand(refusal: Refusal): boolean {
  return refusal.code.endsWith("_in_band_refused");
}

function refusalLine(refusal: Refusal): string {
  return printable(
    [
      `${refusal.kind} ${shortId(refusal.subjectId)}`,
      refusal.code,
      refusal.mode,
      refusal.principal ?? refusal.client ?? "",
      ago(refusal.refusedAt),
    ]
      .filter((part) => part !== "")
      .join("  "),
  );
}

function refusalHint(count: number): string {
  return `${count} refused answer(s) recorded, one per task or run and code; the latest:`;
}

function judgementHint(waiting: number): string {
  return `${waiting} waiting for judgement — answer with \`melra judge <task-id> --judgement <id> --verdict yes|no|cannot_tell\``;
}

function expiredJudgementHint(expired: number): string {
  return `${expired} whose judgement expired — they settle closed when a runtime next opens this data directory`;
}

export interface TasksOptions {
  limit: number;
  status?: TaskStatus;
  json: boolean;
  window: ApprovalWindow;
  /** Why the policy file did not load, so the approvals were counted by the defaults. */
  policyError?: string;
}

export function tasksCommand(env: CliEnvironment, options: TasksOptions): number {
  const { tasks, approvals, judgements, refused, tried } = withStore(
    env,
    {
      tasks: [] as TaskRecord[],
      approvals: { waiting: 0, expired: 0, expiredSteps: 0, alike: [] as TaskRecord[][] },
      judgements: { waiting: 0, expired: 0 },
      refused: { count: 0, latest: [] } as Refusals,
      tried: new Set<string>(),
    },
    (store) => {
      const tasks = store.listTasks(options.limit, options.status);
      return {
        tasks,
        approvals: approvalCounts(store, options.window),
        judgements: judgementCounts(store),
        refused: refusals(store),
        // Listed tasks whose agent sent an approval or verdict only an
        // operator gives. A run's refusals name the run, so mark no task.
        tried: new Set(
          store
            .listRefusals(100_000, tasks.map((task) => task.id))
            .filter(inBand)
            .map((refusal) => refusal.subjectId),
        ),
      };
    },
  );
  if (!humanOutput(options.json)) {
    // The shape `/api/tasks` answers with, minus approvals and the console's
    // attention fields (`approvalPendingIds`, `attentionCount`), plus
    // `policyError` as `status` gives it.
    const { policyError } = options;
    write(
      printable(
        JSON.stringify(
          {
            tasks: tasks.map(visible),
            ...(refused.count === 0 ? {} : { refusals: refused }),
            ...(policyError === undefined ? {} : { policyError }),
          },
          null,
          2,
        ),
        true,
      ),
    );
    return 0;
  }
  if (options.policyError !== undefined) {
    write(paint.warn(printable(`Policy invalid, approvals counted by the defaults: ${options.policyError}`)));
  }
  if (tasks.length === 0) {
    write(
      options.status === undefined
        ? // Not a file under examples/: an npm install has none.
          "No tasks yet. Try: melra demo durable-core, or melra conformance"
        : `No ${options.status} tasks.`,
    );
    return 0;
  }
  const header = ["ID", "STATUS", "OPERATION", "TARGET", "EFFECT", "UPDATED"];
  const rows = tasks.map((task) => [
    `${shortId(task.id)}${tried.has(task.id) ? "!" : ""}`,
    task.status,
    operationName(task),
    truncate(printable(taskTarget(task)), 48),
    `${task.policyDecision.effect}/${task.policyDecision.risk}`,
    ago(task.updatedAt),
  ]);
  // `table` measures visible width, so the status can be painted before it aligns.
  write(
    table([
      header.map((title) => paint.dim(title)),
      ...rows.map((row, index) =>
        row.map((cell, column) => (column === 1 ? tone(cell, tasks[index]?.status ?? "") : cell)),
      ),
    ]),
  );
  const hints = [
    ...(approvals.waiting > 0 ? [approvalHint(approvals.waiting)] : []),
    // Every one named, so grouping hides none (#422).
    ...approvals.alike.map(
      (group) =>
        `  ${group.length} ask for the same ${[operationName(group[0]!), truncate(printable(taskTarget(group[0]!)), 48)]
          .filter((part) => part !== "")
          .join(" ")}: ${group.map((task) => shortId(task.id)).join(" ")}`,
    ),
    ...expiredHints(approvals),
    ...(judgements.waiting > 0 ? [judgementHint(judgements.waiting)] : []),
    ...(judgements.expired > 0 ? [expiredJudgementHint(judgements.expired)] : []),
    ...(tried.size > 0
      ? [paint.fail("! its agent sent an approval or verdict that only an operator gives, and it was refused")]
      : []),
    ...(refused.count > 0 ? [refusalHint(refused.count), ...refused.latest.map((entry) => `  ${refusalLine(entry)}`)] : []),
  ];
  if (hints.length > 0) write();
  for (const hint of hints) write(hint);
  return 0;
}

type WatchEvent =
  | {
      type: "task";
      at: string;
      id: string;
      status: string;
      previous?: string;
      operation: string;
      target: string;
      effect: string;
      risk: string;
    }
  | { type: "workflow"; at: string; id: string; status: string; previous?: string }
  | ({ type: "refusal"; at: string; id: string } & Omit<Refusal, "subjectId" | "refusedAt">);

function describe(event: WatchEvent): string {
  const time = new Date(event.at).toLocaleTimeString();
  if (event.type === "refusal") {
    const { type: _type, at, id, ...refusal } = event;
    return `${time}  refused ${refusalLine({ ...refusal, subjectId: id, refusedAt: at })}`;
  }
  const status =
    event.previous === undefined
      ? tone(event.status, event.status)
      : `${event.previous} → ${tone(event.status, event.status)}`;
  if (event.type === "workflow") {
    return `${time}  workflow ${shortId(event.id)}  ${status}`;
  }
  return [
    `${time}  task ${shortId(event.id)}`,
    status,
    event.operation,
    truncate(printable(event.target), 48),
    `${event.effect}/${event.risk}`,
  ]
    .filter((part) => part !== "")
    .join("  ");
}

const SEVERITY: Partial<Record<string, "WARN" | "ERROR">> = {
  policy_blocked: "WARN",
  partial: "WARN",
  partially_complete: "WARN",
  failed: "ERROR",
  budget_exhausted: "ERROR",
  recovery_required: "ERROR",
};
const SEVERITY_NUMBER = { INFO: 9, WARN: 13, ERROR: 17 };

/**
 * An event as a record of the OpenTelemetry logs data model, by its own field
 * names: https://opentelemetry.io/docs/specs/otel/logs/data-model/. Fields are
 * picked by name, so a new one on a task is not exported until it is added
 * here, and each comes from the redacted copy the store holds. The free text a
 * task carries (goal, error, denial note) stays out.
 */
export function otelRecord(event: WatchEvent, task?: TaskRecord): Record<string, unknown> {
  const severity = event.type === "refusal" ? "WARN" : (SEVERITY[event.status] ?? "INFO");
  const subject = event.type === "refusal" ? event.kind : event.type;
  const attributes: Record<string, string | undefined> = {
    [`melra.${subject}.id`]: event.id,
    ...(event.type === "refusal"
      ? { "melra.refusal.code": event.code, "melra.mode": event.mode }
      : { [`melra.${subject}.status`]: event.status, [`melra.${subject}.previous_status`]: event.previous }),
    ...(event.type === "task"
      ? {
          "melra.operation": event.operation,
          "melra.target": event.target,
          "melra.effect": event.effect,
          "melra.risk": event.risk,
        }
      : {}),
    ...(task === undefined
      ? {}
      : {
          "melra.decision.outcome": task.policyDecision.outcome,
          "melra.decision.code": task.policyDecision.code,
          "melra.policy.digest": task.policyDecision.policyDigest,
          "melra.approval.channel": (task.approvedBy ?? task.denial)?.channel,
          "melra.denial.reason": task.denial?.reason,
          "melra.mode": task.mode,
        }),
  };
  return {
    // Nanoseconds, past what a JSON number holds exactly, so a string.
    Timestamp: `${Date.parse(event.at)}000000`,
    SeverityText: severity,
    SeverityNumber: SEVERITY_NUMBER[severity],
    EventName: event.type === "refusal" ? "melra.refusal" : `melra.${subject}.status`,
    Body: event.type === "refusal" ? `${subject} answer refused: ${event.code}` : `${subject} ${event.status}`,
    Resource: { "service.name": "melra", "service.version": PRODUCT_VERSION },
    // JSON.stringify drops the undefined ones.
    Attributes: attributes,
  };
}

/**
 * Polls rather than subscribes: the writer may be another process (`melra
 * serve`, a `melra run`), and SQLite has no cross-process change feed. Each poll
 * is a short autocommit read on a read-only connection; in WAL mode a reader
 * never blocks a writer, so a watch left open beside a server costs it nothing.
 * Changes come from the store's feed of them, so every status is seen however
 * many fall between two polls. A home only an older MELRA has opened has no
 * feed; there the last status seen per id is compared, which sees only the
 * latest. Not by an `updatedAt` high-water mark, because two writes in the same
 * millisecond would share a timestamp and a strict `>` would lose one of them.
 */
export function watchCommand(env: CliEnvironment, options: { json: boolean; otel?: boolean }): Promise<number> {
  const human = options.otel !== true && humanOutput(options.json);
  const seenTasks = new Map<string, string>();
  const seenWorkflows = new Map<string, string>();
  const seenRefusals = new Set<string>();
  let store: SqliteStore | undefined;
  let primed = false;
  let lastChange = 0;

  const emit = (event: WatchEvent, task?: TaskRecord) =>
    write(
      human
        ? describe(event)
        : printable(JSON.stringify(options.otel === true ? otelRecord(event, task) : event), true),
    );
  const emitTask = (task: TaskRecord, previous?: string) =>
    emit(
      {
        type: "task",
        at: task.updatedAt,
        id: task.id,
        status: task.status,
        ...(previous === undefined ? {} : { previous }),
        operation: operationName(task),
        target: taskTarget(task),
        effect: task.policyDecision.effect,
        risk: task.policyDecision.risk,
      },
      task,
    );
  const emitRun = (run: Pick<WorkflowRun, "id" | "status" | "updatedAt">, previous?: string) =>
    emit({
      type: "workflow",
      at: run.updatedAt,
      id: run.id,
      status: run.status,
      ...(previous === undefined ? {} : { previous }),
    });

  const pollLatest = (store: SqliteStore) => {
    // shortcut: rereads the newest 500 tasks and every workflow run each second;
    // gone once a current MELRA has opened the home and it has a feed.
    for (const task of store.listTasks(500).reverse()) {
      const previous = seenTasks.get(task.id);
      if (previous === task.status) continue;
      seenTasks.set(task.id, task.status);
      // The first read is the baseline: what already happened is `melra tasks`.
      if (primed) emitTask(task, previous);
    }
    for (const run of store.listWorkflowRuns()) {
      const previous = seenWorkflows.get(run.id);
      if (previous === run.status) continue;
      seenWorkflows.set(run.id, run.status);
      if (primed) emitRun(run, previous);
    }
  };

  const poll = () => {
    // The database appears with the first task; until then there is nothing to read.
    store ??= openStore(env);
    if (store === undefined) {
      primed = true;
      return;
    }
    const last = store.lastStatusChange();
    if (last === undefined) pollLatest(store);
    else if (!primed) lastChange = last;
    else {
      for (const change of store.listStatusChanges(lastChange)) {
        lastChange = change.sequence;
        if (change.kind === "task") emitTask(change.task, change.previous);
        else emitRun(change.run, change.previous);
      }
    }
    // Kept once per task or run and code, so a key seen is never news again.
    for (const { subjectId, refusedAt, ...refusal } of store.listRefusals(100).reverse()) {
      const key = `${subjectId}\0${refusal.code}`;
      if (seenRefusals.has(key)) continue;
      seenRefusals.add(key);
      if (!primed) continue;
      emit({ type: "refusal", at: refusedAt, id: subjectId, ...refusal });
    }
    primed = true;
  };

  return new Promise((resolveExit) => {
    let timer: NodeJS.Timeout | undefined;
    const stop = (code: number) => {
      if (timer !== undefined) clearInterval(timer);
      process.removeListener("SIGINT", onInterrupt);
      process.removeListener("SIGTERM", onTerminate);
      store?.close();
      resolveExit(code);
    };
    // 128 + signal number, as a shell reports a process killed by it.
    const onInterrupt = () => stop(130);
    const onTerminate = () => stop(143);
    process.once("SIGINT", onInterrupt);
    process.once("SIGTERM", onTerminate);
    const tick = () => {
      try {
        poll();
      } catch (error) {
        process.stderr.write(
          `melra: ${error instanceof Error ? error.message : String(error)}\n`,
        );
        stop(1);
      }
    };
    tick();
    // On stderr so stdout stays pure NDJSON; it also tells a caller that the
    // baseline is taken and anything from here on will be reported.
    process.stderr.write(
      `Watching ${databasePath(env)} for task and workflow changes and refused answers` +
        ` (${store?.refusalCount() ?? 0} recorded so far). Ctrl-C to stop.\n`,
    );
    timer = setInterval(tick, POLL_MS);
  });
}

// Whether something accepts a connection there. Nothing is sent — no token, no
// request — so this cannot leak a credential to whatever holds the port.
function reachable(options: NetConnectOpts): Promise<boolean> {
  return new Promise((resolveProbe) => {
    const socket = connect(options);
    const done = (ok: boolean) => {
      socket.destroy();
      resolveProbe(ok);
    };
    socket.setTimeout(500, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

// Read as `serve` reads it. `0` (any free port) cannot be probed, so it falls
// back to the default like an unset variable.
function httpPort(): number {
  return configuredHttpPort(process.env) || DEFAULT_HTTP_PORT;
}

async function sizeOnDisk(path: string): Promise<number> {
  // The WAL holds committed pages not yet checkpointed into the main file.
  const sizes = await Promise.all(
    [path, `${path}-wal`].map((file) => stat(file).then((s) => s.size, () => 0)),
  );
  return sizes.reduce((total, size) => total + size, 0);
}

function bytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function countBy(values: readonly string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const value of values) counts[value] = (counts[value] ?? 0) + 1;
  return counts;
}

function summary(counts: Record<string, number>): string {
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  if (total === 0) return "none";
  const parts = Object.entries(counts)
    .sort(([, a], [, b]) => b - a)
    .map(([status, count]) => `${count} ${tone(status, status)}`);
  return `${total} total: ${parts.join(", ")}`;
}

export async function statusCommand(
  env: CliEnvironment,
  options: { json: boolean; policyPath?: string },
): Promise<number> {
  // The mode a server started here would run in: strictest of flag, variable,
  // and policy file, as `createMelraRuntime` decides it.
  let policyError: string | undefined;
  let policyMode: string | undefined;
  let policyUnhinged = false;
  let policyTtlMs: number | undefined;
  let policyDigest: string | undefined;
  try {
    const loaded = await loadPolicy(options.policyPath, env.workspaceRoot);
    policyMode = loaded.mode;
    policyUnhinged = loaded.unhinged;
    policyTtlMs = loaded.approvalTtlMs;
    policyDigest = loaded.digest;
  } catch (error) {
    policyError = error instanceof Error ? error.message : String(error);
  }
  const mode = env.mode === "enforced" || policyMode === "enforced" ? "enforced" : "developer";
  const path = databasePath(env);
  const { tasks, workflows, lastActivity, approvals, judgements, refused } = withStore(
    env,
    {
      tasks: {} as Record<string, number>,
      workflows: {} as Record<string, number>,
      lastActivity: undefined as string | undefined,
      approvals: { waiting: 0, expired: 0, expiredSteps: 0, alike: [] as TaskRecord[][] },
      judgements: { waiting: 0, expired: 0 },
      refused: { count: 0, latest: [] } as Refusals,
    },
    (store) => {
      const runs = store.listWorkflowRuns();
      const latest = [store.listTasks(1)[0]?.updatedAt, runs.at(-1)?.updatedAt]
        .filter((at): at is string => at !== undefined)
        .sort()
        .at(-1);
      return {
        tasks: store.taskStatusCounts(),
        workflows: countBy(runs.map((run) => run.status)),
        lastActivity: latest,
        approvals: approvalCounts(
          store,
          { mode, ...(policyTtlMs === undefined ? {} : { approvalTtlMs: policyTtlMs }) },
          () => runs,
        ),
        judgements: judgementCounts(store),
        refused: refusals(store),
      };
    },
  );
  const port = httpPort();
  const [http, socket] = await Promise.all([
    reachable({ host: "127.0.0.1", port }),
    env.socketPath === undefined ? undefined : reachable({ path: env.socketPath }),
  ]);
  const report = {
    product: "MELRA",
    version: PRODUCT_VERSION,
    mode,
    unhinged: env.unhinged || policyUnhinged,
    workspace: env.workspaceRoot,
    dataDirectory: env.dataDirectory,
    policy: options.policyPath ?? null,
    ...(policyDigest === undefined ? {} : { policyDigest }),
    ...(policyError === undefined ? {} : { policyError }),
    database: {
      path,
      exists: existsSync(path),
      bytes: await sizeOnDisk(path),
    },
    tasks,
    workflows,
    awaitingApproval: approvals.waiting,
    expiredApprovals: approvals.expired,
    expiredWorkflowSteps: approvals.expiredSteps,
    awaitingJudgement: judgements.waiting,
    expiredJudgements: judgements.expired,
    refusals: refused,
    lastActivity: lastActivity ?? null,
    server: {
      http: { address: `127.0.0.1:${port}`, state: http ? "reachable" : "not running" },
      ...(env.socketPath === undefined
        ? {}
        : { socket: { path: env.socketPath, state: socket === true ? "reachable" : "not running" } }),
    },
  };
  if (!humanOutput(options.json)) {
    write(printable(JSON.stringify(report, null, 2), true));
    return 0;
  }
  const row = (label: string, value: string) => write(`  ${label.padEnd(11)} ${value}`);
  write(`MELRA ${PRODUCT_VERSION}  ${mode} mode${report.unhinged ? "  UNSAFE-LOCAL: no guardrails" : ""}`);
  row("Workspace", env.workspaceRoot);
  row("Data", env.dataDirectory);
  row(
    "Policy",
    policyError !== undefined
      ? `${options.policyPath} (invalid: ${policyError})`
      : (options.policyPath ?? "built-in defaults"),
  );
  if (policyDigest !== undefined) row("Digest", policyDigest);
  row("Database", report.database.exists ? `${path} (${bytes(report.database.bytes)})` : `${path} (not created yet)`);
  row("Tasks", summary(tasks));
  row("Workflows", summary(workflows));
  if (report.awaitingApproval > 0) row("Waiting", approvalHint(report.awaitingApproval));
  for (const hint of expiredHints(approvals)) row("Expired", hint);
  if (report.awaitingJudgement > 0) row("Waiting", judgementHint(report.awaitingJudgement));
  if (report.expiredJudgements > 0) row("Expired", expiredJudgementHint(report.expiredJudgements));
  if (refused.count > 0) {
    row("Refused", refusalHint(refused.count));
    for (const entry of refused.latest) row("", paint.fail(refusalLine(entry)));
  }
  row("Last active", lastActivity === undefined ? "never" : ago(lastActivity));
  row("HTTP", `${report.server.http.address} ${report.server.http.state}`);
  if (report.server.socket !== undefined) {
    row("Socket", `${report.server.socket.path} ${report.server.socket.state}`);
  }
  if (!http && socket !== true) {
    write();
    write("Open the console with: melra serve --http --open");
  }
  return 0;
}
