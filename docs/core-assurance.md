# Core workflow assurance

RuleReplay's existence depends on coordinated guarantees rather than the five
constructor names alone. The executable contract in
`config/core-assurance.json` therefore follows six end-to-end product
workflows:

1. author and run laws;
2. promote minimal counterexamples;
3. compare independent authorities;
4. prove atomic transitions;
5. reproduce business races;
6. persist, replay, and repair a finding.

Each workflow has evidence for five complementary methods: invariant,
metamorphic, parity, atomicity/fault injection, and race/concurrency. A cell
names the exact automated test, the product boundary exercised, and the
deterministic replay mechanism. This makes gaps visible without pretending
that one broad happy-path suite proves every assurance property.

## Enforcement

```bash
npm run verify:trace
```

The verifier requires exactly six workflows and all 30 method cells. It checks
that every referenced traceability item is verified, every test file remains
inside a package, every exact test declaration exists, and the matrix exercises
the MySQL, Next.js, PHP, Playwright, PostgreSQL, and XState adapters.
`npm run verify` runs the test gate before this structural evidence check.

Live evidence is explicit rather than implied. The PostgreSQL cases run only
with `RULEREPLAY_TEST_DATABASE_URL`, the MySQL atomicity case runs only with
`RULEREPLAY_TEST_MYSQL_URL`, and the real Chromium promotion case runs only
with `RULEREPLAY_LIVE_BROWSER=1`. A local test run without those variables
reports the live cases as skipped and must not be described as live-tier proof.

## Changing a core workflow

When a product promise, boundary, or replay mechanism changes:

1. add or update the focused test that would fail if the guarantee regressed;
2. update the corresponding matrix cell;
3. update `docs/brief-traceability.md` if the brief capability changed;
4. run the relevant live tier and `npm run verify`.

The matrix is intentionally small. New cells should strengthen one of the six
core workflows; adding a seventh workflow requires replacing a less important
one rather than allowing the contract to become an unreviewable inventory.
