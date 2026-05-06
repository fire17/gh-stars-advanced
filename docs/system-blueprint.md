# gh-stars-advanced System Blueprint

## Product Direction

`gh-stars-advanced` starts as a GitHub stars intelligence system and evolves into a generic knowledge object platform.

The first source is GitHub starred repositories.
The long-term platform should also support other source types such as videos, comments, notes, files, folders, skills, sketches, and user-defined content.

The core design goal is to avoid baking GitHub assumptions into the domain model.

## Core Principles

1. Store everything as generic objects plus typed attachments and relations.
2. Treat ingestion, enrichment, indexing, and tagging as independent process steps with explicit status.
3. Keep the search layer hybrid from the start: exact, keyword, semantic, and AI-assisted retrieval should coexist behind one interface.
4. Make every capability available through an API so humans, agents, desktop clients, browser extensions, and future mobile apps use the same core.
5. Preserve raw source payloads so the system can be reprocessed when classifiers, embeddings, or schemas improve.
6. Prefer replaceable infrastructure behind thin adapters to keep migration cost low.

## Reality Check: GitHub Sync

There is no reliable single user-level webhook for "this user starred a repo anywhere on GitHub."

That changes the ingestion design:

1. Initial import should fetch the full starred list.
2. Ongoing sync should use scheduled delta polling.
3. Near-real-time capture can be added with an optional browser extension or helper action that sends star events into the system when the user stars from GitHub.
4. Repository-level or app-level GitHub webhooks can still be used later where they make sense, but they are not the primary mechanism for tracking one user's star actions across all repositories.

## Canonical Domain Model

The platform should use a source-agnostic schema.

### Main entities

- `workspace`
  - The logical home for one user or team.
- `source`
  - A connector definition such as GitHub, YouTube, local files, notes, or agent skills.
- `object`
  - The canonical item in the system.
  - Examples: a starred repository, a YouTube video, a comment, a note, a file, a folder, a project.
- `artifact`
  - A piece of content attached to an object.
  - Examples: README markdown, repository metadata snapshot, transcript, note body, file contents, extracted text.
- `tag`
  - A normalized label such as `terminal`, `ai`, `networking`, `dev-env`, `vector-db`, `agent-framework`.
- `relation`
  - A typed edge between two objects.
  - Examples: `ALT_OF`, `PART_OF_STACK`, `LEADING_FOR`, `USED_IN_PROJECT`, `DERIVED_FROM`, `SIMILAR_TO`.
- `collection`
  - A named grouping container.
  - Types: `stack`, `project`, `saved-view`, `benchmark-group`.
- `process_definition`
  - A named pipeline step such as `metadata_synced`, `readme_fetched`, `fts_indexed`, `embedded`, `auto_tagged`, `summarized`.
- `process_run`
  - The status of a process against an object or artifact, including timestamps, version, and error data.

### Object shape

Each `object` should carry a minimal generic envelope:

- `id`
- `workspace_id`
- `source_id`
- `object_type`
- `external_id`
- `canonical_title`
- `canonical_url`
- `description`
- `raw_metadata`
- `status`
- `created_at`
- `updated_at`
- `last_seen_at`

GitHub starred repos then become one specialization:

- `object_type = repo`
- `source = github-stars`
- `external_id = github repository node id or full name`

## Processing Pipeline

The pipeline should be event-driven but idempotent.

### Ingestion stages

1. Discover source items
   - Import starred repositories for a GitHub user.
2. Normalize object records
   - Upsert objects and raw metadata.
3. Fetch content artifacts
   - Pull README and selected markdown files from the default branch.
4. Extract searchable documents
   - Convert markdown into normalized text chunks with source traceability.
5. Build indexes
   - Keyword index for exact and instant search.
   - Vector index for semantic search.
6. Enrich
   - Auto-tagging, summaries, stack suggestions, duplicate detection, similarity edges.
7. Review and act
   - Human or agent can confirm tags, mark favorites, set leaders, create stacks, create projects.

### Process status model

Do not store a single overloaded status on the object.
Use per-process status rows instead.

Example process states:

- `pending`
- `running`
- `completed`
- `failed`
- `stale`
- `skipped`

That makes it easy to add new enrichments later without schema churn.

## Search Design

