# Performance benchmarks

RuleReplay keeps timing assertions out of unit tests. Repeatable benchmarks run
deterministic workloads, take warmups and multiple samples, report medians, and
apply intentionally broad CI guardrails.

```bash
npm run benchmark
RULEREPLAY_TEST_DATABASE_URL=postgresql:///postgres \
RULEREPLAY_TEST_MYSQL_URL=mysql://root@127.0.0.1:3306/mysql \
npm run benchmark:ci
```

The first command reports local results and skips database workloads when their
maintenance URLs are absent. The CI command enforces every guardrail and
requires live PostgreSQL and MySQL servers.

## Workloads

| Benchmark | Evidence |
| --- | --- |
| Pure law | Median generated cases per execution second across five 10,000-case samples |
| Known-success cache | A second identical run is a semantic cache hit and executes no law cases |
| Shrinking | Median time to reduce a generated positive integer contradiction to `1` |
| Promotion | End-to-end wall time for eight laws across bounded pure and model pools |
| PostgreSQL setup | Median time to clone a migrated template and establish a ready query connection |
| MySQL setup | Median time to create an isolated database, apply an InnoDB schema, query it, and tear it down |

The deterministic seed, sample sizes, and thresholds live in
[`config/benchmarks.json`](../config/benchmarks.json). Full results, raw samples,
runtime details, aggregate tier metrics, and pass/fail decisions are written
atomically to `.local/benchmark-latest.json`.

## Guardrails

Current CI guardrails are:

- pure median throughput of at least 1,000 cases per second;
- an exact second-run cache hit rate of 1;
- median shrink duration no greater than 2 seconds;
- median promotion wall duration no greater than 5 seconds;
- median PostgreSQL ready time no greater than 5 seconds.
- median MySQL ready time no greater than 5 seconds.

These are regression tripwires, not product latency promises. They are wide
enough for shared CI runners and should only be tightened or relaxed with
several comparable reports and an explanation in the accompanying changeset.
Semantic requirements—such as a cache hit executing zero cases—remain exact.

RuleReplay’s structured per-law metrics are described in
[Run metrics](metrics.md). Benchmark medians complement those metrics with
end-to-end wall time where orchestration or infrastructure is the subject.
