# Releases

RuleReplay releases all thirteen public npm packages as one fixed version group and
publishes `rulereplay/rulereplay` at the same version. The pipeline uses
Changesets for release intent and changelogs, packs the npm packages in their
actual dependency order, and then synchronizes an isolated Composer repository.

## Contributor workflow

Add a changeset with every package-facing change:

```bash
npm run changeset
```

Choose the semantic bump that matches the change and write a user-facing
summary. The fixed group means all `@rulereplay/*` packages receive the same
version even when only one package changed.

On `main`, the release workflow either updates a `Version Packages` pull request
or publishes the version produced by a merged version pull request. The custom
version command also refreshes `package-lock.json`.

## Publication gates

Before Changesets can publish, the workflow runs:

1. the complete typecheck, unit, live PostgreSQL, live MySQL, and live Chromium suite;
2. all isolated tarball consumers;
3. the release metadata and runtime-version audit;
4. a thirteen-package `npm publish --dry-run`;
5. the registry preflight and real dependency-order publication.

`@rulereplay/core` is published first. Every dependent package follows in stable
topological order. A mixed registry state—some packages already present at the
fixed version and some missing—fails closed instead of extending a partial
release.

Release preparation writes `release-manifest.json` beside the tarballs. It
records the source commit, builder versions, repository, package order, exact
internal dependencies, SHA-256 digest, and npm SHA-512 integrity for every
artifact. Publication rehashes every tarball before contacting the registry.
The workflow retains this directory as release evidence for 90 days.

After npm reports a successful fixed-group publication, a separate job:

1. copies the allowlisted PHP SDK files into an isolated release tree;
2. validates the publishable `composer.json`, lints every PHP source file, and
   verifies both binaries are executable;
3. installs the package into a clean Composer consumer;
4. creates and hashes a distribution archive and file-by-file manifest;
5. replaces the dedicated Composer repository contents, creates the matching
   `vX.Y.Z` tag, and pushes both atomically;
6. notifies Packagist when API credentials are configured.

Packagist derives the package version from the VCS tag. The Composer manifest
therefore deliberately has no `version` field.

## Composer repository setup

Packagist requires `composer.json` at the repository root, so the PHP binding is
published from a dedicated split repository rather than directly from this
monorepo. Configure:

- repository variable `RULEREPLAY_PHP_RELEASE_REPOSITORY` with the
  `owner/repository` of that split;
- secret `RULEREPLAY_PHP_RELEASE_TOKEN` with write access only to that repository;
- optional secrets `PACKAGIST_USERNAME` and `PACKAGIST_API_TOKEN` using a safe
  Packagist token.

Register the split repository as `rulereplay/rulereplay` in Packagist once and
enable its GitHub push hook. The hook is authoritative; the API notification is
an immediate fallback. Subsequent npm releases automatically publish the
matching Composer tag, making this command resolve from Packagist:

```bash
composer require rulereplay/rulereplay
```

Runtime version values come from the installed package manifest, so Changesets
cannot leave CLI output, receipt metadata, or cache identity pinned to an old
literal.

## npm trust setup

The workflow is designed for npm trusted publishing:

- configure each `@rulereplay/*` package to trust `.github/workflows/release.yml`;
- allow `npm publish` for that trusted publisher;
- keep `id-token: write` on the release job;
- use GitHub-hosted runners and npm 11.5.1 or newer;
- ensure the repository is public if npm provenance attestations are required.

For a first publication, an `NPM_TOKEN` repository secret can bootstrap packages
that do not yet have npm settings. After configuring trusted publishers, remove
that secret and disallow token-based publication. The release script itself
still requires GitHub Actions, the matching source commit and repository, an
OIDC endpoint, and the explicit `RULEREPLAY_PUBLISH=1` guard.

## Local verification

These commands never publish:

```bash
npm run release:audit
RULEREPLAY_RELEASE_REPOSITORY=owner/repository npm run release:dry-run
npm run composer:release:prepare
```

The dry run stages public repository metadata into the artifacts, verifies
their contents and hashes, and asks npm to simulate publishing every tarball.
Prepared local evidence is written under `.local/releases/`.

`npm run release:publish -- --directory <path>` is intentionally unusable
outside the authorized GitHub release job. There is no local override for that
guard.