Search should support four modes behind one query API:

1. Exact match
   - Repository name, owner, URL, exact tag, exact external id.
2. Keyword search
   - Title, description, topics, README text, extracted markdown content.
3. Semantic search
   - Embedding-based retrieval over chunked artifacts.
4. AI-assisted retrieval
   - Optional reranking, query expansion, tag suggestion, or synthesis over retrieved results.

### Recommended v1 strategy

Start with hybrid retrieval:

- PostgreSQL full-text search for structured fields and README text.
- `pgvector` for embeddings.
- Reciprocal rank fusion or weighted merge to combine both result sets.

This avoids splitting the platform too early across multiple search engines while still leaving room to move later to OpenSearch, Meilisearch, or a dedicated vector store if scale demands it.

## Auto-Tagging Design

Auto-tagging should use layered enrichment rather than a single black-box classifier.

### Layer 1: deterministic signals

- Repository topics
- Language breakdown
- README keywords
- File names such as `Dockerfile`, `flake.nix`, `tailwind.config`, `bunfig.toml`
- GitHub description patterns

### Layer 2: semantic tagging

- Embedding similarity against a curated tag vocabulary
- Lightweight classifier for common domains such as terminal, AI, UI, networking, storage, web, database, infra

### Layer 3: LLM refinement

- Generate additional candidate tags
- Explain why the tag was suggested
- Assign confidence

### Tagging rules

1. Store provenance for every tag assignment.
2. Keep confidence scores.
3. Distinguish `system tags` from `user tags`.
4. Allow a user or agent to promote tags into `leading` or `favorite` semantics through relations rather than mutating the base tag model.

## Views and Product Surfaces

### Atomic View

The raw inventory screen.

Show:

- every object
- source type
- process status chips
- tags
- similarity hints
- favorite or leader markers

### Categories / Tags View

The tag network and maintenance screen.

Show:

- tags with counts and confidence trends
- parent-child or alias relationships
- all objects linked to each tag
- tag co-occurrence clusters

### Stacks View

The compositional screen.

Show:

- grouped repos and objects that work well together
- compatibility notes
- alternatives within the stack
- recommended stack templates for project types

### Projects View

The execution screen.

Show:

- real GitHub-backed projects
- virtual projects
- attached stacks
- attached objects
- decisions such as favorites, leaders, and ALTs

## AI Interaction Model

The system should be directly operable by agents.

### Requirements

1. Every object, tag, relation, and process should have stable ids.
2. Every write operation should be available through an API and a structured command surface.
3. Every enrichment should preserve audit trails so an agent decision can be inspected or replayed.
4. The system should support agent-safe suggestions before auto-commit for destructive or high-confidence-changing actions.
5. Search results should return enough metadata and provenance for an agent to reason correctly.

## Recommended v1 Technical Shape

### Core platform

- Runtime: TypeScript with Bun
- API: Hono
- Database: PostgreSQL
- Search: PostgreSQL FTS plus `pgvector`
- Queue: database-backed job table to start, with room to swap later
- Storage: local file storage adapter first, object storage adapter later

### Client surfaces

- Primary: responsive web dashboard
- Desktop: Tauri wrapper around the web app after the dashboard is stable
- Browser extension: lightweight GitHub companion for quick capture and context injection
- Mobile: defer until the information architecture and workflows stabilize

### Architectural split

- `apps/api`
- `apps/web`
- `apps/worker`
- `packages/domain`
- `packages/connectors`
- `packages/search`
- `packages/ai`
- `packages/ui`

This keeps the core reusable and makes client expansion straightforward.

## Data Contracts To Freeze Early

The most important long-term decision is not the frontend framework.
It is the contract between source connectors, the object model, and enrichment steps.

Freeze these early:

1. object envelope
2. artifact envelope
3. relation types
4. process status schema
5. search result shape
6. tag provenance format

If those contracts are stable, changing databases, UI layers, or search engines is manageable.

## What v1 Should Not Try To Do

1. Do not build every source type immediately.
2. Do not make desktop, mobile, and extension first-class at the same time.
3. Do not rely on a fully autonomous tagger before you have review flows.
4. Do not overfit the schema specifically to GitHub repositories.
5. Do not introduce too many infrastructure services before the pipeline and domain model prove out.
