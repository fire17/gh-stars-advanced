# Next Agent Prompt

You are continuing work on `gh-stars-advanced` in `/Users/magic/wholesomegarden/Codex/gh-stars-advanced`.

Read these first:

1. `/Users/magic/wholesomegarden/Codex/gh-stars-advanced/genesis.md`
2. `/Users/magic/wholesomegarden/Codex/gh-stars-advanced/docs/system-blueprint.md`
3. `/Users/magic/wholesomegarden/Codex/gh-stars-advanced/docs/roadmap.md`
4. `/Users/magic/wholesomegarden/Codex/gh-stars-advanced/v1/docs/progress-report.md`
5. `/Users/magic/wholesomegarden/Codex/gh-stars-advanced/v1/docs/improvements-and-next-steps.md`
6. `/Users/magic/wholesomegarden/Codex/gh-stars-advanced/v1/docs/agent-handoff.md`
7. `/Users/magic/wholesomegarden/Codex/gh-stars-advanced/v1/src/core/types.ts`
8. `/Users/magic/wholesomegarden/Codex/gh-stars-advanced/v1/src/core/repository.ts`
9. `/Users/magic/wholesomegarden/Codex/gh-stars-advanced/v1/src/core/importer.ts`
10. `/Users/magic/wholesomegarden/Codex/gh-stars-advanced/v1/src/core/system-admin.ts`
11. `/Users/magic/wholesomegarden/Codex/gh-stars-advanced/v1/src/index.ts`
12. `/Users/magic/wholesomegarden/Codex/gh-stars-advanced/v1/public/app.js`
13. `/Users/magic/wholesomegarden/Codex/gh-stars-advanced/v1/public/styles.css`

Important constraints:

- Do not collapse this product into a simple stars dashboard.
- Preserve the generic object model and explicit process state.
- Preserve local-first operability with Bun and SQLite unless a change is intentionally pushing the architecture forward.
- Avoid GitHub-only shortcuts that would make future multi-source expansion harder.

Current implemented state:

- GitHub stars import with incremental re-import
- README fetch and indexing
- auto-tagging
- Atomic, Categories, Stacks, Projects, and Jobs views
- explicit `ALT_OF` relation support
- bulk selection and bulk mark/tag/collection actions
- backup, restore, and clear controls
- token guidance plus browser-local saved-token re-import
- corrected `recently_starred` ordering

Known weak spots:

- no manual tag editing / merging / aliasing UI
- no chunked README/doc model yet
- no true comparison workspace, only ALT cards in the detail pane
- no retry controls in Jobs
- no saved views or saved filters
- older historical sync rows may not include the newer delta stats

Recommended next move:

Build manual tag governance first.

Specific target:

1. Add user-facing tag editing in the detail pane and bulk toolbar.
2. Distinguish system tags and user tags clearly in the UI.
3. Add server endpoints and repository helpers for adding and removing tags cleanly.
4. Preserve re-import behavior so system-tag refresh never deletes user tags.
5. Update the docs again after the work is complete.

Validation expectations:

1. Run the Bun app locally.
2. Verify search still keeps focus.
3. Verify re-import still surfaces newly starred repos at the top of `recently_starred`.
4. Verify user tags persist across a re-import.
5. If you add bulk tag removal or editing, test it against more than one object.
