# Demo evidence

The local run used Node.js 24.15.0. The checker read each proposed OpenAPI
document, emitted a GitHub-style check summary, and returned the following
exit codes. The example renderer read each synthetic JSON response from a
loopback HTTP server. Both HTTP requests returned 200.

| Proposal | Exit | Finding | Renderer |
| --- | ---: | --- | --- |
| Breaking rename | 1 | `RESPONSE_FIELD_REMOVED` at `/content/application~1json/schema/properties/totalCents` | Rejected the response |
| Additive field | 0 | No findings in the supported profile | Rendered `$12.00` |

The breaking run emitted the following GitHub annotation:

```text
::error::RESPONSE_FIELD_REMOVED GET /receipts/{id} 200 /content/application~1json/schema/properties/totalCents: A declared response field was removed. Keep emitting the old field alongside its replacement until consumers migrate.
```

The job summary also named the **Receipt renderer**, as declared in the
baseline consumer manifest.

The local branches `codex/demo-breaking` and `codex/demo-additive` each replace
the root `openapi.json` with one proposal. To reproduce the inputs to the check
without switching branches:

```sh
base=$(mktemp)
next=$(mktemp)
git show main:openapi.json > "$base"
git show codex/demo-breaking:openapi.json > "$next"
node src/cli.mjs "$base" "$next" --consumers examples/consumers.json
git show codex/demo-additive:openapi.json > "$next"
node src/cli.mjs "$base" "$next" --consumers examples/consumers.json
rm "$base" "$next"
```

## GitHub pull requests

Both proposals are open against `main`. The **Checks** tab shows the
**Response contract** job and its review summary.

- [Breaking rename](https://github.com/mingdgong/pr-contract-check/pull/1)
- [Additive field](https://github.com/mingdgong/pr-contract-check/pull/2)
