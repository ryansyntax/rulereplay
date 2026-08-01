# Protocol conformance and differential fuzzing

RuleReplay protocol integrations are compatibility boundaries. A runtime can be
implemented in any language, but it must preserve the same wire values, reject
the same malformed inputs, and produce contracts that the TypeScript runner
validates strictly.

## Versioned fixture corpus

The reusable protocol v1 corpus is published with `@rulereplay/protocol` under
`conformance/v1`. The checked-in source is
`packages/protocol/conformance/v1`.

The corpus covers:

- canonical scalar, list, record, byte, date, wide-integer, and negative-zero
  values;
- reserved and prototype-like record keys;
- malformed tags, noncanonical dates and base64, unsafe integers, duplicate
  keys, invalid JSON, and depth limits;
- valid and invalid worker request envelopes;
- valid and invalid handshakes and project manifests.

The fixture README defines a small JSON Lines driver contract. A new runtime
can implement that contract and consume the same JSON without copying cases
into a language-specific fixture format.

## PHP conformance

The PHP SDK provides a persistent conformance driver at
`bindings/php/tests/Conformance/codec-driver.php`. It loads the production
codec and worker classes directly and reserves stdout for JSON Lines responses,
matching the production transport discipline.

Run the deterministic corpus:

```bash
npm run test:conformance
```

## Differential fuzzing

The differential fuzzer generates a language-neutral native-value tree, builds
the equivalent JavaScript and PHP values, compares their encoded wire output,
then feeds generated valid and malformed wire values through both decoders.
The seed and run count are always visible and reproducible.

```bash
npm run test:fuzz -- --seed 20260728 --runs 5000
```

The normal repository verification runs 1,000 native values and 1,000 wire
values. Increase the budget in scheduled or pre-release jobs without changing
the corpus.

When adding a runtime:

1. implement the v1 value and worker contracts;
2. run every static fixture;
3. add the runtime to the differential harness;
4. retain the failing seed and minimized counterexample when a mismatch is
   found;
5. version the corpus before making an intentional wire-level change.
