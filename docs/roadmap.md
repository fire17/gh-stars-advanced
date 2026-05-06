# gh-stars-advanced Roadmap

## Phase 0: Foundation

Goal: define the core contracts and create a thin but durable platform skeleton.

Deliverables:

1. Monorepo scaffold with Bun, TypeScript, API, worker, and web app packages.
2. Initial PostgreSQL schema for objects, artifacts, tags, relations, collections, and process runs.
3. Connector interface for source-specific ingestion.
4. Decision log for domain contracts and naming.

Exit criteria:

- the system can create and query generic objects
- process state is modeled independently from the object row
- the codebase is organized around replaceable modules

## Phase 1: GitHub Stars MVP

Goal: prove the model using one source end to end.

Deliverables:

1. GitHub auth for a single user.
2. Full starred-repo import.
3. Repository metadata normalization.
4. README fetch and artifact creation.
5. Atomic View list with filtering and process visibility.
6. Basic keyword search over titles, descriptions, topics, and README text.

Exit criteria:

- a user can import all stars
- imported repos are stored as generic objects
- README content is searchable
- failed items can be retried cleanly

## Phase 2: Hybrid Search

Goal: make discovery materially better than native GitHub stars.

Deliverables:

1. Markdown chunking strategy for README and selected docs.
2. Embedding pipeline.
3. `pgvector` index and hybrid retrieval.
4. Search ranking layer that merges keyword and semantic results.
5. Saved searches and query history.

Exit criteria:

- semantic queries return useful results from README content
- exact queries remain fast and predictable
- results preserve provenance to the originating object and artifact

## Phase 3: Tagging and Curation

Goal: make the corpus explorable and operable.

Deliverables:

1. Auto-tagging pipeline with confidence and provenance.
2. Tag review queue for human or agent approval.
3. Manual tag editing and aliasing.
4. Favorites, ALTs, and leading-candidate relations.
5. Tag-centric Categories view.

Exit criteria:

- every repo can accumulate multiple machine and user tags
- tag provenance is visible
- users can filter by one or many tags and act on the result set

## Phase 4: Stacks and Projects

Goal: move from inventory to composition.

Deliverables:

1. Stack entity and stack builder UI.
2. Project entity that can be GitHub-backed or virtual.
3. Ability to attach objects and stacks to projects.
4. Comparison and benchmarking flows for ALTs.
5. Recommendations such as "best terminal AI coding stacks" or "best frontend agent stack."

Exit criteria:

- users can group repos into reusable stacks
- projects can reference stacks and arbitrary objects
- leader and alternative decisions are queryable and visible

## Phase 5: Smarter Sync

Goal: reduce ingestion lag and operational friction.

Deliverables:

1. Incremental sync based on scheduled polling.
2. Change detection for star add and remove events.
3. Optional browser extension that sends star actions immediately when the user stars from GitHub.
4. Optional local agent or CLI helper for explicit capture flows.
5. Sync health dashboard.

Exit criteria:

- the system stays current without manual re-import
- near-real-time capture is available through optional companion tools
- sync failures are observable and recoverable

## Phase 6: Multi-Source Expansion

Goal: prove the platform is not GitHub-bound.

Candidate sources:

1. YouTube channels, videos, and comments
2. Local notes and files
3. Agent skills
4. Browser captures
5. Other users' collections

Deliverables:

1. At least one non-GitHub connector implemented against the same contracts.
2. Cross-source tagging and retrieval.
3. Relations across different object types.
4. Shared workspaces or imported public collections.

Exit criteria:

- the object model holds without GitHub-specific hacks
- search works across source types
- projects and stacks can contain mixed objects

## Phase 7: Agent-Native Operations

Goal: make the system a durable memory and decision layer for AI workflows.

Deliverables:

1. Structured agent API for search, tagging, grouping, and relation updates.
2. Promptable review workflows with approval gates.
3. Agent-readable provenance and decision logs.
4. Bulk operations designed for autonomous but inspectable execution.

Exit criteria:

- agents can safely curate the corpus
- humans can inspect what happened and why
- the platform becomes a reusable knowledge substrate, not just a dashboard

## Cross-Cutting Workstreams

These should run throughout the roadmap:

1. Schema versioning and migrations
2. Audit trails and provenance
3. Test fixtures using realistic repositories
4. Performance budgets for search and enrichment
5. Security around tokens, secrets, and source permissions

## Recommended Build Order

1. Foundation
2. GitHub Stars MVP
3. Hybrid Search
4. Tagging and Curation
5. Stacks and Projects
6. Smarter Sync
7. Multi-Source Expansion
8. Agent-Native Operations

## Immediate Next Sprint

If this project starts now, the first sprint should focus on:

1. Freeze the domain contracts.
2. Scaffold the Bun monorepo.
3. Create the PostgreSQL schema.
4. Implement GitHub auth and initial star import.
5. Fetch README content and expose Atomic View plus basic search.

That is the smallest slice that proves the architecture instead of only describing it.
