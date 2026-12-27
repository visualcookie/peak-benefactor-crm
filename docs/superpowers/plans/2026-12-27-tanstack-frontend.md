# TanStack Router + Query Front End Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace React Router 8 and the hand-written `useApi`/`refresh()` data layer in `web/` with TanStack Router and TanStack Query, so the front end is simpler and type-safe, with no visible change for users.

**Architecture:** TanStack Query first (behind the existing `useApi` signature, then directly in the pages), then the session on Query, then one atomic switch of the router to a code-based TanStack Router tree in `web/src/router.tsx`. The API, the NestJS static serving (`src/setup.ts`), Docker and every URL stay as they are. TanStack Start is out of scope (decided 2026-12-27: it would compete with Nest's guards).

**Tech Stack:** React 19, Vite 8, TypeScript 7, `@tanstack/react-query` (latest), `@tanstack/react-router` (latest), Biome, Node's test runner for pure helpers.

**Spec:** none separate. This plan is the spec; the decisions are in "Decisions" below. Business rules: `docs/superpowers/specs/2026-12-24-benefactor-crm-design.md` (nothing there changes).

## Global Constraints

- No API change, no change under `src/`, no DB change, no migration.
- Every URL stays: paths, the optional car id on `/verkaufen`, search keys `filter`, `q`, `stueck`, `kunde`, `token`; the old bookmarks `/verkaeufe` and `/provision` still redirect to `/`.
- German UI, English code. No UI copy changes.
- Front-end packages go to `devDependencies` (like every web package today). Use the npm `latest` versions; record them in the task report.
- Web imports keep their `.ts`/`.tsx` extensions (`allowImportingTsExtensions`).
- Biome: `npm run lint` must pass; run `npm run format` before each commit. No ESLint/Prettier.
- Pure helpers live in `web/src/lib/*.ts` with no browser globals and no React imports, so `test/*-web.test.ts` can run them in Node.
- Commits: one per task on branch `tanstack-frontend` (create it from `main` before Task 1). Never merge to `main`; the user checks in the browser first.
- Each task ends green on: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`.

## Decisions

- **Code-based routing**, one file `web/src/router.tsx`, no route generator and no `routeTree.gen.ts`. Pages are lazy via `lazyRouteComponent(() => import('./pages/X.tsx'), 'X')`.
- **Search params as plain strings:** the router uses our own `parseSearch`/`stringifySearch` (URLSearchParams), not TanStack's JSON parsing, so URLs look as today and `?q=1e3` or a token like `1234e5` is never turned into a number. Each route's `validateSearch` converts.
- **Query defaults:** `retry: false`, `refetchOnWindowFocus: false`, `staleTime: 0` (same behaviour as today; a remount shows the cached data at once and reloads it, which replaces the `lastCatalog` workaround in `Sell.tsx`).
- **One query key family:** `['api', path]`, fetched with `api(path)`. After any change `useAct` invalidates all of `['api']` (today's `refresh()` behaviour). Targeted invalidation is out of scope.
- **Session:** `['auth', 'me']` query; `null` when signed out. The API cache (`['api']`) is removed on logout and right before a new sign-in, so no data of the previous user is ever shown.
- **Guards:** `beforeLoad` on the pathless `app` route (signed in) and the pathless `management` route (role). `AppLayout` keeps a reactive `user === null` check for a session that ends while the app is open.
- **Login return path:** `?redirect=` search param instead of router state, passed through `safeRedirect()`.
- **History state** stays for `highlightSale` (Dashboard) and `fromList` (Sell), via `HistoryState` augmentation.
- **404:** a splat route `$` under the `app` route (as today's `path: '*'`), so it shows inside the layout.

## Review Focus

1. Signed out with a deep link (`/kunden?kunde=3`): sign-in page, then back to exactly `/kunden?kunde=3`. Pinned: `safeRedirect` tests (Task 4) + manual check.
2. `?redirect=https://evil.example` or `//evil.example` on `/anmelden`: lands on `/`, never off-site. Pinned: `safeRedirect` tests (Task 4).
3. Sign out as management, sign in as a salesman in the same tab: no management-only data (catalog on request, IBANs) flashes. Pinned: Task 3 removes `['api']`; manual check.
4. Numeric-looking search values (`?q=123`, `?q=1e3`, `?token=1234e5`): kept as the exact text. Pinned: `parseSearch` tests (Task 4).
5. Opening a car on `/verkaufen` and closing it: the grid doesn't remount (scroll position stays), back button returns to the grid. Pinned: manual check (Task 4); the single optional-param route is what guarantees it.

---

### Task 1: TanStack Query foundation behind `useApi`

**Files:**
- Create: `web/src/lib/query.ts`
- Modify: `web/src/lib/api.ts` (rewrite `useApi`, move `refresh` out), `web/src/ui/overlays.tsx` (import `refresh` from `query.ts`), `web/src/main.tsx` (wrap in `QueryClientProvider`), every file importing `refresh` from `api.ts` (`CarEdit.tsx`, `Profile.tsx`, `ApprovalGate.tsx`)
- Delete: `web/src/lib/loadState.ts`, `test/load-state-web.test.ts`
- `package.json`: `npm install -D @tanstack/react-query`

**Interfaces:**
- Produces (in `web/src/lib/query.ts`):
  - `export const queryClient: QueryClient` with the defaults from "Decisions".
  - `export function apiQuery<T>(path: string | null)` returning `queryOptions({ queryKey: ['api', path], queryFn: path === null ? skipToken : () => api<T>(path) })`.
  - `export function refresh(): void` = `void queryClient.invalidateQueries({ queryKey: ['api'] })`.
- `useApi<T>(path)` keeps its exact return shape `{ data, error: string, errorStatus?: number, errorCode?: string, loading: boolean, reload: () => void }`, now built on `useQuery(apiQuery<T>(path))`: `loading = path !== null && isPending`, `error = error?.message ?? ''`, status/code from `error instanceof ApiError`, `reload = () => void refetch()`.

- [ ] **Step 1:** `git switch -c tanstack-frontend`, then `npm install -D @tanstack/react-query`.
- [ ] **Step 2:** Create `query.ts` and rewrite `useApi` as above; remove `version`, `listeners`, `subscribe` and the old `refresh` from `api.ts`; delete `loadState.ts` and its test (Query now owns the "other path counts as missing / same path keeps data" behaviour that test covered).
- [ ] **Step 3:** Wrap the app in `<QueryClientProvider client={queryClient}>` in `main.tsx` (outermost provider).
- [ ] **Step 4:** Run `npm run typecheck && npm run lint && npm test && npm run build`. Expected: all pass.
- [ ] **Step 5:** `npm run format`, commit `Data loading on TanStack Query behind useApi`.

### Task 2: Pages use `useQuery` directly; `useApi` goes

**Files:**
- Modify: the 22 files that call `useApi` (`layout/AppLayout.tsx`, `layout/Sidebar.tsx`, `pages/Accounting.tsx`, `Approvals.tsx`, `Boerse.tsx`, `CarEdit.tsx`, `Cars.tsx`, `CustomerDetail.tsx`, `Customers.tsx`, `Dashboard.tsx`, `DocumentEdit.tsx`, `Documents.tsx`, `DocumentView.tsx`, `MergeDialog.tsx`, `Merkliste.tsx`, `Profile.tsx`, `SalePanel.tsx`, `Sales.tsx`, `Sell.tsx`, `Team.tsx`, `Weekly.tsx`, `WishDialog.tsx`), `web/src/lib/api.ts` (delete `useApi`)

**Interfaces:**
- Consumes: `apiQuery`, `refresh` from Task 1.
- Pattern for every call site: `const { data, error, isLoading } = useQuery(apiQuery<T>(path))`; render `error.message` where the string was used; `isLoading` where `loading` was used (with `skipToken` it is `false`, as `loading` was for a null path); `error instanceof ApiError && error.status === 404` where `errorStatus` was used; `refetch` where `reload` was used.

- [ ] **Step 1:** Convert each call site. `AppLayout`'s `APPROVAL_REQUIRED` listener calls `queryClient.invalidateQueries({ queryKey: apiQuery('documents/open').queryKey })`.
- [ ] **Step 2:** In `Sell.tsx` delete the module-level `lastCatalog` and its effect; use `data` directly (the Query cache now keeps the catalog across remounts).
- [ ] **Step 3:** Delete `useApi` from `api.ts`. `grep -rn useApi web/src` returns nothing.
- [ ] **Step 4:** Run `npm run typecheck && npm run lint && npm test && npm run build`. Expected: all pass.
- [ ] **Step 5:** `npm run format`, commit `Pages load data with useQuery`.

### Task 3: Session on TanStack Query

**Files:**
- Create: `web/src/lib/session.ts` (replaces `session.tsx`; no JSX)
- Delete: `web/src/lib/session.tsx`
- Modify: `web/src/lib/errors.ts`, `test/errors-web.test.ts`, `web/src/main.tsx` (drop `SessionProvider`), `web/src/layout/AppLayout.tsx`, `web/src/layout/Sidebar.tsx`, `web/src/pages/Login.tsx`, `web/src/pages/ApprovalGate.tsx`, every importer of `session.tsx`

**Interfaces:**
- Produces in `errors.ts`: `export function isTransientError(e: unknown): boolean`: `true` unless `e` has a numeric `status < 500` or a string `code` (same rule as today's `answered` in `session.tsx`).
- Produces in `session.ts`:
  - `export const meQuery = queryOptions({ queryKey: ['auth', 'me'], queryFn, retry, retryDelay: 2000 })`: `queryFn` returns `api<User>('auth/me')`, mapping an `ApiError` with status 401 to `null`; `retry: (count, e) => count < 30 && isTransientError(e)`.
  - `export function useUser(): User | null | undefined` (`undefined` while loading).
  - `export function useSession(): { user: User; logout: () => Promise<void> }` (throws `'Nicht angemeldet'` when there is no user, as today).
  - `export async function logout(): Promise<void>`: `await api('auth/logout', 'POST')`, then `queryClient.setQueryData(meQuery.queryKey, null)` and `queryClient.removeQueries({ queryKey: ['api'] })`. An error reaches the caller and the user stays signed in (as today).
  - `export async function signedIn(): Promise<void>`: `queryClient.removeQueries({ queryKey: ['api'] })`, then `await queryClient.fetchQuery({ ...meQuery, staleTime: 0 })`.
  - `export const isManagement` (unchanged).
  - A module-level `SESSION_EXPIRED` listener (installed once from `main.tsx` via `export function watchSession(): void`) that sets `meQuery` data to `null`.

- [ ] **Step 1: Write the failing tests** in `test/errors-web.test.ts`:

```ts
test('a network failure or a 5xx without code is transient', () => {
  assert.equal(isTransientError(new TypeError('Failed to fetch')), true);
  assert.equal(isTransientError({ message: 'Bad Gateway', status: 502 }), true);
});
test('an answer of the API is not transient', () => {
  assert.equal(isTransientError({ message: 'x', status: 401 }), false);
  assert.equal(isTransientError({ message: 'x', status: 503, code: 'install_required' }), false);
});
```

- [ ] **Step 2:** Run `npm test`. Expected: FAIL, `isTransientError` is not exported.
- [ ] **Step 3:** Implement `isTransientError`, then `session.ts`; switch the callers (`useSessionState().user` → `useUser()`; `signedIn`, `logout` as plain imports). `AppLayout` keeps `user === undefined → <Loading />` and `user === null → <Navigate …>`.
- [ ] **Step 4:** Run `npm run typecheck && npm run lint && npm test && npm run build`. Expected: all pass.
- [ ] **Step 5:** `npm run format`, commit `Session on TanStack Query`.

### Task 4: Switch to TanStack Router

One atomic task: both routers can't run side by side.

**Files:**
- Create: `web/src/router.tsx`, `web/src/lib/navigation.ts`, `test/navigation-web.test.ts`
- Modify: `web/src/main.tsx` (render `<RouterProvider router={router} />`), `layout/AppLayout.tsx` (drop `RequireManagement`; `Outlet` from TanStack), `layout/Sidebar.tsx`, `pages/RouteError.tsx`, `pages/NotFound.tsx`, `pages/Login.tsx`, `pages/Install.tsx`, `pages/Dashboard.tsx`, `pages/SalePanel.tsx`, `pages/Sell.tsx`, `pages/Customers.tsx`, `pages/Profile.tsx`, and every other file importing from `react-router` (`grep -rln "from 'react-router'" web/src`)
- `package.json`: `npm install -D @tanstack/react-router`, `npm uninstall react-router`

**Interfaces:**
- Produces in `navigation.ts` (pure):
  - `export function parseSearch(search: string): Record<string, string>`: URLSearchParams to an object of strings (leading `?` optional).
  - `export function stringifySearch(search: Record<string, unknown>): string`: drops `undefined`, `null` and `''`, `String()`s the rest; returns `''` or `'?a=b'`.
  - `export function safeRedirect(value: unknown): string`: the value if it is a string starting with `/`, not with `//` or `/\`, and not with `/anmelden`; otherwise `'/'`.
  - `export type SellFilter = 'alle' | 'woche' | 'lager' | 'boerse' | 'anfrage'` and `export const SELL_FILTERS` (moved out of `Sell.tsx`).
  - `export function sellSearch(raw: Record<string, unknown>): { filter?: SellFilter; q?: string; stueck?: number }`
  - `export function customersSearch(raw: Record<string, unknown>): { kunde?: number }`
  - `export function loginSearch(raw: Record<string, unknown>): { redirect?: string }`
  - Positive integers only for `stueck`/`kunde` (else `undefined`); `q` is any non-empty string; unknown `filter` → `undefined` (the page still picks its default, as today).
- Produces in `router.tsx`:
  - `export const router = createRouter({ routeTree, context: { queryClient }, parseSearch, stringifySearch, defaultPendingComponent: Loading, defaultErrorComponent: ({ error }) => <RouteError error={error} /> })`, plus `declare module '@tanstack/react-router' { interface Register { router: typeof router } interface HistoryState { highlightSale?: number; fromList?: boolean } }`.
  - Tree (`createRootRouteWithContext<{ queryClient: QueryClient }>()`, root `errorComponent` full screen):
    - `/anmelden` (Login, full-screen errors, `validateSearch: loginSearch`), `/einrichtung` (Install, lazy, full-screen errors)
    - pathless `app` (`component: AppLayout`, full-screen errors, `beforeLoad`: `ensureQueryData(meQuery)`; `null` → `throw redirect({ to: '/anmelden', search: { redirect: location.href } })`)
      - `/` Dashboard; `/verkaufen/{-$carId}` Sell (`validateSearch: sellSearch`); `/verkaeufe` and `/provision` (`beforeLoad: () => { throw redirect({ to: '/', replace: true }) }`); `/kunden` (`validateSearch: customersSearch`), `/kunden/$id`, `/merkliste`, `/boerse`, `/fahrzeuge`, `/dokumente`, `/dokumente/$id`, `/team`, `/team/$id`, `/profil`
      - pathless `management` (`beforeLoad`: user not management → `throw redirect({ to: '/', replace: true })`): `/freigaben`, `/buchhaltung`, `/fahrzeuge/neu`, `/fahrzeuge/$id`, `/dokumente/neu`, `/dokumente/$id/bearbeiten`, `/wochensortiment`
      - `$` → NotFound
  - Keep today's comments from `main.tsx` (why one Sell route, why errors are layered) next to the routes they explain.
- `RouteError` becomes `RouteError({ error, fullScreen = false }: { error: unknown; fullScreen?: boolean })`; its "Zur Startseite" link becomes a plain `<a href="/">` (full load, as `reloadDocument` did).

Mapping rules for the page edits:
- `NavLink` (Sidebar): `<Link to={item.to} activeOptions={{ exact: item.end, includeSearch: false }} activeProps={{ className: … }} inactiveProps={{ className: … }}>`; `Item.to` typed `LinkProps['to']`.
- Dynamic links/navigation use params: `navigate({ to: '/kunden/$id', params: { id: String(id) } })`.
- `useParams()` → `useParams({ from: '<route id>' })`; params stay strings, the pages' existing number checks stay.
- `useSearchParams` in Sell/Customers → `useSearch({ from: … })` and `navigate({ search: (s) => ({ ...s, q: value || undefined }), replace: true })`. Sell's `listSearch()` becomes the current search without `stueck`.
- Sell `close()`: `fromList` state → `router.history.back()`, else navigate to `/verkaufen` with the list search, `replace: true`.
- Dashboard: read `highlightSale` with `useLocation({ select: (l) => l.state.highlightSale })`; clear it with `navigate({ to: '/', replace: true, state: {} })`.
- `AppLayout`'s `<Navigate to="/anmelden" state={{ from }} />` → `<Navigate to="/anmelden" search={{ redirect: location.href }} replace />`.
- Login: read `redirect` from `useSearch`, go to `safeRedirect(redirect)` with `navigate({ href, replace: true })` (if `href` isn't accepted by the installed version, `router.history.replace(href)`). The token keeps being read from `location.search` by `tokenFromUrl()`; the two `history.replaceState(null, '', '/anmelden')` calls become `navigate({ to: '/anmelden', search: { redirect }, replace: true })`.
- Profile's activity link (`a.link`, a server-given path): `<a href={a.link}>` with an `onClick` that, on a plain left click, calls `preventDefault()` and `navigate({ href: a.link })`.

- [ ] **Step 1: Write the failing tests** in `test/navigation-web.test.ts`:

```ts
test('search values stay text', () => {
  assert.deepEqual(parseSearch('?q=1e3&token=1234e5&stueck=5'), { q: '1e3', token: '1234e5', stueck: '5' });
  assert.equal(stringifySearch({ filter: 'woche', q: '', stueck: 5, x: undefined }), '?filter=woche&stueck=5');
  assert.equal(stringifySearch({}), '');
});
test('safeRedirect keeps app paths only', () => {
  assert.equal(safeRedirect('/kunden?kunde=3'), '/kunden?kunde=3');
  for (const bad of ['https://evil.example', '//evil.example', '/\\evil.example', '/anmelden?token=x', undefined, 3])
    assert.equal(safeRedirect(bad), '/');
});
test('sellSearch checks each key', () => {
  assert.deepEqual(sellSearch({ filter: 'lager', q: '123', stueck: '7' }), { filter: 'lager', q: '123', stueck: 7 });
  assert.deepEqual(sellSearch({ filter: 'x', q: '', stueck: '-1' }), {});
});
test('customersSearch takes a positive id', () => {
  assert.deepEqual(customersSearch({ kunde: '12' }), { kunde: 12 });
  assert.deepEqual(customersSearch({ kunde: 'abc' }), {});
});
```

- [ ] **Step 2:** Run `npm test`. Expected: FAIL, module `navigation.ts` not found.
- [ ] **Step 3:** Implement `navigation.ts`. Run `npm test`. Expected: the new tests pass.
- [ ] **Step 4:** Install `@tanstack/react-router`, write `router.tsx`, switch `main.tsx`, apply the mapping rules in every file, uninstall `react-router`. `grep -rn "react-router'" web/src` returns nothing.
- [ ] **Step 5:** Run `npm run typecheck && npm run lint && npm test && npm run build`. Expected: all pass.
- [ ] **Step 6:** Smoke test with `npm run start:probe` (trial DB on :3001) or `npm run dev`. Open `/`, `/verkaufen`, a car, `/kunden?kunde=<id>`, `/gibtsnicht` (404 inside the layout), `/verkaeufe` (lands on `/`), and as a salesman `/freigaben` (lands on `/`). Report what was checked; if no browser is available, say so.
- [ ] **Step 7:** `npm run format`, commit `Router on TanStack Router`.

### Task 5: Docs

**Files:**
- Modify: `AGENTS.md` (the "Front end (`web/`)" lines: TanStack Router (code-based, `web/src/router.tsx`, plain-string search via `web/src/lib/navigation.ts`) and TanStack Query (`web/src/lib/query.ts`, key `['api', path]`, `useAct` invalidates all after a change; session in `web/src/lib/session.ts`)), `README.md` (wherever it names React Router)
- Leave `docs/reviews/*` and older plans as they are (history).

- [ ] **Step 1:** Update both files. `grep -n "React Router\|react-router" AGENTS.md README.md` returns nothing.
- [ ] **Step 2:** `npm run lint`. Expected: pass.
- [ ] **Step 3:** Commit `Docs: TanStack Router and Query`.

---

## Manual check for the user (after Task 5, before merging)

- Sign in via a magic link from a deep link; sign out; sign in as another role in the same tab (Review Focus 1, 3).
- `/anmelden?redirect=//evil.example` after sign-in lands on `/` (2).
- Sell: filter, search (also digits), open and close a car with the button and with the browser's back button; scroll stays (4, 5).
- A sale saved on Verkaufen pulses once on the Dashboard; reloading doesn't pulse again.
- Approval gate: publish a "Neue Fassung" in another tab, then act in the first tab: the gate appears.
- A management route as a salesman → `/`. `/verkaeufe` → `/`. `/gibtsnicht` → 404 with the sidebar.
- After a deploy (old chunk gone): the page reloads once; only if that fails, "Die App wurde aktualisiert. Bitte neu laden."
