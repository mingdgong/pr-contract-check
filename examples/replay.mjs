import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderReceipt } from "./client.mjs";

const plans = [
  { name: "breaking", response: { id: "demo", amountCents: 1200 }, exit: 1 },
  { name: "additive", response: { id: "demo", totalCents: 1200, currency: "USD" }, exit: 0 },
];

const server = createServer((request, response) => {
  const plan = plans.find(entry => request.url === "/" + entry.name);
  if (request.method !== "GET" || !plan) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(plan.response));
});

const evidence = mkdtempSync(join(tmpdir(), "contract-check-"));
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  for (const plan of plans) {
    const summary = join(evidence, plan.name + ".md");
    const run = spawnSync(process.execPath, [
      "src/cli.mjs", "examples/contracts/baseline.json", `examples/contracts/${plan.name}.json`,
      "--consumers", "examples/consumers.json", "--format", "github",
    ], { encoding: "utf8", env: { ...process.env, GITHUB_STEP_SUMMARY: summary } });
    assert.equal(run.status, plan.exit, run.stderr);
    console.log(`\n--- ${plan.name} proposal · exit ${run.status} ---`);
    process.stdout.write(readFileSync(summary, "utf8"));
    const response = await fetch(origin + "/" + plan.name, { signal: AbortSignal.timeout(5_000) });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/json");
    const payload = await response.json();
    if (plan.exit === 1) {
      assert.throws(() => renderReceipt(payload), /requires integer totalCents/);
      console.log("HTTP 200; example client rejected the response without totalCents.");
    } else {
      assert.equal(renderReceipt(payload), "$12.00");
      console.log("HTTP 200; example client rendered $12.00.");
    }
  }
} finally {
  server.close();
  rmSync(evidence, { recursive: true, force: true });
}
