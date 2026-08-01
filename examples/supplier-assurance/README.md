# Supplier assurance example

This small suite exercises all five RuleReplay laws with independent in-memory
authorities and deterministic generated compliance worlds.

From the repository root:

```bash
npm run build
node packages/cli/dist/bin.js list
node packages/cli/dist/bin.js run --tag example --seed 20260725
node packages/cli/dist/bin.js verify
node packages/cli/dist/bin.js docs --output .rulereplay/example-laws.md
```

The suite demonstrates:

- an invariant preventing false GREEN compliance;
- a metamorphic ordering no-op;
- parity between independently implemented core and report projections;
- atomic submission, audit, and outbox effects;
- one-winner convergence for concurrent reminder attempts.
