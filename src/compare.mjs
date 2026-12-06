import { escapePointer } from "./contract.mjs";

const jsonContent = "/content/application~1json";
const root = "/schema";

export function compare(baseline, candidate, consumers = []) {
  const findings = [];
  let visited = 0;

  function report(rule, operation, status, pointer, message, migration) {
    const affected = consumers.filter(consumer =>
      consumer.operation === operation &&
      (status === null || consumer.status === status) &&
      (pointer === "" || consumer.pointer === pointer || consumer.pointer.startsWith(pointer + "/")),
    ).map(consumer => consumer.name);
    findings.push({ rule, operation, status, pointer, message, migration, consumers: [...new Set(affected)].sort() });
  }

  function compareSchema(before, after, operation, status, pointer) {
    if (++visited > 20_000) throw new Error("Comparison exceeds the 20,000-schema limit.");
    if (before.type !== after.type) {
      report("RESPONSE_TYPE_CHANGED", operation, status, pointer,
        `Response type changed from ${before.type} to ${after.type}.`,
        "Keep the old type on this response and expose the new shape separately.");
      return;
    }
    if (before.type === "array") {
      compareSchema(before.items, after.items, operation, status, pointer + "/items");
      return;
    }
    if (before.type !== "object") return;
    for (const [name, previous] of before.properties) {
      const field = pointer + "/properties/" + escapePointer(name);
      const current = after.properties.get(name);
      if (!current) {
        report("RESPONSE_FIELD_REMOVED", operation, status, field,
          "A declared response field was removed.",
          "Keep emitting the old field alongside its replacement until consumers migrate.");
        continue;
      }
      if (before.required.has(name) && !after.required.has(name)) {
        report("RESPONSE_FIELD_NO_LONGER_REQUIRED", operation, status, field,
          "A required response field may now be omitted.",
          "Keep the field required here until consumers can handle its absence.");
      }
      compareSchema(previous, current, operation, status, field);
    }
  }

  for (const [key, previous] of baseline) {
    const current = candidate.get(key);
    if (!current) {
      report("OPERATION_REMOVED", key, null, "",
        "An operation was removed.", "Keep the route available until consumers migrate.");
      continue;
    }
    for (const [status, previousSchema] of previous.success) {
      if (!current.success.has(status)) {
        report("SUCCESS_STATUS_REMOVED", key, status, "",
          "An explicit success status was removed.", "Keep returning and documenting the original success status during migration.");
        continue;
      }
      if (!previousSchema) continue;
      const currentSchema = current.success.get(status);
      if (!currentSchema) {
        report("JSON_RESPONSE_REMOVED", key, status, jsonContent,
          "The application/json response was removed.", "Serve the existing JSON representation alongside the new representation.");
        continue;
      }
      compareSchema(previousSchema, currentSchema, key, status, jsonContent + root);
    }
  }
  return findings;
}

export function readConsumers(raw, baseline) {
  if (!Array.isArray(raw)) throw new Error("Consumer manifest must be an array.");
  return raw.map((entry, index) => {
    const label = `Consumer manifest entry ${index + 1}`;
    if (!entry || !["name", "operation", "status", "pointer"].every(key =>
      typeof entry[key] === "string" && entry[key].trim() && !/[\u0000-\u001f\u007f]/.test(entry[key]))) {
      throw new Error(`${label} must include name, operation, status, and pointer strings.`);
    }
    const { name, operation, status, pointer } = entry;
    const prefix = jsonContent + root;
    let schema = baseline.get(operation)?.success.get(status);
    if (!schema || !(pointer === prefix || pointer.startsWith(prefix + "/"))) {
      throw new Error(`${label} does not identify a baseline JSON schema.`);
    }
    const segments = pointer === prefix ? [] : pointer.slice(prefix.length + 1).split("/");
    for (let offset = 0; offset < segments.length && schema; offset++) {
      const segment = segments[offset];
      if (segment === "items") {
        schema = schema.items;
      } else if (segment === "properties" && offset + 1 < segments.length) {
        const token = segments[++offset];
        if (/~(?![01])/.test(token)) throw new Error(`${label} has an invalid JSON Pointer escape.`);
        schema = schema.properties?.get(token.replaceAll("~1", "/").replaceAll("~0", "~"));
      } else {
        schema = undefined;
      }
    }
    if (!schema) throw new Error(`${label} does not identify a baseline JSON schema.`);
    return { name, operation, status, pointer };
  });
}
