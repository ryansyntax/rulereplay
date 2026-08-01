export default {
  laws: [],
  php: {
    project: 'rulereplay.php',
    workers: 2,
    requestTimeoutMs: 15_000,
  },
  runs: {
    pure: 25,
  },
  performance: {
    cache: false,
  },
  criticalCoverage: [
    'redirect-correctness',
    'route-service-parity',
  ],
};
