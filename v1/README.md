# gh-stars-advanced v1

This is the first usable MVP for `gh-stars-advanced`.

## What it does

- imports a GitHub user's starred repositories
- stores them as generic objects in a local SQLite database
- fetches README content and indexes it for search
- auto-tags repositories from topics, languages, and README signals
- supports favorites, leading candidates, stacks, and projects
- exposes Atomic, Tags, Stacks, Projects, and Jobs views in one dashboard
- tracks imports as live jobs with event timelines
- sorts objects by recent star time, stars, forks, recent commit, recent update, or title

## Run

```bash
bun run src/index.ts
```

Then open [http://localhost:3001](http://localhost:3001).

## Environment

- `GITHUB_TOKEN`
  - Optional but strongly recommended for larger star lists and README fetching.
- `OPENAI_API_KEY`
  - Optional. When set, the app builds embeddings for imported README content and enables hybrid semantic search.
- `PORT`
  - Optional. Defaults to `3001`.

## Notes

- The database is stored at `v1/data/ghstars.sqlite`.
- GitHub star sync is implemented as full import plus background processing and polling.
- User-level GitHub star webhooks are not available as a universal sync primitive, so near-real-time sync is a later companion-tool feature.

## Reading

- `docs/vision-statement.md`
- `docs/progress-report.md`
- `docs/improvements-and-next-steps.md`
- `docs/agent-handoff.md`
