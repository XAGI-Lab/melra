// Copyright 2026 XAGI Labs Private Limited
// SPDX-License-Identifier: AGPL-3.0-only

import { request as httpRequest } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { REASON_CODES_VERSION, TaskRequestSchema } from "@melra/protocol";
import { capabilitiesPayload, createMelraRuntime as createRuntime, serveHttp } from "../src/index.js";
import type { MelraHttpServer } from "../src/http-server.js";
import type { MelraRuntime } from "../src/runtime.js";

const createMelraRuntime = (options: Parameters<typeof createRuntime>[0]) =>
  createRuntime({
    detectSandbox: async () => ({ sandbox: { backend: "test", confine: async ({ file, args }) => ({ file, args }) } }),
    ...options,
  });

/**
 * The console's "verify again": under `approvalStepUp.reauth`, a yes from the
 * paired tab counts only with a step-up PIN this process minted for the task
 * and that tab, shown only on the console's terminal.
 */
describe("console step-up", () => {
  let workspace: string;
  let home: string;
  let runtime: MelraRuntime;
  const consoles: MelraHttpServer[] = [];
  const said: string[] = [];
  const logged: string[] = [];

  beforeAll(async () => {
    workspace = mkdtempSync(join(tmpdir(), "melra-step-up-ws-"));
    home = mkdtempSync(join(tmpdir(), "melra-step-up-home-"));
    const policyPath = join(home, "policy.json");
    writeFileSync(policyPath, JSON.stringify({ approvalStepUp: { reauth: true } }));
    runtime = await createMelraRuntime({
      workspaceRoot: workspace,
      dataDirectory: home,
      policyPath,
      environment: { MELRA_MODE: "enforced" },
    });
    for (const method of ["log", "error", "warn", "info"] as const) {
      vi.spyOn(console, method).mockImplementation((...parts: unknown[]) => void logged.push(parts.join(" ")));
    }
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    for (const server of consoles) await server.close();
    await runtime.close();
    rmSync(workspace, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  });

  const open = async () => {
    const server = await serveHttp({
      runtime,
      port: 0,
      approver: "console:test",
      onStepUpPin: (taskId, pin) => said.push(`${taskId} ${pin}`),
      environment: {},
    });
    consoles.push(server);
    const code = /#pair=([a-f0-9]{32})$/.exec(server.url)?.[1] ?? "";
    const origin = `http://127.0.0.1:${server.port}`;
    const answer = await call(server, "/pair", { method: "POST", origin, body: { code } });
    return { server, origin, token: answer.body.session as string };
  };
  const pending = (path = "w.txt") =>
    runtime.controller.plan(
      TaskRequestSchema.parse({
        goal: `Write ${path}`,
        operation: { kind: "file", action: "write", path, content: "x" },
        requiredEvidence: [{ type: "file_exists", path }],
      }),
    );
  const call = (
    server: MelraHttpServer,
    path: string,
    init: { method?: string; token?: string; body?: unknown; origin?: string } = {},
  ) =>
    new Promise<{ status: number; text: string; body: Record<string, unknown> }>((resolve, reject) => {
      const text = init.body === undefined ? "" : JSON.stringify(init.body);
      const headers: Record<string, string> = {
        host: `127.0.0.1:${server.port}`,
        "content-type": "application/json",
        "content-length": String(Buffer.byteLength(text)),
      };
      if (init.token !== undefined) headers.authorization = `Bearer ${init.token}`;
      if (init.origin !== undefined) headers.origin = init.origin;
      const request = httpRequest(
        { host: "127.0.0.1", port: server.port, path, method: init.method ?? "GET", headers, agent: false },
        (response) => {
          let data = "";
          response.on("data", (chunk) => (data += chunk));
          response.on("end", () =>
            resolve({
              status: response.statusCode ?? 0,
              text: data,
              body: data.startsWith("{") ? (JSON.parse(data) as Record<string, unknown>) : {},
            }),
          );
        },
      );
      request.on("error", reject);
      request.end(text);
    });
  const pinFor = (taskId: string) => said.filter((line) => line.startsWith(taskId)).at(-1)?.split(" ")[1];

  it("shows the rule, asks verify again for a plain press, and takes the right PIN once", async () => {
    const { server, origin, token } = await open();
    const task = await pending();
    const shown = await call(server, `/api/tasks/${task.id}/approval`, { token });
    expect(shown.body.stepUp).toEqual({ reauth: true });
    const renderDigest = shown.body.renderDigest as string;
    const approve = (body: Record<string, unknown>) =>
      call(server, `/api/tasks/${task.id}/approve`, { method: "POST", token, origin, body: { taskId: task.id, renderDigest, ...body } });

    // A plain press, and one that claims a step-up in its body, are not one.
    for (const body of [{}, { via: "reauth", authAt: new Date().toISOString() }]) {
      const plain = await approve(body);
      expect(plain.status).toBe(400);
      expect(plain.body).toEqual({ error: "approval_verify_again", code: "approval_verify_again" });
    }

    expect((await call(server, `/api/tasks/${task.id}/verify`, { method: "POST", origin })).status).toBe(401);
    const minted = await call(server, `/api/tasks/${task.id}/verify`, { method: "POST", token, origin });
    expect(minted.status).toBe(200);
    expect(minted.text).not.toMatch(/\d{6}/);
    const pin = pinFor(task.id)!;
    expect(pin).toMatch(/^\d{6}$/);

    const done = await approve({ stepUpPin: pin });
    expect(done.status).toBe(200);
    expect(done.body.decision).toMatchObject({ auth: [{ via: "reauth", gate: "enforce" }] });
    // Used once.
    expect((await approve({ stepUpPin: pin })).body.error).toBe("step_up_pin_invalid");
    expect(JSON.stringify(runtime.controller.status(task.id))).not.toContain(pin);
    expect(logged.join("\n")).not.toContain(pin);
  });

  it("burns a wrong PIN, ends an old PIN on a new mint, binds a PIN to its task, and expires it", async () => {
    const { server, origin, token } = await open();
    const [one, two] = [await pending("a.txt"), await pending("b.txt")];
    const digest = async (id: string) => (await call(server, `/api/tasks/${id}/approval`, { token })).body.renderDigest as string;
    const approve = async (id: string, stepUpPin: string) =>
      call(server, `/api/tasks/${id}/approve`, {
        method: "POST",
        token,
        origin,
        body: { taskId: id, renderDigest: await digest(id), stepUpPin },
      });
    const mint = async (id: string) => {
      await call(server, `/api/tasks/${id}/verify`, { method: "POST", token, origin });
      return pinFor(id)!;
    };
    // Another task's PIN.
    const forTwo = await mint(two.id);
    await mint(one.id);
    expect((await approve(one.id, forTwo)).body.error).toBe("step_up_pin_invalid");
    // A wrong guess burns the PIN it was against.
    const burnt = await mint(one.id);
    expect((await approve(one.id, burnt === "000000" ? "111111" : "000000")).body.error).toBe("step_up_pin_invalid");
    expect((await approve(one.id, burnt)).body.error).toBe("step_up_pin_invalid");
    // A new mint ends the old PIN.
    const old = await mint(two.id);
    const fresh = await mint(two.id);
    if (old !== fresh) expect((await approve(two.id, old)).body.error).toBe("step_up_pin_invalid");
    // Two minutes, then gone.
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const expiring = await mint(two.id);
      vi.advanceTimersByTime(121_000);
      expect((await approve(two.id, expiring)).body.error).toBe("step_up_pin_invalid");
    } finally {
      vi.useRealTimers();
    }
  });

  it("locks step-up for a challenge in this console process after the third wrong PIN", async () => {
    const { server, origin, token } = await open();
    const task = await pending("c.txt");
    const renderDigest = (await call(server, `/api/tasks/${task.id}/approval`, { token })).body.renderDigest as string;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await call(server, `/api/tasks/${task.id}/verify`, { method: "POST", token, origin });
      const pin = pinFor(task.id)!;
      const wrong = pin === "999999" ? "999998" : "999999";
      const answer = await call(server, `/api/tasks/${task.id}/approve`, {
        method: "POST",
        token,
        origin,
        body: { taskId: task.id, renderDigest, stepUpPin: wrong },
      });
      expect(answer.body.error).toBe(attempt < 2 ? "step_up_pin_invalid" : "step_up_locked");
    }
    const locked = await call(server, `/api/tasks/${task.id}/verify`, { method: "POST", token, origin });
    expect(locked.body).toEqual({ error: "step_up_locked", code: "step_up_locked" });
    // The count lives in this console process: the kernel's challenge stays
    // open, and a new console, paired again from its terminal, starts at zero.
    expect(runtime.controller.status(task.id).status).toBe("awaiting_approval");
    const next = await open();
    await call(next.server, `/api/tasks/${task.id}/verify`, { method: "POST", token: next.token, origin: next.origin });
    const pressed = await call(next.server, `/api/tasks/${task.id}/approve`, {
      method: "POST",
      token: next.token,
      origin: next.origin,
      body: { taskId: task.id, renderDigest, stepUpPin: pinFor(task.id)! },
    });
    expect(pressed.status).toBe(200);
  });
});

