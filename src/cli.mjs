import { readFileSync, lstatSync, appendFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { readContract } from "./contract.mjs";
import { compare, readConsumers } from "./compare.mjs";

const maxBytes = 1024 * 1024;

function readJson(path, label) {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile()) throw new Error("expected a regular file");
    if (stat.size > maxBytes) throw new Error("file exceeds 1 MiB");
    const input = readFileSync(path);
    if (input.length > maxBytes) throw new Error("file exceeds 1 MiB");
    return JSON.parse(input.toString("utf8"));
  } catch (error) {
    // Parse errors can include source input. The parser detail adds little to a CI annotation.
    const message = error instanceof SyntaxError ? "invalid JSON" : error.code ?? error.message;
    throw new Error(`${label}: ${message}`);
  }
}

const html = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replace(/[\r\n]/g, " ");
const clip = value => value.length > 512 ? value.slice(0, 511) + "…" : value;
const code = value => `<code>${html(clip(value))}</code>`;
const annotation = value => value.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");

const summaryLimit = 20;

function writeSummary(findings, path) {
  if (!path) return;
  const lines = ["## PR Contract Check", ""];
  if (!findings.length) {
    lines.push("No breaking changes detected in the supported JSON success-response profile.");
  }
  if (findings.length > summaryLimit) {
    lines.push(`Showing the first ${summaryLimit} of ${findings.length} findings. Use JSON output for the full report.`, "");
  }
  for (const item of findings.slice(0, summaryLimit)) {
    lines.push(
      `- ${code(item.operation)}${item.status ? ` · ${code(item.status)}` : ""}${item.pointer ? ` · ${code(item.pointer)}` : ""}`,
      `  - ${code(item.rule)} · ${html(item.message)}`,
      `  - ${html(item.migration)}`,
    );
    if (item.consumers.length) lines.push(`  - Declared consumers: ${item.consumers.slice(0, 10).map(code).join(", ") + (item.consumers.length > 10 ? ", …" : "")}`);
  }
  appendFileSync(path, lines.join("\n") + "\n");
}

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { consumers: { type: "string" }, format: { type: "string", default: "text" } },
  });
  if (positionals.length !== 2 || !["text", "json", "github"].includes(values.format)) {
    throw new Error("Usage: node src/cli.mjs BASE.json NEXT.json [--consumers FILE] [--format text|json|github]");
  }
  const baseline = readContract(readJson(positionals[0], "Baseline"));
  const candidate = readContract(readJson(positionals[1], "Candidate"));
  const consumers = values.consumers ? readConsumers(readJson(values.consumers, "Consumers"), baseline) : [];
  const findings = compare(baseline, candidate, consumers);
  if (values.format === "json") {
    console.log(JSON.stringify({ verdict: findings.length ? "breaking" : "pass", findings }, null, 2));
  } else if (values.format === "github") {
    writeSummary(findings, process.env.GITHUB_STEP_SUMMARY);
    for (const item of findings.slice(0, summaryLimit)) {
      const location = clip([item.operation, item.status, item.pointer].filter(Boolean).join(" "));
      console.log(`::error::${annotation(`${item.rule} ${location}: ${item.message} ${item.migration}`)}`);
    }
    if (!findings.length) console.log("No breaking changes detected in the supported profile.");
  } else {
    for (const item of findings) {
      console.log([item.rule, item.operation, item.status, item.pointer].filter(Boolean).join(" "));
      console.log("  " + item.message);
      console.log("  " + item.migration);
      if (item.consumers.length) console.log("  Declared consumers: " + item.consumers.join(", "));
    }
    if (!findings.length) console.log("No breaking changes detected in the supported profile.");
  }
  process.exitCode = findings.length ? 1 : 0;
} catch (error) {
  console.error("Contract check could not run: " + error.message.replace(/[\u0000-\u001f\u007f]/g, " "));
  process.exitCode = 2;
}
