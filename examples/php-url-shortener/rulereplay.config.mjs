export default {
  laws: [],
  php: {
    project: 'rulereplay.php',
    workers: 2,
    requestTimeoutMs: 10_000,
  },
  runs: {
    pure: 50,
  },
  performance: {
    cache: false,
  },
  criticalCoverage: [
    'redirect-correctness',
    'link-audit-atomicity',
    'slug-uniqueness',
  ],
};
