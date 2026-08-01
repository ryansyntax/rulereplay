# RuleReplay PHP URL shortener

This small framework-independent example shows a PHP SaaS using all five
RuleReplay laws:

- an invariant proves redirects preserve the stored target;
- a metamorphic law proves slug casing is incidental;
- a parity law compares the public redirect with the admin preview;
- an atomic law stages the link and audit as one transaction and proves an
  injected failure publishes neither effect;
- a scheduled race proves two requests cannot both claim one slug.

Install the PHP authoring SDK and Node runner, then run the project:

```bash
composer install
npm install
composer rulereplay -- run
composer rulereplay -- verify
```

`rulereplay.php` is discovered automatically. The explicit `php` block in
`rulereplay.config.mjs` demonstrates worker-pool and timeout configuration.

For a real application, replace the pure `UrlShortener` calls and in-memory
atomic fixture with service, repository, route, queue, and database adapters.
The law vocabulary and replay workflow remain the same.
