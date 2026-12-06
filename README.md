# PR Contract Check

A pull request renamed `totalCents` to `amountCents`. The endpoint still
returned 200. The receipt renderer stopped working.

```text
RESPONSE_FIELD_REMOVED  GET /receipts/{id}  200
/content/application~1json/schema/properties/totalCents

Declared consumer: Receipt renderer
Keep emitting the old field alongside its replacement until consumers migrate.
```

The check compares two OpenAPI documents and reports changes that can break
clients consuming JSON success responses. The same command runs locally and
in GitHub Actions. The fixtures let you test both sides of the decision.

## Run the two proposals

Requires Node.js 24 and npm. The checker has no package dependencies.

```sh
npm ci
npm test
npm run demo
```

| Proposal | Check | Example client |
| --- | --- | --- |
| Rename `totalCents` to `amountCents` | Exit 1 and one field removal | Throws on the missing amount |
| Add optional `currency` | Exit 0 | Still renders `$12.00` |

The replay uses synthetic contracts and responses. It executes the checker,
writes a GitHub-style job summary to a temporary file, and exercises the
receipt renderer against a loopback HTTP server that returns 200 for both
proposals. The two candidate documents
are in [examples/contracts](examples/contracts).

## Compare a contract

```sh
node src/cli.mjs openapi.json examples/contracts/breaking.json \
  --consumers examples/consumers.json --format json
```

Exit `0` means no breaking changes were detected in the supported profile.
Exit `1` means at least one rule fired. Exit `2` means the comparison could
not run, for example because an input was malformed or a schema used an
unsupported feature. JSON mode writes the verdict and findings to standard
output for exits 0 and 1. Tool errors go to standard error.

## What the check can decide

| Rule | Why a consumer can break |
| --- | --- |
| Operation removed | The original method and path may disappear. |
| Explicit success status removed | A client may branch on the old status. |
| JSON success representation removed | A client expecting an application/json body may lose it. |
| Declared field removed | Existing clients may read the field even if it was optional. |
| Required field becomes optional | Existing clients may rely on its presence. |
| Response type changes | A parser or generated client may rely on the original type. |

The profile accepts OpenAPI 3.1 JSON, explicit 2xx responses, and
`application/json` schemas built from objects, arrays and single JSON
types. It resolves local `#/components/schemas/Name` references and matches
top-level operations by literal method and path. Within inspected schemas,
unrecognized keywords, external or recursive references, and custom schema
dialects stop the check. Wildcard success and default responses also stop
the comparison. [OpenAPI 3.1 specification](https://spec.openapis.org/oas/v3.1.0)

Additive fields pass because the supported schema profile allows extra
properties. Some real clients may reject them. The check does not cover
request compatibility, headers, security, non-JSON representations, non-2xx
responses, callbacks, or runtime conformance. Type changes are flagged
conservatively, including a change from integer to number. A pass is evidence
about this policy and these documents.

The optional manifest comes from the baseline. Each entry names a consumer,
an operation, a success status, and a JSON Pointer into the resolved response
shape. The check validates that the location exists and reports the declared
consumer when that location or an ancestor is affected. The manifest is an
explicit dependency record. Teams still need consumer tests and real usage
evidence before retiring a field.

## Use it in a pull request

The **Response contract** job compares `openapi.json` at the event's base SHA
with `openapi.json` in GitHub's proposed merge result. It runs the checker and
reads the consumer manifest from the base checkout. Findings show up as
annotations and in the job summary. The contract job needs only read access
to repository contents. The separate tests job runs the proposed code. To
make the verdict block a merge, make **Response contract** required in your
branch protection or ruleset. Put workflow and checker changes under the
same review rules you use for other CI policy.

For a rename, first ship the new field alongside the old one. Move consumers
to the new field, then review the retirement as an explicit contract change
with current dependency evidence. The check deliberately has no automatic
approval or override based on a version bump or missing manifest entry.

See [recorded demo results](docs/demo-evidence.md) for what was exercised
locally and what remains to verify on GitHub.