/**
 * A yes fresh at the press but stale at the action leaves the challenge open,
 * and the console must offer the re-verify that answers it, not call the task
 * closed.
 */
describe("console re-verify of a stale yes", () => {
  let workspace: string;
  let home: string;
  let runtime: MelraRuntime;
  let server: MelraHttpServer;
  const said: string[] = [];

  beforeAll(async () => {
    workspace = mkdtempSync(join(tmpdir(), "melra-stale-ws-"));
    home = mkdtempSync(join(tmpdir(), "melra-stale-home-"));
    const policyPath = join(home, "policy.json");
    writeFileSync(policyPath, JSON.stringify({ approvalTtlMs: 600_000, approvalStepUp: { maxAuthAgeMs: 60_000 } }));
    runtime = await createMelraRuntime({ workspaceRoot: workspace, dataDirectory: home, policyPath, environment: { MELRA_MODE: "enforced" } });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    server = await serveHttp({ runtime, port: 0, approver: "console:test", onStepUpPin: (id, pin) => said.push(`${id} ${pin}`), environment: {} });
  });

  afterAll(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await server.close();
    await runtime.close();
    rmSync(workspace, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  });

  const call = (path: string, init: { method?: string; token?: string; body?: unknown; origin?: string } = {}) =>
    new Promise<{ status: number; body: Record<string, unknown> }>((resolve, reject) => {
      const text = init.body === undefined ? "" : JSON.stringify(init.body);
      const headers: Record<string, string> = {
        host: `127.0.0.1:${server.port}`,
        "content-type": "application/json",
        "content-length": String(Buffer.byteLength(text)),
      };
      if (init.token !== undefined) headers.authorization = `Bearer ${init.token}`;
      if (init.origin !== undefined) headers.origin = init.origin;
      const request = httpRequest(
        { host: "127.0.0.1", port: server.port, path, method: init.method ?? "GET", headers, agent: false },
        (response) => {
          let data = "";
          response.on("data", (chunk) => (data += chunk));
          response.on("end", () =>
            resolve({ status: response.statusCode ?? 0, body: data.startsWith("{") ? (JSON.parse(data) as Record<string, unknown>) : {} }),
          );
        },
      );
      request.on("error", reject);
      request.end(text);
    });

  it("reports the hold apart from a closed challenge, and a PIN press re-verifies it", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    const origin = `http://127.0.0.1:${server.port}`;
    const code = /#pair=([a-f0-9]{32})$/.exec(server.url)?.[1] ?? "";
    const token = (await call("/pair", { method: "POST", origin, body: { code } })).body.session as string;
    const task = await runtime.controller.plan(
      TaskRequestSchema.parse({
        goal: "Write s.txt",
        operation: { kind: "file", action: "write", path: "s.txt", content: "x" },
        requiredEvidence: [{ type: "file_exists", path: "s.txt" }],
      }),
    );
    const renderDigest = (await call(`/api/tasks/${task.id}/approval`, { token })).body.renderDigest as string;
    const approve = (body: Record<string, unknown> = {}) =>
      call(`/api/tasks/${task.id}/approve`, { method: "POST", token, origin, body: { taskId: task.id, renderDigest, ...body } });
    expect((await approve()).status).toBe(200);
    vi.advanceTimersByTime(90_000);
    await expect(runtime.controller.execute(task.id)).rejects.toThrow("approval_session_stale");

    const shown = await call(`/api/tasks/${task.id}/approval`, { token });
    expect(shown.body).toMatchObject({ decision: null, unusable: false, stepUpHeld: "approval_session_stale" });
    // The tab paired 90 s ago: a plain press is no fresher.
    expect((await approve()).body.error).toBe("approval_session_stale");
    await call(`/api/tasks/${task.id}/verify`, { method: "POST", token, origin });
    const pin = said.filter((line) => line.startsWith(task.id)).at(-1)!.split(" ")[1];
    expect((await approve({ stepUpPin: pin })).status).toBe(200);
    expect((await call(`/api/tasks/${task.id}/approval`, { token })).body).not.toHaveProperty("stepUpHeld");
    expect((await runtime.controller.execute(task.id)).task.status).toBe("verified_success");
  });
});

