# gh-stars-advanced

`gh-stars-advanced` starts as a GitHub stars intelligence tool and is meant to grow into a broader object-intelligence system for technical discovery, curation, and agent collaboration.

The current repository contains a working `v1` MVP focused on one source: GitHub starred repositories. It imports stars for a user, stores them as generic objects, fetches README content, indexes that content for search, and layers tagging and curation workflows on top.

## Why this exists

GitHub stars are often high-signal, but the native stars list is a weak working surface once the collection grows. This project is designed to make stars more useful by turning them into a searchable, structured, and extensible corpus.

The long-term direction is larger than GitHub:

- treat repos, notes, videos, files, skills, and other inputs as generic objects
- track processing steps independently from the object itself
- combine exact, keyword, and semantic retrieval
- support tagging, grouping, stacks, projects, and comparisons
- make the system easy to operate for both humans and agents

## Current MVP

The `v1` app currently supports:

- importing a GitHub user's starred repositories
- storing repositories in a local SQLite database as generic objects
- fetching README content and indexing it for search
- auto-tagging from topics, language signals, and README content
- favorites, leading candidates, stacks, and projects
- a dashboard with Atomic, Tags, Stacks, Projects, and Jobs views
- sorting by recent star time, stars, forks, recent commit, recent update, or title

## Stack

- Bun
- TypeScript
- SQLite
- plain HTML/CSS/JS frontend served by the app
- optional OpenAI embeddings for hybrid semantic search

## Quick Start

Prerequisites:

- Bun installed locally
- a GitHub token for larger imports and README fetching
- optionally an OpenAI API key if you want embeddings-enabled search

Run the MVP:

```bash
cd v1
cp .env.example .env
bun install
bun run src/index.ts
```

Then open `http://localhost:3001`.

### Environment variables

`v1/.env.example` defines the expected local variables:

- `GITHUB_TOKEN`
- `OPENAI_API_KEY`
- `PORT`

`GITHUB_TOKEN` is optional for basic use but strongly recommended for larger star lists and smoother README ingestion. `OPENAI_API_KEY` is optional and only needed when you want embeddings-backed search.

## Repository Structure

```text
.
├── README.md
├── genesis.md
├── docs/
│   ├── roadmap.md
│   └── system-blueprint.md
└── v1/
    ├── README.md
    ├── docs/
    ├── public/
    ├── src/
    └── .env.example
```

Key files and folders:

- `genesis.md`: the original project brief
- `docs/system-blueprint.md`: the source-agnostic domain and architecture direction
- `docs/roadmap.md`: phased delivery plan
- `v1/src/`: Bun + TypeScript application code
- `v1/public/`: current frontend assets, including alternate UI explorations
- `v1/docs/`: v1-specific product and handoff notes

## Local-Only Files

This repository intentionally ignores local runtime artifacts such as:

- `.env` files
- `node_modules/`
- generated app data under `v1/data/`
- editor metadata and OS files

That keeps personal tokens, imported datasets, SQLite files, backups, and vendored dependencies out of git.

## Notes on Sync

The current MVP uses full import plus polling and background processing. There is no universal user-level GitHub webhook for "this user starred a repository anywhere on GitHub," so near-real-time sync is a future companion-tool or extension path rather than the primary mechanism today.

## Status

This repository is a working MVP plus design docs for a larger platform. The current code proves the core model on GitHub stars, while the surrounding documentation describes the path toward a multi-source, agent-operable knowledge system.

## Further Reading

- [System Blueprint](docs/system-blueprint.md)
- [Roadmap](docs/roadmap.md)
- [v1 README](v1/README.md)
- [Vision Statement](v1/docs/vision-statement.md)
