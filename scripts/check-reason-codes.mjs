// Copyright 2026 XAGI Labs Private Limited
// SPDX-License-Identifier: AGPL-3.0-only

// The reason-code registry (packages/protocol/src/reason-codes.ts) and its
// table in docs/REASON_CODES.md must list the same codes with the same class,
// and every code a decision site writes must be listed. A code the table never
// mentions is one a reader cannot look up; a code a site writes that the
// registry does not list reaches callers with no `code` at all.

import { readFile } from "node:fs/promises";

const REGISTRY = "packages/protocol/src/reason-codes.ts";
const DOC = "docs/REASON_CODES.md";

// What the console's approval routes answer that is about pairing or the
// request itself, and lookups that find nothing, not about a decision. Kept
// literal, so adding one is a decision someone makes on purpose.
const NOT_DECISIONS = new Set([
  "console_already_paired",
  "pairing_code_invalid",
  "unauthorized",
  "method_not_allowed",
  "judgement_not_found",
]);

const failures = [];
const read = (path) => readFile(path, "utf8");

/** The body of the first function or method whose header matches `header`, by brace matching. */
function body(source, header, path) {
  const start = source.search(header);
  if (start === -1) {
    failures.push(`${path}: could not find ${header}`);
    return "";
  }
  const open = source.indexOf("{", source.indexOf(")", start));
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    else if (source[index] === "}" && --depth === 0) return source.slice(open, index + 1);
  }
  return source.slice(open);
}

/** The text of each call to `name(`, by paren matching. */
function calls(source, name) {
  const found = [];
  for (let at = source.indexOf(`${name}(`); at !== -1; at = source.indexOf(`${name}(`, at + 1)) {
    let depth = 0;
    for (let index = at + name.length; index < source.length; index += 1) {
      if (source[index] === "(") depth += 1;
      else if (source[index] === ")" && --depth === 0) {
        found.push(source.slice(at + name.length + 1, index));
        break;
      }
    }
  }
  return found;
}

const all = (source, pattern) => [...source.matchAll(pattern)].map((match) => match[1]);

const registrySource = await read(REGISTRY);
const block = /export const REASON_CODES = \{([\s\S]*?)\}/.exec(registrySource)?.[1] ?? "";
const registry = new Map([...block.matchAll(/^\s*([a-z][a-z0-9_]*): "([a-z]+)",/gm)].map((match) => [match[1], match[2]]));
if (registry.size === 0) failures.push(`${REGISTRY}: could not read REASON_CODES`);

const doc = await read(DOC);
const section = /## Codes, version \d+\n([\s\S]*?)(\n## |$)/.exec(doc)?.[1] ?? "";
const table = new Map([...section.matchAll(/^\| `([a-z][a-z0-9_]*)` \| ([a-z]+) \|/gm)].map((match) => [match[1], match[2]]));
if (table.size === 0) failures.push(`${DOC}: could not find the "Codes, version N" table`);

for (const [code, kind] of registry) {
  if (!table.has(code)) failures.push(`${DOC}: no row for ${code}`);
  else if (table.get(code) !== kind) failures.push(`${DOC}: ${code} is ${table.get(code)} here and ${kind} in ${REGISTRY}`);
}
for (const code of table.keys()) {
  if (!registry.has(code)) failures.push(`${DOC}: ${code} is not in ${REGISTRY}; add it there or remove the row`);
}

// Where decisions are made, and what each writes.
const used = new Map();
const note = (codes, where) => {
  for (const code of codes) if (!used.has(code) && !NOT_DECISIONS.has(code)) used.set(code, where);
};

const policyPath = "packages/policy-core/src/index.ts";
const policy = await read(policyPath);
const evaluate = body(policy, /export function evaluatePolicy\(/, policyPath);
// Outcomes, risks and effects: the other words a decide() call holds.
const OUTCOMES_AND_RISKS = new Set(["allow", "confirm", "deny", "low", "medium", "high", "critical", "read", "mutate", "destructive"]);
note(
  calls(evaluate, "decide").flatMap((call) => all(call, /"([a-z][a-z0-9_]*)"/g)).filter((code) => !OUTCOMES_AND_RISKS.has(code)),
  `${policyPath} evaluatePolicy`,
);
note(all(policy, /`(capability_[a-z0-9_]*|trait_denied):/g), `${policyPath} grants`);
note(all(body(policy, /export function validateApproval\(/, policyPath), /reason: "([a-z][a-z0-9_]*)"/g), `${policyPath} validateApproval`);

const tasksPath = "packages/runtime-core/src/task-controller.ts";
const tasks = await read(tasksPath);
note(all(tasks, /\brefused?\("([a-z][a-z0-9_]*)"/g), tasksPath);
note(all(tasks, /new Error\("(approval_[a-z0-9_]*)"\)/g), tasksPath);
note(all(body(tasks, /async decide\(/, tasksPath), /new Error\("([a-z][a-z0-9_]*)"\)/g), `${tasksPath} decide`);
note(all(tasks, /"(approval_verify_again|approval_session_stale)"/g), tasksPath);
// A verdict's refusals, and the checks a plan or a workflow check is refused on.
note(all(tasks, /new Error\("((?:judgement|evidence|workflow_check)_[a-z0-9_]*)"\)/g), tasksPath);
note(all(tasks, /`(evidence_[a-z0-9_]*):/g), tasksPath);

const flowsPath = "packages/runtime-core/src/workflow-controller.ts";
const flows = await read(flowsPath);
note(all(flows, /tasks\.refuse\("([a-z][a-z0-9_]*)"/g), flowsPath);
// An operator-only answer from the agent's side.
note(all(flows, /new Error\("(workflow_[a-z0-9_]*_(?:operator|in_band_refused))"\)/g), flowsPath);

const httpPath = "packages/server/src/http-server.ts";
const http = await read(httpPath);
const approvals = body(http, /async function handleApprovals\(/, httpPath) + body(http, /function stepUpPress\(/, httpPath);
note(
  [...all(approvals, /new Error\("([a-z][a-z0-9_]*)"\)/g), ...all(approvals, /error: "([a-z][a-z0-9_]*)"/g)].filter(
    (code) => !NOT_DECISIONS.has(code),
  ),
  `${httpPath} handleApprovals`,
);

for (const [code, where] of used) {
  if (!registry.has(code)) failures.push(`${where}: ${code} is not in ${REGISTRY}; list it there and in ${DOC}`);
}

if (failures.length > 0) {
  for (const failure of failures) console.error(failure);
  process.exitCode = 1;
} else {
  console.log(`reason codes: ${registry.size} listed and documented; ${used.size} used by decision sites, all listed`);
}