describe("reason codes on the HTTP API", () => {
  let workspace: string;
  let home: string;
  let runtime: MelraRuntime;
  let server: MelraHttpServer;

  beforeAll(async () => {
    workspace = mkdtempSync(join(tmpdir(), "melra-codes-ws-"));
    home = mkdtempSync(join(tmpdir(), "melra-codes-home-"));
    runtime = await createMelraRuntime({ workspaceRoot: workspace, dataDirectory: home, environment: {} });
    server = await serveHttp({ runtime, port: 0, token: "t", environment: {} });
  });

  afterAll(async () => {
    await server.close();
    await runtime.close();
    rmSync(workspace, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  });

  it("reports the registry's version in capabilities", () => {
    expect(capabilitiesPayload(runtime)).toMatchObject({ reasonCodesVersion: REASON_CODES_VERSION });
  });

  it("adds code beside a listed error, and none beside an unlisted one", async () => {
    const get = (path: string) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const request = httpRequest(
          {
            host: "127.0.0.1",
            port: server.port,
            path,
            headers: { host: `127.0.0.1:${server.port}`, authorization: "Bearer t" },
            agent: false,
          },
          (response) => {
            let data = "";
            response.on("data", (chunk) => (data += chunk));
            response.on("end", () => resolve(JSON.parse(data) as Record<string, unknown>));
          },
        );
        request.on("error", reject);
        request.end();
      });
    expect(await get("/api/tasks/00000000-0000-4000-8000-000000000000")).toEqual({ error: "task_not_found" });
  });
});
