# PR Contract Check

Renaming `totalCents` to `amountCents` left the endpoint returning HTTP 200
and broke the receipt renderer. PR Contract Check catches that response change
in CI, identifies the declared consumer, and explains how to migrate it.

| Live example | Response contract check | Example client |
| --- | --- | --- |
| [Rename the amount field](https://github.com/mingdgong/pr-contract-check/pull/1) | Fails on `RESPONSE_FIELD_REMOVED` | Rejects a response without `totalCents` |
| [Add optional currency](https://github.com/mingdgong/pr-contract-check/pull/2) | Passes | Still renders `$12.00` |

```text
RESPONSE_FIELD_REMOVED  GET /receipts/{id}  200
/content/application~1json/schema/properties/totalCents

Declared consumer: Receipt renderer
Keep emitting the old field alongside its replacement until consumers migrate.
```

## What blocks a change

The checker compares explicit 2xx JSON responses in two OpenAPI 3.1
documents. It flags a removed operation, status, JSON representation or
declared response field. It also flags a required field becoming optional and
a change to a response type.

A consumer manifest can name an operation, status and JSON Pointer in the
baseline schema. The checker validates each pointer and reports a consumer
when its declared field or an ancestor is affected. This records known
dependencies. It gives a reviewer a concrete migration path and a starting
point for checking actual usage.

The supported schema subset covers objects, arrays, single JSON types and
local component schema references. Unsupported keywords in inspected schemas,
recursive or external references, and wildcard success or default responses
stop the comparison. Additive fields pass under this policy. Strict decoders
that reject extra fields still need consumer tests. Request compatibility,
headers, security, callbacks, other media types and runtime conformance are
outside scope. [OpenAPI 3.1 specification](https://spec.openapis.org/oas/v3.1.0)

## How the pull request check runs

The **Response contract** job compares `openapi.json` at the base commit
with the document in GitHub's proposed merge result. It loads the checker and
consumer manifest from the base checkout and publishes findings as annotations
and a job summary. The job uses read-only repository permissions. A separate
job runs the proposed code's tests.

To enforce the result, configure **Response contract** as a required check
in the branch ruleset. The example PRs show the CI verdict.

## Run locally

Use Node.js 24. The checker has no package dependencies.

```sh
npm ci
npm test
npm run demo
```

The demo sends both proposed payloads over loopback HTTP and runs the example
receipt renderer against each response. Both requests return 200. See the
[recorded results](docs/demo-evidence.md) for the response and check verdicts.

To compare two contracts directly:

```sh
node src/cli.mjs openapi.json examples/contracts/breaking.json \
  --consumers examples/consumers.json --format json
```

| Exit | Meaning |
| --- | --- |
| `0` | No findings in the supported profile |
| `1` | At least one rule flagged a breaking change |
| `2` | The comparison could not run |
