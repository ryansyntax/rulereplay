# @rulereplay/protocol

Versioned, language-neutral contracts for persistent RuleReplay workers.

The package defines:

- strict request, response, event, and event-result envelopes;
- remote law manifests for all five RuleReplay law kinds;
- a portable generator descriptor format;
- a fail-closed value codec for JSON, `BigInt`, dates, bytes, and negative
  zero;
- manifest and message validation with bounded input sizes.

Integration packages use this protocol to proxy callbacks into the existing
RuleReplay runner. The runner remains the authority for generation, shrinking,
caching, receipts, and replay.

The current protocol version is `1`. Unknown versions and fields fail closed.
Protocol data never uses language-native object serialization.

## Conformance

The published package includes a language-neutral fixture corpus under
`conformance/v1`. It covers canonical portable values, malformed encodings,
request envelopes, handshakes, and project manifests. Runtime integrations can
implement the documented JSON Lines driver contract and run the same evidence
without translating fixtures into language-specific test code.

Repository contributors run the PHP implementation against the corpus and
then differentially fuzz both codecs:

```bash
npm run test:conformance
npm run test:fuzz -- --seed 20260728 --runs 5000
```

Requires Node.js 20.11 or newer. Licensed under MIT.
