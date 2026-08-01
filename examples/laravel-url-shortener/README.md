# RuleReplay with Laravel 12

This is a minimal, runnable Laravel application—not an isolated code sample.
RuleReplay boots Laravel once in each persistent PHP worker, resolves the
`UrlShortener` singleton from the service container, dispatches a real framework
route, and checks that HTTP and domain-service behavior agree.

## Run it

From the repository root:

```bash
composer install --working-dir=examples/laravel-url-shortener
npm run build
cd examples/laravel-url-shortener
../../node_modules/.bin/rulereplay run
../../node_modules/.bin/rulereplay verify
```

In a separately installed application, use the published SDK instead of the
local `path` repository:

```bash
composer require --dev rulereplay/rulereplay
npm install --save-dev @rulereplay/cli @rulereplay/php
```

The important integration boundary is in `rulereplay.php`: normal Laravel
bootstrapping happens before the `Project` is returned. The same container then
remains available to every law callback handled by that worker.
