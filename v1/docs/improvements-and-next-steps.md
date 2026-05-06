# Suggested Improvements And Next Steps

## Highest-Value Product Improvements

1. Improve tag governance.
   - Add manual tag editing, tag aliases, tag merging, and system-vs-user tag separation in the UI.

2. Upgrade README processing.
   - Move from one README blob to chunked documents with section-aware retrieval and future semantic ranking.

3. Expand relation-first workflows.
   - `ALT_OF` now exists.
   - Add `PART_OF_STACK`, `USED_IN_PROJECT`, and `LEADING_FOR` explicitly in persistence and UI.

4. Introduce a dedicated comparison workspace.
   - The detail pane now shows ALT cards.
   - The next step is a real side-by-side comparison surface with richer stats and notes.

5. Harden re-import and sync reporting.
   - Preserve correct recent-star ordering.
   - Backfill or normalize older sync rows where useful.
   - Add clearer retry and failure controls.

## UX Upgrades

1. Add keyboard-first navigation.
   - Fast search focus, arrow-key list navigation, and quick actions.

2. Add saved views.
   - Example: `terminal + ai + favorite`, `recently starred infra`, `unreviewed candidates`.

3. Add bulk triage lanes.
   - Example columns: `unprocessed`, `interesting`, `favorite`, `leading`, `needs review`.
   - Bulk selection exists now, but triage lanes and saved queues do not.

4. Improve the Jobs view further.
   - Filter by status, source, and date.
   - Collapse repetitive per-repo events into grouped summaries.
   - Add retry buttons for failed runs or failed items.

5. Improve object detail.
   - Add richer stats, source payload tabs, provenance tabs, and relation tabs.

## Architecture Next Steps

1. Introduce explicit connectors.
   - Separate the GitHub connector from the core pipeline more cleanly.

2. Add document chunk storage.
   - `artifacts` should lead to `documents` or `chunks` for better retrieval and explainability.

3. Deepen relation persistence and UI.
   - `ALT_OF` is implemented.
   - The next step is to generalize relation editing and rendering across more relation types.

4. Move toward Postgres for the long-term system shape.
   - SQLite is correct for MVP speed.
   - Postgres plus `pgvector` is the better next step for durability and search evolution.

5. Add queue discipline.
   - The current background execution is lightweight and effective, but not yet a real queueing system with retries, priorities, and resumability.

## Recommended Build Sequence From Here

1. Manual tag editing and user/system tag governance
2. Better document chunking + stronger hybrid retrieval
3. General relation editing plus full comparison workspace
4. Better Jobs controls, retries, and failure UX
5. Browser extension for capture
6. Postgres migration
7. First non-GitHub source connector
