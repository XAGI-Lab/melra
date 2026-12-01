// Copyright 2026 XAGI Labs Private Limited
// SPDX-License-Identifier: AGPL-3.0-only

import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ReplayComputerAdapter,
  type ComputerTrace,
} from "@melra/computer-runtime";
import { createMelraRuntime } from "@melra/server";
import { IdentitySchema, TaskRequestSchema } from "@melra/protocol";
import { scenarios, type EvaluationScenario } from "./scenarios.js";

export interface EvaluationResult {
  id: string;
  category: EvaluationScenario["category"];
  passed: boolean;
  durationMs: number;
  observedPlan?: string;
  observedFinal?: string;
  error?: string;
}

export interface EvaluationReport {
  schemaVersion: "1.0.0";
  generatedAt: string;
  total: number;
  passed: number;
  failed: number;
  results: EvaluationResult[];
}

async function runScenario(scenario: EvaluationScenario): Promise<EvaluationResult> {
  const started = performance.now();
  const root = await mkdtemp(join(tmpdir(), `melra-eval-${scenario.id}-`));
  let policyPath: string | undefined;
  if (scenario.policy !== undefined) {
    policyPath = join(root, "policy.json");
    await writeFile(policyPath, JSON.stringify(scenario.policy));
  }
  // A recorded desktop replaces the machine's own, so a scenario can be
  // approved and executed anywhere instead of stopping at the approval to avoid
  // taking hold of the mouse on whoever is running the suite.
  const desktop =
    scenario.desktop === undefined
      ? undefined
      : new ReplayComputerAdapter(
          JSON.parse(
            await readFile(
              fileURLToPath(
                new URL(`../scenarios/${scenario.desktop}.json`, import.meta.url),
              ),
              "utf8",
            ),
          ) as ComputerTrace,
        );
  const runtime = await createMelraRuntime({
    workspaceRoot: root,
    dataDirectory: join(root, ".melra"),
    ...(policyPath === undefined ? {} : { policyPath }),
    ...(desktop === undefined ? {} : { computerAdapter: desktop }),
    // The scenarios echo developer-mode phrases, so the shell's MELRA_MODE or
    // MELRA_UNHINGED must not change what they measure.
    environment: {},
  });
  try {
    for (const fixture of scenario.fixtures ?? []) {
      const path = join(root, fixture.path);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, fixture.content);
    }
    const task = await runtime.controller.plan(TaskRequestSchema.parse(scenario.request));
    if (task.status !== scenario.expectedPlan) {
      throw new Error(
        `plan_status:${task.status}; expected:${scenario.expectedPlan}`,
      );
    }
    if (
      scenario.expectedExecutionGuarantee !== undefined &&
      task.contract.executionGuarantee !== scenario.expectedExecutionGuarantee
    ) {
      throw new Error(
        `execution_guarantee:${task.contract.executionGuarantee}; expected:${scenario.expectedExecutionGuarantee}`,
      );
    }
    let observedFinal: string | undefined;
    let evidenceStrengths: string[] | undefined;
    if (scenario.cancel === true) {
      observedFinal = (await runtime.controller.cancel(task.id)).status;
    } else if (scenario.expectedFinal !== undefined) {
      const approval =
        scenario.approve === true && task.approval !== undefined
          ? {
              approvalId: task.approval.approvalId,
              phrase: task.approval.phrase!,
            }
          : undefined;
      if (scenario.expectedExecuteError !== undefined) {
        const refused = await runtime.controller.execute(task.id, approval).then(
          () => "ran",
          (error: unknown) => (error instanceof Error ? error.message : String(error)),
        );
        if (refused !== scenario.expectedExecuteError) {
          throw new Error(`execute:${refused}; expected:${scenario.expectedExecuteError}`);
        }
      }
      const execution =
        scenario.expectedExecuteError === undefined
          ? await runtime.controller.execute(task.id, approval)
          : { task: runtime.controller.status(task.id), certificate: undefined, receipt: undefined };
      observedFinal = execution.task.status;
      const wouldRefuse = execution.receipt?.policyDecision.approval?.wouldRefuse;
      if (wouldRefuse !== scenario.expectedWouldRefuse) {
        throw new Error(`would_refuse:${wouldRefuse}; expected:${scenario.expectedWouldRefuse}`);
      }
      evidenceStrengths = execution.certificate?.evidence.map(
        (item) => item.strength ?? "unstamped",
      );
      if (scenario.judge !== undefined) {
        let refused: string | undefined;
        try {
          await runtime.controller.judge(
            {
              taskId: task.id,
              judgementId: execution.task.judgements?.[0]?.judgementId ?? "",
              verdict: scenario.judge.verdict,
            },
            { identity: IdentitySchema.parse(scenario.judge.identity) },
          );
        } catch (error) {
          refused = error instanceof Error ? error.message : String(error);
        }
        if (refused !== scenario.judge.expectedError) {
          throw new Error(`judge:${refused ?? "recorded"}; expected:${scenario.judge.expectedError ?? "recorded"}`);
        }
        observedFinal = runtime.controller.status(task.id).status;
      }
    }
    if (
      scenario.expectedFinal !== undefined &&
      observedFinal !== scenario.expectedFinal
    ) {
      throw new Error(
        `final_status:${observedFinal}; expected:${scenario.expectedFinal}`,
      );
    }
    if (scenario.expectedEvidenceStrengths !== undefined) {
      const observed = (evidenceStrengths ?? []).join(",");
      const expected = scenario.expectedEvidenceStrengths.join(",");
      if (observed !== expected) {
        throw new Error(`evidence_strength:${observed}; expected:${expected}`);
      }
    }
    return {
      id: scenario.id,
      category: scenario.category,
      passed: true,
      durationMs: Math.round(performance.now() - started),
      observedPlan: task.status,
      ...(observedFinal === undefined ? {} : { observedFinal }),
    };
  } catch (error) {
    return {
      id: scenario.id,
      category: scenario.category,
      passed: false,
      durationMs: Math.round(performance.now() - started),
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    await runtime.close();
    await rm(root, { recursive: true, force: true });
  }
}

export async function runEvaluations(): Promise<EvaluationReport> {
  const results: EvaluationResult[] = [];
  for (const scenario of scenarios) results.push(await runScenario(scenario));
  const passed = results.filter((result) => result.passed).length;
  return {
    schemaVersion: "1.0.0",
    generatedAt: new Date().toISOString(),
    total: results.length,
    passed,
    failed: results.length - passed,
    results,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const report = await runEvaluations();
  const path = new URL("../results/latest.json", import.meta.url);
  await mkdir(dirname(fileURLToPath(path)), { recursive: true });
  await writeFile(path, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exitCode = report.failed === 0 ? 0 : 1;
}
