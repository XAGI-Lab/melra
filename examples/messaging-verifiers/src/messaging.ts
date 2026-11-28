// Copyright 2026 XAGI Labs Private Limited
// SPDX-License-Identifier: Apache-2.0

// The pieces a messaging host registers with an embedded MELRA kernel, so that
// a send is made at most once, counts as sent only on the provider's message
// id, and is reconciled against the provider's record when the host cannot
// tell whether it went out. See README.md.

import { outcomeUnknown, TaskRequestSchema, type Operation, type TaskRequest } from "@melra/protocol";
import type { OperationExecutor } from "@melra/runtime-core";
import type { RegisteredVerifier } from "@melra/verifier-core";

/** What the provider said about one message. */
export interface ProviderRecord {
  /** The provider's id for the message. */
  messageId: string;
  /** The provider took it and then refused it (an invalid recipient, a block). */
  bounced?: boolean;
}

/** The host's side of a send. MELRA calls `send` at most once per attempt and never sees the message. */
export interface MessagingHost {
  /**
   * Sends the message the host keeps under `key`, once. Throws `NotSent` when
   * provably nothing left (the provider refused before sending); any other
   * throw means it may have gone out.
   */
  send(key: string): Promise<ProviderRecord>;
  /**
   * The provider's own record of the message sent under `key`: `null` when it
   * has none, a throw when it cannot be asked or cannot tell.
   */
  lookup(key: string): Promise<ProviderRecord | null>;
}

/** Thrown by `MessagingHost.send` when the provider refused before anything was sent. */
export class NotSent extends Error {}

export const SEND_ACCEPTED = "send_accepted";
export const SEND_LANDED = "send_landed";

const accepted = (record: { messageId?: unknown; bounced?: unknown } | null): boolean =>
  record !== null &&
  typeof record.messageId === "string" &&
  record.messageId !== "" &&
  record.bounced !== true;

/**
 * `send_accepted` (required evidence): the provider returned a message id and
 * did not bounce it. `send_landed` (reconciliation): the provider's own record
 * of the message, by its send key; a lookup that throws is no answer, so the
 * task stays parked rather than being called failed.
 */
export function messagingVerifiers(host: Pick<MessagingHost, "lookup">): RegisteredVerifier[] {
  return [
    {
      type: SEND_ACCEPTED,
      async check(_params: never, result: Record<string, unknown>) {
        const passed = accepted(result);
        return { passed, summary: passed ? "the provider accepted the message" : "no accepted message id" };
      },
    },
    {
      type: SEND_LANDED,
      async check(_params: never, facts: Record<string, unknown>) {
        // Reconciliation facts carry the key MELRA sent with, never a response:
        // a send that was never answered left none.
        const passed = accepted(await host.lookup(String(facts.idempotencyKey ?? "")));
        return { passed, summary: passed ? "the provider has the message" : "the provider has no such message" };
      },
    },
  ];
}

/**
 * The executor MELRA runs a send through. A refusal before sending is a plain
 * error (the task is `failed`, and a new attempt may send); anything else that
 * goes wrong is outcome-unknown (the task is `recovery_required`, and is
 * reconciled, never sent again blindly).
 */
export function messagingExecutor(host: Pick<MessagingHost, "send">): OperationExecutor {
  return {
    async execute(operation: Operation): Promise<Record<string, unknown>> {
      if (operation.kind !== "http" || operation.idempotencyKey === undefined) {
        throw new Error("not_a_send");
      }
      try {
        const record = await host.send(operation.idempotencyKey);
        return { success: true, messageId: record.messageId, bounced: record.bounced === true };
      } catch (error) {
        if (error instanceof NotSent) throw new Error(`not_sent:${error.message}`);
        throw outcomeUnknown(error instanceof Error ? error.message : String(error));
      }
    },
  };
}

/**
 * The task one send is planned as. It names the send key and nothing else: the
 * recipient and the text stay with the host, so they never reach MELRA's store.
 */
export function sendRequest(key: string): TaskRequest {
  return TaskRequestSchema.parse({
    goal: "Send one message the host was asked to send",
    operation: {
      kind: "http",
      action: "request",
      method: "POST",
      url: "https://messages.example.invalid/send",
      idempotencyKey: key,
    },
    requiredEvidence: [{ type: "custom", verifier: SEND_ACCEPTED }],
    reconciliation: [{ type: "custom", verifier: SEND_LANDED }],
    budget: { maxSteps: 1, maxDurationMs: 60_000, maxRetries: 0 },
  });
}
