// Copyright 2026 XAGI Labs Private Limited
// SPDX-License-Identifier: AGPL-3.0-only

// `approvalStepUp` from the command line: no CLI press is a step-up, and
// doctor says when a shadow gate ends.

import { execFile } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { TaskRequestSchema } from "@melra/protocol";
import { createMelraRuntime as createRuntime } from "@melra/server";

const execute = promisify(execFile);
const entry = resolve(import.meta.dirname, "../dist/bin.js");
const roots: string[] = [];
delete process.env.MELRA_MODE;

const createMelraRuntime = (options: Parameters<typeof createRuntime>[0]) =>
  createRuntime({
    detectSandbox: async () => ({ sandbox: { backend: "test", confine: async ({ file, args }) => ({ file, args }) } }),
    ...options,
  });

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })));
});

async function home(policy: unknown) {
  const base = await realpath(await mkdtemp(join(tmpdir(), "melra-step-up-cli-")));
  roots.push(base);
  const root = join(base, "workspace");
  await mkdir(root);
  const dataDirectory = join(base, "data");
  const policyPath = join(base, "policy.json");
  await writeFile(policyPath, JSON.stringify({ sandbox: { use: "if-available" }, ...(policy as object) }));
  const env = { ...process.env, MELRA_HOME: dataDirectory, MELRA_WORKSPACE: root, MELRA_MODE: "enforced", MELRA_POLICY: policyPath };
  const cli = (...args: string[]) => execute(process.execPath, [entry, ...args], { cwd: root, env });
  return { root, dataDirectory, policyPath, cli };
}

describe("step-up from the command line", () => {
  it("refuses a pinned yes under a reauth rule, pointing at the console", async () => {
    const { root, dataDirectory, policyPath, cli } = await home({ approvalStepUp: { reauth: true } });
    const server = await createMelraRuntime({ workspaceRoot: root, dataDirectory, policyPath, environment: { MELRA_MODE: "enforced" } });
    try {
      const task = await server.controller.plan(
        TaskRequestSchema.parse({
          goal: "Write the report",
          operation: { kind: "file", action: "write", path: "report.txt", content: "x" },
          requiredEvidence: [{ type: "file_exists", path: "report.txt" }],
        }),
      );
      const digest = server.controller.approvalView(task.id).renderDigest;
      const failed = (await cli("approve", task.id, "--yes", "--render", digest).then(
        () => expect.unreachable("expected a non-zero exit"),
        (error: { code: number; stderr: string }) => error,
      )) as { code: number; stderr: string };
      expect(failed.code).not.toBe(0);
      expect(failed.stderr).toContain("approval_verify_again");
      expect(failed.stderr).toContain("this approval needs a step-up; approve it in 'melra console'");
      expect(server.controller.approvalDecision(server.controller.status(task.id))).toBeUndefined();
    } finally {
      await server.close();
    }
  });

  it("warns in doctor while the gate is shadow, naming its end", async () => {
    const shadowUntil = new Date(Date.now() + 10 * 86_400_000).toISOString();
    const { cli } = await home({ approvalStepUp: { reauth: true, gate: "shadow", shadowUntil } });
    const { stdout } = await cli("doctor", "--json").catch((error: { stdout: string }) => error);
    const check = (JSON.parse(stdout) as { checks: Array<{ name: string; status: string; detail: string }> }).checks.find(
      (item) => item.name === "step-up",
    );
    expect(check).toMatchObject({ status: "warn" });
    expect(check?.detail).toContain(shadowUntil);
    expect(check?.detail).toContain("10 days left");
  });
});
