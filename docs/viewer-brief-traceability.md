# RuleReplay Viewer brief traceability

This is the implementation map for the complete Viewer product brief. “Done”
means the capability has an exported implementation and automated coverage;
product-positioning sections are represented in documentation; explicit
non-goals remain outside the dependency graph.

## Delivery phases

| Phase | Status | Implementation evidence |
| --- | --- | --- |
| 1. Receipt-backed static finding view | Done | v4 validation/migration, five law models, finding shell, deterministic summary, minimal proof, shrinking, evidence, `open`, and single-file `report` |
| 2. Interactive replay timeline | Done | Event selection, previous/next/play/reset, meaningful/state filters, keyboard controls, explicit state transitions, source actions, and checkpoint highlighting |
| 3. Repair verification | Done | Receipt-bound `replay-result.json`, original/current comparison, environment differences, reproduced/fixed/different/error outcomes, and `replay --open` |
| 4. CI and IDE integration | Done | GitHub Actions annotations, Vitest JSON/HTML attachments, source-aware editor actions, and open/replay commands in failure output |
| 5. Project-level navigation | Done | Finding list, search and filters, durable run summaries, recurring identity groups, law history, project local routes, and complete static report directories |

## Product sections

| Section | Status | Concrete surface |
| --- | --- | --- |
| 1. Executive summary | Done | Finding and project Viewer packages plus CLI lifecycle |
| 2. Problem | Documented | Evidence-led product rationale in `docs/viewer.md` |
| 3. Product objective | Done | `open`, `replay --open`, and `report` workflows |
| 4. Desired response | Documented | Calm proof-first hierarchy and copyable minimal proof |
| 5. Show the proof | Done | Every top-level panel maps to promise, event, disagreement, shrink, evidence, or replay |
| 6. Scope | Done | Included local/static capabilities shipped; hosted accounts, monitoring, editing, and agent chat remain non-goals |
| 7. Naming | Done | RuleReplay Viewer and recommended CLI forms |
| 8. Package architecture | Done | Core → view-model → viewer → CLI dependency direction |
| 9. Source of truth | Done | Receipt, sidecar manifest, replay evidence, and artifact hashes; no inferred history |
| 10. Page structure | Done | One readable finding page with progressive disclosure |
| 11. Finding header | Done | Identity, law, type, tier, verdict, time, integrity, replay, and redaction |
| 12. What broke | Done | Deterministic templates for all five law types |
| 13. Law visuals | Done | Invariant boundary, metamorph comparison, parity table, atomic map, and race timeline |
| 14. Shrinking | Done | Accepted ladder, all candidate decisions, removals, complexity, duration, and identity preservation |
| 15. Minimal proof | Done | Product-labelled world, actors, ordering, contradiction, and Markdown copy |
| 16. State changes | Done | Changed, unchanged-but-relevant, and not-observed language |
| 17. Evidence panel | Done | Sidecars, history, transformations, schedule, failpoint, environment, source, raw receipt, replay command, and artifacts |
| 18. Execution tiers | Done | Authoritative status and recorded promotion path |
| 19. Replay status | Done | Not replayed, reproduced, repaired, different failure, and environment difference |
| 20. Trust and integrity | Done | Schema, hashes, migration, versions, redaction, missing files, and modification state |
| 21. Redaction and security | Done | Loopback-only server, strict CSP, no external resources, escaping, guarded source actions, and private exports |
| 22. Visual direction | Done | Neutral high-contrast responsive design, restrained status colour, and progressive density |
| 23. Accessibility | Done | Semantic tables/lists, keyboard focus, text alternatives, reduced motion, colour-independent labels, and 200% zoom layout |
| 24. Rendering technology | Done | TypeScript renderer, semantic HTML, CSS, and SVG-ready event structure without canvas/WebGL UI |
| 25. Visual view model | Done | Stable `FindingViewModel` law union plus project model |
| 26. Receipt additions | Done | Presentation-independent v4 failure, source, state, shrink, execution, artifact, comparison, and display evidence |
| 27. Complexity | Done | Generic measures plus registered domain counts |
| 28. Display metadata | Done | Collection singular/plural labels and checkpoint actor/label/source/state metadata |
| 29. Terminal integration | Done | Failure, replay, open, files, and shrink reduction pointers |
| 30. Static reports | Done | Single-finding HTML and navigable project export, offline and printable |
| 31. Performance | Done | Deterministic event grouping/truncation, lazy raw JSON DOM materialisation, lazy artifacts, and browser performance coverage |
| 32. Error handling | Done | Unknown/malformed receipt, missing/modified evidence, incompatible replay, and project load issues fail visibly |
| 33. Fixtures | Done | Strong race fixture plus invariant, metamorph, parity, and atomic fixtures |
| 34. Delivery phases | Done | All five phases above |
| 35. Testing | Done | Schema/migration, view-model, component, XSS, redaction, integrity, static, large-history, replay, deterministic, and live cross-browser visual/keyboard suites |
| 36. Acceptance | Done | CLI, comprehension, trust, shrink, law-view, project, CI, and accessibility contracts are automated |
| 37. Position | Documented | Viewer positioned as an inspectable replayable proof, not a generic test dashboard |

## Live gates

`npm run verify` exercises all deterministic gates. Live PostgreSQL, MySQL, and
browser tests remain environment-gated locally. CI and release workflows set
those gates, provision both databases, install Chromium, Firefox, and WebKit,
and run the complete verification command.
