# RuleReplay with Symfony 7.4 LTS

This is a minimal, runnable Symfony application. RuleReplay boots the real Symfony
kernel once in each persistent PHP worker, resolves the shared `UrlShortener`
from the compiled service container, handles an HTTP request through the kernel,
and checks that routing and domain-service behavior agree.

## Run it

From the repository root:

```bash
composer install --working-dir=examples/symfony-url-shortener
npm run build
cd examples/symfony-url-shortener
../../node_modules/.bin/rulereplay run
../../node_modules/.bin/rulereplay verify
```

In a separately installed application, use the published SDK instead of the
local `path` repository:

```bash
composer require --dev rulereplay/rulereplay
npm install --save-dev @rulereplay/cli @rulereplay/php
```

The framework integration lives in `rulereplay.php`. Boot the same kernel and
container your application uses, then capture only those long-lived objects in
law callbacks. Generated worlds remain portable data and never contain
container services.
