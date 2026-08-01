# Changesets

Every user-visible or package-contract change needs a changeset:

```bash
npm run changeset
```

All RuleReplay packages are a fixed release group. Choose the semantic bump for
the packages affected by the change; Changesets promotes the whole group to one
version, updates internal exact dependencies, and writes package changelogs.

Changeset files describe release intent only. The release workflow owns
versioning, verification, artifact hashing, dependency-order publication, npm
provenance, tags, and GitHub releases.
