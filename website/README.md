# RuleReplay documentation site

The public, versioned documentation and product site for RuleReplay. It is a
Vinext/React application deployed through OpenAI Sites on Cloudflare.

## Local development

```bash
npm install
npm run dev
```

The default local address is `http://localhost:3000`. The content source is
`content/docs.ts`; it drives versioned pages, left navigation, and client-side
search from one typed catalog.

## Quality gates

```bash
npm run typecheck
npm run lint
npm test
```

`npm test` creates a production worker build and verifies the home page,
latest documentation, stable-version PHP reference, absolute social metadata,
search affordances, and not-found behaviour through server-rendered requests.

Do not add databases or remote search services for documentation content. The
catalog is intentionally static, deterministic, cacheable, and searchable
offline after the client bundle loads.
