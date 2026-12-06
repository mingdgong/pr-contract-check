const methods = new Set(["get", "put", "post", "delete", "options", "head", "patch", "trace"]);
const types = new Set(["object", "array", "string", "number", "integer", "boolean", "null"]);
const annotations = new Set(["title", "description", "examples", "example", "deprecated", "$comment"]);
const structural = {
  object: new Set(["properties", "required"]),
  array: new Set(["items"]),
};

export const escapePointer = key => key.replaceAll("~", "~0").replaceAll("/", "~1");
const child = (pointer, key) => pointer + "/" + escapePointer(key);
const owns = (record, key) => Object.hasOwn(record, key);

function fail(pointer, message) {
  throw new Error(`${pointer || "/"}: ${message}`);
}

function record(value, pointer) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    fail(pointer, "expected an object");
  }
  return value;
}

function keysOnly(value, allowed, pointer) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key) && !annotations.has(key)) fail(child(pointer, key), "outside the supported profile");
  }
}

export function readContract(raw) {
  const document = record(raw, "");
  if (typeof document.openapi !== "string" || !/^3\.1\.\d+$/.test(document.openapi)) {
    fail("/openapi", "expected an OpenAPI 3.1 JSON document");
  }
  if (owns(document, "jsonSchemaDialect")) fail("/jsonSchemaDialect", "dialect overrides are unsupported");
  const components = record(owns(document, "components") ? document.components : {}, "/components");
  const definitions = record(owns(components, "schemas") ? components.schemas : {}, "/components/schemas");
  const resolved = new Map();
  const visiting = new Set();

  function schema(rawSchema, pointer, depth = 0) {
    if (depth >= 64) fail(pointer, "schema nesting exceeds the profile limit");
    const value = record(rawSchema, pointer);
    if (owns(value, "$ref")) {
      const ref = value.$ref;
      const match = typeof ref === "string" && /^#\/components\/schemas\/([a-zA-Z0-9._-]+)$/.exec(ref);
      keysOnly(value, new Set(["$ref"]), pointer);
      if (!match || !owns(definitions, match[1])) fail(child(pointer, "$ref"), "expected a resolvable local component schema reference");
      const name = match[1];
      if (visiting.has(name)) fail(child(pointer, "$ref"), "recursive schemas are unsupported");
      if (resolved.has(name)) return resolved.get(name);
      visiting.add(name);
      const target = schema(definitions[name], child("/components/schemas", name), depth + 1);
      visiting.delete(name);
      resolved.set(name, target);
      return target;
    }
    const { type } = value;
    if (!types.has(type)) fail(child(pointer, "type"), "expected one supported JSON type");
    keysOnly(value, new Set(["type", ...(owns(structural, type) ? structural[type] : [])]), pointer);
    if (type === "array") return { type, items: schema(value.items, child(pointer, "items"), depth + 1) };
    if (type !== "object") return { type };

    const properties = new Map();
    const object = record(owns(value, "properties") ? value.properties : {}, child(pointer, "properties"));
    const required = owns(value, "required") ? value.required : [];
    if (!Array.isArray(required) || required.some(key => typeof key !== "string" || !owns(object, key)) ||
        new Set(required).size !== required.length) {
      fail(child(pointer, "required"), "expected unique names of declared properties");
    }
    for (const name of Object.keys(object).sort()) {
      if (/[\u0000-\u001f\u007f]/.test(name)) fail(pointer, "property names must not contain control characters");
      properties.set(name, schema(object[name], child(child(pointer, "properties"), name), depth + 1));
    }
    return { type, properties, required: new Set(required) };
  }

  const operations = new Map();
  const paths = record(document.paths, "/paths");
  for (const path of Object.keys(paths).sort()) {
    if (path.startsWith("x-")) continue;
    const pointer = child("/paths", path);
    if (!path.startsWith("/") || /[\u0000-\u001f\u007f]/.test(path)) fail(pointer, "expected an API path");
    const item = record(paths[path], pointer);
    if (owns(item, "$ref")) fail(child(pointer, "$ref"), "path references are unsupported");
    for (const method of [...methods].sort()) {
      if (!owns(item, method)) continue;
      const operationPointer = child(pointer, method);
      const operation = record(item[method], operationPointer);
      const responsePointer = child(operationPointer, "responses");
      const responses = record(operation.responses, responsePointer);
      const success = new Map();
      for (const status of Object.keys(responses).sort()) {
        if (status === "2XX" || status === "default") {
          fail(child(responsePointer, status), "fallback responses are outside the supported profile");
        }
        if (!/^2\d\d$/.test(status)) continue;
        const statusPointer = child(responsePointer, status);
        const response = record(responses[status], statusPointer);
        if (owns(response, "$ref")) fail(child(statusPointer, "$ref"), "response references are unsupported");
        const content = record(owns(response, "content") ? response.content : {}, child(statusPointer, "content"));
        const json = owns(content, "application/json")
          ? record(content["application/json"], child(child(statusPointer, "content"), "application/json"))
          : undefined;
        success.set(status, json ? schema(json.schema, child(child(child(statusPointer, "content"), "application/json"), "schema")) : null);
      }
      if (success.size === 0) fail(responsePointer, "expected an explicit 2xx response");
      operations.set(method.toUpperCase() + " " + path, { pointer: operationPointer, success });
    }
  }
  return operations;
}
