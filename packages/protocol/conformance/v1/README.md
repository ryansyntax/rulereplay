# RuleReplay worker protocol v1 conformance

This directory is the language-neutral executable contract for a RuleReplay
runtime. Fixtures are ordinary UTF-8 JSON so a new Python, Ruby, Java, Go, or
other implementation can consume them without JavaScript tooling.

## Fixture sets

- `value-codec.json` defines canonical wire values and encodings that must fail
  closed.
- `messages.json` defines request envelopes accepted or rejected by a worker.
- `contracts.json` defines valid and invalid handshakes and project manifests
  for runner implementations.

Every `valid` codec case must decode and re-encode to exactly the same JSON
value. Every `invalid` case must be rejected before application code runs.
Object member order is not significant. Tagged-object entries are sorted by
UTF-8 byte order so their array representation is canonical. Other array
order, tag shape, date text, base64 padding, integer text, and duplicate
tagged-object fields are significant.

`generator: { "type": "nested-array", "depth": 66 }` represents an array
nested to the requested depth and keeps the checked-in fixture readable.

## Optional runtime-driver contract

The repository harness communicates with a runtime driver over JSON Lines.
Each input and output is one JSON object with the same `id`. A driver must
reserve stdout for responses and place diagnostics on stderr.

Required worker operations:

- `codec.transcode-raw` receives `wireJson`, decodes it, and returns canonical
  `wireJson`.
- `codec.transcode` receives an already parsed `value`, decodes it, and returns
  canonical `wire`.
- `codec.encode-spec` receives a language-neutral native-value `spec` and
  returns encoded `wire`.
- `worker.request` receives one raw request `line` and returns whether the
  worker accepted it.

A successful response is `{ "id": "...", "ok": true, ... }`. A rejected codec
or driver operation is `{ "id": "...", "ok": false, "error": "..." }`.
`worker.request` uses `ok: true` for successful execution of the driver and an
`accepted` boolean for the protocol result.

The native-value spec kinds are `null`, `boolean`, `string`, `integer`,
`number`, `negative-zero`, `bigint`, `date`, `bytes`, `list`, and `record`.
Records contain an ordered `entries` list so reserved and prototype-like keys
remain portable.
