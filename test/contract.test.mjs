import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readContract } from "../src/contract.mjs";
import { compare, readConsumers } from "../src/compare.mjs";
import { renderReceipt } from "../examples/client.mjs";

const load = path => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const baseline = load("../examples/contracts/baseline.json");
const consumers = load("../examples/consumers.json");
const operation = "GET /receipts/{id}";
const get = doc => doc.paths["/receipts/{id}"].get;
const receipt = doc => doc.components.schemas.Receipt;
const normalized = readContract(baseline);

function change(mutate) {
  const candidate = structuredClone(baseline);
  mutate(candidate);
  return readContract(candidate);
}

function findings(mutate) {
  return compare(normalized, change(mutate), readConsumers(consumers, normalized));
}

test("reports the field rename and the consumer that actually fails", () => {
  const report = compare(normalized, readContract(load("../examples/contracts/breaking.json")), readConsumers(consumers, normalized));
  assert.deepEqual(report.map(({ rule, consumers: affected, operation: route }) => [rule, affected, route]), [
    ["RESPONSE_FIELD_REMOVED", ["Receipt renderer"], operation],
  ]);
  assert.throws(() => renderReceipt({ id: "demo", amountCents: 1200 }), TypeError);
});

test("an additive response still works in the declared client", () => {
  assert.deepEqual(compare(normalized, readContract(load("../examples/contracts/additive.json"))), []);
  assert.equal(renderReceipt({ id: "demo", totalCents: 1200, currency: "USD" }), "$12.00");
});

test("reports an operation removal without flooding the report with lost fields", () => {
  const report = findings(doc => { delete doc.paths["/receipts/{id}"]; });
  assert.deepEqual(report.map(item => [item.rule, item.status, item.consumers]), [
    ["OPERATION_REMOVED", null, ["Receipt renderer"]],
  ]);
});

test("reports a removed success status even when another status remains", () => {
  const [item] = findings(doc => { get(doc).responses = { 204: { description: "No content" } }; });
  assert.deepEqual([item.rule, item.status, item.consumers], ["SUCCESS_STATUS_REMOVED", "200", ["Receipt renderer"]]);
});

test("reports removal of JSON with the status retained", () => {
  const [item] = findings(doc => { delete get(doc).responses["200"].content; });
  assert.deepEqual([item.rule, item.consumers], ["JSON_RESPONSE_REMOVED", ["Receipt renderer"]]);
});

test("distinguishes a weakened presence guarantee from a type change", () => {
  const [presence, type] = findings(doc => {
    receipt(doc).required.pop();
    receipt(doc).properties.totalCents.type = "string";
  });
  assert.deepEqual([presence.rule, type.rule], ["RESPONSE_FIELD_NO_LONGER_REQUIRED", "RESPONSE_TYPE_CHANGED"]);
  assert.equal(presence.pointer, type.pointer);
});

test("finds nested array field changes with RFC 6901 pointer escaping", () => {
  const old = structuredClone(baseline);
  const nested = { type: "object", properties: { "a/b~c": { type: "integer" } } };
  receipt(old).properties.history = { type: "array", items: nested };
  const next = structuredClone(old);
  delete receipt(next).properties.history.items.properties["a/b~c"];
  const oldContract = readContract(old);
  const pointer = "/content/application~1json/schema/properties/history/items/properties/a~1b~0c";
  const declared = readConsumers([{ name: "History view", operation, status: "200", pointer }], oldContract);
  const [item] = compare(oldContract, readContract(next), declared);
  assert.equal(item.pointer, pointer);
  assert.deepEqual(item.consumers, ["History view"]);
});

test("does not attribute an unrelated field removal to the renderer", () => {
  const [item] = findings(doc => {
    delete receipt(doc).properties.id;
    receipt(doc).required.shift();
  });
  assert.deepEqual(item.consumers, []);
});

test("reference names and descriptions do not affect the verdict", () => {
  assert.deepEqual(findings(doc => {
    doc.components.schemas.Renamed = receipt(doc);
    delete doc.components.schemas.Receipt;
    const shape = get(doc).responses["200"].content["application/json"].schema;
    shape.$ref = "#/components/schemas/Renamed";
    shape.description = "Same shape, different description.";
  }), []);
});

test("rejects external, unresolved, and recursive references", () => {
  for (const ref of ["other.json#/Receipt", "#/components/schemas/Absent", "#/components/schemas/Receipt"]) {
    assert.throws(() => change(doc => {
      receipt(doc).properties.self = { $ref: ref };
    }), /resolvable local|recursive schemas/);
  }
});

test("fails closed on unsupported schemas and ambiguous fallback responses", () => {
  const proposals = [
    doc => { receipt(doc).properties.totalCents.minimum = 0; },
    doc => { receipt(doc).properties.totalCents.type = ["integer", "null"]; },
    doc => { get(doc).responses.default = { description: "fallback" }; },
    doc => { receipt(doc).required.push("missing"); },
  ];
  for (const propose of proposals) assert.throws(() => change(propose), /unsupported|outside|supported|unique/);
});

test("rejects a manifest that points to a field absent from the baseline", () => {
  assert.throws(() => readConsumers([{ ...consumers[0], pointer: consumers[0].pointer + "/missing" }], normalized),
    /does not identify/);
});

test("CLI returns stable JSON and distinct policy and tool exit codes", () => {
  const args = ["src/cli.mjs", "examples/contracts/baseline.json"];
  const cli = (...rest) => spawnSync(process.execPath, [...args, ...rest], { encoding: "utf8" });
  const breaking = cli("examples/contracts/breaking.json", "--format", "json", "--consumers", "examples/consumers.json");
  assert.equal(breaking.status, 1);
  assert.equal(JSON.parse(breaking.stdout).verdict, "breaking");
  const pass = cli("examples/contracts/additive.json", "--format", "json");
  assert.equal(pass.status, 0);
  assert.deepEqual(JSON.parse(pass.stdout), { verdict: "pass", findings: [] });
  const absent = cli("absent.json");
  assert.equal(absent.status, 2);
  assert.match(absent.stderr, /Candidate: ENOENT/);
});

test("GitHub mode escapes workflow-command parameters and summary markup", () => {
  const dir = mkdtempSync(join(tmpdir(), "contract-test-"));
  try {
    const before = structuredClone(baseline);
    before.paths["/receipts/{id}"].get.responses["200"].content["application/json"].schema = {
      type: "object", properties: { "<img src=x>%0A": { type: "string" } },
    };
    const after = structuredClone(before);
    after.paths["/receipts/{id}"].get.responses["200"].content["application/json"].schema.properties = {};
    const oldFile = join(dir, "old.json");
    const nextFile = join(dir, "next.json");
    const summary = join(dir, "summary.md");
    writeFileSync(oldFile, JSON.stringify(before));
    writeFileSync(nextFile, JSON.stringify(after));
    const result = spawnSync(process.execPath, ["src/cli.mjs", oldFile, nextFile, "--format", "github"], {
      env: { ...process.env, GITHUB_STEP_SUMMARY: summary }, encoding: "utf8",
    });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, /^::error::.*%250A/m);
    const markdown = readFileSync(summary, "utf8");
    assert.match(markdown, /&lt;img src=x&gt;/);
    assert.doesNotMatch(markdown, /<img/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
