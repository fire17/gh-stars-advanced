# Agent Handoff

This file is the starting point for any future AI agent continuing work on `gh-stars-advanced`.

## Directive

Before making changes, read the following files in this order:

1. [genesis.md](/Users/magic/wholesomegarden/Codex/gh-stars-advanced/genesis.md)
2. [docs/system-blueprint.md](/Users/magic/wholesomegarden/Codex/gh-stars-advanced/docs/system-blueprint.md)
3. [docs/roadmap.md](/Users/magic/wholesomegarden/Codex/gh-stars-advanced/docs/roadmap.md)
4. [README.md](/Users/magic/wholesomegarden/Codex/gh-stars-advanced/v1/README.md)
5. [docs/vision-statement.md](/Users/magic/wholesomegarden/Codex/gh-stars-advanced/v1/docs/vision-statement.md)
6. [docs/progress-report.md](/Users/magic/wholesomegarden/Codex/gh-stars-advanced/v1/docs/progress-report.md)
7. [docs/improvements-and-next-steps.md](/Users/magic/wholesomegarden/Codex/gh-stars-advanced/v1/docs/improvements-and-next-steps.md)
8. [docs/next-agent-prompt.md](/Users/magic/wholesomegarden/Codex/gh-stars-advanced/v1/docs/next-agent-prompt.md)
9. [src/core/types.ts](/Users/magic/wholesomegarden/Codex/gh-stars-advanced/v1/src/core/types.ts)
10. [src/core/db.ts](/Users/magic/wholesomegarden/Codex/gh-stars-advanced/v1/src/core/db.ts)
11. [src/core/repository.ts](/Users/magic/wholesomegarden/Codex/gh-stars-advanced/v1/src/core/repository.ts)
12. [src/core/importer.ts](/Users/magic/wholesomegarden/Codex/gh-stars-advanced/v1/src/core/importer.ts)
13. [src/core/system-admin.ts](/Users/magic/wholesomegarden/Codex/gh-stars-advanced/v1/src/core/system-admin.ts)
14. [src/index.ts](/Users/magic/wholesomegarden/Codex/gh-stars-advanced/v1/src/index.ts)
15. [public/app.js](/Users/magic/wholesomegarden/Codex/gh-stars-advanced/v1/public/app.js)
16. [public/styles.css](/Users/magic/wholesomegarden/Codex/gh-stars-advanced/v1/public/styles.css)

Do not start by simplifying the product down to a basic stars list.
The project scope is intentionally larger: GitHub stars are the first source for a generic object intelligence system.

## Current Product Frame

The current MVP proves:

- generic object ingestion
- per-object process state
- README indexing
- auto-tagging
- collections for stacks and projects
- live and historical job visibility
- sort/filter/search workflows
- incremental GitHub re-import
- backup/restore/clear of the local system
- explicit `ALT_OF` relations
- bulk object actions
- token-assisted re-import with browser-local token persistence

## What Must Be Preserved

1. Keep the domain model generic.
2. Keep process state explicit and inspectable.
3. Keep UX quality high; do not regress to raw CRUD screens.
4. Preserve the path toward multi-source expansion.
5. Preserve the path toward agent-native operations.

## Current Gaps Worth Attacking

1. document chunking and stronger hybrid semantic retrieval
2. manual tag governance
3. broader relation-first workflows beyond `ALT_OF`
4. a real comparison workspace instead of only detail-card comparisons
5. stronger job controls and retries
6. connector abstraction hardening
7. saved views, saved filters, and richer triage workflows

## Current Reality Notes

1. `recently_starred` was corrected to prefer actual star time and fall back to first-seen object creation time rather than repo activity.
2. New sync runs expose `fetched`, `newlyStarred`, `updated`, `unchanged`, `processed`, `indexed`, and `tagged` counts.
3. Older historical sync rows may not contain the new sync-delta fields, so treat those counts as incomplete until those rows are backfilled or normalized.
4. User tags now survive re-import because system tag replacement only deletes system tags.
5. Backup snapshots are stored under [v1/data/backups](/Users/magic/wholesomegarden/Codex/gh-stars-advanced/v1/data/backups).

## Implementation Guidance

When continuing work:

1. prefer extending the current generic model over adding GitHub-only shortcuts
2. keep the MVP runnable locally with Bun
3. add migrations carefully because existing local SQLite state may exist
4. when adding UX, optimize for dense clarity rather than admin-table sprawl
5. when adding AI capabilities, preserve provenance and reviewability
6. preserve the current local-first admin affordances such as backup/restore/clear
7. if touching sync logic, test the top of `recently_starred` after a re-import so new stars actually surface
