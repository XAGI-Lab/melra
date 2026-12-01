// Copyright 2026 XAGI Labs Private Limited
// SPDX-License-Identifier: AGPL-3.0-only

// Migration 11: one row per press a step-up rule counted, beside the
// decision, append-only, keyed once, chained.

import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ApprovalAuthRecord, ApprovalDecision } from "@melra/protocol";
import { SqliteStore } from "./index.js";

const stores: SqliteStore[] = [];
const directories: string[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function open(): SqliteStore {
  const directory = mkdtempSync(join(tmpdir(), "melra-approval-auth-"));
  directories.push(directory);
  const store = new SqliteStore(join(directory, "melra.sqlite"));
  stores.push(store);
  return store;
}

const at = "2026-10-01T00:00:00.000Z";
const decision: ApprovalDecision = {
  approvalId: "a",
  taskId: "00000000-0000-4000-8000-000000000001",
  renderDigest: "b".repeat(64),
  channel: "out_of_band",
  approver: "console:operator",
  decidedAt: at,
  usableUntil: "2026-10-01T00:30:00.000Z",
  mode: "enforced",
};
const row = (seq: number, extra: Partial<ApprovalAuthRecord> = {}): ApprovalAuthRecord => ({
  seq,
  approver: "console:operator",
  via: "reauth",
  authAt: at,
  gate: "enforce",
  authDigest: "d".repeat(64),
  recordedAt: at,
  ...extra,
});

describe("approval_auth (migration 11)", () => {
  it("applies, and a decision with no rows reads as before", () => {
    const store = open();
    expect(store.database.prepare("SELECT version FROM schema_migrations WHERE version = 11").get()).toBeDefined();
    store.recordApprovalDecision(decision);
    expect(store.getApprovalDecision("a")).not.toHaveProperty("auth");
  });

  it("returns every row in order, what each recorded", () => {
    const store = open();
    store.transaction(() => {
      store.recordApprovalDecision(decision);
      expect(store.recordApprovalAuth("a", row(0, { via: "session", gate: "shadow", wouldRefuse: "approval_verify_again" }))).toBe(true);
    });
    const { authAt: _, ...noTime } = row(1, { via: "terminal" });
    expect(store.recordApprovalAuth("a", noTime)).toBe(true);
    expect(store.getApprovalDecision("a")?.auth).toEqual([
      row(0, { via: "session", gate: "shadow", wouldRefuse: "approval_verify_again" }),
      noTime,
    ]);
  });

  it("is keyed once and append-only", () => {
    const store = open();
    store.recordApprovalDecision(decision);
    expect(store.recordApprovalAuth("a", row(0))).toBe(true);
    // A second row under a stored key is ignored, never a replacement.
    expect(store.recordApprovalAuth("a", row(0, { via: "pinned" }))).toBe(false);
    expect(store.getApprovalDecision("a")?.auth).toEqual([row(0)]);
    for (const write of ["UPDATE approval_auth SET via = 'reauth'", "DELETE FROM approval_auth"]) {
      expect(() => store.database.exec(write), write).toThrow("record_append_only");
    }
  });

  it("is sealed in the chain, so a changed row is found", () => {
    const store = open();
    const key = randomBytes(32);
    store.sealRecords(key);
    store.transaction(() => {
      store.recordApprovalDecision(decision);
      store.recordApprovalAuth("a", row(0));
    });
    expect(store.verifyChain(key)).toMatchObject({ ok: true, unsealed: 0 });
    store.database.exec("DROP TRIGGER approval_auth_no_update; UPDATE approval_auth SET via = 'session'");
    expect(store.verifyChain(key)).toMatchObject({ ok: false, break: { reason: "record_changed", table: "approval_auth" } });
  });
});
