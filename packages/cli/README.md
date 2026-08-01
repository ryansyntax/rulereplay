# @rulereplay/cli

The command-line interface for discovering, running, replaying, visually
inspecting, reporting, and verifying RuleReplay laws.

## Install

```bash
npm install --save-dev @rulereplay/core @rulereplay/cli
```

## Commands

```bash
npx rulereplay run
npx rulereplay run law.id --seed 20260725
npx rulereplay list
npx rulereplay inspect law.id
npx rulereplay replay .rulereplay/findings/RULEREPLAY-0001/receipt.json
npx rulereplay replay RULEREPLAY-0001 --open
npx rulereplay open
npx rulereplay open RULEREPLAY-0001
npx rulereplay report RULEREPLAY-0001 --output RULEREPLAY-0001.html
npx rulereplay report --output .rulereplay/report
npx rulereplay docs
npx rulereplay verify
npx rulereplay investigate RULEREPLAY-0001
```

By default the CLI discovers `rulereplay.config.ts` and law files matching the
configured patterns. Authoritative non-pure tiers must be supplied by an
explicit adapter; RuleReplay does not silently relabel pure execution.

If `rulereplay.php` exists, the CLI also loads native PHP laws through the optional
`@rulereplay/php` bridge and owns the complete worker lifecycle. Configure an
alternate file or pool:

```js
export default {
  php: {
    project: 'assurance/rulereplay.php',
    workers: 4,
    requestTimeoutMs: 30_000,
  },
};
```

Set `php: false` to disable automatic discovery.

Add a `promotionPlan` to the project definition to make `rulereplay run` execute
one reusable multi-tier plan. Text and versioned JSON output report unique laws,
per-tier totals, wall duration, cache rate, and findings. Passing `--tier`
explicitly bypasses the plan for a single-tier run.

Configure `criticalCoverage` with product mappings that at least one law must
name through `covers`. Every replay writes private, receipt-hash-bound
`replay-result.json`; `rulereplay verify` additionally requires the compatible
passing `replay-success.json` marker. Invoking replay is insufficient: only a
passing exact replay records repair success.

`rulereplay open` serves one validated finding, or the project index when the
target is omitted, on `127.0.0.1` with no external assets or data
transmission. `rulereplay report` writes either one private, self-contained
HTML file or a navigable project report directory. `replay --open` records and
then displays the exact reproduced, passed-after-repair, failed-differently, or
execution-error comparison.

Recorded source locations can be opened with `--editor` or
`RULEREPLAY_EDITOR`; the guarded local endpoint is same-origin, token-bound,
repository-scoped, and never invokes a shell. `rulereplay run` emits
source-aware GitHub Actions errors when `GITHUB_ACTIONS=true` or
`--github-annotations` is passed.

Requires Node.js 20.11 or newer. Licensed under MIT.
