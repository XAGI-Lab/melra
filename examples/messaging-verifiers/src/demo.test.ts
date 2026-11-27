// Copyright 2026 XAGI Labs Private Limited
// SPDX-License-Identifier: Apache-2.0

import { tmpdir } from "node:os";
import { Verifier } from "@melra/verifier-core";
import { describe, expect, it } from "vitest";
import { runScenario, SCENARIOS } from "./demo.js";
import { messagingVerifiers, SEND_ACCEPTED, SEND_LANDED, type MessagingHost } from "./messaging.js";

const verifierOver = (lookup: MessagingHost["lookup"]) =>
  Verifier.create(tmpdir(), { verifiers: messagingVerifiers({ lookup }) });

describe("messaging verifiers over an embedded kernel", () => {
  for (const scenario of SCENARIOS) {
    it(scenario.name, async () => {
      const result = await runScenario(scenario);
      expect(result.statuses).toEqual(scenario.expected);
      expect(result.sends).toBe(scenario.sends);
      expect(result.delivered).toBe(scenario.delivered);
    });
  }

  it("send_accepted passes only a message id the provider did not bounce", async () => {
    const verifier = await verifierOver(async () => null);
    const accepted = [{ type: "custom" as const, verifier: SEND_ACCEPTED }];
    expect((await verifier.verify(accepted, { messageId: "msg-1", bounced: false })).verified).toBe(true);
    expect((await verifier.verify(accepted, { messageId: "msg-1", bounced: true })).verified).toBe(false);
    expect((await verifier.verify(accepted, { messageId: "" })).verified).toBe(false);
    expect((await verifier.verify(accepted, {})).verified).toBe(false);
  });

  it("send_landed reads a lookup that cannot answer as no answer, not as a no", async () => {
    const landed = [{ type: "custom" as const, verifier: SEND_LANDED }];
    const facts = { idempotencyKey: "k1" };
    const unreachable = await (await verifierOver(async () => {
      throw new Error("provider_unreachable");
    })).verify(landed, facts);
    expect(unreachable.verified).toBe(false);
    expect(unreachable.evidence[0]?.inconclusive).toBe(true);
    const absent = await (await verifierOver(async () => null)).verify(landed, facts);
    expect(absent.verified).toBe(false);
    expect(absent.evidence[0]?.inconclusive).not.toBe(true);
    const bounced = await (await verifierOver(async () => ({ messageId: "msg-1", bounced: true }))).verify(landed, facts);
    expect(bounced.verified).toBe(false);
    const found = await (await verifierOver(async (key) => (key === "k1" ? { messageId: "msg-1" } : null))).verify(
      landed,
      facts,
    );
    expect(found.verified).toBe(true);
  });
});
