# Code review challenge — plan

Status: planned (2026-12-26), not run yet. Read-only review: no code changes, the output is Markdown feedback.

## Goal
An independent, docs-backed review of the codebase's structure and quality: where the NestJS back end and the React
front end depart from the frameworks' documented practice, where files do too much, and whether splitting them would
actually help. Findings feed later, separately approved refactoring tasks.

## Size (2026-12-26)
- `src/`: about 6,600 lines. Largest: `import/import-all.ts` 572, `wishes/wishes.service.ts` 561,
  `sales.service.ts` 527, `admin.controller.ts` 420 (catalog, cars, settings, week, showroom in one controller),
  `domain/rules.ts` 398, `users/users.service.ts` 353. `AppModule` registers most controllers and services directly
  (AGENTS.md task 7: split into feature modules).
- `web/src/`: about 9,700 lines. Largest: `pages/SalePanel.tsx` 601, `CarEdit.tsx` 583, `Cars.tsx` 444,
  `lib/api.ts` 423, `Profile.tsx` 398, `SaleStatus.tsx` 391, `WishDialog.tsx` 363.

## Cost
Heavy: plan for a fresh session with plenty of usage. 4 reviewer agents in parallel (read-only), 1 challenger,
1 consolidation by the controller. Roughly 6 agent runs.

## Reviewers (parallel, read-only, each writes its own file)
Every reviewer: read AGENTS.md and the relevant docs first; cite the docs page for each finding; give file:line,
what is wrong, why it matters (bug risk, change cost, testability), the smallest fix, and effort (S/M/L). No style
nits Biome already handles. Rank findings, at most ~25 per reviewer. Do not run `npm test`/`npm run build` (they
restart the user's live API).

1. **Nest structure** (`review-nest-structure.md`): modules and boundaries vs https://docs.nestjs.com/modules,
   providers/DI, controllers (thin controllers, business rules in services), `AppModule` split (task 7), which of
   the large controllers/services should split and along which lines — and which should NOT (say when a split only
   moves code). Nest skills: `.agents/skills/nestjs`, `nestjs-best-practices`.
2. **Nest correctness** (`review-nest-correctness.md`): validation (DTOs, `@IsOptional()` vs null), status codes,
   error bodies, transactions and check-then-write races, query patterns (owner scoping, N+1), the
   `exclusive()` serialisation in sales.service, guards/decorators order, config and env handling.
3. **React structure** (`review-react-structure.md`): components vs https://react.dev/learn (thinking in React,
   keeping components pure, state structure, "You might not need an effect"), the large pages (SalePanel, CarEdit,
   Cars, Profile): which parts to extract and which hooks to share; React Router 8 data APIs vs the custom `useApi`.
4. **React correctness** (`review-react-correctness.md`): effects and stale closures, keys, controlled inputs,
   memoisation that is wrong or useless, error and loading states, accessibility (Base UI usage), lazy loading,
   bundle size (main chunk 581 kB).

## Challenger (after the four)
`review-challenge.md`: one agent reads the four files and the code they cite and challenges each finding: is it
real, is the fix worth its cost, does a split pay off? Marks each finding `keep` / `drop` / `change`, with a reason,
and flags contradictions between reviewers.

## Consolidation (controller)
`docs/reviews/2026-xx-code-review.md`: the kept findings, grouped into proposed refactoring tasks (each small enough
for one implementer + review), ordered by value and risk, with the AGENTS.md rules each must keep. The user picks
which tasks to run. Delete the per-reviewer scratch files or keep them under `docs/reviews/` (user's choice).

## Out of scope
Changing code during the review; security (done separately, 2026-12-26); test coverage beyond noting gaps.
