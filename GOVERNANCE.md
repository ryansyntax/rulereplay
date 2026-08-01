# Project governance

RuleReplay is maintained in public with a bias toward small, evidence-backed,
reversible decisions.

## Roles

- **Contributors** propose changes, report problems, improve documentation, and
  review work.
- **Maintainers** triage reports, review and merge changes, manage releases, and
  enforce project policy.
- **Security responders** are maintainers explicitly granted access to private
  vulnerability reports.

Roles are earned through sustained, constructive work and may be narrowed or
removed when a person is inactive, has a conflict of interest, or cannot follow
project policy.

## Decisions

Routine changes are decided through pull-request review. Maintainers seek
rough consensus, with tests, compatibility evidence, and documented product
guarantees carrying more weight than preference.

Changes to the law model, public protocol, receipt schema, compatibility floor,
package ownership, security boundary, or release process require:

1. a public design issue describing the problem and alternatives;
2. migration and compatibility consequences;
3. executable acceptance criteria;
4. approval from at least two maintainers when two eligible maintainers are
   available.

When consensus cannot be reached, the maintainer responsible for the affected
subsystem records the decision and rationale. Decisions can be revisited when
new evidence appears.

## Releases

Public npm packages and the Composer SDK share one version. Changesets record
release intent; automated gates create immutable package evidence before
publication. A failed or partial release is treated as an incident and is not
silently repaired by overwriting published artifacts.

Security releases may use a private preparation branch and abbreviated public
discussion. The full rationale is published after coordinated disclosure.

## Conflicts of interest

Reviewers must disclose personal or commercial interests that could reasonably
affect a decision. A conflicted maintainer should not be the sole approver or
enforcement decision-maker for that matter.
