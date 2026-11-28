// Copyright 2026 XAGI Labs Private Limited
// SPDX-License-Identifier: Apache-2.0

// A messaging host over an embedded MELRA kernel, sending through an in-memory
// provider that fails in each way a real one does. Every recipient and message
// here is synthetic. Run it with `pnpm start`; it exits 1 if any scenario ends
// differently from what is written next to it.

import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createDefaultPolicy } from "@melra/policy-core";
import { PayloadCipher, TaskController } from "@melra/runtime-core";
import { SqliteStore } from "@melra/storage-sqlite";
import { Verifier } from "@melra/verifier-core";
import {
  messagingExecutor,
  messagingVerifiers,
  NotSent,
  sendRequest,
  type MessagingHost,
  type ProviderRecord,
} from "./messaging.js";

/** How the provider handles the next send. */
export type Fault =
  | "accept" // takes it and returns its message id
  | "bounce" // takes it, then refuses it
  | "refuse" // refuses before sending: nothing went out
  | "timeout_delivered" // the reply is lost, but the message went out
  | "timeout_lost"; // the reply is lost, and so was the message

/** An in-memory messaging provider: what it holds is the truth each scenario is judged by. */
export class SyntheticProvider implements MessagingHost {
  readonly outbox = new Map<string, string>();
  readonly delivered = new Map<string, ProviderRecord & { text: string }>();
  sends = 0;
  reachable = true;

  constructor(private readonly faults: Fault[]) {}

  async send(key: string): Promise<ProviderRecord> {
    const fault = this.faults[Math.min(this.sends, this.faults.length - 1)];
    this.sends += 1;
    const text = this.outbox.get(key);
    if (text === undefined) throw new NotSent("unknown_send");
    // The message id is the provider's idempotency handle for the key, so a
    // lookup by key finds the message even when its reply never came back.
    const record = { messageId: `msg-${key.slice(0, 12)}`, text };
    switch (fault) {
      case "accept":
        this.delivered.set(key, record);
        return record;
      case "bounce":
        this.delivered.set(key, { ...record, bounced: true });
        return { messageId: record.messageId, bounced: true };
      case "refuse":
        throw new NotSent("provider_busy");
      case "timeout_delivered":
        this.delivered.set(key, record);
        throw new Error("provider_timeout");
      default:
        throw new Error("provider_timeout");
    }
  }

  async lookup(key: string): Promise<ProviderRecord | null> {
    if (!this.reachable) throw new Error("provider_unreachable");
    const record = this.delivered.get(key);
    return record === undefined ? null : { messageId: record.messageId, bounced: record.bounced === true };
  }

  holds(key: string): boolean {
    const record = this.delivered.get(key);
    return record !== undefined && record.bounced !== true;
  }
}

/** One host process: a kernel over a store in `root`, with the host's executor and verifiers. */
async function openHost(root: string, provider: SyntheticProvider) {
  const store = new SqliteStore(join(root, "melra.sqlite"));
  const controller = new TaskController(
    store,
    createDefaultPolicy(root, false),
    messagingExecutor(provider),
    await Verifier.create(root, { verifiers: messagingVerifiers(provider) }),
    // A real host keeps a 32-byte key of its own, created once.
    new PayloadCipher(Buffer.alloc(32, 7)),
  );
  /** Plans attempt `attempt` of the send under `key`, and runs it. */
  const send = async (key: string, attempt: number) => {
    const task = await controller.plan(sendRequest(key), { idempotencyKey: key, attempt });
    // The host's own consent check has already passed, so it echoes the
    // developer-mode phrase itself. In enforced mode an operator approves.
    const challenge = task.approval;
    const result = await controller.execute(
      task.id,
      challenge?.phrase === undefined ? undefined : { approvalId: challenge.approvalId, phrase: challenge.phrase },
    );
    return result.task;
  };
  return { controller, store, send };
}

type Host = Awaited<ReturnType<typeof openHost>>;

export interface Scenario {
  name: string;
  faults: Fault[];
  /** The task statuses the host reads, in order. */
  expected: string[];
  /** Calls into the provider's send, in total. */
  sends: number;
  /** Whether the provider holds the message, accepted and not bounced, at the end. */
  delivered: boolean;
  run(host: Host, provider: SyntheticProvider, key: string): Promise<string[]>;
}

