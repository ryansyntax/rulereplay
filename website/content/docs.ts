export type DocSection = {
  readonly title: string;
  readonly paragraphs?: readonly string[];
  readonly bullets?: readonly string[];
  readonly code?: {
    readonly language: "bash" | "php" | "ts" | "json";
    readonly value: string;
  };
  readonly callout?: string;
};

export type DocPage = {
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  readonly group: "Start here" | "Learn" | "Recipes" | "API" | "Operations";
  readonly readTime: string;
  readonly sections: readonly DocSection[];
};

const worlds = `const checkoutWorld = fc.record({
  items: fc.array(fc.record({
    sku: fc.string({ minLength: 1 }),
    unitPriceCents: fc.integer({ min: 1, max: 10_000 }),
    quantity: fc.integer({ min: 1, max: 5 }),
  }), { minLength: 1 }),
  discountCents: fc.integer({ min: 0, max: 5_000 }),
});`;

export const docs: readonly DocPage[] = [
  {
    slug: "getting-started",
    title: "Getting started",
    description:
      "Install RuleReplay, write one cross-system law, run generated worlds, and replay a failure.",
    group: "Start here",
    readTime: "7 min",
    sections: [
      {
        title: "Install the smallest useful stack",
        paragraphs: [
          "RuleReplay belongs in development dependencies. The core defines laws and runs them, the CLI discovers law files and manages receipts, and fast-check supplies generated worlds.",
        ],
        code: {
          language: "bash",
          value:
            "npm install --save-dev @rulereplay/core @rulereplay/cli fast-check",
        },
      },
      {
        title: "Model the input space",
        paragraphs: [
          "A world is the complete input needed to exercise a product promise. Prefer product-shaped records over disconnected primitive generators so a failure remains readable.",
        ],
        code: { language: "ts", value: worlds },
      },
      {
        title: "Write a parity law",
        paragraphs: [
          "Use product language for the law and authority names. This example asks whether two independently implemented totals agree; it does not merely compare a function to a fixture.",
        ],
        code: {
          language: "ts",
          value: `import { agree, parity } from "@rulereplay/core";

export const checkoutTotalAgrees = parity({
  id: "checkout.total-agrees",
  description: "Cart and checkout charge the same total.",
  tags: ["critical"],
  covers: ["order-total"],
  given: checkoutWorld,
  authorities: {
    cart: world => calculateCart(world),
    checkout: world => checkoutQuote(world),
  },
  must: agree(),
});`,
        },
      },
      {
        title: "Run, then replay",
        code: {
          language: "bash",
          value: `npx rulereplay run
npx rulereplay run checkout.total-agrees --seed 20260725
npx rulereplay replay RULEREPLAY-0001
npx rulereplay verify`,
        },
        paragraphs: [
          "A failed run writes a versioned receipt containing the seed, shrink path, minimal world, observations, environment, and behaviour fingerprint. Replay refuses stale evidence when relevant code has changed.",
        ],
        callout:
          "Start with a guarantee that crosses a real boundary. A single-function property is usually better kept as an ordinary property-based unit test.",
      },
    ],
  },
  {
    slug: "choose-a-law",
    title: "Choose the right law",
    description:
      "A decision guide for invariants, metamorphic relations, authority parity, atomicity, and races.",
    group: "Start here",
    readTime: "6 min",
    sections: [
      {
        title: "Use the question, not the component",
        paragraphs: [
          "Choose a law by the promise being tested. The same checkout flow may need all five kinds because each exposes a different class of contradiction.",
        ],
        bullets: [
          "Invariant — one outcome has a truth that must hold in every world.",
          "Metamorph — changing an incidental detail must preserve observed meaning.",
          "Parity — two or more independent authorities must tell the same story.",
          "Atomic — injected failures must never leave a forbidden partial state.",
          "Race — concurrent contenders must settle into an allowed final state.",
        ],
      },
      {
        title: "A fast decision tree",
        bullets: [
          "Can you state the promise without comparing executions? Choose invariant.",
          "Does the promise compare before and after a controlled change? Choose metamorph.",
          "Does it compare routes, services, databases, reports, or providers? Choose parity.",
          "Does it involve a crash between named effects? Choose atomic.",
          "Does correctness depend on interleaving contenders? Choose race.",
        ],
        callout:
          "If the answer is “two calls should return the same value,” check whether the calls are genuinely independent authorities. If not, it may be a unit test rather than a parity law.",
      },
      {
        title: "The URL-shortener map",
        bullets: [
          "Invariant: every issued code satisfies the public alphabet and length contract.",
          "Metamorph: normalising an equivalent URL does not change its destination identity.",
          "Parity: redirect route, application service, and persisted mapping agree.",
          "Atomic: a failure cannot commit analytics without committing the redirect decision.",
          "Race: concurrent claims for a custom alias produce exactly one winner.",
        ],
      },
    ],
  },
  {
    slug: "authoring-laws",
    title: "Authoring durable laws",
    description:
      "Write product-shaped worlds, independent authorities, semantic observations, and stable assertions.",
    group: "Learn",
    readTime: "9 min",
    sections: [
      {
        title: "Name the product guarantee",
        paragraphs: [
          "Law IDs appear in receipts, CI output, replay commands, and coverage policy. Use stable lowercase product language such as billing.refund-never-exceeds-charge.",
        ],
        bullets: [
          "Describe behaviour, not a ticket or implementation detail.",
          "Keep each law responsible for one explainable guarantee.",
          "Add tags for execution policy and covers entries for traceability.",
          "Provide a behaviourFingerprint when external rules or configuration affect meaning.",
        ],
      },
      {
        title: "Observe only semantic truth",
        paragraphs: [
          "Raw outputs often contain timestamps, generated IDs, ordering, or transport metadata. An observation maps those results to the product facts that must agree.",
        ],
        code: {
          language: "ts",
          value: `const destinationTruth = canonical({
  omit: ["requestId", "resolvedAt"],
  sort: ["tags"],
});`,
        },
      },
      {
        title: "Keep authorities independent",
        paragraphs: [
          "A parity law is valuable when each authority reaches its answer through a meaningfully different path. Reusing the same helper on both sides can only prove that the helper agrees with itself.",
        ],
        callout:
          "Good boundaries include route versus service, write model versus read model, browser copy versus API state, provider callback versus local ledger, and old implementation versus replacement.",
      },
    ],
  },
  {
    slug: "receipts-replay",
    title: "Receipts and replay",
    description:
      "Understand deterministic evidence, shrink provenance, redaction, fingerprints, and replay validity.",
    group: "Learn",
    readTime: "8 min",
    sections: [
      {
        title: "What a receipt proves",
        paragraphs: [
          "A RuleReplay receipt is a versioned evidence record, not a log dump. It records the law, seed, shrink path, smallest failing world, semantic observations, runtime environment, and code-sensitive fingerprint.",
        ],
        code: {
          language: "json",
          value: `{
  "version": 1,
  "id": "RULEREPLAY-0001",
  "lawId": "checkout.total-agrees",
  "seed": 20260725,
  "path": "17:3:1",
  "world": { "discountCents": 500 },
  "status": "failed"
}`,
        },
      },
      {
        title: "Replay is guarded",
        paragraphs: [
          "Replay reconstructs the exact generated case. RuleReplay checks the receipt schema, law identity, runtime compatibility, and behaviour fingerprint before treating the result as current evidence.",
        ],
        code: {
          language: "bash",
          value: `npx rulereplay replay RULEREPLAY-0001
npx rulereplay verify`,
        },
      },
      {
        title: "Treat evidence as sensitive",
        paragraphs: [
          "Use RuleReplay redaction for tokens, credentials, personal data, and provider payloads. Keep receipt directories out of public artifacts unless their contents have been deliberately reviewed.",
        ],
      },
    ],
  },
  {
    slug: "promotion-plans",
    title: "Tiers and promotion plans",
    description:
      "Scale laws from a fast local signal to broader CI, integration, and release evidence.",
    group: "Learn",
    readTime: "6 min",
    sections: [
      {
        title: "One guarantee, several evidence budgets",
        paragraphs: [
          "Tiers let a law run cheaply in an inner loop and more aggressively at higher-risk boundaries. Promotion plans define which tiers must pass before evidence can move forward.",
        ],
        code: {
          language: "ts",
          value: `tiers: {
  local: { runs: 25, promote: "ci" },
  ci: { runs: 250, promote: "release" },
  release: { runs: 2_000 },
}`,
        },
      },
      {
        title: "Keep promotion explicit",
        bullets: [
          "Use deterministic seeds in CI when investigating a known failure.",
          "Reserve database, browser, and provider tiers for guarantees that need those boundaries.",
          "Do not call a law verified if its required promoted tier did not run.",
        ],
      },
    ],
  },
  {
    slug: "php",
    title: "PHP integration",
    description:
      "Author native PHP laws and run them through the same RuleReplay runner, receipts, and replay model.",
    group: "Learn",
    readTime: "8 min",
    sections: [
      {
        title: "Install the native SDK and runner",
        code: {
          language: "bash",
          value: `composer require --dev rulereplay/rulereplay
npm install --save-dev @rulereplay/cli @rulereplay/php`,
        },
        paragraphs: [
          "The Composer package provides native law definitions and a persistent PHP worker. The Node runner owns generation, shrinking, receipts, replay, and cross-language protocol validation.",
        ],
      },
      {
        title: "Create rulereplay.php",
        code: {
          language: "php",
          value: `<?php

use RuleReplay\\Assert;
use RuleReplay\\Context\\InvariantContext;
use RuleReplay\\Generators;
use RuleReplay\\Invariant;
use RuleReplay\\Project;

return new Project("shortener", [
    new Invariant(
        id: "links.code-is-public",
        given: Generators::webUrl(),
        run: fn (string $url) => $shortener->create($url),
        must: function (InvariantContext $case): void {
            Assert::true((bool) preg_match(
                "/^[a-zA-Z0-9_-]{7}$/",
                $case->result["code"],
            ));
        },
    ),
]);`,
        },
      },
      {
        title: "Use your real framework boundary",
        paragraphs: [
          "Load the real Laravel container or Symfony kernel in rulereplay.php, then define authorities around the application service and HTTP route. The repository includes runnable framework-independent, Laravel, and Symfony URL-shortener projects.",
        ],
        code: {
          language: "bash",
          value: `vendor/bin/rulereplay run
vendor/bin/rulereplay replay RULEREPLAY-0001
vendor/bin/rulereplay verify`,
        },
        callout:
          "Callbacks must keep stdout clean because it carries the worker protocol. Send application logs to stderr or the framework logger.",
      },
    ],
  },
  {
    slug: "integrations",
    title: "Integrations",
    description:
      "Put RuleReplay at browser, database, state-machine, test-runner, framework, and agent boundaries.",
    group: "Learn",
    readTime: "7 min",
    sections: [
      {
        title: "Adapters stay outside the core",
        paragraphs: [
          "The core has no dependency on Next.js, PostgreSQL, MySQL, Playwright, XState, Vitest, or PHP. Add only the adapters needed to reach the independent authorities in your guarantee.",
        ],
        bullets: [
          "@rulereplay/vitest — expose selected laws inside an existing Vitest suite.",
          "@rulereplay/playwright — observe rendered browser truth.",
          "@rulereplay/next — compare route handlers and application authorities.",
          "@rulereplay/postgres — inspect durable state and prove migrations.",
          "@rulereplay/mysql — prove migration bytes, InnoDB atomicity, and live database races.",
          "@rulereplay/xstate — generate and observe workflow histories.",
          "@rulereplay/agent — package precise findings for automated repair loops.",
          "@rulereplay/php — bridge the runner to native PHP law callbacks.",
        ],
      },
      {
        title: "Integration rule of thumb",
        paragraphs: [
          "Integrate at the narrowest boundary that produces independent evidence. A direct service call is faster than a browser; a browser is justified when the customer-visible representation is itself an authority.",
        ],
      },
    ],
  },
  {
    slug: "recipe-idempotency",
    title: "Recipe: prove idempotency",
    description:
      "Show that retries and duplicate delivery do not duplicate a business effect.",
    group: "Recipes",
    readTime: "5 min",
    sections: [
      {
        title: "Model duplicate delivery as a transformation",
        paragraphs: [
          "When a second delivery should be a semantic no-op, a metamorphic law expresses the guarantee directly.",
        ],
        code: {
          language: "ts",
          value: `metamorph({
  id: "webhooks.duplicate-delivery-is-no-op",
  given: webhookWorld,
  change: transform("deliver the same event twice", duplicate),
  run: deliverAndReadLedger,
  observe: result => ({
    payments: result.payments,
    emails: result.emails,
  }),
  must: unchanged(),
});`,
        },
      },
      {
        title: "Escalate when concurrency matters",
        paragraphs: [
          "If duplicates may execute simultaneously, add a race law. Sequential idempotency and concurrent exclusion are different promises and deserve separate evidence.",
        ],
      },
    ],
  },
  {
    slug: "recipe-authority-parity",
    title: "Recipe: route and service parity",
    description:
      "Keep an HTTP route, application service, read model, and user-visible response semantically aligned.",
    group: "Recipes",
    readTime: "6 min",
    sections: [
      {
        title: "Name the real authorities",
        code: {
          language: "ts",
          value: `parity({
  id: "links.redirect-destination-agrees",
  given: knownShortCode,
  authorities: {
    redirectRoute: code => requestRedirect(code),
    applicationService: code => resolveLink(code),
    persistedMapping: code => readMapping(code),
  },
  observe: destinationTruth,
  must: agree(),
});`,
        },
        paragraphs: [
          "Each authority should use the path it has in production. Canonicalise HTTP envelopes and persistence metadata into the destination identity users rely on.",
        ],
      },
      {
        title: "Avoid mirrored implementations",
        callout:
          "Do not build an “expected” authority by copying the production algorithm into the law. Compare independently maintained sources of truth or assert a product rule.",
      },
    ],
  },
  {
    slug: "recipe-atomic-workflow",
    title: "Recipe: crash-safe workflows",
    description:
      "Inject failures at named boundaries and reject forbidden partial business states.",
    group: "Recipes",
    readTime: "7 min",
    sections: [
      {
        title: "Expose meaningful failpoints",
        code: {
          language: "ts",
          value: `atomic({
  id: "orders.charge-and-ledger-commit-together",
  given: payableOrder,
  failAt: ["after-provider-accept", "after-ledger-write"],
  act: (world, context) => placeOrder(world, context.probe),
  observe: world => readPaymentTruth(world.orderId),
  must: allOrNothing(),
});`,
        },
        paragraphs: [
          "Failpoints should correspond to business-relevant boundaries, not arbitrary source lines. RuleReplay runs the successful path and each injected interruption, resets state, and compares observed effects.",
        ],
      },
      {
        title: "Provider uncertainty needs its own truth",
        paragraphs: [
          "A timeout does not prove rejection. Use provider-boundary observations to distinguish accepted, rejected, and unknown outcomes before deciding whether a retry is safe.",
        ],
      },
    ],
  },
  {
    slug: "recipe-concurrency",
    title: "Recipe: deterministic races",
    description:
      "Control interleavings, prove one-winner rules, and validate fencing tokens.",
    group: "Recipes",
    readTime: "7 min",
    sections: [
      {
        title: "Make scheduling visible",
        code: {
          language: "ts",
          value: `race({
  id: "aliases.custom-code-has-one-owner",
  given: aliasClaim,
  contenders: {
    count: 3,
    act: (world, contender, context) =>
      claimAlias(world, contender, context.probe),
  },
  schedule: raceSchedule({
    checkpoints: ["read-current", "commit-claim"],
  }),
  observe: world => readAliasOwners(world.alias),
  must: oneWinner(),
});`,
        },
      },
      {
        title: "Prove stale writers cannot mutate",
        paragraphs: [
          "For leases and distributed ownership, include monotonic fencing tokens in the observation. A one-winner result is not sufficient if an old winner can still write after losing ownership.",
        ],
      },
    ],
  },
  {
    slug: "api-typescript",
    title: "TypeScript API reference",
    description:
      "The stable public surface for laws, relations, observations, worlds, execution, evidence, and adapters.",
    group: "API",
    readTime: "12 min",
    sections: [
      {
        title: "Law constructors",
        bullets: [
          "invariant(definition) — run one behaviour and assert its observed truth.",
          "metamorph(definition) — compare base and transformed executions.",
          "parity(definition) — execute two or more named authorities.",
          "atomic(definition) — inject named failures and inspect committed effects.",
          "race(definition) — coordinate contenders and assert convergence.",
        ],
      },
      {
        title: "Relations and observations",
        bullets: [
          "agree(), unchanged(), allOrNothing(), oneWinner(), never(), subsetOf(), relation().",
          "canonical(options), identityObservation, pipe(), transform().",
          "providerBoundary(), assertProviderBoundary(), fencingTokens(), assertFencingTokens().",
        ],
      },
      {
        title: "Worlds and execution",
        bullets: [
          "generatedWorld(), generatedHistory(), between(), collection(), sometimes(), riskWeighted().",
          "runLaw(), runLaws(), runLawTiers(), replayLaw(), executeLawCase().",
          "defineTier(), promotionPlan(), runPromotionPlan(), defineConfig().",
        ],
      },
      {
        title: "Evidence and infrastructure",
        bullets: [
          "ReceiptStore, readReceipt(), renderFindingMarkdown(), migrateReceipt().",
          "MemoryCache, FileCache, NullCache, createDeterministicCache().",
          "RecordingProbe, FailpointProbe, ConcurrencyBarrier, failAt(), pauseAt().",
          "stableStringify(), stableParse(), contentHash(), redact(), semanticDiff().",
        ],
        callout:
          "Import public symbols from @rulereplay/core or a named adapter package. Internal file paths are not compatibility boundaries.",
      },
    ],
  },
  {
    slug: "api-php",
    title: "PHP API reference",
    description:
      "Native PHP law definitions, portable generators, contexts, probes, and project configuration.",
    group: "API",
    readTime: "10 min",
    sections: [
      {
        title: "Definitions",
        bullets: [
          "Project — names the worker project, laws, framework, and fingerprint files.",
          "Invariant, Metamorph, Parity, Atomic, Race — native definitions for all five law kinds.",
          "GeneratorDefinition and Generators — portable constant, scalar, URL, array, record, tuple, one-of, optional, date, byte, and large-integer worlds.",
          "Assert — true(), false(), equals(), and count() with protocol-stable output.",
        ],
      },
      {
        title: "Typed callback contexts",
        bullets: [
          "InvariantContext — world, result, and observation.",
          "MetamorphContext — original and changed worlds, results, and observations.",
          "ParityContext — named authority observations.",
          "AtomicContext — initial, successful, and interrupted attempts.",
          "RaceContext — outcomes, winners, losers, observation, and schedule.",
          "RunContext — seed, run index, law metadata, and the active probe.",
        ],
      },
      {
        title: "Quality contract",
        paragraphs: [
          "The SDK supports PHP 8.2 through 8.5, uses strict types, and reserves stdout for the protocol. Its release gate runs PHPStan at maximum strictness, PER Coding Style formatting, PHPUnit, worker integration tests, and cross-runtime conformance.",
        ],
      },
    ],
  },
  {
    slug: "protocol",
    title: "Worker protocol and conformance",
    description:
      "Implement a language worker safely with framed messages, portable values, fixtures, and differential tests.",
    group: "API",
    readTime: "9 min",
    sections: [
      {
        title: "Protocol v1",
        paragraphs: [
          "The runner starts a persistent worker, reads its manifest, and invokes named law callbacks over line-delimited JSON messages. Standard output carries protocol frames exclusively; diagnostics belong on standard error.",
        ],
        bullets: [
          "Every request and response has a protocol version and correlated identifier.",
          "Unknown messages, callbacks, laws, and malformed values fail closed.",
          "Manifests declare runtime metadata, fingerprint, laws, generator descriptors, and callback names.",
          "Portable value tags preserve bytes, dates, undefined values, non-finite numbers, and integers outside JSON's safe range.",
        ],
      },
      {
        title: "Conformance before integration",
        paragraphs: [
          "A new runtime should pass the repository's reusable fixture corpus before it is connected to law execution. Differential fuzzing then compares its codec against the TypeScript reference on generated portable values and malformed inputs.",
        ],
        code: {
          language: "bash",
          value: `npm run test:conformance
npm run test:fuzz -- --seed 20260728 --runs 5000`,
        },
      },
    ],
  },
  {
    slug: "releases",
    title: "Releases and versioning",
    description:
      "How npm packages, the Composer split package, compatibility, evidence, and documentation versions move together.",
    group: "Operations",
    readTime: "6 min",
    sections: [
      {
        title: "One source release",
        paragraphs: [
          "Changesets version the npm workspace. The release workflow publishes npm packages first, then creates a deterministic Composer split archive from bindings/php and synchronises the matching tag to the PHP distribution repository.",
        ],
        bullets: [
          "npm and Composer packages use the same semantic version and v-prefixed VCS tag.",
          "Composer publication runs only from the protected release workflow.",
          "The split is allowlisted, linted, hashed, and installed in an isolated consumer before push.",
          "Packagist receives the release from the Composer repository tag.",
        ],
      },
      {
        title: "Documentation versions",
        paragraphs: [
          "The latest alias follows the current supported release. Stable version routes remain addressable so receipts, issues, and external guides can link to the contract they were written against.",
        ],
      },
    ],
  },
  {
    slug: "support-security",
    title: "Support and security",
    description:
      "Where to ask questions, report defects, disclose vulnerabilities, and understand support expectations.",
    group: "Operations",
    readTime: "4 min",
    sections: [
      {
        title: "Choose the right channel",
        bullets: [
          "Reproducible defect — open a bug report with versions, a minimal law, and sanitised output.",
          "Usage question — use the support-question template or a public discussion channel when available.",
          "Feature proposal — explain the product guarantee and why existing laws cannot express it.",
          "Security vulnerability — follow SECURITY.md and do not open a public issue.",
        ],
      },
      {
        title: "Responsible evidence sharing",
        paragraphs: [
          "Receipts can contain generated or observed application data. Redact secrets and personal information, reduce the reproduction, and review artifacts before attaching them to a public report.",
        ],
      },
    ],
  },
] as const;

export const docGroups = [
  "Start here",
  "Learn",
  "Recipes",
  "API",
  "Operations",
] as const;

export const versions = [
  { route: "latest", label: "Latest · v0.1", canonical: "v0.1" },
  { route: "v0.1", label: "v0.1", canonical: "v0.1" },
] as const;

export const isVersion = (value: string): boolean =>
  versions.some((version) => version.route === value);

export const getDoc = (slug: string): DocPage | undefined =>
  docs.find((doc) => doc.slug === slug);

export const searchRecords = docs.map((doc) => ({
  slug: doc.slug,
  title: doc.title,
  description: doc.description,
  group: doc.group,
  text: [
    doc.title,
    doc.description,
    ...doc.sections.flatMap((section) => [
      section.title,
      ...(section.paragraphs ?? []),
      ...(section.bullets ?? []),
    ]),
  ]
    .join(" ")
    .toLowerCase(),
}));