export const SCENARIOS: Scenario[] = [
  {
    name: "accepted with a message id",
    faults: ["accept"],
    expected: ["verified_success"],
    sends: 1,
    delivered: true,
    run: async (host, _provider, key) => [(await host.send(key, 1)).status],
  },
  {
    name: "accepted, then bounced",
    faults: ["bounce"],
    expected: ["partial"],
    sends: 1,
    delivered: false,
    run: async (host, _provider, key) => [(await host.send(key, 1)).status],
  },
  {
    name: "refused before sending, then sent on a new attempt",
    faults: ["refuse", "accept"],
    expected: ["failed", "verified_success"],
    sends: 2,
    delivered: true,
    run: async (host, _provider, key) => [(await host.send(key, 1)).status, (await host.send(key, 2)).status],
  },
  {
    name: "reply lost, provider has it: reconciled, not resent",
    faults: ["timeout_delivered"],
    expected: ["recovery_required", "verified_success"],
    sends: 1,
    delivered: true,
    run: async (host, _provider, key) => {
      const parked = await host.send(key, 1);
      return [parked.status, (await host.controller.reconcile(parked.id)).task.status];
    },
  },
  {
    name: "reply lost, provider has none: failed, then sent on a new attempt",
    faults: ["timeout_lost", "accept"],
    expected: ["recovery_required", "failed", "verified_success"],
    sends: 2,
    delivered: true,
    run: async (host, _provider, key) => {
      const parked = await host.send(key, 1);
      return [
        parked.status,
        (await host.controller.reconcile(parked.id)).task.status,
        (await host.send(key, 2)).status,
      ];
    },
  },
  {
    name: "reply lost, provider unreachable: stays parked, never resent",
    faults: ["timeout_delivered", "accept"],
    expected: ["recovery_required", "recovery_required", "recovery_required"],
    sends: 1,
    delivered: true,
    run: async (host, provider, key) => {
      provider.reachable = false;
      const parked = await host.send(key, 1);
      return [
        parked.status,
        (await host.controller.reconcile(parked.id)).task.status,
        // Executing a parked task again reconciles it; it does not send.
        (await host.controller.execute(parked.id)).task.status,
      ];
    },
  },
  {
    name: "sent, then asked to send again under the same key",
    faults: ["accept", "accept"],
    expected: ["verified_success", "cancelled"],
    sends: 1,
    delivered: true,
    run: async (host, _provider, key) => [(await host.send(key, 1)).status, (await host.send(key, 2)).status],
  },
];

export interface ScenarioResult {
  name: string;
  statuses: string[];
  sends: number;
  delivered: boolean;
  held: boolean;
}

/** Runs one scenario in a store of its own, and says whether it ended as written. */
export async function runScenario(scenario: Scenario, provider = new SyntheticProvider(scenario.faults)): Promise<ScenarioResult> {
  const root = await mkdtemp(join(tmpdir(), "melra-messaging-"));
  // The send key: stable across this one send's attempts, and carrying no content.
  const key = createHash("sha256").update(`synthetic-chat-1|${scenario.name}`).digest("hex");
  provider.outbox.set(key, "Synthetic reminder: the build finished.");
  const host = await openHost(root, provider);
  try {
    const statuses = await scenario.run(host, provider, key);
    const delivered = provider.holds(key);
    return {
      name: scenario.name,
      statuses,
      sends: provider.sends,
      delivered,
      held:
        JSON.stringify(statuses) === JSON.stringify(scenario.expected) &&
        provider.sends === scenario.sends &&
        delivered === scenario.delivered,
    };
  } finally {
    host.store.close();
    await rm(root, { recursive: true, force: true });
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let held = 0;
  for (const scenario of SCENARIOS) {
    const result = await runScenario(scenario);
    if (result.held) held += 1;
    console.log(
      `${result.held ? "ok  " : "FAIL"} ${result.name}: ${result.statuses.join(" -> ")} (sends ${result.sends}, delivered ${result.delivered})`,
    );
  }
  console.log(`messaging-verifiers: ${held}/${SCENARIOS.length} scenarios held`);
  if (held !== SCENARIOS.length) process.exitCode = 1;
}
